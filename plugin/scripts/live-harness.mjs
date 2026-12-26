// Shared harness for the live checks (scripts/e2e-020.mjs, scripts/trio-020.mjs).
//
// Isolation (AGENTS.md "DSH 测试隔离", SPEC §6.3.3):
// - every run lives under <repo>/.test-runtime/<label>-<id>/ (git-ignored);
// - DSH processes get DSH_HOME=<run>/dsh-home (and HOME=<run>/home for tools that honour
//   it). DSH itself resolves the real home directory: the web profile's default workspace
//   stays ~/Documents/deepseek-harness/default-workspace, so tests never prompt a model to
//   write anything there; every session that runs commands uses a registered run folder;
// - the model goes through a local recording proxy in front of the Magpie gateway
//   (127.0.0.1:3425, model workbuddy/deepseek-v4.1-flash unless E2E_MODEL names another); the gateway takes any
//   bearer, so no credential is read, stored or printed;
// - E2E_FAKE_MODEL=1 answers from scripts/fake-model.mjs instead: the gateway is never contacted,
//   and e2e-helper/guard.js refuses every other outbound connection of the DSH process. It is tried
//   out on DSH's own runtime before DSH starts, and a DSH process that does not report it as
//   working is stopped before it gets a prompt: the script then fails;
// - every DSH process started is listed in <run>/pids;
// - ~/.dsh/profiles/{desktop,web}/package.json are hashed before and after.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { answer } from './fake-model.mjs';
import { loadPlaywright } from './playwright-entry.mjs';

export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(PLUGIN_ROOT, '..');
export const DSH_BIN = '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';
export const MODEL = process.env.E2E_MODEL || 'workbuddy/deepseek-v4.1-flash';
export const MAGPIE_UPSTREAM = { host: '127.0.0.1', port: 3425 };
export const HELPER_DIR = join(PLUGIN_ROOT, 'scripts', 'e2e-helper');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function hashRealProfiles() {
  return Object.fromEntries(
    ['desktop', 'web'].map((name) => {
      const file = join(homedir(), '.dsh', 'profiles', name, 'package.json');
      return [name, existsSync(file) ? sha256(readFileSync(file)) : 'missing'];
    })
  );
}

const FAKE_MODEL = process.env.E2E_FAKE_MODEL === '1';

/** One more local port the DSH process may reach (a stand-in server this script started). */
export function allowPort(port) {
  process.env.E2E_ALLOWED_PORTS = [process.env.E2E_ALLOWED_PORTS, port].filter(Boolean).join(',');
}

const guardLines = (run) => {
  const file = join(run.dir, 'connections.log');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
};
/** Did this DSH process load the guard and prove it? (Always true with a real model: no guard then.) */
const isGuarded = (run, pid) => !FAKE_MODEL || guardLines(run).includes(`guarded ${pid}`);

/** Before the first DSH process: the guard must work on DSH's own runtime. Throws when it does not. */
function checkGuard(run) {
  if (!FAKE_MODEL || run.guardChecked) return;
  if (!process.env.E2E_ALLOWED_PORTS) throw new Error('e2e guard: start the model proxy before DSH');
  const runtime = resolve(dirname(DSH_BIN), '..', '..', '..', '..', 'MacOS', 'DeepSeek Harness');
  const res = spawnSync(runtime, [join(HELPER_DIR, 'guard.js')], { env: run.env({ ELECTRON_RUN_AS_NODE: '1' }), encoding: 'utf8', timeout: 20_000 });
  if (res.status !== 0 || !isGuarded(run, res.pid)) throw new Error(`e2e guard does not work, DSH was not started (exit ${res.status}): ${run.scrub(res.stderr || guardLines(run).join(' '))}`);
  run.guardChecked = true;
}

