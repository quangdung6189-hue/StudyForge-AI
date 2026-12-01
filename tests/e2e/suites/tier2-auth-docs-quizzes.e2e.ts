import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { getE2eAuthRateLimit } from '../harness/env';
import type { E2ECase, E2EContext, E2ESuite, HttpClient, RegisteredUser } from '../harness/types';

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

interface ChunkDTO {
  id: string;
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
}

interface DocumentDetailDTO {
  id: string;
  title: string;
  status: string;
  revision: number;
  rawText: string | null;
  chunks: ChunkDTO[];
}

interface QuizQuestionInput {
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
  tags?: string[];
}

async function uploadTxtDocument(
  client: HttpClient,
  ctx: E2EContext,
  filename = 'f2-t2-sample.txt',
  content?: Buffer,
): Promise<DocumentDetailDTO> {
  const bytes = content ?? ctx.fixtures.txtExam();
  const startRes = await client.post<{ uploadId: string; partBytes: number }>(
    '/api/documents/uploads',
    { filename, size: bytes.length },
  );
  const { uploadId } = client.expectJson(startRes, 201);

  const putRes = await client.putBinary<{ receivedBytes: number; nextPart: number }>(
    `/api/documents/uploads/${uploadId}`,
    bytes,
    'application/octet-stream',
    { headers: { 'x-upload-part': '0' } },
  );
  client.expectJson(putRes, 200);

  const completeRes = await client.post<{
    success: boolean;
    documents: Array<{ id: string; status: string }>;
  }>(`/api/documents/uploads/${uploadId}/complete`);
  const completed = client.expectJson(completeRes, 200);
  const docId = completed.documents[0]?.id;
  assert.ok(docId, 'Completed upload must return document id');

  const detailRes = await client.get<DocumentDetailDTO>(`/api/documents/${docId}`);
  return client.expectJson(detailRes, 200);
}

function makeQuote(doc: DocumentDetailDTO): { chunkId: string; quote: string } {
  const chunk = doc.chunks[0];
  assert.ok(chunk, 'Document must have at least one chunk');
  const line =
    chunk.content
      .split('\n')
      .map(s => s.trim())
      .find(s => s.length >= 6) ?? chunk.content.trim().slice(0, 40);
  return { chunkId: chunk.id, quote: line.slice(0, 80) };
}

function buildSingleQuestion(
  doc: DocumentDetailDTO,
  opts?: { reviewed?: boolean; tags?: string[] },
): QuizQuestionInput {
  const optA = randomUUID();
  const optB = randomUUID();
  return {
    id: randomUUID(),
    type: 'single',
    stem: 'Câu hỏi kiểm tra trắc nghiệm chuẩn hóa?',
    options: [
      { id: optA, text: 'Phương án đúng' },
      { id: optB, text: 'Phương án sai' },
    ],
    correctOptionIds: [optA],
    acceptedAnswers: [],
    explanation: 'Giải thích chi tiết dựa trên dữ liệu tài liệu gốc.',
    points: 2,
    difficulty: 'comprehension',
    topic: 'Kiến thức chung',
    answerOrigin: 'teacher',
    sourceRefs: [makeQuote(doc)],
    reviewed: opts?.reviewed ?? true,
    ...(opts?.tags !== undefined ? { tags: opts.tags } : {}),
  };
}

async function saveDraftQuiz(
  client: HttpClient,
  doc: DocumentDetailDTO,
  opts?: { title?: string; reviewed?: boolean; requestId?: string; durationMinutes?: number },
): Promise<{ quizId: string; question: QuizQuestionInput }> {
  const question = buildSingleQuestion(doc, { reviewed: opts?.reviewed ?? true });
  const res = await client.post<{
    quiz: { id: string; title: string; bankId: string; questionCount: number };
    reused: boolean;
  }>('/api/quizzes', {
    ...(opts?.requestId ? { requestId: opts.requestId } : {}),
    documentId: doc.id,
    title: opts?.title ?? 'Đề kiểm tra Tier 2',
    description: '',
    durationMinutes: opts?.durationMinutes ?? 15,
    questions: [question],
  });
  const body = client.expectJson(res, [200, 201]);
  return { quizId: body.quiz.id, question };
}

