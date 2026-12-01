import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { removeMember } from '@/server/learning';

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = parseUuidParam((await context.params).id);
    const memberId = new URL(req.url).searchParams.get('userId') ?? user.id;
    if (!z.string().uuid().safeParse(memberId).success) return invalid();
    return ok(await removeMember(user.id, id, memberId));
  } catch (error) { return apiError(error); }
}
