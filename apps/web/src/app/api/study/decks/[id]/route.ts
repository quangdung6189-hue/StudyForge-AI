import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { deleteStudyDeck, renameStudyDeck } from '@/server/learning';

const DeckIdSchema = z.string().trim().min(1).max(80);
const RenameSchema = z.strictObject({
  title: z.string().trim().min(1).max(80),
});

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const rawId = decodeURIComponent((await context.params).id);
    const deckParsed = DeckIdSchema.safeParse(rawId);
    if (!deckParsed.success) return invalid('Mã bộ thẻ không hợp lệ.');

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return invalid('Dữ liệu đổi tên bộ thẻ không hợp lệ.');
    }
    const parsed = RenameSchema.safeParse(rawBody);
    if (!parsed.success) return invalid('Tên bộ thẻ phải từ 1 đến 80 ký tự.');

    return ok(await renameStudyDeck(user.id, deckParsed.data, parsed.data.title));
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const rawId = decodeURIComponent((await context.params).id);
    const deckParsed = DeckIdSchema.safeParse(rawId);
    if (!deckParsed.success) return invalid('Mã bộ thẻ không hợp lệ.');

    return ok(await deleteStudyDeck(user.id, deckParsed.data));
  } catch (error) {
    return apiError(error);
  }
}
