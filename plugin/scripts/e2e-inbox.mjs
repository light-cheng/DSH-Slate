// Live checks for a chat that waits for you (SPEC §6.3.3): AC-33 approval / question and the live
// half of AC-34 (resume after a forced kill; the recap after the page was hidden).
//
// 0.3.2 removed the sidebar page, and with it answering in place, the Resume button and the
// come-back banner. Checked now: Slate's icon says another chat waits, the ledger's strip opens
// it, DSH's own card takes the answer, and the icon lets go; resume by its endpoint only; the
// recap capsule over the icon.
//
// Isolation as in live-harness.mjs: temporary DSH_HOME / HOME, one temporary profile, 127.0.0.1
// on a random port, --no-open, headless Chromium, the model through the local recording proxy
// (E2E_FAKE_MODEL=1: scripted replies). Every approval and question is created here, by sessions
// this script starts.
//
// Usage: PLAYWRIGHT_ENTRY=… node scripts/e2e-inbox.mjs [report.json] [shots-dir]
// E2E_ONLY=recap: only the checks with that word in their name.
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
const results = { startedAt: new Date().toISOString(), model: MODEL, profileHashesBefore: hashRealProfiles(), checks: {} };
const save = () => writeFile(OUT, `${JSON.stringify(results, null, 2)}\n`);
const record = (id, ok, detail, evidence = {}) => {
  results.checks[id] = { status: ok ? 'PASS' : 'FAIL', detail, evidence };
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}: ${detail}`);
};
/** One check: `fn` returns [ok, detail, evidence]; a throw fails that check only. */
async function check(id, fn) {
  if (process.env.E2E_ONLY && !id.includes(process.env.E2E_ONLY)) return;
  try {
    record(id, ...(await fn()));
  } catch (error) {
    if (process.env.E2E_DEBUG_DIR) await api?.page.screenshot({ path: join(process.env.E2E_DEBUG_DIR, `${id.replace(/\W+/g, '-')}.png`) }).catch(() => {});
    record(id, false, `exception: ${String(error?.message || error).split('\n').slice(0, 4).join(' | ')}`);
  }
}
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
let api = null;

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
  api = await openPage(browser, srv, { locale: 'zh', colorScheme: 'light' });
  const ws = await api.createWorkspace(repo);
  const wsId = ws.workspaceId || ws.id;

  const snap0 = await api.snapshot();
  results.host = snap0.capabilities.hostVersion;
  record('host-version', /^\d+\.\d+\.\d+/.test(results.host || ''), `capabilities.hostVersion read by the Host in the real server process: ${JSON.stringify(results.host)}`);

  /** By the snapshot endpoint: the page has an event stream only while an open chat shows Slate's icon. */
  const waitFeed = (a, sid, predicate, timeoutMs = 60_000, stepMs = 250) => a.waitSession(sid, predicate, timeoutMs, stepMs);
  const rename = (sessionId, title) => api.invoke('session', 'rename', { request: { sessionId, title } });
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
  /** Open the "home" session. */
  const openHome = async (a) => {
    await a.page.reload({ waitUntil: 'networkidle' });
    await a.dismiss();
    await a.openSessionInTree('Inbox home');
    const current = await a.currentSessionId();
    if (current !== home) throw new Error(`expected the home session to be open, got ${current}`);
  };
  await openHome(api);

  const dockOf = (a, which) => a.page.locator(`.slate-dock-wrap[data-session-id="${home}"]${which}:visible`).first();
  /** Start a chat that will wait for the user; from home, the icon and the strip lead to it. */
  async function askFrom(a, title, state, prompt) {
    const sid = await a.newSession(wsId);
    await rename(sid, title);
    await a.prompt(sid, prompt);
    const seen = await waitFeed(a, sid, (s) => s?.state === state, 120_000, 300);
    if (seen.ms === null) throw new Error(`${title}: never reached ${state} (last state ${seen.session?.state})`);
    await dockOf(a, `[data-state="${state}"]`).waitFor({ timeout: 5000 });
    const icon = await a.page.locator('.slate-dock:visible').first().getAttribute('aria-label');
    if (SHOTS) await a.page.screenshot({ path: join(SHOTS, `${state}-${title.replace(/\W+/g, '-')}.png`) });
    await a.openLedger();
    const strip = await a.page.locator('[data-slate-session-jump]:visible').innerText({ timeout: 8000 });
    await a.page.locator('[data-slate-session-jump-btn]:visible').click();
    return { sid, icon, strip: strip.replace(/\s+/g, ' ') };
  }
  /** Back home, the icon no longer names the chat that waited. */
  async function lets(a, state) {
    await openHome(a);
    return dockOf(a, `:not([data-state="${state}"])`).waitFor({ timeout: 5000 }).then(() => true, () => false);
  }
  /** Click DSH's own button, then read `approval/decided` from the session's log once the turn is over. */
  async function decide(a, sid, button) {
    const t0 = Date.now();
    await a.page.getByRole('button', { name: button }).first().click({ timeout: 10_000 });
    const finalState = (await waitIdle(sid))?.state;
    const decided = (await logEvents(sid)).filter((e) => e.type === 'approval/decided').at(-1) || null;
    const at = evTime(decided);
    return { ms: at === null ? null : at - t0, outcome: decided?.data?.outcome || null, finalState };
  }
  const touch = (file) => `Run the shell command \`touch ../${file}\` (it is outside the workspace, so request approval to escalate), then reply with exactly: done.`;

  // ---- AC-33 allow once
  await check('AC-33 allow once', async () => {
    const a = await askFrom(api, 'Inbox approve', 'approval', touch('outside-allowed.txt'));
    const d = await decide(api, a.sid, /^(Allow once|允许一次)/);
    const touched = existsSync(join(run.dir, 'outside-allowed.txt'));
    const cleared = await lets(api, 'approval');
    return [d.outcome === 'allowed-once' && touched && cleared && a.strip.includes('Inbox approve'), `icon on another chat "${a.icon}"; strip "${a.strip}" opens it; DSH's Allow once → ${d.outcome}; the command ran (file created: ${touched}); session then ${d.finalState}; icon back to normal ${cleared}`, { ...a, decided: d }];
  });

  // ---- AC-33 reject (dark page, English)
  await check('AC-33 reject', async () => {
    const dark = await openPage(browser, srv, { locale: 'en', colorScheme: 'dark' });
    try {
      await openHome(dark);
      const a = await askFrom(dark, 'Inbox reject', 'approval', touch('outside-rejected.txt'));
      const d = await decide(dark, a.sid, /^(Reject|Deny|拒绝)/);
      const touched = existsSync(join(run.dir, 'outside-rejected.txt'));
      const cleared = await lets(dark, 'approval');
      return [d.outcome === 'rejected' && !touched && cleared, `icon "${a.icon}"; strip "${a.strip}"; DSH's Reject → ${d.outcome}; the command did not run (file created: ${touched}); session then ${d.finalState}; icon back to normal ${cleared}`, { ...a, decided: d, browserErrors: dark.errors.slice(0, 5) }];
    } finally {
      await dark.context.close().catch(() => {});
      await api.page.bringToFront();
    }
  });

  // ---- AC-33 single-choice question
  await check('AC-33 question', async () => {
    const t0 = Date.now();
    const a = await askFrom(api, 'Inbox question', 'question', 'Use the ask_user_question tool to ask me one question with id "color": "Which color?" with options Red and Blue. After I answer, reply with exactly the color I chose.');
    await api.page.getByText('Which color?', { exact: true }).last().waitFor({ timeout: 10_000 });
    await api.page.getByText('Blue', { exact: true }).last().click();
    const submit = api.page.getByRole('button', { name: /^(Submit|提交)$/ });
    if (await submit.isVisible().catch(() => false)) await submit.click();
    const after = await waitIdle(a.sid);
    const toolMsg = proxy.since(t0).filter((r) => r.body).flatMap((r) => r.body.messages || []).filter((m) => m.role === 'tool').map(textOf).find((x) => /Blue/.test(x)) || '';
    const cleared = await lets(api, 'question');
    return [/Blue/.test(toolMsg) && !/Red/.test(toolMsg) && cleared, `icon "${a.icon}"; strip "${a.strip}" opens DSH's question card; tool result ${toolMsg.slice(0, 120)}; session then ${after?.state}; icon back to normal ${cleared}`, { ...a, toolResult: toolMsg.slice(0, 300) }];
  });

  // ---- AC-34 resume after a forced kill (endpoint: its button went with the sidebar page)
  await check('AC-34 resume', async () => {
    const sid = await api.newSession(wsId);
    await rename(sid, 'Inbox killed');
    // A finished turn first: DSH does not list a chat again that is killed seconds after its creation.
    await api.prompt(sid, 'Reply with exactly: ready.');
    await waitIdle(sid);
    await sleep(5000);
    await api.prompt(sid, 'Run the shell command `sleep 120` and then reply with exactly: slept.');
    await waitFeed(api, sid, (s) => s?.state === 'running', 60_000, 300);
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000 && !(await logEvents(sid)).some((e) => e.type === 'tool/call')) await sleep(500);
    await sleep(1500);
    await api.context.close().catch(() => {});
    srv.child.kill('SIGKILL');
    await new Promise((r) => srv.child.once('exit', r));
    const killedAt = Date.now();
    srv = await startWeb(run, { profile: 'slate', port });
    procs.push(srv.child);
    api = await openPage(browser, srv, { locale: 'zh', colorScheme: 'light' });
    await openHome(api);
    // §2.7.2: interrupted 2 minutes after the last event, found by the next reconcile (60 s).
    const seen = await waitFeed(api, sid, (s) => s?.state === 'interrupted', 300_000, 1000);
    if (seen.ms === null) throw new Error(`killed session never read as interrupted (last state ${seen.session?.state})`);
    const afterKill = Math.round((Date.now() - killedAt) / 1000);
    const t1 = Date.now();
    const res = await api.slate('dispatchSession', { projectId: seen.session.projectId, targetSessionId: sid, resume: true, locale: 'zh' });
    const started = await waitFeed(api, sid, (s) => s?.state === 'running', 60_000, 300);
    await sleep(3000);
    const users = proxy.since(t1).filter((r) => r.body).flatMap((r) => (r.body.messages || []).filter((m) => m.role === 'user').map(textOf));
    const hasFixed = users.some((x) => x.includes(RESUME_ZH));
    await api.cancel(sid).catch(() => {});
    return [res.ok && res.value.sessionId === sid && hasFixed && started.ms !== null, `SIGKILL of the server mid-run → interrupted ${afterKill} s after the kill; resume → same session ran again (${started.ms} ms), its request carries the fixed text: ${hasFixed}`, { error: res.error?.code }];
  });

  // ---- AC-34 recap: away for three minutes or more, counted from this absence
  await check('AC-34 recap', async () => {
    const page = api.page;
    const capsule = page.locator('[data-slate-recap-capsule]');
    const setHidden = (hidden) =>
      page.evaluate((h) => {
        // Shown again = the browser's own values: a real reload must still report the page hidden.
        delete document.hidden;
        delete document.visibilityState;
        if (h) {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        }
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    // Move the recorded time back instead of waiting (the threshold is wall-clock).
    const earlier = (minutes) =>
      page.evaluate((m) => {
        const s = JSON.parse(localStorage.getItem('dsh-slate:recap-away'));
        s.lastSeen -= m * 60_000;
        localStorage.setItem('dsh-slate:recap-away', JSON.stringify(s));
      }, minutes);
    const away = async (minutes) => {
      await setHidden(true);
      await earlier(minutes);
      await setHidden(false);
    };
    const none = async () => (await sleep(1500), (await capsule.count()) === 0);
    const minutes = async () => {
      if (!(await capsule.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false))) return 0;
      return Number((await capsule.getAttribute('aria-label'))?.match(/^进度回顾 · 刚才离开 (\d+) 分钟$/)?.[1]);
    };
    const close = async () => {
      await page.locator('[data-slate-recap-close]').click();
      await capsule.waitFor({ state: 'detached', timeout: 3000 });
    };
    const got = {};
    // Reloaded half an hour ago, then two minutes away, then four.
    await openHome(api);
    got.reloadAlone = await none();
    await earlier(30);
    await away(2);
    got.twoMinutes = await none();
    await earlier(30);
    await away(4);
    got.fourMinutes = await minutes();
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'recap.png') });
    await capsule.click();
    await page.locator('[data-slate-recap-open-panel]').click({ timeout: 5000 });
    got.opensLedger = await page.locator('[data-slate-overlay]:visible').waitFor({ timeout: 5000 }).then(() => true, () => false);
    await api.closeLedger();
    // The page left, and opened again half an hour later.
    await page.addInitScript(() => {
      const m = Number(sessionStorage.getItem('e2e-earlier'));
      const s = JSON.parse(localStorage.getItem('dsh-slate:recap-away') || 'null');
      if (!m || !s) return;
      sessionStorage.removeItem('e2e-earlier');
      s.lastSeen -= m * 60_000;
      localStorage.setItem('dsh-slate:recap-away', JSON.stringify(s));
    });
    await page.evaluate(() => sessionStorage.setItem('e2e-earlier', '31'));
    await openHome(api);
    got.openedAgain = await minutes();
    await close();
    // A second window stays on screen: not away.
    const other = await api.context.newPage();
    await other.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await other.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('dsh-slate:recap-away'))?.windows || {}).length === 2, null, { timeout: 15_000 });
    await away(31);
    got.otherWindowInUse = await none();
    await other.close();
    const ok = got.reloadAlone && got.twoMinutes && got.fourMinutes === 4 && got.opensLedger && got.openedAgain === 31 && got.otherWindowInUse;
    return [ok, `after a reload: nothing ${got.reloadAlone}; 2 min away nothing ${got.twoMinutes}; 4 min away "${got.fourMinutes} 分钟", opens the ledger ${got.opensLedger}; page opened again after 31 min "${got.openedAgain} 分钟", × closes it; 31 min with another window on screen nothing ${got.otherWindowInUse}`, got];
  });

  results.browserErrors = api.errors.slice(0, 10);
  await save();
} catch (error) {
  results.error = String(error?.stack || error).slice(0, 3000);
  console.log('ERROR', error);
  process.exitCode = 1;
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
  if (Object.values(results.checks).some((c) => c.status !== 'PASS')) process.exitCode = 1;
  console.log('saved', OUT, 'profiles unchanged:', results.profilesUnchanged, 'run dir removed:', results.runDirRemoved);
}
