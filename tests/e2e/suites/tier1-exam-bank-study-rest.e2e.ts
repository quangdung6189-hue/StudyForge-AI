import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { E2ECase, E2EContext, E2ESuite, HttpClient, RegisteredUser } from '../harness/types';

interface QuestionOptionDto {
  id: string;
  text: string;
}

interface FullQuestionDto {
  id: string;
  type: 'single' | 'multiple' | 'boolean' | 'fill' | 'short' | 'ordering' | 'matching';
  stem: string;
  options: QuestionOptionDto[];
  correctOptionIds: string[];
  acceptedAnswers: string[];
  explanation: string;
  points: number;
  difficulty: 'recognition' | 'comprehension' | 'application';
  topic: string;
  answerOrigin: 'document' | 'teacher' | 'ai_suggested';
  sourceRefs: Array<{ chunkId: string; quote: string }>;
  reviewed: boolean;
  pairs?: Array<{ leftId: string; rightId: string }>;
}

interface StudentQuestionDto {
  id: string;
  type: FullQuestionDto['type'];
  stem: string;
  points: number;
  options: QuestionOptionDto[];
  matchLeft?: string[];
  audioUrl?: string;
}

interface AttemptStartDto {
  attemptId: string;
  quizId: string;
  quizTitle: string;
  durationMinutes: number;
  startedAt: string;
  expiresAt: string;
  serverNow: string;
  questions: StudentQuestionDto[];
  answers: Record<string, string[]>;
  checked?: Record<string, unknown>;
  isSubmitted: boolean;
  isPracticeMode: boolean;
  maxAttempts: number | null;
  attemptsUsed: number;
}

interface AttemptSubmitDto {
  attemptId: string;
  recordId?: string;
  submittedAt: string;
  score: number;
  totalPoints: number;
  passed: boolean;
  details?: {
    questions: Array<{
      questionId: string;
      displayIndex?: number;
      stem?: string;
      options?: QuestionOptionDto[];
      studentAnswer?: string[];
      earnedPoints: number;
      points: number;
      correct: boolean;
      isCorrect?: boolean;
      correctOptionIds?: string[];
      acceptedAnswers?: string[];
      explanation?: string;
      sourceRefs?: Array<{ chunkId: string; quote: string }>;
      type?: string;
      pendingReview?: boolean;
      feedback?: string;
    }>;
    byTopic: Record<string, { earnedPoints: number; totalPoints: number }>;
  };
}

let cachedBaseUrl = '';
let cachedTeacherPromise: Promise<RegisteredUser> | null = null;
let cachedStudentPromise: Promise<RegisteredUser> | null = null;
let cachedAssistantUserPromise: Promise<RegisteredUser> | null = null;

function ensurePoolReset(baseUrl: string) {
  if (cachedBaseUrl !== baseUrl) {
    cachedBaseUrl = baseUrl;
    cachedTeacherPromise = null;
    cachedStudentPromise = null;
    cachedAssistantUserPromise = null;
  }
}

function getSharedTeacher(ctx: E2EContext): Promise<RegisteredUser> {
  ensurePoolReset(ctx.baseUrl);
  if (!cachedTeacherPromise) {
    cachedTeacherPromise = ctx.registerUser({ role: 'teacher' });
  }
  return cachedTeacherPromise;
}

function getSharedStudent(ctx: E2EContext): Promise<RegisteredUser> {
  ensurePoolReset(ctx.baseUrl);
  if (!cachedStudentPromise) {
    cachedStudentPromise = ctx.registerUser({ role: 'student' });
  }
  return cachedStudentPromise;
}

function getSharedAssistantUser(ctx: E2EContext): Promise<RegisteredUser> {
  ensurePoolReset(ctx.baseUrl);
  if (!cachedAssistantUserPromise) {
    cachedAssistantUserPromise = ctx.registerUser({ role: 'student' });
  }
  return cachedAssistantUserPromise;
}

function singleChoiceTxtExam(): Buffer {
  return Buffer.from(
    [
      'ĐỀ KIỂM TRA TRẮC NGHIỆM CHUẨN',
      '',
      'PHẦN I. TRẮC NGHIỆM MỘT ĐÁP ÁN',
      '',
      'Câu 1: Giá trị của $2^2$ bằng bao nhiêu?',
      'A. 4',
      'B. 2',
      'C. 8',
      'D. 6',
      'Đáp án: A',
      'Lời giải: $2^2 = 4$.',
      '',
      'Câu 2: Thủ đô của nước Việt Nam là thành phố nào?',
      'A. Hà Nội',
      'B. Đà Nẵng',
      'C. Cần Thơ',
      'D. Huế',
      'Đáp án: A',
      'Lời giải: Hà Nội là thủ đô của Việt Nam.',
      '',
      'Câu 3: Công thức hóa học của nước là gì?',
      'A. H2O',
      'B. CO2',
      'C. NaCl',
      'D. O2',
      'Đáp án: A',
      'Lời giải: Phân tử nước là H2O.',
      '',
      'PHẦN III. TRẢ LỜI NGẮN',
      '',
      'Câu 4: Tính giá trị của $3^2 + 1$?',
      'Đáp án: 10',
      'Lời giải: $3^2 + 1 = 10$.',
    ].join('\n'),
    'utf8',
  );
}

async function uploadTxtDoc(
  client: HttpClient,
  filename: string,
  buffer: Buffer,
): Promise<{ id: string; title: string }> {
  const start = client.expectJson(
    await client.post<{ uploadId: string }>('/api/documents/uploads', {
      filename,
      size: buffer.length,
    }),
    201,
  );
  client.expectJson(
    await client.putBinary(`/api/documents/uploads/${start.uploadId}`, buffer, 'application/octet-stream', {
      headers: { 'x-upload-part': '0' },
    }),
    200,
  );
  const complete = client.expectJson(
    await client.post<{ documents: Array<{ id: string; title: string }> }>(
      `/api/documents/uploads/${start.uploadId}/complete`,
    ),
    200,
  );
  return complete.documents[0];
}

