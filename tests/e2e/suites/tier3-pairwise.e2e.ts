import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type {
  E2ECase,
  E2EContext,
  E2ESuite,
  HttpClient,
  RegisteredUser,
} from '../harness/types';

const sharedUsers = new Map<string, Promise<RegisteredUser>>();

function getSharedUser(
  ctx: E2EContext,
  slot: string,
  role: 'student' | 'teacher',
): Promise<RegisteredUser> {
  const key = `${ctx.baseUrl}:${role}:${slot}`;
  let pending = sharedUsers.get(key);
  if (!pending) {
    pending = ctx.registerUser({ role });
    sharedUsers.set(key, pending);
  }
  return pending;
}

interface DocChunkDto {
  id: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
}

interface DocDetailDto {
  id: string;
  title: string;
  status: string;
  revision: number;
  rawText: string | null;
  chunks: DocChunkDto[];
  analysis: {
    counts: Record<string, number>;
    total: number;
  };
}

interface QuizQuestionPayload {
  id: string;
  type: 'single' | 'multiple' | 'boolean' | 'fill' | 'short' | 'ordering' | 'matching';
  stem: string;
  options: Array<{ id: string; text: string }>;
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
  audioAssetId?: string | null;
  rubric?: string | null;
  tags?: string[];
}

function firstQuoteFromChunk(chunk: DocChunkDto): string {
  const line = chunk.content
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length >= 6);
  return (line ?? chunk.content.trim()).slice(0, 100);
}

async function uploadAndFetchDoc(
  client: HttpClient,
  buffer: Buffer,
  filename = 'pairwise-exam.txt',
): Promise<DocDetailDto> {
  const startRes = await client.post<{ uploadId: string; partBytes: number }>(
    '/api/documents/uploads',
    { filename, size: buffer.length },
  );
  const { uploadId, partBytes } = client.expectJson(startRes, 201);

  for (let offset = 0, part = 0; offset < buffer.length; offset += partBytes, part += 1) {
    const slice = buffer.subarray(offset, offset + partBytes);
    const putRes = await client.putBinary(
      `/api/documents/uploads/${uploadId}`,
      slice,
      'application/octet-stream',
      { headers: { 'x-upload-part': String(part) } },
    );
    client.expectJson(putRes, 200);
  }

  const completeRes = await client.post<{
    success: boolean;
    documents: Array<{ id: string; status: string }>;
  }>(`/api/documents/uploads/${uploadId}/complete`);
  const completed = client.expectJson(completeRes, 200);
  const docId = completed.documents[0]?.id;
  assert.ok(docId, 'Completed upload must return document id');

  const detailRes = await client.get<DocDetailDto>(`/api/documents/${docId}`);
  return client.expectJson(detailRes, 200);
}

function makeSingleQuestion(
  doc: DocDetailDto,
  overrides: Partial<QuizQuestionPayload> = {},
): QuizQuestionPayload {
  const chunk = doc.chunks[0];
  assert.ok(chunk, 'Document must have at least one chunk for citation');
  const optA = randomUUID();
  const optB = randomUUID();
  const optC = randomUUID();
  const optD = randomUUID();

  return {
    id: randomUUID(),
    type: 'single',
    stem: 'Giá trị nào sau đây là nghiệm của phương trình $x^2 - 4 = 0$?',
    options: [
      { id: optA, text: '$x = 2$ hoặc $x = -2$' },
      { id: optB, text: '$x = 4$' },
      { id: optC, text: '$x = 0$' },
      { id: optD, text: 'Vô nghiệm' },
    ],
    correctOptionIds: [optA],
    acceptedAnswers: [],
    explanation: 'Phân tích $x^2 - 4 = (x - 2)(x + 2) = 0$.',
    points: 1,
    difficulty: 'comprehension',
    topic: 'Đại số',
    answerOrigin: 'document',
    sourceRefs: [{ chunkId: chunk.id, quote: firstQuoteFromChunk(chunk) }],
    reviewed: true,
    ...overrides,
  };
}

function makeShortQuestion(
  doc: DocDetailDto,
  overrides: Partial<QuizQuestionPayload> = {},
): QuizQuestionPayload {
  const chunk = doc.chunks[0];
  assert.ok(chunk, 'Document must have at least one chunk for citation');
  return {
    id: randomUUID(),
    type: 'short',
    stem: 'Nguyên tố hóa học có ký hiệu O là gì?',
    options: [],
    correctOptionIds: [],
    acceptedAnswers: ['Oxy'],
    explanation: 'Ký hiệu hóa học O tương ứng với nguyên tố Oxy.',
    points: 2,
    difficulty: 'recognition',
    topic: 'Hóa học',
    answerOrigin: 'document',
    sourceRefs: [{ chunkId: chunk.id, quote: firstQuoteFromChunk(chunk) }],
    reviewed: true,
    rubric: 'Chấp nhận Oxy hoặc Oxygen',
    ...overrides,
  };
}

