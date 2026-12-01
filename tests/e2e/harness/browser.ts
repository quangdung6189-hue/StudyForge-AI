import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { createHttpClient } from './http';
import type {
  BrowserHelper,
  CleanRuntimeOptions,
  HttpClient,
  PageCallbackArg,
  RuntimeTracker,
  ViewportName,
  WithPageOptions,
} from './types';

function resolveFallbackBrowserLaunch(): {
  channel?: string;
  executablePath?: string;
} {
  const envChannel = process.env.PLAYWRIGHT_CHANNEL?.trim();
  if (envChannel) return { channel: envChannel };

  try {
    const defaultExe = chromium.executablePath();
    if (defaultExe && existsSync(defaultExe)) {
      return {};
    }
  } catch {
    // Ignore and search fallback locations
  }

  // Search local ms-playwright cache for installed headless shell / chromium revisions
  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() ||
    (process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'ms-playwright')
      : '');
  if (cacheRoot && existsSync(cacheRoot)) {
    const dirs = readdirSync(cacheRoot).sort().reverse();
    for (const dir of dirs) {
      if (dir.startsWith('chromium_headless_shell-')) {
        const candidate = path.join(
          cacheRoot,
          dir,
          'chrome-headless-shell-win64',
          'chrome-headless-shell.exe',
        );
        if (existsSync(candidate)) return { executablePath: candidate };
      }
    }
    for (const dir of dirs) {
      if (dir.startsWith('chromium-')) {
        const candidate = path.join(cacheRoot, dir, 'chrome-win64', 'chrome.exe');
        if (existsSync(candidate)) return { executablePath: candidate };
      }
    }
  }

  // Fallback to system Chrome / Edge channels (matches scripts/test_auth_browser.mjs)
  if (
    process.platform === 'win32' &&
    existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  ) {
    return { channel: 'chrome' };
  }
  if (
    process.platform === 'win32' &&
    existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
  ) {
    return { channel: 'msedge' };
  }

  return { channel: 'chrome' };
}

const VIEWPORTS: Record<ViewportName, BrowserContextOptions> = {
  desktop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 768, height: 1024 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  },
};

function isHttpClient(value: unknown): value is HttpClient {
  return (
    typeof value === 'object' &&
    value !== null &&
    'cookies' in value &&
    (value as HttpClient).cookies instanceof Map
  );
}