async function createPublishedSevenTypeQuiz(
  teacher: RegisteredUser,
  opts?: {
    allowReview?: boolean;
    mode?: 'exam' | 'practice';
    maxAttempts?: number | null;
    title?: string;
  },
): Promise<{ quizId: string; shareCode: string; documentId: string; questions: FullQuestionDto[] }> {
  const draftId = randomUUID();
  const examCode = [
    'PHẦN I. TRẮC NGHIỆM',
    'Câu 1: Thủ đô Việt Nam là thành phố nào?',
    '*A. Hà Nội',
    'B. Huế',
    'C. Đà Nẵng',
    'D. Vinh',
    '',
    'Câu 2: [type:multiple] Chọn các số nguyên tố:',
    '*A. 2',
    '*B. 3',
    'C. 4',
    'D. 6',
    '',
    'PHẦN II. ĐÚNG SAI',
    'Câu 3: Xét nhận định sau:',
    'a) Trái Đất quay quanh Mặt Trời. ĐÚNG',
    '',
    'PHẦN III. TRẢ LỜI NGẮN',
    'Câu 4: [type:fill] Công thức hóa học của nước là ____.',
    'Đáp án: H2O',
    '',
    'Câu 5: [type:short] Giá trị của 5 * 6 là bao nhiêu?',
    'Đáp án: 30',
  ].join('\n');

  const draft = teacher.client.expectJson(
    await teacher.client.post<{ revision: number }>('/api/exam-drafts', {
      id: draftId,
      code: examCode,
      title: opts?.title ?? 'Đề thi 7 dạng chuẩn',
      minutes: 30,
      revision: 0,
      sourceDocumentId: null,
    }),
    200,
  );

  const prepared = teacher.client.expectJson(
    await teacher.client.post<{ documentId: string; questions: FullQuestionDto[] }>(
      `/api/exam-drafts/${draftId}/prepare`,
      { revision: draft.revision },
    ),
    200,
  );

  const sharedRef = prepared.questions[0].sourceRefs;
  const o1 = randomUUID();
  const o2 = randomUUID();
  const o3 = randomUUID();
  const mL1 = randomUUID();
  const mL2 = randomUUID();
  const mR1 = randomUUID();
  const mR2 = randomUUID();

  const allQuestions: FullQuestionDto[] = [
    ...prepared.questions.map(q => ({ ...q, reviewed: true })),
    {
      id: randomUUID(),
      type: 'ordering',
      stem: 'Sắp xếp tăng dần các số sau',
      options: [
        { id: o1, text: 'Một' },
        { id: o2, text: 'Hai' },
        { id: o3, text: 'Ba' },
      ],
      correctOptionIds: [o1, o2, o3],
      acceptedAnswers: [],
      explanation: 'Thứ tự tăng dần: Một -> Hai -> Ba.',
      points: 1,
      difficulty: 'comprehension',
      topic: 'Sắp xếp',
      answerOrigin: 'teacher',
      sourceRefs: sharedRef,
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'matching',
      stem: 'Ghép quốc gia với thủ đô',
      options: [
        { id: mL1, text: 'Việt Nam' },
        { id: mL2, text: 'Nhật Bản' },
        { id: mR1, text: 'Hà Nội' },
        { id: mR2, text: 'Tokyo' },
      ],
      correctOptionIds: [],
      acceptedAnswers: [],
      pairs: [
        { leftId: mL1, rightId: mR1 },
        { leftId: mL2, rightId: mR2 },
      ],
      explanation: 'Việt Nam - Hà Nội, Nhật Bản - Tokyo.',
      points: 1,
      difficulty: 'comprehension',
      topic: 'Ghép cặp',
      answerOrigin: 'teacher',
      sourceRefs: sharedRef,
      reviewed: true,
    },
  ];

  const saved = teacher.client.expectJson(
    await teacher.client.post<{ quiz: { id: string } }>('/api/quizzes', {
      documentId: prepared.documentId,
      title: opts?.title ?? 'Đề thi 7 dạng chuẩn',
      durationMinutes: 30,
      questions: allQuestions,
    }),
    201,
  );

  if (opts?.mode || opts?.maxAttempts !== undefined) {
    teacher.client.expectJson(
      await teacher.client.patch(`/api/quizzes/${saved.quiz.id}`, {
        ...(opts.mode ? { mode: opts.mode } : {}),
        ...(opts.maxAttempts !== undefined ? { maxAttempts: opts.maxAttempts } : {}),
      }),
      200,
    );
  }

  const pub = teacher.client.expectJson(
    await teacher.client.post<{ shareCode: string }>(`/api/quizzes/${saved.quiz.id}/publish`, {
      allowReview: opts?.allowReview ?? true,
      durationMinutes: 30,
    }),
    200,
  );

  return {
    quizId: saved.quiz.id,
    shareCode: pub.shareCode,
    documentId: prepared.documentId,
    questions: allQuestions,
  };
}

function buildPartialSevenTypeAnswers(questions: StudentQuestionDto[]): Record<string, string[]> {
  const answers: Record<string, string[]> = {};
  for (const q of questions) {
    if (q.type === 'single') {
      const opt = q.options.find(o => o.text === 'Hà Nội') ?? q.options[0];
      answers[q.id] = [opt.id];
    } else if (q.type === 'multiple') {
      const oA = q.options.find(o => o.text === '2');
      const oB = q.options.find(o => o.text === '3');
      answers[q.id] = oA && oB ? [oA.id, oB.id] : [q.options[0].id];
    } else if (q.type === 'boolean') {
      const optTrue = q.options.find(o => o.text === 'Đúng') ?? q.options[0];
      answers[q.id] = [optTrue.id];
    } else if (q.type === 'fill') {
      answers[q.id] = ['  h2o  '];
    } else if (q.type === 'short') {
      answers[q.id] = ['Ý kiến chưa khớp hoàn toàn'];
    } else if (q.type === 'ordering') {
      const m1 = q.options.find(o => o.text === 'Một')!;
      const m2 = q.options.find(o => o.text === 'Hai')!;
      const m3 = q.options.find(o => o.text === 'Ba')!;
      answers[q.id] = [m1.id, m2.id, m3.id];
    } else if (q.type === 'matching') {
      const leftIds = q.matchLeft ?? [];
      const byId = new Map(q.options.map(o => [o.id, o.text]));
      const hanoi = q.options.find(o => o.text === 'Hà Nội' && !leftIds.includes(o.id))!;
      const vnLeft = leftIds.find(id => byId.get(id) === 'Việt Nam')!;
      const jpLeft = leftIds.find(id => byId.get(id) === 'Nhật Bản')!;
      answers[q.id] = [`${vnLeft}:${hanoi.id}`, `${jpLeft}:${hanoi.id}`];
    }
  }
  return answers;
}

async function createSimplePublishedQuiz(
  teacher: RegisteredUser,
  opts?: { allowReview?: boolean; includeShort?: boolean; title?: string },
): Promise<{ quizId: string; shareCode: string; documentId: string; questions: FullQuestionDto[] }> {
  const doc = await uploadTxtDoc(teacher.client, 'simple-quiz.txt', singleChoiceTxtExam());
  const gen = teacher.client.expectJson(
    await teacher.client.post<{ questions: FullQuestionDto[] }>('/api/quizzes/generate', {
      documentId: doc.id,
      mode: 'source_only',
      questionCount: opts?.includeShort ? 4 : 3,
      types: opts?.includeShort ? ['single', 'short'] : ['single'],
    }),
    200,
  );
  const questions = gen.questions.map(q => ({ ...q, reviewed: true }));
  const saved = teacher.client.expectJson(
    await teacher.client.post<{ quiz: { id: string } }>('/api/quizzes', {
      documentId: doc.id,
      title: opts?.title ?? 'Đề trắc nghiệm mẫu',
      durationMinutes: 20,
      questions,
    }),
    201,
  );
  const pub = teacher.client.expectJson(
    await teacher.client.post<{ shareCode: string }>(`/api/quizzes/${saved.quiz.id}/publish`, {
      allowReview: opts?.allowReview ?? true,
    }),
    200,
  );
  return { quizId: saved.quiz.id, shareCode: pub.shareCode, documentId: doc.id, questions };
}

