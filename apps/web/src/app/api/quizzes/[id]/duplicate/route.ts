import { z } from 'zod';
import { requireRole } from '@/server/auth';
import { duplicateOwnedQuiz } from '@/server/data-access';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';

const DuplicateSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(['teacher', 'admin']);
    const quizId = parseUuidParam((await context.params).id);
    const rawText = await req.text();
    let title: string | undefined;
    if (rawText.trim().length > 0) {
      let raw: unknown;
      try {
        raw = JSON.parse(rawText);
      } catch {
        return invalid('Dữ liệu nhân bản đề không hợp lệ.');
      }
      const parsed = DuplicateSchema.safeParse(raw);
      if (!parsed.success) return invalid('Tên đề thi không hợp lệ.');
      title = parsed.data.title;
    }
    const result = await duplicateOwnedQuiz(user.id, quizId, title);
    return ok(result, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
