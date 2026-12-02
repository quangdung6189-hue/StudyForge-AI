import { randomBytes, randomUUID } from 'node:crypto';
import { db, transaction, readWithRetry, Prisma } from '@studyforge/db';
import {
  attemptDeadline,
  isExpired,
  seededShuffle,
  studentQuestions,
  decodeAnswers,
  grade,
  chunkText,
  assertCitations,
} from '@studyforge/core';
import { IdSchema, QuestionListSchema } from '@studyforge/contracts';
import { isPracticeQuiz, practiceFeedback } from './practice';
import { buildQuizDescription, parseQuizMode, parseQuizSettings, stripQuizMetadata } from './quiz-settings';
import type {
  UserDTO,
  DocumentDTO,
  QuizSnapshot,
  FullQuestionDTO,
  AnswerMap,
  AttemptGradedResultDTO,
  AttemptStartResponse,
  AttemptSubmitResponse,
  PracticeFeedbackDTO,
  QuizSettingsPatch,
} from '@studyforge/contracts';

function freshAttemptSeed(snapshot: QuizSnapshot, previousSeed: string | null, shuffleQuestions: boolean): string {
  const previousOrder = previousSeed && shuffleQuestions ? seededShuffle(snapshot.questions, `${previousSeed}:questions`).map(q => q.id).join('|') : '';
  for (let tries = 0; tries < 8; tries++) {
    const seed = randomBytes(32).toString('hex');
    if (!previousOrder || snapshot.questions.length < 2 || seededShuffle(snapshot.questions, `${seed}:questions`).map(q => q.id).join('|') !== previousOrder) return seed;
  }
  return randomBytes(32).toString('hex');
}

export class DalError extends Error {
  constructor(public readonly code: 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'EXPIRED' | 'INVALID_INPUT', message: string) {
    super(message);
    this.name = 'DalError';
  }
}

/** DB row → question DTO, including the optional shapes (matching pairs, audio, rubric, tags). */
export function toQuestionDTO(q: {
  id: string; type: string; stem: string; options: { id: string; text: string }[]; correctOptionIds: unknown; acceptedAnswers: unknown;
  explanation: string; points: number; difficulty: string; topic: string; answerOrigin: string; sourceRefs: unknown; reviewed: boolean;
  pairs?: unknown; booleanStatements?: unknown; audioAssetId?: string | null; rubric?: string | null; tags?: unknown;
}): FullQuestionDTO {
  return {
    id: q.id,
    type: q.type as FullQuestionDTO['type'],
    stem: q.stem,
    options: q.options.map(o => ({ id: o.id, text: o.text })),
    correctOptionIds: q.correctOptionIds as string[],
    acceptedAnswers: q.acceptedAnswers as string[],
    explanation: q.explanation,
    points: q.points,
    difficulty: q.difficulty as FullQuestionDTO['difficulty'],
    topic: q.topic,
    answerOrigin: q.answerOrigin as FullQuestionDTO['answerOrigin'],
    sourceRefs: q.sourceRefs as FullQuestionDTO['sourceRefs'],
    reviewed: q.reviewed,
    ...(Array.isArray(q.pairs) && q.pairs.length ? { pairs: q.pairs as NonNullable<FullQuestionDTO['pairs']> } : {}),
    ...(Array.isArray(q.booleanStatements) && q.booleanStatements.length ? { booleanStatements: q.booleanStatements as NonNullable<FullQuestionDTO['booleanStatements']> } : {}),
    ...(q.audioAssetId ? { audioAssetId: q.audioAssetId } : {}),
    ...(q.rubric ? { rubric: q.rubric } : {}),
    ...(Array.isArray(q.tags) && q.tags.length ? { tags: q.tags as string[] } : {}),
  };
}

// ==================== DOCUMENTS DAL ====================

function ownedLibraryDocuments(userId: string) {
  return { ownerId: userId, NOT: [{ storageKey: { startsWith: 'editor:' } }, { storageKey: { startsWith: 'editor-source:' } }] };
}

async function libraryDocumentItems(userId: string, skip: number, take: number): Promise<DocumentDTO[]> {
  const items = await readWithRetry(() => db.document.findMany({
    where: ownedLibraryDocuments(userId), orderBy: { createdAt: 'desc' }, skip, take,
    select: { id: true, title: true, fileType: true, size: true, status: true, createdAt: true },
  }));
  return items.map(d => ({ ...d, status: d.status as DocumentDTO['status'], createdAt: d.createdAt.toISOString() }));
}

export function recentUserDocuments(userId: string, limit: number) {
  return libraryDocumentItems(userId, 0, limit);
}

export async function listUserDocuments(userId: string, page = 1, limit = 20) {
  const [items, total] = await Promise.all([
    libraryDocumentItems(userId, (page - 1) * limit, limit),
    readWithRetry(() => db.document.count({ where: ownedLibraryDocuments(userId) })),
  ]);
  return { items, total, page, limit };
}

