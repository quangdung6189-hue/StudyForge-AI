import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { apiError, invalid, ok } from '@/server/http';
import { addStudyCard } from '@/server/learning';

const DeckIdSchema = z.string().trim().min(1).max(80);
const CreateCardSchema = z.strictObject({
  front: z.string().trim().min(1).max(6000),
  back: z.string().trim().min(1).max(4000),
  explanation: z.string().max(6000).default(''),
  citation: z.string().max(600).default(''),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const rawId = decodeURIComponent((await context.params).id);
    const deckParsed = DeckIdSchema.safeParse(rawId);
    if (!deckParsed.success) return invalid('Mã bộ thẻ không hợp lệ.');

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return invalid('Dữ liệu thẻ ôn tập không hợp lệ.');
    }
    const parsed = CreateCardSchema.safeParse(rawBody);
    if (!parsed.success) return invalid('Vui lòng nhập đầy đủ mặt trước và mặt sau của thẻ.');

    return ok(await addStudyCard(user.id, deckParsed.data, parsed.data), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
