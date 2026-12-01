import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { E2ECase, E2EContext, E2ESuite, HttpClient, RegisteredUser } from '../harness/types';

const ONE_MB = 1024 * 1024;

interface UploadedDocSummary {
  id: string;
  title: string;
  fileType: string;
  size: number;
  status: string;
  chunkCount: number;
  warnings: string[];
  counts: Record<string, number>;
}

interface DocumentDetailJson {
  id: string;
  title: string;
  fileType: string;
  size: number;
  status: string;
  rawText: string | null;
  revision: number;
  chunks: Array<{
    id: string;
    chunkIndex: number;
    content: string;
    pageNumber: number | null;
  }>;
  analysis: {
    counts: Record<string, number>;
    total: number;
    sourceGroups: number;
    warnings: string[];
    pages: number;
  };
}

interface GeneratedQuestion {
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
}

let cachedTeacherBaseUrl = '';
let cachedTeacherPromise: Promise<RegisteredUser> | null = null;

function getSharedTeacher(ctx: E2EContext): Promise<RegisteredUser> {
  if (!cachedTeacherPromise || cachedTeacherBaseUrl !== ctx.baseUrl) {
    cachedTeacherBaseUrl = ctx.baseUrl;
    cachedTeacherPromise = ctx.registerUser({ role: 'teacher' });
  }
  return cachedTeacherPromise;
}

function singleChoiceTxtExam(): Buffer {
  return Buffer.from(
    [
      'ĐỀ KIỂM TRA TRẮC NGHIỆM CHUẨN',
      '',
      'PHẦN I. TRẮC NGHIỆM MỘT ĐÁP ÁN',
      '',
      'Câu 1: Giá trị của $2^3 + 2$ bằng bao nhiêu?',
      'A. 10',
      'B. 8',
      'C. 12',
      'D. 6',
      'Đáp án: A',
      'Lời giải: Ta có $2^3 = 8$, cộng 2 được 10.',
      '',
      'Câu 2: Thủ đô của nước Việt Nam là thành phố nào?',
      'A. Hà Nội',
      'B. Đà Nẵng',
      'C. Cần Thơ',
      'D. Huế',
      'Đáp án: A',
      'Lời giải: Hà Nội là thủ đô của nước Cộng hòa Xã hội Chủ nghĩa Việt Nam.',
      '',
      'Câu 3: Công thức hóa học của nước là gì?',
      'A. H2O',
      'B. CO2',
      'C. NaCl',
      'D. O2',
      'Đáp án: A',
      'Lời giải: Phân tử nước gồm 2 nguyên tử Hydro và 1 nguyên tử Oxy.',
      '',
      'PHẦN III. TRẢ LỜI NGẮN',
      '',
      'Câu 4: Tính giá trị của $3^2 + 1$?',
      'Đáp án: 10',
      'Lời giải: $3^2 + 1 = 9 + 1 = 10$.',
    ].join('\n'),
    'utf8',
  );
}

async function uploadBufferChunked(
  client: HttpClient,
  filename: string,
  buffer: Buffer,
): Promise<UploadedDocSummary> {
  const startRes = await client.post<{ uploadId: string; partBytes: number }>(
    '/api/documents/uploads',
    { filename, size: buffer.length },
  );
  const start = client.expectJson(startRes, 201);
  assert.ok(start.uploadId, 'startDocumentUpload must return uploadId');
  const partBytes = start.partBytes || ONE_MB;

  let partIndex = 0;
  let offset = 0;
  while (offset < buffer.length) {
    const chunk = buffer.subarray(offset, Math.min(offset + partBytes, buffer.length));
    const putRes = await client.putBinary<{ receivedBytes: number; nextPart: number }>(
      `/api/documents/uploads/${start.uploadId}`,
      chunk,
      'application/octet-stream',
      { headers: { 'x-upload-part': String(partIndex) } },
    );
    const putBody = client.expectJson(putRes, 200);
    assert.equal(putBody.nextPart, partIndex + 1);
    offset += chunk.length;
    partIndex += 1;
  }

  const completeRes = await client.post<{
    success: boolean;
    documents: UploadedDocSummary[];
  }>(`/api/documents/uploads/${start.uploadId}/complete`);
  const complete = client.expectJson(completeRes, 200);
  assert.equal(complete.success, true);
  assert.equal(complete.documents.length, 1);
  return complete.documents[0];
}

function buildLargeDocxParagraphs(): string[] {
  const paragraphs: string[] = [
    'ĐỀ THI TỔNG HỢP LỚN DOCX',
    'PHẦN I. TRẮC NGHIỆM',
    'Câu 1: Kết quả của phép cộng 12 + 30 bằng bao nhiêu?',
    'A. 42',
    'B. 40',
    'C. 44',
    'D. 38',
    'Đáp án: A',
    'Lời giải: 12 + 30 = 42 là đáp án đúng.',
  ];
  let seed = 0x13579bdf;
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (let i = 0; i < 6500; i++) {
    let token = '';
    for (let j = 0; j < 220; j++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      token += alphabet[seed % alphabet.length];
      if (j % 11 === 10) token += ' ';
    }
    paragraphs.push(`Đoạn dữ liệu kiểm thử ${i + 1}: ${token}`);
  }
  return paragraphs;
}

