import { cookies } from 'next/headers';
import { z } from 'zod';
import { db } from '@studyforge/db';
import {
  clearSessionCookie,
  hashToken,
  invalidateSessionCache,
  requireUser,
  SESSION_COOKIE_NAME,
} from '@/server/auth';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';

export const runtime = 'nodejs';

const SessionDeleteBodySchema = z.strictObject({
  scope: z.enum(['others', 'all']).optional(),
  sessionId: z.string().uuid().optional(),
});

async function currentSessionHash(): Promise<string | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return raw ? hashToken(raw) : null;
}

export async function GET() {
  try {
    const user = await requireUser();
    const activeHash = await currentSessionHash();
    const now = new Date();

    const rows = await db.session.findMany({
      where: { userId: user.id, expiresAt: { gt: now } },
      select: { id: true, tokenHash: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    return ok({
      sessions: rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        isCurrent: Boolean(activeHash && row.tokenHash === activeHash),
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireUser();
    await enforceRateLimit({
      scope: 'auth:sessions',
      key: user.id,
      limit: rateLimitFor('auth'),
      message: 'Quá nhiều thao tác quản lý phiên đăng nhập. Vui lòng thử lại sau.',
    });

    const url = new URL(req.url);
    const queryScope = url.searchParams.get('scope');
    const queryId = url.searchParams.get('id');

    let scope: 'others' | 'all' | undefined;
    let sessionId: string | undefined;

    if (queryScope === 'others' || queryScope === 'all') {
      scope = queryScope;
    } else if (queryId) {
      sessionId = parseUuidParam(queryId, 'Mã phiên đăng nhập không hợp lệ.');
    } else {
      const raw = await req.json().catch(() => null);
      const parsed = SessionDeleteBodySchema.safeParse(raw);
      if (!parsed.success || (!parsed.data.scope && !parsed.data.sessionId)) {
        return invalid('Vui lòng chỉ định phiên hoặc phạm vi thu hồi hợp lệ.');
      }
      scope = parsed.data.scope;
      sessionId = parsed.data.sessionId;
    }

    const activeHash = await currentSessionHash();

    if (scope === 'all') {
      const result = await db.session.deleteMany({ where: { userId: user.id } });
      invalidateSessionCache({ userId: user.id });
      await clearSessionCookie();
      return ok({ revoked: result.count, signedOutCurrent: true });
    }

    if (scope === 'others') {
      if (!activeHash) {
        return invalid('Không xác định được phiên hiện tại.');
      }
      const result = await db.session.deleteMany({
        where: { userId: user.id, tokenHash: { not: activeHash } },
      });
      invalidateSessionCache({ userId: user.id });
      return ok({ revoked: result.count, signedOutCurrent: false });
    }

    if (sessionId) {
      const target = await db.session.findFirst({
        where: { id: sessionId, userId: user.id },
        select: { id: true, tokenHash: true },
      });
      if (!target) {
        throw Object.assign(new Error('Không tìm thấy phiên đăng nhập này.'), { code: 'NOT_FOUND' });
      }
      await db.session.delete({ where: { id: target.id } });
      invalidateSessionCache({ tokenHash: target.tokenHash });
      const isCurrent = Boolean(activeHash && target.tokenHash === activeHash);
      if (isCurrent) {
        await clearSessionCookie();
      }
      return ok({ revoked: 1, signedOutCurrent: isCurrent });
    }

    return invalid('Yêu cầu thu hồi phiên không hợp lệ.');
  } catch (error) {
    return apiError(error);
  }
}
