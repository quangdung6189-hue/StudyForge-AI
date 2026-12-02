import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { db, transaction, Prisma } from '@studyforge/db';
import {
  attemptDeadline,
  decodeAnswers,
  grade,
  isExpired,
  seededShuffle,
  studentQuestions,
} from '@studyforge/core';
import type {
  AnswerMap,
  AttemptGradedResultDTO,
  AttemptStartResponse,
  AttemptSubmitResponse,
  PracticeFeedbackDTO,
  QuizSnapshot,
} from '@studyforge/contracts';
import { DalError } from './data-access';
import { isPracticeQuiz, practiceFeedback } from './practice';
import { parseQuizSettings, stripQuizMetadata } from './quiz-settings';

export const GUEST_COOKIE_NAME = 'sf_guest_exam';
const GUEST_COOKIE_TTL_SECONDS = 30 * 24 * 60 * 60;
const GUEST_TOKEN_RE = /^[a-f0-9]{64}$/;

export function hashGuestToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function issueGuestToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString('hex');
  return { rawToken, tokenHash: hashGuestToken(rawToken) };
}

function freshPublicAttemptSeed(snapshot: QuizSnapshot, previousSeed: string | null, shuffleQuestions: boolean): string {
  const previousOrder = previousSeed && shuffleQuestions ? seededShuffle(snapshot.questions, `${previousSeed}:questions`).map(q => q.id).join('|') : '';
  for (let tries = 0; tries < 8; tries++) {
    const seed = randomBytes(32).toString('hex');
    if (!previousOrder || snapshot.questions.length < 2 || seededShuffle(snapshot.questions, `${seed}:questions`).map(q => q.id).join('|') !== previousOrder) return seed;
  }
  return randomBytes(32).toString('hex');
}

export function guestCookieOptions() {
  const secureCookie =
    process.env.COOKIE_SECURE === '0'
      ? false
      : process.env.COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: secureCookie,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: GUEST_COOKIE_TTL_SECONDS,
  };
}

function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key !== name) continue;
    const rawVal = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export async function readGuestToken(req: Request): Promise<string | null> {
  const headerVal = parseCookieHeader(req.headers.get('cookie'), GUEST_COOKIE_NAME);
  if (headerVal) {
    return GUEST_TOKEN_RE.test(headerVal) ? headerVal : null;
  }
  try {
    const cookieVal = (await cookies()).get(GUEST_COOKIE_NAME)?.value ?? null;
    return cookieVal && GUEST_TOKEN_RE.test(cookieVal) ? cookieVal : null;
  } catch {
    return null;
  }
}

export async function requireGuestTokenHash(req: Request): Promise<string> {
  const token = await readGuestToken(req);
  if (!token) {
    throw Object.assign(
      new Error('Phiên làm bài khách không hợp lệ hoặc đã hết hạn. Hãy nhập lại mã đề.'),
      { code: 'UNAUTHORIZED' }
    );
  }
  return hashGuestToken(token);
}

function asAnswerMap(raw: unknown): AnswerMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: AnswerMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) out[k] = v.map(x => String(x));
  }
  return out;
}

function asCheckedKeys(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.length > 0) out[k] = v;
  }
  return out;
}

