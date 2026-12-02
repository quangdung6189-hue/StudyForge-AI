// Runs once when the Next.js server starts (not on every request).
// Opening a Neon/Postgres connection costs seconds from a distant client, and Neon suspends
// an idle compute after a few minutes (the next request then waits ~4 s to wake it). Warm the
// pool here and keep it warm with a cheap periodic read.
const KEEPALIVE_MIN_MS = 60_000;
const KEEPALIVE_MAX_MS = 240_000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (!process.env.DATABASE_URL || process.env.DATABASE_URL.startsWith('file:')) return;
  if (process.env.DB_WARMUP === '0') return;

  const { db } = await import('@studyforge/db');
  const size = Math.min(5, Math.max(1, Number(process.env.DB_CONNECTION_LIMIT) || 5));
  // Fire and forget: never delay or crash server start if the database is asleep.
  void Promise.all(Array.from({ length: size }, () => db.$queryRaw`SELECT 1`)).catch(() => {});

  // One open connection per process is enough to keep the compute awake; it reuses the pool.
  const configured = Number(process.env.DB_KEEPALIVE_MS);
  const intervalMs = Math.min(KEEPALIVE_MAX_MS, Math.max(KEEPALIVE_MIN_MS, Number.isFinite(configured) && configured > 0 ? configured : 120_000));
  const timer = setInterval(() => {
    void db.$queryRaw`SELECT 1`.catch(() => {});
  }, intervalMs);
  timer.unref?.();
}

