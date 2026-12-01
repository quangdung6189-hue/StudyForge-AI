import { requireUser } from '@/server/auth';
import { apiError, ok, parseUuidParam } from '@/server/http';
import { getAttemptHistoryDetail } from '@/server/learning';

export async function GET(_req: Request, context: { params: Promise<{ attemptId: string }> }) {
  try {
    const user = await requireUser();
    const attemptId = parseUuidParam((await context.params).attemptId);
    return ok(await getAttemptHistoryDetail(user.id, attemptId));
  } catch (error) {
    return apiError(error);
  }
}
