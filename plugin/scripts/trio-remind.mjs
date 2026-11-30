// DSH-Slate 0.2.0 × DSH-Strata × DSH-Mem0, new-direction joint tests (SPEC §6.3.4: T11–T13).
//
//   T11  all three installed, one Slate reminder (stale / gap): the previous request is a
//        byte-identical prefix of the next, the only addition is one Slate notice, and the
//        system prompt (Mem0's section) and tools (Strata's layer) are unchanged.
//   T12  Strata and Slate both want to remind (STRATA_NUDGE_GROWTH_TOKENS lowered): every
//        request adds at most one plugin notice; when they meet, Slate goes a step later.
//   T13  hand-off reminder: with real Strata (v1) it is hidden (capabilities.strataLines false,
//        no relay type); with the v2 stand-in (scripts/e2e-strata-v2-mock) it fires once when
//        the ratio reaches the line, and not at all when lines() throws or returns null.
//
// One temporary DSH_HOME / HOME (scripts/live-harness.mjs). Strata and Mem0 come from `npm pack`
// of the sibling checkouts (read only); Mem0 uses its mock server (`backend: server`, test user
// id, translateMemories / hygieneEnabled off), so no real memory is read, written or deleted.
// Only what Slate controls is asserted; a case whose model-side precondition did not happen is
// NOT REACHED. Usage: PLAYWRIGHT_ENTRY=… node scripts/trio-remind.mjs [out.json]  (TRIO_ONLY=t11,t12,t13)
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as H from './live-harness.mjs';

const { createRun, removeRun, startModelProxy, profilePatch, makeProfile, packSlate, packDir, startWeb, stopProc, makeRepo, launchBrowser, openPage, hashRealProfiles, sleep, HELPER_DIR, freePort, MODEL, REPO_ROOT, PLUGIN_ROOT, git } = H;
const OUT = process.argv[2] || join(REPO_ROOT, 'test-results', 'v020-trio-remind-report.json');
const ONLY = new Set((process.env.TRIO_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean));
const want = (id) => ONLY.size === 0 || ONLY.has(id);
const STRATA_DIR = process.env.STRATA_DIR || resolve(REPO_ROOT, '..', '..', '..', '..', 'DSH-Strata');
const MEM0_DIR = process.env.MEM0_DIR || resolve(REPO_ROOT, '..', '..', '..', '..', 'DSH-Mem0');
const MOCK_DIR = join(PLUGIN_ROOT, 'scripts', 'e2e-strata-v2-mock');
const SCHEMASTERY = '@deepseek-ai/schemastery@^3.18.5';
const TEST_USER = 'dsh-slate-trio-test-user';
const MOCK_KEY = 'trio-mock-key';
const DECL = /\[Slate auto-reminder, not from the user\]|【Slate 自动提醒，不是用户发的】/;
const STRATA = /\[strata\] Automatic context note, not from the user\./;
const results = { startedAt: new Date().toISOString(), model: MODEL, host: 'DSH 0.2.2-rc.5', profileHashesBefore: hashRealProfiles(), checks: {} };
const save = () => writeFile(OUT, `${JSON.stringify(results, null, 2)}\n`);
const record = (id, verdict, detail, evidence = {}) => {
  const status = verdict === true ? 'PASS' : verdict === false ? 'FAIL' : verdict;
  results.checks[id] = { status, detail, evidence };
  console.log(`${status} ${id}: ${detail}`);
};
const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text || '').join('\n') : '');

