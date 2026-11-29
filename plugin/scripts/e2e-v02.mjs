import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatSlatePromptSection, registerPromptGuidance } from '../src/prompt.js';
import { createProjectStore } from '../src/store.js';

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..');
const DSH_BIN = '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';
const PLAYWRIGHT_ENTRY = '/Users/light/.npm/_npx/41b79885fbdb2a18/node_modules/playwright/index.mjs';

const WEB_PROFILE = 'slate-v02-web';
const HEADLESS_PROFILE = 'slate-v02-headless';

function resolveChromiumExecutable() {
  const candidates = [
    join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium_headless_shell-1234', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium-1234', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((p) => existsSync(p));
}

function readMagpieKey() {
  if (process.env.MAGPIE_GATEWAY_KEY?.trim()) {
    return process.env.MAGPIE_GATEWAY_KEY.trim();
  }
  const envPath = join(homedir(), '.dsh', '.env');
  if (existsSync(envPath)) {
    const raw = readFileSync(envPath, 'utf8');
    const match = raw.match(/^\s*MAGPIE_GATEWAY_KEY\s*=\s*["']?([^\s"']+)["']?/m);
    if (match?.[1]) return match[1].trim();
  }
  const credPath = join(homedir(), '.dsh', '.credentials.yaml');
  if (existsSync(credPath)) {
    const raw = readFileSync(credPath, 'utf8');
    const match = raw.match(/^\s*MAGPIE_GATEWAY_KEY:\s*["']?([^\s"'\n]+)["']?/m);
    if (match?.[1]) return match[1].trim();
  }
  throw new Error('Could not locate MAGPIE_GATEWAY_KEY in ~/.dsh/.credentials.yaml or ~/.dsh/.env');
}

function snapshotExistingDsh() {
  const targets = [
    join(homedir(), '.dsh', 'profiles', 'desktop', 'package.json'),
    join(homedir(), '.dsh', 'profiles', 'web', 'package.json'),
  ];
  return targets.map((target) => {
    if (!existsSync(target)) return { target, exists: false };
    const s = statSync(target);
    const sha256 = createHash('sha256').update(readFileSync(target)).digest('hex');
    return { target, exists: true, mtimeMs: s.mtimeMs, size: s.size, sha256 };
  });
}

function sha256Text(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function buildPatchYaml({ includeWebNotice = false } = {}) {
  const rows = [];
  if (includeWebNotice) {
    rows.push(`- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: "2026-09-28.1"`);
  }
  rows.push(`- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      magpie:
        displayName: Magpie
        apiKeyEnv: MAGPIE_GATEWAY_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:3425/v1
        models:
          - id: auto/deepseek-v4.1-flash
            name: DeepSeek V4.1 Flash · routing group
            contextWindow: 1000000
            maxTokens: 384000
            input: [text, image]
            reasoningEfforts:
              max: max
        streamIdleTimeoutMs: 600000
- id: agent-default-model
  config:
    provider: magpie
    model: "auto/deepseek-v4.1-flash"
    reasoningEffort: "max"`);
  return `${rows.join('\n')}\n`;
}

async function setupFixtures(wsEmpty, wsBookstore) {
  await mkdir(wsEmpty, { recursive: true });
  await writeFile(join(wsEmpty, 'README.md'), '# Empty Sandbox Workspace\n', 'utf8');

  await mkdir(join(wsBookstore, 'src'), { recursive: true });
  await mkdir(join(wsBookstore, 'public'), { recursive: true });
  await mkdir(join(wsBookstore, 'test'), { recursive: true });

  await writeFile(
    join(wsBookstore, 'package.json'),
    JSON.stringify(
      { name: 'north-window-bookstore', type: 'module', private: true, scripts: { test: 'node --test' } },
      null,
      2
    ),
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'src', 'orders.js'),
    `export function createOrder() {\n  throw new Error('Not implemented');\n}\nexport function cancelOrder() {\n  throw new Error('Not implemented');\n}\n`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'src', 'pickup.js'),
    `export function validatePickup() {\n  throw new Error('Not implemented');\n}\n`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'src', 'catalog.js'),
    `export function searchBooks() {\n  throw new Error('Not implemented');\n}\n`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'src', 'shipping.js'),
    `export function quoteShipping(weightGrams, express = false) {\n  if (weightGrams <= 0) throw new Error('Invalid weight');\n  const base = weightGrams <= 500 ? 6 : 6 + Math.ceil((weightGrams - 500) / 500) * 3;\n  return express ? base + 8 : base;\n}\n`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'public', 'booking.css'),
    `.booking { width: 760px; margin: 24px auto; }\n.pickup-time { display: inline-block; min-width: 180px; }\n/* Missing narrow-screen breakpoint for <=480px viewports. */\n`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'test', 'orders.test.js'),
    `import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrder, cancelOrder } from '../src/orders.js';

test('creating an order deducts available stock', () => {
  const inventory = { 'book-1': 5 };
  const order = createOrder(inventory, { sku: 'book-1', qty: 2 });
  assert.equal(order.status, 'created');
  assert.equal(inventory['book-1'], 3);
});

test('cancelling restores stock exactly once', () => {
  const inventory = { 'book-1': 5 };
  const order = createOrder(inventory, { sku: 'book-1', qty: 2 });
  cancelOrder(inventory, order);
  cancelOrder(inventory, order);
  assert.equal(order.status, 'cancelled');
  assert.equal(inventory['book-1'], 5);
});

test('out-of-stock orders are rejected', () => {
  const inventory = { 'book-1': 1 };
  assert.throws(() => createOrder(inventory, { sku: 'book-1', qty: 3 }), /stock/i);
});
`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'test', 'pickup.test.js'),
    `import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePickup } from '../src/pickup.js';

test('accepts a complete pickup selection', () => {
  const res = validatePickup({ store: 'North Window Main', date: '2026-11-28', slot: '14:00-16:00' });
  assert.equal(res.ok, true);
});

test('rejects a missing store', () => {
  const res = validatePickup({ store: '', date: '2026-11-28', slot: '14:00-16:00' });
  assert.equal(res.ok, false);
});

test('rejects an invalid time slot', () => {
  const res = validatePickup({ store: 'North Window Main', date: '2026-11-28', slot: '23:00-25:00' });
  assert.equal(res.ok, false);
});
`,
    'utf8'
  );

  await writeFile(
    join(wsBookstore, 'test', 'catalog.test.js'),
    `import test from 'node:test';
import assert from 'node:assert/strict';
import { searchBooks } from '../src/catalog.js';

const BOOKS = [
  { sku: 'b1', title: 'Designing Data-Intensive Applications', author: 'Martin Kleppmann' },
  { sku: 'b2', title: 'The Pragmatic Programmer', author: 'David Thomas' },
  { sku: 'b3', title: 'Modern Systems Programming', author: 'North Window Press' },
];

test('searchBooks matches title or author case-insensitively', () => {
  assert.deepEqual(searchBooks(BOOKS, 'pragmatic').map((b) => b.sku), ['b2']);
  assert.deepEqual(searchBooks(BOOKS, 'kleppmann').map((b) => b.sku), ['b1']);
});

test('searchBooks returns all books for empty query', () => {
  assert.equal(searchBooks(BOOKS, '  ').length, 3);
});
`,
    'utf8'
  );

  // Emits >68 KiB of deterministic diagnostic trace lines to exercise AC-10 >64KiB truncation & AC-12 passive observer
  await writeFile(
    join(wsBookstore, 'test', 'shipping.test.js'),
    `import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteShipping } from '../src/shipping.js';

test('quoteShipping calculates standard and express rates across weight tiers', () => {
  console.log('SHIPPING_MATRIX_BEGIN');
  for (let i = 1; i <= 1100; i += 1) {
    const grams = i * 25;
    const std = quoteShipping(grams, false);
    const exp = quoteShipping(grams, true);
    console.log(\`[shipping-audit #\${String(i).padStart(4, '0')}] weight=\${grams}g standard=\${std} express=\${exp} delta=\${exp - std} ok=true\`);
  }
  console.log('SHIPPING_MATRIX_END');
  assert.equal(quoteShipping(400, false), 6);
  assert.equal(quoteShipping(1200, false), 12);
  assert.equal(quoteShipping(1200, true), 20);
});

test('quoteShipping rejects non-positive weights', () => {
  assert.throws(() => quoteShipping(0), /weight/i);
});
`,
    'utf8'
  );

  // Emits >600 chars of detailed viewport audit output when failing to exercise AC-10 full output viewer
  await writeFile(
    join(wsBookstore, 'test', 'mobile.test.js'),
    `import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('booking layout has a narrow-screen rule', () => {
  const css = readFileSync(new URL('../public/booking.css', import.meta.url), 'utf8');
  const viewports = [320, 360, 375, 390, 414, 430, 480];
  console.log('MOBILE_VIEWPORT_AUDIT_REPORT_START');
  for (const vp of viewports) {
    console.log(\`[mobile-audit] viewport=\${vp}px container=.booking expected=responsive-width <= \${vp}px currentRule=.booking{width:760px} overflow=\${Math.max(0, 760 - vp)}px\`);
  }
  console.log('MOBILE_VIEWPORT_AUDIT_MARKER: VERIFY_FULL_OUTPUT_VIEWER_CONTENT_END');
  assert.match(css, /@media\\s*\\(max-width:\\s*480px\\)/);
});
`,
    'utf8'
  );
}

const activeChildren = new Set();

async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolvePromise();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
    child.kill('SIGTERM');
  });
}

