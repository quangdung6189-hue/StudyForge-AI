import { AttemptSubmitBodySchema, type AnswerMap } from '@studyforge/contracts';
import { requireUser } from '@/server/auth';
import { submitQuizAttempt } from '@/server/data-access';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = parseUuidParam((await context.params).id);
    await enforceRateLimit({
      scope: 'attempt:submit',
      key: user.id,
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

    const result = await submitQuizAttempt(user.id, id, answers, violations);
    return ok(result);
  } catch (err) {
    return apiError(err);
  }
}
