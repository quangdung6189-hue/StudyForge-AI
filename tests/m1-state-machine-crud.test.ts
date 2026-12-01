import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const fixture = vi.hoisted(() => {
  const databaseFile = `${process.cwd().replaceAll('\\', '/')}/.data/m1-state-${Date.now()}-${process.pid}.db`;
  process.env.DATABASE_URL = `file:${databaseFile}`;
  process.env.SQLITE_DATABASE_URL = process.env.DATABASE_URL;
  process.env.STUDYFORGE_ROOT = process.cwd();
  const cookies = new Map<string, string>();
  return { databaseFile, cookies };
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (fixture.cookies.has(name) ? { value: fixture.cookies.get(name)! } : undefined),
    set: (name: string, value: string) => {
      fixture.cookies.set(name, value);
    },
    delete: (name: string) => {
      fixture.cookies.delete(name);
    },
  }),
}));

import { db } from '@studyforge/db';
import { AIGateway } from '@studyforge/ai';
import { AttemptGradedResultSchema, type FullQuestionDTO } from '@studyforge/contracts';
import { createSession, setSessionCookie } from '../apps/web/src/server/auth';
import { saveQuiz } from '../apps/web/src/server/quiz-save';
import { generateQuizQuestions } from '../apps/web/src/server/generator';
import * as questionSections from '../apps/web/src/server/question-sections';
import {
  publishOwnedQuiz,
  saveAttemptAnswers,
  startQuizAttempt,
  submitQuizAttempt,
  updateOwnedQuizSettings,
} from '../apps/web/src/server/data-access';
import { cardsFromAttempt, checkPracticeAnswer, reviewStudyCard } from '../apps/web/src/server/learning';

import { GET as quizGetRoute, PATCH as quizPatchRoute, DELETE as quizDeleteRoute } from '../apps/web/src/app/api/quizzes/[id]/route';
import { POST as quizDuplicateRoute } from '../apps/web/src/app/api/quizzes/[id]/duplicate/route';
import { GET as analyticsRoute } from '../apps/web/src/app/api/quizzes/[id]/analytics/route';
import { GET as gradingRoute } from '../apps/web/src/app/api/quizzes/[id]/grading/route';
import { POST as saveAnswersRoute } from '../apps/web/src/app/api/attempts/[id]/save-answers/route';
import { POST as submitRoute } from '../apps/web/src/app/api/attempts/[id]/submit/route';
import { GET as bankGetRoute } from '../apps/web/src/app/api/bank/route';
import { PATCH as bankPatchRoute, DELETE as bankDeleteRoute } from '../apps/web/src/app/api/bank/[id]/route';
import { PATCH as deckPatchRoute, DELETE as deckDeleteRoute } from '../apps/web/src/app/api/study/decks/[id]/route';
import { POST as deckCardPostRoute } from '../apps/web/src/app/api/study/decks/[id]/cards/route';
import { GET as historyDetailRoute } from '../apps/web/src/app/api/history/[attemptId]/route';

async function loginAs(userId: string) {
  const s = await createSession(userId);
  await setSessionCookie(s.token, s.expiresAt);
}