async function createAndPublishQuiz(
  client: HttpClient,
  doc: DocDetailDto,
  opts: {
    title: string;
    questions: QuizQuestionPayload[];
    durationMinutes?: number;
    allowReview?: boolean;
    mode?: 'exam' | 'practice';
    maxAttempts?: number | null;
  },
): Promise<{ quizId: string; shareCode: string; versionId: string }> {
  const saveRes = await client.post<{
    quiz: { id: string; title: string; questionCount: number };
  }>('/api/quizzes', {
    requestId: randomUUID(),
    documentId: doc.id,
    title: opts.title,
    durationMinutes: opts.durationMinutes ?? 15,
    questions: opts.questions,
  });
  const saved = client.expectJson(saveRes, [200, 201]);
  const quizId = saved.quiz.id;

  if (opts.mode || opts.maxAttempts !== undefined) {
    const patchRes = await client.patch(`/api/quizzes/${quizId}`, {
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.maxAttempts !== undefined ? { maxAttempts: opts.maxAttempts } : {}),
    });
    client.expectJson(patchRes, 200);
  }

  const pubRes = await client.post<{
    success: boolean;
    versionId: string;
    shareCode: string;
  }>(`/api/quizzes/${quizId}/publish`, {
    durationMinutes: opts.durationMinutes ?? 15,
    allowReview: opts.allowReview ?? true,
  });
  const pub = client.expectJson(pubRes, 200);
  assert.ok(pub.shareCode, 'Publish must return shareCode');
  return { quizId, shareCode: pub.shareCode, versionId: pub.versionId };
}

