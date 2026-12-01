import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import type {
  E2ECase,
  E2EContext,
  E2ESuite,
  HttpClient,
  RegisteredUser,
} from '../harness/types';

const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR?.trim() ||
  'C:/Users/DANG QUANG DUNG/.gemini/antigravity/brain/34c4e1c6-27e5-40fe-bc08-190adf021a5e';

function saveScreenshotPath(filename: string): string {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  return path.join(SCREENSHOT_DIR, filename);
}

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

interface DocChunkDto {
  id: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
}

interface DocDetailDto {
  id: string;
  title: string;
  chunks: DocChunkDto[];
}

interface QuizQuestionPayload {
  id: string;
  type: 'single';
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
  const docId = client.expectJson(res, 200).documents[0]?.id;
  assert.ok(docId, 'Upload must return document id');
  const detail = await client.get<DocDetailDto>(`/api/documents/${docId}`);
  return client.expectJson(detail, 200);
}

function makeOrderedSingle(
  doc: DocDetailDto,
  stem: string,
  correctText = 'Đáp án 1 (Đúng)',
): QuizQuestionPayload {
  const chunk = doc.chunks[0];
  assert.ok(chunk);
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();
  const d = randomUUID();
  return {
    id: randomUUID(),
    type: 'single',
    stem,
    options: [
      { id: a, text: correctText },
      { id: b, text: 'Đáp án 2' },
      { id: c, text: 'Đáp án 3' },
      { id: d, text: 'Đáp án 4' },
    ],
    correctOptionIds: [a],
    acceptedAnswers: [],
    explanation: `Giải thích chuẩn cho ${stem}`,
    points: 1,
    difficulty: 'comprehension',
    topic: 'Tổng hợp',
    answerOrigin: 'document',
    sourceRefs: [{ chunkId: chunk.id, quote: firstQuoteFromChunk(chunk) }],
    reviewed: true,
  };
}

async function createPublishedQuiz(
  client: HttpClient,
  doc: DocDetailDto,
  opts: {
    title: string;
    questions: QuizQuestionPayload[];
    mode?: 'exam' | 'practice';
    allowReview?: boolean;
  },
): Promise<{ quizId: string; shareCode: string }> {
  const saveRes = await client.post<{ quiz: { id: string } }>('/api/quizzes', {
    requestId: randomUUID(),
    documentId: doc.id,
    title: opts.title,
    description: opts.mode === 'practice' ? '[mode:practice] Luyện tập mẫu' : 'Đề kiểm tra mẫu',
    durationMinutes: 15,
    questions: opts.questions,
  });
  const quizId = client.expectJson(saveRes, 201).quiz.id;
  const pubRes = await client.post<{ shareCode: string }>(`/api/quizzes/${quizId}/publish`, {
    durationMinutes: 15,
    allowReview: opts.allowReview ?? true,
  });
  const { shareCode } = client.expectJson(pubRes, 200);
  if (opts.mode === 'practice') {
    client.expectJson(
      await client.patch(`/api/quizzes/${quizId}`, { mode: 'practice' }),
      200,
    );
  }
  return { quizId, shareCode };
}