export async function createRun(label) {
  // LIVE_RUN_ROOT puts the run outside this git checkout (needed when a test must see a
  // home folder that is not inside any repository, e.g. trio T4).
  const dir = join(process.env.LIVE_RUN_ROOT || join(REPO_ROOT, '.test-runtime'), `${label}-${Date.now().toString(36)}`);
  const run = { dir, dshHome: join(dir, 'dsh-home'), home: join(dir, 'home') };
  await mkdir(run.dshHome, { recursive: true });
  await mkdir(join(run.home, 'Documents'), { recursive: true });
  run.env = (extra = {}) => ({
    ...process.env,
    DSH_HOME: run.dshHome,
    HOME: run.home,
    MAGPIE_GATEWAY_KEY: 'local-gateway',
    DSH_MEM0_NO_DEFAULT_MAGPIE: '1',
    E2E_GUARD_LOG: join(dir, 'connections.log'),
    GIT_CONFIG_NOSYSTEM: '1',
    // The run lives inside this repository's checkout; stop git discovery at the run
    // folder so the temporary HOME is not mistaken for part of the DSH-Slate repo.
    GIT_CEILING_DIRECTORIES: dir,
    ...extra,
  });
  run.scrub = (text) => String(text).split(dir).join('<run>').split(homedir()).join('~');
  return run;
}

export async function removeRun(run) {
  if (process.env.KEEP_RUNTIME === '1') return false;
  await rm(run.dir, { recursive: true, force: true });
  return !existsSync(run.dir);
}

/**
 * Recording proxy in front of the Magpie gateway. Every request is summarised (no
 * bodies are stored): path, time, system-prompt SHA-256, tool names / SHA-256, message
 * count, the text of the last user message (first 4000 chars), and time to first byte.
 * `failNext(n, status)` makes the next n requests fail (llm/retry cases).
 */
