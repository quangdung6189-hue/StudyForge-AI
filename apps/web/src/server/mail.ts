import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function resolveOrigin(): string {
  const isStrictProd = process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== '0';
  const raw = process.env.APP_URL?.trim();
  if (raw) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw Object.assign(new Error('APP_URL không hợp lệ.'), { code: 'MAIL_NOT_CONFIGURED' });
    }
    const localHttp = !isStrictProd && url.protocol === 'http:';
    const localhostHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol === 'https:' || localHttp || localhostHttp) && !url.username && !url.password) {
      return url.origin;
    }
    throw Object.assign(new Error('APP_URL trên môi trường production phải dùng HTTPS.'), { code: 'MAIL_NOT_CONFIGURED' });
  }
  if (!isStrictProd) return 'http://localhost:3000';
  throw Object.assign(new Error('Chưa cấu hình APP_URL cho dịch vụ email.'), { code: 'MAIL_NOT_CONFIGURED' });
}

async function deliverMail(payload: {
  kind: 'verify_email' | 'reset_password';
  to: string;
  subject: string;
  text: string;
  html: string;
  url: string;
}) {
  const from = process.env.MAIL_FROM?.trim() || 'StudyForge <noreply@example.com>';
  const smtpHost = process.env.SMTP_HOST?.trim();
  const useFileTransport = process.env.MAIL_TRANSPORT === 'file';

  if (smtpHost && !useFileTransport) {
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASSWORD ?? '';
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
    });
    await transporter.sendMail({
      from,
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    });
    return;
  }

  const allowFileFallback = useFileTransport || process.env.NODE_ENV !== 'production' || process.env.COOKIE_SECURE === '0';
  if (!allowFileFallback) {
    throw Object.assign(new Error('Dịch vụ email chưa được cấu hình.'), { code: 'MAIL_NOT_CONFIGURED' });
  }

  const root = process.env.STUDYFORGE_ROOT ?? process.cwd();
  const mailDir = path.join(root, '.data', 'mail');
  await mkdir(mailDir, { recursive: true });
  const filePath = path.join(mailDir, `${Date.now()}-${randomUUID()}.json`);
  await writeFile(
    filePath,
    JSON.stringify(
      {
        kind: payload.kind,
        to: payload.to,
        from,
        subject: payload.subject,
        url: payload.url,
        text: payload.text,
        html: payload.html,
        createdAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );
}

export async function sendVerificationEmail(params: { to: string; name: string; token: string }) {
  const origin = resolveOrigin();
  const url = `${origin}/sign-in?mode=verify-email&token=${encodeURIComponent(params.token)}`;
  const safeName = escapeHtml(params.name);
  const safeUrl = escapeHtml(url);
  await deliverMail({
    kind: 'verify_email',
    to: params.to,
    url,
    subject: 'Xác minh email tài khoản StudyForge AI',
    text: `Xin chào ${params.name},\n\nVui lòng mở liên kết sau để xác minh email (hiệu lực 24 giờ):\n${url}\n\nNếu bạn không đăng ký tài khoản StudyForge AI, vui lòng bỏ qua email này.`,
    html: `<p>Xin chào <strong>${safeName}</strong>,</p><p>Vui lòng nhấn vào liên kết sau để xác minh email cho tài khoản StudyForge AI (có hiệu lực trong 24 giờ):</p><p><a href="${safeUrl}">${safeUrl}</a></p><p>Nếu bạn không thực hiện đăng ký này, vui lòng bỏ qua email.</p>`,
  });
}

export async function sendPasswordResetEmail(params: { to: string; name: string; token: string }) {
  const origin = resolveOrigin();
  const url = `${origin}/sign-in?mode=reset-password&token=${encodeURIComponent(params.token)}`;
  const safeName = escapeHtml(params.name);
  const safeUrl = escapeHtml(url);
  await deliverMail({
    kind: 'reset_password',
    to: params.to,
    url,
    subject: 'Đặt lại mật khẩu tài khoản StudyForge AI',
    text: `Xin chào ${params.name},\n\nBạn vừa yêu cầu đặt lại mật khẩu. Mở liên kết sau (hiệu lực 1 giờ):\n${url}\n\nNếu không phải bạn yêu cầu, hãy bỏ qua email này.`,
    html: `<p>Xin chào <strong>${safeName}</strong>,</p><p>Bạn vừa yêu cầu đặt lại mật khẩu StudyForge AI. Nhấn vào liên kết sau để đặt mật khẩu mới (có hiệu lực trong 1 giờ):</p><p><a href="${safeUrl}">${safeUrl}</a></p><p>Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.</p>`,
  });
}
