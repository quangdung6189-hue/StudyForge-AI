import { PublicAttemptStartSchema } from '@studyforge/contracts';
import { apiError, invalid, ok } from '@/server/http';
import {
  GUEST_COOKIE_NAME,
  guestCookieOptions,
  hashGuestToken,
  issueGuestToken,
  readGuestToken,
  startPublicAttempt,
} from '@/server/public-attempts';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export async function POST(req: Request) {
  try {
    const ip = extractClientIp(req);
    await enforceRateLimit({
      scope: 'public:attempt:start',
      key: ip,
      limit: rateLimitFor('attempt'),
    });

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return invalid('Dữ liệu gửi lên chưa hợp lệ');
    }

    const parsed = PublicAttemptStartSchema.safeParse(rawBody);
    if (!parsed.success) {
      return invalid('Mã đề thi hoặc thông tin thí sinh chưa hợp lệ');
    }

    const existingRawToken = await readGuestToken(req);
    const issued = existingRawToken
      ? { rawToken: existingRawToken, tokenHash: hashGuestToken(existingRawToken) }
      : issueGuestToken();

    const attempt = await startPublicAttempt({
      guestTokenHash: issued.tokenHash,
      shareCode: parsed.data.shareCode,
      guestName: parsed.data.guestName,
      retry: parsed.data.retry,
    });

    const response = ok(attempt);
    response.cookies.set(GUEST_COOKIE_NAME, issued.rawToken, guestCookieOptions());
    return response;
  } catch (err) {
    return apiError(err);
  }
}