export async function getOwnedDocument(userId: string, documentId: string) {
  const doc = await readWithRetry(() => db.document.findFirst({
    where: { id: documentId, ownerId: userId },
    include: {
      chunks: {
        orderBy: { chunkIndex: 'asc' },
      },
    },
  }));

  if (!doc) {
    throw new DalError('NOT_FOUND', 'Tài liệu không tồn tại hoặc bạn không có quyền truy cập');
  }

  return {
    id: doc.id,
    title: doc.title,
    fileType: doc.fileType,
    size: doc.size,
    status: doc.status as DocumentDTO['status'],
    rawText: doc.rawText,
    revision: doc.revision,
    chunks: doc.chunks.map(c => ({
      id: c.id,
      chunkIndex: c.chunkIndex,
      content: c.content,
      pageNumber: c.pageNumber,
    })),
    createdAt: doc.createdAt.toISOString(),
  };
}

export async function updateOwnedDocument(userId: string, documentId: string, updates: { title?: string; rawText?: string }, expectedRevision?: number) {
  const existing = await db.document.findFirst({ where: { id: documentId, ownerId: userId } });
  if (!existing) throw new DalError('NOT_FOUND', 'Tài liệu không tồn tại');
  if (existing.storageKey.startsWith('editor-source:') || existing.storageKey.startsWith('editor:')) throw new DalError('CONFLICT', 'Nguồn biên soạn được bảo vệ. Hãy chỉnh bản nháp trong Trình biên soạn đề thi.');

  return transaction(async tx => {
    const current = await tx.document.findFirst({ where: { id: documentId, ownerId: userId }, select: { revision: true } });
    if (!current) throw new DalError('NOT_FOUND', 'Tài liệu không tồn tại');
    if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new DalError('CONFLICT', 'Tài liệu đã thay đổi ở nơi khác. Hãy tải lại và đối chiếu trước khi lưu.');
    const updated = await tx.document.update({
      where: { id: documentId },
      data: {
        ...(updates.title ? { title: updates.title } : {}),
        ...(updates.rawText !== undefined ? { rawText: updates.rawText, status: updates.rawText.trim().length >= 10 ? 'ready' : 'needs_ocr', revision: { increment: 1 } } : {}),
      },
    });

    if (updates.rawText !== undefined) {
      await tx.documentChunk.deleteMany({ where: { documentId } });
      const newChunks = chunkText(updates.rawText, 1800, 250);
      await tx.documentChunk.createMany({
        data: newChunks.map((c, i) => ({
          documentId,
          chunkIndex: i,
          content: c.content,
          pageNumber: c.pageNumber ?? 1,
        })),
      });
    }

    return updated;
  });
}

export async function deleteOwnedDocument(userId: string, documentId: string) {
  const existing = await db.document.findFirst({
    where: { id: documentId, ownerId: userId },
    include: {
      banks: {
        include: {
          quiz: {
            include: {
              attempts: { select: { id: true } },
              publicAttempts: { select: { id: true } },
            },
          },
        },
      },
    },
  });

  if (!existing) {
    throw new DalError('NOT_FOUND', 'Tài liệu không tồn tại hoặc bạn không có quyền truy cập');
  }

  if (existing.storageKey.startsWith('editor-source:') || existing.storageKey.startsWith('editor:')) {
    throw new DalError('CONFLICT', 'Bản thảo biên soạn được bảo vệ. Hãy xóa từ Trình biên soạn đề thi.');
  }

  const hasAttempts = existing.banks.some(
    b => (b.quiz?.attempts && b.quiz.attempts.length > 0) || (b.quiz?.publicAttempts && b.quiz.publicAttempts.length > 0)
  );
  if (hasAttempts) {
    throw new DalError(
      'CONFLICT',
      'Tài liệu này đã được dùng để tạo đề thi có học sinh làm bài. Không thể xóa để bảo toàn kết quả thi.'
    );
  }

  return transaction(async tx => {
    for (const bank of existing.banks) {
      if (bank.quiz) {
        await tx.quizVersion.deleteMany({ where: { quizId: bank.quiz.id } });
        await tx.quiz.delete({ where: { id: bank.quiz.id } });
      }
      await tx.questionOption.deleteMany({ where: { question: { bankId: bank.id } } });
      await tx.question.deleteMany({ where: { bankId: bank.id } });
      await tx.questionBank.delete({ where: { id: bank.id } });
    }

    await tx.documentChunk.deleteMany({ where: { documentId } });
    await tx.documentFile.deleteMany({ where: { documentId } });
    await tx.document.delete({ where: { id: documentId } });

    try {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const root = process.env.STUDYFORGE_ROOT ?? process.cwd();
      const metaFile = path.join(root, '.data', 'document-extraction', `${documentId}.json`);
      await fs.unlink(metaFile);
    } catch {}

    if (!existing.storageKey.startsWith('db:')) {
      try {
        const { documentStorage } = await import('./document-files');
        await documentStorage().discardUpload({ id: userId }, existing.storageKey);
      } catch {}
    }

    return { id: documentId, success: true };
  });
}

// ==================== QUIZZES DAL ====================