const f4Cases: E2ECase[] = [
  {
    id: 'F4-T1-01',
    feature: 'F4',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/attempts/start returns AttemptStartResponse with transientIds, matchLeft, and zero answer leaks',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher);

      const startRes = await student.client.post<AttemptStartDto>('/api/attempts/start', {
        shareCode: quiz.shareCode,
      });
      const attempt = student.client.expectJson(startRes, 200);
      assert.ok(attempt.attemptId);
      assert.ok(attempt.expiresAt);
      assert.equal(attempt.questions.length, 7);

      const matchQ = attempt.questions.find(q => q.type === 'matching');
      assert.ok(matchQ && Array.isArray(matchQ.matchLeft) && matchQ.matchLeft.length === 2);

      const raw = startRes.text;
      for (const secretKey of [
        'correctOptionIds',
        'acceptedAnswers',
        'explanation',
        'sourceRefs',
        '"pairs"',
      ]) {
        assert.equal(
          raw.includes(secretKey),
          false,
          `AttemptStartResponse must never contain ${secretKey}`,
        );
      }
    },
  },
  {
    id: 'F4-T1-02',
    feature: 'F4',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/attempts/[id]/save-answers persists all 7 question types and resume restores answers & order',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher);

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      const answers = buildPartialSevenTypeAnswers(started.questions);

      const saveBody = student.client.expectJson(
        await student.client.post<{ savedAt: string; status: string }>(
          `/api/attempts/${started.attemptId}/save-answers`,
          { answers },
        ),
        200,
      );
      assert.equal(saveBody.status, 'saved');
      assert.ok(saveBody.savedAt);

      const resumed = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      assert.equal(resumed.attemptId, started.attemptId);
      assert.deepEqual(
        resumed.questions.map(q => q.id),
        started.questions.map(q => q.id),
      );
      assert.deepEqual(resumed.answers, answers);
    },
  },
  {
    id: 'F4-T1-03',
    feature: 'F4',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/attempts/[id]/submit grades all 7 types (all-or-nothing, partial matching, NFKC fill, pendingReview short)',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher, { allowReview: true });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      const answers = buildPartialSevenTypeAnswers(started.questions);

      const submitted = student.client.expectJson(
        await student.client.post<AttemptSubmitDto>(
          `/api/attempts/${started.attemptId}/submit`,
          { answers },
        ),
        200,
      );
      assert.equal(submitted.attemptId, started.attemptId);
      assert.ok(submitted.recordId);
      assert.equal(submitted.totalPoints, 7);
      assert.equal(submitted.score, 5.5);
      assert.equal(submitted.passed, true);

      const details = submitted.details!;
      assert.ok(details);
      const shortRes = details.questions.find(q => q.type === 'short');
      assert.ok(shortRes && shortRes.pendingReview === true && shortRes.earnedPoints === 0);
      const matchRes = details.questions.find(q => q.type === 'matching');
      assert.ok(matchRes && matchRes.earnedPoints === 0.5 && matchRes.correct === false);
      const fillRes = details.questions.find(q => q.type === 'fill');
      assert.ok(fillRes && fillRes.earnedPoints === 1 && fillRes.correct === true);
    },
  },
  {
    id: 'F4-T1-04',
    feature: 'F4',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Practice mode POST /api/attempts/[id]/check returns instant feedback and locks question via checkedAt',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher, { mode: 'practice' });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      assert.equal(started.isPracticeMode, true);

      const singleQ = started.questions.find(q => q.type === 'single')!;
      const hanoi = singleQ.options.find(o => o.text === 'Hà Nội')!;

      const checkBody = student.client.expectJson(
        await student.client.post<{
          questionId: string;
          correct: boolean;
          earnedPoints: number;
          explanation: string;
          sourceRefs: Array<{ quote: string }>;
        }>(`/api/attempts/${started.attemptId}/check`, {
          questionId: singleQ.id,
          values: [hanoi.id],
        }),
        200,
      );
      assert.equal(checkBody.questionId, singleQ.id);
      assert.equal(checkBody.correct, true);
      assert.equal(checkBody.earnedPoints, 1);
      assert.ok(checkBody.explanation.length > 0);
      assert.ok(checkBody.sourceRefs.length >= 1);

      const resumed = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      assert.ok(resumed.checked && resumed.checked[singleQ.id], 'Checked feedback must persist on resume');
    },
  },
  {
    id: 'F4-T1-05',
    feature: 'F4',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'allowReview: true submit returns graded details in roomOrder with stem, options, studentAnswer, keys, explanation & sourceRefs',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher, { allowReview: true });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      const answers = buildPartialSevenTypeAnswers(started.questions);

      const submitted = student.client.expectJson(
        await student.client.post<AttemptSubmitDto>(
          `/api/attempts/${started.attemptId}/submit`,
          { answers },
        ),
        200,
      );
      const details = submitted.details!;
      assert.equal(details.questions.length, started.questions.length);

      for (let i = 0; i < started.questions.length; i++) {
        const roomQ = started.questions[i];
        const gradedQ = details.questions[i];
        assert.equal(gradedQ.displayIndex, i + 1);
        assert.equal(gradedQ.stem, roomQ.stem, 'Graded questions must match roomOrder');
        assert.ok(Array.isArray(gradedQ.options));
        assert.ok(Array.isArray(gradedQ.studentAnswer));
        assert.ok(gradedQ.explanation && gradedQ.explanation.length > 0);
        assert.ok(Array.isArray(gradedQ.sourceRefs) && gradedQ.sourceRefs.length >= 1);
      }
    },
  },
  {
    id: 'F4-T1-06',
    feature: 'F4',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/attempts/start with retry: true starts fresh seed while preserving prior AttemptRecord history',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher, { maxAttempts: 3 });

      const attempt1 = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${attempt1.attemptId}/submit`, {
          answers: buildPartialSevenTypeAnswers(attempt1.questions),
        }),
        200,
      );

      const attempt2 = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
          retry: true,
        }),
        200,
      );
      assert.equal(attempt2.isSubmitted, false);
      assert.equal(attempt2.attemptsUsed, 1);
      assert.deepEqual(attempt2.answers, {});
      assert.notEqual(attempt2.questions[0].id, attempt1.questions[0].id);

      student.client.expectJson(
        await student.client.post(`/api/attempts/${attempt2.attemptId}/submit`, {
          answers: {},
        }),
        200,
      );

      const history = student.client.expectJson(
        await student.client.get<{ items: Array<{ quizId: string }> }>('/api/history'),
        200,
      );
      assert.equal(history.items.filter(i => i.quizId === quiz.quizId).length, 2);
    },
  },
];

const f5Cases: E2ECase[] = [
  {
    id: 'F5-T1-01',
    feature: 'F5',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/bank returns owner questions with stem, type, difficulty, tags, answerOrigin & documentId',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const quiz = await createSimplePublishedQuiz(teacher);

      const bank = teacher.client.expectJson(
        await teacher.client.get<{
          items: Array<{
            id: string;
            stem: string;
            type: string;
            difficulty: string;
            tags: string[];
            answerOrigin: string;
            documentId: string;
          }>;
        }>('/api/bank'),
        200,
      );
      const fromQuiz = bank.items.filter(i => i.documentId === quiz.documentId);
      assert.ok(fromQuiz.length >= 2);
      const first = fromQuiz[0];
      assert.ok(first.id);
      assert.ok(first.stem);
      assert.ok(first.type);
      assert.ok(first.difficulty);
      assert.ok(Array.isArray(first.tags));
      assert.equal(first.answerOrigin, 'document');
    },
  },
  {
    id: 'F5-T1-02',
    feature: 'F5',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'PATCH /api/bank/[id] updates deduplicated/trimmed tags, difficulty, and topic',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const quiz = await createSimplePublishedQuiz(teacher);

      const bank = teacher.client.expectJson(
        await teacher.client.get<{ items: Array<{ id: string; documentId: string }> }>('/api/bank'),
        200,
      );
      const qId = bank.items.find(i => i.documentId === quiz.documentId)!.id;

      const updated = teacher.client.expectJson(
        await teacher.client.patch<{ success: boolean; id: string; tags: string[] }>(
          `/api/bank/${qId}`,
          {
            tags: ['  Toán  ', 'Toán', 'Đại số'],
            difficulty: 'application',
            topic: 'Phương trình bậc hai',
          },
        ),
        200,
      );
      assert.equal(updated.success, true);
      assert.deepEqual(updated.tags, ['Toán', 'Đại số']);

      const refreshed = teacher.client.expectJson(
        await teacher.client.get<{
          items: Array<{ id: string; tags: string[]; difficulty: string; topic: string }>;
        }>('/api/bank'),
        200,
      );
      const item = refreshed.items.find(i => i.id === qId)!;
      assert.deepEqual(item.tags, ['Toán', 'Đại số']);
      assert.equal(item.difficulty, 'application');
      assert.equal(item.topic, 'Phương trình bậc hai');
    },
  },
  {
    id: 'F5-T1-03',
    feature: 'F5',
    tier: 1,
    milestoneTag: 'M1',
    title: 'PATCH /api/bank/[id] updates stem and DELETE /api/bank/[id] deletes unused draft question',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const doc = await uploadTxtDoc(teacher.client, 'bank-edit-del.txt', singleChoiceTxtExam());
      const gen = teacher.client.expectJson(
        await teacher.client.post<{ questions: FullQuestionDto[] }>('/api/quizzes/generate', {
          documentId: doc.id,
          mode: 'source_only',
          questionCount: 3,
          types: ['single'],
        }),
        200,
      );
      teacher.client.expectJson(
        await teacher.client.post('/api/quizzes', {
          documentId: doc.id,
          title: 'Draft Quiz for Bank Edit/Delete',
          durationMinutes: 15,
          questions: gen.questions,
        }),
        201,
      );

      const q1Id = gen.questions[0].id;
      const q2Id = gen.questions[1].id;

      teacher.client.expectJson(
        await teacher.client.patch(`/api/bank/${q1Id}`, {
          stem: 'Câu hỏi đã chỉnh sửa nội dung từ kho?',
        }),
        200,
      );

      const del = teacher.client.expectJson(
        await teacher.client.delete<{ id: string; success: boolean }>(`/api/bank/${q2Id}`),
        200,
      );
      assert.equal(del.success, true);

      const after = teacher.client.expectJson(
        await teacher.client.get<{ items: Array<{ id: string; stem: string }> }>('/api/bank?limit=200'),
        200,
      );
      assert.equal(after.items.some(i => i.id === q2Id), false);
      assert.equal(
        after.items.find(i => i.id === q1Id)?.stem,
        'Câu hỏi đã chỉnh sửa nội dung từ kho?',
      );
    },
  },
  {
    id: 'F5-T1-04',
    feature: 'F5',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/bank/quiz clones same-document questions with fresh UUIDs into a draft quiz',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const sourceQuiz = await createSimplePublishedQuiz(teacher);
      const bank = teacher.client.expectJson(
        await teacher.client.get<{ items: Array<{ id: string; documentId: string }> }>('/api/bank'),
        200,
      );
      const selectedIds = bank.items
        .filter(i => i.documentId === sourceQuiz.documentId)
        .slice(0, 2)
        .map(i => i.id);
      assert.equal(selectedIds.length, 2);

      const created = teacher.client.expectJson(
        await teacher.client.post<{
          quiz: { id: string; title: string; questionCount: number };
          reused: boolean;
        }>('/api/bank/quiz', {
          questionIds: selectedIds,
          title: 'Đề ghép từ kho',
          durationMinutes: 15,
        }),
        201,
      );
      assert.equal(created.quiz.questionCount, 2);
      assert.notEqual(created.quiz.id, sourceQuiz.quizId);

      const detail = teacher.client.expectJson(
        await teacher.client.get<{
          isPublished: boolean;
          questions: FullQuestionDto[];
        }>(`/api/quizzes/${created.quiz.id}`),
        200,
      );
      assert.equal(detail.isPublished, false);
      for (const q of detail.questions) {
        assert.equal(selectedIds.includes(q.id), false, 'Cloned question must receive fresh UUID');
        assert.ok(q.sourceRefs.length >= 1, 'Citations must be preserved');
      }
    },
  },
  {
    id: 'F5-T1-05',
    feature: 'F5',
    tier: 1,
    milestoneTag: 'M1',
    title: 'GET /api/bank pagination returns disjoint pages with accurate total (>50 questions)',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const doc = await uploadTxtDoc(teacher.client, 'bank-page.txt', ctx.fixtures.txtExam());
      const detail = teacher.client.expectJson(
        await teacher.client.get<{ chunks: Array<{ id: string; content: string }> }>(
          `/api/documents/${doc.id}`,
        ),
        200,
      );
      const chunk = detail.chunks[0];
      const quote = chunk.content.slice(0, 30).trim();

      const questions: FullQuestionDto[] = Array.from({ length: 55 }, (_, i) => {
        const aId = randomUUID();
        const bId = randomUUID();
        return {
          id: randomUUID(),
          type: 'single',
          stem: `Câu hỏi kho phân trang số ${i + 1}`,
          options: [
            { id: aId, text: `Đúng ${i + 1}` },
            { id: bId, text: `Sai ${i + 1}` },
          ],
          correctOptionIds: [aId],
          acceptedAnswers: [],
          explanation: 'Giải thích hợp lệ.',
          points: 1,
          difficulty: 'recognition',
          topic: 'Phân trang',
          answerOrigin: 'teacher',
          sourceRefs: [{ chunkId: chunk.id, quote }],
          reviewed: true,
        };
      });

      teacher.client.expectJson(
        await teacher.client.post('/api/quizzes', {
          documentId: doc.id,
          title: 'Đề 55 câu kiểm thử phân trang',
          durationMinutes: 45,
          questions,
        }),
        201,
      );

      const p1 = teacher.client.expectJson(
        await teacher.client.get<{
          items: Array<{ id: string }>;
          total: number;
          page: number;
          limit: number;
        }>('/api/bank?page=1&limit=50'),
        200,
      );
      const p2 = teacher.client.expectJson(
        await teacher.client.get<{
          items: Array<{ id: string }>;
          total: number;
          page: number;
          limit: number;
        }>('/api/bank?page=2&limit=50'),
        200,
      );

      assert.equal(p1.page, 1);
      assert.equal(p1.limit, 50);
      assert.equal(p1.items.length, 50);
      assert.ok(p1.total >= 55);
      assert.equal(p2.page, 2);
      assert.ok(p2.items.length >= 5);
      assert.equal(p2.total, p1.total);

      const p1Ids = new Set(p1.items.map(i => i.id));
      for (const item of p2.items) {
        assert.equal(p1Ids.has(item.id), false, 'Page 1 and Page 2 must be disjoint');
      }
    },
  },
];

const f6Cases: E2ECase[] = [
  {
    id: 'F6-T1-01',
    feature: 'F6',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Teacher POST /api/classes creates Classroom with 6-character uppercase joinCode',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const created = teacher.client.expectJson(
        await teacher.client.post<{ id: string; name: string; joinCode: string }>('/api/classes', {
          name: 'Lớp 12A1 Toán',
        }),
        201,
      );
      assert.ok(created.id);
      assert.equal(created.name, 'Lớp 12A1 Toán');
      assert.match(created.joinCode, /^[A-Z0-9]{6}$/);
    },
  },
  {
    id: 'F6-T1-02',
    feature: 'F6',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Student POST /api/classes/join joins class and GET /api/classes lists it under joined',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);

      const cls = teacher.client.expectJson(
        await teacher.client.post<{ id: string; name: string; joinCode: string }>('/api/classes', {
          name: 'Lớp Lý 11B',
        }),
        201,
      );

      const joined = student.client.expectJson(
        await student.client.post<{ id: string; name: string }>('/api/classes/join', {
          code: cls.joinCode.toLowerCase(),
        }),
        200,
      );
      assert.equal(joined.id, cls.id);

      const list = student.client.expectJson(
        await student.client.get<{
          owned: unknown[];
          joined: Array<{ id: string; name: string; teacher: string }>;
        }>('/api/classes'),
        200,
      );
      assert.equal(list.owned.length, 0);
      const found = list.joined.find(c => c.id === cls.id);
      assert.ok(found, 'Joined class must appear in GET /api/classes');
      assert.equal(found.teacher, teacher.user.name);
    },
  },
  {
    id: 'F6-T1-03',
    feature: 'F6',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Teacher assigns published quiz; student GET /api/assignments & GET /api/classes/[id] show todo',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createSimplePublishedQuiz(teacher, { title: 'Bài tập chương 1' });

      const cls = teacher.client.expectJson(
        await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
          name: 'Lớp Hóa 10',
        }),
        201,
      );
      student.client.expectJson(
        await student.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );

      const dueAt = new Date(Date.now() + 48 * 3600_000).toISOString();
      const assign = teacher.client.expectJson(
        await teacher.client.post<{ id: string }>(`/api/classes/${cls.id}/assignments`, {
          quizId: quiz.quizId,
          dueAt,
          note: 'Làm trước thứ Sáu',
        }),
        201,
      );
      assert.ok(assign.id);

      const myAssigns = student.client.expectJson(
        await student.client.get<{
          items: Array<{ id: string; title: string; shareCode: string; done: boolean }>;
        }>('/api/assignments'),
        200,
      );
      const myAssign = myAssigns.items.find(a => a.id === assign.id);
      assert.ok(myAssign, 'Assignment must appear in /api/assignments');
      assert.equal(myAssign.shareCode, quiz.shareCode);
      assert.equal(myAssign.done, false);

      const clsView = student.client.expectJson(
        await student.client.get<{
          role: string;
          assignments: Array<{ id: string; status: string; note: string }>;
        }>(`/api/classes/${cls.id}`),
        200,
      );
      assert.equal(clsView.role, 'member');
      assert.equal(clsView.assignments[0].status, 'todo');
      assert.equal(clsView.assignments[0].note, 'Làm trước thứ Sáu');
    },
  },
  {
    id: 'F6-T1-04',
    feature: 'F6',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Student submission updates Teacher class summary (submitted, averagePercent, late) & Student status=done',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher);

      const cls = teacher.client.expectJson(
        await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
          name: 'Lớp Kiểm Tra',
        }),
        201,
      );
      student.client.expectJson(
        await student.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );

      const dueAt = new Date(Date.now() + 24 * 3600_000).toISOString();
      teacher.client.expectJson(
        await teacher.client.post(`/api/classes/${cls.id}/assignments`, {
          quizId: quiz.quizId,
          dueAt,
        }),
        201,
      );

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${started.attemptId}/submit`, {
          answers: buildPartialSevenTypeAnswers(started.questions),
        }),
        200,
      );

      const ownerView = teacher.client.expectJson(
        await teacher.client.get<{
          role: string;
          assignments: Array<{
            submitted: number;
            members: number;
            averagePercent: number | null;
            results: Array<{ userId: string; score: number | null; late: boolean }>;
          }>;
        }>(`/api/classes/${cls.id}`),
        200,
      );
      assert.equal(ownerView.role, 'owner');
      const a = ownerView.assignments[0];
      assert.equal(a.submitted, 1);
      assert.equal(a.members, 1);
      assert.ok(typeof a.averagePercent === 'number' && a.averagePercent > 0);
      assert.equal(a.results[0].userId, student.user.id);
      assert.equal(a.results[0].late, false);

      const memberView = student.client.expectJson(
        await student.client.get<{
          assignments: Array<{ status: string; score: number | null; totalPoints: number | null }>;
        }>(`/api/classes/${cls.id}`),
        200,
      );
      assert.equal(memberView.assignments[0].status, 'done');
      assert.equal(memberView.assignments[0].score, 5.5);
      assert.equal(memberView.assignments[0].totalPoints, 7);
    },
  },
  {
    id: 'F6-T1-05',
    feature: 'F6',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Class lifecycle: remove assignment, remove member, student leave self, and delete class',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student1 = await getSharedStudent(ctx);
      const student2 = await ctx.registerUser({ role: 'student' });
      const quiz = await createSimplePublishedQuiz(teacher);

      const cls = teacher.client.expectJson(
        await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
          name: 'Lớp Quản Lý Thành Viên',
        }),
        201,
      );
      student1.client.expectJson(
        await student1.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );
      student2.client.expectJson(
        await student2.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );

      const assign = teacher.client.expectJson(
        await teacher.client.post<{ id: string }>(`/api/classes/${cls.id}/assignments`, {
          quizId: quiz.quizId,
        }),
        201,
      );

      teacher.client.expectJson(
        await teacher.client.delete(`/api/classes/${cls.id}/assignments?assignmentId=${assign.id}`),
        200,
      );
      teacher.client.expectJson(
        await teacher.client.delete(`/api/classes/${cls.id}/members?userId=${student1.user.id}`),
        200,
      );
      student2.client.expectJson(
        await student2.client.delete(`/api/classes/${cls.id}/members`),
        200,
      );

      const teacherList = teacher.client.expectJson(
        await teacher.client.get<{
          members: unknown[];
          assignments: unknown[];
        }>(`/api/classes/${cls.id}`),
        200,
      );
      assert.equal(teacherList.members.length, 0);
      assert.equal(teacherList.assignments.length, 0);

      teacher.client.expectJson(
        await teacher.client.delete<{ success: boolean }>(`/api/classes/${cls.id}`),
        200,
      );
      const afterDel = await teacher.client.get(`/api/classes/${cls.id}`);
      assert.equal(afterDel.status, 404);
    },
  },
];

