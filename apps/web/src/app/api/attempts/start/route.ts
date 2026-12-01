import { requireUser } from '@/server/auth';
import { startQuizAttempt } from '@/server/data-access';
import { apiError, invalid, ok } from '@/server/http';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';
import { AttemptStartSchema } from '@studyforge/contracts';

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    await enforceRateLimit({
      scope: 'attempt:start',
      key: user.id,
      limit: rateLimitFor('attempt'),
    });

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return invalid('Dữ liệu gửi lên chưa hợp lệ');
    }
    const parse = AttemptStartSchema.safeParse(rawBody);
    if (!parse.success) {
      return invalid('Mã đề thi hoặc ID không hợp lệ');
    }

    const { quizId, shareCode, retry } = parse.data;
    const attempt = await startQuizAttempt(user, { quizId, shareCode, retry });
    return ok(attempt);
  } catch (err) {
    return apiError(err);
  }
}