export async function listUserQuizzes(userId: string) {
  const quizzes = await db.quiz.findMany({
    where: { ownerId: userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      description: true,
      isPublished: true,
      durationMinutes: true,
      shareCode: true,
      allowReview: true,
      deadline: true,
      opensAt: true,
      maxAttempts: true,
      createdAt: true,
    },
  });

  return quizzes.map(q => {
    const quizSettings = parseQuizSettings(q.description);
    return {
      opensAt: q.opensAt ? q.opensAt.toISOString() : null,
      maxAttempts: q.maxAttempts,
      id: q.id,
      title: q.title,
      description: q.description,
      cleanDescription: stripQuizMetadata(q.description),
      quizSettings,
      passingScore: quizSettings.passingScore,
      isPracticeMode: parseQuizMode(q.description) === 'practice',
      isPublished: q.isPublished,
      durationMinutes: q.durationMinutes,
      shareCode: q.shareCode,
      allowReview: q.allowReview,
      deadline: q.deadline ? q.deadline.toISOString() : null,
      createdAt: q.createdAt.toISOString(),
    };
  });
}

export async function getOwnedQuiz(userId: string, quizId: string) {
  const quiz = await db.quiz.findFirst({
    where: { id: quizId, ownerId: userId },
    include: {
      bank: {
        include: {
          questions: {
            orderBy: { position: 'asc' },
            include: {
              options: { orderBy: { position: 'asc' } },
            },
          },
        },
      },
    },
  });

  if (!quiz) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại hoặc bạn không có quyền truy cập');

  const questions: FullQuestionDTO[] = quiz.bank.questions.map(toQuestionDTO);
  const quizSettings = parseQuizSettings(quiz.description);

  return {
    id: quiz.id,
    documentId: quiz.bank.documentId,
    title: quiz.title,
    description: quiz.description,
    cleanDescription: stripQuizMetadata(quiz.description),
    quizSettings,
    passingScore: quizSettings.passingScore,
    isPracticeMode: parseQuizMode(quiz.description) === 'practice',
    durationMinutes: quiz.durationMinutes,
    isPublished: quiz.isPublished,
    shareCode: quiz.shareCode,
    allowReview: quiz.allowReview,
    opensAt: quiz.opensAt ? quiz.opensAt.toISOString() : null,
    maxAttempts: quiz.maxAttempts,
    createdAt: quiz.createdAt.toISOString(),
    questions,
  };
}

export async function updateOwnedQuizQuestions(
  userId: string,
  quizId: string,
  questions: FullQuestionDTO[],
  settings?: { title?: string; durationMinutes?: number }
) {
  QuestionListSchema.parse(questions);
  return transaction(async tx => {
    const quiz = await tx.quiz.findFirst({
      where: { id: quizId, ownerId: userId },
      include: { bank: true },
    });
    if (!quiz) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại');
    if (quiz.isPublished) throw new DalError('CONFLICT', 'Không thể sửa bài kiểm tra đã xuất bản');

    const chunks = await tx.documentChunk.findMany({ where: { documentId: quiz.bank.documentId } });
    assertCitations(questions, chunks);

    await tx.questionOption.deleteMany({
      where: { question: { bankId: quiz.bankId } },
    });
    await tx.question.deleteMany({
      where: { bankId: quiz.bankId },
    });

    await tx.question.createMany({ data: questions.map(({ options, ...q }, position) => ({ ...q, bankId: quiz.bankId, position })) as any });
    const options = questions.flatMap(q => q.options.map((option, position) => ({ ...option, questionId: q.id, position })));
    if (options.length) await tx.questionOption.createMany({ data: options });
    if (settings) await tx.quiz.update({ where: { id: quiz.id }, data: settings });

    return { success: true };
  });
}

export async function updateOwnedQuizSettings(
  userId: string,
  quizId: string,
  settings: {
    title?: string;
    description?: string;
    durationMinutes?: number;
    allowReview?: boolean;
    deadline?: string | null;
    isPublished?: boolean;
    mode?: 'exam' | 'practice';
    opensAt?: string | null;
    maxAttempts?: number | null;
    quizSettings?: QuizSettingsPatch;
    passingScore?: number;
  }
) {
  let parsedDeadline: Date | null | undefined;
  if (settings.deadline !== undefined) {
    if (settings.deadline === null) {
      parsedDeadline = null;
    } else {
      const d = new Date(settings.deadline);
      if (!Number.isFinite(d.getTime())) {
        throw Object.assign(new Error('Thời hạn nộp bài không hợp lệ.'), { code: 'INVALID_INPUT' });
      }
      parsedDeadline = d;
    }
  }

  let parsedOpensAt: Date | null | undefined;
  if (settings.opensAt !== undefined) {
    if (settings.opensAt === null) {
      parsedOpensAt = null;
    } else {
      const d = new Date(settings.opensAt);
      if (!Number.isFinite(d.getTime())) {
        throw Object.assign(new Error('Thời gian mở phòng không hợp lệ.'), { code: 'INVALID_INPUT' });
      }
      parsedOpensAt = d;
    }
  }

  return transaction(async tx => {
    const quiz = await tx.quiz.findFirst({
      where: { id: quizId, ownerId: userId },
    });
    if (!quiz) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại');

    const effectiveOpensAt = parsedOpensAt !== undefined ? parsedOpensAt : quiz.opensAt;
    const effectiveDeadline = parsedDeadline !== undefined ? parsedDeadline : quiz.deadline;
    if (effectiveOpensAt && effectiveDeadline && effectiveOpensAt.getTime() >= effectiveDeadline.getTime()) {
      throw Object.assign(new Error('Thời gian đóng phòng phải sau thời gian mở phòng.'), { code: 'INVALID_INPUT' });
    }

    const mergedSettingsPatch: QuizSettingsPatch | undefined =
      settings.quizSettings || settings.passingScore !== undefined
        ? {
            ...(settings.quizSettings ?? {}),
            ...(settings.passingScore !== undefined ? { passingScore: settings.passingScore } : {}),
          }
        : undefined;

    const shouldRebuildDescription =
      settings.description !== undefined || settings.mode !== undefined || mergedSettingsPatch !== undefined;

    const updatedDescription = shouldRebuildDescription
      ? buildQuizDescription({
          existingDescription: quiz.description,
          description: settings.description,
          mode: settings.mode,
          quizSettings: mergedSettingsPatch,
        })
      : undefined;

    const updateData: Prisma.QuizUpdateInput = {};
    if (settings.title !== undefined) updateData.title = settings.title.trim();
    if (updatedDescription !== undefined) updateData.description = updatedDescription;
    if (settings.durationMinutes !== undefined) updateData.durationMinutes = settings.durationMinutes;
    if (settings.allowReview !== undefined) updateData.allowReview = settings.allowReview;
    if (parsedDeadline !== undefined) updateData.deadline = parsedDeadline;
    if (settings.isPublished !== undefined) updateData.isPublished = settings.isPublished;
    if (parsedOpensAt !== undefined) updateData.opensAt = parsedOpensAt;
    if (settings.maxAttempts !== undefined) {
      updateData.maxAttempts = settings.maxAttempts && settings.maxAttempts > 0 ? settings.maxAttempts : null;
    }

    // QuizVersion.snapshot stays strictly immutable; live rules are read from Quiz.
    return tx.quiz.update({
      where: { id: quiz.id },
      data: updateData,
    });
  });
}

