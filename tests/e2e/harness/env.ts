import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MailArtifact } from './types';

export function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'studyforge-e2e-'));
  mkdirSync(path.join(dir, 'storage'), { recursive: true });
  mkdirSync(path.join(dir, '.data', 'mail'), { recursive: true });
  return dir;
}

export function getE2eAuthRateLimit(): number {
  const raw = Number(process.env.E2E_AUTH_RATE_LIMIT ?? '120');
  if (!Number.isFinite(raw) || raw < 1) return 120;
  return Math.min(1000, Math.floor(raw));
}

export function buildIsolatedEnv(opts: {
  tempDir: string;
  baseUrl: string;
  mockAiUrl: string;
}): NodeJS.ProcessEnv {
  const dbFilePath = path.join(opts.tempDir, 'e2e.db');
  const dbPosixPath = dbFilePath.replaceAll('\\', '/');
  const dbUrl = `file:${dbPosixPath}`;
  const storageDir = path.join(opts.tempDir, 'storage');
  const authRateLimit = String(getE2eAuthRateLimit());

  return {
    ...process.env,
    DATABASE_URL: dbUrl,
    SQLITE_DATABASE_URL: dbUrl,
    STUDYFORGE_ROOT: opts.tempDir,
    PRIVATE_STORAGE_DIR: storageDir,
    COOKIE_SECURE: '0',
    APP_URL: opts.baseUrl,
    NEXT_PUBLIC_APP_URL: opts.baseUrl,
    AUTH_SECRET: 'e2e-isolated-test-secret-do-not-use-in-prod-32bytes',
    AI_BASE_URL: opts.mockAiUrl,
    AI_API_KEY: 'e2e-mock-key',
    AI_MODEL: 'mock-model',
    AI_MODEL_GENERATE: 'mock-model',
    AI_MODEL_REVIEW: 'mock-model',
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    SMTP_HOST: '',
    SMTP_PORT: '',
    DOCLING_BASE_URL: '',
    UPLOAD_RATE_LIMIT_PER_15_MIN: '100',
    AI_RATE_LIMIT_PER_15_MIN: '30',
    ATTEMPT_RATE_LIMIT_PER_15_MIN: '80',
    AUTH_RATE_LIMIT_PER_15_MIN: authRateLimit,
    NEXT_TELEMETRY_DISABLED: '1',
  };
}

export function provisionSqliteDb(env: NodeJS.ProcessEnv): void {
  const prismaBin = path.resolve('node_modules/prisma/build/index.js');
  const schemaPath = path.resolve('packages/db/prisma/schema.sqlite.prisma');

  if (!existsSync(prismaBin)) {
    throw new Error(`Prisma CLI binary not found at ${prismaBin}`);
  }
  if (!existsSync(schemaPath)) {
    throw new Error(`SQLite Prisma schema not found at ${schemaPath}`);
  }

  const res = spawnSync(
    process.execPath,
    [prismaBin, 'db', 'push', '--schema', schemaPath, '--skip-generate'],
    {
      env,
      encoding: 'utf8',
      timeout: 240_000,
    },
  );

  if (res.error) {
    throw new Error(`Failed to spawn Prisma db push: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(
      `Prisma db push failed (exit ${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`,
    );
  }
}

export async function readMailTokens(
  tempDir: string,
  email?: string,
): Promise<MailArtifact[]> {
  const mailDir = path.join(tempDir, '.data', 'mail');
  if (!existsSync(mailDir)) return [];

  const entries = readdirSync(mailDir)
    .filter(name => name.endsWith('.json'))
    .map(name => {
      const filePath = path.join(mailDir, name);
      return { name, filePath, mtimeMs: statSync(filePath).mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));

  const targetEmail = email?.trim().toLowerCase();
  const artifacts: MailArtifact[] = [];

  for (const entry of entries) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(entry.filePath, 'utf8'));
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const toVal = typeof obj.to === 'string' ? obj.to : '';
    if (targetEmail && toVal.toLowerCase() !== targetEmail) continue;

    const subject = typeof obj.subject === 'string' ? obj.subject : '';
    const text = typeof obj.text === 'string' ? obj.text : undefined;
    const html = typeof obj.html === 'string' ? obj.html : undefined;
    const combined = `${typeof obj.url === 'string' ? obj.url : ''}\n${text ?? ''}\n${html ?? ''}`;

    const urlMatch =
      (typeof obj.url === 'string' && obj.url) ||
      combined.match(/https?:\/\/[^\s"'<>]+/i)?.[0] ||
      combined.match(/\/[^\s"'<>]*token=[a-f0-9]{64}[^\s"'<>]*/i)?.[0];

    const tokenMatch =
      (typeof obj.token === 'string' && obj.token) ||
      combined.match(/token=([a-f0-9]{64})/i)?.[1] ||
      combined.match(/\b([a-f0-9]{64})\b/i)?.[1];

    artifacts.push({
      to: toVal,
      subject,
      token: tokenMatch,
      url: urlMatch,
      text,
      html,
      filePath: entry.filePath,
      raw,
    });
  }

  return artifacts;
}

export async function cleanupTempDir(tempDir: string): Promise<void> {
  if (!tempDir || !existsSync(tempDir)) return;

  const deadline = Date.now() + 4000;
  let lastErr: unknown;

  while (Date.now() < deadline) {
    try {
      rmSync(tempDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'ENOTEMPTY') {
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  if (existsSync(tempDir) && lastErr) {
    throw lastErr;
  }
}
