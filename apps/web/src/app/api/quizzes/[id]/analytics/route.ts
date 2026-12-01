import { PaginationSchema } from '@studyforge/contracts';
import { requireRole } from '@/server/auth';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { quizAnalytics, quizAnalyticsCsv } from '@/server/learning';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(['teacher', 'admin']);
    const id = parseUuidParam((await context.params).id);
    const url = new URL(req.url);
    if (url.searchParams.get('format') === 'csv') {
      const csv = await quizAnalyticsCsv(user.id, id);
      return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="ket-qua-${id.slice(0, 8)}.csv"`, 'Cache-Control': 'no-store' } });
    }
    const rawPage = url.searchParams.get('page');
    const rawLimit = url.searchParams.get('limit');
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
    return ok(await quizAnalytics(user.id, id, { page, limit }));
  } catch (error) { return apiError(error); }
}
