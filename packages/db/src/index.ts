import { PrismaClient, Prisma } from '../.generated/postgres';
import { PrismaClient as NeonClient } from '../.generated/neon';
import { PrismaClient as SQLiteClient } from '../.generated/sqlite';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { config } from 'dotenv';
import { runtimeDatabaseUrl } from './resilience';
import { PrismaNeon } from '@prisma/adapter-neon';
import { neonConfig } from '@neondatabase/serverless';
import WebSocket from 'ws';
export { isTransientDatabaseError, readWithRetry, runtimeDatabaseUrl } from './resilience';

function getWorkspaceRoot(): string {
  if (process.env.STUDYFORGE_ROOT) return process.env.STUDYFORGE_ROOT;
  let curr = path.resolve(process.cwd());
  while (curr && path.dirname(curr) !== curr) {
    if (existsSync(path.join(curr, '.data', 'dev.db')) || existsSync(path.join(curr, 'StudyForge_AI_Prompts.txt'))) {
      return curr;
    }
    const pkgPath = path.join(curr, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        if (pkg.workspaces) return curr;
      } catch {}
    }
    curr = path.dirname(curr);
  }
  return path.resolve(process.cwd());
}

const root = getWorkspaceRoot();
config({ path: path.join(root, '.env'), quiet: true });
const globalDb = globalThis as unknown as { studyforgeDb?: PrismaClient };

function setupPrismaEngine(): void {
  if (process.env.PRISMA_QUERY_ENGINE_LIBRARY && existsSync(process.env.PRISMA_QUERY_ENGINE_LIBRARY)) {
    return;
  }
  const engineNames = process.platform === 'win32'
    ? ['query_engine-windows.dll.node']
    : ['libquery_engine-rhel-openssl-3.0.x.so.node', 'libquery_engine-debian-openssl-3.0.x.so.node'];
  const searchDirs = [
    path.join(__dirname, '../.generated/postgres'),
    path.join(__dirname, '.'),
    path.join(root, 'packages/db/.generated/postgres'),
    path.join(root, 'node_modules/.prisma/client'),
    path.join(root, 'apps/web/node_modules/.prisma/client'),
    path.join(root, 'apps/web/.generated/postgres'),
    path.join(process.cwd(), 'packages/db/.generated/postgres'),
    path.join(process.cwd(), '.next/server/packages/db/.generated/postgres'),
    path.join(process.cwd(), 'node_modules/.prisma/client'),
    path.join(process.cwd(), '.prisma/client'),
    path.join(process.cwd()),
    '/var/task/packages/db/.generated/postgres',
    '/var/task/apps/web/packages/db/.generated/postgres',
    '/var/task/apps/web/.generated/postgres',
    '/var/task/node_modules/.prisma/client',
    '/var/task/apps/web/node_modules/.prisma/client',
    '/var/task',
  ];

  for (const dir of searchDirs) {
    for (const name of engineNames) {
      try {
        const fullPath = path.join(dir, name);
        if (existsSync(fullPath)) {
          process.env.PRISMA_QUERY_ENGINE_LIBRARY = fullPath;
          return;
        }
      } catch {}
    }
  }
}

function createClient(): PrismaClient {
  setupPrismaEngine();
  const url = process.env.DATABASE_URL;
  if (url && !url.startsWith('file:')) {
    const runtimeUrl = runtimeDatabaseUrl(url);
    const parsed = new URL(runtimeUrl);

    // Default to Neon WebSocket pooling for ~4x lower query round-trip latency unless DATABASE_TRANSPORT=tcp.
    if (process.env.DATABASE_TRANSPORT !== 'tcp' && parsed.hostname.endsWith('.neon.tech')) {
      try {
        neonConfig.webSocketConstructor = WebSocket;
        const poolLimit = Math.max(10, Math.min(25, Number(parsed.searchParams.get('connection_limit')) || 15));
        return new NeonClient({
          adapter: new PrismaNeon(
            {
              connectionString: runtimeUrl,
              max: poolLimit,
              connectionTimeoutMillis: (Number(parsed.searchParams.get('connect_timeout')) || 15) * 1000,
              idleTimeoutMillis: 60000,
            },
            { schema: parsed.searchParams.get('schema') ?? 'public' }
          ),
        }) as unknown as PrismaClient;
      } catch (err) {
        console.warn('[db] Neon WebSocket adapter initialization failed, using standard PrismaClient:', err);
      }
    }

    // Use the standard Prisma TCP engine unless the Neon WebSocket adapter is explicitly requested.
    return new PrismaClient({ datasourceUrl: runtimeUrl });
  }

  if (process.env.NODE_ENV === 'production' && !url) throw new Error('DATABASE_URL must be configured in production');
  mkdirSync(path.join(root, '.data'), { recursive: true });
  const defaultSqlitePath = `file:${path.join(root, '.data', 'dev.db').replaceAll('\\', '/')}`;
  process.env.SQLITE_DATABASE_URL ??= url ?? defaultSqlitePath;
  const sqliteUrl = url ?? process.env.SQLITE_DATABASE_URL;
  return new SQLiteClient({ datasourceUrl: sqliteUrl }) as unknown as PrismaClient;
}

// Lazy creation allows Next build without connecting to a database.
export const db = new Proxy({} as PrismaClient, {
  get(_target, key) {
    const client = globalDb.studyforgeDb ??= createClient();
    const value = Reflect.get(client, key);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
export { Prisma };
export type Transaction = Prisma.TransactionClient;

/**
 * Run interactive transaction with automatic retry on transient serialization/timeout codes.
 * Defaults to ReadCommitted on PostgreSQL to prevent high-concurrency lockouts, and Serializable on SQLite.
 */
export async function transaction<T>(
  work: (tx: Transaction) => Promise<T>,
  options?: { isolationLevel?: Prisma.TransactionIsolationLevel; timeout?: number; maxWait?: number }
): Promise<T> {
  const isSqlite = !process.env.DATABASE_URL || process.env.DATABASE_URL.startsWith('file:');
  // PostgreSQL already defaults to READ COMMITTED; sending it again costs one extra
  // network round trip per transaction, so only send a level that differs.
  const requested = options?.isolationLevel;
  const isolationLevel = isSqlite ? 'Serializable' : requested && requested !== 'ReadCommitted' ? requested : undefined;
  const timeout = options?.timeout ?? 15000;
  const maxWait = options?.maxWait ?? 15000;

  for (let i = 0; ; i++) {
    try { return await db.$transaction(work, { isolationLevel, timeout, maxWait }); }
    catch (error) {
      const code = (error as { code?: string }).code;
      // Replaying an expired interactive transaction only repeats its full timeout.
      if (i >= 3 || !['P2034', 'P1008'].includes(code ?? '')) throw error;
      await new Promise(resolve => setTimeout(resolve, 30 * (i + 1)));
    }
  }
}