const cases: E2ECase[] = [
  // ==================== F1: Auth & Account Security ====================
  {
    id: 'F1-T2-01',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Fail-closed unauthenticated access across protected APIs and workspace SSR routes',
    run: async ctx => {
      const anon = ctx.createClient();

      const protectedGets = [
        '/api/auth/profile',
        '/api/documents',
        '/api/exam-drafts',
        '/api/quizzes',
        '/api/bank',
        '/api/classes',
        '/api/assignments',
        '/api/study',
        '/api/history',
      ];
      for (const route of protectedGets) {
        const res = await anon.get<{ error: { code: string; message: string } }>(route);
        const body = anon.expectJson(res, 401);
        assert.equal(body.error.code, 'UNAUTHORIZED', `Expected UNAUTHORIZED for GET ${route}`);
      }

      const protectedPosts = [
        { path: '/api/auth/resend-verification', body: {} },
        { path: '/api/documents/uploads', body: { filename: 'a.txt', size: 10 } },
        { path: '/api/quizzes', body: {} },
        { path: '/api/attempts/start', body: { shareCode: 'ABCDEF' } },
        { path: '/api/classes', body: { name: 'Lop 10A' } },
        { path: '/api/study/decks', body: { source: 'document', documentId: randomUUID() } },
        { path: '/api/assistant', body: { messages: [{ role: 'user', content: 'Hi' }] } },
      ];
      for (const item of protectedPosts) {
        const res = await anon.post<{ error: { code: string; message: string } }>(item.path, item.body);
        const body = anon.expectJson(res, 401);
        assert.equal(body.error.code, 'UNAUTHORIZED', `Expected UNAUTHORIZED for POST ${item.path}`);
      }

      const workspaceRoutes = [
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
      for (const pagePath of workspaceRoutes) {
        const res = await anon.get(pagePath, { redirect: 'manual' });
        assert.ok(
          res.status >= 300 && res.status < 400,
          `Expected redirect on unauthenticated SSR ${pagePath}, got ${res.status}`,
        );
        const location = res.headers.get('location') ?? '';
        assert.ok(
          location.includes('/sign-in'),
          `Expected redirect to /sign-in for ${pagePath}, got location="${location}"`,
        );
      }
    },
  },

  {
    id: 'F1-T2-02',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Registration rejects <12 char password, >72 UTF-8 byte password, duplicate email, and admin role',
    run: async ctx => {
      const client = ctx.createClient();
      const ts = Date.now();

      // 1. Short password (<12 chars)
      const shortRes = await client.post<{ error: { code: string } }>('/api/auth/register', {
        email: `short-${ts}@studyforge.test`,
        password: 'ShortPass1!',
        name: 'Short Pass',
        role: 'student',
      });
      assert.equal(client.expectJson(shortRes, 400).error.code, 'INVALID_INPUT');

      // 2. Multi-byte UTF-8 password <= 72 chars but > 72 UTF-8 bytes (40 * 2 bytes = 80 bytes)
      const multibyteRes = await client.post<{ error: { code: string } }>('/api/auth/register', {
        email: `utf8-${ts}@studyforge.test`,
        password: 'á'.repeat(40),
        name: 'Utf8 Pass',
        role: 'student',
      });
      assert.equal(client.expectJson(multibyteRes, 400).error.code, 'INVALID_INPUT');

      // 3. Disallowed role 'admin'
      const adminRes = await client.post<{ error: { code: string } }>('/api/auth/register', {
        email: `admin-${ts}@studyforge.test`,
        password: 'ValidStrongPassword123!',
        name: 'Admin Attempt',
        role: 'admin',
      });
      assert.equal(client.expectJson(adminRes, 400).error.code, 'INVALID_INPUT');

      // 4. Duplicate email (case-insensitive normalization)
      const existing = await getSharedUser(ctx, 'student-a', 'student');
      const dupRes = await client.post<{ error: { code: string } }>('/api/auth/register', {
        email: existing.user.email.toUpperCase(),
        password: 'ValidStrongPassword123!',
        name: 'Duplicate User',
        role: 'student',
      });
      assert.equal(client.expectJson(dupRes, 409).error.code, 'EMAIL_EXISTS');
    },
  },

  {
    id: 'F1-T2-03',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Login brute-force triggers 429 RATE_LIMITED with Retry-After and ignores spoofed x-forwarded-for',
    run: async ctx => {
      // Use a dedicated fresh email so we only hit the per-(ip,email) bucket (limit=20)
      // and leave the global IP bucket well within limit for other tests.
      const targetEmail = `ratelimit-f1t203-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@studyforge.test`;
      const client = ctx.createClient();

      const limit = getE2eAuthRateLimit();
      let hit429 = false;
      for (let i = 0; i < limit + 5; i++) {
        const res = await client.post<{ error: { code: string } }>('/api/auth/login', {
          email: targetEmail,
          password: `WrongPassword!${i}`,
        });
        if (res.status === 429) {
          const body = client.expectJson(res, 429);
          assert.equal(body.error.code, 'RATE_LIMITED');
          const retryAfter = Number(res.headers.get('retry-after'));
          assert.ok(Number.isFinite(retryAfter) && retryAfter > 0, 'Expected positive Retry-After header');
          hit429 = true;
          break;
        }
        assert.equal(res.status, 401, `Expected 401 before rate limit, got ${res.status}`);
      }
      assert.ok(hit429, 'Expected 429 RATE_LIMITED after exceeding AUTH_RATE_LIMIT_PER_15_MIN');

      // Spoofing x-forwarded-for must NOT bypass the rate limit
      const spoofed = await client.post<{ error: { code: string } }>(
        '/api/auth/login',
        { email: targetEmail, password: 'WrongPasswordSpoof!' },
        { headers: { 'x-forwarded-for': '203.0.113.77' } },
      );
      assert.equal(client.expectJson(spoofed, 429).error.code, 'RATE_LIMITED');
    },
  },

  {
    id: 'F1-T2-04',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Forgot-password returns identical generic 200 for unregistered email without generating mail token',
    run: async ctx => {
      const reg = await getSharedUser(ctx, 'student-a', 'student');
      const unknownEmail = `nobody-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@studyforge.test`;
      const anon = ctx.createClient();

      const knownRes = await anon.post<{ success: boolean; message: string }>(
        '/api/auth/forgot-password',
        { email: reg.user.email },
      );
      const knownBody = anon.expectJson(knownRes, 200);

      const unknownRes = await anon.post<{ success: boolean; message: string }>(
        '/api/auth/forgot-password',
        { email: unknownEmail },
      );
      const unknownBody = anon.expectJson(unknownRes, 200);

      assert.equal(unknownBody.success, true);
      assert.equal(unknownBody.message, knownBody.message, 'Anti-enumeration message must match');

      const unknownMails = await ctx.readMailTokens(unknownEmail);
      assert.equal(unknownMails.length, 0, 'No reset token mail may be created for unregistered email');

      const knownMails = (await ctx.readMailTokens(reg.user.email)).filter(m =>
        m.subject.toLowerCase().includes('mật khẩu') || (m.url ?? '').includes('reset'),
      );
      assert.ok(knownMails.length >= 1, 'Registered email should receive reset mail artifact');
    },
  },

  {
    id: 'F1-T2-05',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Replaying used or invalid verify-email and reset-password tokens fails cleanly',
    run: async ctx => {
      const reg = await ctx.registerUser({ role: 'student' });

      // 1. Verify email once, then replay the same token
      const verifyMails = await ctx.readMailTokens(reg.user.email);
      const verifyToken = verifyMails.find(m => m.token)?.token;
      assert.ok(verifyToken, 'Expected initial verification mail token');

      const verifyOk = await reg.client.post<{ success: boolean; emailVerifiedAt: string | null }>(
        '/api/auth/verify-email',
        { token: verifyToken },
      );
      const verifiedBody = reg.client.expectJson(verifyOk, 200);
      assert.ok(verifiedBody.emailVerifiedAt, 'emailVerifiedAt must be populated');

      const verifyReplay = await reg.client.post<{ error: { code: string } }>(
        '/api/auth/verify-email',
        { token: verifyToken },
      );
      assert.ok([400, 404, 410].includes(verifyReplay.status), `Replay must fail, got ${verifyReplay.status}`);

      // Malformed token rejected
      const badVerify = await reg.client.post<{ error: { code: string } }>(
        '/api/auth/verify-email',
        { token: 'not-64-hex' },
      );
      assert.equal(reg.client.expectJson(badVerify, 400).error.code, 'INVALID_INPUT');

      // 2. Forgot password -> reset password once -> replay token fails + old session invalidated
      const anon = ctx.createClient();
      anon.expectJson(await anon.post('/api/auth/forgot-password', { email: reg.user.email }), 200);
      const allMails = await ctx.readMailTokens(reg.user.email);
      const resetToken = allMails[allMails.length - 1]?.token;
      assert.ok(resetToken && resetToken !== verifyToken, 'Expected fresh reset token');

      const newPassword = 'ResetStrongPassword!2026';
      const resetOk = await anon.post<{ success: boolean }>('/api/auth/reset-password', {
        token: resetToken,
        password: newPassword,
      });
      assert.equal(anon.expectJson(resetOk, 200).success, true);

      // Old session cookie must now be invalidated
      const oldMe = await reg.client.get<{ authenticated: boolean }>('/api/auth/me');
      assert.equal(reg.client.expectJson(oldMe, 200).authenticated, false);

      // Replay reset token must fail and password must NOT change
      const resetReplay = await anon.post<{ error: { code: string } }>('/api/auth/reset-password', {
        token: resetToken,
        password: 'AnotherPassword!2026',
      });
      assert.ok([400, 404, 410].includes(resetReplay.status));

      const loginNew = await anon.post<{ success: boolean }>('/api/auth/login', {
        email: reg.user.email,
        password: newPassword,
      });
      assert.equal(anon.expectJson(loginNew, 200).success, true);
    },
  },

  {
    id: 'F1-T2-06',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Google OAuth callback with missing/invalid state redirects to /sign-in?google_error without creating a session',
    run: async ctx => {
      const anon = ctx.createClient();
      const res = await anon.get('/api/auth/google/callback?state=tampered_state&code=fake_code', {
        redirect: 'manual',
      });
      assert.ok(
        [302, 303, 307].includes(res.status),
        `Expected 3xx redirect from Google callback, got ${res.status}`,
      );
      const location = res.headers.get('location') ?? '';
      assert.ok(location.includes('/sign-in'), `Expected /sign-in redirect, got ${location}`);
      assert.ok(
        location.includes('google_error=invalid_state') || location.includes('google_error=not_configured'),
        `Expected google_error query param, got ${location}`,
      );
      assert.equal(anon.getCookie('studyforge_session'), undefined, 'Must not set session cookie');

      const me = anon.expectJson(await anon.get<{ authenticated: boolean; user: unknown }>('/api/auth/me'), 200);
      assert.equal(me.authenticated, false);
      assert.equal(me.user, null);
    },
  },

  {
    id: 'F1-T2-07',
    feature: 'F1',
    tier: 2,
    milestoneTag: 'M3',
    title: 'Legacy /animate-test surface is removed and returns 404 after M3 hygiene',
    run: async ctx => {
      const client = ctx.createClient();
      const res = await client.get('/animate-test', { redirect: 'manual' });
      assert.equal(res.status, 404, `Expected /animate-test to return 404 after M3 cleanup, got ${res.status}`);
    },
  },

  // ==================== F2: Documents & Extraction ====================
  {
    id: 'F2-T2-01',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'M1',
    title: 'Document IDOR returns 404 for other user and invalid UUID params return 400 INVALID_INPUT',
    run: async ctx => {
      const userA = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const userB = await getSharedUser(ctx, 'teacher-b', 'teacher');
      const docA = await uploadTxtDocument(userA.client, ctx, 'owner-doc.txt');

      const idorPaths: Array<{ method: 'GET' | 'PATCH' | 'DELETE' | 'POST'; path: string; body?: unknown }> = [
        { method: 'GET', path: `/api/documents/${docA.id}` },
        { method: 'PATCH', path: `/api/documents/${docA.id}`, body: { title: 'Hijack' } },
        { method: 'DELETE', path: `/api/documents/${docA.id}` },
        { method: 'GET', path: `/api/documents/${docA.id}/analysis` },
        { method: 'GET', path: `/api/documents/${docA.id}/export?format=json` },
        { method: 'GET', path: `/api/documents/${docA.id}/file` },
        { method: 'GET', path: `/api/documents/${docA.id}/media` },
        { method: 'POST', path: `/api/documents/${docA.id}/reprocess`, body: { vision: false, engine: 'native' } },
      ];

      for (const reqSpec of idorPaths) {
        const res =
          reqSpec.method === 'GET'
            ? await userB.client.get(reqSpec.path)
            : reqSpec.method === 'PATCH'
              ? await userB.client.patch(reqSpec.path, reqSpec.body)
              : reqSpec.method === 'DELETE'
                ? await userB.client.delete(reqSpec.path)
                : await userB.client.post(reqSpec.path, reqSpec.body);
        assert.equal(res.status, 404, `Expected 404 IDOR for ${reqSpec.method} ${reqSpec.path}, got ${res.status}`);
      }

      // Invalid UUID must return 400 INVALID_INPUT (M1 parseUuidParam)
      const invalidPaths = [
        '/api/documents/not-a-uuid',
        '/api/documents/not-a-uuid/analysis',
        '/api/documents/not-a-uuid/export?format=json',
      ];
      for (const p of invalidPaths) {
        const res = await userA.client.get<{ error: { code: string } }>(p);
        assert.equal(userA.client.expectJson(res, 400).error.code, 'INVALID_INPUT');
      }
    },
  },

  {
    id: 'F2-T2-02',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'M2',
    title: 'Magic-byte validation rejects fake .pdf/.docx/.png/.jpg executables with 400',
    run: async ctx => {
      const user = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const exeBytes = ctx.fixtures.fakePdfExe();

      for (const fakeName of ['malware.pdf', 'malware.docx', 'malware.png', 'malware.jpg']) {
        const startRes = await user.client.post<{ uploadId: string }>('/api/documents/uploads', {
          filename: fakeName,
          size: exeBytes.length,
        });
        const { uploadId } = user.client.expectJson(startRes, 201);
        user.client.expectJson(
          await user.client.putBinary(`/api/documents/uploads/${uploadId}`, exeBytes, 'application/octet-stream', {
            headers: { 'x-upload-part': '0' },
          }),
          200,
        );
        const completeRes = await user.client.post<{ error: { code: string } }>(
          `/api/documents/uploads/${uploadId}/complete`,
        );
        const err = user.client.expectJson(completeRes, 400);
        assert.ok(
          err.error.code === 'INVALID_FILE_TYPE' || err.error.code === 'INVALID_INPUT',
          `Expected INVALID_FILE_TYPE or INVALID_INPUT for ${fakeName}, got ${err.error.code}`,
        );
      }
    },
  },

  {
    id: 'F2-T2-03',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Chunked upload boundary failures: >25MB, part >1MB, out-of-order, checksum mismatch, incomplete, cancel',
    run: async ctx => {
      const user = await getSharedUser(ctx, 'teacher-a', 'teacher');

      // 1. Size > 25MB -> 400
      const tooBig = await user.client.post<{ error: { code: string } }>('/api/documents/uploads', {
        filename: 'huge.txt',
        size: 25 * 1024 * 1024 + 1,
      });
      assert.equal(user.client.expectJson(tooBig, 400).error.code, 'INVALID_INPUT');

      // 2. Unsupported extension -> 400 INVALID_FILE_TYPE
      const badExt = await user.client.post<{ error: { code: string } }>('/api/documents/uploads', {
        filename: 'script.exe',
        size: 128,
      });
      assert.equal(user.client.expectJson(badExt, 400).error.code, 'INVALID_FILE_TYPE');

      // 3. Valid upload session for part boundary checks (size = 100 bytes)
      const startRes = await user.client.post<{ uploadId: string }>('/api/documents/uploads', {
        filename: 'parts-test.txt',
        size: 100,
      });
      const { uploadId } = user.client.expectJson(startRes, 201);

      // Part > 1MB -> 413 FILE_TOO_LARGE
      const overPart = await user.client.putBinary<{ error: { code: string } }>(
        `/api/documents/uploads/${uploadId}`,
        Buffer.alloc(1024 * 1024 + 1, 65),
        'application/octet-stream',
        { headers: { 'x-upload-part': '0' } },
      );
      assert.equal(overPart.status, 413);

      // Out-of-order part 1 before 0 -> 409 PART_ORDER
      const outOfOrder = await user.client.putBinary<{ error: { code: string } }>(
        `/api/documents/uploads/${uploadId}`,
        Buffer.alloc(100, 65),
        'application/octet-stream',
        { headers: { 'x-upload-part': '1' } },
      );
      assert.equal(user.client.expectJson(outOfOrder, 409).error.code, 'PART_ORDER');

      // Complete before any bytes uploaded -> 409 UPLOAD_INCOMPLETE
      const incompleteEarly = await user.client.post<{ error: { code: string } }>(
        `/api/documents/uploads/${uploadId}/complete`,
      );
      assert.equal(user.client.expectJson(incompleteEarly, 409).error.code, 'UPLOAD_INCOMPLETE');

      // Upload part 0 with 100 bytes, then retry part 0 with different bytes -> 409 PART_CONFLICT
      const part0A = Buffer.alloc(100, 65);
      user.client.expectJson(
        await user.client.putBinary(`/api/documents/uploads/${uploadId}`, part0A, 'application/octet-stream', {
          headers: { 'x-upload-part': '0' },
        }),
        200,
      );
      const part0B = Buffer.alloc(100, 66);
      const mismatchRetry = await user.client.putBinary<{ error: { code: string } }>(
        `/api/documents/uploads/${uploadId}`,
        part0B,
        'application/octet-stream',
        { headers: { 'x-upload-part': '0' } },
      );
      assert.equal(user.client.expectJson(mismatchRetry, 409).error.code, 'PART_CONFLICT');

      // Cancel upload -> 204, subsequent complete -> 404
      const delRes = await user.client.delete(`/api/documents/uploads/${uploadId}`);
      assert.equal(delRes.status, 204);

      const afterCancel = await user.client.post<{ error: { code: string } }>(
        `/api/documents/uploads/${uploadId}/complete`,
      );
      assert.equal(user.client.expectJson(afterCancel, 404).error.code, 'NOT_FOUND');
    },
  },

  {
    id: 'F2-T2-04',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Optimistic concurrency lock rejects stale document revision with 409 CONFLICT',
    run: async ctx => {
      const user = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const doc = await uploadTxtDocument(user.client, ctx, 'optimistic-lock.txt');
      const rev1 = doc.revision;

      const patch1 = await user.client.patch<{ success: boolean; document: { revision: number } }>(
        `/api/documents/${doc.id}`,
        {
          rawText: 'Câu 1: Nội dung mới lần 1?\nA. Đúng\nB. Sai\nĐáp án: A',
          revision: rev1,
        },
      );
      const p1Body = user.client.expectJson(patch1, 200);
      assert.equal(p1Body.document.revision, rev1 + 1);

      // Attempt update with stale rev1 -> 409 CONFLICT
      const stalePatch = await user.client.patch<{ error: { code: string } }>(
        `/api/documents/${doc.id}`,
        {
          rawText: 'Câu 1: Ghi đè cũ không được phép?\nA. Không\nB. Có\nĐáp án: A',
          revision: rev1,
        },
      );
      assert.equal(user.client.expectJson(stalePatch, 409).error.code, 'CONFLICT');

      const latest = user.client.expectJson(
        await user.client.get<DocumentDetailDTO>(`/api/documents/${doc.id}`),
        200,
      );
      assert.equal(latest.revision, rev1 + 1);
      assert.ok(latest.rawText?.includes('Nội dung mới lần 1'));
    },
  },

  {
    id: 'F2-T2-05',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Document deletion succeeds without attempts, blocks with 409 when quiz has attempts or editor-source',
    run: async ctx => {
      const teacher = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const student = await getSharedUser(ctx, 'student-a', 'student');

      // 1. Unused document deletes cleanly
      const unusedDoc = await uploadTxtDocument(teacher.client, ctx, 'unused-doc.txt');
      const delOk = teacher.client.expectJson(
        await teacher.client.delete<{ id: string; success: boolean }>(`/api/documents/${unusedDoc.id}`),
        200,
      );
      assert.equal(delOk.success, true);

      // 2. Document with a published quiz that has a student attempt -> 409 CONFLICT
      const usedDoc = await uploadTxtDocument(teacher.client, ctx, 'used-doc.txt');
      const { quizId } = await saveDraftQuiz(teacher.client, usedDoc, { reviewed: true });
      const pub = teacher.client.expectJson(
        await teacher.client.post<{ shareCode: string }>(`/api/quizzes/${quizId}/publish`, {
          durationMinutes: 15,
          allowReview: true,
        }),
        200,
      );
      const startAttempt = student.client.expectJson(
        await student.client.post<{ attemptId: string }>('/api/attempts/start', {
          shareCode: pub.shareCode,
        }),
        200,
      );
      assert.ok(startAttempt.attemptId);

      const delUsed = await teacher.client.delete<{ error: { code: string } }>(`/api/documents/${usedDoc.id}`);
      assert.equal(teacher.client.expectJson(delUsed, 409).error.code, 'CONFLICT');

      // 3. Editor-source document created via /api/code-exam cannot be deleted directly -> 409 CONFLICT
      const codeRes = await teacher.client.post<{ quiz: { id: string } }>('/api/code-exam', {
        title: 'Đề code exam bảo vệ',
        durationMinutes: 20,
        code: 'Câu 1: 1 + 1 = ?\nA. 2\nB. 3\nC. 4\nD. 5\nĐáp án: A',
      });
      const codeQuiz = teacher.client.expectJson(codeRes, 201);
      const quizDetail = teacher.client.expectJson(
        await teacher.client.get<{ documentId: string }>(`/api/quizzes/${codeQuiz.quiz.id}`),
        200,
      );
      const delEditor = await teacher.client.delete<{ error: { code: string } }>(
        `/api/documents/${quizDetail.documentId}`,
      );
      assert.equal(teacher.client.expectJson(delEditor, 409).error.code, 'CONFLICT');
    },
  },

  {
    id: 'F2-T2-06',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'M2',
    title: 'Malformed CFBF binary (raw & embedded OLE) and ZIP-bomb DOCX fail safely without OOM/500',
    run: async ctx => {
      const user = await getSharedUser(ctx, 'teacher-a', 'teacher');

      // 1. ZIP-bomb DOCX rejected cleanly (400/422)
      const bomb = ctx.fixtures.zipBombDocx();
      const s1 = user.client.expectJson(
        await user.client.post<{ uploadId: string }>('/api/documents/uploads', {
          filename: 'bomb.docx',
          size: bomb.length,
        }),
        201,
      );
      user.client.expectJson(
        await user.client.putBinary(`/api/documents/uploads/${s1.uploadId}`, bomb, 'application/octet-stream', {
          headers: { 'x-upload-part': '0' },
        }),
        200,
      );
      const bombComplete = await user.client.post<{ error: { code: string } }>(
        `/api/documents/uploads/${s1.uploadId}/complete`,
      );
      assert.ok(
        [400, 422].includes(bombComplete.status),
        `ZIP bomb must return clean 400/422, got ${bombComplete.status}: ${bombComplete.text}`,
      );

      // 2. Malformed CFBF inside a .docx/.doc upload never hangs or crashes with 500
      const cfbf = ctx.fixtures.malformedCfbf();
      const s2 = user.client.expectJson(
        await user.client.post<{ uploadId: string }>('/api/documents/uploads', {
          filename: 'malformed.docx',
          size: cfbf.length,
        }),
        201,
      );
      user.client.expectJson(
        await user.client.putBinary(`/api/documents/uploads/${s2.uploadId}`, cfbf, 'application/octet-stream', {
          headers: { 'x-upload-part': '0' },
        }),
        200,
      );
      const cfbfComplete = await user.client.post<{ error: { code: string } }>(
        `/api/documents/uploads/${s2.uploadId}/complete`,
      );
      assert.ok(
        [400, 422].includes(cfbfComplete.status),
        `Malformed CFBF must fail cleanly with 400/422, got ${cfbfComplete.status}`,
      );

      // 3. Valid PK-ZIP .docx embedding malformed CFBF inside word/embeddings/oleObject1.bin
      // exercises M2's CFBF/MTEF parser bounds even after magic-byte validation passes.
      const oleZip = new JSZip();
      oleZip.file(
        '[Content_Types].xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      );
      oleZip.file(
        '_rels/.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      );
      oleZip.file(
        'word/_rels/document.xml.rels',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/></Relationships>`,
      );
      oleZip.file(
        'word/document.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:o="urn:schemas-microsoft-com:office:office"><w:body><w:p><w:r><w:t>Câu 1: Kiểm tra công thức OLE?</w:t></w:r><w:object><o:OLEObject ProgID="Equation.3" r:id="rId1"/></w:object></w:p><w:p><w:r><w:t>A. Đúng</w:t></w:r></w:p><w:p><w:r><w:t>B. Sai</w:t></w:r></w:p><w:p><w:r><w:t>Đáp án: A</w:t></w:r></w:p></w:body></w:document>`,
      );
      oleZip.file('word/embeddings/oleObject1.bin', cfbf);
      const oleDocx = await oleZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

      const s3 = user.client.expectJson(
        await user.client.post<{ uploadId: string }>('/api/documents/uploads', {
          filename: 'embedded-malformed-cfbf.docx',
          size: oleDocx.length,
        }),
        201,
      );
      user.client.expectJson(
        await user.client.putBinary(`/api/documents/uploads/${s3.uploadId}`, oleDocx, 'application/octet-stream', {
          headers: { 'x-upload-part': '0' },
        }),
        200,
      );
      const oleComplete = await user.client.post<{ error?: { code: string } }>(
        `/api/documents/uploads/${s3.uploadId}/complete`,
      );
      assert.ok(
        [200, 400, 422].includes(oleComplete.status),
        `DOCX with malformed embedded CFBF OLE must not hang or 500, got ${oleComplete.status}`,
      );
    },
  },

  {
    id: 'F2-T2-07',
    feature: 'F2',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'CSV export neutralizes formula injection prefixes (=, +, -, @)',
    run: async ctx => {
      const user = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const formulaExam = Buffer.from(
        [
          'ĐỀ KIỂM TRA CSV FORMULA',
          '',
          'Câu 1: Biểu thức cộng là gì?',
          'A. +1+1',
          'B. Bình thường',
          'Đáp án: A',
          'Lời giải: =CMD("calc")',
          '',
          'Câu 2: Biểu thức trừ là gì?',
          'A. Bình thường',
          'B. -2+3',
          'Đáp án: B',
          'Lời giải: @SUM(A1:A2)',
        ].join('\n'),
        'utf8',
      );
      const doc = await uploadTxtDocument(user.client, ctx, 'csv-formula.txt', formulaExam);
      const csvRes = await user.client.get(`/api/documents/${doc.id}/export?format=csv`);
      assert.equal(csvRes.status, 200);
      assert.equal(csvRes.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(csvRes.text.includes("'=CMD"), 'Explanation starting with = must be prefixed with single quote');
      assert.ok(csvRes.text.includes("'+1+1"), 'Answer starting with + must be prefixed with single quote');
      assert.ok(csvRes.text.includes("'-2+3"), 'Answer starting with - must be prefixed with single quote');
      assert.ok(csvRes.text.includes("'@SUM"), 'Explanation starting with @ must be prefixed with single quote');
    },
  },

  // ==================== F3: Quizzes, Generation & Authoring ====================
  {
    id: 'F3-T2-01',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Publishing a quiz with any unreviewed question is rejected with 409 CONFLICT',
    run: async ctx => {
      const teacher = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const doc = await uploadTxtDocument(teacher.client, ctx, 'f3-unreviewed.txt');
      const { quizId } = await saveDraftQuiz(teacher.client, doc, { reviewed: false });

      const pubRes = await teacher.client.post<{ error: { code: string } }>(
        `/api/quizzes/${quizId}/publish`,
        { durationMinutes: 15, allowReview: true },
      );
      assert.equal(teacher.client.expectJson(pubRes, 409).error.code, 'CONFLICT');
    },
  },

  {
    id: 'F3-T2-02',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Quiz save and question PATCH reject fabricated/non-matching sourceRefs citations',
    run: async ctx => {
      const teacher = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const doc = await uploadTxtDocument(teacher.client, ctx, 'f3-citation.txt');

      const badQuestion = buildSingleQuestion(doc, { reviewed: true });
      badQuestion.sourceRefs = [
        { chunkId: doc.chunks[0].id, quote: 'THIS_QUOTE_DOES_NOT_EXIST_ANYWHERE_IN_DOCUMENT_999' },
      ];

      const saveRes = await teacher.client.post<{ error: { code: string } }>('/api/quizzes', {
        documentId: doc.id,
        title: 'Bad Citation Quiz',
        durationMinutes: 15,
        questions: [badQuestion],
      });
      const saveErr = teacher.client.expectJson(saveRes, [400, 409]);
      assert.equal(saveErr.error.code, 'INVALID_CITATION');

      // Also verify PATCH questions on valid draft rejects fabricated chunkId
      const { quizId } = await saveDraftQuiz(teacher.client, doc, { reviewed: true });
      const badChunkQuestion = buildSingleQuestion(doc, { reviewed: true });
      badChunkQuestion.sourceRefs = [{ chunkId: randomUUID(), quote: 'Phương trình' }];

      const patchRes = await teacher.client.patch<{ error: { code: string } }>(
        `/api/quizzes/${quizId}`,
        { questions: [badChunkQuestion] },
      );
      assert.ok([400, 409, 500].includes(patchRes.status));
      // Wait: if assertCitations throws plain Error without code, it shouldn't pass silently
      assert.notEqual(patchRes.status, 200, 'Fabricated chunkId must never be saved');
    },
  },

  {
    id: 'F3-T2-03',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Editing questions on published quiz returns 409 while settings updates preserve QuizVersion snapshot',
    run: async ctx => {
      const teacher = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const student = await getSharedUser(ctx, 'student-a', 'student');
      const doc = await uploadTxtDocument(teacher.client, ctx, 'f3-immutable.txt');
      const { quizId } = await saveDraftQuiz(teacher.client, doc, {
        title: 'Original Snapshot Title',
        reviewed: true,
      });

      const pub = teacher.client.expectJson(
        await teacher.client.post<{ shareCode: string }>(`/api/quizzes/${quizId}/publish`, {
          durationMinutes: 20,
          allowReview: true,
        }),
        200,
      );

      // Attempting to replace questions on published quiz -> 409 CONFLICT
      const newQ = buildSingleQuestion(doc, { reviewed: true });
      const patchQuestions = await teacher.client.patch<{ error: { code: string } }>(
        `/api/quizzes/${quizId}`,
        { questions: [newQ] },
      );
      assert.equal(teacher.client.expectJson(patchQuestions, 409).error.code, 'CONFLICT');

      // Updating settings on published quiz succeeds without mutating published questions
      const patchSettings = teacher.client.expectJson(
        await teacher.client.patch<{ success: boolean }>(`/api/quizzes/${quizId}`, {
          title: 'Updated Live Quiz Title',
          durationMinutes: 45,
          maxAttempts: 2,
        }),
        200,
      );
      assert.equal(patchSettings.success, true);

      const attempt = student.client.expectJson(
        await student.client.post<{
          quizTitle: string;
          durationMinutes: number;
          maxAttempts: number | null;
          questions: Array<{ stem: string }>;
        }>('/api/attempts/start', { shareCode: pub.shareCode }),
        200,
      );
      assert.equal(attempt.quizTitle, 'Updated Live Quiz Title');
      assert.equal(attempt.durationMinutes, 45);
      assert.equal(attempt.maxAttempts, 2);
      assert.equal(attempt.questions[0]?.stem, 'Câu hỏi kiểm tra trắc nghiệm chuẩn hóa?');
    },
  },

  {
    id: 'F3-T2-04',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'M1',
    title: 'RBAC blocks student role from publish/delete/duplicate (403) and non-owner gets 404',
    run: async ctx => {
      const teacherA = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const teacherB = await getSharedUser(ctx, 'teacher-b', 'teacher');
      const student = await getSharedUser(ctx, 'student-a', 'student');

      const docStudent = await uploadTxtDocument(student.client, ctx, 'student-doc.txt');
      const { quizId: studentQuizId } = await saveDraftQuiz(student.client, docStudent, { reviewed: true });

      const docTeacherA = await uploadTxtDocument(teacherA.client, ctx, 'teacherA-doc.txt');
      const { quizId: teacherQuizId } = await saveDraftQuiz(teacherA.client, docTeacherA, { reviewed: true });

      // Student calling teacher-only actions on own draft -> 403 FORBIDDEN
      const sPub = await student.client.post<{ error: { code: string } }>(
        `/api/quizzes/${studentQuizId}/publish`,
        { durationMinutes: 15, allowReview: true },
      );
      assert.equal(student.client.expectJson(sPub, 403).error.code, 'FORBIDDEN');

      const sDup = await student.client.post<{ error: { code: string } }>(
        `/api/quizzes/${studentQuizId}/duplicate`,
      );
      assert.equal(student.client.expectJson(sDup, 403).error.code, 'FORBIDDEN');

      const sDel = await student.client.delete<{ error: { code: string } }>(
        `/api/quizzes/${studentQuizId}`,
      );
      assert.equal(student.client.expectJson(sDel, 403).error.code, 'FORBIDDEN');

      // Non-owner teacherB calling actions on teacherA's quiz -> 404 NOT_FOUND
      assert.equal((await teacherB.client.post(`/api/quizzes/${teacherQuizId}/publish`, { allowReview: true })).status, 404);
      assert.equal((await teacherB.client.post(`/api/quizzes/${teacherQuizId}/duplicate`)).status, 404);
      assert.equal((await teacherB.client.delete(`/api/quizzes/${teacherQuizId}`)).status, 404);
    },
  },

  {
    id: 'F3-T2-05',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'M1',
    title: 'Quiz validation rejects invalid count, matrix, distribution, not-ready doc, invalid deadline, and malformed questions',
    run: async ctx => {
      const teacher = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const doc = await uploadTxtDocument(teacher.client, ctx, 'f3-validation.txt');

      // 1. QuizGenerateSchema invalid inputs
      const badGenPayloads = [
        { documentId: doc.id, mode: 'ai_generate', questionCount: 0, types: ['single'] },
        { documentId: doc.id, mode: 'ai_generate', questionCount: 101, types: ['single'] },
        {
          documentId: doc.id,
          mode: 'ai_generate',
          questionCount: 5,
          types: ['single'],
          difficultyDistribution: { recognition: 50, comprehension: 40, application: 20 },
        },
        {
          documentId: doc.id,
          mode: 'ai_generate',
          questionCount: 5,
          types: ['single'],
          matrix: [{ type: 'single', difficulty: 'recognition', count: 3 }],
        },
      ];
      for (const payload of badGenPayloads) {
        const res = await teacher.client.post<{ error: { code: string } }>('/api/quizzes/generate', payload);
        assert.equal(teacher.client.expectJson(res, 400).error.code, 'INVALID_INPUT');
      }

      // 2. Document status !== 'ready' (set to needs_ocr via short rawText PATCH) -> 409 DOCUMENT_NOT_READY
      const shortDoc = await uploadTxtDocument(teacher.client, ctx, 'short-needs-ocr.txt');
      teacher.client.expectJson(
        await teacher.client.patch(`/api/documents/${shortDoc.id}`, { rawText: 'ngắn', revision: shortDoc.revision }),
        200,
      );
      const notReadyRes = await teacher.client.post<{ error: { code: string } }>('/api/quizzes/generate', {
        documentId: shortDoc.id,
        mode: 'ai_generate',
        questionCount: 1,
        types: ['single'],
      });
      assert.equal(teacher.client.expectJson(notReadyRes, 409).error.code, 'DOCUMENT_NOT_READY');

      // 3. PATCH /api/quizzes/[id] invalid ISO deadline -> 400 INVALID_INPUT (never 500)
      const { quizId } = await saveDraftQuiz(teacher.client, doc, { reviewed: true });
      const badDeadline = await teacher.client.patch<{ error: { code: string } }>(
        `/api/quizzes/${quizId}`,
        { deadline: 'not-an-iso-date' },
      );
      assert.equal(teacher.client.expectJson(badDeadline, 400).error.code, 'INVALID_INPUT');

      // 4. QuestionSchema invalid shapes (duplicate option IDs, ordering <3 items, matching unmapped pairs)
      const dupId = randomUUID();
      const dupOptQ = buildSingleQuestion(doc);
      dupOptQ.options = [
        { id: dupId, text: 'A' },
        { id: dupId, text: 'B' },
      ];
      dupOptQ.correctOptionIds = [dupId];

      const shortOrderQ: QuizQuestionInput = {
        ...buildSingleQuestion(doc),
        type: 'ordering',
        options: [
          { id: randomUUID(), text: 'Step 1' },
          { id: randomUUID(), text: 'Step 2' },
        ],
        correctOptionIds: [],
      };
      shortOrderQ.correctOptionIds = shortOrderQ.options.map(o => o.id);

      const l1 = randomUUID();
      const r1 = randomUUID();
      const l2 = randomUUID();
      const r2 = randomUUID();
      const badMatchQ: QuizQuestionInput = {
        ...buildSingleQuestion(doc),
        type: 'matching',
        options: [
          { id: l1, text: 'L1' },
          { id: r1, text: 'R1' },
          { id: l2, text: 'L2' },
          { id: r2, text: 'R2' },
        ],
        correctOptionIds: [],
        pairs: [{ leftId: l1, rightId: r1 }], // missing l2/r2
      };

      for (const badQ of [dupOptQ, shortOrderQ, badMatchQ]) {
        const res = await teacher.client.post<{ error: { code: string } }>('/api/quizzes', {
          documentId: doc.id,
          title: 'Invalid Question Test',
          durationMinutes: 15,
          questions: [badQ],
        });
        assert.equal(teacher.client.expectJson(res, 400).error.code, 'INVALID_INPUT');
      }
    },
  },

  {
    id: 'F3-T2-06',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'M1',
    title: 'Excessive POST /api/quizzes/generate calls hit AI_RATE_LIMIT_PER_15_MIN (429 RATE_LIMITED)',
    run: async ctx => {
      // Dedicated user so AI rate-limit bucket is isolated
      const teacher = await ctx.registerUser({ role: 'teacher' });
      const doc = await uploadTxtDocument(teacher.client, ctx, 'f3-rate-limit.txt');

      let hit429 = false;
      for (let i = 0; i < 35; i++) {
        const res = await teacher.client.post<{ error?: { code: string } }>('/api/quizzes/generate', {
          documentId: doc.id,
          mode: 'ai_generate',
          questionCount: 1,
          types: ['single'],
        });
        if (res.status === 429) {
          const body = teacher.client.expectJson(res, 429);
          assert.equal(body.error?.code, 'RATE_LIMITED');
          hit429 = true;
          break;
        }
        assert.equal(res.status, 200, `Expected 200 before AI rate limit, got ${res.status}`);
      }
      assert.ok(hit429, 'Expected 429 RATE_LIMITED after exceeding AI_RATE_LIMIT_PER_15_MIN');
    },
  },

  {
    id: 'F3-T2-07',
    feature: 'F3',
    tier: 2,
    milestoneTag: 'NOW',
    title: 'Idempotent quiz save reuses canonical match (200) and rejects mutated payload with same requestId (409)',
    run: async ctx => {
      const teacher = await getSharedUser(ctx, 'teacher-a', 'teacher');
      const doc = await uploadTxtDocument(teacher.client, ctx, 'f3-idempotency.txt');
      const requestId = randomUUID();
      const q = buildSingleQuestion(doc, { reviewed: true });

      const first = teacher.client.expectJson(
        await teacher.client.post<{ quiz: { id: string }; reused: boolean }>('/api/quizzes', {
          requestId,
          documentId: doc.id,
          title: 'Idempotent Quiz',
          description: '',
          durationMinutes: 15,
          questions: [q],
        }),
        201,
      );
      assert.equal(first.reused, false);
      assert.equal(first.quiz.id, requestId);

      // Repeat with canonical equivalent (tags: [] omitted in DB) -> 200 reused: true
      const second = teacher.client.expectJson(
        await teacher.client.post<{ quiz: { id: string }; reused: boolean }>('/api/quizzes', {
          requestId,
          documentId: doc.id,
          title: 'Idempotent Quiz',
          description: '',
          durationMinutes: 15,
          questions: [{ ...q, tags: [] }],
        }),
        200,
      );
      assert.equal(second.reused, true);
      assert.equal(second.quiz.id, requestId);

      // Repeat with same requestId but mutated title -> 409 CONFLICT
      const mutated = await teacher.client.post<{ error: { code: string } }>('/api/quizzes', {
        requestId,
        documentId: doc.id,
        title: 'Mutated Title For Same RequestId',
        description: '',
        durationMinutes: 15,
        questions: [q],
      });
      assert.equal(teacher.client.expectJson(mutated, 409).error.code, 'CONFLICT');
    },
  },
];

export const suite: E2ESuite = {
  tier: 2,
  name: 'Tier 2: Auth, Documents & Quizzes (Boundary, Security & Negative)',
  cases,
};

export default suite;