export async function startModelProxy() {
  const records = [];
  // In-flight upstream streams; destroyed on close so a half-read stream cannot hold the loop.
  const upstreams = new Set();
  let failLeft = 0;
  let failStatus = 503;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const rec = { at: Date.now(), path: req.url, method: req.method, bytes: body.length };
      try {
        const json = JSON.parse(body.toString('utf8') || '{}');
        const messages = Array.isArray(json.messages) ? json.messages : [];
        const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text || '').join('\n') : '');
        const system = messages.filter((m) => m.role === 'system' || m.role === 'developer').map(textOf).join('\n\u0000\n');
        rec.model = json.model;
        rec.stream = Boolean(json.stream);
        rec.messageCount = messages.length;
        rec.systemSha = sha256(system);
        rec.bodySha = sha256(body);
        // Kept in memory only (never written): T9 compares whole request bodies.
        Object.defineProperty(rec, 'body', { value: json, enumerable: false });
        // Kept in memory only (never written): lets a test report which lines differ.
        Object.defineProperty(rec, 'systemText', { value: system.slice(0, 60000), enumerable: false });
        rec.systemBytes = Buffer.byteLength(system);
        rec.tools = Array.isArray(json.tools) ? json.tools.map((t) => t?.function?.name || t?.name).filter(Boolean).sort() : [];
        rec.toolsSha = sha256(JSON.stringify(json.tools || []));
        rec.nonSlateToolsSha = sha256(JSON.stringify((Array.isArray(json.tools) ? json.tools : []).filter((t) => !['slate_init', 'slate_propose', 'slate_record'].includes(t?.function?.name || t?.name))));
        const users = messages.filter((m) => m.role === 'user');
        rec.userCount = users.length;
        rec.lastUser = textOf(users.at(-1)).slice(0, 4000);
        rec.allUserText = users.map(textOf).join('\n').slice(0, 20000);
        rec.preUserSegments = users.slice(0, -1).length;
      } catch {
        rec.unparsed = true;
      }
      records.push(rec);
      if (failLeft > 0) {
        failLeft -= 1;
        rec.injectedFailure = failStatus;
        res.writeHead(failStatus, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `e2e injected ${failStatus}`, type: 'server_error', code: String(failStatus) } }));
        return;
      }
      if (FAKE_MODEL) {
        rec.fake = true;
        answer(JSON.parse(body.toString('utf8') || '{}'), res).catch((e) => res.destroy(e));
        return;
      }
      const t0 = Date.now();
      const up = http.request(
        { ...MAGPIE_UPSTREAM, path: req.url, method: req.method, headers: { ...req.headers, host: `${MAGPIE_UPSTREAM.host}:${MAGPIE_UPSTREAM.port}`, 'content-length': body.length } },
        (u) => {
          res.writeHead(u.statusCode, u.headers);
          let first = true;
          let tail = '';
          u.on('data', (c) => {
            if (first) {
              first = false;
              rec.ttfbMs = Date.now() - t0;
            }
            tail = (tail + c.toString('utf8')).slice(-65536);
            res.write(c);
          });
          u.on('end', () => {
            rec.status = u.statusCode;
            rec.totalMs = Date.now() - t0;
            const pt = [...tail.matchAll(/"prompt_tokens"\s*:\s*(\d+)/g)].at(-1);
            // OpenAI-style `cached_tokens` or DeepSeek-style `prompt_cache_hit_tokens`.
            const ct = [...tail.matchAll(/"(?:cached_tokens|prompt_cache_hit_tokens)"\s*:\s*(\d+)/g)].at(-1);
            if (pt) rec.promptTokens = Number(pt[1]);
            if (ct) rec.cachedTokens = Number(ct[1]);
            res.end();
          });
        }
      );
      upstreams.add(up);
      up.on('close', () => upstreams.delete(up));
      up.on('error', (e) => {
        rec.status = 502;
        if (!res.headersSent) res.writeHead(502);
        res.end(String(e));
      });
      up.end(body);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let canary = null;
  if (FAKE_MODEL) {
    canary = net.createServer((socket) => socket.destroy());
    await new Promise((r) => canary.listen(0, '127.0.0.1', r));
    process.env.E2E_CANARY_PORT = String(canary.address().port);
    allowPort(server.address().port);
  }
  return {
    port: server.address().port,
    records,
    failNext(n, status = 503) {
      failLeft = n;
      failStatus = status;
    },
    since: (t) => records.filter((r) => r.at >= t),
    close: () =>
      new Promise((r) => {
        for (const u of upstreams) u.destroy();
        canary?.close();
        upstreams.clear();
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

export function profilePatch({ proxyPort, slate = null, extra = '', contextWindow = 1000000, maxTokens = 64000 }) {
  const slateBlock = slate
    ? `- id: dsh-slate\n  config:\n${Object.entries(slate).map(([k, v]) => `    ${k}: ${JSON.stringify(v)}`).join('\n')}\n`
    : '';
  return `- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: "2026-09-28.1"
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      magpie:
        displayName: magpie
        apiKeyEnv: MAGPIE_GATEWAY_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${proxyPort}/v1
        models:
          - id: ${MODEL}
            name: flash
            contextWindow: ${contextWindow}
            maxTokens: ${maxTokens}
            input: [text]
        streamIdleTimeoutMs: 120000
- id: agent-default-model
  config:
    provider: magpie
    model: "${MODEL}"
${slateBlock}${extra}`;
}

/** Create a profile from a shipped template, install packages, write the patch layer. */
export async function makeProfile(run, { name, base, packages = [], patch: given }) {
  // DSH's default workspace is in the real ~/Documents whatever HOME says: keep it inside the run.
  const patch = base === 'web' && given !== undefined && !given.includes('documentsDirectory')
    ? `${given.trimEnd()}\n- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(join(run.home, 'Documents'))}\n`
    : given;
  execFileSync(DSH_BIN, ['--profile', name, '--from-default-profile', base, '--help'], { env: run.env(), stdio: 'ignore' });
  if (packages.length) execFileSync(DSH_BIN, ['plugin', '--profile', name, 'add', ...packages], { env: run.env(), stdio: 'ignore', timeout: 300_000 });
  if (patch !== undefined) await writeFile(join(run.dshHome, 'profiles', name, 'cordis.patch.yml'), patch, 'utf8');
}

export function packSlate(destDir) {
  execFileSync(process.execPath, [join(PLUGIN_ROOT, 'scripts', 'build.mjs')], { stdio: 'ignore' });
  const out = execFileSync('npm', ['pack', '--pack-destination', destDir, '--json'], { cwd: PLUGIN_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return join(destDir, out.match(/"filename":\s*"([^"]+)"/)[1]);
}

export function packDir(dir, destDir) {
  const out = execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', destDir, '--json'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return join(destDir, out.match(/"filename":\s*"([^"]+)"/)[1]);
}

/** A free 127.0.0.1 port (for tests that must reuse one port across two servers). */
export async function freePort() {
  const net = await import('node:net');
  return new Promise((done) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => done(port));
    });
  });
}

export function startWeb(run, { profile, cwd, args = [], port = 0 }) {
  checkGuard(run);
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(DSH_BIN, ['--profile', profile, '--host', '127.0.0.1', '--port', String(port), '--no-open', ...args], {
      cwd: cwd || run.dir,
      env: run.env(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    appendFileSync(join(run.dir, 'pids'), `${child.pid} web ${profile}\n`);
    let output = '';
    const timer = setTimeout(() => rejectPromise(new Error(`web start timeout\n${run.scrub(output).slice(-2000)}`)), 90_000);
    const onData = (chunk) => {
      output += chunk.toString();
      const m = output.match(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\S*)/);
      if (m && timer) {
        clearTimeout(timer);
        setTimeout(() => {
          if (!isGuarded(run, child.pid)) {
            child.kill('SIGKILL');
            rejectPromise(new Error(`e2e guard not active in the DSH process ${child.pid} (${profile}): stopped`));
            return;
          }
          resolvePromise({ child, url: m[1], origin: new URL(m[1]).origin, output: () => output });
        }, 500);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => rejectPromise(new Error(`web exited (${code})\n${run.scrub(output).slice(-2000)}`)));
  });
}

export function stopProc(child, ms = 6000) {
  if (!child || child.exitCode !== null || child.signalCode) return Promise.resolve();
  return new Promise((done) => {
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      done();
    }, ms);
    child.once('exit', () => {
      clearTimeout(t);
      done();
    });
    try {
      child.kill('SIGTERM');
    } catch {}
  });
}

