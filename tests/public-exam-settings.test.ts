import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { FullQuestionDTO } from '@studyforge/contracts';

const fixture = vi.hoisted(() => {
  const databaseFile = `${process.cwd().replaceAll('\\', '/')}/.data/public-exam-settings-${Date.now()}-${process.pid}.db`;
  process.env.DATABASE_URL = `file:${databaseFile}`;
  process.env.SQLITE_DATABASE_URL = process.env.DATABASE_URL;
  process.env.STUDYFORGE_ROOT = process.cwd();
  const cookies = new Map<string, string>();
  return { databaseFile, cookies };
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      fixture.cookies.has(name) ? { value: fixture.cookies.get(name)! } : undefined,
    set: (name: string, value: string) => {
      fixture.cookies.set(name, value);
    },
    delete: (name: string) => {
      fixture.cookies.delete(name);
    },
  }),
}));

import { db } from '@studyforge/db';
import { createSession, setSessionCookie } from '../apps/web/src/server/auth';
import { saveQuiz } from '../apps/web/src/server/quiz-save';
import { publishOwnedQuiz } from '../apps/web/src/server/data-access';
import {
  DEFAULT_QUIZ_SETTINGS,
  buildQuizDescription,
  parseQuizMode,
  parseQuizSettings,
  stripQuizMetadata,
} from '../apps/web/src/server/quiz-settings';

import { GET as quizzesListRoute } from '../apps/web/src/app/api/quizzes/route';
import {
  GET as quizDetailRoute,
  PATCH as quizPatchRoute,
} from '../apps/web/src/app/api/quizzes/[id]/route';
import { POST as authAttemptStartRoute } from '../apps/web/src/app/api/attempts/start/route';
import { POST as publicStartRoute } from '../apps/web/src/app/api/public/attempts/start/route';
import { POST as publicSaveRoute } from '../apps/web/src/app/api/public/attempts/[id]/save-answers/route';
import { POST as publicCheckRoute } from '../apps/web/src/app/api/public/attempts/[id]/check/route';
import { POST as publicSubmitRoute } from '../apps/web/src/app/api/public/attempts/[id]/submit/route';

async function loginAs(userId: string) {
  const s = await createSession(userId);
  await setSessionCookie(s.token, s.expiresAt);
}

