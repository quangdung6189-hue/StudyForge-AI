import { transaction } from '@studyforge/db';
import { TokenSchema } from '@studyforge/contracts';
import { hashToken } from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    await enforceRateLimit({
      scope: 'auth:verify',
      key: extractClientIp(req),
      limit: rateLimitFor('auth'),
      message: 'Quá nhiều yêu cầu xác minh. Vui lòng thử lại sau.',
    });

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return invalid('Mã xác minh không hợp lệ.');
    }

    const parsed = TokenSchema.safeParse(raw);
    if (!parsed.success) {
      return invalid('Mã xác minh không hợp lệ hoặc đã hết hạn.');
    }

    const tokenHash = hashToken(parsed.data.token);
    const updatedUser = await transaction(async tx => {
      const now = new Date();
      const row = await tx.verificationToken.findUnique({ where: { tokenHash } });
      if (!row || row.purpose !== 'verify_email' || row.expiresAt.getTime() <= now.getTime()) {
        throw Object.assign(new Error('Liên kết xác minh không hợp lệ hoặc đã hết hạn.'), { code: 'INVALID_INPUT' });
      }
      const consumed = await tx.verificationToken.deleteMany({
        where: { id: row.id, tokenHash, purpose: 'verify_email', expiresAt: { gt: now } },
      });
      if (consumed.count !== 1) {
        throw Object.assign(new Error('Liên kết xác minh đã được sử dụng hoặc hết hạn.'), { code: 'INVALID_INPUT' });
      }
      return tx.user.update({
        where: { id: row.userId },
        data: { emailVerifiedAt: now },
        select: { id: true, emailVerifiedAt: true },
      });
    });

    return ok({
      success: true,
      emailVerifiedAt: updatedUser.emailVerifiedAt?.toISOString() ?? null,
    });
  } catch (error) {
    return apiError(error);
  }
}
