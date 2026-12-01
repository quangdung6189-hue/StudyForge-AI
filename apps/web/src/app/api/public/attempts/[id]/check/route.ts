import { PublicAttemptCheckSchema } from '@studyforge/contracts';
import { apiError, body, invalid, ok, parseUuidParam } from '@/server/http';
import { checkPublicPracticeAnswer, requireGuestTokenHash } from '@/server/public-attempts';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const guestTokenHash = await requireGuestTokenHash(req);
    const id = parseUuidParam((await context.params).id);
    const ip = extractClientIp(req);

    await enforceRateLimit({
      scope: 'public:attempt:check',
      key: ip,
      limit: rateLimitFor('attempt'),
    });

    const parsed = PublicAttemptCheckSchema.safeParse(await body(req));
    if (!parsed.success) {
      return invalid('Hãy chọn hoặc nhập đáp án trước khi kiểm tra.');
    }

    const feedback = await checkPublicPracticeAnswer({
      guestTokenHash,
      attemptId: id,
      questionId: parsed.data.questionId,
      values: parsed.data.values,
    });
    return ok(feedback);
  } catch (err) {
    return apiError(err);
  }
}
