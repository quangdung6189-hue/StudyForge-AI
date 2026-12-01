import { randomBytes } from 'node:crypto';
import { db, transaction } from '@studyforge/db';
import { hashToken, requireUser } from '@/server/auth';
import { apiError, ok } from '@/server/http';
import { sendVerificationEmail } from '@/server/mail';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';

export const runtime = 'nodejs';

export async function POST() {
  try {
    const user = await requireUser();
    await enforceRateLimit({
      scope: 'auth:resend-verification',
      key: user.id,
      limit: rateLimitFor('auth'),
      message: 'Bạn vừa gửi yêu cầu xác minh. Vui lòng thử lại sau.',
    });

    const dbUser = await db.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, name: true, emailVerifiedAt: true },
    });
    if (!dbUser) {
      throw Object.assign(new Error('Bạn cần đăng nhập.'), { code: 'UNAUTHORIZED' });
    }
    if (dbUser.emailVerifiedAt) {
      return ok({ success: true, alreadyVerified: true });
    }

    const rawToken = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await transaction(async tx => {
      await tx.verificationToken.deleteMany({
        where: { userId: dbUser.id, purpose: 'verify_email' },
      });
      await tx.verificationToken.create({
        data: {
          userId: dbUser.id,
          tokenHash: hashToken(rawToken),
          purpose: 'verify_email',
          expiresAt,
        },
      });
    });

    await sendVerificationEmail({ to: dbUser.email, name: dbUser.name, token: rawToken });
    return ok({ success: true, alreadyVerified: false });
  } catch (error) {
    return apiError(error);
  }
}
