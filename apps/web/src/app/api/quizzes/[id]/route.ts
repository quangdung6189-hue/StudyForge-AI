import { z } from 'zod';
import { requireRole, requireUser } from '@/server/auth';
import { deleteOwnedQuiz, getOwnedQuiz, updateOwnedQuizQuestions, updateOwnedQuizSettings } from '@/server/data-access';
import { apiError, invalid, ok, parseUuidParam } from '@/server/http';
import { parseQuizMode, parseQuizSettings, stripQuizMetadata } from '@/server/quiz-settings';
import { QuestionListSchema, QuizSettingsPatchSchema } from '@studyforge/contracts';

const QuizUpdateSchema = z.object({
  questions: QuestionListSchema.optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  durationMinutes: z.number().int().min(1).max(1440).optional(),
  allowReview: z.boolean().optional(),
  deadline: z.iso.datetime().nullable().optional(),
  isPublished: z.boolean().optional(),
  mode: z.enum(['exam', 'practice']).optional(),
  opensAt: z.iso.datetime().nullable().optional(),
  maxAttempts: z.number().int().min(1).max(50).nullable().optional(),
  quizSettings: QuizSettingsPatchSchema.optional(),
  passingScore: z.number().int().min(10).max(100).optional(),
}).refine(data => Object.keys(data).length > 0, 'No update fields provided');

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const quizId = parseUuidParam((await context.params).id);
    return ok(await getOwnedQuiz(user.id, quizId));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const quizId = parseUuidParam((await context.params).id);
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return invalid('Dữ liệu cập nhật chưa hợp lệ.');
    }
    const parsed = QuizUpdateSchema.safeParse(raw);
    if (!parsed.success) return invalid('Dữ liệu cập nhật chưa hợp lệ.');

    if (parsed.data.questions) {
      await updateOwnedQuizQuestions(user.id, quizId, parsed.data.questions, {
        title: parsed.data.title,
        durationMinutes: parsed.data.durationMinutes,
      });
      return ok({ success: true });
    }

    const mergedSettings =
      parsed.data.quizSettings || parsed.data.passingScore !== undefined
        ? {
            ...(parsed.data.quizSettings ?? {}),
            ...(parsed.data.passingScore !== undefined ? { passingScore: parsed.data.passingScore } : {}),
          }
        : undefined;

    const updated = await updateOwnedQuizSettings(user.id, quizId, {
      title: parsed.data.title,
      description: parsed.data.description,
      durationMinutes: parsed.data.durationMinutes,
      allowReview: parsed.data.allowReview,
      deadline: parsed.data.deadline,
      isPublished: parsed.data.isPublished,
      mode: parsed.data.mode,
      opensAt: parsed.data.opensAt,
      maxAttempts: parsed.data.maxAttempts,
      quizSettings: mergedSettings,
    });
    return ok({
      success: true,
      cleanDescription: stripQuizMetadata(updated.description),
      quizSettings: parseQuizSettings(updated.description),
      mode: parseQuizMode(updated.description),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(['teacher', 'admin']);
    const quizId = parseUuidParam((await context.params).id);
    return ok(await deleteOwnedQuiz(user.id, quizId));
  } catch (error) {
    return apiError(error);
  }
}
