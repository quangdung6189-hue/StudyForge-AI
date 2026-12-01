import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { db, isTransientDatabaseError, transaction } from '@studyforge/db';
import { RegisterSchema } from '@studyforge/contracts';
import { hashPassword, hashToken, createSession, setSessionCookie } from '@/server/auth';
import { sendVerificationEmail } from '@/server/mail';
import { enforceRateLimit, extractClientIp, rateLimitFor, RateLimitError } from '@/server/rate-limit';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const ip = extractClientIp(req);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Dữ liệu không hợp lệ' } },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const parsed = RegisterSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ' } },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const { email, password, name, role, inviteCode } = parsed.data;

    await enforceRateLimit({
      scope: 'auth:register',
      key: ip,
      limit: rateLimitFor('auth'),
      message: 'Quá nhiều lần đăng ký. Hãy thử lại sau 15 phút.',
    });

    if (role === 'teacher') {
      const requiredInvite = process.env.TEACHER_INVITE_CODE?.trim();
      if (requiredInvite) {
        const supplied = (inviteCode ?? '').trim();
        const expectedHash = createHash('sha256').update(requiredInvite).digest();
        const suppliedHash = createHash('sha256').update(supplied).digest();
        if (!supplied || !timingSafeEqual(expectedHash, suppliedHash)) {
          return NextResponse.json(
            { error: { code: 'FORBIDDEN', message: 'Mã mời giáo viên không hợp lệ.' } },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      }
    }

    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      return NextResponse.json(
        { error: { code: 'EMAIL_EXISTS', message: 'Email này đã được đăng ký tài khoản' } },
        { status: 409, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const passwordHash = await hashPassword(password);
    const verifyRawToken = randomBytes(32).toString('hex');
    const verifyExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const user = await transaction(async tx => {
      const created = await tx.user.create({
        data: {
          email,
          name,
          passwordHash,
          role,
        },
      });
      await tx.verificationToken.create({
        data: {
          userId: created.id,
          tokenHash: hashToken(verifyRawToken),
          purpose: 'verify_email',
          expiresAt: verifyExpiresAt,
        },
      });
      return created;
    });

    await sendVerificationEmail({ to: user.email, name: user.name, token: verifyRawToken }).catch(err => {
      console.error('[auth/register] mail failed', err instanceof Error ? err.message : String(err));
    });

    const session = await createSession(user.id);
    await setSessionCookie(session.token, session.expiresAt);

    return NextResponse.json({
      success: true,
      message: 'Đăng ký tài khoản thành công',
      emailVerified: false,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json(
        { error: { code: 'RATE_LIMITED', message: err.message } },
        { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(err.retryAfter) } }
      );
    }
    if ((err as { code?: string }).code === 'P2002') {
      return NextResponse.json(
        { error: { code: 'EMAIL_EXISTS', message: 'Email này đã được đăng ký tài khoản' } },
        { status: 409, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (isTransientDatabaseError(err)) {
      return NextResponse.json(
        { error: { code: 'DATABASE_UNAVAILABLE', message: 'Kết nối dữ liệu đang gián đoạn. Hãy thử lại sau vài giây.' } },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' } }
      );
    }
    return NextResponse.json(
      { error: { code: 'SERVER_ERROR', message: 'Không thể tạo tài khoản lúc này. Vui lòng thử lại.' } },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
