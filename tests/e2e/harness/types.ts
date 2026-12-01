import type { BrowserContext, Page } from 'playwright';

export type Tier = 1 | 2 | 3 | 4;

export type FeatureId =
  | 'F1'
  | 'F2'
  | 'F3'
  | 'F4'
  | 'F5'
  | 'F6'
  | 'F7'
  | 'F8'
  | 'F9'
  | 'F10';

export type MilestoneTag = 'NOW' | 'M1' | 'M2' | 'M3' | 'M4' | 'M5';

export type ViewportName = 'desktop' | 'tablet' | 'mobile';

export interface HttpResponse<T = unknown> {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
  json: T | null;
  buffer: Buffer;
  url: string;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  redirect?: 'follow' | 'manual' | 'error';
  signal?: AbortSignal;
}

export type MultipartField =
  | { name: string; value: string }
  | {
      name: string;
      filename: string;
      contentType: string;
      data: Buffer | Uint8Array | string;
    };

export interface HttpClient {
  readonly cookies: Map<string, string>;
  setHeader(name: string, value: string): void;
  deleteHeader(name: string): void;
  clearCookies(): void;
  getCookie(name: string): string | undefined;
  setCookie(name: string, value: string): void;
  get<T = unknown>(path: string, opts?: RequestOptions): Promise<HttpResponse<T>>;
  post<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<HttpResponse<T>>;
  put<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<HttpResponse<T>>;
  patch<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<HttpResponse<T>>;
  delete<T = unknown>(path: string, body?: unknown, opts?: RequestOptions): Promise<HttpResponse<T>>;
  postMultipart<T = unknown>(
    path: string,
    fields: MultipartField[],
    opts?: RequestOptions,
  ): Promise<HttpResponse<T>>;
  putBinary<T = unknown>(
    path: string,
    body: Buffer | Uint8Array,
    contentType?: string,
    opts?: RequestOptions,
  ): Promise<HttpResponse<T>>;
  streamNdjson<TEvent = Record<string, unknown>>(
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<{ status: number; headers: Headers; events: TEvent[]; raw: string }>;
  expectJson<T = unknown>(res: HttpResponse<T>, expectedStatus: number | number[]): T;
}

export interface RegisteredUser {
  client: HttpClient;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
  };
  password: string;
}

export interface MailArtifact {
  to: string;
  subject: string;
  token?: string;
  url?: string;
  text?: string;
  html?: string;
  filePath: string;
  raw: unknown;
}

export interface RuntimeTracker {
  pageErrors: string[];
  consoleErrors: string[];
  failedRequests: string[];
  httpErrors: Array<{ url: string; status: number; method: string }>;
}

export interface PageCallbackArg {
  page: Page;
  context: BrowserContext;
  tracker: RuntimeTracker;
  signInViaApi(credsOrClient: { email: string; password: string } | HttpClient): Promise<void>;
  signInViaUi(email: string, password: string): Promise<void>;
}

export interface WithPageOptions {
  viewport: ViewportName;
  reducedMotion?: boolean;
  user?: { email: string; password: string } | HttpClient;
}

export interface CleanRuntimeOptions {
  allowStatuses?: Array<{ status: number; urlPattern?: RegExp }>;
  allowConsolePatterns?: RegExp[];
  allowFailedRequests?: RegExp[];
}

export interface BrowserHelper {
  withPage<T = void>(
    opts: WithPageOptions,
    fn: (arg: PageCallbackArg) => Promise<T>,
  ): Promise<T>;
  assertCleanRuntime(tracker: RuntimeTracker, opts?: CleanRuntimeOptions): void;
  assertNoHorizontalOverflow(page: Page): Promise<void>;
  assertMobileInputFontSize(page: Page): Promise<void>;
  assertMinReadableFontSize(page: Page, minPx?: number): Promise<void>;
  assertTouchTargets(page: Page, selector?: string): Promise<void>;
  assertModalFocusTrap(
    page: Page,
    openTriggerSelector: string,
    closeKey?: string,
  ): Promise<void>;
  assertReducedMotionVisible(page: Page, selector?: string): Promise<void>;
  close(): Promise<void>;
}

export interface FixturesHelper {
  txtExam(opts?: {
    title?: string;
    includeMath?: boolean;
    includeAllTypes?: boolean;
  }): Buffer;
  docxBuffer(opts?: {
    title?: string;
    paragraphs?: string[];
    includeMath?: boolean;
    includeImage?: boolean;
    markCorrectColor?: boolean;
  }): Promise<Buffer>;
  pdfBuffer(text?: string): Buffer;
  pngBuffer(): Buffer;
  wavBuffer(durationMs?: number): Buffer;
  malformedCfbf(): Buffer;
  fakePdfExe(): Buffer;
  zipBombDocx(): Buffer;
}

export interface E2EContext {
  baseUrl: string;
  tempDir: string;
  mockAiUrl: string;
  authRateLimit: number;
  createClient(): HttpClient;
  registerUser(opts?: {
    role?: 'student' | 'teacher';
    name?: string;
    email?: string;
    password?: string;
  }): Promise<RegisteredUser>;
  sharedUser(
    slot: string,
    opts?: {
      role?: 'student' | 'teacher';
      name?: string;
      password?: string;
    },
  ): Promise<RegisteredUser>;
  readMailTokens(email?: string): Promise<MailArtifact[]>;
  fixtures: FixturesHelper;
  browser: BrowserHelper;
}

export interface E2ECase {
  id: string;
  feature: FeatureId;
  tier: Tier;
  milestoneTag: MilestoneTag;
  title: string;
  run: (ctx: E2EContext) => Promise<void>;
}

export interface E2ESuite {
  tier: Tier;
  name: string;
  cases: E2ECase[];
}
