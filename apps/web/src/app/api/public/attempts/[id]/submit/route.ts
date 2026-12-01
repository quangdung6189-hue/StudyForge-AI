import { AttemptSubmitBodySchema, type AnswerMap } from '@studyforge/contracts';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { requireGuestTokenHash, submitPublicAttempt } from '@/server/public-attempts';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const guestTokenHash = await requireGuestTokenHash(req);
    const id = parseUuidParam((await context.params).id);
    const ip = extractClientIp(req);

    await enforceRateLimit({
      scope: 'public:attempt:submit',
      key: ip,
      limit: rateLimitFor('attempt'),
    });

    const rawText = await req.text();
    let answers: AnswerMap | undefined;
    let violations: number | undefined;
    if (rawText.trim().length > 0) {
      let rawJson: unknown;
      try {
        rawJson = JSON.parse(rawText);
      } catch {
        return invalid('Dữ liệu nộp bài không hợp lệ.');
      }
      const parsed = AttemptSubmitBodySchema.safeParse(rawJson);
      if (!parsed.success) {
        return invalid('Dữ liệu câu trả lời không hợp lệ.');
      }
      answers = parsed.data.answers;
      violations = parsed.data.violations;
    }

    const result = await submitPublicAttempt({
      guestTokenHash,
      attemptId: id,
      answers,
      violations,
    });
    return ok(result);
  } catch (err) {
    return apiError(err);
  }
}