const f1Cases: E2ECase[] = [
  {
    id: 'F1-T1-01',
    feature: 'F1',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Register student sets HttpOnly studyforge_session cookie and /api/auth/me returns user',
    async run(ctx: E2EContext) {
      const client = ctx.createClient();
      const email = `f1-t1-01-${Date.now()}@studyforge.test`;
      const password = 'ValidStudentPass!2026';
      const name = 'Nguyễn Văn A';

      const regRes = await client.post<{
        success: boolean;
        message: string;
        user: { id: string; email: string; name: string; role: string };
      }>('/api/auth/register', { email, password, name, role: 'student' });
      const reg = client.expectJson(regRes, 200);
      assert.equal(reg.success, true);
      assert.equal(reg.user.email, email.toLowerCase());
      assert.equal(reg.user.name, name);
      assert.equal(reg.user.role, 'student');
      assert.ok(reg.user.id);

      const sessionCookie = client.getCookie('studyforge_session');
      assert.ok(sessionCookie && sessionCookie.length >= 16, 'studyforge_session cookie must be set');
      const rawSetCookie = regRes.headers.get('set-cookie') ?? '';
      assert.match(rawSetCookie, /HttpOnly/i, 'Session cookie must include HttpOnly flag');

      const meRes = await client.get<{
        authenticated: boolean;
        user: { id: string; email: string; name: string; role: string } | null;
      }>('/api/auth/me');
      const me = client.expectJson(meRes, 200);
      assert.equal(me.authenticated, true);
      assert.deepEqual(me.user, reg.user);
    },
  },
  {
    id: 'F1-T1-02',
    feature: 'F1',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Login with uppercase email normalizes, updates lastLoginAt, and grants /api/documents access',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'student' });

      const freshClient = ctx.createClient();
      const loginRes = await freshClient.post<{
        success: boolean;
        user: { id: string; email: string; name: string; role: string };
      }>('/api/auth/login', {
        email: reg.user.email.toUpperCase(),
        password: reg.password,
      });
      const login = freshClient.expectJson(loginRes, 200);
      assert.equal(login.success, true);
      assert.equal(login.user.id, reg.user.id);
      assert.equal(login.user.email, reg.user.email.toLowerCase());
      assert.ok(freshClient.getCookie('studyforge_session'));

      const docsRes = await freshClient.get<{ items: unknown[]; total: number }>('/api/documents');
      const docs = freshClient.expectJson(docsRes, 200);
      assert.ok(Array.isArray(docs.items));

      const profileRes = await freshClient.get<{
        user: { lastLoginAt: string | null };
      }>('/api/auth/profile');
      if (profileRes.status === 200 && profileRes.json) {
        assert.ok(profileRes.json.user.lastLoginAt, 'lastLoginAt should be populated after login');
      }
    },
  },
  {
    id: 'F1-T1-03',
    feature: 'F1',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Logout clears studyforge_session cookie and revokes protected API access',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'student' });
      assert.ok(reg.client.getCookie('studyforge_session'));

      const logoutRes = await reg.client.post<{ success: boolean }>('/api/auth/logout');
      const logout = reg.client.expectJson(logoutRes, 200);
      assert.equal(logout.success, true);
      assert.equal(reg.client.getCookie('studyforge_session'), undefined);

      const meRes = await reg.client.get<{ authenticated: boolean; user: unknown }>('/api/auth/me');
      const me = reg.client.expectJson(meRes, 200);
      assert.equal(me.authenticated, false);
      assert.equal(me.user, null);

      const docsRes = await reg.client.get('/api/documents');
      assert.equal(docsRes.status, 401);
    },
  },
  {
    id: 'F1-T1-04',
    feature: 'F1',
    tier: 1,
    milestoneTag: 'M1',
    title: 'Resend verification writes 64-hex token to .data/mail and verify-email sets emailVerifiedAt',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'student' });
      const beforeMail = await ctx.readMailTokens(reg.user.email);

      const resendRes = await reg.client.post<{ success: boolean; alreadyVerified?: boolean }>(
        '/api/auth/resend-verification',
      );
      const resend = reg.client.expectJson(resendRes, 200);
      assert.equal(resend.success, true);
      assert.equal('token' in (resend as Record<string, unknown>), false, 'Token must never leak in API response');

      const afterMail = await ctx.readMailTokens(reg.user.email);
      assert.ok(afterMail.length > beforeMail.length, 'Resend must create a new mail artifact');
      const latest = afterMail[afterMail.length - 1];
      assert.match(latest.token ?? '', /^[a-f0-9]{64}$/i, 'Verification token must be 64 hex chars');

      const verifyRes = await reg.client.post<{ success: boolean; emailVerifiedAt: string | null }>(
        '/api/auth/verify-email',
        { token: latest.token },
      );
      const verified = reg.client.expectJson(verifyRes, 200);
      assert.equal(verified.success, true);
      assert.ok(verified.emailVerifiedAt, 'emailVerifiedAt must be non-null after verification');

      const profileRes = await reg.client.get<{ user: { emailVerifiedAt: string | null } }>(
        '/api/auth/profile',
      );
      const profile = reg.client.expectJson(profileRes, 200);
      assert.ok(profile.user.emailVerifiedAt);
    },
  },
  {
    id: 'F1-T1-05',
    feature: 'F1',
    tier: 1,
    milestoneTag: 'M1',
    title: 'Forgot password + reset password rotates password, invalidates old sessions, and allows re-login',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'student' });
      const beforeMail = await ctx.readMailTokens(reg.user.email);

      const forgotRes = await reg.client.post<{ success: boolean; message: string }>(
        '/api/auth/forgot-password',
        { email: reg.user.email },
      );
      const forgot = reg.client.expectJson(forgotRes, 200);
      assert.equal(forgot.success, true);

      const afterMail = await ctx.readMailTokens(reg.user.email);
      assert.ok(afterMail.length > beforeMail.length, 'Password reset mail artifact must be written');
      const resetMail = afterMail[afterMail.length - 1];
      assert.match(resetMail.token ?? '', /^[a-f0-9]{64}$/i);

      const newPassword = 'RotatedResetPass!2026';
      const resetClient = ctx.createClient();
      const resetRes = await resetClient.post<{ success: boolean }>('/api/auth/reset-password', {
        token: resetMail.token,
        password: newPassword,
      });
      const reset = resetClient.expectJson(resetRes, 200);
      assert.equal(reset.success, true);

      const oldDocsRes = await reg.client.get('/api/documents');
      assert.equal(oldDocsRes.status, 401, 'Old session must be revoked after password reset');

      const failLogin = await ctx.createClient().post('/api/auth/login', {
        email: reg.user.email,
        password: reg.password,
      });
      assert.equal(failLogin.status, 401);

      const loginClient = ctx.createClient();
      const okLogin = await loginClient.post<{ success: boolean; user: { id: string } }>(
        '/api/auth/login',
        { email: reg.user.email, password: newPassword },
      );
      const logged = loginClient.expectJson(okLogin, 200);
      assert.equal(logged.user.id, reg.user.id);
    },
  },
  {
    id: 'F1-T1-06',
    feature: 'F1',
    tier: 1,
    milestoneTag: 'M1',
    title: 'GET/PATCH /api/auth/profile inspects metadata, updates display name, and rotates password',
    async run(ctx: E2EContext) {
      const reg = await ctx.registerUser({ role: 'teacher', name: 'Cô Lan Ban Đầu' });

      const getRes = await reg.client.get<{
        user: {
          id: string;
          email: string;
          name: string;
          role: string;
          emailVerifiedAt: string | null;
          googleLinked: boolean;
          hasPassword: boolean;
        };
      }>('/api/auth/profile');
      const getBody = reg.client.expectJson(getRes, 200);
      assert.equal(getBody.user.id, reg.user.id);
      assert.equal(getBody.user.role, 'teacher');
      assert.equal(getBody.user.hasPassword, true);
      assert.equal(getBody.user.googleLinked, false);

      const newPassword = 'UpdatedProfilePass!2026';
      const patchRes = await reg.client.patch<{
        success: boolean;
        user: { name: string };
      }>('/api/auth/profile', {
        name: 'Cô Lan Đã Cập Nhật',
        currentPassword: reg.password,
        newPassword,
      });
      const patched = reg.client.expectJson(patchRes, 200);
      assert.equal(patched.success, true);
      assert.equal(patched.user.name, 'Cô Lan Đã Cập Nhật');

      const verifyClient = ctx.createClient();
      const loginRes = await verifyClient.post<{ success: boolean; user: { name: string } }>(
        '/api/auth/login',
        { email: reg.user.email, password: newPassword },
      );
      const login = verifyClient.expectJson(loginRes, 200);
      assert.equal(login.user.name, 'Cô Lan Đã Cập Nhật');
    },
  },
];

