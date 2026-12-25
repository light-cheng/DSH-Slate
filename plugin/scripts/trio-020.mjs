// DSH-Slate 0.2.0 × DSH-Strata × DSH-Mem0 joint tests, Phase 1 (SPEC §6.3.4: T1–T5, T8–T10).
//
// One temporary DSH_HOME / HOME (scripts/live-harness.mjs). Slate is installed from its
// tarball; Strata and Mem0 from `npm pack` of the sibling checkouts (../DSH-Strata,
// ../DSH-Mem0, read only). Mem0 uses DSH-Mem0/scripts/mock-mem0-server.mjs
// (`backend: server`, translateMemories / hygieneEnabled off) and, for the chip checks
// (T3 / T4), a throwaway local OSS store under the temporary HOME with a deterministic
// local embedder stand-in. Test user id `dsh-slate-trio-test-user`; no real memory is read,
// written or deleted.
//
// 0.3.2 removed the sidebar page: T1 checks the glow on Slate's icon (not a row's percentage), T5
// the ledger. Slate has three tools of its own since 0.3.x: T9 compares the requests without them.
// E2E_FAKE_MODEL=1: scripted replies, see live-harness.mjs.
//
// Usage: node scripts/trio-020.mjs   (TRIO_ONLY=t1,t8 runs a subset; KEEP_RUNTIME=1 keeps the run)
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join, resolve } from 'node:path';
import {
  HELPER_DIR, MODEL, PLUGIN_ROOT, REPO_ROOT, createRun, git, hashRealProfiles, launchBrowser, makeProfile, makeRepo, openPage, packDir, packSlate,
  allowPort, freePort, profilePatch, removeRun, sleep, startModelProxy, startWeb, stopProc,
} from './live-harness.mjs';

const ONLY = new Set((process.env.TRIO_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean));
const want = (id) => ONLY.size === 0 || ONLY.has(id);
const STRATA_DIR = process.env.STRATA_DIR || resolve(REPO_ROOT, '..', '..', '..', '..', 'DSH-Strata');
const MEM0_DIR = process.env.MEM0_DIR || resolve(REPO_ROOT, '..', '..', '..', '..', 'DSH-Mem0');
const REPORT = join(REPO_ROOT, 'test-results', 'v020-trio-report.json');
const SCHEMASTERY = '@deepseek-ai/schemastery@^3.18.5';
const TEST_USER = 'dsh-slate-trio-test-user';
const MOCK_KEY = 'trio-mock-key';
const PONG = 'Reply with the single word: pong';
const WINDOW = 40_000;

const results = {};
const record = (id, status, detail, evidence = {}) => {
  results[id] = { status, detail, evidence };
  console.log(`[trio-020] ${id} ${status} — ${detail}`);
};
const step = (msg) => console.log(`[trio-020] · ${msg}`);
async function phase(id, fn) {
  if (!want(id.toLowerCase())) return;
  try {
    await fn();
  } catch (error) {
    record(id, 'FAIL', `exception: ${String(error?.stack || error).split('\n').slice(0, 4).join(' | ')}`);
  }
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/** Deterministic OpenAI-compatible embeddings stand-in (chip checks need a working OSS store, not good vectors). */
async function startFakeEmbedder(dims = 64) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let input = [];
      try {
        const j = JSON.parse(body || '{}');
        input = Array.isArray(j.input) ? j.input : [j.input ?? ''];
      } catch {}
      const vec = (text) => {
        const v = new Array(dims).fill(0);
        for (const [i, ch] of [...String(text)].entries()) v[(ch.codePointAt(0) + i) % dims] += 1;
        const n = Math.hypot(...v) || 1;
        return v.map((x) => x / n);
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', model: 'fake-embed', data: input.map((t, index) => ({ object: 'embedding', index, embedding: vec(t) })), usage: { prompt_tokens: 0, total_tokens: 0 } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => new Promise((r) => server.close(() => r())) };
}

function startMockMem0(run) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(MEM0_DIR, 'scripts', 'mock-mem0-server.mjs')], {
      env: { ...process.env, MOCK_MEM0_PORT: '0', MOCK_MEM0_KEY: MOCK_KEY, MOCK_MEM0_USER: TEST_USER, HOME: run.home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const on = (c) => {
      out += c;
      const m = out.match(/127\.0\.0\.1:(\d+)/);
      if (m) resolvePromise({ child, port: Number(m[1]) });
    };
    child.stdout.on('data', on);
    child.stderr.on('data', on);
    setTimeout(() => reject(new Error(`mock mem0 did not start: ${out}`)), 15_000);
  });
}

