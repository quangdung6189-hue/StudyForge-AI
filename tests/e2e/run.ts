import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBrowserHelper } from './harness/browser';
import {
  buildIsolatedEnv,
  cleanupTempDir,
  createTempDir,
  getE2eAuthRateLimit,
  provisionSqliteDb,
  readMailTokens,
} from './harness/env';
import { createFixtures, createSharedUserResolver, registerUser } from './harness/fixtures';
import { createHttpClient } from './harness/http';
import { startMockAiServer } from './harness/mock-ai';
import { findFreePort, startServer } from './harness/server';
import type {
  E2ECase,
  E2EContext,
  E2ESuite,
  FeatureId,
  MilestoneTag,
  Tier,
} from './harness/types';

interface CliOptions {
  tier: Tier | 'all';
  tag?: MilestoneTag;
  feature?: FeatureId;
  filter?: string;
  hasExplicitSelection: boolean;
  smokeHarness: boolean;
  list: boolean;
}

const VALID_FEATURES = new Set<FeatureId>([
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
]);
const VALID_TAGS = new Set<MilestoneTag>(['NOW', 'M1', 'M2', 'M3', 'M4', 'M5']);

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    tier: 'all',
    hasExplicitSelection: false,
    smokeHarness: false,
    list: false,
  };

  for (const arg of argv) {
    if (arg === '--smoke-harness') {
      opts.smokeHarness = true;
    } else if (arg === '--list') {
      opts.list = true;
    } else if (arg.startsWith('--tier=')) {
      const val = arg.slice(7).trim().toLowerCase();
      if (val === 'all') {
        opts.tier = 'all';
      } else {
        const num = Number(val);
        if (num !== 1 && num !== 2 && num !== 3 && num !== 4) {
          throw new Error(`Invalid --tier=${val}. Expected 1|2|3|4|all`);
        }
        opts.tier = num;
      }
      opts.hasExplicitSelection = true;
    } else if (arg.startsWith('--tag=')) {
      const val = arg.slice(6).trim().toUpperCase() as MilestoneTag;
      if (!VALID_TAGS.has(val)) {
        throw new Error(`Invalid --tag=${val}. Expected NOW|M1|M2|M3|M4|M5`);
      }
      opts.tag = val;
      opts.hasExplicitSelection = true;
    } else if (arg.startsWith('--feature=')) {
      const val = arg.slice(10).trim().toUpperCase() as FeatureId;
      if (!VALID_FEATURES.has(val)) {
        throw new Error(`Invalid --feature=${val}. Expected F1..F10`);
      }
      opts.feature = val;
      opts.hasExplicitSelection = true;
    } else if (arg.startsWith('--filter=')) {
      opts.filter = arg.slice(9);
      opts.hasExplicitSelection = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: npx tsx tests/e2e/run.ts [--tier=1|2|3|4|all] [--tag=NOW|M1..M5] [--feature=F1..F10] [--filter=<text>] [--smoke-harness] [--list]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

async function discoverSuites(): Promise<E2ESuite[]> {
  const suitesDir = path.resolve('tests/e2e/suites');
  if (!existsSync(suitesDir)) return [];

  const files = readdirSync(suitesDir)
    .filter(name => name.endsWith('.e2e.ts'))
    .sort((a, b) => a.localeCompare(b));

  const suites: E2ESuite[] = [];
  for (const file of files) {
    const absPath = path.join(suitesDir, file);
    const mod = (await import(pathToFileURL(absPath).href)) as {
      suite?: E2ESuite;
      default?: E2ESuite;
    };
    const suite = mod.suite ?? mod.default;
    if (!suite || !Array.isArray(suite.cases)) {
      throw new Error(`Suite file ${file} must export 'suite' or default E2ESuite`);
    }
    suites.push(suite);
  }
  return suites;
}

function filterCases(suites: E2ESuite[], opts: CliOptions): E2ECase[] {
  const allCases = suites.flatMap(s => s.cases);
  return allCases.filter(c => {
    if (opts.tier !== 'all' && c.tier !== opts.tier) return false;
    if (opts.tag && c.milestoneTag !== opts.tag) return false;
    if (opts.feature && c.feature !== opts.feature) return false;
    if (opts.filter) {
      const needle = opts.filter.toLowerCase();
      if (
        !c.id.toLowerCase().includes(needle) &&
        !c.title.toLowerCase().includes(needle)
      ) {
        return false;
      }
    }
    return true;
  });
}

async function runHarnessSmoke(ctx: E2EContext): Promise<void> {
  const start = Date.now();
  console.log('[SMOKE] Running E2E harness self-verification...');

  // 1. Health endpoint
  const client = ctx.createClient();
  const healthRes = await client.get<{ ok: boolean; database: string }>('/api/health');
  const health = client.expectJson(healthRes, 200);
  assert.equal(health.ok, true, 'Health check ok must be true');

  // 2. Mock AI JSON + SSE stream verification
  const aiClient = createHttpClient(ctx.mockAiUrl);
  const aiJsonRes = await aiClient.post<{
    choices: Array<{ message: { content: string } }>;
  }>('/chat/completions', {
    model: 'mock-model',
    stream: false,
    response_format: { type: 'json_schema', json_schema: { name: 'StudyForgeGrade' } },
    messages: [
      { role: 'system', content: 'Grade' },
      { role: 'user', content: '<student_answer>Test</student_answer>' },
    ],
  });
  const aiJson = aiClient.expectJson(aiJsonRes, 200);
  const parsedGrade = JSON.parse(aiJson.choices[0].message.content) as {
    fraction: number;
    feedback: string;
  };
  assert.equal(typeof parsedGrade.fraction, 'number');
  assert.ok(parsedGrade.feedback.length > 0);

  const aiStreamRes = await aiClient.post('/chat/completions', {
    model: 'mock-model',
    stream: true,
    messages: [
      { role: 'system', content: 'Tutor' },
      { role: 'user', content: 'Explain x^2+1=0' },
    ],
  });
  assert.equal(aiStreamRes.status, 200);
  assert.ok(aiStreamRes.text.includes('data: [DONE]'));

  // 3. Register user + verify session cookie via /api/auth/me
  const reg = await ctx.registerUser({ role: 'teacher' });
  const meRes = await reg.client.get<{ user: { id: string; email: string; role: string } }>(
    '/api/auth/me',
  );
  const me = reg.client.expectJson(meRes, 200);
  assert.equal(me.user.id, reg.user.id);
  assert.equal(me.user.role, 'teacher');

  // 4. Fixtures sanity check
  assert.ok(ctx.fixtures.txtExam().length > 100);
  const docx = await ctx.fixtures.docxBuffer({ includeMath: true, includeImage: true });
  assert.equal(docx.subarray(0, 2).toString('ascii'), 'PK');
  assert.equal(ctx.fixtures.pdfBuffer().subarray(0, 5).toString('ascii'), '%PDF-');
  assert.equal(ctx.fixtures.pngBuffer().subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(ctx.fixtures.wavBuffer().subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(ctx.fixtures.malformedCfbf()[0], 0xd0);
  assert.equal(ctx.fixtures.fakePdfExe().subarray(0, 2).toString('ascii'), 'MZ');
  assert.equal(ctx.fixtures.zipBombDocx().subarray(0, 2).toString('ascii'), 'PK');

  // 5. Playwright Chromium launch + render /sign-in on desktop & mobile
  for (const viewport of ['desktop', 'mobile'] as const) {
    await ctx.browser.withPage({ viewport }, async ({ page, tracker }) => {
      await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
      await page.locator('#auth-email').waitFor({ state: 'visible', timeout: 15_000 });
      ctx.browser.assertCleanRuntime(tracker);
      await ctx.browser.assertNoHorizontalOverflow(page);
    });
  }

  console.log(`[PASS] HARNESS-SMOKE (${Date.now() - start}ms)`);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const suites =
    opts.smokeHarness && !opts.hasExplicitSelection && !opts.list
      ? []
      : await discoverSuites();
  const matchedCases = filterCases(suites, opts);

  if (opts.list) {
    console.log(`Discovered ${suites.length} suite(s), ${matchedCases.length} matching case(s):`);
    for (const c of matchedCases) {
      console.log(`  [T${c.tier}][${c.feature}][${c.milestoneTag}] ${c.id}: ${c.title}`);
    }
    return;
  }

  const cases = opts.smokeHarness && !opts.hasExplicitSelection ? [] : matchedCases;

  if (!opts.smokeHarness && cases.length === 0) {
    console.log('No matching E2E cases found in tests/e2e/suites/.');
    return;
  }

  const tempDir = createTempDir();
  const externalBaseUrl = process.env.E2E_BASE_URL?.trim();

  let mockAi: Awaited<ReturnType<typeof startMockAiServer>> | null = null;
  let server: Awaited<ReturnType<typeof startServer>> | null = null;
  let browser: ReturnType<typeof createBrowserHelper> | null = null;

  let cleaning = false;
  const cleanupAll = async () => {
    if (cleaning) return;
    cleaning = true;
    await browser?.close().catch(err => console.error('Browser close error:', err));
    await server?.close().catch(err => console.error('Server close error:', err));
    await mockAi?.close().catch(err => console.error('Mock AI close error:', err));
    await cleanupTempDir(tempDir).catch(err => console.error('Temp cleanup error:', err));
  };

  const onSignal = (sig: NodeJS.Signals) => {
    console.error(`\nReceived ${sig}, cleaning up isolated E2E resources...`);
    void cleanupAll().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  let smokeFailures = 0;
  let suiteFailures = 0;

  try {
    mockAi = await startMockAiServer();
    const port = await findFreePort();
    const baseUrl = externalBaseUrl
      ? externalBaseUrl.replace(/\/+$/, '')
      : `http://127.0.0.1:${port}`;
    const env = buildIsolatedEnv({
      tempDir,
      baseUrl,
      mockAiUrl: mockAi.url,
    });

    if (!externalBaseUrl) {
      console.log(`[E2E] Provisioning isolated SQLite DB in ${tempDir}...`);
      provisionSqliteDb(env);
    }

    console.log(
      `[E2E] Starting Next.js server (${externalBaseUrl ? 'external' : process.env.E2E_SERVER_MODE ?? 'auto'}) at ${baseUrl}...`,
    );
    server = await startServer({ port, env, externalBaseUrl });
    console.log(`[E2E] Server ready (${server.mode}) at ${server.baseUrl}`);

    browser = createBrowserHelper(server.baseUrl);
    const fixtures = createFixtures();
    const registerFn = (regOpts?: {
      role?: 'student' | 'teacher';
      name?: string;
      email?: string;
      password?: string;
    }) => registerUser(() => createHttpClient(server!.baseUrl), regOpts);
    const sharedUser = createSharedUserResolver(registerFn);

    const ctx: E2EContext = {
      baseUrl: server.baseUrl,
      tempDir,
      mockAiUrl: mockAi.url,
      authRateLimit: getE2eAuthRateLimit(),
      createClient: () => createHttpClient(server!.baseUrl),
      registerUser: registerFn,
      sharedUser,
      readMailTokens: email => readMailTokens(tempDir, email),
      fixtures,
      browser,
    };

    if (opts.smokeHarness) {
      try {
        await runHarnessSmoke(ctx);
      } catch (err) {
        smokeFailures += 1;
        console.error('[FAIL] HARNESS-SMOKE');
        console.error(err instanceof Error ? err.stack ?? err.message : err);
      }
    }

    const tierStats = new Map<Tier, { pass: number; fail: number }>();
    const featureStats = new Map<FeatureId, { pass: number; fail: number }>();

    for (const testCase of cases) {
      const start = Date.now();
      const tStat = tierStats.get(testCase.tier) ?? { pass: 0, fail: 0 };
      const fStat = featureStats.get(testCase.feature) ?? { pass: 0, fail: 0 };

      try {
        await testCase.run(ctx);
        const ms = Date.now() - start;
        tStat.pass += 1;
        fStat.pass += 1;
        console.log(
          `[PASS] [T${testCase.tier}][${testCase.feature}][${testCase.milestoneTag}] ${testCase.id} — ${testCase.title} (${ms}ms)`,
        );
      } catch (err) {
        const ms = Date.now() - start;
        suiteFailures += 1;
        tStat.fail += 1;
        fStat.fail += 1;
        console.error(
          `[FAIL] [T${testCase.tier}][${testCase.feature}][${testCase.milestoneTag}] ${testCase.id} — ${testCase.title} (${ms}ms)`,
        );
        console.error(err instanceof Error ? err.stack ?? err.message : err);
      }

      tierStats.set(testCase.tier, tStat);
      featureStats.set(testCase.feature, fStat);
    }

    if (cases.length > 0) {
      console.log('\n=== E2E Summary ===');
      for (const tier of [1, 2, 3, 4] as Tier[]) {
        const stat = tierStats.get(tier);
        if (stat) console.log(`  Tier ${tier}: ${stat.pass} passed, ${stat.fail} failed`);
      }
      for (const feat of [...featureStats.keys()].sort()) {
        const stat = featureStats.get(feat)!;
        console.log(`  ${feat}: ${stat.pass} passed, ${stat.fail} failed`);
      }
      console.log(`Total: ${cases.length - suiteFailures} passed, ${suiteFailures} failed`);
    }
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanupAll();
  }

  process.exitCode = smokeFailures + suiteFailures === 0 ? 0 : 1;
}

main().catch(err => {
  console.error('[E2E FATAL]', err instanceof Error ? err.stack ?? err.message : err);
  process.exitCode = 1;
});
