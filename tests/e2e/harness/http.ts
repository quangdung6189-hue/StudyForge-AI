import assert from 'node:assert/strict';
import type {
  HttpClient,
  HttpResponse,
  MultipartField,
  RequestOptions,
} from './types';

function extractSetCookies(headers: Headers): string[] {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function applySetCookies(jar: Map<string, string>, headers: Headers): void {
  for (const rawCookie of extractSetCookies(headers)) {
    const parts = rawCookie.split(';').map(part => part.trim());
    const pair = parts[0];
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1).trim();

    let shouldDelete = value === '';
    for (const attr of parts.slice(1)) {
      const lower = attr.toLowerCase();
      if (lower.startsWith('max-age=')) {
        const maxAge = Number(lower.slice(8));
        if (!Number.isNaN(maxAge) && maxAge <= 0) shouldDelete = true;
      } else if (lower.startsWith('expires=')) {
        const expiresMs = Date.parse(attr.slice(8));
        if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) shouldDelete = true;
      }
    }

    if (shouldDelete) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

function resolveUrl(baseUrl: string, targetPath: string): string {
  if (/^https?:\/\//i.test(targetPath)) return targetPath;
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  return `${normalizedBase}${normalizedPath}`;
}

export function createHttpClient(baseUrl: string): HttpClient {
  const cookies = new Map<string, string>();
  const defaultHeaders = new Map<string, string>();

  async function request<T = unknown>(
    method: string,
    targetPath: string,
    body?: unknown,
    opts?: RequestOptions & { rawBody?: BodyInit; omitContentType?: boolean },
  ): Promise<HttpResponse<T>> {
    let currentUrl = resolveUrl(baseUrl, targetPath);
    let currentMethod = method.toUpperCase();
    let currentBody: BodyInit | undefined = opts?.rawBody;
    let contentTypeHeader: string | undefined;

    if (currentBody === undefined && body !== undefined) {
      if (typeof body === 'string') {
        currentBody = body;
        contentTypeHeader = 'text/plain; charset=utf-8';
      } else if (body instanceof Uint8Array) {
        currentBody = new Uint8Array(body);
        contentTypeHeader = 'application/octet-stream';
      } else {
        currentBody = JSON.stringify(body);
        contentTypeHeader = 'application/json';
      }
    }

    const redirectMode = opts?.redirect ?? 'follow';
    const maxRedirects = redirectMode === 'follow' ? 10 : 0;

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const headers = new Headers();
      for (const [k, v] of defaultHeaders.entries()) headers.set(k, v);
      if (opts?.headers) {
        for (const [k, v] of Object.entries(opts.headers)) headers.set(k, v);
      }
      if (!opts?.omitContentType && contentTypeHeader && !headers.has('content-type')) {
        headers.set('content-type', contentTypeHeader);
      }
      if (cookies.size > 0) {
        const cookieStr = [...cookies.entries()]
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
        headers.set('cookie', cookieStr);
      }

      const res = await fetch(currentUrl, {
        method: currentMethod,
        headers,
        body: currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : currentBody,
        redirect: redirectMode === 'error' ? 'error' : 'manual',
        signal: opts?.signal,
      });

      applySetCookies(cookies, res.headers);

      const isRedirect = res.status >= 300 && res.status < 400;
      const location = res.headers.get('location');
      if (isRedirect && location && hop < maxRedirects && redirectMode === 'follow') {
        // Consume body before following redirect
        await res.arrayBuffer().catch(() => {});
        currentUrl = new URL(location, currentUrl).toString();
        if (res.status === 301 || res.status === 302 || res.status === 303) {
          currentMethod = 'GET';
          currentBody = undefined;
          contentTypeHeader = undefined;
        }
        continue;
      }

      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const text = buffer.toString('utf8');
      let json: T | null = null;
      if (text.trim().length > 0) {
        try {
          json = JSON.parse(text) as T;
        } catch {
          json = null;
        }
      }

      return {
        status: res.status,
        ok: res.ok,
        headers: res.headers,
        text,
        json,
        buffer,
        url: currentUrl,
      };
    }

    throw new Error(`Exceeded maximum redirects (${maxRedirects}) for ${targetPath}`);
  }

  return {
    cookies,
    setHeader(name: string, value: string) {
      defaultHeaders.set(name, value);
    },
    deleteHeader(name: string) {
      defaultHeaders.delete(name);
    },
    clearCookies() {
      cookies.clear();
    },
    getCookie(name: string) {
      return cookies.get(name);
    },
    setCookie(name: string, value: string) {
      cookies.set(name, value);
    },
    get<T = unknown>(targetPath: string, opts?: RequestOptions) {
      return request<T>('GET', targetPath, undefined, opts);
    },
    post<T = unknown>(targetPath: string, body?: unknown, opts?: RequestOptions) {
      return request<T>('POST', targetPath, body, opts);
    },
    put<T = unknown>(targetPath: string, body?: unknown, opts?: RequestOptions) {
      return request<T>('PUT', targetPath, body, opts);
    },
    patch<T = unknown>(targetPath: string, body?: unknown, opts?: RequestOptions) {
      return request<T>('PATCH', targetPath, body, opts);
    },
    delete<T = unknown>(targetPath: string, body?: unknown, opts?: RequestOptions) {
      return request<T>('DELETE', targetPath, body, opts);
    },
    postMultipart<T = unknown>(
      targetPath: string,
      fields: MultipartField[],
      opts?: RequestOptions,
    ) {
      const form = new FormData();
      for (const field of fields) {
        if ('value' in field) {
          form.append(field.name, field.value);
        } else {
          const bytes =
            typeof field.data === 'string'
              ? Buffer.from(field.data, 'utf8')
              : field.data;
          const file = new File([new Uint8Array(bytes)], field.filename, {
            type: field.contentType,
          });
          form.append(field.name, file);
        }
      }
      return request<T>('POST', targetPath, undefined, {
        ...opts,
        rawBody: form,
        omitContentType: true,
      });
    },
    putBinary<T = unknown>(
      targetPath: string,
      body: Buffer | Uint8Array,
      contentType = 'application/octet-stream',
      opts?: RequestOptions,
    ) {
      return request<T>('PUT', targetPath, undefined, {
        ...opts,
        headers: {
          ...(opts?.headers ?? {}),
          'content-type': contentType,
        },
        rawBody: new Uint8Array(body),
      });
    },
    async streamNdjson<TEvent = Record<string, unknown>>(
      targetPath: string,
      body?: unknown,
      opts?: RequestOptions,
    ) {
      const url = resolveUrl(baseUrl, targetPath);
      const headers = new Headers();
      for (const [k, v] of defaultHeaders.entries()) headers.set(k, v);
      if (opts?.headers) {
        for (const [k, v] of Object.entries(opts.headers)) headers.set(k, v);
      }
      if (!headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
      if (cookies.size > 0) {
        headers.set(
          'cookie',
          [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
        );
      }

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: opts?.signal,
      });
      applySetCookies(cookies, res.headers);

      const raw = await res.text();
      const events: TEvent[] = [];
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          events.push(JSON.parse(trimmed) as TEvent);
        } catch {
          // Non-JSON line (e.g., JSON error payload or partial line)
        }
      }

      return {
        status: res.status,
        headers: res.headers,
        events,
        raw,
      };
    },
    expectJson<T = unknown>(
      res: HttpResponse<T>,
      expectedStatus: number | number[],
    ): T {
      const allowed = Array.isArray(expectedStatus)
        ? expectedStatus
        : [expectedStatus];
      assert.ok(
        allowed.includes(res.status),
        `Expected HTTP ${allowed.join('/')} for ${res.url}, got ${res.status}. Body: ${res.text.slice(0, 600)}`,
      );
      assert.ok(
        res.json !== null,
        `Expected JSON body from ${res.url} (status ${res.status}), got: ${res.text.slice(0, 400)}`,
      );
      return res.json;
    },
  };
}
