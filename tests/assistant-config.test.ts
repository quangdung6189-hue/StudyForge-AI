import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authMock = vi.hoisted(() => ({ requireUser: vi.fn() }));
vi.mock('@/server/auth', () => ({ requireUser: authMock.requireUser }));

import {
  deleteUserAssistantConfig,
  getAssistantConfigPublic,
  maskApiKey,
  readUserAssistantConfig,
  saveUserAssistantConfig,
  validateAssistantBaseUrl,
} from '../apps/web/src/server/assistant-config';
import { DELETE, GET, POST, PUT } from '../apps/web/src/app/api/assistant/config/route';

let tempStorageDir = '';

beforeEach(async () => {
  vi.resetAllMocks();
  tempStorageDir = await mkdtemp(path.join(os.tmpdir(), 'sf-assistant-cfg-'));
  vi.stubEnv('PRIVATE_STORAGE_DIR', tempStorageDir);
  vi.stubEnv('AUTH_SECRET', 'test-assistant-config-secret-key-32-chars');
  authMock.requireUser.mockResolvedValue({ id: 'user-cfg-1' });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (tempStorageDir) {
    await rm(tempStorageDir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('Assistant custom Key / Base URL / Model configuration', () => {
  it('validates HTTPS and localhost endpoints while blocking non-local private networks (SSRF)', () => {
    expect(validateAssistantBaseUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
    expect(validateAssistantBaseUrl('http://localhost:20128/v1')).toBe('http://localhost:20128/v1');
    expect(validateAssistantBaseUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1');

    expect(() => validateAssistantBaseUrl('http://api.openai.com/v1')).toThrow();
    expect(() => validateAssistantBaseUrl('https://169.254.169.254/latest')).toThrow();
    expect(() => validateAssistantBaseUrl('https://10.0.0.5/v1')).toThrow();
    expect(() => validateAssistantBaseUrl('https://192.168.1.10/v1')).toThrow();
    expect(() => validateAssistantBaseUrl('https://user:pass@api.openai.com/v1')).toThrow();
  });

  it('encrypts API keys at rest on server and returns only masked keys to client DTO', async () => {
    await saveUserAssistantConfig('user-cfg-1', {
      baseUrl: 'https://api.openai.com/v1/',
      apiKey: 'sk-proj-secret1234567890abcd',
      model: 'gpt-4o-mini',
    });

    const rawDecrypted = await readUserAssistantConfig('user-cfg-1');
    expect(rawDecrypted?.baseUrl).toBe('https://api.openai.com/v1');
    expect(rawDecrypted?.apiKey).toBe('sk-proj-secret1234567890abcd');
    expect(rawDecrypted?.model).toBe('gpt-4o-mini');

    const publicDto = await getAssistantConfigPublic('user-cfg-1');
    expect(publicDto.source).toBe('custom');
    expect(publicDto.activeModel).toBe('gpt-4o-mini');
    expect(publicDto.custom?.maskedKey).toBe(maskApiKey('sk-proj-secret1234567890abcd'));
    expect(JSON.stringify(publicDto)).not.toContain('secret1234567890');
  });

  it('enforces auth on /api/assistant/config and supports GET -> PUT -> preserve key -> POST test -> DELETE reset', async () => {
    authMock.requireUser.mockRejectedValueOnce({ code: 'UNAUTHORIZED' });
    expect((await GET()).status).toBe(401);

    // PUT new custom config
    const putRes = await PUT(
      new Request('http://localhost/api/assistant/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: 'https://openrouter.ai/api/v1',
          apiKey: 'sk-or-v1-livekey-9999',
          model: 'google/gemini-2.5-flash',
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const putData = await putRes.json();
    expect(putData.source).toBe('custom');
    expect(putData.custom.maskedKey).toBe('sk-o••••9999');

    // Update model while leaving apiKey empty -> preserves previously saved key
    const updateModelRes = await PUT(
      new Request('http://localhost/api/assistant/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openai/gpt-4o-mini',
        }),
      }),
    );
    expect(updateModelRes.status).toBe(200);
    const saved = await readUserAssistantConfig('user-cfg-1');
    expect(saved?.apiKey).toBe('sk-or-v1-livekey-9999');
    expect(saved?.model).toBe('openai/gpt-4o-mini');

    // POST test connection uses saved key if omitted
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const testRes = await POST(
      new Request('http://localhost/api/assistant/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'openai/gpt-4o-mini',
        }),
      }),
    );
    expect(testRes.status).toBe(200);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer sk-or-v1-livekey-9999');

    // DELETE removes custom config and falls back cleanly
    const delRes = await DELETE();
    expect(delRes.status).toBe(200);
    const afterDel = await readUserAssistantConfig('user-cfg-1');
    expect(afterDel).toBeNull();
    await deleteUserAssistantConfig('user-cfg-1');
  });
});