const cases: E2ECase[] = [
  {
    id: 'UX-T4-01',
    feature: 'F10',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Desktop & Tablet hidden scrollbars, smooth wheel scrolling, and zero sidebar collapse buttons',
    async run(ctx: E2EContext) {
      const teacher: RegisteredUser = await ctx.sharedUser('ux-teacher', { role: 'teacher' });
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'ux-scroll.txt');
      const manyQuestions = Array.from({ length: 10 }, (_, idx) =>
        makeOrderedSingle(doc, `Câu hỏi danh sách ${idx + 1}`),
      );
      await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Kiểm Tra Cuộn Mượt',
        questions: manyQuestions,
      });

      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          // 1. Check homepage wheel scroll + hidden scrollbar
          await page.goto('/', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          const homeScrollBefore = await page.evaluate(() => ({
            y: window.scrollY,
            scrollbarWidth: window.getComputedStyle(document.documentElement).scrollbarWidth,
            barTrackWidth: window.innerWidth - document.documentElement.clientWidth,
            scrollHeight: document.documentElement.scrollHeight,
            clientHeight: document.documentElement.clientHeight,
          }));
          assert.equal(homeScrollBefore.scrollbarWidth, 'none');
          assert.equal(homeScrollBefore.barTrackWidth, 0);
          assert.ok(homeScrollBefore.scrollHeight > homeScrollBefore.clientHeight);
          await page.mouse.move(720, 450);
          await page.mouse.wheel(0, 480);
          await page.waitForFunction(() => window.scrollY > 50, undefined, { timeout: 5_000 });

          // 2. Check /dashboard expanded sidebar & zero collapse buttons
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('.ld-welcome').waitFor({ state: 'visible', timeout: 15_000 });
          await page.waitForTimeout(300);
          assert.equal(await page.locator('.u040-footer-tog').count(), 0);
          assert.equal(await page.locator('.u040-tog-header').count(), 0);
          const collapsedWidth = await page.evaluate(() => {
            const rail = document.querySelector('.u040-rail') as HTMLElement | null;
            return rail ? Math.round(rail.getBoundingClientRect().width) : 0;
          });
          assert.ok(collapsedWidth > 0 && collapsedWidth <= 80, `Expected collapsed sidebar <=80px, got ${collapsedWidth}`);
          await page.locator('.u040').hover();
          await page.waitForTimeout(300);
          const dashMetrics = await page.evaluate(() => {
            const rail = document.querySelector('.u040-rail') as HTMLElement | null;
            const me = document.querySelector('.u040-me') as HTMLElement | null;
            const labels = Array.from(document.querySelectorAll('.u040-it span'));
            return {
              railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : 0,
              railScrollbarWidth: rail ? window.getComputedStyle(rail).scrollbarWidth : '',
              meVisible: me ? window.getComputedStyle(me).display !== 'none' : false,
              allLabelsVisible: labels.length > 0 && labels.every(el => window.getComputedStyle(el).opacity === '1'),
            };
          });
          assert.ok(dashMetrics.railWidth >= 200, `Expected hover-expanded sidebar width >=200px, got ${dashMetrics.railWidth}`);
          assert.equal(dashMetrics.railScrollbarWidth, 'none');
          assert.equal(dashMetrics.meVisible, true);
          assert.equal(dashMetrics.allLabelsVisible, true);

          await ctx.browser.assertNoHorizontalOverflow(page);
          await page.screenshot({
            path: saveScreenshotPath('01-dashboard-sidebar-no-scrollbar.png'),
            fullPage: false,
          });

          // 3. Check /bank vertical wheel scroll works with hidden scrollbar
          await page.goto('/bank', { waitUntil: 'domcontentloaded' });
          await page.locator('.bank-item').nth(5).waitFor({ state: 'visible', timeout: 15_000 });
          const bankCanScroll = await page.evaluate(() => ({
            docScroll: document.documentElement.scrollHeight > document.documentElement.clientHeight,
            contentScroll: (() => {
              const c = document.querySelector('.app-content') as HTMLElement | null;
              return Boolean(c && c.scrollHeight > c.clientHeight);
            })(),
          }));
          if (bankCanScroll.docScroll || bankCanScroll.contentScroll) {
            await page.mouse.move(800, 450);
            await page.mouse.wheel(0, 420);
            await page.waitForFunction(
              () => {
                const c = document.querySelector('.app-content') as HTMLElement | null;
                return window.scrollY > 20 || (c ? c.scrollTop > 20 : false);
              },
              undefined,
              { timeout: 5_000 },
            );
          }

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );

      // Tablet 768x1024 zero collapse buttons & zero horizontal overflow
      await ctx.browser.withPage(
        { viewport: 'tablet', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          assert.equal(await page.locator('.u040-footer-tog').count(), 0);
          assert.equal(await page.locator('.u040-tog-header').count(), 0);
          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'UX-T4-02',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'M5',
    title: 'QuizSettingsModal shuffle/passingScore/examSecurity -> active lock blocks copy & contextmenu -> unlocks on submit',
    async run(ctx: E2EContext) {
      const teacher = await ctx.sharedUser('ux-teacher', { role: 'teacher' });
      const student = await ctx.sharedUser('ux-student', { role: 'student' });
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'sec-exam.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Bảo Mật Chống Quay Cóp',
        mode: 'exam',
        allowReview: true,
        questions: [
          makeOrderedSingle(doc, '[SEC-Q1] Câu hỏi cố định số 1'),
          makeOrderedSingle(doc, '[SEC-Q2] Câu hỏi cố định số 2'),
        ],
      });

      // 1. Teacher configures settings in QuizSettingsModal
      await ctx.browser.withPage(
        { viewport: 'desktop', user: teacher.client },
        async ({ page, tracker }) => {
          await page.goto('/quizzes', { waitUntil: 'domcontentloaded' });
          await waitForHydration(page);
          await page.locator('.qz-card').first().waitFor({ state: 'visible', timeout: 15_000 });
          await page.locator('.qz-search-input').fill(shareCode);
          const targetCard = page.locator('.qz-card', { hasText: shareCode });
          await targetCard.waitFor({ state: 'visible', timeout: 10_000 });
          await targetCard.locator('button.qz-btn-edit:has-text("Tùy chỉnh")').click();

          const modal = page.locator('[role="dialog"]');
          await modal.waitFor({ state: 'visible', timeout: 10_000 });

          // Uncheck shuffleQuestions & shuffleOptions, set passingScore=70, enable examSecurity + limit=3
          await modal.locator('#custom-shuffle-questions').uncheck();
          await modal.locator('#custom-shuffle-options').uncheck();
          await modal.locator('#custom-passing-score').fill('70');
          await modal.locator('#custom-exam-security').check();
          await modal.locator('#custom-anticheat-limit').selectOption('3');

          const modalBodyScrollbar = await modal.locator('.qz-modal-body').evaluate(
            el => window.getComputedStyle(el).scrollbarWidth,
          );
          assert.equal(modalBodyScrollbar, 'none');
          await page.waitForTimeout(300);

          await page.screenshot({
            path: saveScreenshotPath('02-quiz-settings-modal.png'),
            fullPage: false,
          });

          await modal.getByRole('button', { name: 'Lưu tùy chỉnh' }).click();
          await modal.waitFor({ state: 'hidden', timeout: 10_000 });

          // Reload and verify persisted
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.locator('.qz-search-input').fill(shareCode);
          await targetCard.locator('button.qz-btn-edit:has-text("Tùy chỉnh")').click();
          await modal.waitFor({ state: 'visible', timeout: 10_000 });
          assert.equal(await modal.locator('#custom-shuffle-questions').isChecked(), false);
          assert.equal(await modal.locator('#custom-shuffle-options').isChecked(), false);
          assert.equal(await modal.locator('#custom-passing-score').inputValue(), '70');
          assert.equal(await modal.locator('#custom-exam-security').isChecked(), true);
          assert.equal(await modal.locator('#custom-anticheat-limit').inputValue(), '3');
          await modal.locator('button.qz-modal-close').click();
          await modal.waitFor({ state: 'hidden', timeout: 5_000 });

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );

      // 2. Student takes secured exam -> unshuffled order + anti-copy lock -> unlocks completely on submit
      await ctx.browser.withPage(
        { viewport: 'desktop', user: student.client },
        async ({ page, tracker }) => {
          await page.goto(`/quizzes/take?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
          await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });

          // Verify unshuffled question & option order
          const firstStem = await page.locator('.q-stem').innerText();
          assert.ok(firstStem.includes('[SEC-Q1]'), `Expected [SEC-Q1] first, got "${firstStem}"`);
          const firstOptionText = await page.locator('.opt-btn').first().innerText();
          assert.ok(firstOptionText.includes('Đáp án 1 (Đúng)'));

          // Verify security locks active
          assert.equal(await page.locator('.exam-room[data-exam-locked="true"]').count(), 1);
          assert.equal(
            await page.evaluate(() => document.body.getAttribute('data-exam-locked')),
            'true',
          );
          await page.locator('.exam-sec-badge').waitFor({ state: 'visible', timeout: 5_000 });
          assert.equal(await page.locator('.exam-sec-watermark').count(), 1);

          // Dispatch copy & contextmenu inside .q-stem -> both must be cancelled (defaultPrevented === true)
          const blockedCheck = await page.evaluate(() => {
            const stemEl = document.querySelector('.q-stem')!;
            const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
            const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            const copyNotCancelled = stemEl.dispatchEvent(copyEvent);
            const ctxNotCancelled = stemEl.dispatchEvent(ctxEvent);
            return {
              copyPrevented: !copyNotCancelled || copyEvent.defaultPrevented,
              ctxPrevented: !ctxNotCancelled || ctxEvent.defaultPrevented,
            };
          });
          assert.equal(blockedCheck.copyPrevented, true, 'copy event must be blocked during active secured exam');
          assert.equal(blockedCheck.ctxPrevented, true, 'contextmenu event must be blocked during active secured exam');
          await page.locator('.exam-sec-warn[role="alert"]').waitFor({ state: 'visible', timeout: 5_000 });

          // Answer both questions & submit
          await page.locator('.opt-btn', { hasText: 'Đáp án 1 (Đúng)' }).click();
          await page.locator('.q-btn.next').click();
          await page.locator('.q-stem', { hasText: '[SEC-Q2]' }).waitFor({ state: 'visible', timeout: 5_000 });
          await page.locator('.opt-btn', { hasText: 'Đáp án 1 (Đúng)' }).click();
          await page.locator('.save-pill[data-state="saved"]').waitFor({ state: 'visible', timeout: 10_000 });

          await page.locator('.palette-submit').click();
          await page.locator('[role="alertdialog"] button.q-btn.submit').click();
          await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

          // Verify 100% unlocked after submit!
          assert.equal(
            await page.evaluate(() => document.body.getAttribute('data-exam-locked')),
            null,
          );
          assert.equal(await page.locator('.exam-room[data-exam-locked="true"]').count(), 0);
          assert.equal(await page.locator('.exam-sec-watermark').count(), 0);

          const postSubmitCheck = await page.evaluate(() => {
            const card = document.querySelector('.res-card')!;
            const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
            const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            card.dispatchEvent(copyEvent);
            card.dispatchEvent(ctxEvent);
            return {
              copyPrevented: copyEvent.defaultPrevented,
              ctxPrevented: ctxEvent.defaultPrevented,
            };
          });
          assert.equal(postSubmitCheck.copyPrevented, false, 'copy must unlock completely after submit');
          assert.equal(postSubmitCheck.ctxPrevented, false, 'contextmenu must unlock completely after submit');

          await ctx.browser.assertNoHorizontalOverflow(page);
          ctx.browser.assertCleanRuntime(tracker);
        },
      );
    },
  },

  {
    id: 'UX-T4-03',
    feature: 'F4',
    tier: 4,
    milestoneTag: 'M5',
    title: 'Homepage Vào thi -> unauthenticated /vao-thi -> practice & Luyện tập lại on Desktop 1440px & Mobile 390px',
    async run(ctx: E2EContext) {
      const teacher = await ctx.sharedUser('ux-teacher', { role: 'teacher' });
      const doc = await uploadDoc(teacher.client, ctx.fixtures.txtExam({ includeAllTypes: false }), 'pub-prac.txt');
      const { shareCode } = await createPublishedQuiz(teacher.client, doc, {
        title: 'Đề Luyện Tập Không Cần Đăng Nhập',
        mode: 'practice',
        allowReview: true,
        questions: [
          makeOrderedSingle(doc, '[PUB-1] Câu hỏi tự do số 1'),
          makeOrderedSingle(doc, '[PUB-2] Câu hỏi tự do số 2'),
        ],
      });

      // 1. Desktop 1440x900 unauthenticated guest journey
      await ctx.browser.withPage({ viewport: 'desktop' }, async ({ page, tracker }) => {
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await waitForHydration(page);

        const navVaoThi = page.locator('header nav a[href="/vao-thi"]', { hasText: 'Vào thi' });
        const heroVaoThi = page.locator('a[href="/vao-thi"]', { hasText: 'Vào phòng thi qua mã' });
        const footerVaoThi = page.locator('footer a[href="/vao-thi"]', { hasText: 'Vào phòng thi' });
        assert.equal(await navVaoThi.count(), 1);
        assert.equal(await heroVaoThi.count(), 1);
        assert.equal(await footerVaoThi.count(), 1);

        await navVaoThi.click();
        await page.waitForURL(url => url.pathname === '/vao-thi', { timeout: 15_000 });
        await page.locator('#join-share-code').waitFor({ state: 'visible', timeout: 10_000 });
        assert.equal(await page.locator('.u040-rail').count(), 0);
        await page.waitForTimeout(450);

        await page.screenshot({
          path: saveScreenshotPath('03-public-vao-thi-entry.png'),
          fullPage: false,
        });

        await page.locator('#join-share-code').fill(shareCode);
        await page.locator('#join-guest-name').fill('Thí sinh Tự Do');
        await page.locator('button.join-btn').click();
        await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });
        await page.getByText('Thí sinh Tự Do').waitFor({ state: 'visible', timeout: 5_000 });

        // Practice check on Q1 -> next -> answer Q2 -> submit
        await page.locator('.opt-btn', { hasText: 'Đáp án 1 (Đúng)' }).click();
        await page.getByRole('button', { name: 'Kiểm tra đáp án' }).click();
        await page.locator('.qi-feedback').waitFor({ state: 'visible', timeout: 10_000 });

        await page.locator('.q-btn.next').click();
        await page.locator('.opt-btn', { hasText: 'Đáp án 1 (Đúng)' }).click();
        await page.locator('.save-pill[data-state="saved"]').waitFor({ state: 'visible', timeout: 10_000 });
        await page.locator('.palette-submit').click();
        await page.locator('[role="alertdialog"] button.q-btn.submit').click();
        await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });

        assert.equal(await page.locator('.res-review-item').count(), 2);
        const retryBtn = page.getByRole('button', { name: 'Luyện tập lại' });
        await retryBtn.waitFor({ state: 'visible', timeout: 5_000 });
        await page.getByRole('button', { name: 'Nhập mã đề khác' }).waitFor({ state: 'visible', timeout: 5_000 });

        await ctx.browser.assertNoHorizontalOverflow(page);
        await page.waitForFunction(
          () => {
            const s = document.querySelector('.res-score')?.textContent?.trim() ?? '';
            return Number(s) === 2;
          },
          undefined,
          { timeout: 5_000 },
        ).catch(() => {});
        await page.waitForTimeout(1000);
        await page.screenshot({
          path: saveScreenshotPath('04-public-vao-thi-result-retry.png'),
          fullPage: false,
        });

        // Click Luyện tập lại -> fresh session starts
        await retryBtn.click();
        await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });
        const progressText = await page.locator('.palette-head span').innerText();
        assert.equal(progressText.trim(), '0/2');

        await ctx.browser.assertNoHorizontalOverflow(page);
        ctx.browser.assertCleanRuntime(tracker);
      });

      // 2. Mobile 390x844 unauthenticated guest journey
      await ctx.browser.withPage({ viewport: 'mobile' }, async ({ page, tracker }) => {
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await waitForHydration(page);
        await page.locator('a[href="/vao-thi"]', { hasText: 'Vào phòng thi qua mã' }).click();
        await page.waitForURL(url => url.pathname === '/vao-thi', { timeout: 15_000 });

        await page.goto(`/vao-thi?code=${shareCode}`, { waitUntil: 'domcontentloaded' });
        await page.locator('#join-share-code').waitFor({ state: 'visible', timeout: 10_000 });
        assert.equal(await page.locator('#join-share-code').inputValue(), shareCode);

        await ctx.browser.assertNoHorizontalOverflow(page);
        await ctx.browser.assertMobileInputFontSize(page);
        await ctx.browser.assertTouchTargets(page, 'header a, header button, main button, main a[href]');

        await page.locator('button.join-btn').click();
        await page.locator('.q-stem').waitFor({ state: 'visible', timeout: 15_000 });
        await ctx.browser.assertNoHorizontalOverflow(page);
        await ctx.browser.assertMobileInputFontSize(page);
        await ctx.browser.assertTouchTargets(page, '.palette-num, .q-btn, .q-flag');

        await page.locator('.opt-btn', { hasText: 'Đáp án 1 (Đúng)' }).click();
        await page.locator('.palette-submit').click();
        await page.locator('[role="alertdialog"] button.q-btn.submit').click();
        await page.locator('.res-card').waitFor({ state: 'visible', timeout: 15_000 });
        await page.getByRole('button', { name: 'Luyện tập lại' }).waitFor({ state: 'visible', timeout: 5_000 });

        await ctx.browser.assertNoHorizontalOverflow(page);
        await ctx.browser.assertTouchTargets(page, '.res-actions button, .res-actions a');
        ctx.browser.assertCleanRuntime(tracker);
      });
    },
  },
];

export const suite: E2ESuite = {
  tier: 4,
  name: 'Tier 4 — Scrollbars, Sidebar Chrome, Exam Security & Public Portal (/vao-thi)',
  cases,
};

export default suite;
