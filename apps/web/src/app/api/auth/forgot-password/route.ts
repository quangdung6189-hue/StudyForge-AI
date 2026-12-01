import { randomBytes } from 'node:crypto';
import { db, transaction } from '@studyforge/db';
import { ForgotPasswordSchema } from '@studyforge/contracts';
import { hashToken } from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { sendPasswordResetEmail } from '@/server/mail';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export const runtime = 'nodejs';

const GENERIC_MESSAGE = 'Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi.';

export async function POST(req: Request) {
  try {
    const ip = extractClientIp(req);
    const authLimit = rateLimitFor('auth');
    await enforceRateLimit({
      scope: 'auth:forgot:ip',
      key: ip,
      limit: authLimit,
      message: 'Quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau.',
    });

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return invalid('Email không hợp lệ.');
    }

    const parsed = ForgotPasswordSchema.safeParse(raw);
    if (!parsed.success) {
      return invalid('Email không hợp lệ.');
    }

    const email = parsed.data.email;
    await enforceRateLimit({
      scope: 'auth:forgot:email',
      key: `${ip}:${email}`,
      limit: authLimit,
      message: 'Quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau.',
    });

    const user = await db.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true },
    });

    if (user) {
      const rawToken = randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await transaction(async tx => {
        await tx.verificationToken.deleteMany({
          where: { userId: user.id, purpose: 'reset_password' },
        });
        await tx.verificationToken.create({
          data: {
            userId: user.id,
            tokenHash: hashToken(rawToken),
            purpose: 'reset_password',
            expiresAt,
          },
        });
      });

      await sendPasswordResetEmail({ to: user.email, name: user.name, token: rawToken });
    }

    return ok({ success: true, message: GENERIC_MESSAGE });
  } catch (error) {
    return apiError(error);
  }
}
