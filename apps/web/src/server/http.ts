import { NextResponse } from 'next/server';
import { AIGatewayError } from '@studyforge/ai';
import { IdSchema } from '@studyforge/contracts';
import { isTransientDatabaseError } from '@studyforge/db';

const STATUS: Record<string, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EXPIRED: 410,
  INVALID_INPUT: 400,
  RATE_LIMITED: 429,
  MAIL_NOT_CONFIGURED: 503,
};
const DEFAULTS: Record<string, string> = {
  UNAUTHORIZED: 'Bạn cần đăng nhập.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy dữ liệu.',
  CONFLICT: 'Thao tác chưa thực hiện được.',
  EXPIRED: 'Đã hết thời hạn.',
  INVALID_INPUT: 'Dữ liệu gửi lên chưa hợp lệ.',
  RATE_LIMITED: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
  MAIL_NOT_CONFIGURED: 'Dịch vụ email trên máy chủ chưa được cấu hình.',
};

export const noStore = { 'Cache-Control': 'no-store' };

export function parseUuidParam(id: string, message = 'Mã định danh không hợp lệ.'): string {
  const parsed = IdSchema.safeParse(id);
  if (!parsed.success) {
    throw Object.assign(new Error(message), { code: 'INVALID_INPUT' });
  }
  return parsed.data;
}

export function ok(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, { ...init, headers: { ...noStore, ...(init?.headers ?? {}) } });
}

export function invalid(message = DEFAULTS.INVALID_INPUT) {
  return NextResponse.json({ error: { code: 'INVALID_INPUT', message } }, { status: 400, headers: noStore });
}

/** Map DAL/auth/AI errors to the API error contract without leaking internals. */
export function apiError(error: unknown) {
  if (error instanceof AIGatewayError) {
    const message = error.code === 'CONFIGURATION' ? 'Chưa cấu hình kết nối AI trên máy chủ.' : error.code === 'TIMEOUT' ? 'AI phản hồi quá lâu. Hãy thử lại.' : 'AI chưa trả kết quả hợp lệ. Hãy thử lại.';
    return NextResponse.json({ error: { code: error.code, message } }, { status: error.code === 'CONFIGURATION' ? 503 : error.code === 'TIMEOUT' ? 504 : 502, headers: noStore });
  }
  const code = (error as { code?: string }).code ?? '';
  if (STATUS[code]) {
    const message = code === 'UNAUTHORIZED' ? DEFAULTS.UNAUTHORIZED : (error as Error).message || DEFAULTS[code];
    const headers: Record<string, string> = { ...noStore };
    if (code === 'RATE_LIMITED') {
      const retryAfter = Math.max(1, Number((error as { retryAfter?: number }).retryAfter) || 60);
      headers['Retry-After'] = String(retryAfter);
    }
    return NextResponse.json({ error: { code, message } }, { status: STATUS[code], headers });
  }
  if (isTransientDatabaseError(error)) {
    return NextResponse.json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'Kết nối dữ liệu đang gián đoạn. Hãy thử lại sau vài giây.' } }, { status: 503, headers: { ...noStore, 'Retry-After': '2' } });
  }
  if (code === 'P2021' || code === 'P2022') {
    console.error('[api] schema missing', code, (error as { meta?: unknown }).meta);
    return NextResponse.json({ error: { code: 'SCHEMA_MISSING', message: 'Database chưa cập nhật bảng mới. Quản trị viên cần chạy npm run db:migrate rồi triển khai lại.' } }, { status: 503, headers: noStore });
  }
  console.error('[api]', (error as Error)?.name, (error as Error)?.message);
  return NextResponse.json({ error: { code: 'SERVER_ERROR', message: 'Máy chủ chưa xử lý được yêu cầu. Hãy thử lại.' } }, { status: 500, headers: noStore });
}

export async function body(req: Request): Promise<unknown> {
  return req.json().catch(() => ({}));
}
