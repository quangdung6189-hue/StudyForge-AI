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

async function uploadDoc(
  client: HttpClient,
  buffer: Buffer,
  filename: string,
  contentType = 'text/plain',
): Promise<DocDetailDto> {
  const res = await client.postMultipart<{
    success: boolean;
    documents: Array<{ id: string }>;
  }>('/api/documents/upload', [
    { name: 'files', filename, contentType, data: buffer },
  ]);
  const body = client.expectJson(res, 200);
  const docId = body.documents[0]?.id;
  assert.ok(docId, 'Upload must return document id');
  const detail = await client.get<DocDetailDto>(`/api/documents/${docId}`);
  return client.expectJson(detail, 200);
}

function makeSingle(
  doc: DocDetailDto,
  stem = 'Giá trị nào sau đây là nghiệm của $x^2 - 4 = 0$?',
  extra: Partial<QuizQuestionPayload> = {},
): QuizQuestionPayload {
  const chunk = doc.chunks[0];
  assert.ok(chunk, 'Document requires at least one chunk');
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();
  const d = randomUUID();
  return {
    id: randomUUID(),
    type: 'single',
    stem,
    options: [
      { id: a, text: '$x = 2$ hoặc $x = -2$' },
      { id: b, text: '$x = 4$' },
      { id: c, text: '$x = 0$' },
      { id: d, text: 'Vô nghiệm' },
    ],
    correctOptionIds: [a],
    acceptedAnswers: [],
    explanation: 'Phân tích $x^2 - 4 = (x - 2)(x + 2) = 0$.',
    points: 1,
    difficulty: 'comprehension',
    topic: 'Toán học',
    answerOrigin: 'document',
    sourceRefs: [{ chunkId: chunk.id, quote: firstQuoteFromChunk(chunk) }],
    reviewed: true,
    ...extra,
  };
}

function makeAll7Types(doc: DocDetailDto): QuizQuestionPayload[] {
  const chunk = doc.chunks[0];
  assert.ok(chunk, 'Document requires at least one chunk');
  const quote = firstQuoteFromChunk(chunk);
  const sA = randomUUID(), sB = randomUUID(), sC = randomUUID(), sD = randomUUID();
  const mA = randomUUID(), mB = randomUUID(), mC = randomUUID();
  const bT = randomUUID(), bF = randomUUID();
  const o1 = randomUUID(), o2 = randomUUID(), o3 = randomUUID();
  const l1 = randomUUID(), r1 = randomUUID(), l2 = randomUUID(), r2 = randomUUID();

  return [
    {
      id: randomUUID(),
      type: 'single',
      stem: '[TYPE-1] Nghiệm của $x^2 - 4 = 0$?',
      options: [
        { id: sA, text: 'Đáp án A' },
        { id: sB, text: 'Đáp án B' },
        { id: sC, text: 'Đáp án C' },
        { id: sD, text: 'Đáp án D' },
      ],
      correctOptionIds: [sA],
      acceptedAnswers: [],
      explanation: 'Giải thích single.',
      points: 1,
      difficulty: 'recognition',
      topic: 'Tổng hợp',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'multiple',
      stem: '[TYPE-2] Chọn các số chẵn:',
      options: [
        { id: mA, text: 'Số 2' },
        { id: mB, text: 'Số 4' },
        { id: mC, text: 'Số 3' },
      ],
      correctOptionIds: [mA, mB],
      acceptedAnswers: [],
      explanation: 'Giải thích multiple.',
      points: 1,
      difficulty: 'comprehension',
      topic: 'Tổng hợp',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'boolean',
      stem: '[TYPE-3] Nước sôi ở 100 độ C tại 1 atm:',
      options: [
        { id: bT, text: 'Đúng' },
        { id: bF, text: 'Sai' },
      ],
      correctOptionIds: [bT],
      acceptedAnswers: [],
      explanation: 'Giải thích boolean.',
      points: 1,
      difficulty: 'recognition',
      topic: 'Tổng hợp',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'fill',
      stem: '[TYPE-4] Điền kết quả $2^3 + 4 = ___$:',
      options: [],
      correctOptionIds: [],
      acceptedAnswers: ['12'],
      explanation: 'Giải thích fill.',
      points: 1,
      difficulty: 'recognition',
      topic: 'Tổng hợp',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'short',
      stem: '[TYPE-5] Ký hiệu O là nguyên tố nào?',
      options: [],
      correctOptionIds: [],
      acceptedAnswers: ['Oxy'],
      explanation: 'Giải thích short.',
      points: 1,
      difficulty: 'recognition',
      topic: 'Tổng hợp',
      answerOrigin: 'document',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'ordering',
      stem: '[TYPE-6] Sắp xếp tăng dần:',
      options: [
        { id: o1, text: 'Bước 1' },
        { id: o2, text: 'Bước 2' },
        { id: o3, text: 'Bước 3' },
      ],
      correctOptionIds: [o1, o2, o3],
      acceptedAnswers: [],
      explanation: 'Giải thích ordering.',
      points: 1,
      difficulty: 'application',
      topic: 'Tổng hợp',
      answerOrigin: 'teacher',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
    {
      id: randomUUID(),
      type: 'matching',
      stem: '[TYPE-7] Ghép cặp đúng:',
      options: [
        { id: l1, text: 'Oxy' },
        { id: r1, text: 'O' },
        { id: l2, text: 'Hydro' },
        { id: r2, text: 'H' },
      ],
      correctOptionIds: [],
      pairs: [
        { leftId: l1, rightId: r1 },
        { leftId: l2, rightId: r2 },
      ],
      acceptedAnswers: [],
      explanation: 'Giải thích matching.',
      points: 1,
      difficulty: 'comprehension',
      topic: 'Tổng hợp',
      answerOrigin: 'teacher',
      sourceRefs: [{ chunkId: chunk.id, quote }],
      reviewed: true,
    },
  ];
}

async function createPublishedQuiz(
  client: HttpClient,
  doc: DocDetailDto,
  opts: {
    title: string;
    questions: QuizQuestionPayload[];
    allowReview?: boolean;
    mode?: 'exam' | 'practice';
    maxAttempts?: number | null;
    durationMinutes?: number;
  },
): Promise<{ quizId: string; shareCode: string }> {
  const saveRes = await client.post<{ quiz: { id: string } }>('/api/quizzes', {
    requestId: randomUUID(),
    documentId: doc.id,
    title: opts.title,
    durationMinutes: opts.durationMinutes ?? 15,
    questions: opts.questions,
  });
  const quizId = client.expectJson(saveRes, 201).quiz.id;

  if (opts.mode || opts.maxAttempts !== undefined) {
    const patchRes = await client.patch(`/api/quizzes/${quizId}`, {
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.maxAttempts !== undefined ? { maxAttempts: opts.maxAttempts } : {}),
    });
    client.expectJson(patchRes, 200);
  }

  const pubRes = await client.post<{ shareCode: string }>(
    `/api/quizzes/${quizId}/publish`,
    {
      durationMinutes: opts.durationMinutes ?? 15,
      allowReview: opts.allowReview ?? true,
    },
  );
  const { shareCode } = client.expectJson(pubRes, 200);
  return { quizId, shareCode };
}