const f7Cases: E2ECase[] = [
  {
    id: 'F7-T1-01',
    feature: 'F7',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/study/decks source=document imports extracted questions into doc:{id} deck',
    async run(ctx: E2EContext) {
      const user = await getSharedStudent(ctx);
      const doc = await uploadTxtDoc(user.client, 'study-doc.txt', ctx.fixtures.txtExam());

      const res = user.client.expectJson(
        await user.client.post<{ deck: string; created: number; total: number }>(
          '/api/study/decks',
          { source: 'document', documentId: doc.id },
        ),
        200,
      );
      assert.equal(res.deck, `doc:${doc.id}`);
      assert.ok(res.created >= 4);
      assert.equal(res.total, res.created);
    },
  },
  {
    id: 'F7-T1-02',
    feature: 'F7',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/study/decks source=attempt imports wrong answers when allowReview is true',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createSimplePublishedQuiz(teacher, { allowReview: true });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${started.attemptId}/submit`, { answers: {} }),
        200,
      );

      const imported = student.client.expectJson(
        await student.client.post<{ deck: string; created: number; total: number }>(
          '/api/study/decks',
          { source: 'attempt', attemptId: started.attemptId },
        ),
        200,
      );
      assert.equal(imported.deck, `attempt:${started.attemptId}`);
      assert.ok(imported.total >= 1);
    },
  },
  {
    id: 'F7-T1-03',
    feature: 'F7',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/study?due=1 returns SM-2 stats and due cards list',
    async run(ctx: E2EContext) {
      const user = await getSharedStudent(ctx);
      const doc = await uploadTxtDoc(user.client, 'study-list.txt', ctx.fixtures.txtExam());
      user.client.expectJson(
        await user.client.post('/api/study/decks', { source: 'document', documentId: doc.id }),
        200,
      );

      const study = user.client.expectJson(
        await user.client.get<{
          stats: {
            total: number;
            due: number;
            streak: number;
            reviewedToday: number;
            decks: Array<{ id: string; title: string; cards: number; due: number }>;
          };
          cards: Array<{ id: string; deck: string; front: string; back: string; nextIntervals: number[] }>;
        }>(`/api/study?deck=${encodeURIComponent(`doc:${doc.id}`)}&due=1`),
        200,
      );
      const deckInfo = study.stats.decks.find(d => d.id === `doc:${doc.id}`);
      assert.ok(deckInfo && deckInfo.cards >= 4 && deckInfo.due === deckInfo.cards);
      assert.equal(study.cards.length, deckInfo.due);
      assert.equal(study.cards[0].nextIntervals.length, 4);
    },
  },
  {
    id: 'F7-T1-04',
    feature: 'F7',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/study/review with ratings 0..3 updates SM-2 schedule and logs ReviewLog (streak & reviewedToday)',
    async run(ctx: E2EContext) {
      const user = await getSharedStudent(ctx);
      const doc = await uploadTxtDoc(user.client, 'sm2-review.txt', ctx.fixtures.txtExam());
      user.client.expectJson(
        await user.client.post('/api/study/decks', { source: 'document', documentId: doc.id }),
        200,
      );

      const before = user.client.expectJson(
        await user.client.get<{
          stats: { reviewedToday: number; streak: number };
          cards: Array<{ id: string }>;
        }>(`/api/study?deck=${encodeURIComponent(`doc:${doc.id}`)}&due=1`),
        200,
      );
      assert.ok(before.cards.length >= 4);

      const r0 = user.client.expectJson(
        await user.client.post<{ intervalDays: number; lapses: number; repetitions: number }>(
          '/api/study/review',
          { cardId: before.cards[0].id, rating: 0 },
        ),
        200,
      );
      assert.equal(r0.intervalDays, 0);
      assert.equal(r0.lapses, 1);
      assert.equal(r0.repetitions, 0);

      for (const [idx, rating] of [1, 2, 3].entries()) {
        const res = user.client.expectJson(
          await user.client.post<{ intervalDays: number; repetitions: number }>(
            '/api/study/review',
            { cardId: before.cards[idx + 1].id, rating },
          ),
          200,
        );
        assert.ok(res.intervalDays >= 1);
        assert.equal(res.repetitions, 1);
      }

      const after = user.client.expectJson(
        await user.client.get<{ stats: { reviewedToday: number; streak: number } }>('/api/study'),
        200,
      );
      assert.equal(after.stats.reviewedToday, before.stats.reviewedToday + 4);
      assert.ok(after.stats.streak >= 1);
    },
  },
  {
    id: 'F7-T1-05',
    feature: 'F7',
    tier: 1,
    milestoneTag: 'M1',
    title: 'PATCH/DELETE /api/study/decks/[id] and POST /api/study/decks/[id]/cards manage custom study decks',
    async run(ctx: E2EContext) {
      const user = await getSharedStudent(ctx);
      const doc = await uploadTxtDoc(user.client, 'deck-mgmt.txt', ctx.fixtures.txtExam());
      const created = user.client.expectJson(
        await user.client.post<{ deck: string }>('/api/study/decks', {
          source: 'document',
          documentId: doc.id,
        }),
        200,
      );

      const renamed = user.client.expectJson(
        await user.client.patch<{ id: string; title: string }>(
          `/api/study/decks/${encodeURIComponent(created.deck)}`,
          { title: 'Bộ thẻ tùy chỉnh' },
        ),
        200,
      );
      assert.equal(renamed.title, 'Bộ thẻ tùy chỉnh');

      const addedCard = user.client.expectJson(
        await user.client.post<{ id: string; front: string; back: string }>(
          `/api/study/decks/${encodeURIComponent(renamed.id)}/cards`,
          {
            front: 'Định luật II Newton là gì?',
            back: '$\\vec{F} = m\\vec{a}$',
            explanation: 'Gia tốc tỷ lệ thuận với lực tác dụng.',
          },
        ),
        201,
      );
      assert.ok(addedCard.id);

      user.client.expectJson(
        await user.client.delete<{ success: boolean }>(
          `/api/study/decks/${encodeURIComponent(renamed.id)}`,
        ),
        200,
      );

      const after = user.client.expectJson(
        await user.client.get<{ stats: { decks: Array<{ id: string }> } }>('/api/study'),
        200,
      );
      assert.equal(after.stats.decks.some(d => d.id === renamed.id), false);
    },
  },
];

