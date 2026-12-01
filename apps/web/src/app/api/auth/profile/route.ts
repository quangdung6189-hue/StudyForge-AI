import { randomBytes } from 'node:crypto';
import { db, transaction } from '@studyforge/db';
import { ProfileUpdateSchema } from '@studyforge/contracts';
import {
  hashPassword,
  hashToken,
  invalidateSessionCache,
  requireUser,
  sessionTtlMs,
  setSessionCookie,
  verifyPassword,
} from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';

export const runtime = 'nodejs';

function toProfileDTO(user: {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerifiedAt: Date | null;
  googleSubject: string | null;
  passwordHash: string | null;
  createdAt: Date;
  lastLoginAt: Date | null;
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    googleLinked: Boolean(user.googleSubject),
    hasPassword: Boolean(user.passwordHash),
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

export async function GET() {
  try {
    const user = await requireUser();
    const dbUser = await db.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        emailVerifiedAt: true,
        googleSubject: true,
        passwordHash: true,
        createdAt: true,
        lastLoginAt: true,
      },
    });
    if (!dbUser) {
      throw Object.assign(new Error('Bạn cần đăng nhập.'), { code: 'UNAUTHORIZED' });
    }
    return ok({ user: toProfileDTO(dbUser) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser();
    await enforceRateLimit({
      scope: 'auth:profile',
      key: user.id,
      limit: rateLimitFor('auth'),
      message: 'Quá nhiều lần cập nhật hồ sơ. Vui lòng thử lại sau.',
    });

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return invalid('Dữ liệu cập nhật hồ sơ không hợp lệ.');
    }

    const parsed = ProfileUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      return invalid(parsed.error.issues[0]?.message || 'Dữ liệu cập nhật hồ sơ không hợp lệ.');
    }

    const dbUser = await db.user.findUnique({
      where: { id: user.id },
      select: { id: true, passwordHash: true },
    });
    if (!dbUser) {
      throw Object.assign(new Error('Bạn cần đăng nhập.'), { code: 'UNAUTHORIZED' });
    }

    const updateData: { name?: string; passwordHash?: string } = {};
    if (parsed.data.name !== undefined) {
      updateData.name = parsed.data.name;
    }

    if (parsed.data.newPassword !== undefined) {
      if (dbUser.passwordHash !== null) {
        if (!parsed.data.currentPassword) {
          return invalid('Vui lòng nhập mật khẩu hiện tại để đổi mật khẩu mới.');
        }
        const matched = await verifyPassword(parsed.data.currentPassword, dbUser.passwordHash);
        if (!matched) {
          throw Object.assign(new Error('Mật khẩu hiện tại không chính xác.'), { code: 'FORBIDDEN' });
        }
      }
      updateData.passwordHash = await hashPassword(parsed.data.newPassword);
    }

    let rotatedSession: { token: string; expiresAt: Date } | null = null;
    const updated = await transaction(async tx => {
      const nextUser = await tx.user.update({
        where: { id: user.id },
        data: updateData,
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          emailVerifiedAt: true,
          googleSubject: true,
          passwordHash: true,
          createdAt: true,
          lastLoginAt: true,
        },
      });
      if (updateData.passwordHash !== undefined) {
        await tx.session.deleteMany({ where: { userId: user.id } });
        const token = randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + sessionTtlMs());
        await tx.session.create({
          data: {
            userId: user.id,
            tokenHash: hashToken(token),
            expiresAt,
          },
        });
        rotatedSession = { token, expiresAt };
      }
      return nextUser;
    });

    if (rotatedSession) {
      const { token, expiresAt } = rotatedSession;
      invalidateSessionCache({ userId: user.id });
      await setSessionCookie(token, expiresAt);
    } else if (updateData.name !== undefined) {
      invalidateSessionCache({ userId: user.id });
    }

    return ok({ success: true, user: toProfileDTO(updated) });
  } catch (error) {
    return apiError(error);
  }
}