/** One headless turn (`--json`); optional kill once `killAfter` appears in stdout. */
export function headless(run, { profile, cwd, prompt, policy = 'never', perm = 'workspace-write', killAfter, signal = 'SIGKILL', timeoutMs = 240_000, onSpawn }) {
  checkGuard(run);
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(DSH_BIN, ['--profile', profile, '--json', '--permission-mode', perm, '--approval-policy', policy, prompt], { cwd, env: run.env(), stdio: ['ignore', 'pipe', 'pipe'] });
    appendFileSync(join(run.dir, 'pids'), `${child.pid} headless\n`);
    onSpawn?.(child);
    let out = '';
    let err = '';
    let killed = false;
    let sid = '';
    child.stdout.on('data', (c) => {
      out += c;
      sid = sid || (out.match(/"sessionId"\s*:\s*"([^"]+)"/) || [])[1] || '';
      if (sid && !isGuarded(run, child.pid)) {
        child.kill('SIGKILL');
        rejectPromise(new Error(`e2e guard not active in the headless DSH process ${child.pid}: stopped`));
      }
      if (killAfter && !killed && out.includes(killAfter)) {
        killed = true;
        setTimeout(() => child.kill(signal), 1500);
      }
    });
    child.stderr.on('data', (c) => {
      err += c;
    });
    const to = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('exit', (code, sig) => {
      clearTimeout(to);
      resolvePromise({ sid, code, sig, killed, exitedAt: Date.now(), stdout: run.scrub(out), stderrTail: run.scrub(err).slice(-600) });
    });
  });
}

