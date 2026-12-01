import { SaveAnswersSchema } from '@studyforge/contracts';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { requireGuestTokenHash, savePublicAttemptAnswers } from '@/server/public-attempts';
import { enforceRateLimit, extractClientIp, rateLimitFor } from '@/server/rate-limit';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const guestTokenHash = await requireGuestTokenHash(req);
    const id = parseUuidParam((await context.params).id);
    const ip = extractClientIp(req);

    await enforceRateLimit({
      scope: 'public:attempt:save',
      key: `${ip}:${id}`,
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

    const result = await savePublicAttemptAnswers({
      guestTokenHash,
      attemptId: id,
      answers: parsed.data.answers,
    });
    return ok(result);
  } catch (err) {
    return apiError(err);
  }
}
