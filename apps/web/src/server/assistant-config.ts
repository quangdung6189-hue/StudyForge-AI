import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AIGateway, AIGatewayError, gatewayFromEnv } from '@studyforge/ai';

export interface StoredAssistantConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  updatedAt: string;
}

export interface AssistantConfigPublicDTO {
  source: 'custom' | 'env' | 'none';
  activeModel: string;
  activeBaseUrl: string;
  custom: {
    baseUrl: string;
    model: string;
    maskedKey: string;
    hasKey: boolean;
    updatedAt: string;
  } | null;
  env: {
    configured: boolean;
    baseUrl: string;
    model: string;
  };
}

function isDisallowedNonLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  if (host === '0.0.0.0' || host.endsWith('.local') || host.endsWith('.internal')) return true;

  // Reject IPv4 private / link-local / CGNAT / loopback ranges for non-localhost names
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // Reject IPv6 link-local / unique-local
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  return false;
}

export function validateAssistantBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL không hợp lệ. Ví dụ: https://api.openai.com/v1');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL không được chứa thông tin đăng nhập trực tiếp.');
  }
  const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase());
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhost)) {
    throw new Error('Base URL phải dùng HTTPS (chỉ cho phép HTTP với localhost / 127.0.0.1).');
  }
  if (isDisallowedNonLocalHost(parsed.hostname)) {
    throw new Error('Không cho phép kết nối tới địa chỉ mạng nội bộ ngoài localhost.');
  }
  return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
}

export const AssistantConfigPutSchema = z.strictObject({
  baseUrl: z.string().trim().min(8).max(300),
  apiKey: z.string().trim().max(400).optional(),
  model: z.string().trim().min(1).max(120),
});

export const AssistantConfigTestSchema = z.strictObject({
  baseUrl: z.string().trim().min(8).max(300),
  apiKey: z.string().trim().max(400).optional(),
  model: z.string().trim().min(1).max(120),
});

