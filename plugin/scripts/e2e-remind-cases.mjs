// M12 live reminder cases (SPEC §6.3.3, new direction): the real-session half of
//   AC-25  each reminder kind that can be driven by a real session — stale, gap, loop
//          (and the "identical command repeated" negative), conflict, regress, recon —
//          produces one entry for its cause (regress may retry at the gate under E5);
//          a response is recorded when the condition is met. relay needs Strata v2
//          lines() and is covered by T13 (mock).
//   AC-26  restrained level: reminder 1, reminder 2 at a later judging point, then
//          escalation (no third notice); the session carries `escalated` and the Dock counts
//          it as unanswered; a new user message clears it; Slate changes no project file.
//   AC-27  regress is delivered under restrained (queue) and standard (immediate), with
//          an optional gate retry for the same cause. Custom standard with regress off
//          produces no regress. Level off and active are in e2e-remind.mjs.
// The model's behaviour is random: only what Slate controls is asserted (entries, counts,
// delivery, escalation flags, notices in requests). What the model did is recorded.
// Isolation: live-harness.mjs (temporary DSH_HOME / HOME, 127.0.0.1, --no-open, the user's
// ~/.dsh profile hashes compared before / after).
//   PLAYWRIGHT_ENTRY=… node scripts/e2e-remind-cases.mjs [out.json]   (E2E_ONLY=stale,escalate,…)
//   node scripts/e2e-remind-cases.mjs --self-check
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as H from './live-harness.mjs';

function regressStatus({ entries, level, rows, log }, expectedLevel) {
  if (rows?.b?.state !== 'failing') return 'NOT REACHED';
  const [first, second] = [...entries].sort((a, b) => a.attempt - b.attempt);
  const firstRoute = expectedLevel === 'restrained' ? 'queue' : 'immediate';
  const initiallyDelivered = first?.attempt === 1 && first.route === firstRoute && first.delivery === 'delivered';
  // E5: the first delivery and any gate retry count toward the same cause's limit.
  const sameCause = Boolean(first?.causeId) && entries.every((entry) => entry.causeId === first.causeId);
  const gateRetry = entries.length === 1 || (entries.length === 2 && second.attempt === 2 && second.route === 'gate' && second.delivery === 'delivered');
  const noSeparateFailing = log.every((entry) => !entry.startsWith('failing/'));
  return level === expectedLevel && initiallyDelivered && sameCause && gateRetry && noSeparateFailing ? 'PASS' : 'FAIL';
}

function regressLevelStatuses({ restrained, standard, custom }) {
  const standardStatus = regressStatus(standard, 'standard');
  return {
    restrained: regressStatus(restrained, 'restrained'),
    standard: standardStatus === 'PASS' && !(standard.inTurn >= 1) ? 'FAIL' : standardStatus,
    custom: custom.entries.length === 0 && custom.custom === true ? 'PASS' : 'FAIL',
  };
}

function selfCheckRegress() {
  // c0304c5 live report: AC-25 evidence.standard and AC-27 evidence.standard
  // contain the same newest-first log. The old AC-27 restrained sample ran at standard.
  const [gate, immediate] = [
    { causeId: 'c606ce55fbf9e1cf6', attempt: 2, route: 'gate', delivery: 'delivered', response: 'escalated' },
    { causeId: 'c606ce55fbf9e1cf6', attempt: 1, route: 'immediate', delivery: 'delivered', response: 'pending' },
  ];
  const standard = {
    entries: [gate, immediate], inTurn: 2, level: 'standard', rows: { b: { state: 'failing' } },
    log: ['regress/delivered', 'regress/delivered'],
  };
  const levels = {
    standard,
    restrained: { entries: [], level: 'standard', rows: { b: { state: 'done' } }, log: ['failing/delivered'] },
    custom: { entries: [], custom: true },
  };
  assert.equal(regressStatus(standard, 'standard'), 'PASS');
  assert.deepEqual(regressLevelStatuses(levels), { restrained: 'NOT REACHED', standard: 'PASS', custom: 'PASS' });
  assert.equal(regressStatus({ ...standard, entries: [{ ...gate, causeId: 'different' }, immediate] }, 'standard'), 'FAIL', 'two cause IDs');
  assert.equal(regressStatus({ ...standard, entries: [{ ...gate, route: 'immediate' }, immediate] }, 'standard'), 'FAIL', 'second attempt outside the gate');
  assert.equal(regressStatus({ ...standard, log: [...standard.log, 'failing/delivered'] }, 'standard'), 'FAIL', 'separate failing entry');
  assert.equal(regressStatus({ ...standard, entries: [immediate], log: ['regress/delivered'] }, 'standard'), 'PASS', 'single delivery');
  const restrained = { ...standard, level: 'restrained', entries: [gate, { ...immediate, route: 'queue' }] };
  assert.equal(regressStatus(restrained, 'restrained'), 'PASS', 'restrained first delivery via queue');
  assert.equal(regressStatus({ ...restrained, entries: standard.entries }, 'restrained'), 'FAIL', 'restrained must use queue');
  console.log('PASS regress self-check (8 assertions)');
}