export async function startPublicAttempt(params: {
  guestTokenHash: string;
  shareCode: string;
  guestName?: string;
  retry?: boolean;
}): Promise<AttemptStartResponse> {
  const cleanShareCode = params.shareCode.trim().toUpperCase();
  if (!cleanShareCode) {
    throw new DalError('NOT_FOUND', 'Cần cung cấp mã đề thi');
  }
  const cleanGuestName = params.guestName?.trim().slice(0, 80) || null;

  const quiz = await db.quiz.findFirst({
    where: {
      shareCode: cleanShareCode,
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

  const latestVersion = quiz.versions[0];
  const snapshot = latestVersion.snapshot as unknown as QuizSnapshot;
  const isPracticeMode = isPracticeQuiz(quiz.description);
  const quizSettings = parseQuizSettings(quiz.description);
  const cleanDescription = stripQuizMetadata(quiz.description);
  const questionOpts = {
    shuffleQuestions: quizSettings.shuffleQuestions,
    shuffleOptions: quizSettings.shuffleOptions,
  };
  const now = new Date();

  if (quiz.opensAt && quiz.opensAt.getTime() > now.getTime()) {
    const opens = new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(quiz.opensAt);
    throw new DalError('FORBIDDEN', `Phòng thi sẽ mở lúc ${opens}.`);
  }

  const buildPublicResponse = (
    attemptRow: {
      id: string;
      guestName: string | null;
      seed: string;
      startedAt: Date;
      expiresAt: Date;
      status: string;
      answers: unknown;
      checked: unknown;
      score: number | null;
      totalPoints: number | null;
      passed: boolean | null;
      result: unknown;
      violations: number;
    },
    attemptsUsedCount: number
  ): AttemptStartResponse => {
    const questions = studentQuestions(snapshot, attemptRow.seed, questionOpts);
    const answers = asAnswerMap(attemptRow.answers);
    const checkedKeys = asCheckedKeys(attemptRow.checked);
    const checked: Record<string, PracticeFeedbackDTO> = {};

    if (isPracticeMode && attemptRow.status !== 'submitted') {
      for (const qId of Object.keys(checkedKeys)) {
        try {
          checked[qId] = practiceFeedback(snapshot, attemptRow.seed, qId, answers[qId] ?? [], {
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
      guestName: attemptRow.guestName ?? null,
      violations: attemptRow.violations,
      score: attemptRow.score ?? undefined,
      totalPoints: attemptRow.totalPoints ?? undefined,
      passed: attemptRow.passed ?? undefined,
      details:
        attemptRow.status === 'submitted' && quiz.allowReview
          ? (attemptRow.result as AttemptGradedResultDTO)
          : undefined,
    };
  };

  return transaction(async tx => {
    const [latestAttempt, attemptsUsed] = await Promise.all([
      tx.publicAttempt.findFirst({
        where: {
          guestTokenHash: params.guestTokenHash,
          quizVersionId: latestVersion.id,
        },
        orderBy: [{ createdAt: 'desc' }, { startedAt: 'desc' }],
      }),
      tx.publicAttempt.count({
        where: {
          guestTokenHash: params.guestTokenHash,
          quizId: quiz.id,
          status: 'submitted',
        },
      }),
    ]);

    if (latestAttempt) {
      if (latestAttempt.status === 'started') {
        if (cleanGuestName && !latestAttempt.guestName) {
          const updated = await tx.publicAttempt.update({
            where: { id: latestAttempt.id },
            data: { guestName: cleanGuestName },
          });
          return buildPublicResponse(updated, attemptsUsed);
        }
        return buildPublicResponse(latestAttempt, attemptsUsed);
      }

      if (latestAttempt.status === 'submitted' && params.retry !== true) {
        return buildPublicResponse(latestAttempt, attemptsUsed);
      }
    }

    if (quiz.deadline && quiz.deadline.getTime() <= now.getTime()) {
      throw new DalError('EXPIRED', 'Đề thi đã quá thời hạn làm bài');
    }
    if (quiz.maxAttempts != null && attemptsUsed >= quiz.maxAttempts) {
      throw new DalError('CONFLICT', `Bạn đã dùng hết ${quiz.maxAttempts} lượt làm bài của đề này.`);
    }

    const seed = freshPublicAttemptSeed(snapshot, latestAttempt?.seed ?? null, questionOpts.shuffleQuestions);
    const startedAt = now;
    const expiresAt = attemptDeadline(startedAt, quiz.durationMinutes, quiz.deadline);
    const created = await tx.publicAttempt.create({
      data: {
        guestTokenHash: params.guestTokenHash,
        quizId: quiz.id,
        quizVersionId: latestVersion.id,
        guestName: cleanGuestName ?? latestAttempt?.guestName ?? null,
        seed,
        startedAt,
        expiresAt,
        status: 'started',
        answers: {},
        checked: {},
      },
    });

    return buildPublicResponse(created, attemptsUsed);
  });
}

export async function savePublicAttemptAnswers(params: {
  guestTokenHash: string;
  attemptId: string;
  answers: AnswerMap;
}) {
  return transaction(async tx => {
    const attempt = await tx.publicAttempt.findFirst({
      where: { id: params.attemptId, guestTokenHash: params.guestTokenHash },
      include: { quizVersion: true },
    });

    if (!attempt) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
    if (attempt.status === 'submitted') throw new DalError('CONFLICT', 'Bài thi đã được nộp');
    const now = new Date();
    if (isExpired(attempt.expiresAt, now)) throw new DalError('EXPIRED', 'Thời gian làm bài đã kết thúc');

    const guard = await tx.publicAttempt.updateMany({
      where: {
        id: params.attemptId,
        guestTokenHash: params.guestTokenHash,
        status: 'started',
        expiresAt: { gt: now },
      },
      data: { updatedAt: now },
    });
    if (guard.count === 0) {
      const latest = await tx.publicAttempt.findFirst({
        where: { id: params.attemptId, guestTokenHash: params.guestTokenHash },
        select: { status: true, expiresAt: true },
      });
      if (!latest) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
      if (latest.status === 'submitted') throw new DalError('CONFLICT', 'Bài thi đã được nộp');
      throw new DalError('EXPIRED', 'Thời gian làm bài đã kết thúc');
    }

    const snapshot = attempt.quizVersion.snapshot as unknown as QuizSnapshot;
    const validQuestionIds = new Set(studentQuestions(snapshot, attempt.seed).map(q => q.id));
    const currentAnswers = asAnswerMap(attempt.answers);
    const locked = new Set(Object.keys(asCheckedKeys(attempt.checked)));

    for (const [questionId, values] of Object.entries(params.answers)) {
      if (!validQuestionIds.has(questionId) || locked.has(questionId)) {
        continue;
      }
      currentAnswers[questionId] = Array.isArray(values) ? values : [String(values)];
    }

    await tx.publicAttempt.update({
      where: { id: attempt.id },
      data: { answers: currentAnswers as Prisma.InputJsonValue },
    });

    return { savedAt: now.toISOString(), status: 'saved' as const };
  });
}

export async function checkPublicPracticeAnswer(params: {
  guestTokenHash: string;
  attemptId: string;
  questionId: string;
  values: string[];
}): Promise<PracticeFeedbackDTO> {
  return transaction(async tx => {
    const attempt = await tx.publicAttempt.findFirst({
      where: { id: params.attemptId, guestTokenHash: params.guestTokenHash },
      include: { quizVersion: true, quiz: { select: { description: true } } },
    });

    if (!attempt) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
    if (!isPracticeQuiz(attempt.quiz.description)) {
      throw new DalError('FORBIDDEN', 'Chỉ bài luyện tập mới xem đáp án ngay. Bài kiểm tra công bố đáp án sau khi nộp.');
    }
    if (attempt.status === 'submitted') throw new DalError('CONFLICT', 'Bài đã được nộp');
    const now = new Date();
    if (isExpired(attempt.expiresAt, now)) throw new DalError('EXPIRED', 'Thời gian làm bài đã kết thúc');

    const guard = await tx.publicAttempt.updateMany({
      where: {
        id: params.attemptId,
        guestTokenHash: params.guestTokenHash,
        status: 'started',
        expiresAt: { gt: now },
      },
      data: { updatedAt: now },
    });
    if (guard.count === 0) {
      const latest = await tx.publicAttempt.findFirst({
        where: { id: params.attemptId, guestTokenHash: params.guestTokenHash },
        select: { status: true, expiresAt: true },
      });
      if (!latest) throw new DalError('NOT_FOUND', 'Lượt làm bài không tồn tại');
      if (latest.status === 'submitted') throw new DalError('CONFLICT', 'Bài đã được nộp');
      throw new DalError('EXPIRED', 'Thời gian làm bài đã kết thúc');
    }

    const snapshot = attempt.quizVersion.snapshot as unknown as QuizSnapshot;
    const quizSettings = parseQuizSettings(attempt.quiz.description);
    const currentAnswers = asAnswerMap(attempt.answers);
    const currentChecked = asCheckedKeys(attempt.checked);

    if (currentChecked[params.questionId]) {
      return practiceFeedback(snapshot, attempt.seed, params.questionId, currentAnswers[params.questionId] ?? [], {
        showExplanation: quizSettings.showInstantExplanation,
      });
    }

    const feedback = practiceFeedback(snapshot, attempt.seed, params.questionId, params.values, {
      showExplanation: quizSettings.showInstantExplanation,
    });
    currentAnswers[params.questionId] = params.values;
    currentChecked[params.questionId] = now.toISOString();

    await tx.publicAttempt.update({
      where: { id: attempt.id },
      data: {
        answers: currentAnswers as Prisma.InputJsonValue,
        checked: currentChecked as Prisma.InputJsonValue,
      },
    });

    return feedback;
  });
}

export async function submitPublicAttempt(params: {
  guestTokenHash: string;
  attemptId: string;
  answers?: AnswerMap;
  violations?: number;
}): Promise<AttemptSubmitResponse> {
  return transaction(async tx => {
    const attempt = await tx.publicAttempt.findFirst({
      where: { id: params.attemptId, guestTokenHash: params.guestTokenHash },
      include: {
        quizVersion: true,
        quiz: { select: { allowReview: true, description: true } },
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
        violations: attempt.violations,
        guestName: attempt.guestName ?? null,
        details: attempt.quiz.allowReview ? (attempt.result as AttemptGradedResultDTO) : undefined,
      };
    }

    const now = new Date();
    const expired = isExpired(attempt.expiresAt, now);

    const answerMap = asAnswerMap(attempt.answers);
    const locked = new Set(Object.keys(asCheckedKeys(attempt.checked)));
    if (params.answers && !expired) {
      for (const [questionId, values] of Object.entries(params.answers)) {
        if (!locked.has(questionId)) answerMap[questionId] = values;
      }
    }

    let decodedAnswers: AnswerMap;
    try {
      decodedAnswers = decodeAnswers(snapshot, attempt.seed, answerMap);
    } catch (error) {
      throw Object.assign(
        new Error(error instanceof Error ? error.message : 'Dữ liệu câu trả lời không hợp lệ'),
        { code: 'INVALID_INPUT' }
      );
    }

    const roomQuestions = quizSettings.shuffleQuestions
      ? seededShuffle(snapshot.questions, `${attempt.seed}:questions`)
      : snapshot.questions;
    const { score, totalPoints, passed, details } = grade(roomQuestions, decodedAnswers, quizSettings.passingScore);

    const recordedViolations =
      typeof params.violations === 'number' && Number.isInteger(params.violations) && params.violations >= 0
        ? Math.min(1000, Math.max(attempt.violations, params.violations))
        : attempt.violations;

    const claimed = await tx.publicAttempt.updateMany({
      where: { id: params.attemptId, guestTokenHash: params.guestTokenHash, status: 'started' },
      data: {
        status: 'submitted',
        submittedAt: now,
        answers: answerMap as Prisma.InputJsonValue,
        score,
        totalPoints,
        passed,
        result: details as unknown as Prisma.InputJsonValue,
        violations: recordedViolations,
      },
    });

    if (claimed.count === 0) {
      const committed = await tx.publicAttempt.findFirst({
        where: { id: params.attemptId, guestTokenHash: params.guestTokenHash },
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
        violations: committed.violations,
        guestName: committed.guestName ?? null,
        details: committed.quiz.allowReview ? (committed.result as AttemptGradedResultDTO) : undefined,
      };
    }

    return {
      attemptId: attempt.id,
      submittedAt: now.toISOString(),
      score,
      totalPoints,
      passed,
      passingScore: quizSettings.passingScore,
      isPracticeMode,
      allowReview: attempt.quiz.allowReview,
      violations: recordedViolations,
      guestName: attempt.guestName ?? null,
      details: attempt.quiz.allowReview ? details : undefined,
    };
  });
}
