import { transaction } from '@studyforge/db';
import { ResetPasswordSchema } from '@studyforge/contracts';
import { hashPassword, hashToken, invalidateSessionCache } from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await enforceRateLimit({
      scope: 'auth:reset',
      key: extractClientIp(req),
      limit: rateLimitFor('auth'),
      message: 'Quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau.',
    });

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return invalid('Dữ liệu đặt lại mật khẩu không hợp lệ.');
    }

    const parsed = ResetPasswordSchema.safeParse(raw);
    if (!parsed.success) {
      return invalid(parsed.error.issues[0]?.message || 'Mã đặt lại hoặc mật khẩu mới không hợp lệ.');
    }

    const newHash = await hashPassword(parsed.data.password);
    const tokenHash = hashToken(parsed.data.token);

    await transaction(async tx => {
      const now = new Date();
      const row = await tx.verificationToken.findUnique({ where: { tokenHash } });
      if (!row || row.purpose !== 'reset_password' || row.expiresAt.getTime() <= now.getTime()) {
        throw Object.assign(new Error('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.'), { code: 'INVALID_INPUT' });
      }
      const consumed = await tx.verificationToken.deleteMany({
        where: { id: row.id, tokenHash, purpose: 'reset_password', expiresAt: { gt: now } },
      });
      if (consumed.count !== 1) {
        throw Object.assign(new Error('Liên kết đặt lại mật khẩu đã được sử dụng hoặc hết hạn.'), { code: 'INVALID_INPUT' });
      }
      const user = await tx.user.findUnique({
        where: { id: row.userId },
        select: { id: true, emailVerifiedAt: true },
      });
      if (!user) {
        throw Object.assign(new Error('Tài khoản không tồn tại.'), { code: 'NOT_FOUND' });
      }
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHash,
          emailVerifiedAt: user.emailVerifiedAt ?? now,
        },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      invalidateSessionCache({ userId: user.id });
    });

    return ok({ success: true, message: 'Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.' });
  } catch (error) {
    return apiError(error);
  }
}