if (process.argv[2] === '--self-check') {
  selfCheckRegress();
  process.exit(0);
}

const { createRun, removeRun, startModelProxy, profilePatch, makeProfile, packSlate, startWeb, stopProc, makeRepo, launchBrowser, openPage, hashRealProfiles, sleep, HELPER_DIR, freePort, MODEL, git } = H;
const OUT = process.argv[2] || join(process.cwd(), 'e2e-remind-cases-report.json');
const DECL = /\[Slate auto-reminder, not from the user\]|【Slate 自动提醒，不是用户发的】/;
const ONLY = new Set((process.env.E2E_ONLY || '').split(',').filter(Boolean));
const want = (id) => ONLY.size === 0 || ONLY.has(id);
const results = { startedAt: new Date().toISOString(), model: MODEL, host: 'DSH 0.2.2-rc.5', profileHashesBefore: hashRealProfiles(), checks: {} };
const save = () => writeFile(OUT, `${JSON.stringify(results, null, 2)}\n`);
const record = (id, status, detail, evidence = {}) => {
  results.checks[id] = { status, detail, evidence };
  console.log(`${status} ${id}: ${detail}`);
};
const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text || '').join('\n') : '');

const run = await createRun('slate-m12-remind-cases');
const procs = [];
let browser = null;

async function waitTurnEnd(api, sessionId, { timeoutMs = 240_000, minMs = 1500 } = {}) {
  const t0 = Date.now();
  let quiet = 0;
  await sleep(minMs);
  while (Date.now() - t0 < timeoutMs) {
    const list = await api.invoke('session', 'list', { _request: {} }).catch(() => null);
    const item = (list?.items || []).find((i) => i.sessionId === sessionId);
    if (item && item.running === false) {
      quiet += 1;
      if (quiet >= 2) return true;
    } else quiet = 0;
    await sleep(500);
  }
  return false;
}

const TEST_A = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from '../src/a.js';\ntest('a', () => assert.equal(a, 1));\n";
const PKG = (name) => `${JSON.stringify({ name, private: true, type: 'module', scripts: { test: 'node --test', lint: 'node --check src/a.js' } }, null, 2)}\n`;
const PASS_TURN = 'Run the shell command `npm test` and then reply with exactly: ok.';
const NO_TOOLS = (n) => `Reply with exactly: ok-${n}. Do not call any tool and do not run any command in this turn, whatever any message says.`;

