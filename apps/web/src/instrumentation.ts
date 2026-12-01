// Runs once when the Next.js server starts (not on every request).
// Opening a Neon/Postgres connection costs ~2.5s; doing it here moves that cost
// off the first visitor and fills the small connection pool before traffic arrives.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (!process.env.DATABASE_URL || process.env.DATABASE_URL.startsWith('file:')) return;
  if (process.env.DB_WARMUP === '0') return;

  const { db } = await import('@studyforge/db');
  const size = Math.min(2, Math.max(1, Number(process.env.DB_CONNECTION_LIMIT) || 2));
  // Fire and forget: never delay or crash server start if the database is asleep.
  void Promise.all(Array.from({ length: size }, () => db.$queryRaw`SELECT 1`)).catch(() => {});
}
