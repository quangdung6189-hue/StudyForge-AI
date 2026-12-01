import { beforeEach, describe, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({
  requireUser: vi.fn(),
  listUserDocuments: vi.fn(),
  deleteOwnedDocument: vi.fn(),
}));
vi.mock('@/server/auth', () => ({ requireUser: fixture.requireUser }));
vi.mock('@/server/data-access', () => ({
  listUserDocuments: fixture.listUserDocuments,
  deleteOwnedDocument: fixture.deleteOwnedDocument,
  getOwnedDocument: vi.fn(),
  updateOwnedDocument: vi.fn(),
}));
vi.mock('@/server/document-files', () => ({
  readExtractionMetadata: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/server/question-sections', () => ({
  analyzeDocument: vi.fn().mockReturnValue({}),
}));
import { GET } from '../apps/web/src/app/api/documents/route';
import { DELETE } from '../apps/web/src/app/api/documents/[id]/route';

beforeEach(() => {
  fixture.requireUser.mockReset();
  fixture.listUserDocuments.mockReset();
  fixture.deleteOwnedDocument.mockReset();
  fixture.requireUser.mockResolvedValue({ id: 'owner' });
});

describe('Document listing failure handling', () => {
  it('returns a retryable 503 without exposing Prisma internals after recovery is exhausted', async () => {
    fixture.listUserDocuments.mockRejectedValue({ code: 'P1017', message: 'Invalid prisma.document.count(): private database diagnostic' });
    const response = await GET(new Request('http://localhost/api/documents'));
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('2');
    const data = await response.json();
    expect(data.error.code).toBe('DATABASE_UNAVAILABLE');
    expect(JSON.stringify(data)).not.toMatch(/prisma|count\(|private database/);
  });
  it('keeps guest access blocked', async () => {
    fixture.requireUser.mockRejectedValue({ code: 'UNAUTHORIZED' });
    const response = await GET(new Request('http://localhost/api/documents'));
    expect(response.status).toBe(401);
    expect(fixture.listUserDocuments).not.toHaveBeenCalled();
  });
  it('validates pagination before querying and returns real document results', async () => {
    expect((await GET(new Request('http://localhost/api/documents?limit=-1'))).status).toBe(400);
    expect(fixture.listUserDocuments).not.toHaveBeenCalled();
    const result = { items: [], total: 0, page: 2, limit: 10 };
    fixture.listUserDocuments.mockResolvedValue(result);
    const response = await GET(new Request('http://localhost/api/documents?page=2&limit=10'));
    expect(await response.json()).toEqual(result);
    expect(fixture.listUserDocuments).toHaveBeenCalledWith('owner', 2, 10);
  });
});

const DOC_UUID = '00000000-0000-4000-8000-000000000001';

describe('DELETE /api/documents/[id]', () => {
  it('blocks guest access', async () => {
    fixture.requireUser.mockRejectedValue({ code: 'UNAUTHORIZED' });
    const response = await DELETE(new Request(`http://localhost/api/documents/${DOC_UUID}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: DOC_UUID }),
    });
    expect(response.status).toBe(401);
    expect(fixture.deleteOwnedDocument).not.toHaveBeenCalled();
  });

  it('rejects non-UUID document id with 400 INVALID_INPUT', async () => {
    const response = await DELETE(new Request('http://localhost/api/documents/not-a-uuid', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('INVALID_INPUT');
    expect(fixture.deleteOwnedDocument).not.toHaveBeenCalled();
  });

  it('deletes owned document successfully', async () => {
    fixture.deleteOwnedDocument.mockResolvedValue({ id: DOC_UUID, success: true });
    const response = await DELETE(new Request(`http://localhost/api/documents/${DOC_UUID}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: DOC_UUID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ id: DOC_UUID, success: true });
    expect(fixture.deleteOwnedDocument).toHaveBeenCalledWith('owner', DOC_UUID);
  });

  it('returns conflict status when document has student attempts', async () => {
    const conflictErr = new Error('Tài liệu này đã được dùng để tạo đề thi có học sinh làm bài.');
    (conflictErr as { code?: string }).code = 'CONFLICT';
    fixture.deleteOwnedDocument.mockRejectedValue(conflictErr);

    const response = await DELETE(new Request(`http://localhost/api/documents/${DOC_UUID}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: DOC_UUID }),
    });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe('CONFLICT');
    expect(body.error.message).toContain('Tài liệu này đã được dùng');
  });
});