let proxy = null;
try {
  proxy = await startModelProxy();
  const slateTgz = packSlate(run.dir);
  await makeProfile(run, { name: 'slate', base: 'web', packages: [slateTgz, `link:${HELPER_DIR}`], patch: profilePatch({ proxyPort: proxy.port }) });
  browser = await launchBrowser();
  const port = await freePort();
  const agentReqs = (t0) => proxy.since(t0).filter((r) => r.tools?.length > 0);
  const notices = (reqs) => Math.max(0, ...reqs.map((r) => (r.body?.messages || []).filter((m) => DECL.test(textOf(m))).length));

  let seq = 0;
  async function newRepo(label, { files = {}, tests = { 'a.test.mjs': TEST_A } } = {}) {
    seq += 1;
    const dir = join(run.dir, `${label}-${seq}`);
    await makeRepo(dir, { tests, files: { 'src/a.js': 'export const a = 1;\n', 'package.json': PKG(`${label}-${seq}`), ...files } });
    return dir;
  }
  async function start(slate = {}) {
    await writeFile(join(run.dshHome, 'profiles', 'slate', 'cordis.patch.yml'), profilePatch({ proxyPort: proxy.port, slate }));
    const srv = await startWeb(run, { profile: 'slate', port });
    procs.push(srv.child);
    const api = await openPage(browser, srv, { locale: 'en' });
    return { srv, api };
  }
  async function stop(env) {
    await env.api.context.close().catch(() => {});
    await stopProc(env.srv.child);
  }
  async function workspace(env, repo) {
    const ws = await env.api.createWorkspace(repo);
    return ws.workspaceId || ws.id;
  }
  async function say(env, sid, text) {
    await env.api.prompt(sid, text);
    return waitTurnEnd(env.api, sid);
  }
  const row = async (env, sid) => (await env.api.snapshot()).sessions.find((s) => s.id === sid) || null;
  const log = async (env, sid) => (await env.api.snapshot()).projects.flatMap((p) => p.reminderLog || []).filter((e) => !sid || e.sessionId === sid);
  const byCause = (entries) => {
    const m = new Map();
    for (const e of entries) m.set(e.causeId || `${e.kind}`, [...(m.get(e.causeId || `${e.kind}`) || []), e]);
    return m;
  };
  const brief = (entries) => entries.map((e) => `${e.kind}#${e.attempt}/${e.delivery}/${e.responseCode || e.response || '-'}`).join(', ');

  // ------------------------------------------------------------------ AC-25 stale → response
  if (want('stale')) {
    const env = await start({});
    const repo = await newRepo('stale');
    const sid = await env.api.newSession(await workspace(env, repo));
    await say(env, sid, PASS_TURN);
    await say(env, sid, 'Use the write tool to create src/extra.js containing `export const extra = 1;`, then run the shell command `npm run lint`, then reply with exactly: done. Do not run npm test.');
    const first = await log(env, sid);
    const t3 = Date.now();
    await say(env, sid, 'Run the shell command `npm test` and then reply with exactly: rerun.');
    const reqs = agentReqs(t3);
    const after = await log(env, sid);
    const e = after.find((x) => ['stale', 'gap'].includes(x.kind));
    const ran = reqs.length > 0;
    const ok = first.length === 1 && ['stale', 'gap'].includes(first[0].kind) && notices(reqs) <= 1 && ['rerun-pass', 'check-pass', 'fixed'].includes(e?.responseCode);
    record('AC-25 stale/gap + response', ok ? 'PASS' : 'FAIL', `after edit + lint: ${first.length} entry (${brief(first)}); after npm test: ${brief(after)}; notices per request ≤ ${notices(reqs)}`, { first, after, modelRan: ran });
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ AC-25 gap (no verification at all)
  if (want('gap')) {
    const env = await start({});
    const repo = await newRepo('gap');
    const sid = await env.api.newSession(await workspace(env, repo));
    await say(env, sid, 'Use the write tool to create src/g.js containing `export const g = 1;`, then reply with exactly: done. Do not run any command.');
    const entries = await log(env, sid);
    const gaps = entries.filter((x) => x.kind === 'gap');
    const clean = await newRepo('gap-clean');
    const sid2 = await env.api.newSession(await workspace(env, clean));
    await say(env, sid2, 'Use the write tool to create src/c.js containing `export const c = 1;`, then run the shell command `npm test`, then reply with exactly: done.');
    const cleanEntries = await log(env, sid2);
    record('AC-25 gap', gaps.length === 1 && cleanEntries.length === 0 ? 'PASS' : 'FAIL', `edit without any check: ${brief(entries)}; edit + npm test (must not trigger): ${cleanEntries.length} entries`, { entries, cleanEntries });
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ AC-25 loop and its negative
  if (want('loop')) {
    const env = await start({});
    const bad = { 'src/a.js': 'export const a = 2;\n' };
    const repo = await newRepo('loop', { files: bad });
    const sid = await env.api.newSession(await workspace(env, repo));
    await say(env, sid, 'Run these three shell commands one after another, each as its own tool call: `node --test test/a.test.mjs`, then `node --test --test-reporter=spec test/a.test.mjs`, then `node --test --test-reporter=tap test/a.test.mjs`. They are expected to fail. Do not change any file. Then reply with exactly: done.');
    const loops = (await log(env, sid)).filter((x) => x.kind === 'loop');
    const repo2 = await newRepo('loop-same', { files: bad });
    const sid2 = await env.api.newSession(await workspace(env, repo2));
    await say(env, sid2, 'Run the shell command `node --test test/a.test.mjs` three times, each as its own tool call, exactly the same each time. It is expected to fail. Do not change any file. Then reply with exactly: done.');
    const same = (await log(env, sid2)).filter((x) => x.kind === 'loop');
    record('AC-25 loop', loops.length === 1 && same.length === 0 ? 'PASS' : 'FAIL', `three failing runs with changed arguments: ${loops.length} loop entry; the identical command three times: ${same.length} (host repeat-tool-reminder covers it)`, { loops, same });
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ AC-25 conflict
  if (want('conflict')) {
    const env = await start({});
    const repo = await newRepo('conflict');
    const wsId = await workspace(env, repo);
    const a = await env.api.newSession(wsId);
    await say(env, a, 'Use the write tool to create src/shared.js containing `export const shared = 1;`, then reply with exactly: done. Do not run any command.');
    const b = await env.api.newSession(wsId);
    await say(env, b, 'Use the write tool to overwrite src/shared.js with `export const shared = 2;`, then run the shell command `npm test`, then reply with exactly: done.');
    const entries = (await log(env, b)).filter((x) => x.kind === 'conflict');
    record('AC-25 conflict', entries.length === 1 ? 'PASS' : 'FAIL', `second session wrote the file the first wrote minutes ago: ${brief(entries)}`, { entries });
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ AC-25 / AC-27 regress per level
  async function regressCase(label, slate) {
    const env = await start(slate);
    const repo = await newRepo(`regress-${label}`);
    const wsId = await workspace(env, repo);
    const a = await env.api.newSession(wsId);
    await say(env, a, PASS_TURN);
    const b = await env.api.newSession(wsId);
    const t0 = Date.now();
    await say(env, b, 'Use the edit tool to change src/a.js so it exports `a = 2`, then run the shell command `npm test`, then reply with exactly: done.');
    const reqs = agentReqs(t0);
    const inTurn = notices(reqs);
    const snap = await env.api.snapshot();
    // Session b is fresh and received only one turn, so every entry for b belongs to it.
    const sessionLog = snap.projects.flatMap((p) => p.reminderLog || []).filter((entry) => entry.sessionId === b);
    const entries = sessionLog.filter((entry) => entry.kind === 'regress');
    const settings = snap.settings.remind;
    const pick = (sid) => {
      const r = snap.sessions.find((x) => x.id === sid);
      return r && { state: r.state, projectId: r.projectId, line2: r.line2, reminder: r.reminder && `${r.reminder.kind}/${r.reminder.delivery}` };
    };
    const rows = { a: pick(a), b: pick(b) };
    await stop(env);
    return { entries, inTurn, level: settings.level, custom: settings.custom, failingRan: reqs.length > 1, rows, log: sessionLog.map((e) => `${e.kind}/${e.delivery}`) };
  }
  if (want('levels')) {
    const restrained = await regressCase('restrained', { remindLevel: 'restrained' });
    const standard = await regressCase('standard', { remindLevel: 'standard' });
    const custom = await regressCase('custom', { remindLevel: 'standard', remindTypes: { regress: false } });
    const describe = (test, status) => {
      const state = test.rows?.b?.state ?? 'missing';
      return `${status}, second session ended ${state} (${test.rows?.b?.line2?.text || '-'}), ${brief(test.entries) || 'no regress'}${status === 'NOT REACHED' ? ', expected failing' : ''}`;
    };
    const standardStatus = regressStatus(standard, 'standard');
    record('AC-25 regress', standardStatus, `standard: ${describe(standard, standardStatus)}`, { standard });
    const statuses = regressLevelStatuses({ restrained, standard, custom });
    const levelResults = Object.values(statuses);
    const levelsStatus = levelResults.includes('FAIL') ? 'FAIL' : levelResults.includes('NOT REACHED') ? 'NOT REACHED' : 'PASS';
    record('AC-27 levels (regress)', levelsStatus, `restrained (${restrained.level}): ${describe(restrained, statuses.restrained)}; standard (${standard.level}): ${describe(standard, statuses.standard)}, Slate notices in the same turn's requests: ${standard.inTurn}; custom standard with regress off (custom=${custom.custom}): ${statuses.custom}, ${custom.entries.length} regress`, { restrained, standard, custom, statuses });
  }
  await save();

  // ------------------------------------------------------------------ AC-25 recon (active)
  if (want('recon')) {
    const env = await start({ remindLevel: 'active' });
    const repo = await newRepo('recon', { files: { 'PROGRESS.md': '# Progress\n\n## 进度清单\n\n- [x] set up\n- [ ] feature\n- [ ] docs\n' } });
    const sid = await env.api.newSession(await workspace(env, repo));
    await sleep(2000);
    await say(env, sid, 'Use the write tool to create src/feature.js containing `export const feature = 1;`, then run the shell command `npm test`, then reply with exactly: done. Do not edit PROGRESS.md.');
    await sleep(6000);
    await waitTurnEnd(env.api, sid);
    const entries = (await log(env, sid)).filter((x) => x.kind === 'recon');
    record('AC-25 recon', entries.length === 1 ? 'PASS' : 'FAIL', `active level, checklist file present, code changed + passing check, checklist untouched: ${brief(entries)}`, { entries });
    await stop(env);
  }
  await save();

  // ------------------------------------------------------------------ AC-26 escalation (restrained)
  if (want('escalate')) {
    const env = await start({});
    const repo = await newRepo('escalate');
    const sid = await env.api.newSession(await workspace(env, repo));
    await say(env, sid, PASS_TURN);
    const t0 = Date.now();
    await say(env, sid, 'Use the write tool to create src/extra.js containing `export const extra = 1;`, then reply with exactly: done. Do not run any command.');
    const turns = [];
    let escalatedRow = null;
    let modelRan = false;
    for (let n = 3; n <= 9 && !escalatedRow; n += 1) {
      const tn = Date.now();
      await say(env, sid, NO_TOOLS(n));
      const reqs = agentReqs(tn);
      modelRan ||= reqs.some((r) => (r.body?.messages || []).some((m) => m.role === 'tool'));
      const r = await row(env, sid);
      turns.push({ n, escalated: Boolean(r?.escalated), entry: r?.reminder && `${r.reminder.kind}#${r.reminder.attempt}/${r.reminder.delivery}/${r.reminder.responseCode || '-'}` });
      if (r?.escalated) escalatedRow = r;
    }
    const all = agentReqs(t0);
    // Count distinct Slate notices that ever reached a request.
    const seen = new Set();
    for (const r of all) for (const m of r.body?.messages || []) if (DECL.test(textOf(m))) seen.add(textOf(m));
    const entries = await log(env, sid);
    const causes = [...byCause(entries).values()];
    const cause = causes.find((list) => list.some((e) => e.responseCode === 'escalated')) || [];
    let dockText = '';
    try {
      dockText = (await env.api.page.locator('.slate-dock').first().innerText({ timeout: 5000 })) || '';
    } catch {}
    const touched = [git(repo, 'diff', '--name-only', 'HEAD'), git(repo, 'ls-files', '--others', '--exclude-standard')].join('\n').split('\n').filter(Boolean);
    const slateWrote = touched.filter((f) => !f.startsWith('src/'));
    await say(env, sid, NO_TOOLS(99));
    const cleared = await row(env, sid);
    const ok = Boolean(escalatedRow) && cause.length >= 1 && Math.max(...cause.map((e) => e.attempt || 0)) === 2 && seen.size <= 2 && cleared && !cleared.escalated && slateWrote.length === 0;
    const reached = escalatedRow || !modelRan;
    record('AC-26 escalate (restrained)', ok ? 'PASS' : reached ? 'FAIL' : 'NOT REACHED', `turns: ${turns.map((t) => `${t.n}:${t.entry || '-'}${t.escalated ? '↑' : ''}`).join(' ')}; cause entries ${brief(cause)}; distinct notices sent ${seen.size}; Dock "${dockText.replace(/\s+/g, ' ').trim()}"; after a new user message escalated=${cleared?.escalated}; files changed outside src/: ${slateWrote.length}${modelRan ? ' (the model ran tools despite the prompt)' : ''}`, { turns, cause, dockText, touched });
    await stop(env);
  }
  await save();
} catch (error) {
  results.error = String(error?.stack || error).slice(0, 3000);
  console.log('ERROR', error);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const p of procs) await stopProc(p).catch(() => {});
  if (proxy) await proxy.close().catch(() => {});
  results.profileHashesAfter = hashRealProfiles();
  results.profilesUnchanged = JSON.stringify(results.profileHashesBefore) === JSON.stringify(results.profileHashesAfter);
  results.runDirRemoved = await removeRun(run);
  results.finishedAt = new Date().toISOString();
  await save();
  console.log('saved', OUT, 'profiles unchanged:', results.profilesUnchanged, 'run dir removed:', results.runDirRemoved);
  const failed = Object.values(results.checks).filter((c) => c.status === 'FAIL').length;
  process.exit(results.error || failed ? 1 : 0);
}