function getWorkspaceRoot(): string {
  let curr = path.resolve(process.cwd());
  for (let i = 0; i < 6; i++) {
    if (path.basename(curr) !== 'web' && path.basename(curr) !== 'apps') {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return path.resolve(process.cwd());
}

function getConfigDir(): string {
  const baseDir = process.env.PRIVATE_STORAGE_DIR
    ? path.resolve(process.env.PRIVATE_STORAGE_DIR)
    : path.join(getWorkspaceRoot(), '.data');
  return path.join(baseDir, 'assistant-configs');
}

function getUserConfigPath(userId: string): string {
  const fileId = createHash('sha256').update(`assistant-cfg:${userId}`).digest('hex');
  return path.join(getConfigDir(), `${fileId}.json`);
}

function getEncryptionKey(): Buffer {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.DATABASE_URL ||
    'studyforge-local-assistant-config-key-v1';
  return createHash('sha256').update(secret).digest();
}

function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptSecret(payload: string): string {
  const [ivB64, tagB64, dataB64] = payload.split('.');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Invalid encrypted credential');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivB64, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export async function readUserAssistantConfig(
  userId: string,
): Promise<StoredAssistantConfig | null> {
  if (!userId) return null;
  try {
    const raw = await fs.readFile(getUserConfigPath(userId), 'utf8');
    const parsed = JSON.parse(raw) as {
      baseUrl?: string;
      encryptedKey?: string;
      model?: string;
      updatedAt?: string;
    };
    if (!parsed.baseUrl || !parsed.encryptedKey || !parsed.model) return null;
    const apiKey = decryptSecret(parsed.encryptedKey);
    return {
      baseUrl: parsed.baseUrl,
      apiKey,
      model: parsed.model,
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function saveUserAssistantConfig(
  userId: string,
  input: z.infer<typeof AssistantConfigPutSchema>,
): Promise<StoredAssistantConfig> {
  const safeBaseUrl = validateAssistantBaseUrl(input.baseUrl);
  const existing = await readUserAssistantConfig(userId);
  const rawKey = input.apiKey?.trim() || existing?.apiKey || '';
  if (rawKey.length < 4) {
    throw new Error('Vui lòng nhập API Key hợp lệ (ít nhất 4 ký tự).');
  }

  const record = {
    baseUrl: safeBaseUrl,
    encryptedKey: encryptSecret(rawKey),
    model: input.model.trim(),
    updatedAt: new Date().toISOString(),
  };

  const dir = getConfigDir();
  await fs.mkdir(dir, { recursive: true });
  const target = getUserConfigPath(userId);
  const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(record), 'utf8');
  await fs.rename(tmp, target);

  return {
    baseUrl: record.baseUrl,
    apiKey: rawKey,
    model: record.model,
    updatedAt: record.updatedAt,
  };
}

export async function deleteUserAssistantConfig(userId: string): Promise<void> {
  try {
    await fs.unlink(getUserConfigPath(userId));
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
}

export async function getAssistantConfigPublic(
  userId: string,
): Promise<AssistantConfigPublicDTO> {
  const custom = await readUserAssistantConfig(userId);
  const envBaseUrl = (process.env.AI_BASE_URL ?? '').trim();
  const envApiKey = (process.env.AI_API_KEY ?? '').trim();
  const envModel = (process.env.AI_MODEL_GENERATE || 'ag/gemini-3.8-flash-high').trim();
  const envConfigured = Boolean(envBaseUrl && envApiKey && envModel);

  const source: AssistantConfigPublicDTO['source'] = custom
    ? 'custom'
    : envConfigured
      ? 'env'
      : 'none';

  return {
    source,
    activeModel: custom?.model ?? (envConfigured ? envModel : 'Chưa cấu hình model'),
    activeBaseUrl: custom?.baseUrl ?? envBaseUrl,
    custom: custom
      ? {
          baseUrl: custom.baseUrl,
          model: custom.model,
          maskedKey: maskApiKey(custom.apiKey),
          hasKey: Boolean(custom.apiKey),
          updatedAt: custom.updatedAt,
        }
      : null,
    env: {
      configured: envConfigured,
      baseUrl: envBaseUrl,
      model: envModel,
    },
  };
}

export async function resolveAssistantGateway(userId: string): Promise<AIGateway> {
  const custom = await readUserAssistantConfig(userId);
  if (custom) {
    return new AIGateway({
      baseUrl: custom.baseUrl,
      apiKey: custom.apiKey,
      generateModel: custom.model,
      reviewModel: custom.model,
      timeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 120000),
    });
  }
  return gatewayFromEnv();
}

export async function testAssistantConnection(
  userId: string,
  input: z.infer<typeof AssistantConfigTestSchema>,
): Promise<{ ok: true; model: string; baseUrl: string }> {
  const safeBaseUrl = validateAssistantBaseUrl(input.baseUrl);
  const existing = await readUserAssistantConfig(userId);
  const apiKey = input.apiKey?.trim() || existing?.apiKey || process.env.AI_API_KEY?.trim() || '';
  if (apiKey.length < 4) {
    throw new Error('Vui lòng nhập API Key để kiểm tra kết nối.');
  }

  const signal = AbortSignal.timeout(15000);
  let res: Response;
  try {
    res = await fetch(`${safeBaseUrl}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: input.model.trim(),
        stream: false,
        max_tokens: 12,
        messages: [{ role: 'user', content: 'Reply OK' }],
      }),
    });
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError';
    throw new AIGatewayError(
      timedOut ? 'TIMEOUT' : 'UPSTREAM',
      timedOut
        ? 'Quá thời gian phản hồi từ endpoint AI.'
        : 'Không kết nối được tới Base URL vừa nhập.',
    );
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new AIGatewayError('UPSTREAM', 'API Key không hợp lệ hoặc bị từ chối (HTTP 401/403).');
    }
    if (res.status === 404) {
      throw new AIGatewayError('UPSTREAM', 'Không tìm thấy endpoint hoặc model này (HTTP 404).');
    }
    throw new AIGatewayError('UPSTREAM', `Endpoint AI trả về lỗi HTTP ${res.status}.`);
  }

  return { ok: true, model: input.model.trim(), baseUrl: safeBaseUrl };
}