const cases: E2ECase[] = [
  {
    id: 'F1-T3-01',
    feature: 'F1',
    tier: 3,
    milestoneTag: 'M3',
    title: 'Register -> verify email via mail artifact -> change password in /settings -> old session invalidated & data preserved',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'teacher' });
      const doc = await uploadAndFetchDoc(
        reg.client,
        ctx.fixtures.txtExam({ title: 'Tài liệu giữ lại sau đổi mật khẩu' }),
      );

      // Resend verification email and consume token from isolated mail dir
      const resendRes = await reg.client.post('/api/auth/resend-verification');
      clientExpectOkOrVerify(reg.client, resendRes);
      const mails = await ctx.readMailTokens(reg.user.email);
      const verifyMail = [...mails].reverse().find(m => m.token);
      assert.ok(verifyMail?.token, 'Expected verification email artifact with 64-hex token');

      const verifyRes = await reg.client.post<{ success: boolean; emailVerifiedAt: string }>(
        '/api/auth/verify-email',
        { token: verifyMail.token },
      );
      const verified = reg.client.expectJson(verifyRes, 200);
      assert.ok(verified.emailVerifiedAt, 'emailVerifiedAt must be populated');

      // Secondary API session logged in before password change
      const oldSessionClient = ctx.createClient();
      const loginOldRes = await oldSessionClient.post('/api/auth/login', {
        email: reg.user.email,
        password: reg.password,
      });
      oldSessionClient.expectJson(loginOldRes, 200);

      const newPassword = 'NewStrongPass!2026';
      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/settings', { waitUntil: 'domcontentloaded' });
          await page.getByText('Email đã xác minh').waitFor({ state: 'visible', timeout: 15_000 });
          await page.getByPlaceholder('Nhập mật khẩu hiện tại').fill(reg.password);
          await page.getByPlaceholder('Tối thiểu 12 ký tự an toàn').fill(newPassword);
          await page.getByPlaceholder('Nhập lại mật khẩu mới').fill(newPassword);
          await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
          await page.getByText('Đã cập nhật mật khẩu.').waitFor({ state: 'visible', timeout: 10_000 });
          ctx.browser.assertCleanRuntime(tracker);
        },
      );

      // Old session must be invalidated (401)
      const staleDocsRes = await oldSessionClient.get('/api/documents');
      assert.equal(
        staleDocsRes.status,
        401,
        `Old session token must be invalidated after password change, got ${staleDocsRes.status}`,
      );

      // Re-login with new password succeeds and preserves documents
      const freshClient = ctx.createClient();
      const reloginRes = await freshClient.post('/api/auth/login', {
        email: reg.user.email,
        password: newPassword,
      });
      freshClient.expectJson(reloginRes, 200);

      const docsAfter = await freshClient.get<{ items: Array<{ id: string }> }>('/api/documents');
      const docsBody = freshClient.expectJson(docsAfter, 200);
      assert.ok(
        docsBody.items.some(d => d.id === doc.id),
        'User document must remain intact after email verify and password rotation',
      );
    },
  },

  {
    id: 'F1-T3-02',
    feature: 'F1',
    tier: 3,
    milestoneTag: 'M1',
    title: 'Student vs teacher role persists across profile updates and rejects role escalation',
    async run(ctx: E2EContext) {
      const student = await ctx.registerUser({ role: 'student' });
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');

      // Attempt privilege escalation via PATCH /api/auth/profile
      const escalateRes = await student.client.patch('/api/auth/profile', {
        name: 'Updated Student',
        role: 'teacher',
      });
      assert.equal(escalateRes.status, 400, 'Strict profile schema must reject unknown role field');

      const validUpdate = await student.client.patch<{ user: { name: string; role: string } }>(
        '/api/auth/profile',
        { name: 'Updated Student Name' },
      );
      const updated = student.client.expectJson(validUpdate, 200);
      assert.equal(updated.user.role, 'student');
      assert.equal(updated.user.name, 'Updated Student Name');

      // Student still cannot create teacher classes
      const classAttempt = await student.client.post('/api/classes', { name: 'Unauthorized Class' });
      assert.equal(classAttempt.status, 403);

      // Teacher profile remains teacher and can create classes
      const tProfile = await teacher.client.get<{ user: { role: string } }>('/api/auth/profile');
      assert.equal(teacher.client.expectJson(tProfile, 200).user.role, 'teacher');
      const classRes = await teacher.client.post('/api/classes', { name: '12A1 Toán' });
      teacher.client.expectJson(classRes, 201);
    },
  },

  {
    id: 'F2-T3-01',
    feature: 'F2',
    tier: 3,
    milestoneTag: 'M4',
    title: 'Upload .txt exam -> edit rawText in Document Studio -> save revision -> /quizzes/create?docId= reflects updated counts',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const initialTxt = ctx.fixtures.txtExam({ includeAllTypes: false });
      const doc = await uploadAndFetchDoc(teacher.client, initialTxt, `edit-sync-${Date.now()}.txt`);
      const initialTotal = doc.analysis.total;

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/documents?id=${doc.id}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.documents-reader-heading h2').waitFor({ state: 'visible', timeout: 15_000 });

          // Switch to Văn bản tab and append a new single-choice question
          await page.locator('#document-tab-text').click();
          const editor = page.locator('#document-text');
          await editor.waitFor({ state: 'visible', timeout: 10_000 });
          const currentVal = await editor.inputValue();
          const appended = [
            currentVal.trim(),
            '',
            'Câu 3: Giá trị của $\\sqrt{49}$ là bao nhiêu?',
            'A. 7',
            'B. 6',
            'C. 8',
            'D. 9',
            'Đáp án: A',
            'Lời giải: Vì $7^2 = 49$ và $7 > 0$ nên $\\sqrt{49} = 7$.',
          ].join('\n');
          await editor.fill(appended);

          await page.getByRole('button', { name: 'Lưu & phân loại lại' }).click();
          await page.getByText('Đã lưu và phân loại lại câu hỏi từ văn bản mới.').waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          // Navigate to /quizzes/create?docId={id} and verify updated count renders
          await page.goto(`/quizzes/create?docId=${doc.id}`, { waitUntil: 'domcontentloaded' });
          await page
            .getByText(`Nhận diện ${initialTotal + 1} câu`)
            .waitFor({ state: 'visible', timeout: 15_000 });

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F2-T3-02',
    feature: 'F2',
    tier: 3,
    milestoneTag: 'NOW',
    title: 'Upload doc -> publish quiz -> student submits attempt -> DELETE /api/documents/[id] blocked with 409 CONFLICT',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await ctx.registerUser({ role: 'student' });

      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
        `protected-doc-${Date.now()}.txt`,
      );
      const q1 = makeSingleQuestion(doc);
      const { shareCode } = await createAndPublishQuiz(teacher.client, doc, {
        title: 'Đề khóa xóa tài liệu',
        questions: [q1],
      });

      const startRes = await student.client.post<{
        attemptId: string;
        questions: Array<{ id: string; options: Array<{ id: string }> }>;
      }>('/api/attempts/start', { shareCode });
      const started = student.client.expectJson(startRes, 200);
      const sq = started.questions[0];

      const submitRes = await student.client.post<{ score: number }>(
        `/api/attempts/${started.attemptId}/submit`,
        { answers: { [sq.id]: [sq.options[0].id] } },
      );
      student.client.expectJson(submitRes, 200);

      const delRes = await teacher.client.delete<{ error: { code: string } }>(
        `/api/documents/${doc.id}`,
      );
      const delErr = teacher.client.expectJson(delRes, 409);
      assert.equal(delErr.error.code, 'CONFLICT');

      // Document remains accessible
      const checkDoc = await teacher.client.get(`/api/documents/${doc.id}`);
      teacher.client.expectJson(checkDoc, 200);
    },
  },

  {
    id: 'F3-T3-01',
    feature: 'F3',
    tier: 3,
    milestoneTag: 'M1',
    title: 'Save draft -> reload /quizzes/create?quizId= -> edit & publish -> duplicate -> duplicate is draft while original immutable',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await ctx.registerUser({ role: 'student' });
      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );

      const q1 = makeSingleQuestion(doc, { reviewed: false });
      const saveRes = await teacher.client.post<{ quiz: { id: string } }>('/api/quizzes', {
        requestId: randomUUID(),
        documentId: doc.id,
        title: 'Đề nháp gốc M1',
        durationMinutes: 20,
        questions: [q1],
      });
      const quizId = teacher.client.expectJson(saveRes, 201).quiz.id;

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/create?quizId=${quizId}`, { waitUntil: 'domcontentloaded' });
          await page.getByText('1 câu · 20 phút').waitFor({ state: 'visible', timeout: 15_000 });
          await page.getByRole('button', { name: 'Duyệt tất cả' }).click();
          const confirmBtn = page.getByRole('button', { name: 'Đã kiểm tra, duyệt tất cả' });
          await confirmBtn.waitFor({ state: 'visible', timeout: 5_000 });
          await confirmBtn.click();
          await page.getByRole('button', { name: 'Xuất bản đề →' }).click();
          await page.getByText('Duyệt thành công').waitFor({ state: 'visible', timeout: 15_000 });
          ctx.browser.assertCleanRuntime(tracker);
        },
      );

      // Update settings to allowReview=false & maxAttempts=2
      const patchRes = await teacher.client.patch(`/api/quizzes/${quizId}`, {
        allowReview: false,
        maxAttempts: 2,
      });
      teacher.client.expectJson(patchRes, 200);

      // Duplicate quiz
      const dupRes = await teacher.client.post<{
        quiz: { id: string; isPublished: boolean; title: string };
      }>(`/api/quizzes/${quizId}/duplicate`);
      const dup = teacher.client.expectJson(dupRes, [200, 201]);
      assert.notEqual(dup.quiz.id, quizId);
      assert.equal(dup.quiz.isPublished, false);

      // Verify original stays published and unmutated when student starts attempt
      const quizDetailRes = await teacher.client.get<{
        isPublished: boolean;
        shareCode: string;
        allowReview: boolean;
      }>(`/api/quizzes/${quizId}`);
      const orig = teacher.client.expectJson(quizDetailRes, 200);
      assert.equal(orig.isPublished, true);
      assert.equal(orig.allowReview, false);

      const startRes = await student.client.post('/api/attempts/start', {
        shareCode: orig.shareCode,
      });
      student.client.expectJson(startRes, 200);
    },
  },

  {
    id: 'F3-T3-02',
    feature: 'F3',
    tier: 3,
    milestoneTag: 'NOW',
    title: 'Author CodeExamStudio draft with LaTeX + audio asset -> prepare & publish -> audio & KaTeX render in review and exam room',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student-f3-preview', 'student');

      // Upload WAV audio asset
      const wav = ctx.fixtures.wavBuffer(150);
      const mediaRes = await teacher.client.post<{ id: string; url: string }>(
        '/api/media',
        wav,
        { headers: { 'content-type': 'audio/wav' } },
      );
      const media = teacher.client.expectJson(mediaRes, 201);
      assert.ok(media.url.startsWith('/api/media/'));

      // Create CodeExamStudio draft with KaTeX formula
      const draftId = randomUUID();
      const examCode = [
        'PHẦN I. TRẮC NGHIỆM',
        '',
        'Câu 1: Nghe và giải phương trình $\\sqrt{x^2} = 3$ trên $\\mathbb{R}$.',
        '*A. $x = 3$ hoặc $x = -3$',
        'B. $x = 3$',
        'C. $x = -3$',
        'D. Vô nghiệm',
        'Lời giải: Theo định nghĩa giá trị tuyệt đối, $\\sqrt{x^2} = |x| = 3 \\Rightarrow x = \\pm 3$.',
      ].join('\n');

      const draftSaveRes = await teacher.client.post<{ id: string; revision: number }>(
        '/api/exam-drafts',
        {
          id: draftId,
          revision: 0,
          code: examCode,
          title: 'Đề nghe + Toán LaTeX',
          minutes: 15,
          sourceDocumentId: null,
        },
      );
      const savedDraft = teacher.client.expectJson(draftSaveRes, 200);

      const prepRes = await teacher.client.post<{
        documentId: string;
        questions: QuizQuestionPayload[];
      }>(`/api/exam-drafts/${draftId}/prepare`, {
        revision: savedDraft.revision,
        excludeManual: false,
      });
      const prepared = teacher.client.expectJson(prepRes, 200);
      assert.equal(prepared.questions.length, 1);

      // Attach audioAssetId and mark reviewed, save & publish
      const questionsWithAudio = prepared.questions.map(q => ({
        ...q,
        audioAssetId: media.id,
        reviewed: true,
      }));
      const saveQuizRes = await teacher.client.post<{ quiz: { id: string } }>('/api/quizzes', {
        requestId: randomUUID(),
        documentId: prepared.documentId,
        title: 'Đề nghe + Toán LaTeX',
        durationMinutes: 15,
        questions: questionsWithAudio,
      });
      const quizId = teacher.client.expectJson(saveQuizRes, 201).quiz.id;
      const pubRes = await teacher.client.post<{ shareCode: string }>(
        `/api/quizzes/${quizId}/publish`,
        { durationMinutes: 15, allowReview: true },
      );
      const { shareCode } = teacher.client.expectJson(pubRes, 200);

      // Verify in Playwright exam room that KaTeX and <audio> render cleanly with HTTP 200 media
      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });
          const katexCount = await page.locator('.q-stem .katex').count();
          assert.ok(katexCount >= 1, 'Expected KaTeX formula to render in exam stem');
          const audioSrc = await page.locator('audio').getAttribute('src');
          assert.equal(audioSrc, media.url);
          const mediaFetch = await page.request.get(media.url);
          assert.equal(mediaFetch.status(), 200);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T3-01',
    feature: 'F4',
    tier: 3,
    milestoneTag: 'NOW',
    title: 'Practice mode check Q1 -> answer Q2 wrong -> submit -> Ôn lại câu sai -> /study?deck=attempt: has wrong answers only',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await ctx.registerUser({ role: 'student' });
      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );

      const q1 = makeSingleQuestion(doc, { stem: 'Câu luyện tập 1 (sẽ làm đúng): $1+1=$?' });
      const q2 = makeSingleQuestion(doc, { stem: 'Câu luyện tập 2 (sẽ làm sai): $2+2=$?' });
      const { shareCode } = await createAndPublishQuiz(teacher.client, doc, {
        title: 'Đề luyện tập + ôn câu sai',
        questions: [q1, q2],
        mode: 'practice',
        allowReview: true,
      });

      const startRes = await student.client.post<{
        attemptId: string;
        isPracticeMode: boolean;
        questions: Array<{ id: string; stem: string; options: Array<{ id: string; text: string }> }>;
      }>('/api/attempts/start', { shareCode });
      const started = student.client.expectJson(startRes, 200);
      assert.equal(started.isPracticeMode, true);

      const sq1 = started.questions.find(q => q.stem.includes('Câu luyện tập 1'))!;
      const sq2 = started.questions.find(q => q.stem.includes('Câu luyện tập 2'))!;
      const q1RightOpt = sq1.options.find(o => o.text.includes('x = 2'))!;
      const q2WrongOpt = sq2.options.find(o => o.text.includes('x = 4'))!;

      // Check Q1 in practice mode
      const checkRes = await student.client.post<{ correct: boolean; explanation: string }>(
        `/api/attempts/${started.attemptId}/check`,
        { questionId: sq1.id, values: [q1RightOpt.id] },
      );
      const checked = student.client.expectJson(checkRes, 200);
      assert.equal(checked.correct, true);
      assert.ok(checked.explanation.length > 0);

      // Submit via UI so we also verify the "Ôn lại câu sai" button -> /study?deck=attempt:...
      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          // Find Q2 in the exam room via palette and pick the wrong option
          const total = started.questions.length;
          for (let i = 0; i < total; i += 1) {
            await page.locator('.palette-num').nth(i).click();
            const stemText = await page.locator('.q-stem').innerText();
            if (stemText.includes('Câu luyện tập 2')) {
              await page.locator('.opt-btn', { hasText: 'x = 4' }).click();
              break;
            }
          }

          await page.locator('.palette-submit').click();
          const confirmBtn = page.locator('[role="alertdialog"] button.q-btn.submit');
          await confirmBtn.waitFor({ state: 'visible', timeout: 5_000 });
          await confirmBtn.click();

          const practiceWrongBtn = page.locator('button.res-btn.primary', {
            hasText: 'Ôn lại câu sai (1)',
          });
          await practiceWrongBtn.waitFor({ state: 'visible', timeout: 15_000 });
          await practiceWrongBtn.click();

          await page.waitForURL(url => url.pathname === '/study' && url.search.includes('deck=attempt%3A'), {
            timeout: 15_000,
          });
          const frontContent = page.locator('.study-face.front .study-card-content');
          await frontContent.waitFor({ state: 'visible', timeout: 15_000 });
          const cardText = await frontContent.innerText();
          assert.ok(
            cardText.includes('Câu luyện tập 2'),
            `Expected study deck to contain only the wrong question, got: ${cardText}`,
          );
          assert.ok(!cardText.includes('Câu luyện tập 1'));
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T3-02',
    feature: 'F4',
    tier: 3,
    milestoneTag: 'NOW',
    title: 'Active exam blocks POST /api/assistant (403 ACTIVE_EXAM) until exam is submitted',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await ctx.registerUser({ role: 'student' });
      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );
      const { shareCode } = await createAndPublishQuiz(teacher.client, doc, {
        title: 'Đề khóa trợ lý khi đang thi',
        questions: [makeSingleQuestion(doc)],
      });

      const startRes = await student.client.post<{
        attemptId: string;
        questions: Array<{ id: string; options: Array<{ id: string }> }>;
      }>('/api/attempts/start', { shareCode });
      const started = student.client.expectJson(startRes, 200);

      // Assistant blocked while active
      const blockedRes = await student.client.post<{ error: { code: string } }>('/api/assistant', {
        messages: [{ role: 'user', content: 'Giải hộ câu này với' }],
      });
      const blocked = student.client.expectJson(blockedRes, 403);
      assert.equal(blocked.error.code, 'ACTIVE_EXAM');

      // Submit exam
      const sq = started.questions[0];
      const submitRes = await student.client.post(`/api/attempts/${started.attemptId}/submit`, {
        answers: { [sq.id]: [sq.options[0].id] },
      });
      student.client.expectJson(submitRes, 200);

      // Assistant succeeds after submit
      const streamRes = await student.client.streamNdjson<{ event: string }>('/api/assistant', {
        messages: [{ role: 'user', content: 'Giải thích phương trình x^2 + 1 = 0' }],
      });
      assert.equal(streamRes.status, 200);
      assert.ok(
        streamRes.events.some(e => e.event === 'done'),
        'Expected NDJSON done event from assistant after exam submission',
      );
    },
  },

  {
    id: 'F5-T3-01',
    feature: 'F5',
    tier: 3,
    milestoneTag: 'NOW',
    title: 'Quiz A -> tag 3 questions in /bank -> compose Quiz B -> review & publish Quiz B -> Quiz A untouched',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );

      const batchTag = randomUUID().slice(0, 6);
      const q1 = makeSingleQuestion(doc, { stem: `Bank compose ${batchTag} Q1` });
      const q2 = makeSingleQuestion(doc, { stem: `Bank compose ${batchTag} Q2` });
      const q3 = makeSingleQuestion(doc, { stem: `Bank compose ${batchTag} Q3` });
      const quizA = await createAndPublishQuiz(teacher.client, doc, {
        title: `Quiz A Gốc ${batchTag}`,
        questions: [q1, q2, q3],
      });

      const bankRes = await teacher.client.get<{ items: Array<{ id: string; stem: string }> }>(
        '/api/bank?limit=100',
      );
      const bank = teacher.client.expectJson(bankRes, 200);
      const targetIds = bank.items
        .filter(i => i.stem.startsWith(`Bank compose ${batchTag}`))
        .map(i => i.id);
      assert.equal(targetIds.length, 3);

      for (const qId of targetIds) {
        const tagRes = await teacher.client.patch<{ tags: string[] }>(`/api/bank/${qId}`, {
          tags: ['on-tap-ck'],
        });
        const tagged = teacher.client.expectJson(tagRes, 200);
        assert.ok(tagged.tags.includes('on-tap-ck'));
      }

      const composeRes = await teacher.client.post<{ quiz: { id: string } }>('/api/bank/quiz', {
        questionIds: targetIds,
        title: 'Quiz B Ghép Từ Kho',
        durationMinutes: 25,
      });
      const quizBId = teacher.client.expectJson(composeRes, 201).quiz.id;
      assert.notEqual(quizBId, quizA.quizId);

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/create?quizId=${quizBId}`, { waitUntil: 'domcontentloaded' });
          await page.getByText('3 câu · 25 phút').waitFor({ state: 'visible', timeout: 15_000 });
          const bulkBtn = page.locator('button.studio-bulk-review');
          if ((await bulkBtn.getAttribute('aria-pressed')) !== 'true') {
            await bulkBtn.click();
            await page.getByRole('button', { name: 'Đã kiểm tra, duyệt tất cả' }).click();
          }
          await page.getByRole('button', { name: 'Xuất bản đề →' }).click();
          await page.getByText('Duyệt thành công').waitFor({ state: 'visible', timeout: 15_000 });
          ctx.browser.assertCleanRuntime(tracker);
        },
      );

      // Quiz A remains untouched
      const origRes = await teacher.client.get<{
        title: string;
        shareCode: string;
        questions: Array<{ id: string }>;
      }>(`/api/quizzes/${quizA.quizId}`);
      const orig = teacher.client.expectJson(origRes, 200);
      assert.equal(orig.title, `Quiz A Gốc ${batchTag}`);
      assert.equal(orig.shareCode, quizA.shareCode);
      assert.equal(orig.questions.length, 3);
    },
  },

  {
    id: 'F6-T3-01',
    feature: 'F6',
    tier: 3,
    milestoneTag: 'M1',
    title: 'Class assignment -> student dashboard Bài được giao -> take via quizId/code & submit -> live class & analytics',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await ctx.registerUser({ role: 'student' });

      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );
      const { quizId } = await createAndPublishQuiz(teacher.client, doc, {
        title: 'Đề giao lớp 12A',
        questions: [makeSingleQuestion(doc)],
      });

      const clsRes = await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
        name: 'Lớp 12A Lý',
      });
      const cls = teacher.client.expectJson(clsRes, 201);

      const assignRes = await teacher.client.post(`/api/classes/${cls.id}/assignments`, {
        quizId,
        note: 'Hoàn thành trước tối nay',
      });
      teacher.client.expectJson(assignRes, 201);

      const joinRes = await student.client.post('/api/classes/join', { code: cls.joinCode });
      student.client.expectJson(joinRes, 200);

      // Student sees assignment on dashboard & starts via authorized quizId (M1 membership check)
      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await page.getByText('Đề giao lớp 12A').first().waitFor({ state: 'visible', timeout: 15_000 });
          ctx.browser.assertCleanRuntime(tracker);
        },
      );

      const startRes = await student.client.post<{
        attemptId: string;
        questions: Array<{ id: string; options: Array<{ id: string }> }>;
      }>('/api/attempts/start', { quizId });
      const started = student.client.expectJson(startRes, 200);
      const sq = started.questions[0];

      const submitRes = await student.client.post(`/api/attempts/${started.attemptId}/submit`, {
        answers: { [sq.id]: [sq.options[0].id] },
      });
      student.client.expectJson(submitRes, 200);

      // Teacher sees live result in /api/classes/[id] & /api/quizzes/[id]/analytics
      const classDetailRes = await teacher.client.get<{
        assignments: Array<{ quizId: string; submitted: number; members: number }>;
      }>(`/api/classes/${cls.id}`);
      const classDetail = teacher.client.expectJson(classDetailRes, 200);
      const row = classDetail.assignments.find(a => a.quizId === quizId);
      assert.equal(row?.submitted, 1);
      assert.equal(row?.members, 1);

      const analyticsRes = await teacher.client.get<{ summary: { students: number } }>(
        `/api/quizzes/${quizId}/analytics`,
      );
      assert.equal(teacher.client.expectJson(analyticsRes, 200).summary.students, 1);
    },
  },

  {
    id: 'F7-T3-01',
    feature: 'F7',
    tier: 3,
    milestoneTag: 'NOW',
    title: 'Import deck from Document -> rate card 0 (remains due) & card 3 (Easy) -> verify stats & dashboard KPIs',
    async run(ctx: E2EContext) {
      const user = await ctx.registerUser({ role: 'student' });
      const doc = await uploadAndFetchDoc(
        user.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );

      const deckRes = await user.client.post<{ deck: string; created: number; total: number }>(
        '/api/study/decks',
        { source: 'document', documentId: doc.id },
      );
      const imported = user.client.expectJson(deckRes, 200);
      assert.ok(imported.total >= 2, 'Document must yield at least 2 flashcards');

      const studyBefore = await user.client.get<{
        stats: { total: number; due: number; reviewedToday: number; streak: number };
        cards: Array<{ id: string }>;
      }>(`/api/study?deck=${encodeURIComponent(imported.deck)}`);
      const before = user.client.expectJson(studyBefore, 200);
      assert.equal(before.cards.length, imported.total);

      // Rate first card 0 (Quên -> stays due in 10 mins, intervalDays=0)
      const r0Res = await user.client.post<{ intervalDays: number; lapses: number; dueAt: string }>(
        '/api/study/review',
        { cardId: before.cards[0].id, rating: 0 },
      );
      const r0 = user.client.expectJson(r0Res, 200);
      assert.equal(r0.intervalDays, 0);
      assert.equal(r0.lapses, 1);
      assert.ok(Date.parse(r0.dueAt) <= Date.now() + 11 * 60_000);

      // Rate second card 3 (Dễ -> pushed out > 1 day)
      const r3Res = await user.client.post<{ intervalDays: number; dueAt: string }>(
        '/api/study/review',
        { cardId: before.cards[1].id, rating: 3 },
      );
      const r3 = user.client.expectJson(r3Res, 200);
      assert.ok(r3.intervalDays >= 1);
      assert.ok(Date.parse(r3.dueAt) > Date.now() + 24 * 3600_000);

      const studyAfter = await user.client.get<{
        stats: { due: number; reviewedToday: number; streak: number };
      }>('/api/study?due=1');
      const after = user.client.expectJson(studyAfter, 200);
      assert.equal(after.stats.reviewedToday, 2);
      assert.ok(after.stats.streak >= 1);
      assert.equal(after.stats.due, imported.total - 2);

      // Verify dashboard displays matching studyDue & streak KPIs
      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await page.getByText('Ôn tập hôm nay').waitFor({ state: 'visible', timeout: 15_000 });
          const dueText = await page.locator('.ld-today-due .ld-today-num').innerText();
          assert.equal(Number(dueText.trim()), after.stats.due);
          await page
            .locator('.ld-today-due .ld-today-sub', { hasText: `${after.stats.streak} ngày liên tiếp` })
            .waitFor({ state: 'visible', timeout: 5_000 });
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F8-T3-01',
    feature: 'F8',
    tier: 3,
    milestoneTag: 'M1',
    title: 'Short-answer submit (0 pts pendingReview) -> AI suggest (score stays 0) -> confirm -> history & analytics update',
    async run(ctx: E2EContext) {
      const teacher = await ctx.registerUser({ role: 'teacher' });
      const student = await ctx.registerUser({ role: 'student' });
      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: true }),
      );
      const shortQ = makeShortQuestion(doc);
      const { quizId, shareCode } = await createAndPublishQuiz(teacher.client, doc, {
        title: 'Đề tự luận ngắn AI chấm',
        questions: [shortQ],
      });

      const startRes = await student.client.post<{
        attemptId: string;
        questions: Array<{ id: string }>;
      }>('/api/attempts/start', { shareCode });
      const started = student.client.expectJson(startRes, 200);
      const sq = started.questions[0];

      // Submit non-exact answer -> 0 pts, pendingReview: true
      const submitRes = await student.client.post<{ score: number }>(`/api/attempts/${started.attemptId}/submit`, {
        answers: { [sq.id]: ['Nguyên tố Oxygen (O2)'] },
      });
      const submitted = student.client.expectJson(submitRes, 200);
      assert.equal(submitted.score, 0);

      const queueRes = await teacher.client.get<{
        items: Array<{ recordId: string; questionId: string }>;
      }>(`/api/quizzes/${quizId}/grading`);
      const queue = teacher.client.expectJson(queueRes, 200);
      assert.equal(queue.items.length, 1);
      const { recordId, questionId } = queue.items[0];

      // Teacher requests AI suggestion -> score MUST remain 0 in history & analytics
      const suggestRes = await teacher.client.post<{
        points: number;
        origin: string;
        status: string;
      }>(`/api/quizzes/${quizId}/grading`, {
        action: 'suggest',
        recordId,
        questionId,
      });
      const suggested = teacher.client.expectJson(suggestRes, 200);
      assert.equal(suggested.origin, 'ai_suggested');
      assert.equal(suggested.status, 'suggested');

      const histBefore = await student.client.get<{
        items: Array<{ attemptId: string; score: number }>;
      }>('/api/history');
      assert.equal(
        student.client.expectJson(histBefore, 200).items[0].score,
        0,
        'AI suggestion must NOT mutate student score before teacher confirmation',
      );

      // Teacher confirms partial credit
      const confirmRes = await teacher.client.post<{ points: number; score: number }>(
        `/api/quizzes/${quizId}/grading`,
        {
          action: 'confirm',
          recordId,
          questionId,
          points: 1.5,
          feedback: 'Đúng ý chính theo rubric.',
        },
      );
      const confirmed = teacher.client.expectJson(confirmRes, 200);
      assert.equal(confirmed.score, 1.5);

      const histAfter = await student.client.get<{
        items: Array<{ attemptId: string; score: number }>;
      }>('/api/history');
      assert.equal(student.client.expectJson(histAfter, 200).items[0].score, 1.5);

      const detailAfter = await student.client.get<{
        score: number;
        details: { questions: Array<{ feedback?: string }> };
      }>(`/api/history/${started.attemptId}`);
      const detail = student.client.expectJson(detailAfter, 200);
      assert.equal(detail.score, 1.5);
      assert.equal(detail.details.questions[0].feedback, 'Đúng ý chính theo rubric.');

      const analyticsAfter = await teacher.client.get<{
        summary: { mean: number; pendingReview: number };
      }>(`/api/quizzes/${quizId}/analytics`);
      const analytics = teacher.client.expectJson(analyticsAfter, 200);
      assert.equal(analytics.summary.pendingReview, 0);
      assert.equal(analytics.summary.mean, 75);
    },
  },

  {
    id: 'F9-T3-01',
    feature: 'F9',
    tier: 3,
    milestoneTag: 'M3',
    title: 'Assistant on /documents -> persists across /bank via sessionStorage -> blocked on /quizzes/take active exam',
    async run(ctx: E2EContext) {
      const teacher = await ctx.registerUser({ role: 'teacher' });
      const doc = await uploadAndFetchDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
      );
      const { shareCode } = await createAndPublishQuiz(teacher.client, doc, {
        title: 'Đề kiểm tra chặn trợ lý',
        questions: [makeSingleQuestion(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/documents', { waitUntil: 'domcontentloaded' });
          await page.locator('button.u215-ln').click();
          const promptInput = page.getByLabel('Tin nhắn cho trợ lý');
          await promptInput.waitFor({ state: 'visible', timeout: 10_000 });
          await promptInput.fill('Giải thích câu hỏi trong tài liệu');
          await page.locator('button.u086-ctl[type="submit"]').click();
          await page.getByText('đây là phần giải thích chi tiết').waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          // Navigate to /bank and verify history persisted in sessionStorage
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('button.u215-ln').click();
          await page.getByText('đây là phần giải thích chi tiết').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          // Enter /quizzes/take and start active exam -> assistant hidden & API returns 403
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });
          assert.equal(await page.locator('#studyforge-assistant').count(), 0);

          const activeRes = await teacher.client.post<{ error: { code: string } }>(
            '/api/assistant',
            { messages: [{ role: 'user', content: 'Hỏi lúc đang thi' }] },
          );
          assert.equal(teacher.client.expectJson(activeRes, 403).error.code, 'ACTIVE_EXAM');

          // Submit exam -> assistant allowed again
          await page.locator('.opt-btn').first().click();
          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          const afterSubmit = await teacher.client.streamNdjson<{ event: string }>(
            '/api/assistant',
            { messages: [{ role: 'user', content: 'Hỏi sau khi nộp bài' }] },
          );
          assert.equal(afterSubmit.status, 200);
          assert.ok(afterSubmit.events.some(e => e.event === 'done'));

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F10-T3-01',
    feature: 'F10',
    tier: 3,
    milestoneTag: 'M3',
    title: 'Mobile 390x844 nav audit: primary bottom bar & Thêm drawer secondary routes, active state, user badge, zero overflow',
    async run(ctx: E2EContext) {
      const teacher = await ctx.registerUser({ role: 'teacher', name: 'Cô Minh E2E' });

      await ctx.browser.withPage(
        { viewport: 'mobile', user: teacher.client },
        async ({ page, tracker }) => {
          const primaryRoutes = ['/dashboard', '/documents', '/quizzes/create', '/quizzes/take', '/study'];
          for (const route of primaryRoutes) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.locator('.u041-mobile-nav').waitFor({ state: 'visible', timeout: 15_000 });
            const activeHref = await page
              .locator('.u041-mobile-nav a[aria-current="page"]')
              .getAttribute('href');
            assert.equal(activeHref, route, `Expected active mobile tab for ${route}`);
            await ctx.browser.assertNoHorizontalOverflow(page);
          }

          // Open "Thêm" drawer and visit secondary routes
          const moreRoutes = ['/quizzes', '/bank', '/classes', '/history', '/settings'];
          for (const route of moreRoutes) {
            await page.locator('.u041-mobile-nav button[aria-haspopup="dialog"]').click();
            const sheet = page.locator('[role="dialog"].u041-more-sheet');
            await sheet.waitFor({ state: 'visible', timeout: 10_000 });
            await sheet.getByText('Cô Minh E2E').waitFor({ state: 'visible', timeout: 5_000 });
            await sheet.getByText('Giáo viên').waitFor({ state: 'visible', timeout: 5_000 });
            await sheet.locator(`a[href="${route}"]`).click();
            await page.waitForURL(url => url.pathname === route, { timeout: 15_000 });
            await ctx.browser.assertNoHorizontalOverflow(page);
          }

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
];

export const suite: E2ESuite = {
  tier: 3,
  name: 'Tier 3 — Cross-Feature Pairwise Combinatorial Suites (F1–F10)',
  cases,
};

export default suite;

function clientExpectOkOrVerify(
  client: HttpClient,
  res: Awaited<ReturnType<HttpClient['post']>>,
) {
  client.expectJson(res, 200);
}