export async function deleteOwnedQuiz(userId: string, quizId: string) {
  const quiz = await db.quiz.findFirst({
    where: { id: quizId, ownerId: userId },
    include: {
      _count: { select: { attempts: true, records: true, publicAttempts: true } },
    },
  });
  if (!quiz) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại hoặc bạn không có quyền truy cập');
  if (quiz._count.attempts > 0 || quiz._count.records > 0 || quiz._count.publicAttempts > 0) {
    throw new DalError('CONFLICT', 'Đề thi này đã có học sinh làm bài nên không thể xóa.');
  }

  return transaction(async tx => {
    const latest = await tx.quiz.findFirst({
      where: { id: quizId, ownerId: userId },
      include: { _count: { select: { attempts: true, records: true, publicAttempts: true } } },
    });
    if (!latest) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại');
    if (latest._count.attempts > 0 || latest._count.records > 0 || latest._count.publicAttempts > 0) {
      throw new DalError('CONFLICT', 'Đề thi này đã có học sinh làm bài nên không thể xóa.');
    }
    await tx.assignment.deleteMany({ where: { quizId: latest.id } });
    await tx.quizVersion.deleteMany({ where: { quizId: latest.id } });
    await tx.quiz.delete({ where: { id: latest.id } });
    await tx.questionOption.deleteMany({ where: { question: { bankId: latest.bankId } } });
    await tx.question.deleteMany({ where: { bankId: latest.bankId } });
    await tx.questionBank.delete({ where: { id: latest.bankId } });
    return { id: quizId, success: true };
  });
}

export async function duplicateOwnedQuiz(userId: string, quizId: string, titleOverride?: string) {
  const quiz = await db.quiz.findFirst({
    where: { id: quizId, ownerId: userId },
    include: {
      bank: {
        include: {
          questions: {
            orderBy: { position: 'asc' },
            include: { options: { orderBy: { position: 'asc' } } },
          },
        },
      },
    },
  });
  if (!quiz) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại hoặc bạn không có quyền truy cập');

  const baseTitle = titleOverride?.trim() || `${quiz.title} (Bản sao)`;
  const newTitle = baseTitle.slice(0, 200);
  const clonedQuestions = quiz.bank.questions.map(row => {
    const q = toQuestionDTO(row);
    const optionIdMap = new Map(q.options.map(o => [o.id, randomUUID()]));
    return {
      ...q,
      id: randomUUID(),
      options: q.options.map(o => ({ id: optionIdMap.get(o.id)!, text: o.text })),
      correctOptionIds: q.correctOptionIds.map(id => optionIdMap.get(id)!),
      ...(q.pairs ? { pairs: q.pairs.map(p => ({ leftId: optionIdMap.get(p.leftId)!, rightId: optionIdMap.get(p.rightId)! })) } : {}),
      ...(q.booleanStatements ? { booleanStatements: q.booleanStatements.map(statement => ({ ...statement, id: randomUUID(), trueOptionId: optionIdMap.get(statement.trueOptionId)!, falseOptionId: optionIdMap.get(statement.falseOptionId)!, correctOptionId: optionIdMap.get(statement.correctOptionId)! })) } : {}),
    };
  });

  return transaction(async tx => {
    const newBank = await tx.questionBank.create({
      data: {
        ownerId: userId,
        documentId: quiz.bank.documentId,
        title: newTitle,
      },
    });
    if (clonedQuestions.length) {
      await tx.question.createMany({
        data: clonedQuestions.map(({ options, ...q }, position) => ({
          ...q,
          bankId: newBank.id,
          position,
        })) as any,
      });
      const options = clonedQuestions.flatMap(q =>
        q.options.map((option, position) => ({ ...option, questionId: q.id, position }))
      );
      if (options.length) await tx.questionOption.createMany({ data: options });
    }
    const newQuiz = await tx.quiz.create({
      data: {
        ownerId: userId,
        bankId: newBank.id,
        title: newTitle,
        description: quiz.description,
        durationMinutes: quiz.durationMinutes,
        allowReview: quiz.allowReview,
        maxAttempts: quiz.maxAttempts,
        isPublished: false,
        shareCode: null,
        publishedVersion: 0,
        opensAt: null,
        deadline: null,
      },
    });
    return {
      quiz: {
        id: newQuiz.id,
        title: newQuiz.title,
        bankId: newBank.id,
        questionCount: clonedQuestions.length,
        isPublished: newQuiz.isPublished,
        shareCode: newQuiz.shareCode,
        durationMinutes: newQuiz.durationMinutes,
      },
    };
  });
}

