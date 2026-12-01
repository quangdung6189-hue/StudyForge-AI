import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { apiError, body, invalid, ok, parseUuidParam } from '@/server/http';
import { DifficultySchema } from '@studyforge/contracts';
import { deleteBankQuestion, updateBankQuestion } from '@/server/learning';

const Schema = z.strictObject({
  tags: z.array(z.string().max(40)).max(12).optional(),
  difficulty: DifficultySchema.optional(),
  topic: z.string().max(200).optional(),
  stem: z.string().trim().min(1).max(8000).optional(),
  explanation: z.string().trim().min(1).max(8000).optional(),
  points: z.number().positive().max(100).optional(),
  rubric: z.string().max(2000).nullable().optional(),
}).refine(v => Object.keys(v).length > 0, 'Cần cung cấp dữ liệu cần cập nhật.');

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = parseUuidParam((await context.params).id);
    const parsed = Schema.safeParse(await body(req));
    if (!parsed.success) return invalid();
    return ok(await updateBankQuestion(user.id, id, parsed.data));
  } catch (error) { return apiError(error); }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = parseUuidParam((await context.params).id);
    return ok(await deleteBankQuestion(user.id, id));
  } catch (error) { return apiError(error); }
}
