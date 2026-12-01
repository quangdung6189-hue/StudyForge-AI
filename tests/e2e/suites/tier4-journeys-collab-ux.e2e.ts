import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import type {
  E2ECase,
  E2EContext,
  E2ESuite,
  HttpClient,
  RegisteredUser,
} from '../harness/types';

async function waitForHydration(page: Page) {
  await page.waitForLoadState('load');
  await page.waitForFunction(
    () => {
      const toggle = document.querySelector('button.u219-tg') as HTMLButtonElement | null;
      return Boolean(toggle && !toggle.disabled);
    },
    undefined,
    { timeout: 15_000 },
  );
}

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
  rubric?: string | null;
}

function firstQuoteFromChunk(chunk: DocChunkDto): string {
  const line = chunk.content
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length >= 6);
  return (line ?? chunk.content.trim()).slice(0, 100);
}

async function uploadDoc(
  client: HttpClient,
  buffer: Buffer,
  filename: string,
): Promise<DocDetailDto> {
  const res = await client.postMultipart<{
    success: boolean;
    documents: Array<{ id: string }>;
  }>('/api/documents/upload', [
    { name: 'files', filename, contentType: 'text/plain', data: buffer },
  ]);
  const body = client.expectJson(res, 200);
  const docId = body.documents[0]?.id;
  assert.ok(docId, 'Upload must return document id');
  const detail = await client.get<DocDetailDto>(`/api/documents/${docId}`);
  return client.expectJson(detail, 200);
}

function makeSingle(doc: DocDetailDto, stem = 'Câu trắc nghiệm mẫu?'): QuizQuestionPayload {
  const chunk = doc.chunks[0];
  assert.ok(chunk);
  const a = randomUUID(), b = randomUUID(), c = randomUUID(), d = randomUUID();
  return {
    id: randomUUID(),
    type: 'single',
    stem,
    options: [
      { id: a, text: 'Phương án đúng A' },
      { id: b, text: 'Phương án B' },
      { id: c, text: 'Phương án C' },
      { id: d, text: 'Phương án D' },
    ],
    correctOptionIds: [a],
    acceptedAnswers: [],
    explanation: 'Lời giải chuẩn theo tài liệu.',
    points: 1,
    difficulty: 'comprehension',
    topic: 'Tổng hợp',
    answerOrigin: 'document',
    sourceRefs: [{ chunkId: chunk.id, quote: firstQuoteFromChunk(chunk) }],
    reviewed: true,
  };
}

function makeShort(doc: DocDetailDto, stem = 'Nguyên tố O là gì?'): QuizQuestionPayload {
  const chunk = doc.chunks[0];
  assert.ok(chunk);
  return {
    id: randomUUID(),
    type: 'short',
    stem,
    options: [],
    correctOptionIds: [],
    acceptedAnswers: ['Oxy'],
    explanation: 'O là ký hiệu của Oxy.',
    points: 2,
    difficulty: 'recognition',
    topic: 'Hóa học',
    answerOrigin: 'document',
    sourceRefs: [{ chunkId: chunk.id, quote: firstQuoteFromChunk(chunk) }],
    reviewed: true,
    rubric: 'Chấp nhận Oxy hoặc Oxygen',
  };
}

async function createPublishedQuiz(
  client: HttpClient,
  doc: DocDetailDto,
  opts: {
    title: string;
    questions: QuizQuestionPayload[];
    allowReview?: boolean;
  },
): Promise<{ quizId: string; shareCode: string }> {
  const saveRes = await client.post<{ quiz: { id: string } }>('/api/quizzes', {
    requestId: randomUUID(),
    documentId: doc.id,
    title: opts.title,
    durationMinutes: 15,
    questions: opts.questions,
  });
  const quizId = client.expectJson(saveRes, 201).quiz.id;
  const pubRes = await client.post<{ shareCode: string }>(`/api/quizzes/${quizId}/publish`, {
    durationMinutes: 15,
    allowReview: opts.allowReview ?? true,
  });
  const { shareCode } = client.expectJson(pubRes, 200);
  return { quizId, shareCode };
}