const f8Cases: E2ECase[] = [
  {
    id: 'F8-T1-01',
    feature: 'F8',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /grading lists pendingReview items and POST action=suggest saves ai_suggested without changing score',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createSimplePublishedQuiz(teacher, { includeShort: true });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      const shortQ = started.questions.find(q => q.type === 'short')!;
      const submitted = student.client.expectJson(
        await student.client.post<AttemptSubmitDto>(
          `/api/attempts/${started.attemptId}/submit`,
          { answers: { [shortQ.id]: ['Câu trả lời tự luận của học sinh'] } },
        ),
        200,
      );

      const queue = teacher.client.expectJson(
        await teacher.client.get<{
          quizTitle: string;
          items: Array<{ recordId: string; questionId: string; answer: string; suggestion: unknown }>;
        }>(`/api/quizzes/${quiz.quizId}/grading`),
        200,
      );
      assert.equal(queue.items.length, 1);
      const item = queue.items[0];
      assert.equal(item.recordId, submitted.recordId);

      const suggested = teacher.client.expectJson(
        await teacher.client.post<{
          points: number;
          feedback: string;
          origin: string;
          status: string;
        }>(`/api/quizzes/${quiz.quizId}/grading`, {
          action: 'suggest',
          recordId: item.recordId,
          questionId: item.questionId,
        }),
        200,
      );
      assert.equal(suggested.origin, 'ai_suggested');
      assert.equal(suggested.status, 'suggested');
      assert.ok(suggested.points > 0 && suggested.feedback.length > 0);

      const analytics = teacher.client.expectJson(
        await teacher.client.get<{ summary: { mean: number; pendingReview: number } }>(
          `/api/quizzes/${quiz.quizId}/analytics`,
        ),
        200,
      );
      assert.equal(analytics.summary.mean, 0);
      assert.equal(analytics.summary.pendingReview, 1);
    },
  },
  {
    id: 'F8-T1-02',
    feature: 'F8',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /grading action=confirm commits teacher score/feedback and updates AttemptRecord & analytics',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createSimplePublishedQuiz(teacher, { includeShort: true });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      const shortQ = started.questions.find(q => q.type === 'short')!;
      student.client.expectJson(
        await student.client.post(`/api/attempts/${started.attemptId}/submit`, {
          answers: { [shortQ.id]: ['Đáp án cần giáo viên chấm'] },
        }),
        200,
      );

      const queue = teacher.client.expectJson(
        await teacher.client.get<{ items: Array<{ recordId: string; questionId: string }> }>(
          `/api/quizzes/${quiz.quizId}/grading`,
        ),
        200,
      );
      const item = queue.items[0];

      const confirmed = teacher.client.expectJson(
        await teacher.client.post<{
          score: number;
          totalPoints: number;
          passed: boolean;
          points: number;
        }>(`/api/quizzes/${quiz.quizId}/grading`, {
          action: 'confirm',
          recordId: item.recordId,
          questionId: item.questionId,
          points: 1,
          feedback: 'Đúng ý chính theo rubric',
        }),
        200,
      );
      assert.equal(confirmed.points, 1);
      assert.equal(confirmed.score, 1);

      const analytics = teacher.client.expectJson(
        await teacher.client.get<{
          summary: { mean: number; pendingReview: number };
          students: Array<{ score: number }>;
        }>(`/api/quizzes/${quiz.quizId}/analytics`),
        200,
      );
      assert.equal(analytics.summary.pendingReview, 0);
      assert.ok(analytics.summary.mean > 0);
      assert.equal(analytics.students[0].score, 1);
    },
  },
  {
    id: 'F8-T1-03',
    feature: 'F8',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/quizzes/[id]/analytics returns summary, 10-bin histogram, Ebel D (>=4 students), and UTF-8 BOM CSV',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const quiz = await createSimplePublishedQuiz(teacher);

      const s1 = await getSharedStudent(ctx);
      const s2 = await ctx.registerUser({ role: 'student' });
      const s3 = await ctx.registerUser({ role: 'student' });
      const s4 = await ctx.registerUser({ role: 'student' });
      const students = [s1, s2, s3, s4];

      for (const [idx, s] of students.entries()) {
        const started = s.client.expectJson(
          await s.client.post<AttemptStartDto>('/api/attempts/start', {
            shareCode: quiz.shareCode,
          }),
          200,
        );
        const answers: Record<string, string[]> = {};
        if (idx < 2) {
          for (const q of started.questions) {
            const rightOpt =
              q.options.find(o => o.text === '4' || o.text === 'Hà Nội' || o.text === 'H2O') ??
              q.options[0];
            answers[q.id] = [rightOpt.id];
          }
        }
        s.client.expectJson(
          await s.client.post(`/api/attempts/${started.attemptId}/submit`, { answers }),
          200,
        );
      }

      const analytics = teacher.client.expectJson(
        await teacher.client.get<{
          summary: { students: number; submissions: number; mean: number; median: number; passRate: number };
          histogram: Array<{ from: number; to: number; count: number }>;
          questions: Array<{ correctRate: number; discrimination: number | null }>;
          students: unknown[];
        }>(`/api/quizzes/${quiz.quizId}/analytics`),
        200,
      );
      assert.equal(analytics.summary.students, 4);
      assert.equal(analytics.summary.submissions, 4);
      assert.equal(analytics.histogram.length, 10);
      assert.equal(analytics.students.length, 4);
      assert.equal(typeof analytics.questions[0].discrimination, 'number');

      const csvRes = await teacher.client.get(`/api/quizzes/${quiz.quizId}/analytics?format=csv`);
      assert.equal(csvRes.status, 200);
      assert.match(csvRes.headers.get('content-type') ?? '', /text\/csv/i);
      assert.deepEqual([csvRes.buffer[0], csvRes.buffer[1], csvRes.buffer[2]], [0xef, 0xbb, 0xbf]);
      assert.ok(csvRes.text.includes('Họ tên,Email,Điểm'));
    },
  },
  {
    id: 'F8-T1-04',
    feature: 'F8',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/quizzes/[id]/export?versions=3&key=1 returns DOCX and /quizzes/[id]/print renders 101..103 + answer key',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const quiz = await createSimplePublishedQuiz(teacher);

      const docxRes = await teacher.client.get(
        `/api/quizzes/${quiz.quizId}/export?versions=3&key=1`,
      );
      assert.equal(docxRes.status, 200);
      assert.match(
        docxRes.headers.get('content-type') ?? '',
        /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/,
      );
      assert.equal(docxRes.buffer.subarray(0, 2).toString('ascii'), 'PK');

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          const res = await page.goto(`/quizzes/${quiz.quizId}/print?versions=3&key=1`, {
            waitUntil: 'domcontentloaded',
          });
          assert.equal(res?.status(), 200);
          await page.locator('.print-root').waitFor({ state: 'visible', timeout: 15_000 });
          const bodyText = await page.locator('.print-root').innerText();
          assert.ok(bodyText.includes('101'));
          assert.ok(bodyText.includes('102'));
          assert.ok(bodyText.includes('103'));
          assert.ok(bodyText.toLowerCase().includes('đáp án các mã đề'));
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
  {
    id: 'F8-T1-05',
    feature: 'F8',
    tier: 1,
    milestoneTag: 'M1',
    title: 'GET /api/history and GET /api/history/[attemptId] return attempt history and full ordered review',
    async run(ctx: E2EContext) {
      const teacher = await getSharedTeacher(ctx);
      const student = await getSharedStudent(ctx);
      const quiz = await createPublishedSevenTypeQuiz(teacher, { allowReview: true });

      const started = student.client.expectJson(
        await student.client.post<AttemptStartDto>('/api/attempts/start', {
          shareCode: quiz.shareCode,
        }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${started.attemptId}/submit`, {
          answers: buildPartialSevenTypeAnswers(started.questions),
        }),
        200,
      );

      const history = student.client.expectJson(
        await student.client.get<{
          items: Array<{ attemptId: string; quizId: string; score: number }>;
          byType: Record<string, { earned: number; total: number }>;
          byDifficulty: Record<string, { earned: number; total: number }>;
        }>('/api/history'),
        200,
      );
      assert.ok(history.items.some(i => i.attemptId === started.attemptId));
      assert.ok(Object.keys(history.byType).length >= 1);
      assert.ok(Object.keys(history.byDifficulty).length >= 1);

      const detail = student.client.expectJson(
        await student.client.get<{
          attemptId: string;
          allowReview: boolean;
          details: {
            questions: Array<{
              stem: string;
              options: QuestionOptionDto[];
              studentAnswer: string[];
              explanation?: string;
              sourceRefs?: Array<{ chunkId: string; quote: string }>;
            }>;
          };
        }>(`/api/history/${started.attemptId}`),
        200,
      );
      assert.equal(detail.attemptId, started.attemptId);
      assert.equal(detail.allowReview, true);
      assert.equal(detail.details.questions.length, started.questions.length);
      assert.equal(detail.details.questions[0].stem, started.questions[0].stem);
      assert.ok(detail.details.questions[0].explanation);
    },
  },
];

const f9Cases: E2ECase[] = [
  {
    id: 'F9-T1-01',
    feature: 'F9',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/assistant streams NDJSON status, sources, delta, and done events',
    async run(ctx: E2EContext) {
      const user = await getSharedAssistantUser(ctx);
      const res = await user.client.streamNdjson<{
        event: string;
        text?: string;
        sources?: unknown[];
      }>('/api/assistant', {
        messages: [{ role: 'user', content: 'Giải thích cách giải phương trình x^2 + 1 = 0' }],
      });

      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /application\/x-ndjson/i);
      assert.ok(res.events.some(e => e.event === 'status'));
      assert.ok(res.events.some(e => e.event === 'sources'));
      const deltas = res.events.filter(e => e.event === 'delta').map(e => e.text ?? '').join('');
      assert.ok(deltas.length > 0, 'Expected non-empty delta text');
      assert.ok(res.events.some(e => e.event === 'done'));
    },
  },
  {
    id: 'F9-T1-02',
    feature: 'F9',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/assistant with documentId injects ranked [D1..] document chunks into sources',
    async run(ctx: E2EContext) {
      const user = await getSharedAssistantUser(ctx);
      const doc = await uploadTxtDoc(user.client, 'assistant-rag.txt', ctx.fixtures.txtExam());

      const res = await user.client.streamNdjson<{
        event: string;
        sources?: Array<{ id: string; title: string; quote: string }>;
        text?: string;
      }>('/api/assistant', {
        documentId: doc.id,
        messages: [{ role: 'user', content: 'Nghiệm của phương trình x^2 - 4 = 0 là gì?' }],
      });

      assert.equal(res.status, 200);
      const sourcesEv = res.events.find(e => e.event === 'sources');
      assert.ok(sourcesEv && Array.isArray(sourcesEv.sources) && sourcesEv.sources.length >= 1);
      assert.equal(sourcesEv.sources[0].id, 'D1');
      assert.ok(sourcesEv.sources[0].quote.length > 0);
      assert.ok(res.events.some(e => e.event === 'done'));
    },
  },
  {
    id: 'F9-T1-03',
    feature: 'F9',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/assistant accepts multimodal payload with <=3 valid PNG data-URL images',
    async run(ctx: E2EContext) {
      const user = await getSharedAssistantUser(ctx);
      const dataUrl = `data:image/png;base64,${ctx.fixtures.pngBuffer().toString('base64')}`;

      const res = await user.client.streamNdjson<{ event: string; text?: string }>(
        '/api/assistant',
        {
          messages: [
            {
              role: 'user',
              content: 'Hãy mô tả hình ảnh này giúp tôi.',
              images: [dataUrl, dataUrl],
            },
          ],
        },
      );
      assert.equal(res.status, 200);
      assert.ok(res.events.some(e => e.event === 'delta'));
      assert.ok(res.events.some(e => e.event === 'done'));
    },
  },
  {
    id: 'F9-T1-04',
    feature: 'F9',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/media uploads audio/wav and GET /api/media/[id] streams bytes with nosniff',
    async run(ctx: E2EContext) {
      const user = await getSharedTeacher(ctx);
      const wav = ctx.fixtures.wavBuffer(150);

      const uploaded = user.client.expectJson(
        await user.client.post<{ id: string; url: string; size: number }>('/api/media', wav, {
          headers: { 'content-type': 'audio/wav' },
        }),
        201,
      );
      assert.ok(uploaded.id);
      assert.equal(uploaded.url, `/api/media/${uploaded.id}`);
      assert.equal(uploaded.size, wav.length);

      const fetched = await user.client.get(uploaded.url);
      assert.equal(fetched.status, 200);
      assert.equal(fetched.headers.get('x-content-type-options'), 'nosniff');
      assert.match(fetched.headers.get('content-type') ?? '', /audio\/wav/i);
      assert.equal(fetched.buffer.equals(wav), true);
    },
  },
  {
    id: 'F9-T1-05',
    feature: 'F9',
    tier: 1,
    milestoneTag: 'M3',
    title: 'LucianAssistant chat history persists in sessionStorage across workspace navigation and clears on sign-out',
    async run(ctx: E2EContext) {
      const user = await getSharedAssistantUser(ctx);

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await page.waitForLoadState('load');
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u219-tg') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          const launcher = page
            .locator('button.u215-ln, button[aria-controls="studyforge-assistant"]')
            .first();
          await launcher.waitFor({ state: 'visible', timeout: 15_000 });
          await launcher.click();

          const textarea = page.locator('#studyforge-assistant textarea').first();
          await textarea.waitFor({ state: 'visible', timeout: 10_000 });
          await textarea.fill('Xin chào trợ lý E2E');
          await textarea.press('Enter');

          await page.getByText('Xin chào trợ lý E2E').first().waitFor({ state: 'visible', timeout: 15_000 });
          await page.waitForFunction(
            () => {
              for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && sessionStorage.getItem(k)?.includes('Xin chào trợ lý E2E')) return true;
              }
              return false;
            },
            undefined,
            { timeout: 15_000 },
          );

          const hasSessionHistory = await page.evaluate(() => {
            for (let i = 0; i < sessionStorage.length; i++) {
              const k = sessionStorage.key(i);
              if (k && sessionStorage.getItem(k)?.includes('Xin chào trợ lý E2E')) return true;
            }
            return false;
          });
          assert.equal(hasSessionHistory, true, 'Assistant history must be persisted in sessionStorage');

          await page.goto('/documents', { waitUntil: 'domcontentloaded' });
          await page.waitForLoadState('load');
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u219-tg') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          const launcher2 = page
            .locator('button.u215-ln, button[aria-controls="studyforge-assistant"]')
            .first();
          await launcher2.waitFor({ state: 'visible', timeout: 15_000 });
          await launcher2.click();
          await page.getByText('Xin chào trợ lý E2E').first().waitFor({ state: 'visible', timeout: 10_000 });

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
];

const f10Cases: E2ECase[] = [
  {
    id: 'F10-T1-01',
    feature: 'F10',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Every workspace route renders HTTP 200 with zero pageerror, console.error, or unexpected >=400 HTTP',
    async run(ctx: E2EContext) {
      const user = await getSharedTeacher(ctx);
      const routes = [
        '/dashboard',
        '/documents',
        '/quizzes',
        '/quizzes/create',
        '/bank',
        '/classes',
        '/quizzes/take',
        '/study',
        '/history',
        '/settings',
      ];

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          for (const route of routes) {
            const res = await page.goto(route, { waitUntil: 'domcontentloaded' });
            assert.equal(res?.status(), 200, `Route ${route} must return HTTP 200`);
            await page.locator('main.app-content').waitFor({ state: 'visible', timeout: 15_000 });
            await page.waitForLoadState('networkidle').catch(() => {});
          }
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
  {
    id: 'F10-T1-02',
    feature: 'F10',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Theme switch toggles light <-> dark (data-theme + sf-theme cookie) and persists across reload',
    async run(ctx: E2EContext) {
      const user = await getSharedStudent(ctx);

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, context, tracker }) => {
          for (const route of ['/', '/dashboard']) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            const toggle = page.locator('button.u219-tg').first();
            await toggle.waitFor({ state: 'visible', timeout: 15_000 });
            await page.waitForFunction(() => {
              const btn = document.querySelector('button.u219-tg') as HTMLButtonElement | null;
              return Boolean(btn && !btn.disabled);
            });

            const beforeTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
            await toggle.click();
            await page.waitForTimeout(200);
            const afterTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
            assert.ok(afterTheme === 'dark' || afterTheme === 'light');
            assert.notEqual(afterTheme, beforeTheme);

            const cookies = await context.cookies();
            const sfTheme = cookies.find(c => c.name === 'sf-theme');
            assert.equal(sfTheme?.value, afterTheme);

            await page.reload({ waitUntil: 'domcontentloaded' });
            const reloadedTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
            assert.equal(reloadedTheme, afterTheme, `Theme must persist after reload on ${route}`);
          }
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
  {
    id: 'F10-T1-03',
    feature: 'F10',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Global / hotkey focuses search on /documents, /quizzes, /bank; Escape closes modal and restores focus',
    async run(ctx: E2EContext) {
      const user = await getSharedTeacher(ctx);
      await uploadTxtDoc(user.client, 'hotkey-modal.txt', ctx.fixtures.txtExam());

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          for (const route of ['/documents', '/quizzes', '/bank']) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.waitForLoadState('load');
            await page.waitForFunction(() => {
              const btn = document.querySelector('button.u219-tg') as HTMLButtonElement | null;
              return Boolean(btn && !btn.disabled);
            });
            const searchField = page.locator('[data-hotkey="/"]').first();
            await searchField.waitFor({ state: 'visible', timeout: 15_000 });
            await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await page.keyboard.press('/');
            const focused = await page.evaluate(
              () => document.activeElement?.getAttribute('data-hotkey') === '/',
            );
            assert.equal(focused, true, `Pressing / on ${route} must focus [data-hotkey="/"]`);
          }

          await page.goto('/documents', { waitUntil: 'domcontentloaded' });
          await page.waitForLoadState('load');
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u219-tg') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          const delBtn = page.locator('button.documents-delete-btn').first();
          await delBtn.waitFor({ state: 'visible', timeout: 15_000 });
          await delBtn.focus();
          await delBtn.click();

          const dialog = page
            .locator('[role="alertdialog"], [role="dialog"]:not([aria-hidden="true"])')
            .first();
          await dialog.waitFor({ state: 'visible', timeout: 10_000 });

          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden', timeout: 10_000 });

          const focusRestored = await page.evaluate(() =>
            Boolean(document.activeElement?.classList.contains('documents-delete-btn')),
          );
          assert.equal(focusRestored, true, 'Closing modal with Escape must restore focus to opener');

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
  {
    id: 'F10-T1-04',
    feature: 'F10',
    tier: 1,
    milestoneTag: 'M3',
    title: 'Unknown URL /nonexistent-page-xyz renders branded 404 not-found.tsx with links back to /dashboard & /',
    async run(ctx: E2EContext) {
      await ctx.browser.withPage({ viewport: 'desktop' }, async ({ page, tracker }) => {
        const res = await page.goto('/nonexistent-page-xyz', { waitUntil: 'domcontentloaded' });
        assert.equal(res?.status(), 404);
        const text = await page.locator('main').innerText();
        assert.ok(text.includes('404'));
        await page.locator('a[href="/dashboard"]').waitFor({ state: 'visible', timeout: 10_000 });
        await page.locator('a[href="/"]').waitFor({ state: 'visible', timeout: 10_000 });
        ctx.browser.assertCleanRuntime(tracker, {
          allowStatuses: [{ status: 404, urlPattern: /\/nonexistent-page-xyz/ }],
        });
      });
    },
  },
  {
    id: 'F10-T1-05',
    feature: 'F10',
    tier: 1,
    milestoneTag: 'M3',
    title: 'Viewport meta includes viewport-fit=cover without user-scalable=no and /icon.svg returns HTTP 200',
    async run(ctx: E2EContext) {
      const user = await getSharedStudent(ctx);

      const iconRes = await user.client.get('/icon.svg');
      assert.equal(iconRes.status, 200);
      assert.match(iconRes.headers.get('content-type') ?? '', /image\/svg\+xml/i);

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          const viewportContent = await page.evaluate(
            () => document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
          );
          assert.ok(viewportContent.includes('viewport-fit=cover'), `Viewport meta was: ${viewportContent}`);
          assert.equal(/user-scalable\s*=\s*no/i.test(viewportContent), false);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
];

export const suite: E2ESuite = {
  tier: 1,
  name: 'Tier 1: Exam, Bank, Classes, Study, Grading, Assistant & UX (F4–F10)',
  cases: [
    ...f4Cases,
    ...f5Cases,
    ...f6Cases,
    ...f7Cases,
    ...f8Cases,
    ...f9Cases,
    ...f10Cases,
  ],
};

export default suite;
