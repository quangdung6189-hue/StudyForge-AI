const PLACEHOLDER = '[đã lược bỏ thông tin hệ thống]';
const MAX_TEXT_REPLY = 24_000;

function configuredSecrets(env: Record<string, string | undefined>): string[] {
  const values = [env.AI_API_KEY, env.AI_BASE_URL, env.GOOGLE_CLIENT_SECRET, env.AUTH_SECRET, env.SMTP_PASSWORD, env.DOCLING_API_KEY];
  for (const connection of [env.DATABASE_URL, env.DIRECT_URL, env.POSTGRES_URL]) {
    if (!connection || !/^postgres(?:ql)?:\/\//i.test(connection)) continue;
    values.push(connection);
    try {
      const url = new URL(connection);
      values.push(url.hostname, url.password, decodeURIComponent(url.password));
    } catch { /* The entire configured string is already covered. */ }
  }
  return [...new Set(values.filter((value): value is string => Boolean(value && value.length >= 8)))].sort((a, b) => b.length - a.length);
}

const credentialPatterns = [
  /\bpostgres(?:ql)?:\/\/[^\s<>"'`]+/gi,
  /\bBearer[ \t]+[\w.+/=-]{8,}/gi,
  /\b(?:npg_|GOCSPX-|sk-)[A-Za-z0-9_-]{8,}/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  /\b(?:studyforge_session|studyforge_google_oauth|sf_guest_exam)\s*=\s*[^\s;,<>"'`]+/gi,
  /\b[a-f0-9]{48,}\b/gi,
];
const diagnosticPatterns = [
  /\/api\/[\w/{%.-][^\s<>"'`)\]]*/gi,
  /\b(?:AI_(?:API_KEY|BASE_URL|MODEL_\w+)|DATABASE_URL|DIRECT_URL|POSTGRES_URL|GOOGLE_CLIENT_(?:ID|SECRET)|COOKIE_SECURE|SESSION_TTL_DAYS|AUTH_SECRET|SMTP_PASSWORD)\b/gi,
  /\bP\d{4}\b/g,
  /\bprisma(?:clientinitializationerror|clientknownrequesterror)\b/gi,
];

export function createAssistantTextFilter(env: Record<string, string | undefined> = process.env) {
  const literals = configuredSecrets(env);
  const literalPattern = literals.length
    ? new RegExp(literals.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
    : null;
  const redact = (text: string, diagnostics = false) => {
    // Run structured matches first, so the username or remainder of a DSN is not left behind.
    const patterns = diagnostics ? [...credentialPatterns, ...diagnosticPatterns] : credentialPatterns;
    const result = patterns.reduce((acc, pattern) => acc.replace(pattern, PLACEHOLDER), text);
    return literalPattern ? result.replace(literalPattern, PLACEHOLDER) : result;
  };
  return { redact };
}

/** Provider chunks are untrusted. Release no text until the entire bounded reply is filtered. */
export async function collectAssistantReply(chunks: AsyncIterable<string>, filter: ReturnType<typeof createAssistantTextFilter>, signal: AbortSignal) {
  let reply = '';
  for await (const part of chunks) {
    signal.throwIfAborted();
    if (part.length > MAX_TEXT_REPLY - reply.length) throw new Error('Assistant reply exceeded its limit');
    reply += part;
  }
  signal.throwIfAborted();
  if (!reply.trim()) throw new Error('Empty assistant reply');
  return filter.redact(reply, true);
}
