import { createHash, randomBytes } from 'node:crypto';
import { cache } from 'react';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { db, readWithRetry } from '@studyforge/db';
import type { UserDTO } from '@studyforge/contracts';

export const SESSION_COOKIE_NAME = 'studyforge_session';

const SESSION_CACHE_TTL_MS = 60_000;
const SESSION_CACHE_MAX = 500;

type CachedSession = {
  user: UserDTO;
  expiresAtMs: number;
  cacheUntilMs: number;
};

const globalAuth = globalThis as unknown as {
  studyforgeSessionCache?: Map<string, CachedSession>;
};

function sessionCache(): Map<string, CachedSession> {
  return (globalAuth.studyforgeSessionCache ??= new Map());
}

export function invalidateSessionCache(target: { tokenHash?: string; userId?: string }): void {
  const store = sessionCache();
  if (target.tokenHash) {
    store.delete(target.tokenHash);
  }
  if (target.userId) {
    for (const [key, entry] of store) {
      if (entry.user.id === target.userId) {
        store.delete(key);
      }
    }
  }
}

/**
 * Store a freshly issued session so the first page after sign-in (or OAuth) skips a
 * session lookup. Requires the raw token, which only the issuer holds.
 */
export function primeSessionCache(
  token: string,
  user: UserDTO,
  expiresAt: Date,
): void {
  if (process.env.VITEST) return;
  const store = sessionCache();
  if (store.size >= SESSION_CACHE_MAX) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }
  store.set(hashToken(token), {
    user,
    expiresAtMs: expiresAt.getTime(),
    cacheUntilMs: Date.now() + SESSION_CACHE_TTL_MS,
  });
}

/** Read the minimal user fields for cache priming after an external sign-in flow. */
export async function getUserDTOById(userId: string): Promise<UserDTO | null> {
  const user = await readWithRetry(() => db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true },
  }));
  if (!user) return null;
  return { id: user.id, email: user.email, name: user.name, role: user.role as 'student' | 'teacher' | 'admin' };
}

export function sessionTtlMs(): number {
  const raw = Number(process.env.SESSION_TTL_DAYS);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(90, Math.floor(raw)) : 7;
  return days * 24 * 60 * 60 * 1000;
}

export function bcryptRounds(): number {
  const raw = Number(process.env.AUTH_BCRYPT_ROUNDS);
  const minRounds = process.env.NODE_ENV === 'production' ? 10 : 4;
  if (!Number.isFinite(raw) || raw < 1) return 12;
  return Math.min(14, Math.max(minRounds, Math.floor(raw)));
}

export class AuthError extends Error {
  constructor(public readonly code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'INVALID_INPUT', message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  const bytes = Buffer.byteLength(password, 'utf8');
  if (bytes > 72) throw new AuthError('INVALID_INPUT', 'Mật khẩu vượt quá giới hạn 72 bytes của thuật toán');
  return bcrypt.hash(password, bcryptRounds());
}

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  if (!hash || Buffer.byteLength(password, 'utf8') > 72) return false;
  return bcrypt.compare(password, hash);
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + sessionTtlMs());

  await db.session.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
    },
  });

  return { token, expiresAt };
}

/**
 * Issue a session and record the login timestamp in one batched transaction.
 * Prisma sends a batch transaction in a single protocol round trip; two separate
 * awaits cost two (~340 ms each when the app and database are in different regions).
 */
export async function createSessionWithLoginAudit(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + sessionTtlMs());
  const now = new Date();
  await db.$transaction([
    db.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } }),
    db.user.update({ where: { id: userId }, data: { lastLoginAt: now } }),
  ]);
  return { token, expiresAt };
}

export async function setSessionCookie(token: string, expiresAt: Date, options?: { secure: boolean }) {
  const cookieStore = await cookies();
  // OAuth passes the protocol of its validated public origin, not request headers.
  const secureCookie = options?.secure ?? (process.env.COOKIE_SECURE === '0'
    ? false
    : process.env.COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production');
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: secureCookie,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    const tokenHash = hashToken(token);
    invalidateSessionCache({ tokenHash });
    await db.session.deleteMany({ where: { tokenHash } }).catch(() => {});
  }
  cookieStore.delete(SESSION_COOKIE_NAME);
}

export const getSessionUser = cache(async (): Promise<UserDTO | null> => {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;

    const tokenHash = hashToken(token);
    const now = Date.now();
    const useCache = !process.env.VITEST;
    const store = sessionCache();

    if (useCache) {
      const cached = store.get(tokenHash);
      if (cached) {
        if (now < cached.cacheUntilMs && now < cached.expiresAtMs) {
          return cached.user;
        }
        store.delete(tokenHash);
      }
    }

    const session = await readWithRetry(() => db.session.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        expiresAt: true,
        user: { select: { id: true, email: true, name: true, role: true } },
      },
    }));

    if (!session || session.expiresAt.getTime() < Date.now()) {
      store.delete(tokenHash);
      if (session) {
        await db.session.delete({ where: { id: session.id } }).catch(() => {});
      }
      return null;
    }

    const { user } = session;
    const dto: UserDTO = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role as 'student' | 'teacher' | 'admin',
    };

    if (useCache) {
      if (store.size >= SESSION_CACHE_MAX) {
        const oldestKey = store.keys().next().value;
        if (oldestKey) store.delete(oldestKey);
      }
      store.set(tokenHash, {
        user: dto,
        expiresAtMs: session.expiresAt.getTime(),
        cacheUntilMs: Date.now() + SESSION_CACHE_TTL_MS,
      });
    }

    return dto;
  } catch {
    return null;
  }
});

/** Strict guard: throws 401 if user is unauthenticated. ZERO GUEST BYPASS. */
export async function requireUser(): Promise<UserDTO> {
  const user = await getSessionUser();
  if (!user) {
    throw new AuthError('UNAUTHORIZED', 'Vui lòng đăng nhập để sử dụng tính năng này');
  }
  return user;
}

export async function requireRole(allowedRoles: Array<'student' | 'teacher' | 'admin'>): Promise<UserDTO> {
  const user = await requireUser();
  if (!allowedRoles.includes(user.role)) {
    throw new AuthError('FORBIDDEN', 'Bạn không có quyền thực hiện hành động này');
  }
  return user;
}