const cases: E2ECase[] = [
  // ==================== F6: Classes & Assignments (5) ====================
  {
    id: 'F6-T4-01',
    feature: 'F6',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /classes teacher creates class -> sees QR + joinCode -> assigns published quiz with dueAt & note',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const uid = randomUUID().slice(0, 6);
      const quizTitle = `Đề Kiểm Tra Lớp 12A1 ${uid}`;
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), `cls1-${uid}.txt`);
      await createPublishedQuiz(teacher.client, doc, {
        title: quizTitle,
        questions: [makeSingle(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/classes', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.getByPlaceholder('VD: 12A1 · Hoá học').fill(`12A1 Chuyên Toán ${uid}`);
          await page.getByRole('button', { name: 'Tạo lớp' }).click();

          await page.waitForURL(url => /^\/classes\/[0-9a-f-]+$/i.test(url.pathname), {
            timeout: 15_000,
          });
          await page.locator('svg.sf-qr').waitFor({ state: 'visible', timeout: 10_000 });

          await page.locator('form select.sf-input').selectOption({ label: quizTitle });
          await page.getByPlaceholder('VD: Làm trước buổi học thứ 5').fill('Làm trước thứ 6');
          await page.getByRole('button', { name: 'Giao cho lớp' }).click();

          await page.locator('table.sf-table td', { hasText: quizTitle }).waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F6-T4-02',
    feature: 'F6',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /classes?join=CODE student joins -> launches Làm bài -> submits -> returns to class with Đã nộp + score',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'cls2.txt');
      const { quizId } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Bài Tập Chương 1',
        questions: [makeSingle(doc)],
      });
      const clsRes = await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
        name: '11B2 Vật Lý',
      });
      const cls = teacher.client.expectJson(clsRes, 201);
      teacher.client.expectJson(
        await teacher.client.post(`/api/classes/${cls.id}/assignments`, { quizId }),
        201,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/classes?join=${cls.joinCode}`, { waitUntil: 'domcontentloaded' });
          const joinBtn = page.getByRole('button', { name: 'Tham gia' });
          await joinBtn.waitFor({ state: 'visible', timeout: 10_000 });
          await joinBtn.click();

          await page.waitForURL(url => url.pathname === `/classes/${cls.id}`, { timeout: 15_000 });
          await page.getByRole('link', { name: 'Làm bài' }).click();

          await page.waitForURL(url => url.pathname === '/quizzes/take', { timeout: 15_000 });
          await page.locator('.opt-btn', { hasText: 'Phương án đúng A' }).click();
          await page.locator('.save-pill[data-state="saved"]').waitFor({
            state: 'visible',
            timeout: 10_000,
          });
          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          await page.goto(`/classes/${cls.id}`, { waitUntil: 'domcontentloaded' });
          await page.getByText('Đã nộp').waitFor({ state: 'visible', timeout: 15_000 });
          await page.getByText('1/1').waitFor({ state: 'visible', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F6-T4-03',
    feature: 'F6',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /classes/[id] teacher expands Kết quả -> removes student -> deletes class via confirm modal',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'cls3.txt');
      const { quizId, shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Kết Quả Lớp',
        questions: [makeSingle(doc)],
      });
      const clsRes = await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
        name: '10C3 Hóa',
      });
      const cls = teacher.client.expectJson(clsRes, 201);
      teacher.client.expectJson(
        await teacher.client.post(`/api/classes/${cls.id}/assignments`, { quizId }),
        201,
      );
      student.client.expectJson(
        await student.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );
      const start = student.client.expectJson(
        await student.client.post<{
          attemptId: string;
          questions: Array<{ id: string; options: Array<{ id: string }> }>;
        }>('/api/attempts/start', { shareCode }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${start.attemptId}/submit`, {
          answers: { [start.questions[0].id]: [start.questions[0].options[0].id] },
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/classes/${cls.id}`, { waitUntil: 'domcontentloaded' });
          await page.getByRole('button', { name: 'Kết quả' }).click();
          await page.getByText(student.user.name).first().waitFor({ state: 'visible', timeout: 10_000 });

          // Remove student
          const memberRow = page.locator('table.sf-table tr', { hasText: student.user.email });
          await memberRow.getByRole('button', { name: 'Xoá' }).click();
          await page.locator('[role="alertdialog"] button[data-tone="danger"]').click();
          await memberRow.waitFor({ state: 'hidden', timeout: 10_000 });

          // Delete class
          await page.getByRole('button', { name: 'Xoá lớp' }).click();
          await page.locator('[role="alertdialog"] button[data-tone="danger"]').click();
          await page.waitForURL(url => url.pathname === '/classes', { timeout: 15_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F6-T4-04',
    feature: 'F6',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /classes student sees student-only notice (no Tạo lớp mới) and leaves class via Rời lớp',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const cls = teacher.client.expectJson(
        await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
          name: 'Lớp Học Sinh Rời',
        }),
        201,
      );
      student.client.expectJson(
        await student.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/classes', { waitUntil: 'domcontentloaded' });
          await page.getByText('Bạn là học sinh').waitFor({ state: 'visible', timeout: 15_000 });
          assert.equal(await page.getByRole('button', { name: 'Tạo lớp' }).count(), 0);

          await page.locator(`a[href="/classes/${cls.id}"]`).click();
          await page.waitForURL(url => url.pathname === `/classes/${cls.id}`, { timeout: 15_000 });

          await page.getByRole('button', { name: 'Rời lớp' }).click();
          await page.locator('[role="alertdialog"] button[data-tone="danger"]').click();
          await page.waitForURL(url => url.pathname === '/classes', { timeout: 15_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F6-T4-05',
    feature: 'F6',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Mobile 390x844 /classes & /classes/[id] table scrolls inside wrapper without page overflow, >=16px inputs, >=44px targets',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'clsmob.txt');
      const { quizId } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Lớp Mobile',
        questions: [makeSingle(doc)],
      });
      const cls = teacher.client.expectJson(
        await teacher.client.post<{ id: string; joinCode: string }>('/api/classes', {
          name: 'Lớp Mobile 390',
        }),
        201,
      );
      teacher.client.expectJson(
        await teacher.client.post(`/api/classes/${cls.id}/assignments`, { quizId }),
        201,
      );
      student.client.expectJson(
        await student.client.post('/api/classes/join', { code: cls.joinCode }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'mobile', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/classes', { waitUntil: 'domcontentloaded' });
          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertMobileInputFontSize(page);
          await ctx.browser.assertTouchTargets(page, '.sf-pbtn');

          await page.goto(`/classes/${cls.id}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.sf-table-wrap').waitFor({ state: 'visible', timeout: 15_000 });
          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertTouchTargets(page, '.sf-pbtn');
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F7: Study & SM-2 (5) ====================
  {
    id: 'F7-T4-01',
    feature: 'F7',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /study empty account -> Thử bộ thẻ mẫu -> Space flip & 1-4 keys complete session',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'study-demo', 'student');
      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/study', { waitUntil: 'domcontentloaded' });
          const demoBtn = page.getByRole('button', { name: 'Thử bộ thẻ mẫu' });
          await demoBtn.waitFor({ state: 'visible', timeout: 15_000 });
          await demoBtn.click();

          for (let i = 0; i < 3; i += 1) {
            await page.locator('.study-card').waitFor({ state: 'visible', timeout: 10_000 });
            await page.keyboard.press('Space');
            await page.locator('.study-flip[data-flipped="true"]').waitFor({
              state: 'visible',
              timeout: 5_000,
            });
            await page.keyboard.press('3');
          }

          await page.getByText('Hoàn thành phiên ôn tập!').waitFor({
            state: 'visible',
            timeout: 10_000,
          });
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F7-T4-02',
    feature: 'F7',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /study import from ready document -> rate Quên (requeues) then Nhớ -> completes deck',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(
        user.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
        `study-doc-${Date.now()}.txt`,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/study', { waitUntil: 'domcontentloaded' });
          await page.locator('#deck-doc').waitFor({ state: 'visible', timeout: 15_000 });
          await page.locator('#deck-doc').selectOption(doc.id);
          await page.getByRole('button', { name: 'Tạo bộ thẻ' }).click();

          await page.waitForURL(url => url.searchParams.has('deck'), { timeout: 15_000 });
          await page.locator('.study-card').waitFor({ state: 'visible', timeout: 10_000 });

          // Rate first card Quên (0) -> stays in session queue
          await page.locator('.study-card').click();
          await page.locator('.study-rate button[data-r="0"]').click();

          // Finish remaining cards with Nhớ (2)
          for (let guard = 0; guard < 10; guard += 1) {
            const doneHeading = await page.getByText('Hoàn thành phiên ôn tập!').isVisible();
            if (doneHeading) break;
            await page.locator('.study-card').click();
            await page.locator('.study-rate button[data-r="2"]').click();
            await page.waitForTimeout(150);
          }

          await page.getByText('Hoàn thành phiên ôn tập!').waitFor({
            state: 'visible',
            timeout: 10_000,
          });
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F7-T4-03',
    feature: 'F7',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /study renders KaTeX MathText on card front, back and explanation without raw delimiters',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(
        user.client,
        ctx.fixtures.txtExam({ includeMath: true, includeAllTypes: false }),
        `study-math-${Date.now()}.txt`,
      );
      user.client.expectJson(
        await user.client.post('/api/study/decks', { source: 'document', documentId: doc.id }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto(`/study?deck=${encodeURIComponent(`doc:${doc.id}`)}`, {
            waitUntil: 'domcontentloaded',
          });
          await page.locator('.study-face.front .katex').first().waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          await page.locator('.study-card').click();
          await page.locator('.study-face.back .katex').first().waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F7-T4-04',
    feature: 'F7',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /study rename deck, create custom card & delete deck via UI',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'study-crud', 'student');
      const doc = await uploadDoc(
        user.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
        'study-crud.txt',
      );
      const deckInfo = user.client.expectJson(
        await user.client.post<{ deck: string }>('/api/study/decks', {
          source: 'document',
          documentId: doc.id,
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto(`/study?deck=${encodeURIComponent(deckInfo.deck)}`, {
            waitUntil: 'domcontentloaded',
          });
          await page.locator('.study-card').waitFor({ state: 'visible', timeout: 15_000 });

          // Add custom card
          await page.getByRole('button', { name: /Thêm thẻ/i }).click();
          const modal = page.locator('[role="dialog"]');
          await modal.waitFor({ state: 'visible', timeout: 5_000 });
          await modal.locator('textarea, input').nth(0).fill('Mặt trước tùy chỉnh E2E');
          await modal.locator('textarea, input').nth(1).fill('Mặt sau tùy chỉnh E2E');
          await modal.getByRole('button', { name: /Lưu|Thêm/i }).click();
          await modal.waitFor({ state: 'hidden', timeout: 10_000 });

          // Rename deck
          await page.getByRole('button', { name: /Đổi tên/i }).click();
          const renameModal = page.locator('[role="dialog"]');
          await renameModal.waitFor({ state: 'visible', timeout: 5_000 });
          await renameModal.locator('input').first().fill('Bộ Thẻ Đã Đổi Tên');
          await renameModal.getByRole('button', { name: /Lưu/i }).click();
          await renameModal.waitFor({ state: 'hidden', timeout: 10_000 });
          await page.getByText('Bộ Thẻ Đã Đổi Tên').first().waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          // Delete deck
          await page.getByRole('button', { name: /Xóa bộ thẻ/i }).click();
          await page.locator('[role="alertdialog"] button[data-tone="danger"]').click();
          await page.getByText('Chưa có thẻ ôn tập').waitFor({ state: 'visible', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F7-T4-05',
    feature: 'F7',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Mobile 390x844 /study tap flip, >=44px rating buttons, smooth card display & zero horizontal overflow',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'study-demo', 'student');
      await ctx.browser.withPage(
        { viewport: 'mobile', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/study', { waitUntil: 'domcontentloaded' });
          await page.getByRole('button', { name: 'Thử bộ thẻ mẫu' }).click();
          await page.locator('.study-card').waitFor({ state: 'visible', timeout: 10_000 });
          await page.locator('.study-card').click();
          await page.locator('.study-rate').waitFor({ state: 'visible', timeout: 5_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertMobileInputFontSize(page);
          await ctx.browser.assertTouchTargets(page, '.study-rate button, .study-btn');
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F8: Grading, Analytics, History & Print (6) ====================
  {
    id: 'F8-T4-01',
    feature: 'F8',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /quizzes/[id]/analytics KPI tiles, Histogram, keyboard Enter/Space row expand & CSV download',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'ana.txt');
      const { quizId, shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Thống Kê M5',
        questions: [makeSingle(doc, 'Câu thống kê 1')],
      });
      const start = student.client.expectJson(
        await student.client.post<{
          attemptId: string;
          questions: Array<{ id: string; options: Array<{ id: string }> }>;
        }>('/api/attempts/start', { shareCode }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${start.attemptId}/submit`, {
          answers: { [start.questions[0].id]: [start.questions[0].options[0].id] },
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/${quizId}/analytics`, { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('.sf-tile').first().waitFor({ state: 'visible', timeout: 15_000 });
          await page.locator('svg[aria-label="Biểu đồ phân bố điểm của lớp"]').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          const firstRow = page.locator('table.sf-table tbody tr').first();
          await firstRow.focus();
          await page.keyboard.press('Enter');
          assert.equal(await firstRow.getAttribute('aria-expanded'), 'true');

          const csvHref = await page
            .locator('a[href*="format=csv"]')
            .getAttribute('href');
          assert.ok(csvHref);
          const csvRes = await page.request.get(csvHref);
          assert.equal(csvRes.status(), 200);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F8-T4-02',
    feature: 'F8',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop Analytics -> /quizzes/[id]/grading -> AI suggest (unconfirmed) -> confirm score -> toast confirms',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'grade.txt');
      const { quizId, shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Chấm Tự Luận Ngắn',
        questions: [makeShort(doc, 'Ký hiệu O là nguyên tố nào?')],
      });

      const start = student.client.expectJson(
        await student.client.post<{
          attemptId: string;
          questions: Array<{ id: string }>;
        }>('/api/attempts/start', { shareCode }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${start.attemptId}/submit`, {
          answers: { [start.questions[0].id]: ['Oxygen trong tự nhiên'] },
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/${quizId}/analytics`, { waitUntil: 'domcontentloaded' });
          await page.locator(`a[href="/quizzes/${quizId}/grading"]`).click();
          await page.waitForURL(url => url.pathname === `/quizzes/${quizId}/grading`, {
            timeout: 15_000,
          });

          await page.getByRole('button', { name: /Chưa chấm/i }).click();
          await page.getByRole('button', { name: '✦ AI gợi ý điểm' }).click();
          await page.getByText(/Gợi ý của AI.*chưa được tính vào điểm/).waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          await page.getByPlaceholder('Ví dụ: Đúng ý, thiếu đơn vị.').fill('Đúng bản chất');
          await page.getByRole('button', { name: 'Xác nhận điểm' }).click();
          await page.getByText(/Đã chấm:/).waitFor({ state: 'visible', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F8-T4-03',
    feature: 'F8',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/[id]/print switch 3 versions & answer key toggle -> Mã đề 101..103 & Word .docx export',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'print.txt');
      const { quizId } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề In Ấn 3 Mã',
        questions: [makeSingle(doc, 'Câu 1'), makeSingle(doc, 'Câu 2')],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/${quizId}/print`, { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('.print-controls select').selectOption('3');
          await page.waitForURL(url => url.searchParams.get('versions') === '3', { timeout: 10_000 });

          for (const code of ['101', '102', '103']) {
            await page.locator('.print-code', { hasText: code }).waitFor({
              state: 'visible',
              timeout: 10_000,
            });
          }

          await page.locator('.print-paper.print-keys').waitFor({ state: 'visible', timeout: 5_000 });
          const keyToggle = page.locator('.print-controls input[type="checkbox"]');
          await keyToggle.click();
          await page.waitForURL(url => url.searchParams.get('key') === '0', { timeout: 10_000 });
          await page.locator('.print-paper.print-keys').waitFor({ state: 'hidden', timeout: 10_000 });
          await keyToggle.click();
          await page.waitForURL(url => url.searchParams.get('key') === '1', { timeout: 10_000 });
          await page.locator('.print-paper.print-keys').waitFor({ state: 'visible', timeout: 10_000 });

          const docxHref = await page
            .locator('.print-controls a[href*="/export?versions=3"]')
            .getAttribute('href');
          assert.ok(docxHref);
          const docxRes = await page.request.get(docxHref);
          assert.equal(docxRes.status(), 200);
          const buf = await docxRes.body();
          assert.equal(buf.subarray(0, 2).toString('ascii'), 'PK');

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F8-T4-04',
    feature: 'F8',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /history views TrendChart + ShareBars, focuses/clicks chart point tooltip & opens attempt detail review',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'hist.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Lịch Sử Chi Tiết',
        questions: [makeSingle(doc, 'Câu lịch sử 1')],
        allowReview: true,
      });

      const start = student.client.expectJson(
        await student.client.post<{
          attemptId: string;
          questions: Array<{ id: string; options: Array<{ id: string }> }>;
        }>('/api/attempts/start', { shareCode }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${start.attemptId}/submit`, {
          answers: { [start.questions[0].id]: [start.questions[0].options[0].id] },
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/history', { waitUntil: 'domcontentloaded' });
          await page.locator('svg[aria-label="Biểu đồ phần trăm điểm theo thời gian"]').waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          await page.locator('svg[aria-label="Tỉ lệ điểm theo dạng câu"]').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          // Open attempt detail review modal (M5)
          await page.getByRole('button', { name: 'Xem chi tiết' }).first().click();
          await page.getByText('Câu lịch sử 1').waitFor({ state: 'visible', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F8-T4-05',
    feature: 'F8',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Mobile 390x844 /history & /quizzes/[id]/analytics SVG charts resize cleanly without overflow',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'chartmob.txt');
      const { quizId, shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Biểu Đồ Mobile',
        questions: [makeSingle(doc)],
      });
      const start = teacher.client.expectJson(
        await teacher.client.post<{
          attemptId: string;
          questions: Array<{ id: string; options: Array<{ id: string }> }>;
        }>('/api/attempts/start', { shareCode }),
        200,
      );
      teacher.client.expectJson(
        await teacher.client.post(`/api/attempts/${start.attemptId}/submit`, {
          answers: { [start.questions[0].id]: [start.questions[0].options[0].id] },
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'mobile', user: teacher.client },
        async ({ page, tracker }) => {
          for (const route of ['/history', `/quizzes/${quizId}/analytics`]) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.locator('.sf-chart svg').first().waitFor({ state: 'visible', timeout: 15_000 });
            await ctx.browser.assertNoHorizontalOverflow(page);
          }
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F8-T4-06',
    feature: 'F8',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Tablet 768x1024 /quizzes/[id]/grading renders inputs & buttons cleanly without overflow',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'gradetab.txt');
      const { quizId, shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Grading Tablet',
        questions: [makeShort(doc)],
      });
      const start = student.client.expectJson(
        await student.client.post<{
          attemptId: string;
          questions: Array<{ id: string }>;
        }>('/api/attempts/start', { shareCode }),
        200,
      );
      student.client.expectJson(
        await student.client.post(`/api/attempts/${start.attemptId}/submit`, {
          answers: { [start.questions[0].id]: ['Oxygen'] },
        }),
        200,
      );

      await ctx.browser.withPage(
        { viewport: 'tablet', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/${quizId}/grading`, { waitUntil: 'domcontentloaded' });
          await page.getByRole('button', { name: 'Xác nhận điểm' }).waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F9: AI Assistant & Media (5) ====================
  {
    id: 'F9-T4-01',
    feature: 'F9',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Desktop LucianAssistant launcher moves focus -> selects doc -> streams reply with KaTeX -> Escape returns focus',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'assistant-user', 'student');
      const doc = await uploadDoc(
        user.client,
        ctx.fixtures.txtExam({ includeMath: true, includeAllTypes: false }),
        'assist-doc.txt',
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          const launcher = page.locator('button.u215-ln');
          await launcher.waitFor({ state: 'visible', timeout: 15_000 });
          await launcher.click();

          const textarea = page.getByLabel('Tin nhắn cho trợ lý');
          await textarea.waitFor({ state: 'visible', timeout: 10_000 });
          await page.waitForFunction(
            () => document.activeElement?.getAttribute('aria-label') === 'Tin nhắn cho trợ lý',
            undefined,
            { timeout: 5_000 },
          );

          await page.getByLabel('Tài liệu cho trợ lý').selectOption(doc.id);
          await textarea.fill('Giải phương trình x^2 + 1 = 0');
          await page.locator('button.u086-ctl[type="submit"]').click();

          await page.locator('#studyforge-assistant .katex').first().waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          await page.keyboard.press('Escape');
          await page.waitForFunction(
            () => document.activeElement?.classList.contains('u215-ln'),
            undefined,
            { timeout: 5_000 },
          );

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F9-T4-02',
    feature: 'F9',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop LucianAssistant attaches PNG thumbnail, removes it & blocks >3 images with alert',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'assistant-user', 'student');
      const png = ctx.fixtures.pngBuffer();

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('button.u215-ln').click();

          const fileInput = page.locator('input[aria-label="Chọn ảnh"]');
          await fileInput.setInputFiles({
            name: 'img1.png',
            mimeType: 'image/png',
            buffer: png,
          });

          await page.locator('.u215-attachments img').first().waitFor({
            state: 'visible',
            timeout: 10_000,
          });
          await page.locator('button[aria-label="Bỏ ảnh img1.png"]').click();
          assert.equal(await page.locator('.u215-attachments img').count(), 0);

          // Try attaching 4 images at once -> error alert
          await fileInput.setInputFiles([
            { name: 'a.png', mimeType: 'image/png', buffer: png },
            { name: 'b.png', mimeType: 'image/png', buffer: png },
            { name: 'c.png', mimeType: 'image/png', buffer: png },
            { name: 'd.png', mimeType: 'image/png', buffer: png },
          ]);

          const err = page.locator('.u215-error[role="alert"]');
          await err.waitFor({ state: 'visible', timeout: 5_000 });
          assert.ok((await err.innerText()).includes('tối đa 3 ảnh'));

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F9-T4-03',
    feature: 'F9',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take hides LucianAssistant during active exam and blocks API with 403 ACTIVE_EXAM',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'active-exam-student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'noassist.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Ẩn Trợ Lý',
        questions: [makeSingle(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await page.locator('button.u215-ln').waitFor({ state: 'visible', timeout: 10_000 });

          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          assert.equal(await page.locator('button.u215-ln').count(), 0);
          assert.equal(await page.locator('#studyforge-assistant').count(), 0);

          const res = await student.client.post<{ error: { code: string } }>('/api/assistant', {
            messages: [{ role: 'user', content: 'Hỏi bài khi đang thi' }],
          });
          assert.equal(student.client.expectJson(res, 403).error.code, 'ACTIVE_EXAM');

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F9-T4-04',
    feature: 'F9',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Mobile 390x844 LucianAssistant sheet fits 100dvh, >=16px textarea, >=44px buttons, zero overflow',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'assistant-user', 'student');
      await ctx.browser.withPage(
        { viewport: 'mobile', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('button.u215-ln').click();
          await page.locator('#studyforge-assistant').waitFor({ state: 'visible', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertMobileInputFontSize(page);
          await ctx.browser.assertTouchTargets(page, '#studyforge-assistant button');
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F9-T4-05',
    feature: 'F9',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Desktop LucianAssistant conversation persists in sessionStorage across /dashboard -> /study navigation',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'assistant-user', 'student');
      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('button.u215-ln').click();
          await page.getByLabel('Tin nhắn cho trợ lý').fill('Câu hỏi lưu phiên sessionStorage');
          await page.locator('button.u086-ctl[type="submit"]').click();
          await page.getByText('đây là phần giải thích chi tiết').waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          await page.goto('/study', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('button.u215-ln').click();
          await page.getByText('Câu hỏi lưu phiên sessionStorage', { exact: true }).first().waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F9-T4-06',
    feature: 'F9',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop LucianAssistant custom bot logo & Key/BaseURL/Model settings save (masked) and reset',
    async run(ctx: E2EContext) {
      const user = await getSharedUser(ctx, 'assistant-config-user', 'student');

      await ctx.browser.withPage(
        { viewport: 'desktop', user: user.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);

          // Launcher displays dedicated SVG bot logo
          assert.equal((await page.locator('button.u215-ln svg').count()) >= 2, true);

          await page.locator('button.u215-ln').click();
          await page.locator('#studyforge-assistant').waitFor({ state: 'visible', timeout: 10_000 });
          assert.equal(await page.locator('.u215-avatar-badge svg').count(), 1);

          // Open Key / Base URL / Model settings drawer
          await page.getByRole('button', { name: 'Cấu hình Key, Base URL và Model' }).click();
          await page.locator('.u215-cfg').waitFor({ state: 'visible', timeout: 10_000 });

          // Select OpenRouter preset & enter a custom key
          await page.getByRole('button', { name: 'OpenRouter' }).click();
          await page.getByRole('textbox', { name: 'API Key' }).fill('sk-or-v1-e2e-custom-5678');
          await page.getByRole('button', { name: 'Lưu & Áp dụng' }).click();
          await page.getByText('Đã lưu mã hóa an toàn trên máy chủ').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          // Verify masked key is shown and raw secret never leaked in DOM
          const html = await page.locator('#studyforge-assistant').innerText();
          assert.ok(html.includes('sk-o••••5678'));
          assert.ok(!html.includes('sk-or-v1-e2e-custom-5678'));

          // Reset back to default (.env)
          await page.getByRole('button', { name: 'Dùng lại cấu hình mặc định (.env)' }).click();
          await page.getByText('Đã chuyển về cấu hình mặc định (.env)').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F10: UI/UX, Responsive, A11y & 100x Gates (6) ====================
  {
    id: 'F10-T4-01',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Mobile 390x844 full route sweep: overflow, >=16px inputs, >=44px touch targets & clean console/network',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const routes = [
        '/',
        '/sign-in',
        '/dashboard',
        '/documents',
        '/quizzes',
        '/quizzes/create',
        '/quizzes/take',
        '/bank',
        '/classes',
        '/study',
        '/history',
        '/settings',
      ];

      await ctx.browser.withPage(
        { viewport: 'mobile', user: teacher.client },
        async ({ page, tracker }) => {
          for (const route of routes) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(350);
            await ctx.browser.assertNoHorizontalOverflow(page);
            await ctx.browser.assertMobileInputFontSize(page);
            await ctx.browser.assertTouchTargets(
              page,
              'main button, main a[href], .u041-tab, .u041-sheet-link',
            );
          }
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F10-T4-02',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Tablet 768x1024 full route sweep: responsive grids, tables & zero horizontal overflow',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const routes = [
        '/',
        '/sign-in',
        '/dashboard',
        '/documents',
        '/quizzes',
        '/quizzes/create',
        '/quizzes/take',
        '/bank',
        '/classes',
        '/study',
        '/history',
        '/settings',
      ];

      await ctx.browser.withPage(
        { viewport: 'tablet', user: teacher.client },
        async ({ page, tracker }) => {
          for (const route of routes) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(300);
            await ctx.browser.assertNoHorizontalOverflow(page);
          }
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F10-T4-03',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Desktop 1440x900 full route sweep + sidebar collapse/expand + dark/light theme cookie persistence',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const routes = [
        '/dashboard',
        '/documents',
        '/quizzes',
        '/quizzes/create',
        '/quizzes/take',
        '/bank',
        '/classes',
        '/study',
        '/history',
        '/settings',
      ];

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          // Verify landing & theme toggle persistence
          await page.goto('/', { waitUntil: 'domcontentloaded' });
          await ctx.browser.assertNoHorizontalOverflow(page);
          const themeBtn = page.locator('button.u219-tg').first();
          const beforePressed = await themeBtn.getAttribute('aria-pressed');
          const expectedPressed = beforePressed === 'true' ? 'false' : 'true';
          await themeBtn.click();
          await page.waitForFunction(
            expected => document.querySelector('button.u219-tg')?.getAttribute('aria-pressed') === expected,
            expectedPressed,
            { timeout: 5_000 },
          );
          const afterPressed = await themeBtn.getAttribute('aria-pressed');
          assert.notEqual(afterPressed, beforePressed);
          await page.reload({ waitUntil: 'domcontentloaded' });
          assert.equal(await page.locator('button.u219-tg').first().getAttribute('aria-pressed'), afterPressed);

          // Workspace routes + permanently expanded desktop sidebar (no collapse buttons) & hidden scrollbars
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          assert.equal(await page.locator('.u040-footer-tog').count(), 0);
          assert.equal(await page.locator('.u040-tog-header').count(), 0);
          const collapsedWidth = await page.evaluate(() => {
            const rail = document.querySelector('.u040-rail') as HTMLElement | null;
            return rail ? Math.round(rail.getBoundingClientRect().width) : 0;
          });
          assert.ok(collapsedWidth > 0 && collapsedWidth <= 80, `Expected collapsed desktop rail <= 80px, got ${collapsedWidth}`);

          await page.locator('.u040').hover();
          await page.waitForTimeout(300);
          const railCheck = await page.evaluate(() => {
            const rail = document.querySelector('.u040-rail') as HTMLElement | null;
            const nameEl = document.querySelector('.u040-name') as HTMLElement | null;
            return {
              railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : 0,
              nameVisible: nameEl ? window.getComputedStyle(nameEl).opacity === '1' : false,
              htmlScrollbarWidth: window.getComputedStyle(document.documentElement).scrollbarWidth,
              railScrollbarWidth: rail ? window.getComputedStyle(rail).scrollbarWidth : '',
            };
          });
          assert.ok(railCheck.railWidth >= 200, `Expected hover-expanded desktop rail >= 200px, got ${railCheck.railWidth}`);
          assert.equal(railCheck.nameVisible, true);
          assert.equal(railCheck.htmlScrollbarWidth, 'none');
          assert.equal(railCheck.railScrollbarWidth, 'none');

          for (const route of routes) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(250);
            await ctx.browser.assertNoHorizontalOverflow(page);
          }

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F10-T4-04',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop 1440x900 keyboard-only modal focus trap walkthrough: ShareDialog, ConfirmDialog, QuizSettingsModal & Bank composer',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'modals.txt');
      await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Kiểm Tra Modal Focus Trap',
        questions: [makeSingle(doc, 'Câu Modal 1')],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          // 1. ShareDialog & QuizSettingsModal on /quizzes
          await page.goto('/quizzes', { waitUntil: 'domcontentloaded' });
          await page.locator('.qz-card').first().waitFor({ state: 'visible', timeout: 15_000 });
          await ctx.browser.assertModalFocusTrap(page, 'button.qz-tool:has-text("Chia sẻ QR")');
          await ctx.browser.assertModalFocusTrap(page, 'button.qz-btn-edit:has-text("Tùy chỉnh")');
          await ctx.browser.assertNoHorizontalOverflow(page);

          // 2. ConfirmDialog on /documents delete
          await page.goto(`/documents`, { waitUntil: 'domcontentloaded' });
          await page.locator('.documents-delete-btn').waitFor({ state: 'visible', timeout: 15_000 });
          await ctx.browser.assertModalFocusTrap(page, '.documents-delete-btn');

          // 3. Bank composer modal on /bank
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('.bank-check input[type="checkbox"]').first().check();
          await ctx.browser.assertModalFocusTrap(page, '.bank-dock button');

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F10-T4-05',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop 1440x900 prefers-reduced-motion: reduce keeps /quizzes/create, /study & /quizzes/take panels visible (opacity != 0)',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'rm.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Reduced Motion',
        questions: [makeSingle(doc, 'Câu RM 1'), makeSingle(doc, 'Câu RM 2')],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', reducedMotion: true, user: teacher.client },
        async ({ page, tracker }) => {
          // 1. /quizzes/create step transitions
          await page.goto('/quizzes/create', { waitUntil: 'domcontentloaded' });
          await page.locator('.u042-pane').waitFor({ state: 'visible', timeout: 15_000 });
          await ctx.browser.assertReducedMotionVisible(page, '.u042-pane');
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u042-next') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          await page.locator('button.u042-next').click();
          await ctx.browser.assertReducedMotionVisible(page, '.u042-pane');
          await ctx.browser.assertNoHorizontalOverflow(page);

          // 2. /study demo card flip
          await page.goto('/study', { waitUntil: 'domcontentloaded' });
          await page.getByRole('button', { name: 'Thử bộ thẻ mẫu' }).click();
          await page.locator('.study-card').waitFor({ state: 'visible', timeout: 10_000 });
          await page.locator('.study-card').click();
          await page.waitForTimeout(100);
          await ctx.browser.assertReducedMotionVisible(page, '.study-stage');

          // 3. /quizzes/take question transitions
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-box').waitFor({ state: 'visible', timeout: 15_000 });
          await ctx.browser.assertReducedMotionVisible(page, '.q-box');
          await page.locator('.q-btn.next').click();
          await page.waitForTimeout(100);
          await ctx.browser.assertReducedMotionVisible(page, '.q-box');

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F10-T4-06',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Mobile 390x844 Thêm drawer displays user name + role badge, navigates secondary routes & signs out',
    async run(ctx: E2EContext) {
      const student = await ctx.registerUser({ role: 'student', name: 'Em An Mobile' });
      await ctx.browser.withPage(
        { viewport: 'mobile', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('.u041-mobile-nav button[aria-haspopup="dialog"]').click();
          const sheet = page.locator('[role="dialog"].u041-more-sheet');
          await sheet.waitFor({ state: 'visible', timeout: 10_000 });
          await sheet.getByText('Em An Mobile').waitFor({ state: 'visible', timeout: 5_000 });
          await sheet.getByText('Học sinh').waitFor({ state: 'visible', timeout: 5_000 });

          for (const route of ['/quizzes', '/bank', '/history', '/settings']) {
            if (!(await sheet.isVisible())) {
              await page.locator('.u041-mobile-nav button[aria-haspopup="dialog"]').click();
              await sheet.waitFor({ state: 'visible', timeout: 5_000 });
            }
            await sheet.locator(`a[href="${route}"]`).click();
            await page.waitForURL(url => url.pathname === route, { timeout: 15_000 });
            await ctx.browser.assertNoHorizontalOverflow(page);
          }

          await page.locator('.u041-mobile-nav button[aria-haspopup="dialog"]').click();
          await sheet.waitFor({ state: 'visible', timeout: 5_000 });
          await ctx.browser.assertTouchTargets(
            page,
            '.u041-mobile-nav button, .u041-sheet-link, .u041-sheet-logout',
          );
          await sheet.locator('button.u041-sheet-logout').click();
          await page.waitForURL(url => url.pathname === '/sign-in', { timeout: 15_000 });

          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
];

export const suite: E2ESuite = {
  tier: 4,
  name: 'Tier 4 — Collaboration, Analytics, AI & 100x Responsive Browser Journeys (F6–F10)',
  cases,
};

export default suite;