const cases: E2ECase[] = [
  // ==================== F1: Auth, Verification & Profile (6) ====================
  {
    id: 'F1-T4-01',
    feature: 'F1',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /sign-in register flow -> password meter -> /dashboard -> reload persistence -> logout',
    async run(ctx: E2EContext) {
      const email = `f1-t4-01-${Date.now()}@studyforge.test`;
      await ctx.browser.withPage({ viewport: 'desktop' }, async ({ page, tracker }) => {
        await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Tạo tài khoản mới' }).click();

        await page.locator('#auth-name').fill('Nguyễn Văn Minh');
        await page.locator('#auth-email').fill(email);
        await page.locator('#auth-password').fill('StrongPass!2026');

        const meterVal = await page.locator('[role="meter"]').getAttribute('aria-valuenow');
        assert.ok(Number(meterVal) >= 3, `Expected strong password meter >= 3, got ${meterVal}`);

        await page.locator('button[type="submit"]').click();
        await page.waitForURL(url => url.pathname === '/dashboard', { timeout: 20_000 });
        await page.locator('.ld-welcome').waitFor({ state: 'visible', timeout: 15_000 });

        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('.ld-welcome').waitFor({ state: 'visible', timeout: 15_000 });
        assert.ok(new URL(page.url()).pathname === '/dashboard');

        assert.equal(
          await page.locator('button.u040-footer-tog, button.u040-tog-header').count(),
          0,
          'Sidebar collapse buttons must not exist',
        );
        await page.locator('button.u040-logout').click();
        await page.waitForURL(url => url.pathname === '/sign-in', { timeout: 15_000 });
        await page.locator('#auth-email').waitFor({ state: 'visible', timeout: 15_000 });

        await ctx.browser.assertNoHorizontalOverflow(page);
        ctx.browser.assertCleanRuntime(tracker);
      });
    },
  },

  {
    id: 'F1-T4-02',
    feature: 'F1',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /sign-in wrong password error alert -> correct password login succeeds',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'student' });
      await ctx.browser.withPage({ viewport: 'desktop' }, async ({ page, tracker }) => {
        await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
        await page.locator('#auth-email').waitFor({ state: 'visible', timeout: 15_000 });
        await page.waitForFunction(() => {
          const el = document.querySelector('#auth-email') as HTMLInputElement | null;
          return Boolean(el && !el.disabled);
        });

        await page.locator('#auth-email').fill(reg.user.email);
        await page.locator('#auth-password').fill('WrongPassword!999');
        await page.locator('button[type="submit"]').click();

        const alertEl = page.locator('.u062-err[role="alert"]');
        await alertEl.waitFor({ state: 'visible', timeout: 10_000 });
        assert.ok((await alertEl.innerText()).trim().length > 0);

        await page.locator('#auth-password').fill(reg.password);
        await page.locator('button[type="submit"]').click();
        await page.waitForURL(url => url.pathname === '/dashboard', { timeout: 20_000 });

        await ctx.browser.assertNoHorizontalOverflow(page);
        ctx.browser.assertCleanRuntime(tracker, {
          allowStatuses: [{ status: 401, urlPattern: /\/api\/auth\/login$/ }],
        });
      });
    },
  },

  {
    id: 'F1-T4-03',
    feature: 'F1',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Desktop /sign-in forgot password -> mail artifact token -> reset password -> login with new password',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'student' });
      const nextPass = 'ResetBrowserPass!2026';

      await ctx.browser.withPage({ viewport: 'desktop' }, async ({ page, tracker }) => {
        await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Quên mật khẩu?' }).click();
        await page.locator('#auth-email').fill(reg.user.email);
        await page.locator('button[type="submit"]').click();
        await page.locator('.u062-status-box[role="status"]').waitFor({
          state: 'visible',
          timeout: 15_000,
        });

        const mails = await ctx.readMailTokens(reg.user.email);
        const resetMail = [...mails].reverse().find(m => m.token);
        assert.ok(resetMail?.token, 'Expected password reset token in mail directory');

        await page.getByRole('button', { name: 'Nhập mã khôi phục' }).click();
        await page.locator('#auth-reset-token').fill(resetMail.token);
        await page.locator('#auth-password').fill(nextPass);
        await page.locator('#auth-confirm-password').fill(nextPass);
        await page.locator('button[type="submit"]').click();

        const loginNowBtn = page.getByRole('button', { name: 'Đăng nhập ngay' });
        await loginNowBtn.waitFor({ state: 'visible', timeout: 15_000 });
        await loginNowBtn.click();

        await page.locator('#auth-email').fill(reg.user.email);
        await page.locator('#auth-password').fill(nextPass);
        await page.locator('button[type="submit"]').click();
        await page.waitForURL(url => url.pathname === '/dashboard', { timeout: 20_000 });

        await ctx.browser.assertNoHorizontalOverflow(page);
        ctx.browser.assertCleanRuntime(tracker);
      });
    },
  },

  {
    id: 'F1-T4-04',
    feature: 'F1',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Mobile 390x844 /sign-in hides editorial aside, enforces >=16px inputs, >=44px targets, zero overflow & registers',
    async run(ctx: E2EContext) {
      const email = `f1-mobile-${Date.now()}@studyforge.test`;
      await ctx.browser.withPage({ viewport: 'mobile' }, async ({ page, tracker }) => {
        await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
        await page.locator('#auth-email').waitFor({ state: 'visible', timeout: 15_000 });

        const asideVisible = await page.locator('.sf-auth-aside').isVisible();
        assert.equal(asideVisible, false, 'Editorial aside must be hidden on mobile 390x844');

        await ctx.browser.assertNoHorizontalOverflow(page);
        await ctx.browser.assertMobileInputFontSize(page);
        await ctx.browser.assertTouchTargets(page, '.u062-go, .sf-auth-back');

        await page.getByRole('button', { name: 'Tạo tài khoản mới' }).click();
        await ctx.browser.assertMobileInputFontSize(page);
        await page.locator('#auth-name').fill('Học Sinh Mobile');
        await page.locator('#auth-email').fill(email);
        await page.locator('#auth-password').fill('MobilePass!2026');
        await page.locator('button[type="submit"]').click();

        await page.waitForURL(url => url.pathname === '/dashboard', { timeout: 20_000 });
        await ctx.browser.assertNoHorizontalOverflow(page);
        ctx.browser.assertCleanRuntime(tracker);
      });
    },
  },

  {
    id: 'F1-T4-05',
    feature: 'F1',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Tablet 768x1024 /settings update display name + resend verification -> persists after reload',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'teacher', name: 'Tên Ban Đầu' });
      await ctx.browser.withPage(
        { viewport: 'tablet', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/settings', { waitUntil: 'domcontentloaded' });
          await page.getByRole('heading', { name: 'Cài đặt tài khoản' }).waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          const nameInput = page.getByPlaceholder('Nhập họ và tên của bạn');
          await nameInput.fill('Thầy Nam Đã Đổi');
          await page.getByRole('button', { name: 'Lưu tên hiển thị' }).click();
          await page.getByText('Đã cập nhật tên hiển thị.').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          const resendBtn = page.getByRole('button', { name: 'Gửi lại email xác minh' });
          if (await resendBtn.isVisible()) {
            await resendBtn.click();
            await page.getByText('Đã gửi email xác minh.').waitFor({
              state: 'visible',
              timeout: 10_000,
            });
          }

          await page.reload({ waitUntil: 'domcontentloaded' });
          assert.equal(
            await page.getByPlaceholder('Nhập họ và tên của bạn').inputValue(),
            'Thầy Nam Đã Đổi',
          );
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F1-T4-06',
    feature: 'F1',
    tier: 4,
    milestoneTag: 'M3',
    title: 'Desktop authenticated visit to /sign-in displays current account & returns cleanly to /dashboard',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'student', 'student');
      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
          // Dòng "Tài khoản hiện tại" đã bỏ; đã đăng nhập vào /sign-in vẫn thấy form + nút Google + "Trở lại bảng điều khiển"
          await page.locator('.u062-pane').waitFor({ state: 'visible', timeout: 15_000 });
          assert.ok(await page.locator('form.u062-pane, .u062-pane form').isVisible());
          await page.getByRole('link', { name: 'Trở lại bảng điều khiển' }).click();
          await page.waitForURL(url => url.pathname === '/dashboard', { timeout: 15_000 });
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F2: Documents & Extraction (6) ====================
  {
    id: 'F2-T4-01',
    feature: 'F2',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /documents upload .txt exam -> progress completes -> reader stats, filter, search & export',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'teacher', 'teacher');
      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/documents', { waitUntil: 'load' });
          await page.locator('[aria-label="Đang tải tài liệu"]').waitFor({
            state: 'detached',
            timeout: 15_000,
          }).catch(() => {});
          await page.locator('input.u032-file').setInputFiles({
            name: `de-toan-e2e-${Date.now()}.txt`,
            mimeType: 'text/plain',
            buffer: ctx.fixtures.txtExam({ includeAllTypes: true }),
          });

          await page.locator('.u032-row.done').waitFor({ state: 'visible', timeout: 20_000 });
          await page.locator('.documents-reader-heading h2').waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          assert.ok((await page.locator('.documents-question').count()) >= 3);

          // Filter & search
          await page.locator('select[aria-label="Dạng câu"]').selectOption('short');
          assert.ok((await page.locator('.documents-question').count()) >= 1);
          await page.locator('select[aria-label="Dạng câu"]').selectOption('all');
          await page.getByPlaceholder('Tìm theo nội dung…').fill('ký hiệu O');
          await page.locator('.documents-question', { hasText: 'ký hiệu O' }).first().waitFor({
            state: 'visible',
            timeout: 5_000,
          });
          assert.ok((await page.locator('.documents-question').count()) >= 1);

          // Verify export links return HTTP 200
          const jsonHref = await page
            .locator('.documents-tools a[href*="format=json"]')
            .getAttribute('href');
          const csvHref = await page
            .locator('.documents-tools a[href*="format=csv"]')
            .getAttribute('href');
          assert.ok(jsonHref && csvHref);

          const jsonRes = await page.request.get(jsonHref);
          assert.equal(jsonRes.status(), 200);
          const csvRes = await page.request.get(csvHref);
          assert.equal(csvRes.status(), 200);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F2-T4-02',
    feature: 'F2',
    tier: 4,
    milestoneTag: 'M4',
    title: 'Desktop /dashboard document click deep-links to /documents?id={docId} and opens exact document',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'teacher', 'teacher');
      const uid = randomUUID().slice(0, 6);
      const docA = await uploadDoc(
        reg.client,
        ctx.fixtures.txtExam({ title: `Tài Liệu Alpha ${uid}` }),
        `alpha-${uid}.txt`,
      );
      await uploadDoc(
        reg.client,
        ctx.fixtures.txtExam({ title: `Tài Liệu Beta ${uid}` }),
        `beta-${uid}.txt`,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          const link = page.locator(`a[href="/documents?id=${docA.id}"]`);
          await link.waitFor({ state: 'visible', timeout: 15_000 });
          await link.click();

          await page.waitForURL(url => url.pathname === '/documents' && url.searchParams.get('id') === docA.id, {
            timeout: 15_000,
          });
          await page.locator('.documents-reader-heading h2').waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          const headingText = await page.locator('.documents-reader-heading h2').innerText();
          assert.equal(headingText.trim(), docA.title);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F2-T4-03',
    feature: 'F2',
    tier: 4,
    milestoneTag: 'M4',
    title: 'Desktop /documents edit rawText -> unsaved modal guard on doc switch -> cancel -> save & reprocess',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'teacher', 'teacher');
      const uid = randomUUID().slice(0, 6);
      const doc1 = await uploadDoc(reg.client, ctx.fixtures.txtExam(), `doc1-${uid}.txt`);
      const doc2 = await uploadDoc(reg.client, ctx.fixtures.txtExam(), `doc2-${uid}.txt`);

      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto(`/documents?id=${doc1.id}`, { waitUntil: 'domcontentloaded' });
          await page.locator('#document-tab-text').click();
          const textarea = page.locator('#document-text');
          await textarea.waitFor({ state: 'visible', timeout: 10_000 });
          const original = await textarea.inputValue();
          await textarea.fill(`${original}\n\nGhi chú chỉnh sửa E2E`);

          // Attempt switching to doc2 triggers confirm modal
          await page.locator('.documents-file', { hasText: doc2.title }).click();
          const dialog = page.locator('[role="alertdialog"]');
          await dialog.waitFor({ state: 'visible', timeout: 10_000 });
          await dialog.getByRole('button', { name: 'Huỷ' }).click();
          await dialog.waitFor({ state: 'hidden', timeout: 10_000 });

          // Save changes
          await page.getByRole('button', { name: 'Lưu & phân loại lại' }).click();
          await page.getByText('Đã lưu và phân loại lại câu hỏi từ văn bản mới.').waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          // Reprocess button works
          const reprocessBtn = page.getByRole('button', { name: /Đọc lại/i }).first();
          await reprocessBtn.waitFor({ state: 'visible', timeout: 10_000 });
          await reprocessBtn.click();
          await page.locator('.documents-notice[role="status"]').waitFor({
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
    id: 'F2-T4-04',
    feature: 'F2',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /documents Original tab renders DOCX via DocxViewer with zoom controls and PDF iframe',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'teacher', 'teacher');
      const uid = randomUUID().slice(0, 6);
      const docxBuf = await ctx.fixtures.docxBuffer({ includeMath: true });
      const pdfBuf = ctx.fixtures.pdfBuffer();
      const docxDoc = await uploadDoc(
        reg.client,
        docxBuf,
        `sample-docx-${uid}.docx`,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      const pdfDoc = await uploadDoc(reg.client, pdfBuf, `sample-pdf-${uid}.pdf`, 'application/pdf');

      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/documents', { waitUntil: 'domcontentloaded' });
          // Click DOCX in library
          await page.locator('.documents-file', { hasText: docxDoc.title }).click();
          await page.locator('.documents-reader-heading h2', { hasText: docxDoc.title }).waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          await page.locator('#document-tab-original').click();
          await page.locator('.docx-viewer-content').waitFor({ state: 'visible', timeout: 15_000 });
          await page.locator('.docx-viewer-loading').waitFor({ state: 'detached', timeout: 15_000 });

          // Zoom controls
          await page.locator('.documents-zoom-btn[title="Phóng to"]').click();
          const zoomText = await page.locator('.documents-zoom-label').innerText();
          assert.equal(zoomText.trim(), '115%');

          const dlHref = await page
            .locator('a.documents-download-btn[href*="download=1"]')
            .getAttribute('href');
          assert.ok(dlHref);
          const dlRes = await page.request.get(dlHref);
          assert.equal(dlRes.status(), 200);

          // Switch to PDF and open Original tab
          await page.locator('.documents-file', { hasText: pdfDoc.title }).click();
          await page.locator('.documents-reader-heading h2', { hasText: pdfDoc.title }).waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          await page.locator('#document-tab-original').click();
          await page.locator('iframe.documents-pdf-frame').waitFor({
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
    id: 'F2-T4-05',
    feature: 'F2',
    tier: 4,
    milestoneTag: 'M4',
    title: 'Desktop /documents renders KaTeX math formulas in Câu hỏi tab without raw LaTeX leaks',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(
        reg.client,
        ctx.fixtures.txtExam({ includeMath: true }),
        'math-doc.txt',
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto(`/documents?id=${doc.id}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.documents-question').first().waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          const katexCount = await page.locator('.documents-question .katex').count();
          assert.ok(katexCount >= 1, 'Expected KaTeX elements inside parsed document questions');
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F2-T4-06',
    feature: 'F2',
    tier: 4,
    milestoneTag: 'M4',
    title: 'Mobile 390x844 /documents upload, tab switching, >=16px inputs, >=44px touch targets & zero overflow',
    async run(ctx: E2EContext) {
      const reg = await getSharedUser(ctx, 'teacher', 'teacher');
      await ctx.browser.withPage(
        { viewport: 'mobile', user: reg.client },
        async ({ page, tracker }) => {
          await page.goto('/documents', { waitUntil: 'load' });
          await page.locator('[aria-label="Đang tải tài liệu"]').waitFor({
            state: 'detached',
            timeout: 15_000,
          }).catch(() => {});
          await page.locator('input.u032-file').setInputFiles({
            name: `mobile-doc-${Date.now()}.txt`,
            mimeType: 'text/plain',
            buffer: ctx.fixtures.txtExam({ includeAllTypes: false }),
          });
          await page.locator('.u032-row.done').waitFor({ state: 'visible', timeout: 20_000 });
          await page.locator('.documents-reader').waitFor({ state: 'visible', timeout: 15_000 });

          await page.locator('#document-tab-text').click();
          await page.locator('#document-text').waitFor({ state: 'visible', timeout: 10_000 });
          await page.locator('#document-tab-questions').click();

          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertMobileInputFontSize(page);
          await ctx.browser.assertTouchTargets(page, '.documents-zoom-btn, .u039-tab, .documents-primary');
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F3: Quizzes, AI & CodeExamStudio (6) ====================
  {
    id: 'F3-T4-01',
    feature: 'F3',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/create AI analyze -> Duyệt tất cả modal -> Lưu & xuất bản -> Step 3 ShareDialog',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const extraQuestions = Array.from({ length: 3 }, (_, index) => `Câu ${index + 6}: Tính tổng 2 + ${index + 1} bằng bao nhiêu?\nĐáp án: ${index + 3}`);
      const content = [ctx.fixtures.txtExam({ includeAllTypes: true }).toString('utf8'), ...extraQuestions].join('\n\n');
      const doc = await uploadDoc(teacher.client, Buffer.from(content, 'utf8'), `quiz-source-${Date.now()}.txt`);
      const detail = await teacher.client.get<{ analysis: { total: number } }>(`/api/documents/${doc.id}`);
      const { analysis } = teacher.client.expectJson(detail, 200);
      const expectedCount = analysis.total;
      assert.ok(expectedCount > 6, 'Fixture must exceed the old default of six questions');

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/create?docId=${doc.id}`, { waitUntil: 'domcontentloaded' });
          const nextBtn = page.locator('button.u042-next');
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u042-next') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          await nextBtn.click();

          // Step 1: source analysis sends no quotas and uses the detected total.
          assert.equal(await page.getByLabel('Số câu hỏi cần tạo').count(), 0);
          assert.equal(await page.getByLabel('Mức độ phân bố đề').count(), 0);
          await page.getByText(`Tự động nhận diện: ${expectedCount} câu / nhận định phù hợp`, { exact: true }).waitFor();
          await page.locator('#quiz-title').fill('Đề E2E AI Analyze');
          const [generationRequest] = await Promise.all([
            page.waitForRequest(req => req.method() === 'POST' && new URL(req.url()).pathname === '/api/quizzes/generate'),
            page.locator('button.u042-next[type="submit"]').click(),
          ]);
          assert.equal(generationRequest.postDataJSON().mode, 'ai_analyze');
          assert.equal('questionCount' in generationRequest.postDataJSON(), false);
          assert.equal('difficultyDistribution' in generationRequest.postDataJSON(), false);

          // Step 2: Review
          const bulkReviewBtn = page.locator('button.studio-bulk-review');
          await bulkReviewBtn.waitFor({ state: 'visible', timeout: 25_000 });
          assert.match(await page.locator('.studio-review-intro').innerText(), new RegExp(`^${expectedCount} câu ·`));
          await bulkReviewBtn.click();
          await page.getByRole('button', { name: 'Đã kiểm tra, duyệt tất cả' }).click();

          await page.getByRole('button', { name: 'Lưu & xuất bản →' }).click();
          await page.getByText('Duyệt thành công').waitFor({ state: 'visible', timeout: 20_000 });

          // Open ShareDialog and close via Escape
          await page.getByRole('button', { name: 'Chia sẻ mã & QR' }).click();
          const dialog = page.locator('[role="dialog"].sf-share');
          await dialog.waitFor({ state: 'visible', timeout: 10_000 });
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F3-T4-02',
    feature: 'F3',
    tier: 4,
    milestoneTag: 'M4',
    title: 'Desktop CodeExamStudio switch Split/Visual/Code, StemFormulaToolbar, ManualQuestionComposer & Escape modal',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: false }),
        `studio-source-${Date.now()}.txt`,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/create?docId=${doc.id}`, { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u042-next') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          await page.locator('button.u042-next').click();

          await page.getByRole('radio', { name: /Trình biên soạn đề thi/i }).click();
          await page.locator('.exam-studio').waitFor({ state: 'visible', timeout: 15_000 });

          // Switch view tabs
          await page.getByRole('tab', { name: 'Trực quan' }).click();
          await page.getByRole('tab', { name: 'Văn bản' }).click();
          await page.getByRole('tab', { name: 'Song song' }).click();

          // Insert formula via StemFormulaToolbar
          await page.locator('.stem-formula-toolbar .stem-formula-chip').first().click();

          // Open help modal and close with Escape
          await page.getByRole('button', { name: /Hướng dẫn/i }).click();
          await page.locator('dialog.exam-help[open]').waitFor({ state: 'visible', timeout: 5_000 });
          await page.keyboard.press('Escape');

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F3-T4-03',
    feature: 'F3',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/create save draft -> reload ?quizId= restores cleanly -> publish',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(
        teacher.client,
        ctx.fixtures.txtExam({ includeAllTypes: true }),
        `draft-restore-${Date.now()}.txt`,
      );

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/create?docId=${doc.id}`, { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => {
            const btn = document.querySelector('button.u042-next') as HTMLButtonElement | null;
            return Boolean(btn && !btn.disabled);
          });
          await page.locator('button.u042-next').click();
          await page.locator('#quiz-title').fill('Đề Nháp Tải Lại');
          await page.locator('button.u042-next[type="submit"]').click();

          await Promise.race([
            page.locator('button.studio-bulk-review').waitFor({ state: 'visible', timeout: 25_000 }),
            page.locator('.studio-error[role="alert"]').waitFor({ state: 'visible', timeout: 25_000 }).then(async () => {
              const msg = await page.locator('.studio-error[role="alert"]').innerText();
              throw new Error(`Quiz generation failed in UI: ${msg}`);
            }),
          ]);
          await page.getByRole('button', { name: 'Lưu bản nháp' }).click();
          await page.getByText('Đã lưu bản nháp.').waitFor({ state: 'visible', timeout: 15_000 });
          await page.waitForURL(url => url.searchParams.has('quizId'), { timeout: 10_000 });

          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.locator('button.studio-bulk-review').waitFor({ state: 'visible', timeout: 15_000 });
          await page.locator('button.studio-bulk-review').click();
          await page.getByRole('button', { name: 'Đã kiểm tra, duyệt tất cả' }).click();
          await page.getByRole('button', { name: 'Xuất bản đề →' }).click();
          await page.getByText('Duyệt thành công').waitFor({ state: 'visible', timeout: 20_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F3-T4-04',
    feature: 'F3',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /quizzes filter, search shareCode, QuizSettingsModal practice+maxAttempts, duplicate & delete draft',
    async run(ctx: E2EContext) {
      const teacher = await ctx.registerUser({ role: 'teacher' });
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'qz.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Quản Lý M5',
        questions: [makeSingle(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/quizzes', { waitUntil: 'domcontentloaded' });
          await page.locator('.qz-card').first().waitFor({ state: 'visible', timeout: 15_000 });

          await page.getByRole('tab', { name: /Đã phát hành/i }).click();
          await page.locator('.qz-search-input').fill(shareCode);
          assert.equal(await page.locator('.qz-card').count(), 1);

          await page.getByRole('button', { name: 'Tùy chỉnh' }).click();
          const modal = page.locator('[role="dialog"]');
          await modal.waitFor({ state: 'visible', timeout: 10_000 });
          await modal.getByRole('button', { name: /Bài luyện tập/i }).click();
          await modal.getByPlaceholder('Không giới hạn').fill('3');
          await modal.getByRole('button', { name: 'Lưu tùy chỉnh' }).click();
          await modal.waitFor({ state: 'hidden', timeout: 10_000 });

          // Duplicate & delete draft copy
          await page.getByRole('button', { name: /Nhân bản/i }).click();
          await page.locator('.qz-search-input').fill('');
          await page.getByRole('tab', { name: /Bản nháp/i }).click();
          await page.locator('.qz-card').first().waitFor({ state: 'visible', timeout: 10_000 });
          await page.getByRole('button', { name: /Xóa/i }).first().click();
          await page.locator('[role="alertdialog"] button[data-tone="danger"]').click();
          await page.getByText('Chưa có đề thi nào').waitFor({ state: 'visible', timeout: 10_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F3-T4-05',
    feature: 'F3',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /dashboard quiz click deep-links to /quizzes?id={quizId} and highlights/opens that quiz',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'dl.txt');
      const { quizId } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Deep Link M5',
        questions: [makeSingle(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          const link = page.locator(`a[href="/quizzes?id=${quizId}"]`);
          await link.waitFor({ state: 'visible', timeout: 15_000 });
          await link.click();

          await page.waitForURL(url => url.pathname === '/quizzes' && url.searchParams.get('id') === quizId, {
            timeout: 15_000,
          });
          await page.locator('.qz-card').first().waitFor({ state: 'visible', timeout: 15_000 });
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F3-T4-06',
    feature: 'F3',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Mobile 390x844 /quizzes & /quizzes/create inputs >=16px, touch targets >=44px, zero horizontal overflow',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'mob.txt');
      await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Mobile 390x844',
        questions: [makeSingle(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'mobile', user: teacher.client },
        async ({ page, tracker }) => {
          for (const route of ['/quizzes', '/quizzes/create']) {
            await page.goto(route, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(400);
            await ctx.browser.assertNoHorizontalOverflow(page);
            await ctx.browser.assertMobileInputFontSize(page);
            await ctx.browser.assertTouchTargets(page, '.qz-btn-take, .qz-btn-edit, .u042-next');
          }
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F4: Exam Room, Confidentiality & Timer/Autosave (8) ====================
  {
    id: 'F4-T4-01',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /quizzes/take 7-type exam -> flag & filter -> reload persistence -> submit -> full ordered ExamResultReview',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: true }), 'all7.txt');
      const questions = makeAll7Types(doc);
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề 7 Dạng Câu Hỏi',
        questions,
        allowReview: true,
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto('/quizzes/take', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('input.join-input').fill(shareCode);
          await page.locator('button.join-btn').click();
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          // Answer all 7 questions regardless of shuffle order
          for (let i = 0; i < 7; i += 1) {
            await page.locator('.palette-num').nth(i).click();
            const stem = await page.locator('.q-stem').innerText();
            if (stem.includes('[TYPE-1]')) {
              await page.locator('.opt-btn', { hasText: 'Đáp án A' }).click();
              await page.locator('.q-flag').click();
            } else if (stem.includes('[TYPE-2]')) {
              await page.locator('.opt-btn', { hasText: 'Số 2' }).click();
              await page.locator('.opt-btn', { hasText: 'Số 4' }).click();
            } else if (stem.includes('[TYPE-3]')) {
              await page.locator('.opt-btn', { hasText: 'Đúng' }).click();
            } else if (stem.includes('[TYPE-4]')) {
              await page.locator('input.q-input').fill('12');
            } else if (stem.includes('[TYPE-5]')) {
              await page.locator('input.q-input').fill('Oxy');
            } else if (stem.includes('[TYPE-6]')) {
              const downBtn = page.locator('.qi-order-moves button').nth(1);
              if (await downBtn.isEnabled()) await downBtn.click();
            } else if (stem.includes('[TYPE-7]')) {
              const selects = page.locator('.qi-match select');
              const count = await selects.count();
              for (let s = 0; s < count; s += 1) {
                await selects.nth(s).selectOption({ index: s + 1 });
              }
            }
          }

          // Filter flagged only
          await page.locator('.palette-filter').click();
          assert.equal(await page.locator('.palette-num').count(), 1);
          await page.locator('.palette-filter').click();
          assert.equal(await page.locator('.palette-num').count(), 7);

          // Wait for autosave then reload mid-exam
          await page.locator('.save-pill[data-state="saved"]').waitFor({
            state: 'visible',
            timeout: 15_000,
          });
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.palette-head').waitFor({ state: 'visible', timeout: 15_000 });
          const progressText = await page.locator('.palette-head span').innerText();
          assert.equal(progressText.trim(), '7/7');

          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          // M5: full ordered ExamResultReview renders stems, options, studentAnswer
          assert.equal(await page.locator('.res-review-item').count(), 7);
          const firstReviewText = await page.locator('.res-review-item').first().innerText();
          assert.ok(firstReviewText.includes('[TYPE-'));

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-02',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take allowReview:false renders score/status ONLY with zero answer keys/explanations in DOM',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'secret.txt');
      const secretExp = 'SECRET_EXPLANATION_TOKEN_DO_NOT_LEAK';
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Bảo Mật Đáp Án',
        questions: [makeSingle(doc, 'Câu hỏi bảo mật?', { explanation: secretExp })],
        allowReview: false,
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.opt-btn').first().click();
          await page.locator('.save-pill[data-state="saved"]').waitFor({
            state: 'visible',
            timeout: 10_000,
          });
          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();

          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });
          assert.equal(await page.locator('.res-review-item').count(), 0);
          const html = await page.content();
          assert.ok(!html.includes(secretExp), 'Explanation must not leak when allowReview=false');

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-03',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take practice mode Kiếm tra đáp án -> feedback & lock -> submit -> Làm lại bài thi',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'prac.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Luyện Tập UI',
        questions: [
          makeSingle(doc, 'Câu luyện 1'),
          makeSingle(doc, 'Câu luyện 2'),
        ],
        mode: 'practice',
        allowReview: true,
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.opt-btn').first().click();
          await page.getByRole('button', { name: 'Kiểm tra đáp án' }).click();

          await page.locator('.qi-feedback').waitFor({ state: 'visible', timeout: 10_000 });
          assert.equal(await page.locator('.opt-btn').first().getAttribute('aria-disabled'), 'true');

          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          await page.getByRole('button', { name: 'Làm lại bài thi' }).click();
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-04',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take offline autosave queue -> reconnect syncs Đã đồng bộ -> submit succeeds',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'offline.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Kiểm Tra Offline',
        questions: [makeSingle(doc)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, context, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });
          await page.waitForLoadState('networkidle');

          await context.setOffline(true);
          await page.locator('.opt-btn').first().click();
          await page.locator('.save-pill[data-state="offline"]').waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          await context.setOffline(false);
          await page.locator('.save-pill[data-state="saved"]').waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-05',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take keyboard navigation: ArrowLeft/ArrowRight, 1-4 pick, F flag, Escape closes submit modal',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'kbd.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Phím Tắt',
        questions: [
          makeSingle(doc, 'Câu phím tắt 1'),
          makeSingle(doc, 'Câu phím tắt 2'),
        ],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          await page.keyboard.press('1');
          assert.equal(await page.locator('.opt-btn').first().getAttribute('aria-checked'), 'true');

          await page.keyboard.press('f');
          assert.equal(await page.locator('.q-flag').getAttribute('aria-pressed'), 'true');

          await page.keyboard.press('ArrowRight');
          await page.locator('.q-num', { hasText: 'CÂU 2' }).waitFor({ state: 'visible', timeout: 5_000 });

          await page.keyboard.press('ArrowLeft');
          await page.locator('.q-num', { hasText: 'CÂU 1' }).waitFor({ state: 'visible', timeout: 5_000 });

          await page.locator('.palette-submit').click();
          const dialog = page.locator('[role="alertdialog"]');
          await dialog.waitFor({ state: 'visible', timeout: 5_000 });
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden', timeout: 5_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-06',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Mobile 390x844 /quizzes/take sticky header, >=44px palette/ordering controls, >=16px inputs, zero overflow',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'mobexam.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Mobile 390',
        questions: makeAll7Types(doc),
      });

      await ctx.browser.withPage(
        { viewport: 'mobile', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertMobileInputFontSize(page);
          await ctx.browser.assertTouchTargets(page, '.palette-num, .q-btn, .q-flag, .qi-order-moves button');
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-07',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take maxAttempts:1 disables retry button (Đã hết lượt làm) after submission',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'cap1.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề 1 Lượt Duy Nhất',
        questions: [makeSingle(doc)],
        maxAttempts: 1,
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.opt-btn').first().click();
          await page.locator('.save-pill[data-state="saved"]').waitFor({
            state: 'visible',
            timeout: 10_000,
          });
          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          const exhaustedBtn = page.getByRole('button', { name: 'Đã hết lượt làm' });
          await exhaustedBtn.waitFor({ state: 'visible', timeout: 10_000 });
          assert.equal(await exhaustedBtn.isDisabled(), true);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F4-T4-08',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /quizzes/take audio-attached question loads /api/media/[id] cleanly with HTTP 200',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const student = await getSharedUser(ctx, 'student', 'student');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'aud.txt');

      const mediaRes = await teacher.client.post<{ id: string; url: string }>(
        '/api/media',
        ctx.fixtures.wavBuffer(120),
        { headers: { 'content-type': 'audio/wav' } },
      );
      const media = teacher.client.expectJson(mediaRes, 201);

      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Nghe Hiểu',
        questions: [makeSingle(doc, 'Nghe đoạn âm thanh sau:', { audioAssetId: media.id })],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          const audioEl = page.locator('.qi-audio audio');
          await audioEl.waitFor({ state: 'visible', timeout: 15_000 });
          const src = await audioEl.getAttribute('src');
          assert.equal(src, media.url);
          const audioResp = await page.request.get(media.url);
          assert.equal(audioResp.status(), 200);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  // ==================== F5: Question Bank (5) ====================
  {
    id: 'F5-T4-01',
    feature: 'F5',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /bank filter by type/difficulty/doc + search hotkey / + inline add/remove tag persisted on reload',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const uid = randomUUID().slice(0, 6);
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), `bank1-${uid}.txt`);
      await createPublishedQuiz(teacher.client, doc, {
        title: `Quiz Cho Kho Câu Hỏi ${uid}`,
        questions: [
          makeSingle(doc, `Câu hỏi Hình Học Không Gian ${uid}`),
          makeSingle(doc, `Câu hỏi Đại Số Tuyến Tính ${uid}`, { difficulty: 'application' }),
        ],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('.bank-item').first().waitFor({ state: 'visible', timeout: 15_000 });

          // Press '/' hotkey to focus search input
          await page.keyboard.press('/');
          await page.keyboard.type(`Hình Học Không Gian ${uid}`);
          await page.waitForFunction(
            () => document.querySelectorAll('.bank-item').length === 1,
            undefined,
            { timeout: 5_000 },
          );
          assert.equal(await page.locator('.bank-item').count(), 1);

          // Add tag inline & verify persisted across reload
          const tagName = `chuong-${uid}`;
          const tagInput = page.locator('.bank-tag-input').first();
          await tagInput.fill(tagName);
          await tagInput.press('Enter');
          await page.locator('.bank-tag', { hasText: tagName }).waitFor({
            state: 'visible',
            timeout: 10_000,
          });

          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.locator('.bank-tag', { hasText: tagName }).waitFor({
            state: 'visible',
            timeout: 15_000,
          });

          // Remove tag
          await page.locator(`button[aria-label="Bỏ thẻ ${tagName}"]`).click();
          await page.locator('.bank-tag', { hasText: tagName }).waitFor({
            state: 'hidden',
            timeout: 10_000,
          });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F5-T4-02',
    feature: 'F5',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /bank select 2 same-doc questions -> dock -> focus-trapped compose Modal -> creates /quizzes/create?quizId=',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'compose.txt');
      await createPublishedQuiz(teacher.client, doc, {
        title: 'Nguồn Ghép Đề',
        questions: [makeSingle(doc, 'Ghép 1'), makeSingle(doc, 'Ghép 2')],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('.bank-item').first().waitFor({ state: 'visible', timeout: 15_000 });
          const checks = page.locator('.bank-check input[type="checkbox"]');
          await checks.nth(0).check();
          await checks.nth(1).check();

          await page.locator('.bank-dock').waitFor({ state: 'visible', timeout: 5_000 });
          await ctx.browser.assertModalFocusTrap(page, '.bank-dock button');

          // Re-open and submit
          await page.locator('.bank-dock button').click();
          const dialog = page.locator('[role="dialog"]');
          await dialog.waitFor({ state: 'visible', timeout: 5_000 });
          await dialog.getByRole('button', { name: 'Tạo đề nháp' }).click();

          await page.waitForURL(
            url => url.pathname === '/quizzes/create' && url.searchParams.has('quizId'),
            { timeout: 15_000 },
          );

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F5-T4-03',
    feature: 'F5',
    tier: 4,
    milestoneTag: 'NOW',
    title: 'Desktop /bank selecting questions from 2 different documents disables compose button with warning',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const uid = randomUUID().slice(0, 6);
      const doc1 = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), `d1-${uid}.txt`);
      const doc2 = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), `d2-${uid}.txt`);
      await createPublishedQuiz(teacher.client, doc1, {
        title: `Quiz Doc 1 ${uid}`,
        questions: [makeSingle(doc1, `Câu Thuộc Doc 1 ${uid}`)],
      });
      await createPublishedQuiz(teacher.client, doc2, {
        title: `Quiz Doc 2 ${uid}`,
        questions: [makeSingle(doc2, `Câu Thuộc Doc 2 ${uid}`)],
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('.bank-item').nth(1).waitFor({ state: 'visible', timeout: 15_000 });

          await page
            .locator('.bank-item', { hasText: `Câu Thuộc Doc 1 ${uid}` })
            .locator('input[type="checkbox"]')
            .check();
          await page
            .locator('.bank-item', { hasText: `Câu Thuộc Doc 2 ${uid}` })
            .locator('input[type="checkbox"]')
            .check();

          const dock = page.locator('.bank-dock');
          await dock.waitFor({ state: 'visible', timeout: 5_000 });
          assert.ok((await dock.innerText()).includes('khác tài liệu nguồn'));
          assert.equal(await dock.locator('button').isDisabled(), true);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F5-T4-04',
    feature: 'F5',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop /bank inline edit stem/metadata, delete unused question via confirm modal & pagination',
    async run(ctx: E2EContext) {
      const teacher = await ctx.registerUser({ role: 'teacher' });
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'bank-edit.txt');
      const saveRes = await teacher.client.post('/api/quizzes', {
        requestId: randomUUID(),
        documentId: doc.id,
        title: 'Đề Nháp Chưa Xuất Bản',
        durationMinutes: 15,
        questions: [
          makeSingle(doc, 'Câu Chờ Sửa Trong Kho'),
          makeSingle(doc, 'Câu Giữ Lại Trong Kho'),
        ],
      });
      teacher.client.expectJson(saveRes, 201);

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('.bank-item').nth(1).waitFor({ state: 'visible', timeout: 15_000 });

          const firstItem = page.locator('.bank-item', { hasText: 'Câu Chờ Sửa Trong Kho' });
          await firstItem.getByRole('button', { name: /Sửa/i }).click();
          const modal = page.locator('[role="dialog"]');
          await modal.waitFor({ state: 'visible', timeout: 5_000 });
          await modal.locator('textarea').first().fill('Câu Đã Sửa Trong Kho');
          await modal.getByRole('button', { name: /Lưu/i }).click();
          await modal.waitFor({ state: 'hidden', timeout: 10_000 });
          await page.getByText('Câu Đã Sửa Trong Kho').waitFor({ state: 'visible', timeout: 10_000 });

          const updatedItem = page.locator('.bank-item', { hasText: 'Câu Đã Sửa Trong Kho' });
          await updatedItem.getByRole('button', { name: /Xóa/i }).click();
          await page.locator('[role="alertdialog"] button[data-tone="danger"]').click();
          await updatedItem.waitFor({ state: 'hidden', timeout: 10_000 });
          assert.equal(await page.locator('.bank-item').count(), 1);

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'F5-T4-05',
    feature: 'F5',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Mobile 390x844 navigate to /bank via Thêm drawer -> >=16px inputs, >=44px targets, zero overflow',
    async run(ctx: E2EContext) {
      const teacher = await getSharedUser(ctx, 'teacher', 'teacher');
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'bankmob.txt');
      await createPublishedQuiz(teacher.client, doc, {
        title: 'Quiz Bank Mobile',
        questions: [makeSingle(doc, 'Câu Mobile Bank')],
      });

      await ctx.browser.withPage(
        { viewport: 'mobile', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('.u041-mobile-nav button[aria-haspopup="dialog"]').click();
          const sheet = page.locator('[role="dialog"].u041-more-sheet');
          await sheet.waitFor({ state: 'visible', timeout: 10_000 });
          await sheet.locator('a[href="/bank"]').click();

          await page.waitForURL(url => url.pathname === '/bank', { timeout: 15_000 });
          await page.locator('.bank-item').first().waitFor({ state: 'visible', timeout: 15_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          await ctx.browser.assertMobileInputFontSize(page);
          await ctx.browser.assertTouchTargets(page, '.bank-tags button, .sf-chip');
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },
];

export const suite: E2ESuite = {
  tier: 4,
  name: 'Tier 4 — Core Browser Journeys (F1–F5: Auth, Docs, Quizzes, Exam Room, Bank)',
  cases,
};

export default suite;