export function createBrowserHelper(baseUrl: string): BrowserHelper {
  let browserPromise: Promise<Browser> | null = null;

  async function getBrowser(): Promise<Browser> {
    if (!browserPromise) {
      const launchOpts = resolveFallbackBrowserLaunch();
      browserPromise = chromium
        .launch({
          headless: true,
          ...launchOpts,
        })
        .catch(err => {
          browserPromise = null;
          throw err;
        });
    }
    return browserPromise;
  }

  return {
    async withPage<T = void>(
      opts: WithPageOptions,
      fn: (arg: PageCallbackArg) => Promise<T>,
    ): Promise<T> {
      const browser = await getBrowser();
      const vp = VIEWPORTS[opts.viewport];
      const context = await browser.newContext({
        ...vp,
        baseURL: baseUrl,
        reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference',
      });

      const tracker: RuntimeTracker = {
        pageErrors: [],
        consoleErrors: [],
        failedRequests: [],
        httpErrors: [],
      };

      const signInViaApi = async (
        credsOrClient: { email: string; password: string } | HttpClient,
      ): Promise<void> => {
        let cookiesMap: Map<string, string>;
        if (isHttpClient(credsOrClient)) {
          cookiesMap = credsOrClient.cookies;
        } else {
          const client = createHttpClient(baseUrl);
          const res = await client.post('/api/auth/login', {
            email: credsOrClient.email,
            password: credsOrClient.password,
          });
          client.expectJson(res, 200);
          cookiesMap = client.cookies;
        }

        const parsedUrl = new URL(baseUrl);
        const cookieInputs = [...cookiesMap.entries()].map(([name, value]) => ({
          name,
          value,
          domain: parsedUrl.hostname,
          path: '/',
          httpOnly: true,
          sameSite: 'Lax' as const,
        }));
        if (cookieInputs.length > 0) {
          await context.addCookies(cookieInputs);
        }
      };

      try {
        if (opts.user) {
          await signInViaApi(opts.user);
        }

        const page = await context.newPage();

        page.on('pageerror', err => {
          tracker.pageErrors.push(err.message || String(err));
        });
        page.on('console', msg => {
          if (msg.type() === 'error') {
            tracker.consoleErrors.push(msg.text());
          }
        });
        page.on('requestfailed', req => {
          const failureText = req.failure()?.errorText ?? 'failed';
          // Ignore intentionally aborted navigations or canceled streams during unmount
          if (failureText.includes('ERR_ABORTED')) return;
          tracker.failedRequests.push(`${req.method()} ${req.url()} (${failureText})`);
        });
        page.on('response', res => {
          if (res.status() >= 400) {
            tracker.httpErrors.push({
              url: res.url(),
              status: res.status(),
              method: res.request().method(),
            });
          }
        });

        const signInViaUi = async (email: string, password: string): Promise<void> => {
          await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
          const emailInput = page.locator('#auth-email');
          await emailInput.waitFor({ state: 'visible', timeout: 15_000 });
          await page.waitForFunction(
            () => {
              const el = document.querySelector('#auth-email') as HTMLInputElement | null;
              return Boolean(el && !el.disabled);
            },
            undefined,
            { timeout: 15_000 },
          );
          await emailInput.fill(email);
          await page.locator('#auth-password').fill(password);
          await page.locator('button[type="submit"]').click();
          await page.waitForURL(url => !url.pathname.startsWith('/sign-in'), {
            timeout: 20_000,
          });
        };

        return await fn({
          page,
          context,
          tracker,
          signInViaApi,
          signInViaUi,
        });
      } finally {
        await context.close();
      }
    },

    assertCleanRuntime(tracker: RuntimeTracker, opts?: CleanRuntimeOptions): void {
      assert.equal(
        tracker.pageErrors.length,
        0,
        `Uncaught pageerrors detected:\n${tracker.pageErrors.join('\n')}`,
      );

      const allowedFailed = opts?.allowFailedRequests ?? [];
      const unexpectedFailed = tracker.failedRequests.filter(
        entry => !allowedFailed.some(re => re.test(entry)),
      );
      assert.equal(
        unexpectedFailed.length,
        0,
        `Failed network requests detected:\n${unexpectedFailed.join('\n')}`,
      );

      const allowedStatuses = opts?.allowStatuses ?? [];
      const unexpectedHttp = tracker.httpErrors.filter(
        err =>
          !allowedStatuses.some(
            rule =>
              rule.status === err.status &&
              (!rule.urlPattern || rule.urlPattern.test(err.url)),
          ),
      );
      assert.equal(
        unexpectedHttp.length,
        0,
        `Unexpected HTTP >= 400 responses:\n${unexpectedHttp
          .map(e => `${e.method} ${e.url} -> ${e.status}`)
          .join('\n')}`,
      );

      const allowedConsole = opts?.allowConsolePatterns ?? [];
      const unexpectedConsole = tracker.consoleErrors.filter(msg => {
        if (allowedConsole.some(re => re.test(msg))) return false;
        // Browser logs "Failed to load resource: the server responded with a status of 4xx"
        // automatically whenever an allowlisted 4xx/5xx negative test runs.
        if (
          allowedStatuses.length > 0 &&
          /Failed to load resource: the server responded with a status of \d{3}/.test(msg)
        ) {
          return false;
        }
        return true;
      });
      assert.equal(
        unexpectedConsole.length,
        0,
        `Console errors detected:\n${unexpectedConsole.join('\n')}`,
      );
    },

    async assertNoHorizontalOverflow(page: Page): Promise<void> {
      const result = await page.evaluate(() => {
        const docEl = document.documentElement;
        const clientWidth = docEl.clientWidth;
        const scrollWidth = docEl.scrollWidth;
        const offenders: string[] = [];
        if (scrollWidth > clientWidth + 1) {
          const all = Array.from(document.querySelectorAll('*'));
          for (const el of all) {
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0 && rect.right > clientWidth + 1) {
              const id = el.id ? `#${el.id}` : '';
              const cls =
                typeof el.className === 'string' && el.className.trim()
                  ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
                  : '';
              offenders.push(
                `${el.tagName.toLowerCase()}${id}${cls} (right=${Math.round(rect.right)} > ${clientWidth})`,
              );
              if (offenders.length >= 10) break;
            }
          }
        }
        return { clientWidth, scrollWidth, offenders };
      });

      assert.ok(
        result.scrollWidth <= result.clientWidth + 1,
        `Horizontal overflow detected: scrollWidth=${result.scrollWidth} > clientWidth=${result.clientWidth}. Offenders: ${result.offenders.join(', ')}`,
      );
    },

    async assertMobileInputFontSize(page: Page): Promise<void> {
      const offenders = await page.evaluate(() => {
        const bad: string[] = [];
        const controls = Array.from(
          document.querySelectorAll('input, select, textarea'),
        );
        for (const el of controls) {
          const htmlEl = el as HTMLElement;
          const style = window.getComputedStyle(htmlEl);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const rect = htmlEl.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const typeAttr = (htmlEl.getAttribute('type') ?? '').toLowerCase();
          if (typeAttr === 'hidden' || typeAttr === 'checkbox' || typeAttr === 'radio') {
            continue;
          }
          const fontSize = parseFloat(style.fontSize);
          if (Number.isFinite(fontSize) && fontSize < 16) {
            const id = htmlEl.id ? `#${htmlEl.id}` : '';
            const name = htmlEl.getAttribute('name')
              ? `[name=${htmlEl.getAttribute('name')}]`
              : '';
            bad.push(`${htmlEl.tagName.toLowerCase()}${id}${name} (${fontSize}px)`);
          }
        }
        return bad;
      });

      assert.equal(
        offenders.length,
        0,
        `Mobile inputs below 16px font-size (triggers iOS zoom): ${offenders.join(', ')}`,
      );
    },

    async assertMinReadableFontSize(page: Page, minPx = 12): Promise<void> {
      const offenders = await page.evaluate(minFontPx => {
        const bad: string[] = [];
        const visited = new Set<Element>();
        const root = document.body;
        if (!root) return bad;

        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let current = walker.nextNode();
        while (current) {
          const text = current.nodeValue?.trim() ?? '';
          const el = current.parentElement;
          current = walker.nextNode();

          if (!text || !el || visited.has(el)) continue;
          visited.add(el);

          if (
            el.closest(
              'script, style, noscript, template, svg, math, [aria-hidden="true"], [inert], [hidden], .sr-only, .visually-hidden',
            )
          ) {
            continue;
          }

          const katexRoot = el.closest('.katex');
          if (katexRoot && katexRoot !== el) continue;

          if (el.getClientRects().length === 0) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;

          const style = window.getComputedStyle(el);
          if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            parseFloat(style.opacity) === 0
          ) {
            continue;
          }

          if (
            (rect.width <= 1 && rect.height <= 1) ||
            style.clip === 'rect(0px, 0px, 0px, 0px)' ||
            style.clip === 'rect(1px, 1px, 1px, 1px)' ||
            style.clipPath === 'inset(50%)'
          ) {
            continue;
          }

          let hiddenAncestor = false;
          let ancestor: HTMLElement | null = el.parentElement;
          while (ancestor && ancestor !== document.body) {
            const ancestorStyle = window.getComputedStyle(ancestor);
            if (
              ancestorStyle.display === 'none' ||
              ancestorStyle.visibility === 'hidden' ||
              parseFloat(ancestorStyle.opacity) === 0
            ) {
              hiddenAncestor = true;
              break;
            }
            ancestor = ancestor.parentElement;
          }
          if (hiddenAncestor) continue;

          const fontSize = parseFloat(style.fontSize);
          if (Number.isFinite(fontSize) && fontSize < minFontPx) {
            const id = el.id ? `#${el.id}` : '';
            const cls =
              typeof el.className === 'string' && el.className.trim()
                ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
                : '';
            const sample = text.slice(0, 24);
            bad.push(`${el.tagName.toLowerCase()}${id}${cls} ("${sample}" -> ${fontSize}px)`);
            if (bad.length >= 15) break;
          }
        }

        return bad;
      }, minPx);

      assert.equal(
        offenders.length,
        0,
        `Visible text below ${minPx}px font-size: ${offenders.join(', ')}`,
      );
    },

    async assertTouchTargets(
      page: Page,
      selector = 'button, a[href], [role="button"], summary',
    ): Promise<void> {
      const offenders = await page.evaluate(sel => {
        const bad: string[] = [];
        const els = Array.from(document.querySelectorAll(sel));
        for (const el of els) {
          const htmlEl = el as HTMLElement;
          if (htmlEl.closest('[inert], [aria-hidden="true"], [hidden]')) {
            continue;
          }
          const style = window.getComputedStyle(htmlEl);
          if (style.display === 'none' || style.visibility === 'hidden') {
            continue;
          }
          if (htmlEl.getClientRects().length === 0) continue;

          if (style.display === 'inline') {
            const tag = htmlEl.tagName.toLowerCase();
            const isNavOrActionLink =
              tag !== 'a' ||
              Boolean(
                htmlEl.closest('nav, header, aside, [role="navigation"], [role="toolbar"]'),
              ) ||
              htmlEl.matches(
                '.sf-btn, [role="button"], [class*="btn"], [class*="pill"], [class*="tab"]',
              );

            if (!isNavOrActionLink) {
              const proseBlock = htmlEl.closest('p, blockquote, figcaption, dd');
              const proseListItem = htmlEl.closest('li');
              const hasProseContext =
                Boolean(proseBlock) ||
                (Boolean(proseListItem) &&
                  (proseListItem?.textContent?.trim().length ?? 0) >
                    (htmlEl.textContent?.trim().length ?? 0) + 2);
              if (hasProseContext) {
                continue;
              }
            }
          }

          const rect = htmlEl.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          if (rect.width < 43.5 || rect.height < 43.5) {
            const label =
              htmlEl.getAttribute('aria-label') ||
              htmlEl.innerText.trim().slice(0, 30) ||
              htmlEl.id ||
              htmlEl.className?.toString().slice(0, 30);
            bad.push(
              `${htmlEl.tagName.toLowerCase()}("${label}")=${Math.round(rect.width)}x${Math.round(rect.height)}`,
            );
          }
        }
        return bad;
      }, selector);

      assert.equal(
        offenders.length,
        0,
        `Touch targets smaller than 44x44px: ${offenders.slice(0, 12).join(', ')}`,
      );
    },

    async assertModalFocusTrap(
      page: Page,
      openTriggerSelector: string,
      closeKey = 'Escape',
    ): Promise<void> {
      const ACTIVE_DIALOG_SELECTOR = [
        '[role="dialog"]:not([aria-hidden="true"]):not([inert]):not([aria-hidden="true"] *):not([inert] *)',
        '[role="alertdialog"]:not([aria-hidden="true"]):not([inert]):not([aria-hidden="true"] *):not([inert] *)',
        'dialog[open]:not([aria-hidden="true"]):not([inert]):not([aria-hidden="true"] *):not([inert] *)',
      ].join(', ');

      const trigger = page.locator(openTriggerSelector).first();
      await trigger.waitFor({ state: 'visible', timeout: 10_000 });
      await trigger.focus();
      await trigger.evaluate(el => {
        (window as unknown as { __sfE2eModalOpener?: Element | null }).__sfE2eModalOpener = el;
      });

      try {
        await trigger.click();

        const dialog = page.locator(ACTIVE_DIALOG_SELECTOR).first();
        await dialog.waitFor({ state: 'visible', timeout: 10_000 });

        const dialogHandle = await dialog.elementHandle();
        await page
          .waitForFunction(
            el => Boolean(el && el.contains(document.activeElement)),
            dialogHandle,
            { timeout: 1000 },
          )
          .catch(() => {});

        const modalAttrs = await dialog.evaluate(el => ({
          tagName: el.tagName.toUpperCase(),
          role: el.getAttribute('role') || el.tagName.toLowerCase(),
          ariaModal: el.getAttribute('aria-modal'),
          insideActive: el.contains(document.activeElement),
        }));

        assert.ok(
          modalAttrs.ariaModal === 'true' || modalAttrs.tagName === 'DIALOG',
          `Modal must expose aria-modal="true" or native <dialog>, got ${JSON.stringify(modalAttrs)}`,
        );
        assert.ok(
          modalAttrs.insideActive,
          'Initial focus must move inside the opened modal dialog',
        );

        for (let i = 0; i < 6; i++) {
          await page.keyboard.press('Tab');
          const stillInside = await dialog.evaluate(el =>
            el.contains(document.activeElement),
          );
          assert.ok(
            stillInside,
            `Focus escaped modal on Tab step ${i + 1}`,
          );
        }

        await page.keyboard.press('Shift+Tab');
        const stillInsideBack = await dialog.evaluate(el =>
          el.contains(document.activeElement),
        );
        assert.ok(stillInsideBack, 'Focus escaped modal on Shift+Tab');

        await page.keyboard.press(closeKey);
        await dialog.waitFor({ state: 'hidden', timeout: 10_000 });

        await page
          .waitForFunction(
            () => {
              const opener = (
                window as unknown as { __sfE2eModalOpener?: HTMLElement | null }
              ).__sfE2eModalOpener;
              if (!opener || !opener.isConnected) return true;
              return (
                document.activeElement === opener ||
                opener.contains(document.activeElement)
              );
            },
            undefined,
            { timeout: 500 },
          )
          .catch(() => {});

        const restoreCheck = await page.evaluate(() => {
          const opener = (
            window as unknown as { __sfE2eModalOpener?: HTMLElement | null }
          ).__sfE2eModalOpener;
          const active = document.activeElement;
          const insideAnyDialog = Boolean(
            active?.closest('[role="dialog"], [role="alertdialog"], dialog'),
          );
          return {
            hasOpener: Boolean(opener),
            isConnected: Boolean(opener?.isConnected),
            restored: Boolean(
              opener && (active === opener || opener.contains(active)),
            ),
            insideAnyDialog,
            activeTag: active?.tagName ?? '',
          };
        });

        if (restoreCheck.hasOpener && restoreCheck.isConnected) {
          assert.ok(
            restoreCheck.restored,
            `Pressing ${closeKey} must restore focus to the modal opener (activeElement=${restoreCheck.activeTag})`,
          );
        } else {
          assert.ok(
            !restoreCheck.insideAnyDialog,
            `Pressing ${closeKey} must move focus out of the closed modal dialog`,
          );
        }
      } finally {
        await page
          .evaluate(() => {
            delete (window as unknown as { __sfE2eModalOpener?: Element | null })
              .__sfE2eModalOpener;
          })
          .catch(() => {});
      }
    },

    async assertReducedMotionVisible(page: Page, selector = 'main'): Promise<void> {
      const state = await page.evaluate(sel => {
        const target = document.querySelector(sel) ?? document.body;
        const candidates = new Set<HTMLElement>([
          target as HTMLElement,
          ...Array.from(
            target.querySelectorAll<HTMLElement>(
              'section, article, form, [data-panel], [data-card], [data-animate], main > div, [class*="card"], [class*="panel"], [class*="hero"], div[style*="opacity"]',
            ),
          ),
          ...Array.from(
            document.querySelectorAll<HTMLElement>(
              '.app-shell > *, [role="dialog"]:not([aria-hidden="true"]):not([inert]), [role="alertdialog"]:not([aria-hidden="true"]):not([inert]), dialog[open]:not([aria-hidden="true"]):not([inert])',
            ),
          ),
        ]);
        const hidden: string[] = [];
        for (const el of candidates) {
          if (
            el.closest('[aria-hidden="true"], [inert], [hidden], .sr-only, .visually-hidden') ||
            el.matches('.study-face')
          ) {
            continue;
          }
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || el.getClientRects().length === 0) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          if (parseFloat(style.opacity) === 0 || style.visibility === 'hidden') {
            const cls =
              typeof el.className === 'string' && el.className.trim()
                ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
                : '';
            hidden.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}`);
          }
        }
        return { hidden };
      }, selector);

      assert.equal(
        state.hidden.length,
        0,
        `Elements stuck invisible under prefers-reduced-motion: ${state.hidden.join(', ')}`,
      );
    },

    async close(): Promise<void> {
      if (browserPromise) {
        const pending = browserPromise;
        browserPromise = null;
        try {
          const browser = await pending;
          await browser.close();
        } catch {
          // Ignore launch failures during cleanup
        }
      }
    },
  };
}