export async function publishOwnedQuiz(
  userId: string,
  quizId: string,
  options: { durationMinutes?: number; deadline?: string; allowReview: boolean }
) {
  return transaction(async tx => {
    const quiz = await tx.quiz.findFirst({
      where: { id: quizId, ownerId: userId },
      include: {
        bank: {
          include: {
            questions: {
              orderBy: { position: 'asc' },
              include: { options: { orderBy: { position: 'asc' } } },
            },
          },
        },
      },
    });

    if (!quiz) throw new DalError('NOT_FOUND', 'Bài kiểm tra không tồn tại');
    if (!quiz.bank.questions.length) throw new DalError('CONFLICT', 'Không thể xuất bản đề thi chưa có câu hỏi');
    if (quiz.isPublished && quiz.shareCode && quiz.durationMinutes === (options.durationMinutes ?? quiz.durationMinutes) && quiz.allowReview === options.allowReview && (quiz.deadline?.toISOString() ?? null) === (options.deadline ?? null)) {
      const version = await tx.quizVersion.findUnique({ where: { quizId_version: { quizId, version: quiz.publishedVersion } } });
      if (version) return { versionId: version.id, versionNumber: quiz.publishedVersion, shareCode: quiz.shareCode };
    }
    if (quiz.bank.questions.some(q => !q.reviewed)) throw new DalError('CONFLICT', 'Hãy duyệt đáp án và lời giải của tất cả câu hỏi trước khi xuất bản');

    const nextVersion = quiz.publishedVersion + 1;
    const shareCode = (quiz.shareCode || randomBytes(8).toString('hex')).toUpperCase();
    const deadlineDate = options.deadline ? new Date(options.deadline) : null;
    const duration = options.durationMinutes ?? quiz.durationMinutes;

    const questions: FullQuestionDTO[] = quiz.bank.questions.map(toQuestionDTO);

    if (!QuestionListSchema.safeParse(questions).success) throw new DalError('CONFLICT', 'Câu hỏi hoặc đáp án chưa hợp lệ');
    const chunks = await tx.documentChunk.findMany({ where: { documentId: quiz.bank.documentId } });
    try { assertCitations(questions, chunks); } catch { throw new DalError('CONFLICT', 'Trích dẫn không khớp tài liệu hiện tại'); }

    const snapshot: QuizSnapshot = {
      title: quiz.title,
      description: quiz.description,
      durationMinutes: duration,
      deadline: deadlineDate ? deadlineDate.toISOString() : null,
      allowReview: options.allowReview,
      questions,
    };

    const version = await tx.quizVersion.create({
      data: {
        quizId: quiz.id,
        version: nextVersion,
        snapshot: snapshot as any,
      },
    });

    await tx.quiz.update({
      where: { id: quiz.id },
      data: {
        isPublished: true,
        shareCode,
        durationMinutes: duration,
        deadline: deadlineDate,
        allowReview: options.allowReview,
        publishedVersion: nextVersion,
      },
    });

    return {
      versionId: version.id,
      versionNumber: nextVersion,
      shareCode,
    };
  });
}

// ==================== EXAM ATTEMPTS DAL (ZERO LEAK) ====================

