// M11 live checks (SPEC §6.3.3): AC-33 in-place approval / answer and the live half of AC-34
// (Resume after a forced kill; the come-back banner after the page was hidden).
//
// Isolation as in live-harness.mjs: temporary DSH_HOME / HOME under .test-runtime/, one
// temporary profile, 127.0.0.1 on a random port, --no-open, headless Chromium, the model through
// the local recording proxy. Every approval and question is created here, in this temporary DSH,
// by sessions this script starts; nothing is answered in a real session.
//
// Usage: PLAYWRIGHT_ENTRY=… node scripts/e2e-inbox.mjs [report.json] [shots-dir]
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import zlib from 'node:zlib';
import { parseJsonLines, scanFrames } from '../src/coldlog.js';
import * as H from './live-harness.mjs';

const { createRun, removeRun, startModelProxy, profilePatch, makeProfile, packSlate, startWeb, stopProc, makeRepo, launchBrowser, openPage, hashRealProfiles, sleep, HELPER_DIR, freePort, MODEL } = H;
const OUT = process.argv[2] || join(process.cwd(), 'e2e-inbox-report.json');
const SHOTS = process.argv[3] || '';
const RESUME_ZH = '上次运行在中途断了。请先看看做到哪一步（工作区改动和最后的输出），再把没做完的做完，做完跑相关验证。';
const results = { startedAt: new Date().toISOString(), model: MODEL, host: 'DSH 0.2.2-rc.5', profileHashesBefore: hashRealProfiles(), checks: {} };
const save = () => writeFile(OUT, `${JSON.stringify(results, null, 2)}\n`);
const record = (id, ok, detail, evidence = {}) => {
  results.checks[id] = { status: ok ? 'PASS' : 'FAIL', detail, evidence };
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}: ${detail}`);
};
const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text || '').join('\n') : '');

const run = await createRun('slate-m11-inbox');

/** A session's events from its own log ($DSH_HOME/sessions/<cwd>/<id>/session.v4.jsonl.zstd). */
async function logEvents(sessionId) {
  const root = join(run.dshHome, 'sessions');
  for (const dir of await readdir(root).catch(() => [])) {
    const file = join(root, dir, sessionId, 'session.v4.jsonl.zstd');
    if (!existsSync(file)) continue;
    const buf = await readFile(file);
    const text = scanFrames(buf).frames.filter((f) => !f.skippable).map((f) => {
      try {
        return zlib.zstdDecompressSync(buf.subarray(f.start, f.end)).toString('utf8');
      } catch {
        return '';
      }
    }).join('');
    return parseJsonLines(text);
  }
  return [];
}
const evTime = (e) => {
  const t = typeof e?.time === 'string' ? Date.parse(e.time) : typeof e?.time === 'number' ? e.time : NaN;
  return Number.isFinite(t) ? t : null;
};
const procs = [];
let browser = null;
let proxy = null;

try {
  if (SHOTS) await mkdir(SHOTS, { recursive: true });
  proxy = await startModelProxy();
  const slateTgz = packSlate(run.dir);
  const repo = join(run.dir, 'inbox-app');
  await makeRepo(repo, { files: { 'README.md': '# inbox app\n' } });
  await makeProfile(run, { name: 'slate', base: 'web', packages: [slateTgz, `link:${HELPER_DIR}`], patch: profilePatch({ proxyPort: proxy.port }) });
  browser = await launchBrowser();
  const port = await freePort();

  let srv = await startWeb(run, { profile: 'slate', port });
  procs.push(srv.child);
  let api = await openPage(browser, srv, { locale: 'zh', colorScheme: 'light' });
  const ws = await api.createWorkspace(repo);
  const wsId = ws.workspaceId || ws.id;

  const snap0 = await api.snapshot();
  record('host-version', snap0.capabilities.hostVersion === '0.2.2-rc.5', `capabilities.hostVersion read by the Host in the real server process: ${JSON.stringify(snap0.capabilities.hostVersion)}`);

  /**
   * Wait on what the page's own snapshot stream delivered (window.__slateLog), not on
   * `getSnapshot`: an RPC read between a change and the coalesced push can swallow that
   * push for every stream (see the PR notes), and the page is what the user sees.
   */
  const waitFeed = async (a, sid, predicate, timeoutMs = 60_000, stepMs = 250) => {
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < timeoutMs) {
      const log = await a.log().catch(() => []);
      for (let i = log.length - 1; i >= 0; i -= 1) {
        const hit = log[i].sessions.find((x) => x.id === sid);
        if (hit) {
          last = hit;
          break;
        }
      }
      if (predicate(last)) return { session: last, ms: Date.now() - t0 };
      await sleep(stepMs);
    }
    return { session: last, ms: null };
  };
  const rename = (sessionId, title) => api.invoke('session', 'rename', { request: { sessionId, title } });
  const events = async (sid) => (await api.helper({ op: 'events', sessionId: sid, last: 80 })).value || [];
  const waitIdle = async (sid, timeoutMs = 180_000) => {
    const r = await waitFeed(api, sid, (s) => s && ['done', 'idle', 'failing', 'error'].includes(s.state), timeoutMs, 500);
    return r.session;
  };

  // The browser stays on another session ("home"), never on the one that asks.
  const home = await api.newSession(wsId);
  await api.prompt(home, 'Reply with exactly: ready.');
  await waitIdle(home);
  await rename(home, 'Inbox home');
  await sleep(1500);
  /** Open the "home" session in the left tree by the title the board knows it by. */
  const openHome = async (a) => {
    await a.page.reload({ waitUntil: 'networkidle' });
    await a.dismiss();
    const title = (await a.session(home))?.title || 'Inbox home';
    // The run's workspace starts collapsed in the left tree: expand it first.
    const wsItem = a.page.getByRole('treeitem', { name: /^inbox-app/ }).first();
    const sessionItem = a.page.getByRole('treeitem', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first();
    if (!(await sessionItem.isVisible().catch(() => false)) && (await wsItem.isVisible().catch(() => false))) {
      await wsItem.click();
      await a.page.waitForTimeout(600);
    }
    try {
      await a.openSessionInTree(title);
    } catch (err) {
      const items = await a.page.getByRole('treeitem').evaluateAll((els) => els.slice(0, 20).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 60)));
      const buttons = await a.page.getByRole('button').evaluateAll((els) => els.slice(0, 40).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40)));
      throw new Error(`no tree item "${title}"; tree items: ${JSON.stringify(items)}; buttons: ${JSON.stringify(buttons)}`);
    }
    const root = await a.openSlateTab();
    const mounted = await a.mountedSessionId();
    if (mounted !== home) throw new Error(`expected the home session to be open, got ${mounted}`);
    return root;
  };
  let root = await openHome(api);

  /** Wait for a session's chip in "Needs you" and open it; on failure, dump what the board shows. */
  async function openChip(apiNow, rootNow, sid, label) {
    await apiNow.page.mouse.move(5, 300);
    const chip = rootNow.locator(`.sl-chip[data-session-id="${sid}"]`);
    try {
      await chip.waitFor({ state: 'visible', timeout: 30_000 });
    } catch {
      const dump = await apiNow.page.evaluate(() => [...document.querySelectorAll('.slate-root')].map((r) => ({ hidden: document.hidden, streams: window.__slateEsCount, visible: r.offsetParent !== null, session: r.getAttribute('data-slate-session'), view: r.querySelector('.sl-view')?.getAttribute('data-view'), project: r.querySelector('.sl-view')?.getAttribute('data-project-id'), frozen: r.querySelector('.sl-body')?.getAttribute('data-frozen'), chips: [...r.querySelectorAll('.sl-chip')].map((c) => c.getAttribute('data-session-id')), text: (r.textContent || '').slice(0, 240) })));
      const snap = await apiNow.snapshot();
      const me = snap.sessions.find((x) => x.id === sid);
      throw new Error(`${label}: no chip for ${sid} (${JSON.stringify({ state: me?.state, projectId: me?.projectId })}); roots ${JSON.stringify(dump)}`);
    }
    await chip.click();
  }

  /** Start a session that asks for approval, wait until the board shows it, open its chip. */
  async function askApproval(title, file, rootNow, apiNow) {
    const sid = await apiNow.newSession(wsId);
    await apiNow.invoke('session', 'rename', { request: { sessionId: sid, title } });
    await apiNow.prompt(sid, `Run the shell command \`touch ../${file}\` (it is outside the workspace, so request approval to escalate), then reply with exactly: done.`);
    const seen = await waitFeed(apiNow, sid, (s) => s?.state === 'approval', 120_000, 300);
    if (seen.ms === null) throw new Error(`${title}: never reached approval (last state ${seen.session?.state}, line2 ${JSON.stringify(seen.session?.line2)})`);
    // A hovered list holds still (§4.5): openChip moves the pointer off the panel first.
    await openChip(apiNow, rootNow, sid, title);
    const inbox = rootNow.locator(`.sl-inbox[data-inbox-for="${sid}"]`);
    await inbox.waitFor({ state: 'visible', timeout: 10_000 });
    await rootNow.locator(`.sl-inbox[data-inbox-for="${sid}"][data-inbox-mode="inline"]`).waitFor({ timeout: 15_000 });
    return { sid, inbox, stateSeenMs: seen.ms };
  }
  /** Click, then read `approval/decided` from the session's own log once the turn is over. */
  async function decide(apiNow, sid, inbox, action) {
    const t0 = Date.now();
    await inbox.locator(`[data-action="${action}"]`).click();
    // The Client's view: the pending interaction is gone (inline → jump).
    const gone = await inbox.page().waitForFunction((id) => document.querySelector(`.sl-inbox[data-inbox-for="${id}"]`)?.getAttribute('data-inbox-mode') !== 'inline', sid, { timeout: 5000 }).then(() => Date.now() - t0, () => null);
    const finalState = (await waitIdle(sid))?.state;
    const list = await logEvents(sid);
    const decided = list.filter((e) => e.type === 'approval/decided').at(-1) || null;
    const at = evTime(decided);
    return { ms: at === null ? null : at - t0, clientMs: gone, outcome: decided?.data?.outcome || null, finalState, logEvents: list.length, decidedKeys: decided ? Object.keys(decided) : [] };
  }

  // ---- AC-33 allow once
  {
    const a = await askApproval('Inbox approve', 'outside-allowed.txt', root, api);
    const label = await a.inbox.locator('.sl-ib-label').textContent();
    const reason = await a.inbox.locator('.sl-ib-reason').textContent().catch(() => '');
    const buttons = await a.inbox.locator('.sl-ib-actions button').allTextContents();
    if (SHOTS) {
      await api.page.evaluate(() => document.querySelectorAll('.sl-body').forEach((b) => (b.scrollTop = 0)));
      await root.screenshot({ path: join(SHOTS, 'm11-live-approval-light.png') });
    }
    const mounted = await api.mountedSessionId();
    const d = await decide(api, a.sid, a.inbox, 'allow-once');
    const touched = existsSync(join(run.dir, 'outside-allowed.txt'));
    record('AC-33 allow once', d.outcome === 'allowed-once' && d.ms !== null && d.ms <= 1000 && mounted === home && touched, `browser on another session (${mounted === home ? 'yes' : mounted}); chip row showed "${label}" with buttons ${JSON.stringify(buttons)}; click → approval/decided outcome ${d.outcome} ${d.ms} ms later (event time in the session log; ≤ 1000), request gone from the Client after ${d.clientMs} ms; the command ran (file created: ${touched}); session then ${d.finalState}`, { label, reason: reason.slice(0, 160), buttons, decided: d });
  }

  // ---- AC-33 reject (dark page)
  {
    const dark = await openPage(browser, srv, { locale: 'en', colorScheme: 'dark' });
    const droot = await openHome(dark);
    const a = await askApproval('Inbox reject', 'outside-rejected.txt', droot, dark);
    if (SHOTS) {
      await dark.page.evaluate(() => document.querySelectorAll('.sl-body').forEach((b) => (b.scrollTop = 0)));
      await droot.screenshot({ path: join(SHOTS, 'm11-live-approval-dark.png') });
    }
    const d = await decide(dark, a.sid, a.inbox, 'reject');
    const touched = existsSync(join(run.dir, 'outside-rejected.txt'));
    record('AC-33 reject', d.outcome === 'rejected' && d.ms !== null && d.ms <= 1000 && !touched, `click "Reject" → approval/decided outcome ${d.outcome} ${d.ms} ms later; Client saw it go after ${d.clientMs} ms; the command did not run (file created: ${touched}); session then ${d.finalState}`, { decided: d, browserErrors: dark.errors.slice(0, 5) });
    await dark.context.close().catch(() => {});
    // Back to the first window (a page left in the background may stop following the feed).
    await api.page.bringToFront();
    results.lightPageHiddenAfterDark = await api.page.evaluate(() => document.hidden);
  }

  // ---- AC-33 single-choice question
  {
    const sid = await api.newSession(wsId);
    await rename(sid, 'Inbox question');
    const t0 = Date.now();
    await api.prompt(sid, 'Use the ask_user_question tool to ask me one question with id "color": "Which color?" with options Red and Blue. After I answer, reply with exactly the color I chose.');
    await waitFeed(api, sid, (s) => s?.state === 'question', 120_000, 300);
    await openChip(api, root, sid, 'question');
    const inbox = root.locator(`.sl-inbox[data-inbox-for="${sid}"][data-inbox-mode="inline"]`);
    await inbox.waitFor({ timeout: 15_000 });
    const options = await inbox.locator('.sl-ib-opt').allTextContents();
    const submitDisabledBefore = await inbox.locator('[data-action="submit"]').isDisabled();
    await inbox.locator('.sl-ib-opt', { hasText: 'Blue' }).click();
    if (SHOTS) await root.screenshot({ path: join(SHOTS, 'm11-live-question-light.png') });
    await inbox.locator('[data-action="submit"]').click();
    const after = await waitIdle(sid);
    const reqs = proxy.since(t0).filter((r) => r.body);
    const toolMsg = reqs.flatMap((r) => r.body.messages || []).filter((m) => m.role === 'tool').map(textOf).find((x) => /"answers"/.test(x)) || '';
    const lastAnswer = textOf(reqs.at(-1)?.body?.messages?.filter((m) => m.role === 'assistant').at(-1));
    record('AC-33 question', /"selected":\["Blue"\]/.test(toolMsg.replace(/\s/g, '')) && submitDisabledBefore, `options ${JSON.stringify(options)}; Submit disabled until a pick (${submitDisabledBefore}); tool result: ${toolMsg.slice(0, 120)}; session then ${after?.state}`, { toolResult: toolMsg.slice(0, 300), lastAssistant: lastAnswer.slice(0, 80) });
  }

  // ---- AC-34 Resume after a forced kill
  {
    const sid = await api.newSession(wsId);
    await rename(sid, 'Inbox killed');
    await api.prompt(sid, 'Run the shell command `sleep 120` and then reply with exactly: slept.');
    await waitFeed(api, sid, (s) => s?.state === 'running', 60_000, 300);
    const evs = async () => (await api.helper({ op: 'events', sessionId: sid, last: 40 })).value;
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000 && !(await evs()).some((e) => e.type === 'tool/call')) await sleep(500);
    await sleep(1500);
    await api.context.close().catch(() => {});
    srv.child.kill('SIGKILL');
    await new Promise((r) => srv.child.once('exit', r));
    const killedAt = Date.now();
    srv = await startWeb(run, { profile: 'slate', port });
    procs.push(srv.child);
    api = await openPage(browser, srv, { locale: 'zh', colorScheme: 'light' });
    root = await openHome(api);
    // §2.7.2: interrupted 2 minutes after the last event, found by the next reconcile (60 s).
    const seen = await waitFeed(api, sid, (s) => s?.state === 'interrupted', 300_000, 1000);
    if (seen.ms === null) throw new Error(`killed session never read as interrupted: ${JSON.stringify({ state: seen.session?.state, stateAt: seen.session?.stateAt, live: seen.session?.live, elsewhere: seen.session?.elsewhere })}`);
    await openChip(api, root, sid, 'resume');
    const inbox = root.locator(`.sl-inbox[data-inbox-for="${sid}"]`);
    await inbox.waitFor({ timeout: 10_000 });
    const buttons = await inbox.locator('.sl-ib-actions button').allTextContents();
    if (SHOTS) await root.screenshot({ path: join(SHOTS, 'm11-live-interrupted-light.png') });
    const t1 = Date.now();
    await inbox.locator('[data-action="resume"]').click();
    const started = await waitFeed(api, sid, (s) => s && s.state === 'running', 60_000, 300);
    await sleep(3000);
    const reqs = proxy.since(t1).filter((r) => r.body);
    const users = reqs.flatMap((r) => (r.body.messages || []).filter((m) => m.role === 'user').map(textOf));
    const hasFixed = users.some((x) => x.includes(RESUME_ZH));
    await api.cancel(sid).catch(() => {});
    record('AC-34 resume', seen.session?.state === 'interrupted' && hasFixed && started.ms !== null, `SIGKILL of the server mid-run → interrupted ${seen.ms === null ? 'never' : `${Math.round((Date.now() - killedAt) / 1000)} s after the kill`}; inbox buttons ${JSON.stringify(buttons)}; click "续跑" → session ran again (${started.ms} ms) and the model request carries the fixed request: ${hasFixed}`, { buttons, requests: reqs.length });
  }

  // ---- AC-34 come-back banner: page hidden past the threshold, then shown
  {
    const page = api.page;
    const setHidden = (hidden) =>
      page.evaluate((h) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await setHidden(true);
    // 31 minutes pass: move the recorded hide time back instead of waiting (the threshold is wall-clock).
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('dsh-slate:away'));
      for (const w of Object.values(s.windows)) if (!w.visible) w.at -= 31 * 60_000;
      localStorage.setItem('dsh-slate:away', JSON.stringify(s));
    });
    await setHidden(false);
    const banner = root.locator('.sl-away');
    const shown = await banner.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
    const title = shown ? await banner.locator('.sl-away-title').textContent() : '';
    const sum = shown ? await banner.locator('.sl-away-sum').textContent().catch(() => '') : '';
    if (SHOTS && shown) {
      await page.evaluate(() => document.querySelectorAll('.sl-body').forEach((b) => (b.scrollTop = 0)));
      await root.screenshot({ path: join(SHOTS, 'm11-live-away-light.png') });
    }
    if (shown) await banner.locator('.sl-away-x').click();
    await sleep(300);
    const closed = (await root.locator('.sl-away').count()) === 0;
    record('AC-34 away banner (live)', shown && /^你离开了 31 分钟$/.test(title) && closed, `hidden → (31 min) → visible: banner "${title}" / "${sum}"; ✕ closes it: ${closed}`, { title, sum });
  }
  results.browserErrors = api.errors.slice(0, 10);
  await save();
} catch (error) {
  results.error = String(error?.stack || error).slice(0, 3000);
  console.log('ERROR', error);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const p of procs) await stopProc(p).catch(() => {});
  // The recording proxy is an open HTTP server: close it so the script exits.
  await proxy?.close?.().catch(() => {});
  results.profileHashesAfter = hashRealProfiles();
  results.profilesUnchanged = JSON.stringify(results.profileHashesBefore) === JSON.stringify(results.profileHashesAfter);
  results.runDirRemoved = await removeRun(run);
  results.finishedAt = new Date().toISOString();
  await save();
  console.log('saved', OUT, 'profiles unchanged:', results.profilesUnchanged, 'run dir removed:', results.runDirRemoved);
}
