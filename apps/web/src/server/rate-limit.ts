import { createHash } from 'node:crypto';
import net from 'node:net';
import { db } from '@studyforge/db';

export class RateLimitError extends Error {
  public readonly code = 'RATE_LIMITED';
  public readonly status = 429;
  constructor(message = 'Quá nhiều yêu cầu. Vui lòng thử lại sau.', public readonly retryAfter = 60) {
    super(message);
    this.name = 'RateLimitError';
  }
}

export type RateLimitCategory = 'auth' | 'upload' | 'ai' | 'attempt';

function envLimit(name: string, fallback: number, max = 1000): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw < 1) return fallback;
  return Math.min(max, Math.floor(raw));
}

export function rateLimitFor(category: RateLimitCategory): number {
  switch (category) {
    case 'auth':
      return envLimit('AUTH_RATE_LIMIT_PER_15_MIN', 20);
    case 'upload':
      return envLimit('UPLOAD_RATE_LIMIT_PER_15_MIN', 20, 100);
    case 'ai':
      return envLimit('AI_RATE_LIMIT_PER_15_MIN', 10);
    case 'attempt':
      return envLimit('ATTEMPT_RATE_LIMIT_PER_15_MIN', 60);
  }
}

function validIp(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  return net.isIP(trimmed) !== 0 ? trimmed : null;
}

export function extractClientIp(req: Request): string {
  const vercelForwarded = req.headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    for (const part of vercelForwarded.split(',')) {
      const ip = validIp(part);
      if (ip) return ip;
    }
  }

  const cfIp = validIp(req.headers.get('cf-connecting-ip'));
  if (cfIp) return cfIp;

  const realIp = validIp(req.headers.get('x-real-ip'));
  if (realIp) return realIp;

  if (process.env.TRUST_PROXY === '1' || process.env.VERCEL === '1') {
    const forwarded = req.headers.get('x-forwarded-for');
    if (forwarded) {
      const parts = forwarded.split(',');
      for (let i = parts.length - 1; i >= 0; i--) {
        const ip = validIp(parts[i]);
        if (ip) return ip;
      }
    }
  }

  return 'local';
}

const memoryBuckets = new Map<string, { count: number; expiresAt: number }>();

function isUninitializedSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'P2021' || code === 'P2022') return true;
  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? '');
  return /no such table|does not exist|relation .* does not exist/i.test(message);
}

function consumeMemoryBucket(bucketId: string, expiresAtMs: number): number {
  const now = Date.now();
  if (memoryBuckets.size > 1000) {
    for (const [key, entry] of memoryBuckets.entries()) {
      if (entry.expiresAt <= now) memoryBuckets.delete(key);
    }
  }
  const existing = memoryBuckets.get(bucketId);
  if (!existing || existing.expiresAt <= now) {
    memoryBuckets.set(bucketId, { count: 1, expiresAt: expiresAtMs });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

export async function enforceRateLimit(opts: {
  scope: string;
  key: string;
  limit: number;
  windowMs?: number;
  rawBucketId?: string;
  message?: string;
}): Promise<{ count: number; remaining: number; resetAt: Date }> {
  const windowMs = opts.windowMs ?? 15 * 60 * 1000;
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs);
  const expiresAtMs = (windowStart + 1) * windowMs;
  const expiresAt = new Date(expiresAtMs);
  const bucketId =
    opts.rawBucketId ??
    createHash('sha256').update(`${opts.scope}:${opts.key}:${windowStart}`).digest('hex');

  if (process.env.RATE_LIMIT_STORE === 'memory') {
    const count = consumeMemoryBucket(bucketId, expiresAtMs);
    if (count > opts.limit) {
      const retryAfter = Math.max(1, Math.ceil((expiresAtMs - now) / 1000));
      throw new RateLimitError(
        opts.message ?? 'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
        retryAfter
      );
    }
    return {
      count,
      remaining: Math.max(0, opts.limit - count),
      resetAt: expiresAt,
    };
  }

  if (Math.random() < 0.02) {
    void db.rateLimitBucket?.deleteMany?.({ where: { expiresAt: { lte: new Date(now) } } }).catch(() => {});
  }

  let count: number;
  try {
    const bucket = await db.rateLimitBucket.upsert({
      where: { id: bucketId },
      create: { id: bucketId, count: 1, expiresAt },
      update: { count: { increment: 1 } },
    });
    count = bucket.count;
  } catch (error) {
    const failClosed = process.env.NODE_ENV === 'production' || process.env.RATE_LIMIT_FAIL_CLOSED === '1';
    if (!failClosed && isUninitializedSchemaError(error)) {
      count = consumeMemoryBucket(bucketId, expiresAtMs);
    } else {
      throw error;
    }
  }

  if (count > opts.limit) {
    const retryAfter = Math.max(1, Math.ceil((expiresAtMs - now) / 1000));
    throw new RateLimitError(
      opts.message ?? 'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
      retryAfter
    );
  }

  return {
    count,
    remaining: Math.max(0, opts.limit - count),
    resetAt: expiresAt,
  };
}