export async function startQuizAttempt(
  user: UserDTO,
  params: { quizId?: string; shareCode?: string; retry?: boolean }
): Promise<AttemptStartResponse> {
  const cleanShareCode = typeof params.shareCode === 'string' ? params.shareCode.trim().toUpperCase() : undefined;
  const cleanQuizId = typeof params.quizId === 'string' ? params.quizId.trim() : undefined;

  if (!cleanShareCode && !cleanQuizId) {
    throw new DalError('NOT_FOUND', 'Cần cung cấp mã chia sẻ hoặc ID bài kiểm tra');
  }
  if (cleanQuizId && !IdSchema.safeParse(cleanQuizId).success) {
    throw Object.assign(new Error('Mã đề thi không hợp lệ.'), { code: 'INVALID_INPUT' });
  }

  const quiz = await db.quiz.findFirst({
    where: {
      ...(cleanShareCode ? { shareCode: cleanShareCode } : { id: cleanQuizId }),
      isPublished: true,
    },
    include: {
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
      },
    },
  });

  if (!quiz || !quiz.versions.length) {
    throw new DalError('NOT_FOUND', 'Đề thi không tồn tại hoặc chưa được phát hành');
  }

  // Starting by quizId alone is restricted to the quiz owner or students assigned via a classroom.
  if (!cleanShareCode && quiz.ownerId !== user.id) {
    const assigned = await db.assignment.findFirst({
      where: {
        quizId: quiz.id,
        classroom: { members: { some: { userId: user.id } } },
      },
      select: { id: true },
    });
    if (!assigned) {
      throw new DalError('FORBIDDEN', 'Bạn cần mã chia sẻ hoặc được giao bài trong lớp học để vào làm đề này.');
    }
  }

  const latestVersion = quiz.versions[0];
  const snapshot = latestVersion.snapshot as unknown as QuizSnapshot;
  // Live quiz rules come from Quiz; QuizVersion.snapshot holds only frozen questions.
  const isPracticeMode = isPracticeQuiz(quiz.description);
  const quizSettings = parseQuizSettings(quiz.description);
  const cleanDescription = stripQuizMetadata(quiz.description);
  const questionOpts = {
    shuffleQuestions: quizSettings.shuffleQuestions,
    shuffleOptions: quizSettings.shuffleOptions,
  };
  const now = new Date();

  if (quiz.opensAt && quiz.opensAt.getTime() > now.getTime()) {
    const opens = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(quiz.opensAt);
    throw new DalError('FORBIDDEN', `Phòng thi sẽ mở lúc ${opens}.`);
  }

  const buildExistingResponse = (
    attemptRow: {
      id: string;
      seed: string;
      startedAt: Date;
      expiresAt: Date;
      status: string;
      score: number | null;
      totalPoints: number | null;
      passed: boolean | null;
      result: unknown;
      answers: Array<{ questionId: string; values: unknown; checkedAt: Date | null }>;
    },
    attemptsUsedCount: number
  ): AttemptStartResponse => {
    const questions = studentQuestions(snapshot, attemptRow.seed, questionOpts);
    const answers: AnswerMap = {};
    const checked: Record<string, PracticeFeedbackDTO> = {};
    for (const a of attemptRow.answers) {
      answers[a.questionId] = a.values as string[];
      if (isPracticeMode && a.checkedAt && attemptRow.status !== 'submitted') {
        try {
          checked[a.questionId] = practiceFeedback(snapshot, attemptRow.seed, a.questionId, a.values as string[], {
            showExplanation: quizSettings.showInstantExplanation,
          });
        } catch {}
      }
    }
    return {
      attemptId: attemptRow.id,
      quizId: quiz.id,
      quizTitle: quiz.title,
      durationMinutes: quiz.durationMinutes,
      startedAt: attemptRow.startedAt.toISOString(),
      expiresAt: attemptRow.expiresAt.toISOString(),
      serverNow: now.toISOString(),
      questions,
      answers,
      checked,
      isSubmitted: attemptRow.status === 'submitted',
      isPracticeMode,
      maxAttempts: quiz.maxAttempts,
      attemptsUsed: attemptsUsedCount,
      quizSettings,
      cleanDescription,
      passingScore: quizSettings.passingScore,
      allowReview: quiz.allowReview,
      score: attemptRow.score ?? undefined,
      totalPoints: attemptRow.totalPoints ?? undefined,
      passed: attemptRow.passed ?? undefined,
      details:
        attemptRow.status === 'submitted' && quiz.allowReview
          ? (attemptRow.result as AttemptGradedResultDTO)
          : undefined,
    };
  };

  const attemptsUsed = await db.attemptRecord.count({ where: { userId: user.id, quizId: quiz.id } });
  const existingAttempt = await db.attempt.findUnique({
    where: {
      userId_quizVersionId: {
        userId: user.id,
        quizVersionId: latestVersion.id,
      },
    },
    include: { answers: true },
  });

  if (existingAttempt) {
    if (params.retry === true && existingAttempt.status === 'submitted') {
      if (quiz.deadline && quiz.deadline.getTime() <= now.getTime()) {
        throw new DalError('EXPIRED', 'Đề thi đã quá thời hạn làm bài');
      }

      return transaction(async tx => {
        const attemptsUsedTx = await tx.attemptRecord.count({ where: { userId: user.id, quizId: quiz.id } });
        if (quiz.maxAttempts != null && attemptsUsedTx >= quiz.maxAttempts) {
          throw new DalError('CONFLICT', `Bạn đã dùng hết ${quiz.maxAttempts} lượt làm bài của đề này.`);
        }

        const newSeed = freshAttemptSeed(snapshot, existingAttempt.seed, questionOpts.shuffleQuestions);
        const startedAt = now;
        const expiresAt = attemptDeadline(startedAt, quiz.durationMinutes, quiz.deadline);
        const claimed = await tx.attempt.updateMany({
          where: { id: existingAttempt.id, userId: user.id, status: 'submitted' },
          data: {
            seed: newSeed,
            startedAt,
            expiresAt,
            status: 'started',
            score: null,
            totalPoints: null,
            passed: null,
            result: Prisma.DbNull,
            submittedAt: null,
          },
        });

        if (claimed.count !== 1) {
          const winner = await tx.attempt.findUnique({
            where: { id: existingAttempt.id },
            include: { answers: true },
          });
          if (winner && winner.status === 'started') {
            return buildExistingResponse(winner, attemptsUsedTx);
          }
          throw new DalError('CONFLICT', 'Lượt làm bài vừa thay đổi ở thao tác khác. Hãy thử lại.');
        }

        await tx.attemptAnswer.deleteMany({ where: { attemptId: existingAttempt.id } });

        return {
          attemptId: existingAttempt.id,
          quizId: quiz.id,
          quizTitle: quiz.title,
          durationMinutes: quiz.durationMinutes,
          startedAt: startedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
          serverNow: now.toISOString(),
          questions: studentQuestions(snapshot, newSeed, questionOpts),
          answers: {} as AnswerMap,
          checked: {},
          isSubmitted: false,
          isPracticeMode,
          maxAttempts: quiz.maxAttempts,
          attemptsUsed: attemptsUsedTx,
          quizSettings,
          cleanDescription,
          passingScore: quizSettings.passingScore,
          allowReview: quiz.allowReview,
        };
      });
    }

    return buildExistingResponse(existingAttempt, attemptsUsed);
  }

  if (quiz.deadline && quiz.deadline.getTime() <= now.getTime()) {
    throw new DalError('EXPIRED', 'Đề thi đã quá thời hạn làm bài');
  }
  if (quiz.maxAttempts != null && attemptsUsed >= quiz.maxAttempts) {
    throw new DalError('CONFLICT', `Bạn đã dùng hết ${quiz.maxAttempts} lượt làm bài của đề này.`);
  }

  const seed = randomBytes(32).toString('hex');
  const startedAt = now;
  const expiresAt = attemptDeadline(startedAt, quiz.durationMinutes, quiz.deadline);

  try {
    return await transaction(async tx => {
      const attemptsUsedTx = await tx.attemptRecord.count({ where: { userId: user.id, quizId: quiz.id } });
      if (quiz.maxAttempts != null && attemptsUsedTx >= quiz.maxAttempts) {
        throw new DalError('CONFLICT', `Bạn đã dùng hết ${quiz.maxAttempts} lượt làm bài của đề này.`);
      }
      const attempt = await tx.attempt.create({
        data: {
          userId: user.id,
          quizId: quiz.id,
          quizVersionId: latestVersion.id,
          seed,
          startedAt,
          expiresAt,
          status: 'started',
        },
      });
      // CRITICAL SECURITY: Generate randomized questions for student without answers or explanations!
      const questions = studentQuestions(snapshot, seed, questionOpts);
      return {
        attemptId: attempt.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        durationMinutes: quiz.durationMinutes,
        startedAt: attempt.startedAt.toISOString(),
        expiresAt: attempt.expiresAt.toISOString(),
        serverNow: now.toISOString(),
        questions,
        answers: {} as AnswerMap,
        checked: {},
        isSubmitted: false,
        isPracticeMode,
        maxAttempts: quiz.maxAttempts,
        attemptsUsed: attemptsUsedTx,
        quizSettings,
        cleanDescription,
        passingScore: quizSettings.passingScore,
        allowReview: quiz.allowReview,
      };
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') {
      const winner = await db.attempt.findUnique({
        where: { userId_quizVersionId: { userId: user.id, quizVersionId: latestVersion.id } },
        include: { answers: true },
      });
      if (winner) {
        const count = await db.attemptRecord.count({ where: { userId: user.id, quizId: quiz.id } });
        return buildExistingResponse(winner, count);
      }
    }
    throw error;
  }
}

