import { requireUser } from '@/server/auth';
import { AIGatewayError } from '@studyforge/ai';
import {
  AssistantConfigPutSchema,
  AssistantConfigTestSchema,
  deleteUserAssistantConfig,
  getAssistantConfigPublic,
  saveUserAssistantConfig,
  testAssistantConnection,
} from '@/server/assistant-config';

export async function GET() {
  try {
    const user = await requireUser();
    const config = await getAssistantConfigPublic(user.id);
    return Response.json(config);
  } catch (error) {
    const unauthorized = (error as { code?: string })?.code === 'UNAUTHORIZED';
    return Response.json(
      {
        error: {
          code: unauthorized ? 'UNAUTHORIZED' : 'CONFIG_ERROR',
          message: unauthorized
            ? 'Bạn cần đăng nhập để xem cấu hình AI.'
            : 'Không đọc được cấu hình trợ lý.',
        },
      },
      { status: unauthorized ? 401 : 500 },
    );
  }
}

export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    const parsed = AssistantConfigPutSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return Response.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: 'Base URL hoặc tên Model chưa đúng định dạng.',
          },
        },
        { status: 400 },
      );
    }

    await saveUserAssistantConfig(user.id, parsed.data);
    const updated = await getAssistantConfigPublic(user.id);
    return Response.json(updated);
  } catch (error) {
    const unauthorized = (error as { code?: string })?.code === 'UNAUTHORIZED';
    return Response.json(
      {
        error: {
          code: unauthorized ? 'UNAUTHORIZED' : 'CONFIG_INVALID',
          message: unauthorized
            ? 'Bạn cần đăng nhập để lưu cấu hình AI.'
            : error instanceof Error
              ? error.message
              : 'Không lưu được cấu hình AI.',
        },
      },
      { status: unauthorized ? 401 : 400 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = AssistantConfigTestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return Response.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: 'Vui lòng nhập đầy đủ Base URL và Model trước khi kiểm tra.',
          },
        },
        { status: 400 },
      );
    }

    const result = await testAssistantConnection(user.id, parsed.data);
    return Response.json(result);
  } catch (error) {
    const unauthorized = (error as { code?: string })?.code === 'UNAUTHORIZED';
    const message =
      unauthorized
        ? 'Bạn cần đăng nhập để kiểm tra cấu hình AI.'
        : error instanceof AIGatewayError || error instanceof Error
          ? error.message
          : 'Không kiểm tra được kết nối AI.';
    return Response.json(
      { error: { code: unauthorized ? 'UNAUTHORIZED' : 'TEST_FAILED', message } },
      { status: unauthorized ? 401 : 400 },
    );
  }
}

export async function DELETE() {
  try {
    const user = await requireUser();
    await deleteUserAssistantConfig(user.id);
    const config = await getAssistantConfigPublic(user.id);
    return Response.json(config);
  } catch (error) {
    const unauthorized = (error as { code?: string })?.code === 'UNAUTHORIZED';
    return Response.json(
      {
        error: {
          code: unauthorized ? 'UNAUTHORIZED' : 'CONFIG_ERROR',
          message: unauthorized
            ? 'Bạn cần đăng nhập để khôi phục cấu hình.'
            : 'Không xóa được cấu hình riêng.',
        },
      },
      { status: unauthorized ? 401 : 500 },
    );
  }
}