const mem0Server = (port) => `- id: dsh-mem0
  config:
    backend: server
    baseUrl: http://127.0.0.1:${port}
    authType: apiKey
    apiKeyEnv: TRIO_MEM0_KEY
    userId: ${TEST_USER}
    translateMemories: false
    hygieneEnabled: false
`;
const mem0Oss = `- id: dsh-mem0
  config:
    backend: oss
    userId: ${TEST_USER}
    projectPartitions: true
    translateMemories: false
    hygieneEnabled: false
`;
const strataCompaction = `- id: compaction-strata
  config:
    headroomTokens: 1024
    thresholdRatio: 0.9
`;

/** ~3.5k tokens of plain, varied English (no secrets, no paths). */
function filler(n) {
  const words = ['ledger', 'harbor', 'copper', 'meadow', 'signal', 'lantern', 'orchard', 'granite', 'tundra', 'velvet', 'quartz', 'falcon', 'willow', 'ember', 'cobalt', 'prairie'];
  const lines = [];
  for (let i = 0; i < 230; i++) lines.push(`Note ${n}.${i}: ${Array.from({ length: 9 }, (_, k) => words[(i * 7 + k * 3 + n) % words.length]).join(' ')}.`);
  return lines.join('\n');
}

async function waitTurnEnd(api, sessionId, { timeoutMs = 240_000 } = {}) {
  const t0 = Date.now();
  let quiet = 0;
  await sleep(1500);
  while (Date.now() - t0 < timeoutMs) {
    const list = await api.invoke('session', 'list', { _request: {} }).catch(() => null);
    const item = (list?.items || []).find((i) => i.sessionId === sessionId);
    if (item && item.running === false) {
      if (++quiet >= 2) return Date.now() - t0;
    } else quiet = 0;
    await sleep(700);
  }
  return null;
}

/** Open a session the way a user does: its row in the left tree. */
async function openSession(api, sessionId) {
  const title = async () => (await api.session(sessionId))?.title;
  for (let i = 0; i < 20 && !(await title()); i++) await sleep(500);
  await api.openSessionInTree(await title());
  await api.page.locator(`.slate-dock-wrap[data-session-id="${sessionId}"]:visible`).first().waitFor({ timeout: 15_000 });
}

