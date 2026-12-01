import { SaveAnswersSchema } from '@studyforge/contracts';
import { requireUser } from '@/server/auth';
import { saveAttemptAnswers } from '@/server/data-access';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = parseUuidParam((await context.params).id);
    await enforceRateLimit({
      scope: 'attempt:save',
      key: `${user.id}:${id}`,
      limit: Math.max(rateLimitFor('attempt') * 5, 300),
    });

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return invalid('Dữ liệu câu trả lời không hợp lệ');
    }

    const parsed = SaveAnswersSchema.safeParse(raw);
    if (!parsed.success) {
      return invalid('Dữ liệu câu trả lời không hợp lệ');
    }

    const result = await saveAttemptAnswers(user.id, id, parsed.data.answers);
    return ok(result);
  } catch (err) {
    return apiError(err);
  }
}