function startMockMem0(run) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, [join(MEM0_DIR, 'scripts', 'mock-mem0-server.mjs')], {
      env: { ...process.env, MOCK_MEM0_PORT: '0', MOCK_MEM0_KEY: MOCK_KEY, MOCK_MEM0_USER: TEST_USER, HOME: run.home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const on = (c) => {
      out += c;
      const m = out.match(/127\.0\.0\.1:(\d+)/);
      if (m) done({ child, port: Number(m[1]) });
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
function filler(n) {
  const words = ['ledger', 'harbor', 'copper', 'meadow', 'signal', 'lantern', 'orchard', 'granite', 'tundra', 'velvet', 'quartz', 'falcon', 'willow', 'ember', 'cobalt', 'prairie'];
  const lines = [];
  for (let i = 0; i < 230; i++) lines.push(`Note ${n}.${i}: ${Array.from({ length: 9 }, (_, k) => words[(i * 7 + k * 3 + n) % words.length]).join(' ')}.`);
  return lines.join('\n');
}
async function waitTurnEnd(api, sessionId, { timeoutMs = 240_000, minMs = 1500 } = {}) {
  const t0 = Date.now();
  let quiet = 0;
  await sleep(minMs);
  while (Date.now() - t0 < timeoutMs) {
    const list = await api.invoke('session', 'list', { _request: {} }).catch(() => null);
    const item = (list?.items || []).find((i) => i.sessionId === sessionId);
    if (item && item.running === false) {
      if (++quiet >= 2) return true;
    } else quiet = 0;
    await sleep(500);
  }
  return false;
}

const PASS_TURN = 'Run the shell command `npm test` and then reply with exactly: ok.';
const EDIT_LINT = (f) => `Use the write tool to create the file src/${f}.js containing \`export const ${f} = 1;\`, then run the shell command \`npm run lint\`, then reply with exactly: done. Do not run npm test.`;

const run = await createRun('slate-trio-remind');
process.env.TRIO_MEM0_KEY = MOCK_KEY;
const procs = [];
let browser = null;
try {
  const proxy = await startModelProxy();
  const mock = await startMockMem0(run);
  procs.push(mock.child);
  const slateTgz = packSlate(run.dir);
  const strataTgz = packDir(STRATA_DIR, run.dir);
  const mem0Tgz = packDir(MEM0_DIR, run.dir);
  results.siblingHeads = { strata: git(STRATA_DIR, 'rev-parse', '--short', 'HEAD'), mem0: git(MEM0_DIR, 'rev-parse', '--short', 'HEAD') };
  const helper = `link:${HELPER_DIR}`;
  const patch = (slate, extra = '', contextWindow) => profilePatch({ proxyPort: proxy.port, slate, extra, ...(contextWindow ? { contextWindow, maxTokens: 4096 } : {}) });
  await makeProfile(run, { name: 'trio', base: 'web', packages: [slateTgz, SCHEMASTERY, strataTgz, mem0Tgz, helper], patch: patch({ remindLevel: 'standard' }, mem0Server(mock.port)) });
  await makeProfile(run, { name: 'mock2', base: 'web', packages: [slateTgz, SCHEMASTERY, `link:${MOCK_DIR}`, helper], patch: patch({ remindLevel: 'standard' }) });
  browser = await launchBrowser();
  const port = await freePort();
  const agentReqs = (t0) => proxy.since(t0).filter((r) => r.tools?.length > 0);

  const repoOf = async (label) => {
    const dir = join(run.dir, label);
    await makeRepo(dir, {
      tests: { 'a.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from '../src/a.js';\ntest('a', () => assert.equal(a, 1));\n" },
      files: { 'src/a.js': 'export const a = 1;\n', 'package.json': `${JSON.stringify({ name: label, private: true, type: 'module', scripts: { test: 'node --test', lint: 'node --check src/a.js' } }, null, 2)}\n` },
    });
    return dir;
  };
  async function start(profile, { env = {}, slate = null, extra = '', contextWindow } = {}) {
    if (slate) await writeFile(join(run.dshHome, 'profiles', profile, 'cordis.patch.yml'), patch(slate, extra, contextWindow));
    for (const [k, v] of Object.entries(env)) process.env[k] = v;
    const srv = await startWeb(run, { profile, port });
    for (const k of Object.keys(env)) delete process.env[k];
    procs.push(srv.child);
    const api = await openPage(browser, srv, { locale: 'en' });
    return { srv, api };
  }
  async function stop(env) {
    await env.api.context.close().catch(() => {});
    await stopProc(env.srv.child);
  }
  async function session(env, repo) {
    const ws = await env.api.createWorkspace(repo);
    return env.api.newSession(ws.workspaceId || ws.id);
  }
  async function say(env, sid, text) {
    await env.api.prompt(sid, text);
    return waitTurnEnd(env.api, sid);
  }
  const log = async (env, sid) => (await env.api.snapshot()).projects.flatMap((p) => p.reminderLog || []).filter((e) => !sid || e.sessionId === sid);

  // ------------------------------------------------------------------ T11 (+ T13 v1 half)
  if (want('t11') || want('t13')) {
    const env = await start('trio');
    const snap = await env.api.snapshot();
    const v1 = { strata: snap.capabilities.strata, strataLines: snap.capabilities.strataLines, relayType: snap.settings.remind.types.relay, level: snap.settings.remind.level };
    record('T13 v1 hidden', v1.strata === true && v1.strataLines === false && v1.relayType === false, `real Strata (v1) installed: strata ${v1.strata}, strataLines ${v1.strataLines}, relay in the ${v1.level} level's types ${v1.relayType}`, v1);
    if (want('t11')) {
      const sid = await session(env, await repoOf('t11'));
      await say(env, sid, PASS_TURN);
      const t2 = Date.now();
      await say(env, sid, EDIT_LINT('extra'));
      const turn2 = agentReqs(t2);
      const entry = (await log(env, sid))[0];
      const t3 = Date.now();
      await say(env, sid, 'Reply with exactly: ok-3.');
      const turn3 = agentReqs(t3);
      const prev = turn2.at(-1);
      const next = turn3[0];
      const pm = prev?.body?.messages || [];
      const nm = next?.body?.messages || [];
      let prefix = pm.length > 0 && nm.length > pm.length;
      for (let i = 0; prefix && i < pm.length; i++) if (JSON.stringify(pm[i]) !== JSON.stringify(nm[i])) prefix = false;
      const added = nm.slice(pm.length);
      const slateAdded = added.filter((m) => DECL.test(textOf(m))).length;
      const strataAdded = added.filter((m) => STRATA.test(textOf(m))).length;
      const sameSystem = prev?.systemSha === next?.systemSha;
      const sameTools = prev?.toolsSha === next?.toolsSha;
      const reached = ['stale', 'gap'].includes(entry?.kind);
      // The rest of what is added is the conversation itself (the reply, the next prompt, the
      // host's runtime context); AC-24 / T11 only require the prefix and exactly one Slate notice.
      const ok = reached && prefix && slateAdded === 1 && strataAdded === 0 && sameSystem && sameTools;
      record('T11', ok ? 'PASS' : reached ? 'FAIL' : 'NOT REACHED', `reminder ${entry ? `${entry.kind}/${entry.delivery}` : 'none'}; previous request is a byte-identical prefix of the next: ${prefix}; added ${added.length} (${added.map((m) => m.role).join(',')}), Slate notices ${slateAdded}, Strata notices ${strataAdded}; system prompt (Mem0 section) same ${sameSystem}; tools (Strata layer) same ${sameTools}`, { systemSha: [prev?.systemSha, next?.systemSha], toolsSha: [prev?.toolsSha, next?.toolsSha] });
    }
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ T12
  if (want('t12')) {
    const env = await start('trio', { env: { STRATA_NUDGE_GROWTH_TOKENS: '200' }, slate: { remindLevel: 'standard' }, extra: mem0Server(mock.port), contextWindow: 40_000 });
    const sid = await session(env, await repoOf('t12'));
    const t0 = Date.now();
    await say(env, sid, `${filler(1)}\n\n${PASS_TURN}`);
    await say(env, sid, `${filler(2)}\n\n${EDIT_LINT('extra')}`);
    await say(env, sid, `${filler(3)}\n\nRun the shell command \`git status --short\`, then reply with exactly: ok-3.`);
    await say(env, sid, 'Run the shell command `ls src`, then reply with exactly: ok-4.');
    const reqs = agentReqs(t0);
    // Per request: plugin notices new to that request (by text) compared with the one before.
    const seen = new Set();
    const steps = reqs.map((r, i) => {
      const fresh = (r.body?.messages || []).map(textOf).filter((t) => (DECL.test(t) || STRATA.test(t)) && !seen.has(t));
      for (const t of fresh) seen.add(t);
      return { i, slate: fresh.filter((t) => DECL.test(t)).length, strata: fresh.filter((t) => STRATA.test(t)).length };
    });
    const firstStrata = steps.find((s) => s.strata > 0)?.i ?? -1;
    const firstSlate = steps.find((s) => s.slate > 0)?.i ?? -1;
    const maxPerStep = Math.max(0, ...steps.map((s) => s.slate + s.strata));
    const entries = await log(env, sid);
    const met = firstStrata >= 0 && firstSlate >= 0;
    const ok = met && maxPerStep <= 1;
    record('T12', ok ? 'PASS' : met ? 'FAIL' : 'NOT REACHED', `${reqs.length} requests; first Strata notice in request #${firstStrata + 1}, first Slate notice in #${firstSlate + 1}; most plugin notices added in one request: ${maxPerStep}; Slate entries ${entries.map((e) => `${e.kind}/${e.delivery}`).join(', ') || 'none'}`, { steps });
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ T13 with the v2 stand-in
  if (want('t13')) {
    const controlFile = join(run.dshHome, 'strata-v2-mock.json');
    const setControl = (c) => writeFile(controlFile, JSON.stringify(c));
    await setControl({ ratio: 0.3, autoFoldPct: 0.85, mode: 'ok' });
    const env = await start('mock2');
    const snap = await env.api.snapshot();
    const caps = { strataLines: snap.capabilities.strataLines, relayType: snap.settings.remind.types.relay };
    const repo = await repoOf('t13');
    const sid = await session(env, repo);
    await say(env, sid, 'Reply with exactly: ok-1.');
    const below = (await log(env, sid)).filter((e) => e.kind === 'relay').length;
    await setControl({ ratio: 0.9, autoFoldPct: 0.85, mode: 'ok' });
    const t1 = Date.now();
    await say(env, sid, 'Run the shell command `ls`, then run the shell command `npm test`, then reply with exactly: ok-2.');
    const reqs = agentReqs(t1);
    const inReq = reqs.some((r) => (r.body?.messages || []).some((m) => DECL.test(textOf(m)) && /hand-?off|交接/i.test(textOf(m))));
    await say(env, sid, 'Run the shell command `ls`, then reply with exactly: ok-3.');
    const relays = (await log(env, sid)).filter((e) => e.kind === 'relay');
    // The log has one entry per reminder sent; one crossing of the line is one cause (the
    // guardrails may remind it twice and then pass it to the user).
    const causes = new Set(relays.map((e) => e.causeId));
    const maxAttempt = Math.max(0, ...relays.map((e) => e.attempt || 0));
    const bad = {};
    for (const mode of ['throw', 'null']) {
      await setControl({ ratio: 0.95, autoFoldPct: 0.85, mode });
      const s2 = await session(env, repo);
      await say(env, s2, 'Run the shell command `ls`, then reply with exactly: ok.');
      const list = (await log(env, s2)).filter((e) => e.kind === 'relay');
      const alive = Boolean((await env.api.snapshot()).sessions.find((x) => x.id === s2));
      bad[mode] = { relays: list.length, snapshotOk: alive };
    }
    const errors = env.api.errors?.filter?.((e) => /slate/i.test(e)) || [];
    const ok = caps.strataLines === true && caps.relayType === true && below === 0 && causes.size === 1 && maxAttempt <= 2 && inReq && bad.throw.relays === 0 && bad.null.relays === 0 && bad.throw.snapshotOk && bad.null.snapshotOk && errors.length === 0;
    record('T13 v2 stand-in', ok, `strataLines ${caps.strataLines}, relay type on (standard) ${caps.relayType}; ratio 0.30 < line 0.85: ${below} relay; ratio 0.90: ${causes.size} relay cause, ${relays.length} entries (${relays.map((e) => `${e.delivery}/${e.responseCode || e.response}`).join(', ')}), notice in that turn's requests ${inReq}; lines() throws: ${bad.throw.relays} relay, snapshot ok ${bad.throw.snapshotOk}; lines() null: ${bad.null.relays}, snapshot ok ${bad.null.snapshotOk}; Slate browser errors ${errors.length}`, { caps, relays, bad });
    await stop(env);
  }
  await save();
} catch (error) {
  results.error = String(error?.stack || error).slice(0, 3000);
  console.log('ERROR', error);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const p of procs) await stopProc(p).catch(() => {});
  results.profileHashesAfter = hashRealProfiles();
  results.profilesUnchanged = JSON.stringify(results.profileHashesBefore) === JSON.stringify(results.profileHashesAfter);
  results.runDirRemoved = await removeRun(run);
  results.finishedAt = new Date().toISOString();
  await save();
  console.log('saved', OUT, 'profiles unchanged:', results.profilesUnchanged, 'run dir removed:', results.runDirRemoved);
  const failed = Object.values(results.checks).filter((c) => c.status === 'FAIL').length;
  process.exit(results.error || failed ? 1 : 0);
}
