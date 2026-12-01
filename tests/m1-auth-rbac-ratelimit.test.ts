import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const fixture = vi.hoisted(() => {
  const fs = require('node:fs') as typeof import('node:fs');
  const nodePath = require('node:path') as typeof import('node:path');
  const id = `${Date.now()}-${process.pid}`;
  const databaseFile = `${process.cwd().replaceAll('\\', '/')}/.data/m1-auth-rbac-${id}.db`;
  const tempRoot = nodePath.join(process.cwd(), '.data', `m1-mail-${id}`);
  fs.mkdirSync(tempRoot, { recursive: true });
  process.env.DATABASE_URL = `file:${databaseFile}`;
  process.env.SQLITE_DATABASE_URL = process.env.DATABASE_URL;
  process.env.STUDYFORGE_ROOT = tempRoot;
  process.env.APP_URL = 'http://localhost:3000';
  const cookies = new Map<string, string>();
  return { databaseFile, tempRoot, cookies };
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
import { hashPassword, createSession, setSessionCookie } from '../apps/web/src/server/auth';
import { sendVerificationEmail } from '../apps/web/src/server/mail';
import { enforceRateLimit, extractClientIp, RateLimitError } from '../apps/web/src/server/rate-limit';
import { saveQuiz } from '../apps/web/src/server/quiz-save';
import { publishOwnedQuiz, startQuizAttempt, submitQuizAttempt } from '../apps/web/src/server/data-access';
import { createClassroom, joinClassroom, assignQuiz, gradingQueue } from '../apps/web/src/server/learning';

import { POST as registerRoute } from '../apps/web/src/app/api/auth/register/route';
import { POST as loginRoute } from '../apps/web/src/app/api/auth/login/route';
import { POST as verifyEmailRoute } from '../apps/web/src/app/api/auth/verify-email/route';
import { POST as resendVerificationRoute } from '../apps/web/src/app/api/auth/resend-verification/route';
import { POST as forgotPasswordRoute } from '../apps/web/src/app/api/auth/forgot-password/route';
import { POST as resetPasswordRoute } from '../apps/web/src/app/api/auth/reset-password/route';
import { GET as getProfileRoute, PATCH as patchProfileRoute } from '../apps/web/src/app/api/auth/profile/route';
import { GET as getSessionsRoute, DELETE as deleteSessionsRoute } from '../apps/web/src/app/api/auth/sessions/route';

import { POST as publishRoute } from '../apps/web/src/app/api/quizzes/[id]/publish/route';
import { GET as analyticsRoute } from '../apps/web/src/app/api/quizzes/[id]/analytics/route';
import { GET as exportRoute } from '../apps/web/src/app/api/quizzes/[id]/export/route';
import { GET as gradingGetRoute, POST as gradingPostRoute } from '../apps/web/src/app/api/quizzes/[id]/grading/route';
import { DELETE as deleteQuizRoute } from '../apps/web/src/app/api/quizzes/[id]/route';
import { POST as duplicateQuizRoute } from '../apps/web/src/app/api/quizzes/[id]/duplicate/route';
import { POST as createClassRoute } from '../apps/web/src/app/api/classes/route';
import { DELETE as deleteClassRoute } from '../apps/web/src/app/api/classes/[id]/route';
import { POST as assignRoute, DELETE as unassignRoute } from '../apps/web/src/app/api/classes/[id]/assignments/route';
import { POST as startAttemptRoute } from '../apps/web/src/app/api/attempts/start/route';
import { POST as checkAttemptRoute } from '../apps/web/src/app/api/attempts/[id]/check/route';
import { POST as submitAttemptRoute } from '../apps/web/src/app/api/attempts/[id]/submit/route';
import { POST as generateQuizRoute } from '../apps/web/src/app/api/quizzes/generate/route';

const jsonReq = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

function readMailFiles(): Array<{ to: string; url: string; html: string; kind: string }> {
  const mailDir = path.join(fixture.tempRoot, '.data', 'mail');
  try {
    return readdirSync(mailDir)
      .filter(f => f.endsWith('.json'))
      .sort()
      .map(f => JSON.parse(readFileSync(path.join(mailDir, f), 'utf8')));
  } catch {
    return [];
  }
}

async function loginAs(userId: string) {
  const s = await createSession(userId);
  await setSessionCookie(s.token, s.expiresAt);
  return s.token;
}

describe('M1 Auth Recovery, Profile, RBAC & Rate Limiting', () => {
  beforeAll(() => {
    const pushed = spawnSync(
      process.execPath,
      [path.resolve('node_modules/prisma/build/index.js'), 'db', 'push', '--schema', 'packages/db/prisma/schema.sqlite.prisma', '--skip-generate'],
      { env: process.env, encoding: 'utf8', timeout: 120000 }
    );
    if (pushed.status !== 0) throw new Error(pushed.stderr || pushed.stdout);
  }, 150000);

  beforeEach(() => {
    fixture.cookies.clear();
    vi.unstubAllEnvs();
    process.env.DATABASE_URL = `file:${fixture.databaseFile}`;
    process.env.SQLITE_DATABASE_URL = process.env.DATABASE_URL;
    process.env.STUDYFORGE_ROOT = fixture.tempRoot;
    process.env.APP_URL = 'http://localhost:3000';
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(`${fixture.databaseFile}${suffix}`, { force: true });
    rmSync(fixture.tempRoot, { recursive: true, force: true });
  });

  it('honors SESSION_TTL_DAYS, AUTH_BCRYPT_ROUNDS, and mail.ts prod/dev behavior with HTML escaping', async () => {
    vi.stubEnv('SESSION_TTL_DAYS', '3');
    vi.stubEnv('AUTH_BCRYPT_ROUNDS', '4');

    const user = await db.user.create({
      data: { email: `ttl-${randomUUID()}@test.local`, name: 'TTL User', role: 'student' },
    });
    const session = await createSession(user.id);
    const deltaDays = (session.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(deltaDays).toBeGreaterThan(2.9);
    expect(deltaDays).toBeLessThan(3.1);

    const hash = await hashPassword('StrongPass2026!');
    expect(bcrypt.getRounds(hash)).toBe(4);

    await sendVerificationEmail({ to: user.email, name: '<script>alert(1)</script>', token: 'a'.repeat(64) });
    const mails = readMailFiles().filter(m => m.to === user.email);
    expect(mails).toHaveLength(1);
    expect(mails[0].html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mails[0].html).not.toContain('<script>');

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SMTP_HOST', '');
    vi.stubEnv('MAIL_TRANSPORT', 'smtp');
    vi.stubEnv('COOKIE_SECURE', '1');
    await expect(sendVerificationEmail({ to: user.email, name: 'Test', token: 'b'.repeat(64) })).rejects.toMatchObject({
      code: 'MAIL_NOT_CONFIGURED',
    });
  });

  it('handles register inviteCode, verify-email single-use/expiry, resend, forgot/reset password & session revocation, and profile CRUD', async () => {
    vi.stubEnv('AUTH_RATE_LIMIT_PER_15_MIN', '50');
    vi.stubEnv('AUTH_BCRYPT_ROUNDS', '4');
    vi.stubEnv('TEACHER_INVITE_CODE', 'SECRET-TEACHER-2026');

    const badTeacher = await registerRoute(
      jsonReq('/api/auth/register', {
        email: 'bad-teacher@example.com',
        password: 'ValidPassword2026!',
        name: 'Bad Teacher',
        role: 'teacher',
        inviteCode: 'WRONG',
      })
    );
    expect(badTeacher.status).toBe(403);

    const email = `flow-${randomUUID()}@example.com`;
    const reg = await registerRoute(
      jsonReq('/api/auth/register', {
        email,
        password: 'ValidPassword2026!',
        name: 'Flow Teacher',
        role: 'teacher',
        inviteCode: 'SECRET-TEACHER-2026',
      })
    );
    expect(reg.status).toBe(200);
    const regBody = await reg.json();
    expect(regBody.emailVerified).toBe(false);
    expect(JSON.stringify(regBody)).not.toMatch(/[a-f0-9]{64}/);

    // Resend verification creates a new token and writes mail json
    const resendRes = await resendVerificationRoute();
    expect(resendRes.status).toBe(200);

    const userMails = readMailFiles().filter(m => m.to === email && m.kind === 'verify_email');
    expect(userMails.length).toBeGreaterThanOrEqual(2);
    const latestVerifyToken = new URL(userMails.at(-1)!.url).searchParams.get('token')!;
    expect(latestVerifyToken).toMatch(/^[a-f0-9]{64}$/);

    // Verify email succeeds once and rejects replay
    const verifyOk = await verifyEmailRoute(jsonReq('/api/auth/verify-email', { token: latestVerifyToken }));
    expect(verifyOk.status).toBe(200);
    expect((await verifyOk.json()).emailVerifiedAt).toBeTruthy();

    const verifyReplay = await verifyEmailRoute(jsonReq('/api/auth/verify-email', { token: latestVerifyToken }));
    expect(verifyReplay.status).toBe(400);

    const resendAlready = await resendVerificationRoute();
    expect(resendAlready.status).toBe(200);
    expect((await resendAlready.json()).alreadyVerified).toBe(true);

    // Forgot password anti-enumeration: identical 200 for nonexistent vs existing email
    const forgotMissing = await forgotPasswordRoute(jsonReq('/api/auth/forgot-password', { email: 'nobody@example.com' }));
    const forgotReal = await forgotPasswordRoute(jsonReq('/api/auth/forgot-password', { email }));
    expect(forgotMissing.status).toBe(200);
    expect(forgotReal.status).toBe(200);
    expect(await forgotMissing.json()).toEqual(await forgotReal.json());

    const resetMail = readMailFiles().filter(m => m.to === email && m.kind === 'reset_password').at(-1)!;
    const resetToken = new URL(resetMail.url).searchParams.get('token')!;

    // Reset password revokes existing sessions and rejects token replay
    const sessionsBefore = await db.session.count({ where: { userId: regBody.user.id } });
    expect(sessionsBefore).toBeGreaterThanOrEqual(1);

    const resetRes = await resetPasswordRoute(
      jsonReq('/api/auth/reset-password', { token: resetToken, password: 'BrandNewPassword2026!' })
    );
    expect(resetRes.status).toBe(200);
    expect(await db.session.count({ where: { userId: regBody.user.id } })).toBe(0);

    const resetReplay = await resetPasswordRoute(
      jsonReq('/api/auth/reset-password', { token: resetToken, password: 'AnotherPassword2026!' })
    );
    expect(resetReplay.status).toBe(400);

    // Login with new password and test profile GET/PATCH
    const loginRes = await loginRoute(jsonReq('/api/auth/login', { email, password: 'BrandNewPassword2026!' }));
    expect(loginRes.status).toBe(200);

    const profileGet = await getProfileRoute();
    expect(profileGet.status).toBe(200);
    expect(profileGet.headers.get('Cache-Control')).toBe('no-store');
    const profileData = await profileGet.json();
    expect(profileData.user.role).toBe('teacher');
    expect(profileData.user.hasPassword).toBe(true);

    // Reject role tampering in PATCH /api/auth/profile
    const roleTamper = await patchProfileRoute(
      new Request('http://localhost:3000/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Hacked', role: 'admin' }),
      })
    );
    expect(roleTamper.status).toBe(400);

    // Reject wrong currentPassword
    const wrongCurrent = await patchProfileRoute(
      new Request('http://localhost:3000/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'WrongPassword', newPassword: 'UpdatedPassword2026!' }),
      })
    );
    expect(wrongCurrent.status).toBe(403);

    // Valid name + password update
    const profilePatch = await patchProfileRoute(
      new Request('http://localhost:3000/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Updated Teacher',
          currentPassword: 'BrandNewPassword2026!',
          newPassword: 'UpdatedPassword2026!',
        }),
      })
    );
    expect(profilePatch.status).toBe(200);
    expect((await profilePatch.json()).user.name).toBe('Updated Teacher');
  });

  it('enforces RBAC on teacher routes, restricts startQuizAttempt(quizId), and prevents cross-quiz grading IDOR', async () => {
    vi.stubEnv('ATTEMPT_RATE_LIMIT_PER_15_MIN', '100');
    const teacher = await db.user.create({
      data: { email: `rbac-t-${randomUUID()}@test.local`, name: 'Teacher', role: 'teacher' },
    });
    const student = await db.user.create({
      data: { email: `rbac-s-${randomUUID()}@test.local`, name: 'Student', role: 'student' },
    });
    const enrolledStudent = await db.user.create({
      data: { email: `rbac-es-${randomUUID()}@test.local`, name: 'Enrolled', role: 'student' },
    });

    const chunkTextContent = 'Nước sôi ở 100 độ C ở áp suất chuẩn.';
    const doc = await db.document.create({
      data: {
        ownerId: teacher.id,
        title: 'Vật lý',
        fileType: 'text/plain',
        size: chunkTextContent.length,
        storageKey: `db:${randomUUID()}`,
        status: 'ready',
        rawText: chunkTextContent,
        chunks: { create: [{ chunkIndex: 0, content: chunkTextContent, pageNumber: 1 }] },
      },
      include: { chunks: true },
    });
    const chunkId = doc.chunks[0].id;
    const makeShortQ = (stem: string) => ({
      id: randomUUID(),
      type: 'short' as const,
      stem,
      options: [],
      correctOptionIds: [],
      acceptedAnswers: ['100'],
      explanation: 'Nước sôi ở 100 độ C.',
      points: 1,
      difficulty: 'recognition' as const,
      topic: 'Nhiệt học',
      answerOrigin: 'teacher' as const,
      sourceRefs: [{ chunkId, quote: chunkTextContent }],
      reviewed: true,
    });

    const q1 = await saveQuiz(teacher.id, { documentId: doc.id, title: 'Quiz 1', durationMinutes: 10, questions: [makeShortQ('Nhiệt độ sôi của nước?')] });
    const q2 = await saveQuiz(teacher.id, { documentId: doc.id, title: 'Quiz 2', durationMinutes: 10, questions: [makeShortQ('Nước sôi bao nhiêu độ?')] });
    const pub1 = await publishOwnedQuiz(teacher.id, q1.quiz.id, { allowReview: true });
    const pub2 = await publishOwnedQuiz(teacher.id, q2.quiz.id, { allowReview: true });

    // Student submits short answer on Quiz 2 requiring review
    const s2 = await startQuizAttempt(
      { id: student.id, email: student.email, name: student.name, role: 'student' },
      { shareCode: pub2.shareCode }
    );
    await submitQuizAttempt(student.id, s2.attemptId, { [s2.questions[0].id]: ['khoảng 100 độ'] });
    const queue2 = await gradingQueue(teacher.id, q2.quiz.id);
    const q2Item = queue2.items[0];
    expect(q2Item).toBeTruthy();

    // Cross-quiz grading IDOR check: teacher passes Quiz 1 id with Quiz 2 recordId -> 404
    await loginAs(teacher.id);
    const idorGrading = await gradingPostRoute(
      jsonReq(`/api/quizzes/${q1.quiz.id}/grading`, {
        action: 'confirm',
        recordId: q2Item.recordId,
        questionId: q2Item.questionId,
        points: 1,
        feedback: 'OK',
      }),
      { params: Promise.resolve({ id: q1.quiz.id }) }
    );
    expect(idorGrading.status).toBe(404);

    // Classroom + assignment for enrolledStudent
    const klass = await createClassroom({ id: teacher.id, email: teacher.email, name: teacher.name, role: 'teacher' }, '10A');
    await joinClassroom(enrolledStudent.id, klass.joinCode);
    await assignQuiz(teacher.id, klass.id, { quizId: q1.quiz.id });

    // Un-enrolled student cannot start Quiz 1 by quizId alone -> 403
    await loginAs(student.id);
    const unEnrolledStart = await startAttemptRoute(jsonReq('/api/attempts/start', { quizId: q1.quiz.id }));
    expect(unEnrolledStart.status).toBe(403);

    // Enrolled student CAN start Quiz 1 by quizId
    await loginAs(enrolledStudent.id);
    const enrolledStart = await startAttemptRoute(jsonReq('/api/attempts/start', { quizId: q1.quiz.id }));
    expect(enrolledStart.status).toBe(200);

    // Student blocked (403) from all teacher-only routes
    await loginAs(student.id);
    const ctxQuiz1 = { params: Promise.resolve({ id: q1.quiz.id }) };
    const ctxClass = { params: Promise.resolve({ id: klass.id }) };
    expect((await publishRoute(jsonReq(`/api/quizzes/${q1.quiz.id}/publish`, { allowReview: true }), ctxQuiz1)).status).toBe(403);
    expect((await analyticsRoute(new Request(`http://localhost/api/quizzes/${q1.quiz.id}/analytics`), ctxQuiz1)).status).toBe(403);
    expect((await exportRoute(new Request(`http://localhost/api/quizzes/${q1.quiz.id}/export`), ctxQuiz1)).status).toBe(403);
    expect((await gradingGetRoute(new Request(`http://localhost/api/quizzes/${q1.quiz.id}/grading`), ctxQuiz1)).status).toBe(403);
    expect((await gradingPostRoute(jsonReq(`/api/quizzes/${q1.quiz.id}/grading`, { action: 'confirm', recordId: q2Item.recordId, questionId: q2Item.questionId, points: 1, feedback: '' }), ctxQuiz1)).status).toBe(403);
    expect((await deleteQuizRoute(new Request(`http://localhost/api/quizzes/${q1.quiz.id}`, { method: 'DELETE' }), ctxQuiz1)).status).toBe(403);
    expect((await duplicateQuizRoute(new Request(`http://localhost/api/quizzes/${q1.quiz.id}/duplicate`, { method: 'POST' }), ctxQuiz1)).status).toBe(403);
    expect((await createClassRoute(jsonReq('/api/classes', { name: 'Student Class' }))).status).toBe(403);
    expect((await deleteClassRoute(new Request(`http://localhost/api/classes/${klass.id}`, { method: 'DELETE' }), ctxClass)).status).toBe(403);
    expect((await assignRoute(jsonReq(`/api/classes/${klass.id}/assignments`, { quizId: q1.quiz.id }), ctxClass)).status).toBe(403);
    expect((await unassignRoute(new Request(`http://localhost/api/classes/${klass.id}/assignments?assignmentId=${randomUUID()}`, { method: 'DELETE' }), ctxClass)).status).toBe(403);
  });

  it('extracts trusted IP safely and enforces RateLimitError + production fail-closed behavior', async () => {
    // Ignores spoofed x-forwarded-for when TRUST_PROXY is unset
    const spoofedReq = new Request('http://localhost', {
      headers: { 'x-forwarded-for': '203.0.113.99' },
    });
    expect(extractClientIp(spoofedReq)).toBe('local');

    // Reads rightmost valid IP when TRUST_PROXY=1
    vi.stubEnv('TRUST_PROXY', '1');
    const proxiedReq = new Request('http://localhost', {
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.5' },
    });
    expect(extractClientIp(proxiedReq)).toBe('203.0.113.5');

    // Platform header takes precedence
    const vercelReq = new Request('http://localhost', {
      headers: { 'x-vercel-forwarded-for': '198.51.100.42', 'x-forwarded-for': '203.0.113.5' },
    });
    expect(extractClientIp(vercelReq)).toBe('198.51.100.42');

    // Enforce rate limit and throw RateLimitError with Retry-After
    const key = randomUUID();
    await enforceRateLimit({ scope: 'test:rl', key, limit: 2 });
    await enforceRateLimit({ scope: 'test:rl', key, limit: 2 });
    await expect(enforceRateLimit({ scope: 'test:rl', key, limit: 2 })).rejects.toBeInstanceOf(RateLimitError);

    // Fails closed in production on DB error
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RATE_LIMIT_STORE', 'database');
    const upsertSpy = vi.spyOn(db.rateLimitBucket, 'upsert').mockRejectedValueOnce({ code: 'P2021', message: 'no such table' });
    try {
      await expect(enforceRateLimit({ scope: 'test:prod', key, limit: 5 })).rejects.toMatchObject({ code: 'P2021' });
    } finally {
      upsertSpy.mockRestore();
    }

    // Memory store enforces limit without touching DB
    vi.stubEnv('RATE_LIMIT_STORE', 'memory');
    const memKey = randomUUID();
    const memSpy = vi.spyOn(db.rateLimitBucket, 'upsert');
    try {
      await enforceRateLimit({ scope: 'test:mem', key: memKey, limit: 1 });
      await expect(enforceRateLimit({ scope: 'test:mem', key: memKey, limit: 1 })).rejects.toBeInstanceOf(RateLimitError);
      expect(memSpy).not.toHaveBeenCalled();
    } finally {
      memSpy.mockRestore();
    }
  });

  it('returns 429 with Retry-After when AUTH/AI/ATTEMPT rate limits are exceeded on routes', async () => {
    const teacher = await db.user.create({
      data: { email: `rl-t-${randomUUID()}@test.local`, name: 'RL Teacher', role: 'teacher' },
    });
    await loginAs(teacher.id);

    vi.stubEnv('AUTH_RATE_LIMIT_PER_15_MIN', '1');
    vi.stubEnv('AI_RATE_LIMIT_PER_15_MIN', '1');
    vi.stubEnv('ATTEMPT_RATE_LIMIT_PER_15_MIN', '1');

    const rlEmail = `rl-${randomUUID()}@example.com`;
    await loginRoute(jsonReq('/api/auth/login', { email: rlEmail, password: 'WrongPassword1!' }));
    const loginBlocked = await loginRoute(jsonReq('/api/auth/login', { email: rlEmail, password: 'WrongPassword1!' }));
    expect(loginBlocked.status).toBe(429);
    expect(Number(loginBlocked.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);

    const regIpHeaders = { 'x-real-ip': '198.51.100.200' };
    await registerRoute(jsonReq('/api/auth/register', { email: `r1-${randomUUID()}@example.com`, password: 'ValidPassword2026!', name: 'R1' }, regIpHeaders));
    const regBlocked = await registerRoute(jsonReq('/api/auth/register', { email: `r2-${randomUUID()}@example.com`, password: 'ValidPassword2026!', name: 'R2' }, regIpHeaders));
    expect(regBlocked.status).toBe(429);

    // Restore teacher session cookie after registerRoute overwrote the cookie jar
    await loginAs(teacher.id);

    // AI generate rate limit
    const docId = randomUUID();
    await generateQuizRoute(jsonReq('/api/quizzes/generate', { documentId: docId, mode: 'ai_generate', questionCount: 1, types: ['single'] }));
    const genBlocked = await generateQuizRoute(jsonReq('/api/quizzes/generate', { documentId: docId, mode: 'ai_generate', questionCount: 1, types: ['single'] }));
    expect(genBlocked.status).toBe(429);
    expect(Number(genBlocked.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);

    // AI grading suggest rate limit
    const quizId = randomUUID();
    const recordId = randomUUID();
    const questionId = randomUUID();
    await gradingPostRoute(jsonReq(`/api/quizzes/${quizId}/grading`, { action: 'suggest', recordId, questionId }), { params: Promise.resolve({ id: quizId }) });
    const gradeBlocked = await gradingPostRoute(jsonReq(`/api/quizzes/${quizId}/grading`, { action: 'suggest', recordId, questionId }), { params: Promise.resolve({ id: quizId }) });
    expect(gradeBlocked.status).toBe(429);

    // Attempt start / check / submit rate limits
    const attemptId = randomUUID();
    await startAttemptRoute(jsonReq('/api/attempts/start', { shareCode: 'MISSINGCODE1' }));
    const startBlocked = await startAttemptRoute(jsonReq('/api/attempts/start', { shareCode: 'MISSINGCODE1' }));
    expect(startBlocked.status).toBe(429);

    await checkAttemptRoute(jsonReq(`/api/attempts/${attemptId}/check`, { questionId, values: ['x'] }), { params: Promise.resolve({ id: attemptId }) });
    const checkBlocked = await checkAttemptRoute(jsonReq(`/api/attempts/${attemptId}/check`, { questionId, values: ['x'] }), { params: Promise.resolve({ id: attemptId }) });
    expect(checkBlocked.status).toBe(429);

    await submitAttemptRoute(jsonReq(`/api/attempts/${attemptId}/submit`, {}), { params: Promise.resolve({ id: attemptId }) });
    const submitBlocked = await submitAttemptRoute(jsonReq(`/api/attempts/${attemptId}/submit`, {}), { params: Promise.resolve({ id: attemptId }) });
    expect(submitBlocked.status).toBe(429);
  });

  it('lists active sessions without tokenHash and revokes other/specific sessions safely (anti-IDOR)', async () => {
    const userA = await db.user.create({
      data: { email: `sess-a-${randomUUID()}@test.local`, name: 'Session A', role: 'student' },
    });
    const userB = await db.user.create({
      data: { email: `sess-b-${randomUUID()}@test.local`, name: 'Session B', role: 'student' },
    });
    await createSession(userA.id);
    await createSession(userA.id);
    await loginAs(userA.id); // current session (3rd)
    const sB = await createSession(userB.id);
    const foreignRow = await db.session.findFirst({ where: { userId: userB.id } });
    expect(foreignRow).toBeTruthy();

    const listRes = await getSessionsRoute();
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.sessions).toHaveLength(3);
    expect(listData.sessions.filter((s: { isCurrent: boolean }) => s.isCurrent)).toHaveLength(1);
    expect(JSON.stringify(listData)).not.toContain('tokenHash');

    // Cross-user IDOR must fail with 404
    const idorRes = await deleteSessionsRoute(
      new Request(`http://localhost:3000/api/auth/sessions?id=${foreignRow!.id}`, { method: 'DELETE' }),
    );
    expect(idorRes.status).toBe(404);
    expect(await db.session.count({ where: { userId: userB.id } })).toBe(1);

    // Revoke other sessions of userA only
    const othersRes = await deleteSessionsRoute(
      new Request('http://localhost:3000/api/auth/sessions?scope=others', { method: 'DELETE' }),
    );
    expect(othersRes.status).toBe(200);
    const othersData = await othersRes.json();
    expect(othersData.revoked).toBe(2);
    expect(await db.session.count({ where: { userId: userA.id } })).toBe(1);
    expect(sB.token).toBeTruthy();
  });
});