describe('M1 State Machine, Immutability, Validation, Pagination & CRUD', () => {
  let teacher: { id: string; email: string; name: string; role: 'teacher' };
  let student: { id: string; email: string; name: string; role: 'student' };
  let documentId = '';
  let chunkId = '';

  const makeQuestions = (): FullQuestionDTO[] => {
    const o1 = randomUUID(), o2 = randomUUID(), o3 = randomUUID(), o4 = randomUUID();
    return [
      {
        id: randomUUID(),
        type: 'single',
        stem: 'Câu hỏi thứ nhất về hóa học?',
        options: [{ id: o1, text: 'Đúng 1' }, { id: o2, text: 'Sai 1' }],
        correctOptionIds: [o1],
        acceptedAnswers: [],
        explanation: 'Giải thích câu một rõ ràng.',
        points: 2,
        difficulty: 'recognition',
        topic: 'Hóa học',
        answerOrigin: 'teacher',
        sourceRefs: [{ chunkId, quote: 'Oxi là nguyên tố phổ biến.' }],
        reviewed: true,
        tags: ['hóa'],
      },
      {
        id: randomUUID(),
        type: 'single',
        stem: 'Câu hỏi thứ hai về hóa học?',
        options: [{ id: o3, text: 'Đúng 2' }, { id: o4, text: 'Sai 2' }],
        correctOptionIds: [o3],
        acceptedAnswers: [],
        explanation: 'Giải thích câu hai rõ ràng.',
        points: 3,
        difficulty: 'comprehension',
        topic: 'Hóa học',
        answerOrigin: 'teacher',
        sourceRefs: [{ chunkId, quote: 'Oxi là nguyên tố phổ biến.' }],
        reviewed: true,
      },
    ];
  };

  beforeAll(async () => {
    const pushed = spawnSync(
      process.execPath,
      [path.resolve('node_modules/prisma/build/index.js'), 'db', 'push', '--schema', 'packages/db/prisma/schema.sqlite.prisma', '--skip-generate'],
      { env: process.env, encoding: 'utf8', timeout: 120000 }
    );
    if (pushed.status !== 0) throw new Error(pushed.stderr || pushed.stdout);

    teacher = (await db.user.create({
      data: { email: `m1-t-${randomUUID()}@test.local`, name: 'Giáo viên', role: 'teacher' },
    })) as any;
    student = (await db.user.create({
      data: { email: `m1-s-${randomUUID()}@test.local`, name: 'Học sinh', role: 'student' },
    })) as any;

    const raw = 'Oxi là nguyên tố phổ biến. Hydro có nguyên tử khối bằng 1.';
    const doc = await db.document.create({
      data: {
        ownerId: teacher.id,
        title: 'Hóa đại cương',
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
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    process.env.ATTEMPT_RATE_LIMIT_PER_15_MIN = '200';
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.$disconnect();
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(`${fixture.databaseFile}${suffix}`, { force: true });
  });

  it('keeps QuizVersion.snapshot immutable across settings updates and gates live rules & review', async () => {
    const saved = await saveQuiz(teacher.id, {
      documentId,
      title: 'Đề gốc',
      description: '[mode:practice] Ôn tập',
      durationMinutes: 20,
      questions: makeQuestions(),
    });
    const pub = await publishOwnedQuiz(teacher.id, saved.quiz.id, { allowReview: false });
    const versionBefore = await db.quizVersion.findUniqueOrThrow({
      where: { quizId_version: { quizId: saved.quiz.id, version: pub.versionNumber } },
    });

    // Update settings: switch mode practice -> exam, enable allowReview, change title/duration
    await updateOwnedQuizSettings(teacher.id, saved.quiz.id, {
      title: 'Đề mới',
      mode: 'exam',
      allowReview: true,
      durationMinutes: 45,
      opensAt: new Date(Date.now() - 60_000).toISOString(),
      deadline: new Date(Date.now() + 3_600_000).toISOString(),
    });

    const versionAfter = await db.quizVersion.findUniqueOrThrow({ where: { id: versionBefore.id } });
    expect(versionAfter.snapshot).toEqual(versionBefore.snapshot);

    // Rejects opensAt >= deadline
    await expect(
      updateOwnedQuizSettings(teacher.id, saved.quiz.id, {
        opensAt: '2027-05-01T12:00:00.000Z',
        deadline: '2027-05-01T10:00:00.000Z',
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    // Student starts attempt -> sees live title/duration and exam mode (practice check blocked!)
    const start = await startQuizAttempt(student, { shareCode: pub.shareCode });
    expect(start.quizTitle).toBe('Đề mới');
    expect(start.durationMinutes).toBe(45);
    expect(start.isPracticeMode).toBe(false);
    await expect(
      checkPracticeAnswer(student.id, start.attemptId, start.questions[0].id, [start.questions[0].options[0].id])
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Submit with allowReview=true returns details in roomOrder; then flipping allowReview=false gates history & cardsFromAttempt
    const sub = await submitQuizAttempt(student.id, start.attemptId, {
      [start.questions[0].id]: [start.questions[0].options[0].id],
    });
    expect(sub.details).toBeTruthy();
    expect(sub.details!.questions.map(q => q.displayIndex)).toEqual([1, 2]);
    expect(sub.details!.questions[0].stem).toBe(start.questions[0].stem);
    expect(AttemptGradedResultSchema.safeParse(sub.details).success).toBe(true);

    await updateOwnedQuizSettings(teacher.id, saved.quiz.id, { allowReview: false });
    await expect(cardsFromAttempt(student.id, start.attemptId)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await loginAs(student.id);
    const histHidden = await historyDetailRoute(
      new Request(`http://localhost/api/history/${start.attemptId}`),
      { params: Promise.resolve({ attemptId: start.attemptId }) }
    );
    expect(histHidden.status).toBe(200);
    const hiddenJson = await histHidden.json();
    expect(hiddenJson.allowReview).toBe(false);
    expect(hiddenJson.details.questions[0].correctOptionIds).toBeUndefined();
    expect(hiddenJson.details.questions[0].explanation).toBeUndefined();
    expect(AttemptGradedResultSchema.safeParse(hiddenJson.details).success).toBe(true);

    // Re-enabling allowReview unlocks review in GET /api/history/[attemptId]
    await updateOwnedQuizSettings(teacher.id, saved.quiz.id, { allowReview: true });
    const histVisible = await historyDetailRoute(
      new Request(`http://localhost/api/history/${start.attemptId}`),
      { params: Promise.resolve({ attemptId: start.attemptId }) }
    );
    expect(histVisible.status).toBe(200);
    const visibleJson = await histVisible.json();
    expect(visibleJson.allowReview).toBe(true);
    expect(visibleJson.details.questions[0].correctOptionIds).toBeTruthy();
    expect(visibleJson.details.questions[0].explanation).toBeTruthy();
  });

  it('enforces atomic attempt concurrency, retry=false preservation, save-after-submit rejection, and reviewStudyCard CAS', async () => {
    const saved = await saveQuiz(teacher.id, {
      documentId,
      title: 'Đề luyện tập',
      description: '[mode:practice]',
      durationMinutes: 15,
      questions: makeQuestions(),
    });
    const pub = await publishOwnedQuiz(teacher.id, saved.quiz.id, { allowReview: true });

    // Concurrent first start (P2002 race recovery)
    const [a1, a2] = await Promise.all([
      startQuizAttempt(student, { shareCode: pub.shareCode }),
      startQuizAttempt(student, { shareCode: pub.shareCode }),
    ]);
    expect(a1.attemptId).toBe(a2.attemptId);

    // Concurrent submit race creates only 1 AttemptRecord
    const [sub1, sub2] = await Promise.all([
      submitQuizAttempt(student.id, a1.attemptId, { [a1.questions[0].id]: [a1.questions[0].options[0].id] }),
      submitQuizAttempt(student.id, a1.attemptId, { [a1.questions[0].id]: [a1.questions[0].options[0].id] }),
    ]);
    expect(sub1.score).toBe(sub2.score);
    expect(await db.attemptRecord.count({ where: { attemptId: a1.attemptId } })).toBe(1);

    // saveAttemptAnswers rejected after submit
    await expect(
      saveAttemptAnswers(student.id, a1.attemptId, { [a1.questions[0].id]: [a1.questions[0].options[0].id] })
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // Practice attempt reload without retry: true does NOT wipe submitted attempt
    const reloadNoRetry = await startQuizAttempt(student, { shareCode: pub.shareCode });
    expect(reloadNoRetry.isSubmitted).toBe(true);
    expect(reloadNoRetry.attemptId).toBe(a1.attemptId);

    // Explicit retry: true resets it
    const retried = await startQuizAttempt(student, { shareCode: pub.shareCode, retry: true });
    expect(retried.isSubmitted).toBe(false);

    // Study card CAS concurrency: second concurrent review sees CONFLICT or serialized state
    const card = await db.reviewCard.create({
      data: {
        userId: student.id,
        deck: `custom:Test-${randomUUID()}`,
        sourceKey: `manual:${randomUUID()}`,
        front: 'Q',
        back: 'A',
      },
    });
    const settled = await Promise.allSettled([
      reviewStudyCard(student.id, card.id, 2),
      reviewStudyCard(student.id, card.id, 2),
    ]);
    const fulfilled = settled.filter(r => r.status === 'fulfilled');
    const rejected = settled.filter(r => r.status === 'rejected');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    if (rejected.length > 0) {
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'CONFLICT' });
    }
  });

  it('validates UUID params, ISO deadline, SaveAnswersSchema, AnswerMapSchema with 400 status', async () => {
    await loginAs(teacher.id);

    expect((await quizGetRoute(new Request('http://localhost'), { params: Promise.resolve({ id: 'bad-uuid' }) })).status).toBe(400);
    expect((await saveAnswersRoute(new Request('http://localhost', { method: 'POST', body: 'not-json' }), { params: Promise.resolve({ id: 'bad-uuid' }) })).status).toBe(400);
    expect((await saveAnswersRoute(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ answers: { notUuid: ['a'] } }) }), { params: Promise.resolve({ id: randomUUID() }) })).status).toBe(400);
    expect((await submitRoute(new Request('http://localhost', { method: 'POST', body: '{bad' }), { params: Promise.resolve({ id: randomUUID() }) })).status).toBe(400);
    expect((await submitRoute(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ answers: { notUuid: ['x'] } }) }), { params: Promise.resolve({ id: randomUUID() }) })).status).toBe(400);

    const saved = await saveQuiz(teacher.id, { documentId, title: 'Deadline Check', durationMinutes: 10, questions: makeQuestions() });
    const badDeadline = await quizPatchRoute(
      new Request(`http://localhost/api/quizzes/${saved.quiz.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline: 'not-a-date' }),
      }),
      { params: Promise.resolve({ id: saved.quiz.id }) }
    );
    expect(badDeadline.status).toBe(400);
  });

  it('canonicalizes quiz-save fingerprint, sorts generator indices numerically, and retries AI 429/503 without retrying 401', async () => {
    const qs = makeQuestions();
    const requestId = randomUUID();
    const first = await saveQuiz(teacher.id, { documentId, requestId, title: 'Canonical', durationMinutes: 15, questions: qs });
    expect(first.reused).toBe(false);

    // Retry with tags: [], pairs: [], rubric: null, audioAssetId: null and reordered keys -> reused: true
    const reordered = qs.map(q => ({
      topic: q.topic,
      stem: q.stem,
      sourceRefs: q.sourceRefs.map(r => ({ quote: r.quote, chunkId: r.chunkId })),
      reviewed: q.reviewed,
      points: q.points,
      options: q.options.map(o => ({ text: o.text, id: o.id })),
      id: q.id,
      explanation: q.explanation,
      difficulty: q.difficulty,
      correctOptionIds: q.correctOptionIds,
      answerOrigin: q.answerOrigin,
      acceptedAnswers: q.acceptedAnswers,
      type: q.type,
      tags: q.tags ?? [],
      pairs: [],
      rubric: null,
      audioAssetId: null,
    }));
    const retry = await saveQuiz(teacher.id, {
      documentId,
      requestId,
      title: 'Canonical',
      durationMinutes: 15,
      questions: reordered,
    });
    expect(retry.reused).toBe(true);
    expect(retry.quiz.id).toBe(first.quiz.id);

    // AI gateway retries 429 + 503 up to 3 attempts, does NOT retry 401
    const gw = new AIGateway({
      baseUrl: 'http://127.0.0.1:20128/v1',
      apiKey: 'key',
      generateModel: 'm',
      reviewModel: 'm',
    });
    const schema = z.strictObject({ ok: z.literal(true) });
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('rate limit', { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] })));
    vi.stubGlobal('fetch', retryFetch);
    expect(await gw.structured({ schema, name: 'Test', system: 's', prompt: 'p' })).toEqual({ ok: true });
    expect(retryFetch).toHaveBeenCalledTimes(3);

    const noRetry401 = vi.fn().mockResolvedValue(new Response('unauthorized', { status: 401 }));
    vi.stubGlobal('fetch', noRetry401);
    await expect(gw.structured({ schema, name: 'Test', system: 's', prompt: 'p' })).rejects.toMatchObject({ code: 'UPSTREAM' });
    expect(noRetry401).toHaveBeenCalledTimes(1);

    // Generator numeric sort: correctIndices [10, 2] matches document indices [2, 10]
    const optionsList = Array.from({ length: 11 }, (_, i) => `Phương án ${i + 1}`);
    const docText = `PHẦN I. Chọn nhiều đáp án đúng\nCâu 1. Chọn nhiều phương án đúng?\nĐáp án: C, K`;
    const cId = randomUUID();
    const selectSpy = vi.spyOn(questionSections, 'selectSourceQuestions').mockReturnValueOnce([
      {
        key: '1',
        type: 'multiple',
        stem: 'Câu 1. Chọn nhiều phương án đúng?',
        options: optionsList,
        sourceText: docText,
        documentAnswer: { indices: [2, 10], acceptedAnswers: [], quote: 'Đáp án: C, K' },
      },
    ]);
    const genFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  questions: [
                    {
                      slot: 0,
                      correctIndices: [10, 2],
                      acceptedAnswers: [],
                      solution: {
                        conclusion: 'Đáp án đúng là C và K theo tài liệu.',
                        reasoning: [
                          'Bước 1: Đối chiếu nội dung phương án C trong phần đề bài.',
                          'Bước 2: Đối chiếu phương án K để xác nhận đủ 2 lựa chọn.',
                        ],
                        pitfalls: 'Tránh nhầm thứ tự chữ cái khi có nhiều phương án.',
                      },
                      difficulty: 'comprehension',
                      topic: 'Tổng hợp',
                      sourceRefs: [{ chunkId: cId, quote: 'Đáp án: C, K' }],
                    },
                  ],
                }),
              },
            },
          ],
        })
      )
    );
    vi.stubGlobal('fetch', genFetch);
    vi.stubEnv('AI_BASE_URL', 'http://127.0.0.1:20128/v1');
    vi.stubEnv('AI_API_KEY', 'key');
    try {
      const generated = await generateQuizQuestions({
        documentTitle: 'Test',
        rawText: docText,
        chunks: [{ id: cId, chunkIndex: 0, content: docText }],
        mode: 'extract_existing',
        questionCount: 1,
        types: ['multiple'],
      });
      expect(generated).toHaveLength(1);
      expect(generated[0].correctOptionIds).toHaveLength(2);
    } finally {
      selectSpy.mockRestore();
    }
  });

  it('supports pagination and new CRUD endpoints for quizzes, bank questions, and study decks', async () => {
    await loginAs(teacher.id);
    const saved = await saveQuiz(teacher.id, { documentId, title: 'CRUD Quiz', durationMinutes: 15, questions: makeQuestions() });
    const qId = saved.quiz.id;

    // Duplicate quiz
    const dupRes = await quizDuplicateRoute(
      new Request(`http://localhost/api/quizzes/${qId}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'CRUD Quiz Copy' }),
      }),
      { params: Promise.resolve({ id: qId }) }
    );
    expect(dupRes.status).toBe(201);
    const dupData = await dupRes.json();
    expect(dupData.quiz.title).toBe('CRUD Quiz Copy');
    expect(dupData.quiz.questionCount).toBe(2);

    // Delete duplicated draft quiz
    const delDup = await quizDeleteRoute(new Request(`http://localhost/api/quizzes/${dupData.quiz.id}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: dupData.quiz.id }),
    });
    expect(delDup.status).toBe(200);

    // Bank pagination
    const bankRes = await bankGetRoute(new Request('http://localhost/api/bank?page=1&limit=1&type=single'));
    expect(bankRes.status).toBe(200);
    const bankJson = await bankRes.json();
    expect(bankJson.items).toHaveLength(1);
    expect(bankJson.limit).toBe(1);
    expect(bankJson.total).toBeGreaterThanOrEqual(2);

    // Edit and delete bank question on draft quiz
    const quizDetail = await (await quizGetRoute(new Request(`http://localhost/api/quizzes/${qId}`), { params: Promise.resolve({ id: qId }) })).json();
    const firstQId = quizDetail.questions[0].id;
    const secondQId = quizDetail.questions[1].id;

    const patchQ = await bankPatchRoute(
      new Request(`http://localhost/api/bank/${firstQId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stem: 'Câu hỏi đã sửa nội dung?', points: 4 }),
      }),
      { params: Promise.resolve({ id: firstQId }) }
    );
    expect(patchQ.status).toBe(200);
    expect((await patchQ.json()).reviewed).toBe(false);

    // Delete first question succeeds; deleting the last remaining question is blocked (409)
    expect((await bankDeleteRoute(new Request(`http://localhost/api/bank/${firstQId}`, { method: 'DELETE' }), { params: Promise.resolve({ id: firstQId }) })).status).toBe(200);
    expect((await bankDeleteRoute(new Request(`http://localhost/api/bank/${secondQId}`, { method: 'DELETE' }), { params: Promise.resolve({ id: secondQId }) })).status).toBe(409);

    // Review remaining question, publish, then verify DELETE quiz with attempt returns 409 and analytics/grading pagination return 200
    await db.question.update({ where: { id: secondQId }, data: { reviewed: true } });
    const pub = await publishOwnedQuiz(teacher.id, qId, { allowReview: true });
    const st = await startQuizAttempt(student, { shareCode: pub.shareCode });
    await submitQuizAttempt(student.id, st.attemptId, { [st.questions[0].id]: [st.questions[0].options[0].id] });

    expect((await quizDeleteRoute(new Request(`http://localhost/api/quizzes/${qId}`, { method: 'DELETE' }), { params: Promise.resolve({ id: qId }) })).status).toBe(409);
    const analyticsPaged = await analyticsRoute(
      new Request(`http://localhost/api/quizzes/${qId}/analytics?page=1&limit=10`),
      { params: Promise.resolve({ id: qId }) }
    );
    expect(analyticsPaged.status).toBe(200);
    expect((await analyticsPaged.json()).pagination).toMatchObject({ page: 1, limit: 10, total: 1 });

    const gradingPaged = await gradingRoute(
      new Request(`http://localhost/api/quizzes/${qId}/grading?page=1&limit=10&status=todo`),
      { params: Promise.resolve({ id: qId }) }
    );
    expect(gradingPaged.status).toBe(200);
    expect((await gradingPaged.json()).page).toBe(1);

    // Study deck management (non-UUID deck id!)
    await loginAs(student.id);
    const deckId = `doc:${documentId}`;
    const cardRes = await deckCardPostRoute(
      new Request(`http://localhost/api/study/decks/${encodeURIComponent(deckId)}/cards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ front: 'Oxi là gì?', back: 'Nguyên tố phổ biến' }),
      }),
      { params: Promise.resolve({ id: deckId }) }
    );
    expect(cardRes.status).toBe(201);

    const renameRes = await deckPatchRoute(
      new Request(`http://localhost/api/study/decks/${encodeURIComponent(deckId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Bộ Hóa Mới' }),
      }),
      { params: Promise.resolve({ id: deckId }) }
    );
    expect(renameRes.status).toBe(200);
    const renamed = await renameRes.json();
    expect(renamed.id).toBe('custom:Bộ Hóa Mới');

    const delDeckRes = await deckDeleteRoute(
      new Request(`http://localhost/api/study/decks/${encodeURIComponent(renamed.id)}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: renamed.id }) }
    );
    expect(delDeckRes.status).toBe(200);
    expect((await delDeckRes.json()).deleted).toBe(1);
  });
});
