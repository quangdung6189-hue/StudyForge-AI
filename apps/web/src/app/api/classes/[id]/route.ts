import { requireRole, requireUser } from '@/server/auth';
import { apiError, ok, parseUuidParam } from '@/server/http';
import { deleteClassroom, getClassroom } from '@/server/learning';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = parseUuidParam((await context.params).id);
    return ok(await getClassroom(user.id, id));
  }
  catch (error) { return apiError(error); }
}
export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(['teacher', 'admin']);
    const id = parseUuidParam((await context.params).id);
    return ok(await deleteClassroom(user.id, id));
  }
  catch (error) { return apiError(error); }
}