function jsonReq(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function patchReq(url: string, body: unknown) {
  return new Request(`http://localhost:3000${url}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function extractGuestCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = /sf_guest_exam=([^;]+)/.exec(setCookie);
  expect(match, 'Response must set sf_guest_exam cookie').toBeTruthy();
  expect(setCookie).toContain('HttpOnly');
  return match![1];
}

describe('Quiz Settings Metadata & Public Guest Exam / Practice APIs', () => {
  let teacherId = '';
  let documentId = '';
  let chunkId = '';

  const buildQuestions = (): FullQuestionDTO[] => {
    const o1 = randomUUID();
    const o2 = randomUUID();
    const o3 = randomUUID();
    const o4 = randomUUID();
    return [
      {
        id: randomUUID(),
        type: 'single',
        stem: '[Q1] Thủ đô của Việt Nam là thành phố nào?',
        options: [
          { id: o1, text: 'Phương án 1 - Hà Nội' },
          { id: o2, text: 'Phương án 2 - Huế' },
        ],
        correctOptionIds: [o1],
        acceptedAnswers: [],
        explanation: 'SECRET_EXPLANATION_Q1 Hà Nội là thủ đô.',
        points: 5,
        difficulty: 'recognition',
        topic: 'Địa lí',
        answerOrigin: 'document',
        sourceRefs: [{ chunkId, quote: 'Hà Nội là thủ đô Việt Nam.' }],
        reviewed: true,
      },
      {
        id: randomUUID(),
        type: 'single',
        stem: '[Q2] Công thức hóa học của nước là gì?',
        options: [
          { id: o3, text: 'Phương án 1 - H2O' },
          { id: o4, text: 'Phương án 2 - CO2' },
        ],
        correctOptionIds: [o3],
        acceptedAnswers: [],
        explanation: 'SECRET_EXPLANATION_Q2 Nước có công thức H2O.',
        points: 5,
        difficulty: 'comprehension',
        topic: 'Hóa học',
        answerOrigin: 'document',
        sourceRefs: [{ chunkId, quote: 'Nước có công thức H2O.' }],
        reviewed: true,
      },
    ];
  };

  beforeAll(async () => {
    const pushed = spawnSync(
      process.execPath,
      [
        path.resolve('node_modules/prisma/build/index.js'),
        'db',
        'push',
        '--schema',
        'packages/db/prisma/schema.sqlite.prisma',
        '--skip-generate',
      ],
      { env: process.env, encoding: 'utf8', timeout: 120000 },
    );
    if (pushed.status !== 0) throw new Error(pushed.stderr || pushed.stdout);

    const teacher = await db.user.create({
      data: { email: `pub-t-${randomUUID()}@test.local`, name: 'Giáo viên Public', role: 'teacher' },
    });
    teacherId = teacher.id;

    const raw = 'Hà Nội là thủ đô Việt Nam. Nước có công thức H2O.';
    const doc = await db.document.create({
      data: {
        ownerId: teacher.id,
        title: 'Tài liệu Public Exam',
        fileType: 'text/plain',
        size: raw.length,
        storageKey: `db:${randomUUID()}`,
        status: 'ready',
        rawText: raw,
        chunks: { create: [{ chunkIndex: 0, content: raw, pageNumber: 1 }] },
      },
      include: { chunks: true },
    });
    documentId = doc.id;
    chunkId = doc.chunks[0].id;
  }, 150000);

  beforeEach(() => {
    fixture.cookies.clear();
    process.env.ATTEMPT_RATE_LIMIT_PER_15_MIN = '200';
  });

  afterAll(async () => {
    await db.$disconnect();
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      rmSync(`${fixture.databaseFile}${suffix}`, { force: true });
    }
  });

  it('round-trips quiz-settings metadata cleanly without corrupting descriptions', () => {
    expect(parseQuizSettings(null)).toEqual(DEFAULT_QUIZ_SETTINGS);
    expect(parseQuizMode(null)).toBe('exam');
    expect(stripQuizMetadata('[mode:practice] [settings:{"passingScore":80}] Ghi chú [Chương 1]')).toBe(
      'Ghi chú [Chương 1]',
    );

    const built = buildQuizDescription({
      description: 'Hướng dẫn [Phần I]',
      mode: 'practice',
      quizSettings: {
        shuffleQuestions: false,
        shuffleOptions: false,
        examSecurity: true,
        antiCheatMaxViolations: 3,
        passingScore: 80,
        showInstantExplanation: false,
      },
    });
    expect(parseQuizMode(built)).toBe('practice');
    expect(stripQuizMetadata(built)).toBe('Hướng dẫn [Phần I]');
    expect(parseQuizSettings(built)).toEqual({
      shuffleQuestions: false,
      shuffleOptions: false,
      examSecurity: true,
      antiCheatMaxViolations: 3,
      passingScore: 80,
      showInstantExplanation: false,
    });

    // Switching back to exam preserves quizSettings and clean description
    const switched = buildQuizDescription({
      existingDescription: built,
      mode: 'exam',
    });
    expect(parseQuizMode(switched)).toBe('exam');
    expect(stripQuizMetadata(switched)).toBe('Hướng dẫn [Phần I]');
    expect(parseQuizSettings(switched).passingScore).toBe(80);

    // Malformed legacy tag falls back cleanly to defaults
    expect(parseQuizSettings('[settings:{bad-json}] Mô tả')).toEqual(DEFAULT_QUIZ_SETTINGS);
  });

  it('persists quizSettings via PATCH /api/quizzes/[id] and exposes cleanDescription + quizSettings', async () => {
    const saved = await saveQuiz(teacherId, {
      documentId,
      title: 'Đề Tùy Chỉnh Settings',
      description: 'Hướng dẫn ban đầu',
      durationMinutes: 20,
      questions: buildQuestions(),
    });
    await publishOwnedQuiz(teacherId, saved.quiz.id, { allowReview: true });
    await loginAs(teacherId);

    const patchRes = await quizPatchRoute(
      patchReq(`/api/quizzes/${saved.quiz.id}`, {
        mode: 'exam',
        description: 'Hướng dẫn đã cập nhật',
        quizSettings: {
          shuffleQuestions: false,
          shuffleOptions: false,
          examSecurity: true,
          antiCheatMaxViolations: 3,
          passingScore: 80,
          showInstantExplanation: false,
        },
      }),
      { params: Promise.resolve({ id: saved.quiz.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(patchBody.cleanDescription).toBe('Hướng dẫn đã cập nhật');
    expect(patchBody.quizSettings).toEqual({
      shuffleQuestions: false,
      shuffleOptions: false,
      examSecurity: true,
      antiCheatMaxViolations: 3,
      passingScore: 80,
      showInstantExplanation: false,
    });

    const detailRes = await quizDetailRoute(
      new Request(`http://localhost:3000/api/quizzes/${saved.quiz.id}`),
      { params: Promise.resolve({ id: saved.quiz.id }) },
    );
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    expect(detailBody.cleanDescription).toBe('Hướng dẫn đã cập nhật');
    expect(detailBody.passingScore).toBe(80);
    expect(detailBody.quizSettings.examSecurity).toBe(true);

    const listRes = await quizzesListRoute();
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; cleanDescription?: string; quizSettings?: { examSecurity: boolean } }>;
    };
    const found = listBody.items.find(item => item.id === saved.quiz.id);
    expect(found?.cleanDescription).toBe('Hướng dẫn đã cập nhật');
    expect(found?.quizSettings?.examSecurity).toBe(true);
  });

  it('supports unauthenticated /api/public/attempts/* with zero leaks, security flags, passingScore, violations, allowReview & keeps /api/attempts/* 401', async () => {
    const qs = buildQuestions();
    const saved = await saveQuiz(teacherId, {
      documentId,
      title: 'Đề Kiểm Tra Public Không Đăng Nhập',
      description: 'Đọc kỹ đề trước khi chọn.',
      durationMinutes: 15,
      questions: qs,
    });
    const pub = await publishOwnedQuiz(teacherId, saved.quiz.id, { allowReview: false });

    await loginAs(teacherId);
    const patchRes = await quizPatchRoute(
      patchReq(`/api/quizzes/${saved.quiz.id}`, {
        mode: 'exam',
        maxAttempts: 1,
        quizSettings: {
          shuffleQuestions: false,
          shuffleOptions: false,
          examSecurity: true,
          antiCheatMaxViolations: 3,
          passingScore: 80,
          showInstantExplanation: false,
        },
      }),
      { params: Promise.resolve({ id: saved.quiz.id }) },
    );
    expect(patchRes.status).toBe(200);

    // Clear auth cookie so we act strictly as an unauthenticated guest
    fixture.cookies.clear();

    // 1. Start public attempt without login
    const startRes = await publicStartRoute(
      jsonReq('/api/public/attempts/start', {
        shareCode: pub.shareCode,
        guestName: 'Nguyễn Khách',
      }),
    );
    expect(startRes.status).toBe(200);
    const guestToken = extractGuestCookie(startRes);
    const startBody = await startRes.json();

    expect(startBody.guestName).toBe('Nguyễn Khách');
    expect(startBody.isPracticeMode).toBe(false);
    expect(startBody.passingScore).toBe(80);
    expect(startBody.allowReview).toBe(false);
    expect(startBody.quizSettings).toMatchObject({
      shuffleQuestions: false,
      shuffleOptions: false,
      examSecurity: true,
      antiCheatMaxViolations: 3,
      passingScore: 80,
    });

    // Preserves question & option order when shuffle=false, while hiding IDs & secrets
    expect(startBody.questions).toHaveLength(2);
    expect(startBody.questions[0].stem).toBe('[Q1] Thủ đô của Việt Nam là thành phố nào?');
    expect(startBody.questions[1].stem).toBe('[Q2] Công thức hóa học của nước là gì?');
    expect(startBody.questions[0].options[0].text).toBe('Phương án 1 - Hà Nội');
    expect(startBody.questions[0].id).not.toBe(qs[0].id);
    const startRaw = JSON.stringify(startBody);
    expect(startRaw).not.toContain('SECRET_EXPLANATION_Q1');
    expect(startRaw).not.toContain('correctOptionIds');
    expect(startRaw).not.toContain('acceptedAnswers');

    // Guest token stored hashed in DB
    const dbAttempt = await db.publicAttempt.findUniqueOrThrow({
      where: { id: startBody.attemptId },
    });
    expect(dbAttempt.guestTokenHash).toBe(createHash('sha256').update(guestToken).digest('hex'));
    expect(dbAttempt.guestTokenHash).not.toBe(guestToken);

    // Authenticated /api/attempts/start MUST still reject guest cookie with 401
    const authGuardRes = await authAttemptStartRoute(
      jsonReq(
        '/api/attempts/start',
        { shareCode: pub.shareCode },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
    );
    expect(authGuardRes.status).toBe(401);

    // 2. Check endpoint blocked in formal exam mode (403)
    const forbiddenCheckRes = await publicCheckRoute(
      jsonReq(
        `/api/public/attempts/${startBody.attemptId}/check`,
        {
          questionId: startBody.questions[0].id,
          values: [startBody.questions[0].options[0].id],
        },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
      { params: Promise.resolve({ id: startBody.attemptId }) },
    );
    expect(forbiddenCheckRes.status).toBe(403);

    // 3. Save-answers rejects missing cookie (401) and persists with valid cookie
    const noCookieSaveRes = await publicSaveRoute(
      jsonReq(`/api/public/attempts/${startBody.attemptId}/save-answers`, {
        answers: { [startBody.questions[0].id]: [startBody.questions[0].options[0].id] },
      }),
      { params: Promise.resolve({ id: startBody.attemptId }) },
    );
    expect(noCookieSaveRes.status).toBe(401);

    const saveRes = await publicSaveRoute(
      jsonReq(
        `/api/public/attempts/${startBody.attemptId}/save-answers`,
        {
          answers: { [startBody.questions[0].id]: [startBody.questions[0].options[0].id] },
        },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
      { params: Promise.resolve({ id: startBody.attemptId }) },
    );
    expect(saveRes.status).toBe(200);

    // Resume returns saved answers
    const resumeRes = await publicStartRoute(
      jsonReq(
        '/api/public/attempts/start',
        { shareCode: pub.shareCode },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
    );
    expect(resumeRes.status).toBe(200);
    const resumeBody = await resumeRes.json();
    expect(resumeBody.attemptId).toBe(startBody.attemptId);
    expect(resumeBody.answers[startBody.questions[0].id]).toEqual([
      startBody.questions[0].options[0].id,
    ]);

    // 4. Submit with 5/10 points (50% < passingScore 80%) and 2 violations; allowReview=false hides details
    const submitRes = await publicSubmitRoute(
      jsonReq(
        `/api/public/attempts/${startBody.attemptId}/submit`,
        {
          answers: {
            [startBody.questions[0].id]: [startBody.questions[0].options[0].id], // right (5)
            [startBody.questions[1].id]: [startBody.questions[1].options[1].id], // wrong (0)
          },
          violations: 2,
        },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
      { params: Promise.resolve({ id: startBody.attemptId }) },
    );
    expect(submitRes.status).toBe(200);
    const submitBody = await submitRes.json();
    expect(submitBody.score).toBe(5);
    expect(submitBody.totalPoints).toBe(10);
    expect(submitBody.passed).toBe(false);
    expect(submitBody.passingScore).toBe(80);
    expect(submitBody.violations).toBe(2);
    expect(submitBody.allowReview).toBe(false);
    expect(submitBody.details).toBeUndefined();
    expect(JSON.stringify(submitBody)).not.toContain('SECRET_EXPLANATION_Q1');

    // Save-after-submit rejected with 409
    const postSubmitSave = await publicSaveRoute(
      jsonReq(
        `/api/public/attempts/${startBody.attemptId}/save-answers`,
        { answers: {} },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
      { params: Promise.resolve({ id: startBody.attemptId }) },
    );
    expect(postSubmitSave.status).toBe(409);

    // Retry blocked on maxAttempts=1 formal exam with 409
    const blockedRetry = await publicStartRoute(
      jsonReq(
        '/api/public/attempts/start',
        { shareCode: pub.shareCode, retry: true },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
    );
    expect(blockedRetry.status).toBe(409);
  });

  it('supports public practice check & unlimited Luyện tập lại retry=true', async () => {
    const qs = buildQuestions();
    const saved = await saveQuiz(teacherId, {
      documentId,
      title: 'Đề Luyện Tập Public',
      description: '[mode:practice] Ôn tập tự do',
      durationMinutes: 15,
      questions: qs,
    });
    const pub = await publishOwnedQuiz(teacherId, saved.quiz.id, { allowReview: true });

    await loginAs(teacherId);
    await quizPatchRoute(
      patchReq(`/api/quizzes/${saved.quiz.id}`, {
        mode: 'practice',
        quizSettings: {
          shuffleQuestions: true,
          shuffleOptions: true,
          showInstantExplanation: false,
          passingScore: 50,
        },
      }),
      { params: Promise.resolve({ id: saved.quiz.id }) },
    );
    fixture.cookies.clear();

    const startRes = await publicStartRoute(
      jsonReq('/api/public/attempts/start', { shareCode: pub.shareCode }),
    );
    expect(startRes.status).toBe(200);
    const guestToken = extractGuestCookie(startRes);
    const firstAttempt = await startRes.json();
    expect(firstAttempt.isPracticeMode).toBe(true);
    expect(firstAttempt.guestName).toBeNull();

    // Check answer in practice mode respects showInstantExplanation=false
    const checkRes = await publicCheckRoute(
      jsonReq(
        `/api/public/attempts/${firstAttempt.attemptId}/check`,
        {
          questionId: firstAttempt.questions[0].id,
          values: [firstAttempt.questions[0].options[0].id],
        },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
      { params: Promise.resolve({ id: firstAttempt.attemptId }) },
    );
    expect(checkRes.status).toBe(200);
    const checkBody = await checkRes.json();
    expect(checkBody.explanation).toBe('');
    expect(Array.isArray(checkBody.correctOptionIds)).toBe(true);

    // Submit returns full details when allowReview=true
    const submitRes = await publicSubmitRoute(
      jsonReq(
        `/api/public/attempts/${firstAttempt.attemptId}/submit`,
        {
          answers: {
            [firstAttempt.questions[0].id]: [firstAttempt.questions[0].options[0].id],
            [firstAttempt.questions[1].id]: [firstAttempt.questions[1].options[0].id],
          },
        },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
      { params: Promise.resolve({ id: firstAttempt.attemptId }) },
    );
    expect(submitRes.status).toBe(200);
    const submitBody = await submitRes.json();
    expect(submitBody.allowReview).toBe(true);
    expect(submitBody.details?.questions).toHaveLength(2);

    // Retry creates a fresh attempt ID
    const retryRes = await publicStartRoute(
      jsonReq(
        '/api/public/attempts/start',
        { shareCode: pub.shareCode, retry: true },
        { Cookie: `sf_guest_exam=${guestToken}` },
      ),
    );
    expect(retryRes.status).toBe(200);
    const secondAttempt = await retryRes.json();
    expect(secondAttempt.attemptId).not.toBe(firstAttempt.attemptId);
    expect(secondAttempt.isSubmitted).toBe(false);
    expect(secondAttempt.attemptsUsed).toBe(1);
  });
});