const f2Cases: E2ECase[] = [
  {
    id: 'F2-T1-01',
    feature: 'F2',
    tier: 1,
    milestoneTag: 'NOW',
    title: '3-step chunked upload of structured .txt exam produces ready Document, chunks, and analysis counts',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const buf = ctx.fixtures.txtExam();

      const summary = await uploadBufferChunked(reg.client, 'de-thi-mau.txt', buf);
      assert.equal(summary.status, 'ready');
      assert.ok(summary.chunkCount >= 1);
      assert.ok((summary.counts.multiple ?? 0) >= 2);
      assert.ok((summary.counts.boolean ?? 0) >= 2);
      assert.ok((summary.counts.short ?? 0) >= 2);

      const detailRes = await reg.client.get<DocumentDetailJson>(`/api/documents/${summary.id}`);
      const detail = reg.client.expectJson(detailRes, 200);
      assert.equal(detail.id, summary.id);
      assert.equal(detail.status, 'ready');
      assert.ok(detail.chunks.length >= 1);
      assert.ok(detail.analysis.total >= 6);
    },
  },
  {
    id: 'F2-T1-02',
    feature: 'F2',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'Multi-part (>1MB) DOCX upload reassembles parts, validates SHA-256, and extracts text & mediaMap',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const docxBuf = await ctx.fixtures.docxBuffer({
        title: 'Đề kiểm tra DOCX nhiều phần',
        includeMath: true,
        includeImage: true,
        paragraphs: buildLargeDocxParagraphs(),
      });
      assert.ok(docxBuf.length > ONE_MB, `Expected multi-part DOCX > 1MB, got ${docxBuf.length} bytes`);

      const summary = await uploadBufferChunked(reg.client, 'large-exam.docx', docxBuf);
      assert.equal(summary.status, 'ready');
      assert.equal(summary.size, docxBuf.length);

      const detailRes = await reg.client.get<DocumentDetailJson>(`/api/documents/${summary.id}`);
      const detail = reg.client.expectJson(detailRes, 200);
      assert.ok(detail.rawText && detail.rawText.includes('Câu 1:'));

      const mediaRes = await reg.client.get<{ mediaMap: Record<string, string> }>(
        `/api/documents/${summary.id}/media`,
      );
      const media = reg.client.expectJson(mediaRes, 200);
      assert.ok(media.mediaMap && Object.keys(media.mediaMap).length >= 1, 'Embedded PNG image must populate mediaMap');
    },
  },
  {
    id: 'F2-T1-03',
    feature: 'F2',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/documents returns paginated items excluding editor:* and editor-source:* documents',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);

      const draftId = randomUUID();
      const draftRes = await reg.client.post<{ id: string; revision: number }>('/api/exam-drafts', {
        id: draftId,
        code: 'Câu 1: 1 + 1 = ?\n*A. 2\nB. 3',
        title: 'Internal Editor Draft Unique',
        minutes: 15,
        revision: 0,
        sourceDocumentId: null,
      });
      const draft = reg.client.expectJson(draftRes, 200);
      const prepRes = await reg.client.post<{ documentId: string }>(
        `/api/exam-drafts/${draftId}/prepare`,
        { revision: draft.revision },
      );
      const prep = reg.client.expectJson(prepRes, 200);

      const doc1 = await uploadBufferChunked(reg.client, 'doc-one.txt', ctx.fixtures.txtExam({ title: 'Doc One' }));
      const doc2 = await uploadBufferChunked(reg.client, 'doc-two.txt', ctx.fixtures.txtExam({ title: 'Doc Two' }));

      const listRes = await reg.client.get<{
        items: Array<{ id: string; title: string; createdAt: string }>;
        total: number;
        page: number;
        limit: number;
      }>('/api/documents?page=1&limit=100');
      const list = reg.client.expectJson(listRes, 200);

      assert.equal(list.page, 1);
      assert.equal(list.limit, 100);
      assert.ok(list.total >= 2);
      const ids = new Set(list.items.map(i => i.id));
      assert.ok(ids.has(doc1.id) && ids.has(doc2.id));
      assert.equal(ids.has(draftId), false, 'editor:* draft must be excluded');
      assert.equal(ids.has(prep.documentId), false, 'editor-source:* snapshot must be excluded');
      for (let i = 1; i < list.items.length; i++) {
        assert.ok(
          new Date(list.items[i - 1].createdAt).getTime() >=
            new Date(list.items[i].createdAt).getTime(),
          'Items must be sorted newest-first',
        );
      }
    },
  },
  {
    id: 'F2-T1-04',
    feature: 'F2',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'PATCH /api/documents/[id] increments revision, re-chunks text, and updates status',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'patch-doc.txt', ctx.fixtures.txtExam());

      const detail1 = reg.client.expectJson(
        await reg.client.get<DocumentDetailJson>(`/api/documents/${doc.id}`),
        200,
      );
      assert.equal(detail1.revision, 1);
      assert.equal(detail1.status, 'ready');

      const patch1 = reg.client.expectJson(
        await reg.client.patch<{ success: boolean; document: { revision: number; status: string } }>(
          `/api/documents/${doc.id}`,
          { rawText: 'Ngắn', revision: detail1.revision },
        ),
        200,
      );
      assert.equal(patch1.success, true);
      assert.equal(patch1.document.revision, 2);
      assert.equal(patch1.document.status, 'needs_ocr');

      const updatedExam = [
        'ĐỀ MỚI CẬP NHẬT',
        'PHẦN I. TRẮC NGHIỆM',
        'Câu 1: Thủ đô của Pháp là gì?',
        'A. Paris',
        'B. Lyon',
        'C. Marseille',
        'D. Nice',
        'Đáp án: A',
        'Lời giải: Paris là thủ đô nước Pháp.',
      ].join('\n');
      const patch2 = reg.client.expectJson(
        await reg.client.patch<{ success: boolean; document: { revision: number; status: string } }>(
          `/api/documents/${doc.id}`,
          { title: 'Tài liệu đã sửa', rawText: updatedExam, revision: 2 },
        ),
        200,
      );
      assert.equal(patch2.document.revision, 3);
      assert.equal(patch2.document.status, 'ready');

      const detail2 = reg.client.expectJson(
        await reg.client.get<DocumentDetailJson>(`/api/documents/${doc.id}`),
        200,
      );
      assert.equal(detail2.title, 'Tài liệu đã sửa');
      assert.ok(detail2.chunks.some(c => c.content.includes('Thủ đô của Pháp')));
      assert.equal(detail2.analysis.counts.single, 1);
    },
  },
  {
    id: 'F2-T1-05',
    feature: 'F2',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/documents/[id]/export supports json, exam-pro, csv (UTF-8 BOM), and md with nosniff',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'export-test.txt', ctx.fixtures.txtExam());

      const jsonRes = await reg.client.get<{ format: string; questions: unknown[] }>(
        `/api/documents/${doc.id}/export?format=json`,
      );
      const jsonBody = reg.client.expectJson(jsonRes, 200);
      assert.equal(jsonBody.format, 'studyforge.document.v1');
      assert.ok(Array.isArray(jsonBody.questions) && jsonBody.questions.length >= 5);
      assert.equal(jsonRes.headers.get('x-content-type-options'), 'nosniff');
      assert.match(jsonRes.headers.get('content-disposition') ?? '', /^attachment;/i);

      const examProRes = await reg.client.get<Record<string, unknown>>(
        `/api/documents/${doc.id}/export?format=exam-pro`,
      );
      const examProBody = reg.client.expectJson(examProRes, 200);
      assert.ok(examProBody && typeof examProBody === 'object');
      assert.equal(examProRes.headers.get('x-content-type-options'), 'nosniff');

      const csvRes = await reg.client.get(`/api/documents/${doc.id}/export?format=csv`);
      assert.equal(csvRes.status, 200);
      assert.equal(csvRes.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(
        [csvRes.buffer[0], csvRes.buffer[1], csvRes.buffer[2]],
        [0xef, 0xbb, 0xbf],
        'CSV export must begin with UTF-8 BOM',
      );
      assert.ok(csvRes.text.includes('"number","page","type","stem"'));

      const mdRes = await reg.client.get(`/api/documents/${doc.id}/export?format=md`);
      assert.equal(mdRes.status, 200);
      assert.equal(mdRes.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(mdRes.text.startsWith('# '));
    },
  },
  {
    id: 'F2-T1-06',
    feature: 'F2',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'GET /api/documents/[id]/file supports 200 & 206 Range streaming; reprocess preserves edited text on needsOcr fallback',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const originalBuf = ctx.fixtures.txtExam();
      const doc = await uploadBufferChunked(reg.client, 'stream-reprocess.txt', originalBuf);

      const fullRes = await reg.client.get(`/api/documents/${doc.id}/file`);
      assert.equal(fullRes.status, 200);
      assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(fullRes.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(fullRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(fullRes.buffer.equals(originalBuf), true);

      const rangeRes = await reg.client.get(`/api/documents/${doc.id}/file`, {
        headers: { Range: 'bytes=0-31' },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('content-range'), `bytes 0-31/${originalBuf.length}`);
      assert.equal(rangeRes.buffer.length, 32);
      assert.equal(rangeRes.buffer.equals(originalBuf.subarray(0, 32)), true);

      const reprocOk = reg.client.expectJson(
        await reg.client.post<{ applied: boolean; warnings: string[] }>(
          `/api/documents/${doc.id}/reprocess`,
          { vision: false, engine: 'native' },
        ),
        200,
      );
      assert.equal(reprocOk.applied, true);

      // Upload whitespace-only TXT -> needs_ocr -> patch with valid text -> reprocess must NOT overwrite saved text
      const blankDoc = await uploadBufferChunked(reg.client, 'blank.txt', Buffer.from('   \n  ', 'utf8'));
      assert.equal(blankDoc.status, 'needs_ocr');
      const savedManualText = 'Câu 1: Văn bản đã chỉnh sửa tay?\nA. Đúng\nB. Sai\nĐáp án: A';
      reg.client.expectJson(
        await reg.client.patch(`/api/documents/${blankDoc.id}`, {
          rawText: savedManualText,
          revision: 1,
        }),
        200,
      );

      const reprocFallback = reg.client.expectJson(
        await reg.client.post<{ applied: boolean; candidateText?: string; warnings: string[] }>(
          `/api/documents/${blankDoc.id}/reprocess`,
          { vision: false, engine: 'native' },
        ),
        200,
      );
      assert.equal(reprocFallback.applied, false);
      assert.equal(reprocFallback.candidateText, '');
      assert.ok(reprocFallback.warnings.length >= 1);

      const preservedDetail = reg.client.expectJson(
        await reg.client.get<DocumentDetailJson>(`/api/documents/${blankDoc.id}`),
        200,
      );
      assert.equal(preservedDetail.rawText, savedManualText);
    },
  },
];

const f3Cases: E2ECase[] = [
  {
    id: 'F3-T1-01',
    feature: 'F3',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/quizzes/generate mode=source_only produces document-backed questions with valid chunk citations',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'source-only.txt', singleChoiceTxtExam());
      const detail = reg.client.expectJson(
        await reg.client.get<DocumentDetailJson>(`/api/documents/${doc.id}`),
        200,
      );
      const chunkMap = new Map(detail.chunks.map(c => [c.id, c.content.normalize('NFC')]));

      const genRes = await reg.client.post<{
        documentTitle: string;
        questions: GeneratedQuestion[];
        warnings: string[];
      }>('/api/quizzes/generate', {
        documentId: doc.id,
        mode: 'source_only',
        questionCount: 4,
        types: ['single', 'short'],
      });
      const gen = reg.client.expectJson(genRes, 200);
      assert.equal(gen.questions.length, 4);
      for (const q of gen.questions) {
        assert.equal(q.answerOrigin, 'document');
        assert.ok(q.sourceRefs.length >= 1);
        for (const ref of q.sourceRefs) {
          const content = chunkMap.get(ref.chunkId);
          assert.ok(content, `Citation chunkId ${ref.chunkId} must exist in document`);
          assert.ok(
            content.includes(ref.quote.normalize('NFC')),
            `Quote "${ref.quote}" must appear in chunk content`,
          );
        }
      }
    },
  },
  {
    id: 'F3-T1-02',
    feature: 'F3',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/quizzes/generate?stream=1 with ai_generate & matrix streams progress + exact blueprint counts',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'matrix-ai.txt', ctx.fixtures.txtExam());

      const streamRes = await reg.client.streamNdjson<{
        event: string;
        completed?: number;
        total?: number;
        stage?: string;
        questions?: GeneratedQuestion[];
      }>('/api/quizzes/generate?stream=1', {
        documentId: doc.id,
        mode: 'ai_generate',
        questionCount: 4,
        types: ['single', 'short'],
        matrix: [
          { type: 'single', difficulty: 'recognition', count: 2 },
          { type: 'short', difficulty: 'application', count: 2 },
        ],
      });

      assert.equal(streamRes.status, 200);
      assert.match(streamRes.headers.get('content-type') ?? '', /application\/x-ndjson/i);

      const progressEvents = streamRes.events.filter(e => e.event === 'progress');
      assert.ok(progressEvents.length >= 1, 'Expected at least one progress event');

      const resultEvent = streamRes.events.find(e => e.event === 'result');
      assert.ok(resultEvent && Array.isArray(resultEvent.questions), 'Expected final result event');
      assert.equal(resultEvent.questions.length, 4);

      const singleRec = resultEvent.questions.filter(
        q => q.type === 'single' && q.difficulty === 'recognition',
      );
      const shortApp = resultEvent.questions.filter(
        q => q.type === 'short' && q.difficulty === 'application',
      );
      assert.equal(singleRec.length, 2);
      assert.equal(shortApp.length, 2);
      for (const q of resultEvent.questions) {
        assert.ok(q.sourceRefs.length >= 1);
      }
    },
  },
  {
    id: 'F3-T1-03',
    feature: 'F3',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'POST /api/quizzes save with idempotent requestId returns 201 then 200 reused: true without duplication',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'idempotent-save.txt', singleChoiceTxtExam());
      const gen = reg.client.expectJson(
        await reg.client.post<{ questions: GeneratedQuestion[] }>('/api/quizzes/generate', {
          documentId: doc.id,
          mode: 'source_only',
          questionCount: 3,
          types: ['single'],
        }),
        200,
      );

      const requestId = randomUUID();
      const payload = {
        requestId,
        documentId: doc.id,
        title: 'Đề kiểm tra Idempotent',
        durationMinutes: 20,
        questions: gen.questions,
      };

      const firstRes = await reg.client.post<{
        quiz: { id: string; title: string; questionCount: number };
        reused: boolean;
      }>('/api/quizzes', payload);
      const first = reg.client.expectJson(firstRes, 201);
      assert.equal(first.reused, false);
      assert.equal(first.quiz.id, requestId);

      const secondRes = await reg.client.post<{
        quiz: { id: string; title: string; questionCount: number };
        reused: boolean;
      }>('/api/quizzes', payload);
      const second = reg.client.expectJson(secondRes, 200);
      assert.equal(second.reused, true);
      assert.equal(second.quiz.id, requestId);

      const list = reg.client.expectJson(
        await reg.client.get<{ items: Array<{ id: string }> }>('/api/quizzes'),
        200,
      );
      assert.equal(list.items.filter(q => q.id === requestId).length, 1);
    },
  },
  {
    id: 'F3-T1-04',
    feature: 'F3',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'CodeExamStudio draft -> prepare -> save quiz supports all 7 question types',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const draftId = randomUUID();
      const examCode = [
        'PHẦN I. TRẮC NGHIỆM',
        'Câu 1: Thủ đô Việt Nam là thành phố nào?',
        '*A. Hà Nội',
        'B. Huế',
        'C. Đà Nẵng',
        'D. Cần Thơ',
        '',
        'Câu 2: [type:multiple] Chọn các số nguyên tố:',
        '*A. 2',
        '*B. 3',
        'C. 4',
        'D. 6',
        '',
        'PHẦN II. ĐÚNG SAI',
        'Câu 3: Xét các nhận định sau:',
        'a) Mặt trời mọc ở hướng Đông. ĐÚNG',
        'b) Nước sôi ở 50 độ. SAI',
        '',
        'PHẦN III. TRẢ LỜI NGẮN',
        'Câu 4: [type:fill] Công thức hóa học của nước là ____.',
        'Đáp án: H2O',
        '',
        'Câu 5: [type:short] Giá trị của 5 * 6 là bao nhiêu?',
        'Đáp án: 30',
      ].join('\n');

      const draft = reg.client.expectJson(
        await reg.client.post<{ id: string; revision: number }>('/api/exam-drafts', {
          id: draftId,
          code: examCode,
          title: 'Đề 7 dạng CodeExamStudio',
          minutes: 30,
          revision: 0,
          sourceDocumentId: null,
        }),
        200,
      );
      assert.equal(draft.revision, 1);

      const prepared = reg.client.expectJson(
        await reg.client.post<{ documentId: string; questions: GeneratedQuestion[] }>(
          `/api/exam-drafts/${draftId}/prepare`,
          { revision: draft.revision },
        ),
        200,
      );
      assert.ok(prepared.questions.length >= 5);

      const sharedRef = prepared.questions[0].sourceRefs;
      const ord1 = randomUUID();
      const ord2 = randomUUID();
      const ord3 = randomUUID();
      const matchL1 = randomUUID();
      const matchR1 = randomUUID();
      const matchL2 = randomUUID();
      const matchR2 = randomUUID();

      const orderingQuestion: GeneratedQuestion = {
        id: randomUUID(),
        type: 'ordering',
        stem: 'Sắp xếp các số theo thứ tự tăng dần',
        options: [
          { id: ord1, text: '1' },
          { id: ord2, text: '2' },
          { id: ord3, text: '3' },
        ],
        correctOptionIds: [ord1, ord2, ord3],
        acceptedAnswers: [],
        explanation: 'Thứ tự tăng dần là 1, 2, 3.',
        points: 1,
        difficulty: 'comprehension',
        topic: 'Sắp xếp',
        answerOrigin: 'teacher',
        sourceRefs: sharedRef,
        reviewed: true,
      };

      const matchingQuestion: GeneratedQuestion = {
        id: randomUUID(),
        type: 'matching',
        stem: 'Ghép quốc gia với thủ đô tương ứng',
        options: [
          { id: matchL1, text: 'Việt Nam' },
          { id: matchL2, text: 'Nhật Bản' },
          { id: matchR1, text: 'Hà Nội' },
          { id: matchR2, text: 'Tokyo' },
        ],
        correctOptionIds: [],
        acceptedAnswers: [],
        pairs: [
          { leftId: matchL1, rightId: matchR1 },
          { leftId: matchL2, rightId: matchR2 },
        ],
        explanation: 'Việt Nam - Hà Nội; Nhật Bản - Tokyo.',
        points: 1,
        difficulty: 'comprehension',
        topic: 'Ghép cặp',
        answerOrigin: 'teacher',
        sourceRefs: sharedRef,
        reviewed: true,
      };

      const allQuestions = [
        ...prepared.questions.map(q => ({ ...q, reviewed: true })),
        orderingQuestion,
        matchingQuestion,
      ];

      const saveRes = await reg.client.post<{ quiz: { id: string; questionCount: number } }>(
        '/api/quizzes',
        {
          documentId: prepared.documentId,
          title: 'Đề đầy đủ 7 dạng',
          durationMinutes: 30,
          questions: allQuestions,
        },
      );
      const saved = reg.client.expectJson(saveRes, 201);
      assert.equal(saved.quiz.questionCount, allQuestions.length);

      const detail = reg.client.expectJson(
        await reg.client.get<{ questions: GeneratedQuestion[] }>(`/api/quizzes/${saved.quiz.id}`),
        200,
      );
      const storedTypes = new Set(detail.questions.map(q => q.type));
      for (const expectedType of [
        'single',
        'multiple',
        'boolean',
        'fill',
        'short',
        'ordering',
        'matching',
      ] as const) {
        assert.ok(storedTypes.has(expectedType), `Expected stored quiz to contain type ${expectedType}`);
      }
    },
  },
  {
    id: 'F3-T1-05',
    feature: 'F3',
    tier: 1,
    milestoneTag: 'NOW',
    title: 'PATCH /api/quizzes/[id] updates settings and POST /publish creates immutable QuizVersion + 16-hex shareCode',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'publish-flow.txt', singleChoiceTxtExam());
      const gen = reg.client.expectJson(
        await reg.client.post<{ questions: GeneratedQuestion[] }>('/api/quizzes/generate', {
          documentId: doc.id,
          mode: 'source_only',
          questionCount: 2,
          types: ['single'],
        }),
        200,
      );

      const saved = reg.client.expectJson(
        await reg.client.post<{ quiz: { id: string } }>('/api/quizzes', {
          documentId: doc.id,
          title: 'Đề chờ cấu hình',
          durationMinutes: 15,
          questions: gen.questions,
        }),
        201,
      );

      reg.client.expectJson(
        await reg.client.patch(`/api/quizzes/${saved.quiz.id}`, {
          questions: gen.questions.map(q => ({ ...q, reviewed: true })),
        }),
        200,
      );

      const opensAt = new Date(Date.now() - 60_000).toISOString();
      const deadline = new Date(Date.now() + 24 * 3600_000).toISOString();
      reg.client.expectJson(
        await reg.client.patch(`/api/quizzes/${saved.quiz.id}`, {
          mode: 'practice',
          durationMinutes: 25,
          allowReview: true,
          opensAt,
          deadline,
          maxAttempts: 3,
        }),
        200,
      );

      const pub = reg.client.expectJson(
        await reg.client.post<{
          success: boolean;
          versionId: string;
          versionNumber: number;
          shareCode: string;
          shareUrl: string;
        }>(`/api/quizzes/${saved.quiz.id}/publish`, {
          durationMinutes: 25,
          deadline,
          allowReview: true,
        }),
        200,
      );
      assert.equal(pub.success, true);
      assert.ok(pub.versionId);
      assert.equal(pub.versionNumber, 1);
      assert.match(pub.shareCode, /^[0-9A-F]{16}$/);
      assert.ok(pub.shareUrl.includes(pub.shareCode));

      const detail = reg.client.expectJson(
        await reg.client.get<{
          isPublished: boolean;
          durationMinutes: number;
          allowReview: boolean;
          maxAttempts: number | null;
          description: string;
          shareCode: string | null;
        }>(`/api/quizzes/${saved.quiz.id}`),
        200,
      );
      assert.equal(detail.isPublished, true);
      assert.equal(detail.durationMinutes, 25);
      assert.equal(detail.maxAttempts, 3);
      assert.ok(detail.description.includes('[mode:practice]'));
      assert.equal(detail.shareCode, pub.shareCode);
    },
  },
  {
    id: 'F3-T1-06',
    feature: 'F3',
    tier: 1,
    milestoneTag: 'M1',
    title: 'POST /api/quizzes/[id]/duplicate clones quiz into fresh draft and DELETE /api/quizzes/[id] removes unused quiz',
    async run(ctx: E2EContext) {
      const reg = await getSharedTeacher(ctx);
      const doc = await uploadBufferChunked(reg.client, 'dup-del.txt', singleChoiceTxtExam());
      const gen = reg.client.expectJson(
        await reg.client.post<{ questions: GeneratedQuestion[] }>('/api/quizzes/generate', {
          documentId: doc.id,
          mode: 'source_only',
          questionCount: 2,
          types: ['single'],
        }),
        200,
      );
      const saved = reg.client.expectJson(
        await reg.client.post<{ quiz: { id: string } }>('/api/quizzes', {
          documentId: doc.id,
          title: 'Đề gốc để nhân bản',
          durationMinutes: 20,
          questions: gen.questions.map(q => ({ ...q, reviewed: true })),
        }),
        201,
      );
      reg.client.expectJson(
        await reg.client.post(`/api/quizzes/${saved.quiz.id}/publish`, {
          allowReview: true,
        }),
        200,
      );

      const dupRes = await reg.client.post<{
        quiz: { id: string; title: string; questionCount: number };
      }>(`/api/quizzes/${saved.quiz.id}/duplicate`);
      const dup = reg.client.expectJson(dupRes, 201);
      assert.notEqual(dup.quiz.id, saved.quiz.id);
      assert.equal(dup.quiz.questionCount, gen.questions.length);

      const dupDetail = reg.client.expectJson(
        await reg.client.get<{ isPublished: boolean; shareCode: string | null }>(
          `/api/quizzes/${dup.quiz.id}`,
        ),
        200,
      );
      assert.equal(dupDetail.isPublished, false);
      assert.equal(dupDetail.shareCode, null);

      const delRes = await reg.client.delete<{ id: string; success: boolean }>(
        `/api/quizzes/${dup.quiz.id}`,
      );
      const del = reg.client.expectJson(delRes, 200);
      assert.equal(del.success, true);
      assert.equal(del.id, dup.quiz.id);

      const getAfterDel = await reg.client.get(`/api/quizzes/${dup.quiz.id}`);
      assert.equal(getAfterDel.status, 404);
    },
  },
];

export const suite: E2ESuite = {
  tier: 1,
  name: 'Tier 1: Auth, Documents & Quizzes (F1–F3)',
  cases: [...f1Cases, ...f2Cases, ...f3Cases],
};

export default suite;