const before = hashRealProfiles();
const run = await createRun('trio-020');
process.env.TRIO_MEM0_KEY = MOCK_KEY;
const meta = { model: MODEL, startedAt: new Date().toISOString(), profileHashesBefore: before };
const procs = [];
const closers = [];
let browser = null;
try {
  const proxy = await startModelProxy();
  closers.push(proxy);
  const embed = await startFakeEmbedder();
  closers.push(embed);
  allowPort(embed.port);
  const mock = await startMockMem0(run);
  procs.push(mock.child);
  allowPort(mock.port);
  const slateTgz = packSlate(run.dir);
  const strataTgz = packDir(STRATA_DIR, run.dir);
  const mem0Tgz = packDir(MEM0_DIR, run.dir);
  meta.packages = { slate: slateTgz.split('/').pop(), strata: strataTgz.split('/').pop(), mem0: mem0Tgz.split('/').pop() };
  meta.siblingHeads = { strata: git(STRATA_DIR, 'rev-parse', '--short', 'HEAD'), mem0: git(MEM0_DIR, 'rev-parse', '--short', 'HEAD') };
  const helper = `link:${HELPER_DIR}`;
  const patchFor = (mem0) => profilePatch({ proxyPort: proxy.port, contextWindow: WINDOW, maxTokens: 4096, extra: strataCompaction + mem0 });
  await makeProfile(run, { name: 'trio-all', base: 'web', packages: [slateTgz, SCHEMASTERY, strataTgz, mem0Tgz, helper], patch: patchFor(mem0Server(mock.port)) });
  await makeProfile(run, { name: 'trio-two', base: 'web', packages: [strataTgz, mem0Tgz, SCHEMASTERY, helper], patch: patchFor(mem0Server(mock.port)) });
  step('profiles ready');
  // OSS store for the chip checks lives under the temporary HOME.
  await mkdir(join(run.home, '.dsh', 'mem0'), { recursive: true });
  await writeFile(join(run.home, '.dsh', 'mem0', 'oss.json'), JSON.stringify({
    dsh_mem0: {
      embedderProvider: 'openai', embedderBaseUrl: `http://127.0.0.1:${embed.port}/v1`, embedderModel: 'fake-embed', embedderDims: 64,
      llmBaseUrl: `http://127.0.0.1:${proxy.port}/v1`, llmModel: MODEL, storePath: join(run.home, '.dsh', 'mem0', 'memory.sqlite'),
      backend: 'oss', userId: TEST_USER, translateMemories: false,
    },
    oss: { embedder: { provider: 'openai', config: { api_key: 'local-stand-in', model: 'fake-embed' } }, llm: { provider: 'openai', config: { api_key: 'local-gateway', model: MODEL } } },
  }, null, 2));

  const repo = join(run.dir, 'trio-app');
  await makeRepo(repo, { origin: 'git@github.com:Example-Org/Trio-Shared.git', tests: { 'ok.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => assert.equal(1, 1));\n" } });
  const worktree = join(run.dir, 'trio-app-wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/wt', worktree);
  browser = await launchBrowser();

  const startAll = async (env = {}, profile = 'trio-all') => {
    for (const [k, v] of Object.entries(env)) process.env[k] = v;
    const s = await startWeb(run, { profile });
    for (const k of Object.keys(env)) delete process.env[k];
    procs.push(s.child);
    return s;
  };

  // ============================================================ server backend: T1, T5, T8
  let server = await startAll({ STRATA_AUTO_FOLD_PCT: '0.95', STRATA_AUTO_FOLD_FORCE_PCT: '0.95', STRATA_NUDGE: 'off' });
  meta.activationWarnings = /did not activate|JsonSchemaError/i.test(server.output());
  let P = await openPage(browser, server, { locale: 'zh' });
  await P.dismiss();
  const ws = await P.createWorkspace(repo);
  await P.page.reload({ waitUntil: 'networkidle' });
  let pushed = '';

  await phase('T1', async () => {
    const ev = { turns: [] };
    const observer = await P.newSession(ws.workspaceId);
    await P.prompt(observer, PONG);
    await waitTurnEnd(P, observer);
    pushed = await P.newSession(ws.workspaceId);
    const icon = () => P.page.locator('.slate-dock:visible').first();
    const glow = async () => ({ high: (await icon().getAttribute('data-context-high')) === 'true', title: await icon().getAttribute('title') });
    /** DSH's own figure on the same page (Strata's card has shown no percentage since 0.5). */
    const hostPct = async () => Number(((await P.page.getByRole('button', { name: /% of context used/ }).first().getAttribute('aria-label').catch(() => '')) || '').match(/(\d+(?:\.\d+)?)% of/)?.[1] ?? NaN);
    for (let i = 0; i < 14 && !ev.high; i++) {
      await P.prompt(pushed, `Read this reference note and reply with the single word: noted.\n\n${filler(i)}`);
      await waitTurnEnd(P, pushed);
      await sleep(1200);
      if (i === 0) await openSession(P, pushed);
      const s = await P.session(pushed);
      const turn = { turn: i + 1, state: s?.state, ratio: s?.ratio ?? null, ...(await glow()) };
      ev.turns.push(turn);
      if (turn.ratio !== null) ev.high = { ...turn, hostPct: await hostPct() };
    }
    await openSession(P, observer);
    ev.onOtherChat = await glow();
    const below = ev.turns.filter((t) => t.ratio === null);
    const near = ev.high && Math.abs(ev.high.ratio * 100 - ev.high.hostPct) <= 1.5;
    const ok = below.length > 0 && below.every((t) => !t.high) && ev.high?.high && Boolean(ev.high.title) && near && !ev.onOtherChat.high;
    record('T1', ok ? 'PASS' : 'FAIL', `${below.length} turns below the line: no glow ${below.every((t) => !t.high)}; then Slate ${ev.high ? Math.round(ev.high.ratio * 100) : '?'}% vs DSH ${ev.high?.hostPct}%: glow ${ev.high?.high} "${ev.high?.title}"; on the other chat's page ${ev.onOtherChat.high}`, ev);
  });

  await phase('T5', async () => {
    await openSession(P, (await P.snapshot()).sessions[0].id);
    const root = await P.openLedger();
    await P.page.waitForTimeout(800);
    const snap = await P.snapshot();
    const text = await root.innerText();
    const placeholders = await root.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => n.children.length === 0 && /^(—|0%|未安装|Not installed)$/.test((n.textContent || '').trim())).length);
    const ev = {
      capabilities: snap.capabilities,
      saveToMemory: /存入记忆|Save to memory/i.test(text),
      placeholders,
      consoleErrors: P.errors.length,
      consoleErrorsSample: P.errors.slice(0, 5),
      mentionsBackground: /项目背景|Project background/.test(text),
    };
    const ok = ev.capabilities.mem0Context === false && !ev.saveToMemory && ev.placeholders === 0 && ev.consoleErrors === 0 && !ev.mentionsBackground;
    record('T5', ok ? 'PASS' : 'FAIL', `mem0Context ${ev.capabilities.mem0Context}, background ${ev.mentionsBackground}, save-to-memory ${ev.saveToMemory}, placeholders ${placeholders}, console errors ${ev.consoleErrors}`, ev);
    await P.closeLedger();
  });

  await phase('T8', async () => {
    const ev = {};
    const anyLive = (await P.snapshot()).sessions.find((s) => s.live) || (await P.snapshot()).sessions[0];
    if (anyLive) await openSession(P, anyLive.id);
    let width = 1500;
    let last = null;
    for (let i = 0; i < 8; i++) {
      await P.page.setViewportSize({ width, height: 900 });
      await P.page.waitForTimeout(500);
      last = await P.page.evaluate(() => {
        const pick = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
        };
        const slate = document.querySelector('.slate-dock');
        let composer = slate;
        while (composer && composer.parentElement && composer.getBoundingClientRect().width < 400) composer = composer.parentElement;
        const text = document.querySelector('.slate-dock-text');
        const probe = document.createElement('span');
        probe.textContent = '汉'.repeat(12);
        if (text) {
          const cs = getComputedStyle(text);
          probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing}`;
          document.body.appendChild(probe);
        }
        const out = { mem0: pick('.mem0-dock, .mem0-dock-wrap'), strata: pick('.strata-dock-wrap, .strata-dock'), slate: pick('.slate-dock'), composer: composer ? composer.getBoundingClientRect().width : null, slateText: text ? text.textContent : '', slateTextWidth: text ? text.scrollWidth : null, cjk12: probe.isConnected ? probe.getBoundingClientRect().width : null };
        probe.remove();
        return out;
      });
      if (!last.composer) break;
      if (Math.abs(last.composer - 560) <= 12) break;
      width = Math.round(width - (last.composer - 560));
    }
    Object.assign(ev, last, { viewport: width });
    const docks = [ev.mem0, ev.strata, ev.slate];
    const present = docks.every(Boolean);
    const oneRow = present && Math.max(...docks.map((d) => d.top)) - Math.min(...docks.map((d) => d.top)) < 4;
    const ordered = present && ev.mem0.right <= ev.strata.left + 0.5 && ev.strata.right <= ev.slate.left + 0.5;
    const shortOk = ev.slateTextWidth !== null && ev.cjk12 !== null && ev.slateTextWidth <= ev.cjk12 + 0.5;
    if (process.env.TRIO_SHOTS_DIR) {
      await mkdir(process.env.TRIO_SHOTS_DIR, { recursive: true });
      await P.page.screenshot({ path: join(process.env.TRIO_SHOTS_DIR, 'trio-docks-560-zh.png') });
    }
    const ok = present && oneRow && ordered && shortOk && Math.abs(ev.composer - 560) <= 12;
    record('T8', ok ? 'PASS' : 'FAIL', `composer ${Math.round(ev.composer || 0)} px, order Mem0 → Strata → Slate ${ordered}, one row ${oneRow}, Slate "${ev.slateText}" ${Math.round(ev.slateTextWidth || 0)} px ≤ 12 汉字 ${Math.round(ev.cjk12 || 0)} px`, ev);
    await P.page.setViewportSize({ width: 1500, height: 950 });
  });

  // ============================================================ documentation shots (real data, three docks)
  if (process.env.TRIO_SHOTS_DIR && want('shots')) {
    await mkdir(process.env.TRIO_SHOTS_DIR, { recursive: true });
    const S = await openPage(browser, server, { locale: 'en', width: 1440, height: 900 });
    const list = await S.invoke('session', 'list', { _request: {} });
    const anySession = list.items.filter((i) => !i.blank).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (anySession) await openSession(S, anySession.sessionId);
    await S.openLedger();
    await S.page.waitForTimeout(500);
    await S.page.screenshot({ path: join(process.env.TRIO_SHOTS_DIR, 'ledger-en-light.png') });
    await S.context.close();
    const Z = await openPage(browser, server, { locale: 'zh', width: 1440, height: 1100 });
    await Z.page.getByRole('button', { name: 'Plugins' }).first().click();
    await Z.page.waitForTimeout(600);
    await Z.page.getByText(/^Slate( Projects)?$/).first().click();
    const sp = Z.page.locator('[data-slate-settings]');
    await sp.waitFor({ timeout: 15_000 });
    await Z.page.waitForTimeout(1500);
    await sp.screenshot({ path: join(process.env.TRIO_SHOTS_DIR, 'settings-zh-light.png') });
    await Z.context.close();
    meta.shots = ['ledger-en-light.png', 'settings-zh-light.png'];
  }

  // ============================================================ T2: restart with Strata defaults; next turn end folds
  await phase('T2', async () => {
    if (!pushed) throw new Error('needs the T1 session');
    await P.context.close();
    await stopProc(server.child);
    server = await startAll();
    P = await openPage(browser, server, { locale: 'zh' });
    const ev = { turns: [] };
    let fold = null;
    for (let i = 0; i < 4 && !fold; i++) {
      await P.prompt(pushed, `One more reference note; reply with the single word: noted.\n\n${filler(40 + i)}`);
      await waitTurnEnd(P, pushed);
      await sleep(2000);
      const folds = (await P.helper({ op: 'folds' })).value || [];
      fold = folds.find((f) => f.sessionId === pushed) || null;
      ev.turns.push({ turn: i + 1, folds: folds.length });
    }
    const det = await P.slate('getSessionDetail', { sessionId: pushed });
    ev.detailFolds = det.value?.folds || [];
    ev.fold = fold ? { tier: fold.tier, topic: fold.topic, summaryChars: fold.summary.length } : null;
    // The snapshot and the session detail never carry the summary. Since 0.3.2 the ledger's Strata drawer
    // shows it, so Slate keeps a cleaned copy of its own, cut to length (managed-store.js).
    const needles = fold ? fold.summary.split(/\n|\.\s/).map((s) => s.trim()).filter((s) => s.length >= 24).slice(0, 5) : [];
    const docs = join(run.dshHome, 'storages', 'dsh-slate', 'v3', 'docs');
    const stored = (existsSync(docs) ? readdirSync(docs) : []).map((d) => join(docs, d, 'folds.json')).filter((f) => existsSync(f)).flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).items);
    ev.stored = { folds: stored.length, longestSummary: Math.max(0, ...stored.map((f) => f.summary.length)), mostBullets: Math.max(0, ...stored.map((f) => f.bullets.length)), longestBullet: Math.max(0, ...stored.flatMap((f) => f.bullets.map((b) => b.length))) };
    await openSession(P, pushed);
    const ledger = await P.openLedger();
    await ledger.locator('[data-slate-recap-strata]').first().click({ timeout: 8000 });
    await P.page.locator('[data-slate-fold-meta]').waitFor({ timeout: 8000 });
    ev.drawerBullets = (await P.page.locator('.sl-v3-strata-bullets li').allInnerTexts()).map((x) => x.slice(0, 60));
    const snapText = JSON.stringify(await P.snapshot()) + JSON.stringify(det.value || {});
    ev.summaryInSnapshotOrDetail = needles.some((n) => snapText.includes(n));
    ev.needles = needles.length;
    const clipped = stored.length > 0 && ev.stored.longestSummary <= 600 && ev.stored.mostBullets <= 8 && ev.stored.longestBullet <= 240;
    const ok = Boolean(fold) && ev.detailFolds.length > 0 && needles.length > 0 && !ev.summaryInSnapshotOrDetail && clipped && ev.drawerBullets.length > 0;
    record('T2', ok ? 'PASS' : 'FAIL', fold ? `fold tier ${fold.tier} "${fold.topic}" → detail folds ${ev.detailFolds.length}, summary in snapshot/detail ${ev.summaryInSnapshotOrDetail}; the ledger's drawer shows ${ev.drawerBullets.length} lines; kept copy: summary ≤ ${ev.stored.longestSummary}, ${ev.stored.mostBullets} bullets ≤ ${ev.stored.longestBullet} characters` : 'no strata/fold-landed within 4 turns', ev);
  });

  // ============================================================ T9 / T10: with and without Slate
  /** Paths where two JSON values differ (strings shown as short excerpts). */
  const jsonDiff = (a, b, path = '$', out = []) => {
    if (out.length >= 12) return out;
    if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || a === null || b === null || typeof a !== 'object') {
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        if (typeof a === 'string' && typeof b === 'string') {
          let i = 0;
          while (i < a.length && a[i] === b[i]) i += 1;
          out.push(`${path} @${i}: …${JSON.stringify(a.slice(Math.max(0, i - 40), i + 60))} ≠ …${JSON.stringify(b.slice(Math.max(0, i - 40), i + 60))}`);
        } else out.push(`${path}: ${JSON.stringify(a)?.slice(0, 90)} ≠ ${JSON.stringify(b)?.slice(0, 90)}`);
      }
      return out;
    }
    const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys) jsonDiff(a[k], b[k], `${path}.${k}`, out);
    return out;
  };
  const freshMem0 = (suffix) => mem0Server(mock.port).replace(`userId: ${TEST_USER}`, `userId: ${TEST_USER}-${suffix}`);

  if (want('t9')) {
    // The two environments one after the other on the same fixed port (the host writes its
    // own web URL into the runtime context), each with its own empty Mem0 user, same script.
    await P.context.close();
    await stopProc(server.child);
    const port = await freePort();
    const runScript = async (profile, suffix) => {
      const patch = patchFor(freshMem0(suffix));
      await writeFile(join(run.dshHome, 'profiles', profile, 'cordis.patch.yml'), patch);
      const srv = await startWeb(run, { profile, port });
      procs.push(srv.child);
      const api = await openPage(browser, srv, { locale: 'zh' });
      const w = await api.createWorkspace(repo);
      const sid = await api.newSession(w.workspaceId);
      const t0 = Date.now();
      for (const text of [PONG, 'Reply with the single word: ping', 'Reply with the single word: done']) {
        await api.prompt(sid, text);
        await waitTurnEnd(api, sid);
      }
      const reqs = proxy.since(t0).filter((r) => r.tools?.length > 0);
      await api.context.close();
      await stopProc(srv.child);
      return reqs;
    };
    const rb = await runScript('trio-two', 't9b');
    const ra = await runScript('trio-all', 't9a');
    // T9 (ruling 2026-11-29): mask the two fields the host writes into every request, then
    // compare the first two agent requests byte for byte (system prompt + tools + messages,
    // before the conversations can diverge on the model's own replies).
    //  - host time stamps, e.g. `2026-11-29T10:12:27+08:00[Asia/Taipei]` → `<host-time>`
    //  - the host's own web address port, e.g. `http://127.0.0.1:54930` → `http://127.0.0.1:<port>`
    const SLATE_TOOLS = ['slate_init', 'slate_propose', 'slate_record'];
    const HOST_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})(?:\[[^\]\\"]+\])?/g;
    const HOST_PORT = /(https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])):\d+/g;
    const mask = (body) => {
      let hits = 0;
      const text = JSON.stringify({ ...body, tools: (body.tools || []).filter((t) => !SLATE_TOOLS.includes(t?.function?.name)) })
        .replace(HOST_TIME, () => ((hits += 1), '<host-time>'))
        .replace(HOST_PORT, (_m, origin) => ((hits += 1), `${origin}:<port>`));
      return { text, hits };
    };
    const COMPARED = 2;
    const slateTools = (ra[0]?.tools || []).filter((t) => !(rb[0]?.tools || []).includes(t));
    const perRequest = [];
    for (let i = 0; i < Math.min(COMPARED, ra.length, rb.length); i++) {
      const ma = mask(ra[i].body);
      const mb = mask(rb[i].body);
      const same = ma.text === mb.text;
      perRequest.push({ i, same, maskedBytes: [Buffer.byteLength(mb.text), Buffer.byteLength(ma.text)], masks: [mb.hits, ma.hits], rawSame: ra[i].bodySha === rb[i].bodySha, diff: same ? [] : jsonDiff(JSON.parse(mb.text), JSON.parse(ma.text)) });
    }
    const ok = ra.length >= COMPARED && rb.length >= COMPARED && perRequest.length === COMPARED && perRequest.every((x) => x.same) && slateTools.join() === SLATE_TOOLS.join();
    const ev = { requests: [rb.length, ra.length], compared: COMPARED, masked: ['host time stamps (ISO date-time, optional [zone])', 'port of the host web URL (127.0.0.1 / localhost)'], port: 'same fixed port for both runs', perRequest };
    record('T9', ok ? 'PASS' : 'FAIL', `Slate adds only ${slateTools.join(', ')}; without them the first ${COMPARED} agent requests, host time stamps and web URL port masked: ${perRequest.map((x) => `#${x.i + 1} ${x.same ? 'identical' : 'differs'} (${x.maskedBytes[0]} B, ${x.masks[0]} masks)`).join(', ')}${ok ? '' : ` — ${perRequest.find((x) => !x.same)?.diff?.[0] || 'too few requests'}`}`, ev);
    server = await startAll();
    P = await openPage(browser, server, { locale: 'zh' });
  }

  const measureHost = async (srv, label) => {
    const api = await openPage(browser, srv, { locale: 'zh' });
    const w = await api.createWorkspace(repo);
    const out = { label, hostLag: [], ttfb: [] };
    const sids = [];
    for (let i = 0; i < 3; i++) sids.push(await api.newSession(w.workspaceId));
    await api.slate('getSnapshot').catch(() => {});
    await api.helper({ op: 'loop', reset: true });
    const tLoop = Date.now();
    for (let round = 0; round < 9; round++) {
      const tr = Date.now();
      await Promise.all(sids.map((s) => api.prompt(s, `Reply with the single word: r${round}`)));
      await Promise.all(sids.map((s) => waitTurnEnd(api, s)));
      if (round === 0) {
        // Warm-up round (first turn of each session loads the agent): not measured.
        await api.helper({ op: 'loop', reset: true });
        continue;
      }
      // The first request of each of the 3 sessions after submission (no tools-less title calls).
      const rs = proxy.since(tr).filter((r) => r.tools?.length > 0).slice(0, 3);
      out.hostLag.push(...rs.map((r) => r.at - tr));
      out.ttfb.push(...rs.map((r) => r.ttfbMs).filter((x) => typeof x === 'number'));
    }
    out.loop = (await api.helper({ op: 'loop' })).value;
    out.loopWindowMs = Date.now() - tLoop;
    out.hostLagMedian = median(out.hostLag);
    out.slateErrors = api.errors.filter((e) => /slate/i.test(e));
    await api.context.close();
    return out;
  };
  if (want('t10')) {
    // Sequential: the two hosts must not compete for CPU while being measured.
    await P.context.close();
    await stopProc(server.child);
    await writeFile(join(run.dshHome, 'profiles', 'trio-all', 'cordis.patch.yml'), patchFor(freshMem0('t10')));
    await writeFile(join(run.dshHome, 'profiles', 'trio-two', 'cordis.patch.yml'), patchFor(freshMem0('t10')));
    // Alternate three times and pool the samples: one pair of runs moved by ±8 ms between
    // attempts, more than the 5 ms being judged.
    const pool = (runs) => ({ hostLag: runs.flatMap((r) => r.hostLag), loops: runs.map((r) => r.loop), runs: runs.map((r) => ({ median: r.hostLagMedian, loop: r.loop })) });
    const wo = [];
    const wi = [];
    for (let k = 0; k < 3; k++) {
      const two = await startAll({}, 'trio-two');
      wo.push(await measureHost(two, `Mem0 + Strata #${k + 1}`));
      await stopProc(two.child);
      const all = await startAll();
      wi.push(await measureHost(all, `Mem0 + Strata + Slate #${k + 1}`));
      await stopProc(all.child);
    }
    const without = pool(wo);
    const withSlate = pool(wi);
    without.hostLagMedian = median(without.hostLag);
    withSlate.hostLagMedian = median(withSlate.hostLag);
    withSlate.loop = { p99: Math.max(...withSlate.loops.map((l) => l?.p99 ?? Infinity)), max: Math.max(...withSlate.loops.map((l) => l?.max ?? Infinity)) };
    without.loop = { p99: Math.max(...without.loops.map((l) => l?.p99 ?? Infinity)), max: Math.max(...without.loops.map((l) => l?.max ?? Infinity)) };
    withSlate.loopWindowMs = wi.reduce((a, r) => a + r.loopWindowMs, 0);
    server = await startAll();
    P = await openPage(browser, server, { locale: 'zh' });
    const lagDiff = withSlate.hostLagMedian - without.hostLagMedian;
    const ok = Math.abs(lagDiff) <= 5 && withSlate.loop && withSlate.loop.p99 <= 10;
    record('T10', ok ? 'PASS' : 'FAIL', `submit → request leaves host, median ${without.hostLagMedian} → ${withSlate.hostLagMedian} ms (${lagDiff >= 0 ? '+' : ''}${lagDiff} ms, n=${without.hostLag.length}/${withSlate.hostLag.length}); event-loop delay p99 ${without.loop?.p99} → ${withSlate.loop?.p99} ms (max ${withSlate.loop?.max} ms) over ${Math.round(withSlate.loopWindowMs / 1000)} s`, { without, with: withSlate, note: 'Upstream time to first token is recorded for reference only (not judged).' });
  }

  // ============================================================ OSS chip: T3, T4
  if (want('t3') || want('t4')) {
    await P.context.close();
    await stopProc(server.child);
    await writeFile(join(run.dshHome, 'profiles', 'trio-all', 'cordis.patch.yml'), patchFor(mem0Oss));
    server = await startAll();
    P = await openPage(browser, server, { locale: 'zh' });
    await P.dismiss();
    const chipOf = async (sid) => {
      await P.page.reload({ waitUntil: 'domcontentloaded' });
      await P.dismiss();
      await openSession(P, sid);
      const chip = P.page.locator('.mem0-scope').first();
      await chip.waitFor({ timeout: 15_000 }).catch(() => {});
      return { aria: await chip.getAttribute('aria-label').catch(() => null), text: await chip.innerText().catch(() => null) };
    };
    await phase('T3', async () => {
      const wsMain = await P.createWorkspace(repo);
      const wsWt = await P.createWorkspace(worktree);
      const a = await P.newSession(wsMain.workspaceId);
      const b = await P.newSession(wsWt.workspaceId);
      await P.prompt(a, PONG);
      await P.prompt(b, PONG);
      await waitTurnEnd(P, a);
      await waitTurnEnd(P, b);
      await P.slate('refresh', { clientId: 'trio-t3' });
      await sleep(2500);
      const snap = await P.snapshot();
      const sa = snap.sessions.find((s) => s.id === a);
      const sb = snap.sessions.find((s) => s.id === b);
      const project = snap.projects.find((p) => p.projectId === sa?.projectId);
      const chipA = await chipOf(a);
      const chipB = await chipOf(b);
      const chipName = (c) => (String(c.aria || '').match(/(?:项目|project)\s+(.+)$/i) || [])[1] || null;
      const ev = { sameProject: Boolean(sa && sb && sa.projectId === sb.projectId), projectName: project?.name, projectsNamedLikeRepo: snap.projects.filter((p) => p.name === project?.name).length, chipA, chipB, chipNameA: chipName(chipA), chipNameB: chipName(chipB) };
      const ok = ev.sameProject && ev.projectsNamedLikeRepo === 1 && ev.chipNameA === ev.projectName && ev.chipNameB === ev.projectName;
      record('T3', ok ? 'PASS' : 'FAIL', `two worktrees → one project ${ev.sameProject} "${ev.projectName}"; Mem0 chip "${ev.chipNameA}" / "${ev.chipNameB}"`, ev);
    });
    await phase('T4', async () => {
      // Slate's and Mem0's home rule use os.homedir() of the host process, i.e. the
      // temporary HOME. Run with LIVE_RUN_ROOT outside any git checkout so that folder is a
      // plain home, as on a real machine (inside this repo, git would claim it first).
      const wsHome = await P.createWorkspace(run.home);
      const workspaces = (await P.helper({ op: 'workspaces' })).value;
      const def = workspaces.find((w) => /default-workspace$/.test(w.path || ''));
      const a = await P.newSession(wsHome.workspaceId);
      const b = def ? await P.newSession(def.id) : '';
      await P.prompt(a, 'Reply with the single word: pong. Do not use any tools.');
      if (b) await P.prompt(b, 'Reply with the single word: pong. Do not use any tools.');
      await waitTurnEnd(P, a);
      if (b) await waitTurnEnd(P, b);
      await P.slate('refresh', { clientId: 'trio-t4' });
      await sleep(2500);
      const snap = await P.snapshot();
      const proj = (sid) => snap.projects.find((p) => p.projectId === snap.sessions.find((s) => s.id === sid)?.projectId);
      const chipA = await chipOf(a);
      const chipB = b ? await chipOf(b) : null;
      const isGlobal = (c) => Boolean(c && /全局|global/i.test(`${c.aria} ${c.text}`));
      const ev = { defaultWorkspacePath: run.scrub(String(def?.path || '')), defaultWorkspaceIsHosts: Boolean(def), homeKind: proj(a)?.kind, defaultKind: b ? proj(b)?.kind : null, chipA, chipB };
      const ok = ev.homeKind === 'unassigned' && ev.defaultKind === 'unassigned' && isGlobal(chipA) && isGlobal(chipB);
      record('T4', ok ? 'PASS' : 'FAIL', `home → ${ev.homeKind}, default-workspace → ${ev.defaultKind}; Mem0 chip global ${isGlobal(chipA)} / ${isGlobal(chipB)}`, ev);
    });
  }
  meta.slateErrors = P?.errors?.filter((e) => /slate/i.test(e)) || [];
  meta.mockMem0Log = await fetch(`http://127.0.0.1:${mock.port}/__log`).then((r) => r.json()).then((j) => ({ requests: (j.log || j.requests || []).length ?? null, memories: j.count ?? j.memories ?? null })).catch(() => null);
} catch (error) {
  meta.fatal = run.scrub(String(error?.stack || error));
  console.error('[trio-020] fatal', meta.fatal);
} finally {
  try {
    await browser?.close();
  } catch {}
  for (const p of procs) await stopProc(p);
  for (const c of closers) await c.close().catch(() => {});
}
meta.runRemoved = await removeRun(run);
meta.profileHashesAfter = hashRealProfiles();
meta.realProfilesUnchanged = JSON.stringify(meta.profileHashesAfter) === JSON.stringify(before);
meta.finishedAt = new Date().toISOString();
for (const id of ['T1', 'T2', 'T3', 'T4', 'T5', 'T8', 'T9', 'T10']) {
  if (want(id.toLowerCase()) && !results[id]) record(id, 'FAIL', 'phase did not run (see fatal)');
}
await mkdir(join(REPO_ROOT, 'test-results'), { recursive: true });
await writeFile(REPORT, `${JSON.stringify({ meta, results }, null, 2)}\n`);
console.log(`[trio-020] report ${REPORT.replace(`${REPO_ROOT}/`, '')}; ~/.dsh profiles unchanged: ${meta.realProfilesUnchanged}; run removed: ${meta.runRemoved}`);
process.exit(Object.values(results).some((r) => r.status !== 'PASS') ? 1 : 0);
