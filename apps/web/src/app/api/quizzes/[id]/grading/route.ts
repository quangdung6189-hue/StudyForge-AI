import { z } from 'zod';
import { PaginationSchema } from '@studyforge/contracts';
import { requireRole } from '@/server/auth';
import { apiError, body, invalid, ok, parseUuidParam } from '@/server/http';
import { confirmGrade, gradingQueue, suggestGrade } from '@/server/learning';
import { enforceRateLimit, rateLimitFor } from '@/server/rate-limit';

export const maxDuration = 60;
const Schema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('suggest'), recordId: z.string().uuid(), questionId: z.string().uuid() }),
  z.strictObject({ action: z.literal('confirm'), recordId: z.string().uuid(), questionId: z.string().uuid(), points: z.number().min(0).max(100), feedback: z.string().max(600).default('') }),
]);
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(['teacher', 'admin']);
    const id = parseUuidParam((await context.params).id);
    const url = new URL(req.url);
    const rawPage = url.searchParams.get('page');
    const rawLimit = url.searchParams.get('limit');
    const rawStatus = url.searchParams.get('status');
    let page: number | undefined;
    let limit: number | undefined;
    if (rawPage !== null || rawLimit !== null) {
      const parsed = PaginationSchema.safeParse({
        page: rawPage ?? undefined,
        limit: rawLimit ?? undefined,
      });
      if (!parsed.success) return invalid('Tham số phân trang không hợp lệ.');
      page = parsed.data.page;
      limit = parsed.data.limit;
    }
    const status = rawStatus === 'todo' || rawStatus === 'all' ? rawStatus : undefined;
    return ok(await gradingQueue(user.id, id, { page, limit, status }));
  } catch (error) { return apiError(error); }
}
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(['teacher', 'admin']);
    const id = parseUuidParam((await context.params).id);
    const parsed = Schema.safeParse(await body(req));
    if (!parsed.success) return invalid();
    const input = parsed.data;
    if (input.action === 'suggest') {
      await enforceRateLimit({
        scope: 'ai:grade',
        key: user.id,
        limit: rateLimitFor('ai'),
      });
      return ok(await suggestGrade(user.id, input.recordId, input.questionId, id));
    }
    return ok(await confirmGrade(user.id, input.recordId, input.questionId, input.points, input.feedback, id));
  } catch (error) { return apiError(error); }
}
