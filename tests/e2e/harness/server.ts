import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface StartedServer {
  baseUrl: string;
  mode: 'start' | 'dev' | 'external';
  getLogs: () => string;
  close: () => Promise<void>;
}

export async function findFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not resolve ephemeral port')));
        return;
      }
      const port = addr.port;
      srv.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

export function resolveServerMode(): 'start' | 'dev' {
  const explicit = process.env.E2E_SERVER_MODE?.trim().toLowerCase();
  if (explicit === 'dev') return 'dev';
  if (explicit === 'start') return 'start';
  const buildIdPath = path.resolve('apps/web/.next/BUILD_ID');
  return existsSync(buildIdPath) ? 'start' : 'dev';
}

async function pollHealth(
  baseUrl: string,
  timeoutMs: number,
  child?: ChildProcess,
  getLogs?: () => string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'No response';

  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(
        `Next.js server exited prematurely with code ${child.exitCode}.\nRecent logs:\n${getLogs?.() ?? ''}`,
      );
    }

    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(3000),
      });
      const text = await res.text();
      if (res.ok) {
        try {
          const parsed = JSON.parse(text) as { ok?: boolean };
          if (parsed?.ok === true) return;
          lastError = `Health JSON ok!==true: ${text}`;
        } catch {
          lastError = `Invalid health JSON: ${text.slice(0, 200)}`;
        }
      } else {
        lastError = `HTTP ${res.status}: ${text.slice(0, 200)}`;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    await new Promise(resolve => setTimeout(resolve, 400));
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${baseUrl}/api/health (${lastError}).\nRecent logs:\n${getLogs?.() ?? ''}`,
  );
}

export async function startServer(opts: {
  port: number;
  env: NodeJS.ProcessEnv;
  externalBaseUrl?: string;
}): Promise<StartedServer> {
  if (opts.externalBaseUrl) {
    const baseUrl = opts.externalBaseUrl.replace(/\/+$/, '');
    await pollHealth(baseUrl, 30_000);
    return {
      baseUrl,
      mode: 'external',
      getLogs: () => '',
      close: async () => {},
    };
  }

  const mode = resolveServerMode();
  const nextBin = path.resolve('node_modules/next/dist/bin/next');
  if (!existsSync(nextBin)) {
    throw new Error(`Next.js CLI not found at ${nextBin}`);
  }

  const webDir = path.resolve('apps/web');
  const baseUrl = `http://127.0.0.1:${opts.port}`;

  const logLines: string[] = [];
  const pushLog = (prefix: string, chunk: Buffer) => {
    const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      logLines.push(`${prefix}${line}`);
      if (logLines.length > 200) logLines.shift();
    }
  };
  const getLogs = () => logLines.join('\n');

  const child = spawn(
    process.execPath,
    [nextBin, mode, '-p', String(opts.port), '-H', '127.0.0.1'],
    {
      cwd: webDir,
      env: opts.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );

  child.stdout?.on('data', chunk => pushLog('[stdout] ', chunk as Buffer));
  child.stderr?.on('data', chunk => pushLog('[stderr] ', chunk as Buffer));

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;

    if (child.exitCode === null && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore if already exiting
      }

      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    if (process.platform === 'win32' && child.pid && child.exitCode === null) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      await new Promise(resolve => setTimeout(resolve, 250));
    } else if (process.platform === 'win32' && child.pid) {
      // Ensure any Next.js worker grandchildren releasing SQLite locks are gone
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  };

  try {
    const timeoutMs = mode === 'start' ? 90_000 : 180_000;
    await pollHealth(baseUrl, timeoutMs, child, getLogs);
    return { baseUrl, mode, getLogs, close };
  } catch (err) {
    await close();
    throw err;
  }
}