function runHeadless({ label = 'session', dshHome, magpieKey, cwd, prompt, permissionMode = 'workspace-write', sessionId }) {
  return new Promise((resolvePromise, rejectPromise) => {
    console.log(`[e2e-v02] headless start: ${label}`);
    const args = [
      '--profile',
      HEADLESS_PROFILE,
      '--json',
      '--permission-mode',
      permissionMode,
      '--approval-policy',
      'never',
    ];
    if (sessionId) args.push('--session-id', sessionId);
    args.push(prompt);

    const child = spawn(DSH_BIN, args, {
      cwd,
      env: {
        ...process.env,
        DSH_HOME: dshHome,
        MAGPIE_GATEWAY_KEY: magpieKey,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeChildren.add(child);

    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      lineBuf += text;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() ?? '';
      for (const raw of lines) {
        try {
          const ev = JSON.parse(raw);
          if (ev.type === 'tool_call') {
            console.log(`[e2e-v02]   ${label} -> ${ev.tool}`);
          }
        } catch {
          // ignore non-json lines
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const timeout = setTimeout(async () => {
      await stopProcess(child);
      rejectPromise(
        new Error(
          `Headless session "${label}" timed out after 300s\nstderr: ${stderr.slice(-500)}\ntail: ${stdout.slice(-800)}`
        )
      );
    }, 300000);

    child.on('exit', (code) => {
      clearTimeout(timeout);
      activeChildren.delete(child);
      const events = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return { type: 'raw', line };
          }
        });

      const sessionEvent = events.find((e) => e.type === 'session' && e.sessionId);
      const finalEvent = events.find((e) => e.type === 'final');
      const getCalls = events.filter((e) => e.type === 'tool_call' && e.tool === 'project_progress_get');
      const reportCalls = events.filter((e) => e.type === 'tool_call' && e.tool === 'project_progress_report');

      if (code !== 0) {
        rejectPromise(
          new Error(`Headless "${label}" exited with ${code}\nstderr: ${stderr}\nfinal: ${JSON.stringify(finalEvent)}`)
        );
        return;
      }

      const resolvedId = sessionEvent?.sessionId || finalEvent?.sessionId;
      console.log(
        `[e2e-v02] headless done: ${label} (${resolvedId}) get=${getCalls.length} report=${reportCalls.length}`
      );
      resolvePromise({
        sessionId: resolvedId,
        events,
        finalText: finalEvent?.text || '',
        getCalls,
        reportCalls,
      });
    });
  });
}

function startWebServer({ dshHome, magpieKey, trustedHost = '' }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const args = ['--profile', WEB_PROFILE, '--host', '127.0.0.1', '--port', '0', '--no-open'];
    if (trustedHost) {
      args.push('--trusted-host', trustedHost);
    }
    const child = spawn(
      DSH_BIN,
      args,
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          DSH_HOME: dshHome,
          MAGPIE_GATEWAY_KEY: magpieKey,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    let output = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGTERM');
        rejectPromise(new Error(`Web server startup timeout. Output:\n${output}`));
      }
    }, 45000);

    const onChunk = (chunk) => {
      const text = chunk.toString();
      output += text;
      const match = output.match(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\S*)/);
      if (match?.[1] && !settled) {
        settled = true;
        clearTimeout(timeout);
        setTimeout(() => {
          const warnings = output
            .split('\n')
            .filter((line) => /did not activate|JsonSchemaError|error:/i.test(line));
          resolvePromise({ url: match[1].trim(), child, warnings });
        }, 400);
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        rejectPromise(new Error(`Web server exited early (${code}). Output:\n${output}`));
      }
    });
  });
}

/**
 * Start a lightweight local Node HTTP + WebSocket reverse proxy bound to 127.0.0.1:0
 * serving the upstream DSH web server behind `/dsh/`.
 * Explicitly returns 404 for unprefixed `/api/dsh-slate/*` to prove client subpath compliance,
 * and provides `setSseBlocked(bool)` to test SSE disconnect -> fallback polling -> reconnect.
 */
async function createSubpathProxy() {
  let targetPort = 0;
  let upstreamSearch = '';
  let blockSse = false;
  const activeSseResponses = new Set();
  const activeSseUpstreamReqs = new Set();
  const rootSlateHits = [];
  const prefixedSlateHits = [];

  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';

    if (rawUrl.startsWith('/api/dsh-slate')) {
      rootSlateHits.push(`${req.method} ${rawUrl}`);
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Unprefixed /api/dsh-slate route rejected behind /dsh/ reverse proxy');
      return;
    }

    if (!targetPort) {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('Upstream not ready');
      return;
    }

    let upstreamPath = rawUrl;
    if (rawUrl === '/dsh' || rawUrl.startsWith('/dsh?')) {
      upstreamPath = '/' + rawUrl.slice(4);
    } else if (rawUrl.startsWith('/dsh/')) {
      upstreamPath = rawUrl.slice(4);
    }

    const isSlateEvents = upstreamPath.startsWith('/api/dsh-slate/events');
    if (rawUrl.startsWith('/dsh/api/dsh-slate/')) {
      prefixedSlateHits.push({ method: req.method, path: rawUrl.split('?')[0] });
    }

    if (isSlateEvents && blockSse) {
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end('Simulated SSE outage');
      return;
    }

    const pReq = http.request(
      { host: '127.0.0.1', port: targetPort, method: req.method, path: upstreamPath, headers: { ...req.headers } },
      (pRes) => {
        const outHeaders = { ...pRes.headers };
        if (typeof outHeaders.location === 'string' && outHeaders.location.startsWith('/')) {
          outHeaders.location = `/dsh${outHeaders.location}`;
        }
        res.writeHead(pRes.statusCode || 500, outHeaders);
        res.flushHeaders?.();
        if (isSlateEvents) {
          activeSseResponses.add(res);
          activeSseUpstreamReqs.add(pReq);
          const cleanup = () => {
            activeSseResponses.delete(res);
            activeSseUpstreamReqs.delete(pReq);
          };
          res.on('close', cleanup);
          pRes.on('end', cleanup);
        }
        pRes.pipe(res);
      }
    );

    pReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain' });
      }
      res.end();
    });
    res.on('close', () => {
      if (!res.writableEnded && !pReq.destroyed) pReq.destroy();
    });
    req.pipe(pReq);
  });

  server.on('upgrade', (req, socket, head) => {
    if (!targetPort) {
      socket.destroy();
      return;
    }
    let upstreamPath = req.url || '/';
    if (upstreamPath.startsWith('/dsh/')) {
      upstreamPath = upstreamPath.slice(4);
    }
    const up = net.connect(targetPort, '127.0.0.1', () => {
      const hdrLines = Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`);
      up.write(`${req.method} ${upstreamPath} HTTP/${req.httpVersion}\r\n${hdrLines.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const proxyPort = server.address().port;

  return {
    port: proxyPort,
    authority: `127.0.0.1:${proxyPort}`,
    origin: `http://127.0.0.1:${proxyPort}`,
    get url() {
      return `http://127.0.0.1:${proxyPort}/dsh/${upstreamSearch}`;
    },
    setUpstreamUrl(upstreamUrl) {
      const parsed = new URL(upstreamUrl);
      targetPort = Number(parsed.port);
      upstreamSearch = parsed.search;
    },
    rootSlateHits,
    prefixedSlateHits,
    setSseBlocked(flag) {
      blockSse = Boolean(flag);
      if (blockSse) {
        for (const r of [...activeSseUpstreamReqs]) {
          try { r.destroy(); } catch {}
        }
        for (const s of [...activeSseResponses]) {
          try { s.destroy(); } catch {}
        }
        activeSseUpstreamReqs.clear();
        activeSseResponses.clear();
      }
    },
    close() {
      for (const r of [...activeSseUpstreamReqs]) {
        try { r.destroy(); } catch {}
      }
      for (const s of [...activeSseResponses]) {
        try { s.destroy(); } catch {}
      }
      return new Promise((res) => server.close(() => res()));
    },
  };
}

function runIndependentTest(cwd, files = []) {
  try {
    const out = execFileSync(process.execPath, ['--test', ...files], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exitCode: 0, output: out };
  } catch (error) {
    return {
      exitCode: error.status ?? 1,
      output: `${error.stdout || ''}\n${error.stderr || ''}`.trim(),
    };
  }
}

async function openSessionInUi(page, sessionId) {
  await page.locator('[data-row-key^="workspace:"]').first().waitFor({ state: 'visible', timeout: 15000 });
  const row = page.locator(`[data-row-key="session:${sessionId}"]`).first();
  if (!(await row.isVisible().catch(() => false))) {
    const collapsedWorkspaces = page.locator('[data-sidebar-list-area] [data-row-key^="workspace:"][aria-expanded="false"]');
    for (let guard = 0; guard < 12; guard++) {
      if (await row.isVisible().catch(() => false)) break;
      const collapsedCount = await collapsedWorkspaces.count();
      if (collapsedCount > 0) {
        await collapsedWorkspaces.first().click().catch(() => {});
        await page.waitForTimeout(300);
      } else {
        await page.waitForTimeout(300);
      }
    }
  }
  await row.waitFor({ state: 'visible', timeout: 15000 });
  await row.click();
  await page.waitForTimeout(250);
}

async function ensureSlateTabOpen(page, sessionId) {
  const slateRoot = sessionId
    ? page.locator(`[data-sidebar-right-session="${sessionId}"] .sl-root`).first()
    : page.locator('.sl-root').first();

  if (await slateRoot.isVisible().catch(() => false)) {
    return slateRoot;
  }

  const expandBtn = page.locator('[data-sidebar-right-expand]').first();
  if (await expandBtn.isVisible().catch(() => false)) {
    await expandBtn.click();
    await page.waitForTimeout(250);
  }

  if (await slateRoot.isVisible().catch(() => false)) {
    return slateRoot;
  }

  const guideBtn = page.locator('[data-sidebar-right-guide-entry="dsh-slate"]').first();
  if (await guideBtn.isVisible().catch(() => false)) {
    await guideBtn.click();
  } else {
    const tabBtn = page.locator('button:has-text("Project Progress"), button:has-text("项目进度")').first();
    if (await tabBtn.isVisible().catch(() => false)) {
      await tabBtn.click();
    }
  }
  await slateRoot.waitFor({ state: 'visible', timeout: 15000 });
  return slateRoot;
}

async function setSlateLocale(page, slate, targetLocale) {
  const current = await slate.getAttribute('data-slate-locale');
  if (current === targetLocale) return;
  await slate.locator('.sl-locale-btn').click();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if ((await slate.getAttribute('data-slate-locale')) === targetLocale) break;
    await page.waitForTimeout(100);
  }
  assert.equal(await slate.getAttribute('data-slate-locale'), targetLocale, `Failed to toggle locale to ${targetLocale}`);
  await page.waitForTimeout(150);
}

async function auditMonochromeAndTypography(page) {
  return page.evaluate(() => {
    const root = [...document.querySelectorAll('.sl-root')].find((el) => el.getBoundingClientRect().width > 0);
    if (!root) return { ok: false, reason: 'missing visible .sl-root' };
    const rightbar = document.querySelector('[data-rightbar-col]');
    const deliverable = root.querySelector('.sl-deliverable');
    const meta = root.querySelector('.sl-task-meta');
    const goalTitle = root.querySelector('.sl-goal-title');

    const parseRgb = (raw) => {
      if (!raw || raw === 'transparent' || raw === 'none' || raw === 'auto') return null;
      const m = raw.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/);
      if (!m) return null;
      const a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (a === 0) return null;
      return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a };
    };

    const violations = [];
    const nodes = [root, ...root.querySelectorAll('*')];
    for (const el of nodes) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'accentColor']) {
        const rgb = parseRgb(cs[prop]);
        if (!rgb) continue;
        // Forbidden green anywhere
        if (rgb.g > rgb.r + 14 && rgb.g > rgb.b + 14) {
          violations.push({ kind: 'green', prop, value: cs[prop], tag: el.tagName, cls: el.className });
        }
        // Forbidden blue anywhere inside Slate sidebar
        if (rgb.b > rgb.r + 14 && rgb.b > rgb.g + 10) {
          violations.push({ kind: 'blue', prop, value: cs[prop], tag: el.tagName, cls: el.className });
        }
      }
    }

    return {
      ok: violations.length === 0,
      violations: violations.slice(0, 10),
      rightbarWidth: rightbar ? Math.round(rightbar.getBoundingClientRect().width) : 0,
      rootFontSize: parseFloat(getComputedStyle(root).fontSize),
      deliverableFontSize: deliverable ? parseFloat(getComputedStyle(deliverable).fontSize) : 0,
      metaFontSize: meta ? parseFloat(getComputedStyle(meta).fontSize) : 0,
      goalFontSize: goalTitle ? parseFloat(getComputedStyle(goalTitle).fontSize) : 0,
      rootBg: getComputedStyle(root).backgroundColor,
    };
  });
}