export async function saveAttemptAnswers(userId: string, attemptId: string, answers: AnswerMap) {
  return transaction(async tx => {
    const attempt = await tx.attempt.findFirst({
      where: { id: attemptId, userId },
      include: { quizVersion: true },
    });

    if (!attempt) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
    if (attempt.status === 'submitted') throw new DalError('CONFLICT', 'Bài thi đã được nộp');
    const now = new Date();
    if (isExpired(attempt.expiresAt, now)) throw new DalError('EXPIRED', 'Thời gian làm bài đã kết thúc');

    const guard = await tx.attempt.updateMany({
      where: { id: attemptId, userId, status: 'started', expiresAt: { gt: now } },
      data: { updatedAt: now },
    });
    if (guard.count === 0) {
      const latest = await tx.attempt.findFirst({
        where: { id: attemptId, userId },
        select: { status: true, expiresAt: true },
      });
      if (!latest) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
      if (latest.status === 'submitted') throw new DalError('CONFLICT', 'Bài thi đã được nộp');
      throw new DalError('EXPIRED', 'Thời gian làm bài đã kết thúc');
    }

    const snapshot = attempt.quizVersion.snapshot as unknown as QuizSnapshot;
    const validQuestionIds = new Set(studentQuestions(snapshot, attempt.seed).map(q => q.id));
    const locked = new Set(
      (
        await tx.attemptAnswer.findMany({
          where: { attemptId, checkedAt: { not: null } },
          select: { questionId: true },
        })
      ).map(a => a.questionId)
    );

    for (const [questionId, values] of Object.entries(answers)) {
      if (!validQuestionIds.has(questionId) || locked.has(questionId)) {
        continue; // Unknown ids never poison the attempt; checked practice answers stay locked
      }
      const valArray = Array.isArray(values) ? values : [String(values)];
      await tx.attemptAnswer.upsert({
        where: {
          attemptId_questionId: {
            attemptId,
            questionId,
          },
        },
        create: {
          attemptId,
          questionId,
          values: valArray,
          savedAt: now,
        },
        update: {
          values: valArray,
          savedAt: now,
        },
      });
    }

    return { savedAt: now.toISOString(), status: 'saved' };
  });
}