export function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** A small Node project: `npm test` runs `node --test` (discovers test/*.test.mjs). */
export async function makeRepo(dir, { origin = '', tests = {}, files = {} } = {}) {
  await mkdir(join(dir, 'test'), { recursive: true });
  await writeFile(join(dir, 'package.json'), `${JSON.stringify({ name: dir.split('/').pop().toLowerCase(), private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
  for (const [name, body] of Object.entries(tests)) await writeFile(join(dir, 'test', name), body);
  for (const [name, body] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  git(dir, 'init', '-q', '-b', 'main');
  if (origin) git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'init');
}

export function chromiumExecutable() {
  return [
    process.env.E2E_CHROMIUM || '',
    join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium_headless_shell-1234', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => p && existsSync(p));
}

export async function launchBrowser() {
  const { chromium } = await loadPlaywright();
  const executablePath = chromiumExecutable();
  return chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
}

// Records every Slate snapshot the page receives over the real SSE stream, and counts
// how many Slate EventSources the window opens. Nothing is faked.
const SSE_RECORDER = `(() => {
  const Orig = window.EventSource;
  window.__slateLog = [];
  window.__slateEsCount = 0;
  const Wrapped = function (url, opts) {
    const es = new Orig(url, opts);
    if (String(url).includes('api/dsh-slate/events')) {
      window.__slateEsCount += 1;
      es.addEventListener('snapshot', (ev) => {
        try {
          const s = JSON.parse(ev.data);
          window.__slateLog.push({ at: Date.now(), revision: s.revision, reconciledAt: s.reconciledAt,
            sessions: (s.sessions || []).map((x) => ({ id: x.id, state: x.state, stateAt: x.stateAt, line2: x.line2, title: x.title, projectId: x.projectId, ratio: x.ratio })) });
          if (window.__slateLog.length > 4000) window.__slateLog.splice(0, 1000);
        } catch {}
      });
    }
    return es;
  };
  Wrapped.prototype = Orig.prototype; Wrapped.CONNECTING = 0; Wrapped.OPEN = 1; Wrapped.CLOSED = 2;
  window.EventSource = Wrapped;
})();`;

/**
 * Open the web UI in a fresh context. Returns the page plus helpers:
 * slate(endpoint, payload) → { ok, value | error }, helper(body), log(), dismiss().
 */
export async function openPage(browser, server, { locale = 'en', colorScheme = 'light', width = 1500, height = 950, url } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.origin }).catch(() => {});
  await context.addInitScript((l) => {
    try {
      localStorage.setItem('dsh-slate:locale', l);
    } catch {}
  }, locale);
  await context.addInitScript(SSE_RECORDER);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
  await page.goto(url || server.url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const api = {
    page,
    context,
    errors,
    slate: (endpoint, payload = {}) =>
      page.evaluate(
        async ([ep, body]) => {
          const r = await fetch('api/dsh-slate/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: ep, payload: body }) });
          return r.json();
        },
        [endpoint, payload]
      ),
    helper: (body) =>
      page.evaluate(async (b) => {
        const r = await fetch('api/slate-e2e/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
        return r.json();
      }, body),
    log: () => page.evaluate(() => window.__slateLog.slice()),
    esCount: () => page.evaluate(() => window.__slateEsCount),
  };
  api.invoke = async (namespace, method, args = {}) => {
    const r = await api.helper({ op: 'invoke', namespace, method, args });
    if (!r.ok) throw new Error(`${namespace}/${method}: ${r.error}`);
    return r.value;
  };
  api.snapshot = async () => {
    const r = await api.slate('getSnapshot');
    if (!r.ok) throw new Error(`getSnapshot: ${JSON.stringify(r.error)}`);
    return r.value;
  };
  api.session = async (id) => (await api.snapshot()).sessions.find((s) => s.id === id) || null;
  api.waitSession = async (id, predicate, timeoutMs = 60_000, stepMs = 250) => {
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < timeoutMs) {
      last = await api.session(id);
      if (predicate(last)) return { session: last, ms: Date.now() - t0 };
      await sleep(stepMs);
    }
    return { session: last, ms: null };
  };
  api.createWorkspace = async (path) => (await api.invoke('workspace', 'create', { request: { path } })).workspace;
  api.newSession = async (workspaceId) => {
    const created = await api.invoke('session', 'create', { request: { workspaceId } });
    return created.sessionId || created.id;
  };
  api.prompt = (sessionId, text) =>
    api.invoke('session', 'prompt', { request: { sessionId, content: [{ type: 'text', text }], mode: 'queue', requestId: `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` } });
  api.cancel = (sessionId) => api.invoke('session', 'cancel', { request: { sessionId } });
  api.dismiss = async () => {
    for (let i = 0; i < 3; i++) {
      const mask = await page.locator('[role="dialog"]').first().isVisible().catch(() => false);
      if (!mask) break;
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(250);
    }
  };
  /** The project ledger over the status icon: the only page Slate has since 0.3.2. */
  api.openLedger = async () => {
    const ledger = page.locator('[data-slate-overlay]:visible').first();
    if (!(await ledger.isVisible().catch(() => false))) await page.locator('.slate-dock:visible').first().click({ timeout: 15_000 });
    await ledger.waitFor({ timeout: 15_000 });
    return ledger;
  };
  api.closeLedger = async () => {
    if (await page.locator('[data-slate-overlay]:visible').count()) await page.keyboard.press('Escape');
    await page.locator('[data-slate-overlay]:visible').waitFor({ state: 'detached', timeout: 5000 });
  };
  /** Open a session the way a user does: its entry in the left session tree. */
  api.openSessionInTree = async (title) => {
    // By its visible text: the row's accessible name starts with a status when the chat is unread.
    const row = page.getByRole('treeitem').filter({ has: page.getByText(title, { exact: true }) }).last();
    // A page opened after a restart starts with its workspaces folded.
    const folded = page.locator('[role="treeitem"][aria-expanded="false"]');
    for (let i = 0; i < 12 && !(await row.isVisible().catch(() => false)) && (await folded.count()) > 0; i += 1) {
      await folded.first().click();
      await page.waitForTimeout(400);
    }
    // A workspace lists its five latest chats; the older ones are behind "Show N more sessions".
    const more = page.getByText(/^(Show \d+ more sessions?|.*\d+ 个会话.*)$/);
    for (let i = 0; i < 8 && !(await row.isVisible().catch(() => false)) && (await more.count()) > 0; i += 1) {
      await more.first().click();
      await page.waitForTimeout(400);
    }
    await row.click();
    await page.waitForTimeout(600);
  };
  /** The chat on screen, by Slate's icon in its composer. */
  api.currentSessionId = () => page.locator('.slate-dock-wrap:visible').first().getAttribute('data-session-id', { timeout: 3000 }).catch(() => null);
  return api;
}

/** Distinct consecutive states of one session in the recorded SSE log. */
export function stateTrail(log, sessionId) {
  const trail = [];
  for (const entry of log) {
    const s = entry.sessions.find((x) => x.id === sessionId);
    if (!s) continue;
    const prev = trail.at(-1);
    if (!prev || prev.state !== s.state) trail.push({ state: s.state, at: entry.at, stateAt: s.stateAt, lagMs: entry.at - Date.parse(s.stateAt), line2: s.line2 });
  }
  return trail;
}

/** True when `wanted` appears in order (not necessarily adjacent) in the trail. */
export function hasSubsequence(trail, wanted) {
  let i = 0;
  for (const t of trail) if (t.state === wanted[i]) i += 1;
  return i === wanted.length;
}

/**
 * A prefix-stripping reverse proxy (`/dsh/…` → upstream `/…`) that also forwards
 * WebSocket upgrades (the host UI's gateway runs over `api/remote.mux`). Records every
 * request as { url, status }.
 */
export async function startPrefixProxy(prefix = '/dsh') {
  const requests = [];
  let upstream = '';
  const net = await import('node:net');
  const server = http.createServer((req, res) => {
    const rec = { url: req.url, status: 0 };
    requests.push(rec);
    if (!req.url.startsWith(`${prefix}/`) && req.url !== prefix) {
      rec.status = 404;
      res.writeHead(404);
      res.end('outside prefix');
      return;
    }
    const target = new URL(upstream);
    const up = http.request({ host: target.hostname, port: target.port, path: req.url.slice(prefix.length) || '/', method: req.method, headers: req.headers }, (u) => {
      rec.status = u.statusCode;
      res.writeHead(u.statusCode, u.headers);
      u.pipe(res);
    });
    up.on('error', () => {
      rec.status = 502;
      res.writeHead(502);
      res.end();
    });
    req.pipe(up);
  });
  // Upgraded (WebSocket) sockets leave the server's bookkeeping, so closeAllConnections()
  // misses them and they keep the process alive; track and destroy them on close.
  const tunnels = new Set();
  server.on('upgrade', (req, socket, head) => {
    const rec = { url: req.url, status: 101, upgrade: true };
    requests.push(rec);
    const target = new URL(upstream);
    tunnels.add(socket);
    socket.on('close', () => tunnels.delete(socket));
    const upSock = net.connect(Number(target.port), target.hostname, () => {
      const path = req.url.slice(prefix.length) || '/';
      const lines = [`${req.method} ${path} HTTP/${req.httpVersion}`, ...Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`), '', ''];
      upSock.write(lines.join('\r\n'));
      if (head?.length) upSock.write(head);
      socket.pipe(upSock).pipe(socket);
    });
    tunnels.add(upSock);
    upSock.on('close', () => tunnels.delete(upSock));
    upSock.on('error', () => socket.destroy());
    socket.on('error', () => upSock.destroy());
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    authority: `127.0.0.1:${server.address().port}`,
    requests,
    setUpstream: (origin) => {
      upstream = origin;
    },
    close: () =>
      new Promise((r) => {
        for (const s of tunnels) s.destroy();
        tunnels.clear();
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}