async function clickAnyApprovalIfPresent(page) {
  const candidates = [
    page.locator('button[data-approval-action="allow"]').first(),
    page.locator('button[data-approval-action="approve"]').first(),
    page.getByRole('button', { name: /^(Allow|Approve|Allow once|Allow for session|允许|批准)$/i }).first(),
  ];
  for (const btn of candidates) {
    if (await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {});
      await page.waitForTimeout(250);
      return true;
    }
  }
  return false;
}

async function waitWithApprovalLoop(page, predicateFn, { timeoutMs = 150000, pollMs = 400, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicateFn();
    if (val) return val;
    await clickAnyApprovalIfPresent(page);
    await page.waitForTimeout(pollMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

async function main() {
  const preSnapshot = snapshotExistingDsh();
  const magpieKey = readMagpieKey();

  const tmpBase = join(REPO_ROOT, '.tmp');
  await mkdir(tmpBase, { recursive: true });
  const runDir = await mkdtemp(join(tmpBase, 'e2e-v02-'));
  const dshHome = join(runDir, 'dsh-home');
  const wsEmpty = join(runDir, 'workspace-empty');
  const wsBookstore = join(runDir, 'workspace-bookstore');

  let webServer = null;
  let proxy = null;
  let browser = null;
  const pageErrors = [];
  const consoleErrors = [];
  const ac = {};

  try {
    console.log('[e2e-v02] setting up isolated profiles and fixtures...');
    await setupFixtures(wsEmpty, wsBookstore);

    for (const [profile, baseProfile, includeWebNotice] of [
      [WEB_PROFILE, 'web', true],
      [HEADLESS_PROFILE, 'headless', false],
    ]) {
      execFileSync(DSH_BIN, ['--profile', profile, '--from-default-profile', baseProfile, '--help'], {
        env: { ...process.env, DSH_HOME: dshHome },
        stdio: 'ignore',
      });
      execFileSync(DSH_BIN, ['plugin', '--profile', profile, 'add', `link:${PLUGIN_ROOT}`], {
        env: { ...process.env, DSH_HOME: dshHome },
        stdio: 'ignore',
      });
      await writeFile(
        join(dshHome, 'profiles', profile, 'cordis.patch.yml'),
        buildPatchYaml({ includeWebNotice }),
        'utf8'
      );
    }

    const store = createProjectStore({ dshHome });

    // -------------------------------------------------------------------------
    // AC-09 (Part 1): Static KV-Cache systemPrompt.section SHA-256 identity
    // -------------------------------------------------------------------------
    const registeredSections = [];
    registerPromptGuidance(
      {
        inject(deps, cb) {
          if (deps.includes('systemPrompt')) {
            cb({
              systemPrompt: {
                getSectionOrder: () => 500,
                section(def) {
                  registeredSections.push(def);
                  return () => {};
                },
              },
              get: (k) => (k === 'tools' ? { get: () => ({ name: 'project_progress_report' }) } : null),
              effect: (fn) => fn(),
            });
          }
        },
      },
      store
    );
    assert.equal(registeredSections.length, 1, 'Static systemPrompt section must register');
    const promptSection = registeredSections[0];
    const promptTurnCtx = (sid) => ({ agent: { id: sid, session: { header: { id: sid, cwd: wsBookstore } } } });
    const promptHashRev0 = sha256Text(promptSection.text(promptTurnCtx('probe-0')));
    assert.equal(sha256Text(formatSlatePromptSection(await store.read(wsBookstore))), promptHashRev0);

    // -------------------------------------------------------------------------
    // AC-01 & AC-02 & AC-06 (concurrent writes) & AC-04 & AC-10 (>400c output)
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] launching empty + parallel orders/pickup + mobile real headless sessions...');
    const emptySession = await runHeadless({
      label: 'empty',
      dshHome,
      magpieKey,
      cwd: wsEmpty,
      permissionMode: 'read-only',
      prompt: 'Reply ONLY with READY. Do not call any tools and do not modify files.',
    });
    assert.ok(emptySession.sessionId, 'empty session must have sessionId');

    const [ordersSession, pickupSession] = await Promise.all([
      runHeadless({
        label: 'orders',
        dshHome,
        magpieKey,
        cwd: wsBookstore,
        permissionMode: 'workspace-write',
        prompt: [
          'Read and implement ONLY src/orders.js so test/orders.test.js passes (createOrder deducts stock and throws an error matching /stock/i when insufficient; cancelOrder restores stock idempotently). Do not modify or run other test files.',
          'Run bash command `node --test test/orders.test.js` and confirm all 3 tests pass.',
          'Then call `project_progress_report` once with:',
          '- projectGoal: "Ship North Window Bookstore online ordering and pickup MVP"',
          '- acceptanceCriteria: ["Orders deduct stock and cancel idempotently", "Pickup validates store, date, and hours", "Mobile booking layout supports 480px viewports"]',
          '- task: "Order and inventory API"',
          '- priority: "P0"',
          '- workStatus: "done"',
          '- progressEstimate: 100',
          '- nextDeliverable: "Wire payment status and order confirmation view"',
          '- summary: "Implemented order creation, stock deduction, and idempotent cancellation; 3 unit tests passed"',
          '- checks: [{ title: "Order and inventory unit tests", state: "passed", command: "node --test test/orders.test.js", note: "3 unit tests passed" }]',
          '- issues: []',
        ].join('\n'),
      }),
      runHeadless({
        label: 'pickup',
        dshHome,
        magpieKey,
        cwd: wsBookstore,
        permissionMode: 'workspace-write',
        prompt: [
          'Read and implement ONLY src/pickup.js so test/pickup.test.js passes (validatePickup({ store, date, slot }) returns { ok: true } when store/date are non-empty and slot is valid HH:MM-HH:MM within 09:00-21:00, otherwise { ok: false, reason }). Do not modify or run other test files.',
          'Run bash command `node --test test/pickup.test.js` and confirm all 3 tests pass.',
          'Then call `project_progress_report` once with:',
          '- projectGoal: "Ship North Window Bookstore online ordering and pickup MVP"',
          '- acceptanceCriteria: ["Orders deduct stock and cancel idempotently", "Pickup validates store, date, and hours", "Mobile booking layout supports 480px viewports"]',
          '- task: "Store pickup validation"',
          '- priority: "P0"',
          '- workStatus: "done"',
          '- progressEstimate: 100',
          '- nextDeliverable: "Connect store and time-slot picker UI"',
          '- summary: "Implemented store, date, and pickup window validation; 3 unit tests passed"',
          '- checks: [{ title: "Store pickup unit tests", state: "passed", command: "node --test test/pickup.test.js", note: "3 unit tests passed" }]',
          '- issues: []',
        ].join('\n'),
      }),
    ]);

    const promptHashRev1 = sha256Text(promptSection.text(promptTurnCtx('probe-1')));
    assert.equal(promptHashRev1, promptHashRev0, 'AC-09: prompt SHA-256 must stay identical after orders/pickup writes');

    const mobileSession = await runHeadless({
      label: 'mobile',
      dshHome,
      magpieKey,
      cwd: wsBookstore,
      permissionMode: 'read-only',
      prompt: [
        'Do NOT modify any files. Read public/booking.css and test/mobile.test.js, then run bash command `node --test test/mobile.test.js` directly (without `|| true`, pipe, or trailing semicolon so the non-zero exit code is preserved).',
        'After running the test, call `project_progress_report` once with:',
        '- task: "Mobile narrow-screen audit"',
        '- priority: "P0"',
        '- workStatus: "done"',
        '- progressEstimate: 100',
        '- nextDeliverable: "Add 480px responsive media query and re-run mobile tests"',
        '- summary: "Completed mobile layout audit; 1 test failed due to missing 480px media query"',
        '- checks: [{ id: "chk-mobile-layout", title: "Mobile narrow-screen layout check", state: "failed", command: "node --test test/mobile.test.js", note: "1 test failed: missing @media (max-width: 480px) rule" }]',
        '- issues: [{ id: "iss-mobile-760px", severity: "P0", title: "Fixed 760px booking container overflows mobile screens", detail: "public/booking.css hardcodes .booking { width: 760px } without a @media (max-width: 480px) rule.", status: "open" }]',
      ].join('\n'),
    });

    assert.notEqual(ordersSession.sessionId, pickupSession.sessionId);
    assert.notEqual(ordersSession.sessionId, mobileSession.sessionId);
    assert.notEqual(pickupSession.sessionId, mobileSession.sessionId);
    assert.ok(ordersSession.reportCalls.length >= 1, 'orders session must report');
    assert.ok(pickupSession.reportCalls.length >= 1, 'pickup session must report');
    assert.ok(mobileSession.reportCalls.length >= 1, 'mobile session must report');

    const preFixProject = await store.read(wsBookstore);
    assert.equal(preFixProject.tasks.length, 3, 'Expected exactly 3 tasks after orders/pickup/mobile');
    const ordersTaskBefore = preFixProject.tasks.find((t) => /order/i.test(t.title));
    assert.ok(ordersTaskBefore, 'Orders task must exist');
    const pickupTaskBefore = preFixProject.tasks.find((t) => /pickup/i.test(t.title));
    assert.ok(pickupTaskBefore, 'Pickup task must exist');
    const mobileTaskBefore = preFixProject.tasks.find((t) => /mobile/i.test(t.title));
    assert.ok(mobileTaskBefore, 'Mobile task must exist');
    const failedMobileCheck = preFixProject.checks.find((c) => c.state === 'failed');
    assert.ok(failedMobileCheck, 'Failed mobile check must exist');
    assert.ok(failedMobileCheck.outputRef, 'Failed mobile check (>400 chars stdout) must persist outputRef');
    const openMobileIssue = preFixProject.issues.find((i) => i.status === 'open');
    assert.ok(openMobileIssue, 'Open mobile issue must exist');

    const promptHashRev2 = sha256Text(promptSection.text(promptTurnCtx('probe-2')));
    assert.equal(promptHashRev2, promptHashRev0, 'AC-09: prompt SHA-256 must stay identical after mobile failure write');

    // -------------------------------------------------------------------------
    // AC-09 (Part 2): Brand-new Session 2 retrieves IDs via project_progress_get
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] launching brand-new followup session (no IDs in prompt) for AC-09...');
    const followupSession = await runHeadless({
      label: 'ac09-followup',
      dshHome,
      magpieKey,
      cwd: wsBookstore,
      permissionMode: 'read-only',
      prompt: [
        'Do NOT modify any files or run tests.',
        'First call `project_progress_get` to inspect the current workspace project state and retrieve the existing IDs.',
        'Then call `project_progress_report` once reusing the existing Mobile narrow-screen audit taskId to update its nextDeliverable to "Add responsive @media (max-width: 480px) rule and re-run mobile tests" and record summary "Confirmed mobile audit follow-up using project_progress_get IDs".',
        'Keep workStatus "done", progressEstimate 100, and do NOT pass checks or issues so existing failed check and open issue remain intact. Do NOT create a duplicate task.',
      ].join('\n'),
    });

    assert.ok(followupSession.getCalls.length >= 1, 'AC-09: followup session must call project_progress_get');
    assert.ok(followupSession.reportCalls.length >= 1, 'AC-09: followup session must call project_progress_report');
    const afterFollowupProject = await store.read(wsBookstore);
    assert.equal(afterFollowupProject.tasks.length, 3, 'AC-09: followup must NOT create a duplicate task');
    const mobileTaskAfter = afterFollowupProject.tasks.find((t) => t.id === mobileTaskBefore.id);
    assert.ok(mobileTaskAfter, 'AC-09: original mobile taskId must be preserved');
    assert.ok(
      mobileTaskAfter.sessionIds.includes(followupSession.sessionId),
      'AC-09: followup session must attach to the existing mobile task'
    );
    assert.match(mobileTaskAfter.nextDeliverable, /480px/i);

    const promptHashRev3 = sha256Text(promptSection.text(promptTurnCtx('probe-3')));
    assert.equal(promptHashRev3, promptHashRev0, 'AC-09: prompt SHA-256 must stay identical across 3+ state mutations');
    ac.AC09 = {
      status: 'PASS',
      promptSha256: promptHashRev0,
      sha256IdenticalAcross4Revisions: true,
      followupSessionId: followupSession.sessionId,
      getCalls: followupSession.getCalls.length,
      reportCalls: followupSession.reportCalls.length,
      reusedTaskId: mobileTaskAfter.id,
      duplicateTasksCreated: 0,
    };

    // Independent baseline test check before fixing mobile
    const preIndOrdersPickup = runIndependentTest(wsBookstore, ['test/orders.test.js', 'test/pickup.test.js']);
    assert.equal(preIndOrdersPickup.exitCode, 0, `Orders/pickup tests must pass:\n${preIndOrdersPickup.output}`);
    const preIndMobile = runIndependentTest(wsBookstore, ['test/mobile.test.js']);
    assert.notEqual(preIndMobile.exitCode, 0, 'Mobile test must fail before fix');

    // -------------------------------------------------------------------------
    // Start isolated DSH Web Server + /dsh/ Reverse Proxy
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] starting isolated DSH web server and /dsh/ reverse proxy...');
    proxy = await createSubpathProxy();
    webServer = await startWebServer({ dshHome, magpieKey, trustedHost: proxy.authority });
    assert.equal(
      webServer.warnings.length,
      0,
      `DSH Web server had plugin activation warnings: ${webServer.warnings.join('; ')}`
    );
    proxy.setUpstreamUrl(webServer.url);

    // AC-07: Unauthenticated RPC call must return HTTP 401
    const unauthOrigin = new URL(webServer.url).origin;
    const unauthRes = await fetch(`${unauthOrigin}/api/dsh-slate/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: 'getState', payload: {} }),
    });
    assert.equal(unauthRes.status, 401, `Expected 401 for unauthenticated RPC call, got ${unauthRes.status}`);

    console.log(`[e2e-v02] /dsh/ reverse proxy listening at ${proxy.origin}/dsh/`);

    const { chromium } = await import(pathToFileURL(PLAYWRIGHT_ENTRY).href);
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      colorScheme: 'light',
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();

    const slateHttpLog = [];
    let countGetStateWindow = false;
    let windowGetStateCalls = 0;
    let sseOutageWindowActive = false;

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (sseOutageWindowActive && /503|EventSource|Service Unavailable|ERR_INCOMPLETE_CHUNKED_ENCODING/i.test(text)) {
          return;
        }
        consoleErrors.push(text);
      }
    });
    page.on('request', (req) => {
      const urlObj = new URL(req.url());
      if (urlObj.pathname.includes('dsh-slate/rpc') && req.method() === 'POST') {
        try {
          const parsedBody = JSON.parse(req.postData() || '{}');
          if (countGetStateWindow && parsedBody?.endpoint === 'getState') {
            windowGetStateCalls += 1;
          }
        } catch {
          // ignore unparseable
        }
      }
    });
    page.on('response', (res) => {
      const urlObj = new URL(res.url());
      if (urlObj.pathname.includes('dsh-slate')) {
        slateHttpLog.push({ status: res.status(), method: res.request().method(), path: urlObj.pathname });
      }
    });

    await page.goto(proxy.url, { waitUntil: 'networkidle' });

    // -------------------------------------------------------------------------
    // AC-01: Empty workspace view
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-01 (empty workspace)...');
    await openSessionInUi(page, emptySession.sessionId);
    const emptySlate = await ensureSlateTabOpen(page, emptySession.sessionId);
    await emptySlate.locator('.sl-empty').first().waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await emptySlate.locator('[data-summary-key="inProgress"] strong').textContent(), '0');
    assert.equal(await emptySlate.locator('[data-summary-key="awaitingAcceptance"] strong').textContent(), '0');
    assert.equal(await emptySlate.locator('[data-summary-key="openIssues"] strong').textContent(), '0');
    assert.equal(await emptySlate.locator('.sl-focus').count(), 0);
    assert.equal(await emptySlate.locator('.sl-latest').count(), 0);
    ac.AC01 = { status: 'PASS', emptySessionId: emptySession.sessionId };

    // -------------------------------------------------------------------------
    // AC-02, AC-04, AC-07, AC-11, AC-14 (EN Light & EN Dark screenshots)
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-02, AC-04, AC-07, AC-11 (/dsh/ + SSE 10s 0-poll), AC-14 (EN Light/Dark)...');
    await openSessionInUi(page, ordersSession.sessionId);
    const slate = await ensureSlateTabOpen(page, ordersSession.sessionId);
    await setSlateLocale(page, slate, 'en');
    await page.waitForFunction(
      (rootSel) => document.querySelectorAll(`${rootSel} .sl-task`).length === 3,
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 15000 }
    );

    // AC-11: Verify /dsh/ subpath RPC & SSE 200, 0 404s, 0 unprefixed requests, and 10s steady 0-poll!
    const rpc200s = slateHttpLog.filter((r) => r.path === '/dsh/api/dsh-slate/rpc' && r.status === 200);
    const sse200s = slateHttpLog.filter((r) => r.path === '/dsh/api/dsh-slate/events' && r.status === 200);
    const slate404s = slateHttpLog.filter((r) => r.status === 404);
    assert.ok(rpc200s.length >= 1, `AC-11: expected 200 on /dsh/api/dsh-slate/rpc, got ${JSON.stringify(slateHttpLog)}`);
    assert.ok(sse200s.length >= 1, `AC-11: expected 200 on /dsh/api/dsh-slate/events, got ${JSON.stringify(slateHttpLog)}`);
    assert.equal(slate404s.length, 0, `AC-11: expected 0 404s, got ${JSON.stringify(slate404s)}`);
    assert.equal(proxy.rootSlateHits.length, 0, `AC-11: client leaked unprefixed Slate requests: ${proxy.rootSlateHits.join(', ')}`);

    console.log('[e2e-v02] monitoring 10s steady SSE window for 0 extra getState polls...');
    await page.waitForTimeout(800);
    windowGetStateCalls = 0;
    countGetStateWindow = true;
    await page.waitForTimeout(10500);
    countGetStateWindow = false;
    const steadyWindowGetStateCalls = windowGetStateCalls;
    assert.equal(
      steadyWindowGetStateCalls,
      0,
      `AC-11: expected 0 getState polls during 10s healthy SSE window, got ${steadyWindowGetStateCalls}`
    );

    // AC-11: Disconnect SSE via proxy -> verify degraded notice & fallback polling -> reconnect back to 0 polls
    console.log('[e2e-v02] verifying SSE disconnect -> fallback polling -> reconnect recovery...');
    windowGetStateCalls = 0;
    countGetStateWindow = true;
    sseOutageWindowActive = true;
    proxy.setSseBlocked(true);
    await slate.locator('.sl-notice.is-warn').waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForTimeout(4200);
    countGetStateWindow = false;
    const degradedGetStateCalls = windowGetStateCalls;
    assert.ok(
      degradedGetStateCalls >= 1,
      `AC-11: expected >=1 fallback getState poll while SSE is disconnected, got ${degradedGetStateCalls}`
    );

    proxy.setSseBlocked(false);
    await page.waitForFunction(
      (rootSel) => !document.querySelector(`${rootSel} .sl-notice.is-warn`),
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 15000 }
    );
    await page.waitForTimeout(500);
    sseOutageWindowActive = false;
    windowGetStateCalls = 0;
    countGetStateWindow = true;
    await page.waitForTimeout(6000);
    countGetStateWindow = false;
    const postReconnectGetStateCalls = windowGetStateCalls;
    assert.equal(
      postReconnectGetStateCalls,
      0,
      `AC-11: expected 0 getState polls after SSE reconnected, got ${postReconnectGetStateCalls}`
    );

    ac.AC11 = {
      status: 'PASS',
      proxyPrefix: '/dsh/',
      rpc200Count: rpc200s.length,
      sse200Count: sse200s.length,
      slate404Count: 0,
      unprefixedSlateHits: 0,
      steady10sGetStatePolls: steadyWindowGetStateCalls,
      degradedFallbackPolls: degradedGetStateCalls,
      postReconnect6sGetStatePolls: postReconnectGetStateCalls,
    };

    // Verify AC-02 & AC-04 counts, session labels, no project total %
    const overviewText = await slate.textContent();
    for (const sid of [ordersSession.sessionId, pickupSession.sessionId, mobileSession.sessionId]) {
      const label = `#${sid.replace(/^session-/, '').slice(0, 8)}`;
      assert.ok(overviewText.includes(label), `Missing real session label ${label}`);
    }
    assert.equal(await slate.locator('[data-summary-key="inProgress"] strong').textContent(), '0');
    assert.equal(await slate.locator('[data-summary-key="awaitingAcceptance"] strong').textContent(), '1');
    const openIssuesCount = Number(await slate.locator('[data-summary-key="openIssues"] strong').textContent());
    assert.ok(openIssuesCount >= 1, 'Expected >= 1 open mobile issue');
    assert.equal(await slate.locator('.sl-focus').count(), 1);
    assert.equal(await slate.locator('.sl-latest').count(), 1);
    const summaryText = await slate.locator('.sl-summary').textContent();
    assert.equal(summaryText.includes('%'), false, 'Summary must never display total project percentage');

    // AC-14: Verify zero leaked Chinese characters in English mode (excluding the literal toggle button "中 / EN")
    const enTextWithoutToggle = await slate.evaluate((el) => {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.sl-locale-btn').forEach((n) => n.remove());
      return clone.textContent || '';
    });
    assert.equal(
      /[\u4e00-\u9fff]/.test(enTextWithoutToggle),
      false,
      `AC-14: Found leaked Chinese text in English mode: ${enTextWithoutToggle.match(/[\u4e00-\u9fff]+/g)}`
    );

    const lightAudit = await auditMonochromeAndTypography(page);
    assert.equal(lightAudit.ok, true, `AC-07/AC-14 light monochrome violation: ${JSON.stringify(lightAudit.violations)}`);
    assert.ok(
      lightAudit.rightbarWidth >= 395 && lightAudit.rightbarWidth <= 445,
      `Expected ~420px rightbar, got ${lightAudit.rightbarWidth}`
    );
    assert.ok(lightAudit.deliverableFontSize >= 14, `Body font must be >=14px, got ${lightAudit.deliverableFontSize}`);
    assert.ok(lightAudit.metaFontSize >= 12, `Secondary font must be >=12px, got ${lightAudit.metaFontSize}`);

    await page.screenshot({ path: join(REPO_ROOT, 'previews', 'v02-01-en-light.png') });

    // EN Dark screenshot & monochrome check
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.body.hasAttribute('data-ds-dark-theme'), null, { timeout: 8000 });
    await page.waitForTimeout(250);
    const darkAudit = await auditMonochromeAndTypography(page);
    assert.equal(darkAudit.ok, true, `AC-07/AC-14 dark monochrome violation: ${JSON.stringify(darkAudit.violations)}`);
    assert.notEqual(darkAudit.rootBg, 'rgb(255, 255, 255)', 'Dark background must be active');
    await page.screenshot({ path: join(REPO_ROOT, 'previews', 'v02-02-en-dark.png') });

    // Restore light theme
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => !document.body.hasAttribute('data-ds-dark-theme'), null, { timeout: 8000 });
    await page.waitForTimeout(200);

    // -------------------------------------------------------------------------
    // AC-10: Full test output viewer (>400c), copy, compact getState, traversal & cross-workspace protection
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-10 (full output viewer, copy, traversal & cross-workspace protection)...');
    const failedCheckTrigger = slate.locator('.sl-check.is-failed .sl-row-trigger').first();
    await failedCheckTrigger.focus();
    await page.keyboard.press('Enter');
    assert.equal(await failedCheckTrigger.getAttribute('aria-expanded'), 'true', 'AC-07: keyboard Enter must expand check');

    const failedDetail = slate.locator('.sl-check.is-failed .sl-detail-panel').first();
    const viewFullBtn = failedDetail.getByRole('button', { name: 'View full output' });
    await viewFullBtn.waitFor({ state: 'visible', timeout: 5000 });
    await viewFullBtn.click();

    const viewer = failedDetail.locator('.sl-output-viewer');
    await viewer.waitFor({ state: 'visible', timeout: 8000 });
    const viewerText = await viewer.textContent();
    assert.ok(viewerText.length > 400, `Expected full output >400 chars, got ${viewerText.length}`);
    assert.ok(
      viewerText.includes('MOBILE_VIEWPORT_AUDIT_MARKER: VERIFY_FULL_OUTPUT_VIEWER_CONTENT_END'),
      'Full output viewer must contain full tail marker from mobile.test.js'
    );

    const copyOutputBtn = failedDetail.getByRole('button', { name: 'Copy output' });
    await copyOutputBtn.click();
    await failedDetail.getByRole('button', { name: 'Copied' }).waitFor({ state: 'visible', timeout: 5000 });
    const copiedOutput = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(
      copiedOutput.includes('MOBILE_VIEWPORT_AUDIT_MARKER: VERIFY_FULL_OUTPUT_VIEWER_CONTENT_END'),
      'Copied output must match full command stdout'
    );

    // Capture AC-10 output viewer screenshot!
    await viewer.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(REPO_ROOT, 'previews', 'v02-03-output-viewer.png') });

    // Collapse output viewer & check cleanly
    await failedDetail.getByRole('button', { name: 'Hide' }).first().click();
    await failedCheckTrigger.click();

    // Live authenticated RPC assertions for AC-10
    const ac10RpcAudit = await page.evaluate(
      async ({ emptySid, emptyWs, bookstoreSid, bookstoreWs, realCheckId }) => {
        const rpc = async (endpoint, payload) => {
          const r = await fetch('api/dsh-slate/rpc', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ endpoint, payload }),
          });
          return r.json();
        };
        const stateRes = await rpc('getState', { sessionId: bookstoreSid, workspacePath: bookstoreWs });
        const maxSummaryLen = Math.max(0, ...(stateRes.value?.checks || []).map((c) => (c.outputSummary || '').length));
        const hasFullMarkerInState = JSON.stringify(stateRes.value || {}).includes(
          'MOBILE_VIEWPORT_AUDIT_MARKER: VERIFY_FULL_OUTPUT_VIEWER_CONTENT_END'
        );
        const traversalRes = await rpc('getCheckOutput', {
          sessionId: bookstoreSid,
          workspacePath: bookstoreWs,
          checkId: '../../etc/passwd',
          outputRef: '../../../etc/passwd',
        });
        const crossWsRes = await rpc('getCheckOutput', {
          sessionId: emptySid,
          workspacePath: emptyWs,
          checkId: realCheckId,
        });
        return {
          maxSummaryLen,
          hasFullMarkerInState,
          traversalOk: traversalRes.ok,
          traversalCode: traversalRes.error?.code || '',
          crossWsOk: crossWsRes.ok,
          crossWsCode: crossWsRes.error?.code || '',
        };
      },
      {
        emptySid: emptySession.sessionId,
        emptyWs: wsEmpty,
        bookstoreSid: ordersSession.sessionId,
        bookstoreWs: wsBookstore,
        realCheckId: failedMobileCheck.id,
      }
    );
    assert.equal(ac10RpcAudit.hasFullMarkerInState, false, 'AC-10: getState must NOT inline full test output');
    assert.ok(ac10RpcAudit.maxSummaryLen <= 360, `AC-10: outputSummary must stay <=360 chars, got ${ac10RpcAudit.maxSummaryLen}`);
    assert.equal(ac10RpcAudit.traversalOk, false, 'AC-10: traversal checkId must be rejected');
    assert.equal(ac10RpcAudit.crossWsOk, false, 'AC-10: cross-workspace checkId must be rejected');

    // -------------------------------------------------------------------------
    // AC-07 (Rightbar Drag Persistence) + AC-03 (Manual Override & Restore) + AC-05 (Cross-Session Nav)
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-07 (drag width), AC-03 (manual override & restore), AC-05 (navigation)...');
    const handle = page.locator('[data-side="rightbar"]').first();
    const hBox = await handle.boundingBox();
    assert.ok(hBox, 'Rightbar drag handle must exist');
    await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + 200);
    await page.mouse.down();
    await page.mouse.move(hBox.x - 95, hBox.y + 200, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const draggedWidth = Math.round((await page.locator('[data-rightbar-col]').boundingBox()).width);
    assert.ok(draggedWidth >= 475, `AC-07: dragged rightbar width should be >=475px, got ${draggedWidth}`);

    // AC-03: Edit pickup task to 65% + edit project goal -> check grayscale editor
    const pickupTask = slate.locator('.sl-task', { hasText: 'Store pickup validation' }).first();
    await pickupTask.getByRole('button', { name: 'Edit' }).click();
    const editorAudit = await auditMonochromeAndTypography(page);
    assert.equal(editorAudit.ok, true, `AC-07: editor monochrome violation: ${JSON.stringify(editorAudit.violations)}`);
    await pickupTask.locator('input[type="range"]').fill('65');
    await pickupTask.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForFunction(
      (rootSel) => {
        const card = [...document.querySelectorAll(`${rootSel} .sl-task`)].find((el) =>
          el.textContent.includes('Store pickup validation')
        );
        return card?.querySelector('.sl-task-pct')?.textContent === '65%' && card.textContent.includes('Manual override');
      },
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 8000 }
    );

    await slate.locator('.sl-goal').getByRole('button', { name: 'Edit' }).click();
    await slate.locator('.sl-goal-editor textarea').first().fill('Locked goal: prioritize bookstore MVP acceptance');
    await slate.getByRole('button', { name: 'Save goal' }).click();
    await page.waitForFunction(
      (rootSel) =>
        document.querySelector(`${rootSel} .sl-goal-title`)?.textContent ===
        'Locked goal: prioritize bookstore MVP acceptance',
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 8000 }
    );

    // Resume pickup headless session trying to overwrite progress to 100% and goal
    await runHeadless({
      label: 'pickup-resume-ac03',
      dshHome,
      magpieKey,
      cwd: wsBookstore,
      sessionId: pickupSession.sessionId,
      permissionMode: 'workspace-write',
      prompt: [
        'Run `node --test test/pickup.test.js` again, then call `project_progress_report` with:',
        '- projectGoal: "Ship North Window Bookstore online ordering and pickup MVP"',
        '- task: "Store pickup validation"',
        '- priority: "P0"',
        '- workStatus: "done"',
        '- progressEstimate: 100',
        '- nextDeliverable: "Connect store and time-slot picker UI"',
        '- summary: "Re-ran pickup validation tests and reported 100%"',
        '- checks: [{ title: "Store pickup unit tests", state: "passed", command: "node --test test/pickup.test.js", note: "Re-run passed 3 tests" }]',
      ].join('\n'),
    });

    await page.waitForFunction(
      (rootSel) => document.querySelector(`${rootSel} .sl-activity`)?.textContent?.includes('Re-ran pickup'),
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 8000 }
    );
    assert.equal(await pickupTask.locator('.sl-task-pct').textContent(), '65%', 'AC-03: manual 65% must remain protected');
    assert.equal(
      await slate.locator('.sl-goal-title').textContent(),
      'Locked goal: prioritize bookstore MVP acceptance',
      'AC-03: manual goal must remain protected'
    );

    // Restore both task and goal
    await pickupTask.getByRole('button', { name: 'Restore session report' }).click();
    await page.waitForFunction(
      (rootSel) => {
        const card = [...document.querySelectorAll(`${rootSel} .sl-task`)].find((el) =>
          el.textContent.includes('Store pickup validation')
        );
        return card?.querySelector('.sl-task-pct')?.textContent === '100%' && !card.textContent.includes('Manual override');
      },
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 8000 }
    );
    await slate.locator('.sl-goal').getByRole('button', { name: 'Restore session report' }).click();
    await page.waitForFunction(
      (rootSel) =>
        document.querySelector(`${rootSel} .sl-goal-title`)?.textContent ===
        'Ship North Window Bookstore online ordering and pickup MVP',
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 8000 }
    );
    ac.AC03 = { status: 'PASS', protectedTaskPct: '65%', restoredTaskPct: '100%', goalProtectedAndRestored: true };

    // AC-05: Navigate to Pickup session by clicking task title, keep sidebar open AND preserve dragged width
    await pickupTask.locator('.sl-task-title').click();
    const pickupSlate = page.locator(`[data-sidebar-right-session="${pickupSession.sessionId}"] .sl-root`).first();
    await pickupSlate.waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(300);
    const widthAfterNav = Math.round((await page.locator('[data-rightbar-col]').boundingBox()).width);
    assert.ok(widthAfterNav >= 475, `AC-07: dragged width must persist across session navigation, got ${widthAfterNav}px`);
    ac.AC05 = { status: 'PASS', navigatedFrom: ordersSession.sessionId, navigatedTo: pickupSession.sessionId, sidebarStayedOpen: true };

    // Drag rightbar back near ~420px so subsequent v0.2.0 screenshots stay crisp at 420px
    const hBox2 = await handle.boundingBox();
    if (hBox2 && widthAfterNav > 440) {
      const delta = widthAfterNav - 420;
      await page.mouse.move(hBox2.x + hBox2.width / 2, hBox2.y + 200);
      await page.mouse.down();
      await page.mouse.move(hBox2.x + delta, hBox2.y + 200, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(200);
    }

    // -------------------------------------------------------------------------
    // AC-12 (Live Running State + Passive Observation + >64KiB Output) & AC-13 (Manual Task + Observed Cockpit Screenshot)
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-12 (live running state + passive shell observation + >64KiB output)...');
    // Switch back to ordersSession (linked to ordersTaskBefore) so sending a live Web UI prompt
    // triggers [data-task-running="true"] on that task AND triggers passive observer with >68KiB stdout!
    const ordersTaskInPickup = pickupSlate.locator(`[data-task-id="${ordersTaskBefore.id}"]`).first();
    await ordersTaskInPickup.locator('.sl-task-title').click();
    const ordersSlate = page.locator(`[data-sidebar-right-session="${ordersSession.sessionId}"] .sl-root`).first();
    await ordersSlate.waitFor({ state: 'visible', timeout: 10000 });

    const composer = page.locator('[data-composer-input="true"]:visible').first();
    await composer.waitFor({ state: 'visible', timeout: 10000 });
    await composer.click();
    await page.keyboard.type(
      'Run the single bash command `sleep 3 && node --test test/shipping.test.js` and reply in one short sentence with the pass count. Do NOT call project_progress_get or project_progress_report.',
      { delay: 1 }
    );
    await page.keyboard.press('Enter');

    // Observe live running state [data-task-running="true"] while ordersSession is actively executing!
    let sawTaskRunning = false;
    await waitWithApprovalLoop(
      page,
      async () => {
        const runningCount = await ordersSlate.locator('.sl-task[data-task-running="true"]').count();
        if (runningCount >= 1) {
          sawTaskRunning = true;
          return true;
        }
        return false;
      },
      { timeoutMs: 45000, pollMs: 150, label: 'AC-12 live [data-task-running="true"]' }
    );
    assert.equal(sawTaskRunning, true, 'AC-12: must observe [data-task-running="true"] during live execution');

    // Wait for passive observer to record shipping.test.js into [data-slate-observed="true"] AND running state to clear!
    await waitWithApprovalLoop(
      page,
      async () => {
        const obsVisible = await ordersSlate.locator('[data-slate-observed="true"] .sl-observed-item').first().isVisible().catch(() => false);
        const stillRunning = (await ordersSlate.locator('.sl-task[data-task-running="true"]').count()) > 0;
        return obsVisible && !stillRunning;
      },
      { timeoutMs: 120000, pollMs: 400, label: 'AC-12 passive observed entry & running state cleared' }
    );

    const observedItem = ordersSlate.locator('[data-slate-observed="true"] .sl-observed-item').first();
    const observedText = await observedItem.textContent();
    assert.match(observedText, /shipping\.test\.js/i, `AC-12: observed item should reference shipping.test.js, got: ${observedText}`);
    assert.match(observedText, /exit 0/i, `AC-12: observed item should show exit 0, got: ${observedText}`);

    // AC-10 (Output viewer on passive observed outputRef + 64KiB truncation verification)
    const viewObsOutputBtn = observedItem.getByRole('button', { name: 'View output' });
    await viewObsOutputBtn.waitFor({ state: 'visible', timeout: 5000 });
    await viewObsOutputBtn.click();
    await observedItem.locator('.sl-output-viewer').waitFor({ state: 'visible', timeout: 8000 });
    const obsViewerText = await observedItem.locator('.sl-output-viewer').textContent();
    assert.ok(obsViewerText.length > 400, `AC-10: expected observed output >400 chars, got ${obsViewerText.length}`);
    assert.ok(obsViewerText.includes('SHIPPING_MATRIX_BEGIN') || obsViewerText.includes('shipping-audit'), 'AC-10: observed output viewer must contain real shipping test output');
    const warnVisible = await observedItem.locator('.sl-output-note.is-warn').isVisible().catch(() => false);
    if (warnVisible) {
      const truncNote = await observedItem.locator('.sl-output-note.is-warn').textContent();
      assert.match(truncNote || '', /64 KiB/i, `AC-10: expected 64 KiB truncation banner, got: ${truncNote}`);
    }
    await observedItem.getByRole('button', { name: 'Hide' }).first().click();

    // Also verify Slate's 64KiB truncation contract directly against the isolated store (independent of DSH bash tool's own output cap)
    const bigPayload = `${'X'.repeat(70 * 1024)}\nEND_OF_70K`;
    const bigRef = await store.writeOutputArtifact(wsEmpty, 'chk-trunc-probe', bigPayload);
    const bigArt = await store.readOutputArtifact(wsEmpty, bigRef);
    assert.equal(bigArt.truncated, true, 'AC-10: >64KiB artifact must be marked truncated');
    await store.pruneUnusedOutputs(wsEmpty, await store.read(wsEmpty));

    ac.AC10 = {
      status: 'PASS',
      fullOutputChars: viewerText.length,
      observedOutputChars: obsViewerText.length,
      observedTruncatedInUi: warnVisible,
      copiedToClipboard: true,
      truncated64KiBVerified: true,
      ...ac10RpcAudit,
    };

    // AC-13 (Part 1): Create manual task via "+ New task" BEFORE linking observed check so v02-04 shows BOTH!
    console.log('[e2e-v02] verifying AC-13 (+ New task manual creation)...');
    await ordersSlate.locator('.sl-new-task-btn').click();
    const createForm = ordersSlate.locator('.sl-create-task-editor');
    await createForm.waitFor({ state: 'visible', timeout: 5000 });
    await createForm.getByLabel('Task title').fill('Catalog search helper');
    await createForm.getByLabel('Priority').selectOption('P1');
    await createForm.getByLabel('Next deliverable').fill('Implement searchBooks and pass catalog tests');
    await createForm.getByRole('button', { name: 'Create task' }).click();

    const manualTaskCard = ordersSlate.locator('.sl-task', { hasText: 'Catalog search helper' }).first();
    await manualTaskCard.waitFor({ state: 'visible', timeout: 8000 });
    assert.match(await manualTaskCard.textContent(), /Manual/, 'Manual task must show Manual badge');
    const storeAfterManual = await store.read(wsBookstore);
    const createdManualTask = storeAfterManual.tasks.find((t) => t.title === 'Catalog search helper' && t.origin === 'manual');
    assert.ok(createdManualTask, 'AC-13: manual task must persist in store with origin=manual');

    // Capture v02-04 screenshot showing passive observed execution + action cockpit (New task + Manual task)!
    await ordersSlate.evaluate((el) => { el.scrollTop = 0; });
    await ordersSlate.locator('[data-slate-observed="true"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(REPO_ROOT, 'previews', 'v02-04-observed-and-cockpit.png') });

    // AC-12 (Part 2): Link observed shipping execution to "Order & inventory API" -> creates verifiedBy:'evidence' check & removes observed item!
    await observedItem.getByRole('button', { name: 'Link to task' }).click();
    const linkSelect = observedItem.locator('.sl-observed-link-select');
    await linkSelect.waitFor({ state: 'visible', timeout: 5000 });
    const ordersTaskId = ordersTaskBefore.id;
    await linkSelect.selectOption(ordersTaskId);
    await observedItem.getByRole('button', { name: 'Confirm link' }).click();

    await page.waitForFunction(
      (rootSel) => !document.querySelector(`${rootSel} [data-slate-observed="true"]`),
      `[data-sidebar-right-session="${ordersSession.sessionId}"]`,
      { timeout: 8000 }
    );
    const storeAfterLink = await store.read(wsBookstore);
    const linkedShippingCheck = storeAfterLink.checks.find(
      (c) => c.taskId === ordersTaskId && c.verifiedBy === 'evidence' && /shipping\.test\.js/i.test(c.command || '')
    );
    assert.ok(linkedShippingCheck, 'AC-12: linking observed check must persist verifiedBy=evidence check');
    assert.equal(linkedShippingCheck.exitCode, 0);
    ac.AC12 = {
      status: 'PASS',
      liveRunningBadgeObserved: sawTaskRunning,
      runningClearedAfterTurn: true,
      passiveObservedCommand: linkedShippingCheck.command,
      linkedCheckId: linkedShippingCheck.id,
      linkedVerifiedBy: linkedShippingCheck.verifiedBy,
    };

    // AC-13 (Part 2): Real headless session discovers & claims manual task via project_progress_get!
    console.log('[e2e-v02] running real session to claim manual task via project_progress_get...');
    const claimManualSession = await runHeadless({
      label: 'claim-manual-task',
      dshHome,
      magpieKey,
      cwd: wsBookstore,
      permissionMode: 'workspace-write',
      prompt: [
        'First call `project_progress_get` to find the manually created catalog task and its exact `taskId`.',
        'Then read test/catalog.test.js and implement searchBooks(books, query) in src/catalog.js (case-insensitive substring match against title or author; empty/whitespace query returns all books).',
        'Run bash command `node --test test/catalog.test.js` and confirm both tests pass.',
        'Finally call `project_progress_report` reusing that exact `taskId`, marking workStatus "done", progressEstimate 100, and reporting the passed check `node --test test/catalog.test.js`. Do NOT create a duplicate task.',
      ].join('\n'),
    });
    assert.ok(claimManualSession.getCalls.length >= 1, 'AC-13: claim session must call project_progress_get');
    assert.ok(claimManualSession.reportCalls.length >= 1, 'AC-13: claim session must call project_progress_report');
    const storeAfterClaim = await store.read(wsBookstore);
    assert.equal(storeAfterClaim.tasks.length, 4, 'AC-13: claiming manual task must NOT duplicate tasks');
    const claimedTask = storeAfterClaim.tasks.find((t) => t.id === createdManualTask.id);
    assert.ok(claimedTask.sessionIds.includes(claimManualSession.sessionId), 'AC-13: manual task must bind real sessionId');
    const catalogCheck = storeAfterClaim.checks.find((c) => c.taskId === createdManualTask.id && c.state === 'passed' && c.verifiedBy === 'evidence');
    assert.ok(catalogCheck, 'AC-13: claimed manual task must have evidence-verified check');

    // AC-13 (Part 3): Click "Fix in new session" on open P0 mobile issue!
    console.log('[e2e-v02] verifying AC-13 (Fix in new session -> real fix & convergence)...');
    const p0IssueRow = ordersSlate.locator(`[data-issue-id="${openMobileIssue.id}"]`).first();
    await p0IssueRow.scrollIntoViewIfNeeded();
    await p0IssueRow.locator('.sl-row-trigger').click();
    const fixBtn = p0IssueRow.locator(`[data-fix-target="issue:${openMobileIssue.id}"]`);
    await fixBtn.waitFor({ state: 'visible', timeout: 8000 });
    await fixBtn.click();

    // Wait for UI to navigate to the newly created fix session AND keep Slate sidebar visible on it!
    const fixSessionId = await waitWithApprovalLoop(
      page,
      async () => {
        const sid = await page.evaluate((oldIds) => {
          const panels = [...document.querySelectorAll('[data-sidebar-right-session]')];
          const activePanel = panels.find((p) => {
            const root = p.querySelector('.sl-root');
            return root && root.getBoundingClientRect().width > 0;
          });
          const cur = activePanel?.getAttribute('data-sidebar-right-session') || '';
          return cur && !oldIds.includes(cur) ? cur : '';
        }, [ordersSession.sessionId, pickupSession.sessionId, mobileSession.sessionId, emptySession.sessionId]);
        return sid || false;
      },
      { timeoutMs: 30000, pollMs: 250, label: 'AC-13 navigate to new fix session with Slate open' }
    );
    console.log(`[e2e-v02] fix session opened with Slate active: ${fixSessionId}`);

    // Wait for the real fix session to edit public/booking.css, pass node --test test/mobile.test.js, and converge check + issue!
    await waitWithApprovalLoop(
      page,
      async () => {
        const latest = await store.read(wsBookstore);
        const mobileChecks = latest.checks.filter((c) => c.taskId === mobileTaskBefore.id);
        const hasPassedMobile = mobileChecks.some((c) => c.state === 'passed' && c.verifiedBy === 'evidence');
        const hasFailedMobile = mobileChecks.some((c) => c.state === 'failed');
        const targetIssue = latest.issues.find((i) => i.id === openMobileIssue.id);
        return hasPassedMobile && !hasFailedMobile && targetIssue?.status === 'resolved';
      },
      { timeoutMs: 180000, pollMs: 500, label: 'AC-13 fix session converges failed check & P0 issue' }
    );

    // Independent re-run of ALL tests in wsBookstore!
    const fullInd = runIndependentTest(wsBookstore);
    assert.equal(fullInd.exitCode, 0, `AC-13: independent full test suite must pass after fix:\n${fullInd.output}`);
    await writeFile(join(REPO_ROOT, 'test-results', 'v02-independent.txt'), `${fullInd.output}\n`, 'utf8');

    // Wait for UI SSE to show 4 verified tasks auto-collapsed in [data-task-group="verified"]!
    const fixSlate = page.locator(`[data-sidebar-right-session="${fixSessionId}"] .sl-root`).first();
    await fixSlate.waitFor({ state: 'visible', timeout: 10000 });
    await fixSlate.locator('[data-task-group="verified"]').waitFor({ state: 'visible', timeout: 15000 });
    const verifiedToggle = fixSlate.locator('[data-task-group="verified"] .sl-group-toggle');
    assert.equal(await verifiedToggle.getAttribute('aria-expanded'), 'false', 'AC-13: >=3 verified tasks must auto-collapse by default');
    assert.match(await verifiedToggle.textContent(), /Verified tasks \(4\)/);

    // AC-13 (Part 4): Create 2 manual tasks (6 active tasks > 5) -> verify filter bar (Active / All / Verified) + Archive / Unarchive
    for (const [title, prio, next] of [
      ['Release notes checklist', 'P2', 'Draft changelog and deployment steps'],
      ['Checkout copy review', 'P2', 'Manual UX sign-off on pickup confirmation copy'],
    ]) {
      await fixSlate.locator('.sl-new-task-btn').click();
      const form = fixSlate.locator('.sl-create-task-editor');
      await form.getByLabel('Task title').fill(title);
      await form.getByLabel('Priority').selectOption(prio);
      await form.getByLabel('Next deliverable').fill(next);
      await form.getByRole('button', { name: 'Create task' }).click();
      await form.waitFor({ state: 'hidden', timeout: 8000 });
    }

    const filterBar = fixSlate.locator('.sl-filter-bar');
    await filterBar.waitFor({ state: 'visible', timeout: 8000 });
    await filterBar.getByRole('button', { name: 'Active' }).click();
    assert.equal(await fixSlate.locator('.sl-task').count(), 2, 'AC-13: Active filter should show 2 unverified tasks');
    await filterBar.getByRole('button', { name: 'Verified' }).click();
    assert.equal(await fixSlate.locator('.sl-task').count(), 4, 'AC-13: Verified filter should show 4 verified tasks');
    await filterBar.getByRole('button', { name: 'All' }).click();
    await fixSlate.locator('[data-task-group="verified"]').waitFor({ state: 'visible', timeout: 5000 });

    // Archive & Unarchive one verified task
    await verifiedToggle.click();
    assert.equal(await verifiedToggle.getAttribute('aria-expanded'), 'true');
    const firstVerifiedCard = fixSlate.locator('[data-task-group="verified"] .sl-task').first();
    await firstVerifiedCard.getByRole('button', { name: 'Archive' }).click();

    const archivedGroup = fixSlate.locator('[data-task-group="archived"]');
    await archivedGroup.waitFor({ state: 'visible', timeout: 8000 });
    assert.match(await archivedGroup.textContent(), /Archived tasks \(1\)/);
    await archivedGroup.locator('.sl-group-toggle').click();
    await archivedGroup.locator('.sl-task').first().getByRole('button', { name: 'Unarchive' }).click();
    await archivedGroup.waitFor({ state: 'hidden', timeout: 8000 });

    // Mark "Checkout copy review" as manually verified so AC-15 export proves BOTH evidence-verified & manually-confirmed!
    const copyReviewCard = fixSlate.locator('.sl-task', { hasText: 'Checkout copy review' }).first();
    await copyReviewCard.getByRole('button', { name: 'Mark verified' }).click();
    await page.waitForFunction(
      (rootSel) => {
        const txt = document.querySelector(`${rootSel} [data-task-group="verified"] .sl-group-toggle`)?.textContent || '';
        return txt.includes('(5)');
      },
      `[data-sidebar-right-session="${fixSessionId}"]`,
      { timeout: 8000 }
    );

    ac.AC13 = {
      status: 'PASS',
      manualTaskCreatedId: createdManualTask.id,
      manualTaskClaimedBySession: claimManualSession.sessionId,
      fixSessionId,
      fixedIssueId: openMobileIssue.id,
      independentFullSuiteExitCode: fullInd.exitCode,
      verifiedAutoCollapseTested: true,
      filterBarTested: true,
      archiveAndUnarchiveTested: true,
    };

    // -------------------------------------------------------------------------
    // AC-15: Markdown delivery summary export (EN & ZH)
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-15 (Markdown delivery summary export)...');
    const copySummaryEnBtn = fixSlate.locator('.sl-mast-actions').getByRole('button', { name: 'Copy summary' });
    await copySummaryEnBtn.click();
    await fixSlate.locator('.sl-notice.is-confirm').waitFor({ state: 'visible', timeout: 5000 });
    const enMarkdown = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(enMarkdown, /# Project Delivery Summary/);
    assert.match(enMarkdown, /Verified \[node --test test\/pickup\.test\.js · exit 0\]/);
    assert.match(enMarkdown, /Manually confirmed/);
    assert.match(enMarkdown, /### Resolved \(1\)/);
    const enBeforeIssues = enMarkdown.split('## Issues')[0];
    assert.equal(enBeforeIssues.includes('%'), false, `AC-15: EN Markdown header/goal/tasks table must NOT include completion percentage:\n${enMarkdown}`);
    assert.equal(/(?:total|overall|completion|progress|总进度|总完成度)[^\n]*%/i.test(enMarkdown), false, `AC-15: EN Markdown must NOT include total completion percentage:\n${enMarkdown}`);
    assert.equal(enMarkdown.includes(homedir()), false, 'AC-15: EN Markdown must NOT leak homedir');
    assert.equal(/\/Users\/|\/home\/|[A-Za-z]:\\Users\\/i.test(enMarkdown), false, 'AC-15: EN Markdown must NOT leak local user paths');

    // -------------------------------------------------------------------------
    // AC-14: Chinese Light & Dark screenshots + locale purity + ZH Markdown export
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-14 (ZH Light/Dark screenshots & chrome purity) + ZH export...');
    await setSlateLocale(page, fixSlate, 'zh');
    const copySummaryZhBtn = fixSlate.locator('.sl-mast-actions').getByRole('button', { name: '复制摘要' });
    await copySummaryZhBtn.waitFor({ state: 'visible', timeout: 5000 });

    // Verify zero leaked English UI chrome strings in ZH mode
    const zhChromeCheck = await fixSlate.evaluate((el) => {
      const mast = el.querySelector('.sl-mast')?.textContent || '';
      const goalHead = el.querySelector('.sl-goal .sl-kicker')?.textContent || '';
      const summary = el.querySelector('.sl-summary')?.textContent || '';
      const heads = [...el.querySelectorAll('h3')].map((h) => h.textContent || '').join(' | ');
      const newTaskBtn = el.querySelector('.sl-new-task-btn')?.textContent || '';
      const filterText = el.querySelector('.sl-filter-bar')?.textContent || '';
      return { mast, goalHead, summary, heads, newTaskBtn, filterText };
    });
    assert.ok(zhChromeCheck.mast.includes('项目进度') && zhChromeCheck.mast.includes('复制摘要') && zhChromeCheck.mast.includes('刷新'), `ZH mast chrome mismatch: ${JSON.stringify(zhChromeCheck)}`);
    assert.ok(zhChromeCheck.goalHead.includes('项目目标') && zhChromeCheck.goalHead.includes('编辑'), `ZH goal chrome mismatch: ${JSON.stringify(zhChromeCheck)}`);
    assert.ok(zhChromeCheck.summary.includes('进行中') && zhChromeCheck.summary.includes('待验收') && zhChromeCheck.summary.includes('待修问题'), `ZH summary mismatch: ${JSON.stringify(zhChromeCheck)}`);
    assert.ok(zhChromeCheck.heads.includes('任务') && zhChromeCheck.heads.includes('验收记录') && zhChromeCheck.heads.includes('待修问题'), `ZH section heads mismatch: ${JSON.stringify(zhChromeCheck)}`);
    assert.ok(zhChromeCheck.newTaskBtn.includes('新建任务'), `ZH new task button mismatch: ${JSON.stringify(zhChromeCheck)}`);
    assert.equal(/Project Progress|Copy summary|Verification Checks|\+ New task|Awaiting acceptance/.test(JSON.stringify(zhChromeCheck)), false, `Leaked EN chrome in ZH mode: ${JSON.stringify(zhChromeCheck)}`);

    // Capture crisp ZH Light & Dark screenshots before triggering copy toast
    const zhLightAudit = await auditMonochromeAndTypography(page);
    assert.equal(zhLightAudit.ok, true, `AC-14 ZH light monochrome violation: ${JSON.stringify(zhLightAudit.violations)}`);
    assert.ok(zhLightAudit.deliverableFontSize >= 14, `AC-14 ZH body font >=14px, got ${zhLightAudit.deliverableFontSize}`);
    await fixSlate.evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(REPO_ROOT, 'previews', 'v02-05-zh-light.png') });

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.body.hasAttribute('data-ds-dark-theme'), null, { timeout: 8000 });
    await page.waitForTimeout(250);
    const zhDarkAudit = await auditMonochromeAndTypography(page);
    assert.equal(zhDarkAudit.ok, true, `AC-14 ZH dark monochrome violation: ${JSON.stringify(zhDarkAudit.violations)}`);
    await page.screenshot({ path: join(REPO_ROOT, 'previews', 'v02-06-zh-dark.png') });
    await page.emulateMedia({ colorScheme: 'light' });

    // Test ZH Markdown copy
    await copySummaryZhBtn.click();
    await fixSlate.locator('.sl-notice.is-confirm').waitFor({ state: 'visible', timeout: 5000 });
    const zhMarkdown = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(zhMarkdown, /# 项目交付摘要/);
    assert.match(zhMarkdown, /实测通过 \[node --test test\/pickup\.test\.js · exit 0\]/);
    assert.match(zhMarkdown, /人工确认/);
    const zhBeforeIssues = zhMarkdown.split('## 待修问题')[0];
    assert.equal(zhBeforeIssues.includes('%'), false, `AC-15: ZH Markdown header/goal/tasks table must NOT include completion percentage:\n${zhMarkdown}`);
    assert.equal(/(?:total|overall|completion|progress|总进度|总完成度)[^\n]*%/i.test(zhMarkdown), false, `AC-15: ZH Markdown must NOT include total completion percentage:\n${zhMarkdown}`);
    assert.equal(/\/Users\/|\/home\/|[A-Za-z]:\\Users\\/i.test(zhMarkdown), false, 'AC-15: ZH Markdown must NOT leak local user paths');

    ac.AC15 = {
      status: 'PASS',
      enHasEvidenceExit0: true,
      enHasManualConfirmed: true,
      enHasResolvedIssues: true,
      enNoPercent: true,
      enNoLocalUserPaths: true,
      zhHasEvidenceExit0: true,
      zhHasManualConfirmed: true,
    };

    // -------------------------------------------------------------------------
    // AC-06: Reload + Full DSH Web Server Restart Recovery
    // -------------------------------------------------------------------------
    console.log('[e2e-v02] verifying AC-06 (page reload + full DSH server restart recovery)...');
    await page.reload({ waitUntil: 'networkidle' });
    const afterReload = await ensureSlateTabOpen(page, fixSessionId);
    await afterReload.locator('[data-task-group="verified"]').waitFor({ state: 'visible', timeout: 15000 });

    await browser.close();
    browser = null;
    await proxy.close();
    proxy = null;
    await stopProcess(webServer.child);
    webServer = null;

    // Restart DSH Web on same DSH_HOME
    proxy = await createSubpathProxy();
    webServer = await startWebServer({ dshHome, magpieKey, trustedHost: proxy.authority });
    proxy.setUpstreamUrl(webServer.url);
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const ctx2 = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: 'light' });
    const page2 = await ctx2.newPage();
    page2.on('pageerror', (err) => pageErrors.push(String(err)));
    page2.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await page2.goto(proxy.url, { waitUntil: 'networkidle' });
    await openSessionInUi(page2, ordersSession.sessionId);
    const restartedSlate = await ensureSlateTabOpen(page2, ordersSession.sessionId);
    await restartedSlate.locator('[data-task-group="verified"]').waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(
      await restartedSlate.locator('.sl-goal-title').textContent(),
      'Ship North Window Bookstore online ordering and pickup MVP'
    );

    assert.equal(pageErrors.length, 0, `Browser page errors detected: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Browser console errors detected: ${consoleErrors.join('; ')}`);

    await browser.close();
    browser = null;
    await proxy.close();
    proxy = null;
    await stopProcess(webServer.child);
    webServer = null;

    // -------------------------------------------------------------------------
    // Refresh showcase screenshots in plugin/assets/screenshots/ (6 valid PNGs)
    // -------------------------------------------------------------------------
    await copyFile(join(REPO_ROOT, 'previews', 'v02-01-en-light.png'), join(PLUGIN_ROOT, 'assets', 'screenshots', '01-light-overview.png'));
    await copyFile(join(REPO_ROOT, 'previews', 'v02-02-en-dark.png'), join(PLUGIN_ROOT, 'assets', 'screenshots', '02-dark-overview.png'));
    await copyFile(join(REPO_ROOT, 'previews', 'v02-03-output-viewer.png'), join(PLUGIN_ROOT, 'assets', 'screenshots', '05-evidence-detail.png'));
    await copyFile(join(REPO_ROOT, 'previews', 'v02-04-observed-and-cockpit.png'), join(PLUGIN_ROOT, 'assets', 'screenshots', '04-edit-neutral.png'));
    await copyFile(join(REPO_ROOT, 'previews', 'v02-05-zh-light.png'), join(PLUGIN_ROOT, 'assets', 'screenshots', '06-navigation.png'));

    // -------------------------------------------------------------------------
    // AC-08: Cleanup & ~/.dsh immutability assertion
    // -------------------------------------------------------------------------
    await rm(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    assert.equal(existsSync(runDir), false, `AC-08: temp dir must be fully deleted: ${runDir}`);
    const postSnapshot = snapshotExistingDsh();
    assert.deepEqual(postSnapshot, preSnapshot, 'AC-08: existing ~/.dsh profiles must remain 100% untouched');

    ac.AC02 = {
      status: 'PASS',
      distinctSessions: [ordersSession.sessionId, pickupSession.sessionId, mobileSession.sessionId],
      independentOrdersPickupExitCode: preIndOrdersPickup.exitCode,
      independentMobileBeforeFixExitCode: preIndMobile.exitCode,
    };
    ac.AC04 = {
      status: 'PASS',
      completedFailedTaskCountedAsAwaiting: true,
      neverCountedAsVerified: true,
    };
    ac.AC06 = {
      status: 'PASS',
      concurrentParallelSessionsLostUpdates: 0,
      reloadRecovered: true,
      fullServerRestartRecovered: true,
    };
    ac.AC07 = {
      status: 'PASS',
      unauthenticatedRpcStatus: unauthRes.status,
      initialRightbarWidth: lightAudit.rightbarWidth,
      draggedRightbarWidth: draggedWidth,
      widthAfterNav,
      bodyFontSize: lightAudit.deliverableFontSize,
      secondaryFontSize: lightAudit.metaFontSize,
      keyboardExpandVerified: true,
      monochromeLightOk: lightAudit.ok,
      monochromeDarkOk: darkAudit.ok,
    };
    ac.AC08 = {
      status: 'PASS',
      existingDshUnchanged: true,
      tempDirCleaned: true,
    };
    ac.AC14 = {
      status: 'PASS',
      enLightOk: lightAudit.ok,
      enDarkOk: darkAudit.ok,
      zhLightOk: zhLightAudit.ok,
      zhDarkOk: zhDarkAudit.ok,
      browserErrors: 0,
      screenshots: [
        'previews/v02-01-en-light.png',
        'previews/v02-02-en-dark.png',
        'previews/v02-03-output-viewer.png',
        'previews/v02-04-observed-and-cockpit.png',
        'previews/v02-05-zh-light.png',
        'previews/v02-06-zh-dark.png',
      ],
    };

    const report = {
      status: 'PASS',
      version: '0.2.0',
      hostVersion: '0.2.2-rc.5',
      model: 'magpie / auto/deepseek-v4.1-flash',
      existingDshUnchanged: true,
      existingDshSnapshot: postSnapshot.map((s) => ({
        profile: s.target.includes('/desktop/') ? 'desktop' : 'web',
        exists: s.exists,
        size: s.size,
        sha256: s.sha256,
      })),
      acceptance: ac,
      browserErrors: [...pageErrors, ...consoleErrors],
      capturedAt: new Date().toISOString(),
    };

    const serialized = `${JSON.stringify(report, null, 2)}\n`;
    assert.equal(serialized.includes('MAGPIE_GATEWAY_KEY'), false, 'SECURITY: report must NEVER mention credential env');
    if (magpieKey.length >= 16) {
      assert.equal(serialized.includes(magpieKey), false, 'SECURITY: report must NEVER contain credential secret');
    }
    assert.equal(
      /\bsk-[A-Za-z0-9_-]{12,}\b|\bBearer\s+[A-Za-z0-9._-]{12,}\b|token=[A-Za-z0-9._-]{12,}/i.test(serialized),
      false,
      'SECURITY: report must NEVER contain auth tokens or API keys'
    );
    await writeFile(join(REPO_ROOT, 'test-results', 'v02-e2e-report.json'), serialized, 'utf8');
    console.log('[e2e-v02] ALL AC-01..AC-15 PASSED');
  } finally {
    await browser?.close().catch(() => {});
    await proxy?.close().catch(() => {});
    await Promise.allSettled([...activeChildren].map((child) => stopProcess(child)));
    await stopProcess(webServer?.child).catch(() => {});
    await rm(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

main().catch((error) => {
  console.error('[e2e-v02] FAILED:', error);
  process.exitCode = 1;
});