export async function submitQuizAttempt(userId: string, attemptId: string, answers?: AnswerMap, violations?: number): Promise<AttemptSubmitResponse> {
  return transaction(async tx => {
    const attempt = await tx.attempt.findFirst({
      where: { id: attemptId, userId },
      include: {
        quizVersion: true,
        quiz: { select: { allowReview: true, description: true } },
        answers: true,
      },
    });

    if (!attempt) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
    const snapshot = attempt.quizVersion.snapshot as unknown as QuizSnapshot;
    const quizSettings = parseQuizSettings(attempt.quiz.description);
    const isPracticeMode = isPracticeQuiz(attempt.quiz.description);

    if (attempt.status === 'submitted') {
      return {
        attemptId: attempt.id,
        submittedAt: attempt.submittedAt?.toISOString() || attempt.startedAt.toISOString(),
        score: attempt.score ?? 0,
        totalPoints: attempt.totalPoints ?? 0,
        passed: attempt.passed ?? false,
        passingScore: quizSettings.passingScore,
        isPracticeMode,
        allowReview: attempt.quiz.allowReview,
        ...(typeof violations === 'number' ? { violations } : {}),
        details: attempt.quiz.allowReview ? (attempt.result as AttemptGradedResultDTO) : undefined,
      };
    }

    const now = new Date();
    const expired = isExpired(attempt.expiresAt, now);

    // Merge answers from database and submitted argument (only merge submitted answers if NOT expired)
    const answerMap: AnswerMap = {};
    const locked = new Set<string>();
    for (const a of attempt.answers) {
      answerMap[a.questionId] = a.values as string[];
      if (a.checkedAt) locked.add(a.questionId);
    }
    if (answers && !expired) {
      for (const [questionId, values] of Object.entries(answers)) {
        if (!locked.has(questionId)) answerMap[questionId] = values;
      }
    }

    // Decode student answers from transient IDs to real IDs
    let decodedAnswers: AnswerMap;
    try {
      decodedAnswers = decodeAnswers(snapshot, attempt.seed, answerMap);
    } catch (error) {
      throw Object.assign(
        new Error(error instanceof Error ? error.message : 'Dữ liệu câu trả lời không hợp lệ'),
        { code: 'INVALID_INPUT' }
      );
    }

    // Grade in roomOrder (matching the student's question order)
    const roomQuestions = quizSettings.shuffleQuestions
      ? seededShuffle(snapshot.questions, `${attempt.seed}:questions`)
      : snapshot.questions;
    const { score, totalPoints, passed, details } = grade(roomQuestions, decodedAnswers, quizSettings.passingScore);

    const claimed = await tx.attempt.updateMany({
      where: { id: attemptId, userId, status: 'started' },
      data: {
        status: 'submitted',
        submittedAt: now,
        score,
        totalPoints,
        passed,
        result: details as any,
      },
    });

    if (claimed.count === 0) {
      const committed = await tx.attempt.findFirst({
        where: { id: attemptId, userId },
        include: { quiz: { select: { allowReview: true, description: true } } },
      });
      if (!committed) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
      const committedSettings = parseQuizSettings(committed.quiz.description);
      return {
        attemptId: committed.id,
        submittedAt: committed.submittedAt?.toISOString() || committed.startedAt.toISOString(),
        score: committed.score ?? 0,
        totalPoints: committed.totalPoints ?? 0,
        passed: committed.passed ?? false,
        passingScore: committedSettings.passingScore,
        isPracticeMode: isPracticeQuiz(committed.quiz.description),
        allowReview: committed.quiz.allowReview,
        ...(typeof violations === 'number' ? { violations } : {}),
        details: committed.quiz.allowReview ? (committed.result as AttemptGradedResultDTO) : undefined,
      };
    }

    // Immutable history row: retries reuse the Attempt, never this record.
    const record = await tx.attemptRecord.create({
      data: {
        attemptId: attempt.id,
        userId,
        quizId: attempt.quizId,
        quizVersionId: attempt.quizVersionId,
        score,
        totalPoints,
        passed,
        startedAt: attempt.startedAt,
        submittedAt: now,
        answers: decodedAnswers as any,
        result: details as any,
      },
    });

    return {
      attemptId: attempt.id,
      recordId: record.id,
      submittedAt: now.toISOString(),
      score,
      totalPoints,
      passed,
      passingScore: quizSettings.passingScore,
      isPracticeMode,
      allowReview: attempt.quiz.allowReview,
      ...(typeof violations === 'number' ? { violations } : {}),
      details: attempt.quiz.allowReview ? details : undefined,
    };
  });
}
