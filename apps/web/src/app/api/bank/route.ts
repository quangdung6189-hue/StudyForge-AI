import { z } from 'zod';
import { IdSchema } from '@studyforge/contracts';
import { requireUser } from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { listBankQuestionsPage } from '@/server/learning';

const BankPaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const parsedPage = BankPaginationSchema.safeParse({
      page: url.searchParams.get('page') ?? undefined,
      limit: url.searchParams.get('limit') ?? undefined,
    });
    if (!parsedPage.success) return invalid('Tham số phân trang không hợp lệ.');

    const documentId = url.searchParams.get('documentId') ?? undefined;
    if (documentId && !IdSchema.safeParse(documentId).success) {
      return invalid('Mã tài liệu không hợp lệ.');
    }

    const type = url.searchParams.get('type') ?? undefined;
    const difficulty = url.searchParams.get('difficulty') ?? undefined;
    const tag = url.searchParams.get('tag') ?? undefined;
    const search = url.searchParams.get('search') ?? undefined;

    return ok(
      await listBankQuestionsPage(user.id, {
        page: parsedPage.data.page,
        limit: parsedPage.data.limit,
        type,
        difficulty,
        documentId,
        tag,
        search,
      })
    );
  } catch (error) { return apiError(error); }
}
