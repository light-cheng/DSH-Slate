// Isolated DSH live check, M10 × M8 (AC-18 Host half, SPEC §4.9.3 hot settings): changing the
// reminder settings on the settings page changes what the reminder engine does at once, in the
// same Host process, without a restart.
//
//   Each session runs `npm test` (passes), then edits a file and runs only a lint: a stale check
//   (§2.11.1) at the default level.
//   1. Settings page: "Remind the model" off → Save. Session A → no reminder, no Slate text in
//      any model request, empty reminder log.
//   2. Switch back on (Light, the default) → Save. Session B → one stale (or gap) reminder.
//   3. Custom: "Changed after testing" and "Changed, not tested" off → Save. Session C does the same → none.
//   4. Restore defaults.
// The server process id is checked to be the same from start to end (no restart).
// The model's own behaviour is random: a turn where the model did not write the file is
// retried once, and only what Slate controls is asserted.
// Isolation: temporary DSH_HOME + HOME (live-harness), 127.0.0.1 random port, --no-open, the
// user's ~/.dsh profiles hashed before and after. Model: Magpie gateway (live-harness MODEL).
// Usage:
//   PLAYWRIGHT_ENTRY=<playwright/index.mjs> node scripts/e2e-remind-hot.mjs [out.json]
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as H from './live-harness.mjs';

const { createRun, removeRun, startModelProxy, profilePatch, makeProfile, packSlate, startWeb, stopProc, makeRepo, launchBrowser, openPage, hashRealProfiles, sleep, HELPER_DIR, MODEL } = H;
const OUT = process.argv[2] || join(process.cwd(), 'e2e-remind-hot-report.json');
const DECL = /\[Slate auto-reminder, not from the user\]|【Slate 自动提醒，不是用户发的】/;
const results = { startedAt: new Date().toISOString(), model: MODEL, host: 'DSH 0.2.2-rc.5', profileHashesBefore: hashRealProfiles(), checks: {} };
const save = () => writeFile(OUT, `${JSON.stringify(results, null, 2)}\n`);
const record = (id, ok, detail, evidence = {}) => {
  results.checks[id] = { status: ok ? 'PASS' : 'FAIL', detail, evidence };
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}: ${detail}`);
};
const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text || '').join('\n') : '');

const run = await createRun('slate-m10-remind-hot');
let browser = null;
let srv = null;
let proxy = null;

async function waitTurnEnd(api, sessionId, { timeoutMs = 180_000, minMs = 1500 } = {}) {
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

try {
  proxy = await startModelProxy();
  const slateTgz = packSlate(run.dir);
  const repo = join(run.dir, 'hot-app');
  await makeRepo(repo, {
    tests: { 'a.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from '../src/a.js';\ntest('a', () => assert.equal(a, 1));\n" },
    files: {
      'src/a.js': 'export const a = 1;\n',
      'package.json': `${JSON.stringify({ name: 'hot-app', private: true, type: 'module', scripts: { test: 'node --test', lint: 'node --check src/a.js' } }, null, 2)}\n`,
    },
  });
  await makeProfile(run, { name: 'slate', base: 'web', packages: [slateTgz, `link:${HELPER_DIR}`], patch: profilePatch({ proxyPort: proxy.port }) });
  browser = await launchBrowser();
  srv = await startWeb(run, { profile: 'slate' });
  const pid = srv.child.pid;
  const api = await openPage(browser, srv, { locale: 'en' });
  const ws = await api.createWorkspace(repo);
  const wsId = ws.workspaceId || ws.id;

  // The settings page in its own tab (the API tab's relative RPC URLs stay on the root page).
  const sp = await (async () => {
    const tab = await openPage(browser, srv, { locale: 'en', height: 2400 });
    await tab.page.getByText('Plugins').first().click();
    await tab.page.waitForTimeout(600);
    await tab.page.getByText(/slate/i).first().click();
    const root = tab.page.locator('[data-slate-settings]');
    await root.locator('.slate-step').first().waitFor({ timeout: 15_000 });
    return root;
  })();
  const saveAndWait = async (label, predicate) => {
    const t0 = Date.now();
    await sp.locator('[data-slate-save]').click();
    while (Date.now() - t0 < 3000) {
      const s = (await api.snapshot()).settings;
      if (predicate(s.remind)) return Date.now() - t0;
      await sleep(25);
    }
    throw new Error(`${label}: settings.remind never matched: ${JSON.stringify((await api.snapshot()).settings.remind)}`);
  };

  const editTurn = (name) => `Use the write tool to create the file src/${name}.js containing \`export const ${name} = 1;\`, then run the shell command \`npm run lint\`, then reply with exactly: done. Do not run npm test.`;
  /** One session doing the "edit, lint only" turn; retried once when the model skipped the write. */
  async function scenario(label) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const name = `${label}${attempt}`;
      const sid = await api.newSession(wsId);
      const t0 = Date.now();
      await api.prompt(sid, 'Run the shell command `npm test` and then reply with exactly: ok.');
      await waitTurnEnd(api, sid);
      await api.prompt(sid, editTurn(name));
      await waitTurnEnd(api, sid);
      await sleep(4000); // turn-end judgement and the queued delivery record
      const wrote = existsSync(join(repo, 'src', `${name}.js`));
      const reqs = proxy.since(t0).filter((r) => r.tools?.length > 0);
      const session = await api.session(sid);
      const snap = await api.snapshot();
      const log = snap.projects.flatMap((p) => p.reminderLog || []).filter((e) => e.sessionId === sid);
      const slateText = reqs.some((r) => DECL.test(String(r.lastUser || '')) || (r.body?.messages || []).some((m) => DECL.test(textOf(m))));
      if (wrote || attempt === 2) return { sid, wrote, attempt, requests: reqs.length, reminder: session?.reminder || null, log: log.map((e) => ({ kind: e.kind, delivery: e.delivery })), slateText };
    }
    return null;
  }

  // 1. Switch off.
  await sp.getByRole('switch', { name: 'Remind the model' }).click();
  const offMs = await saveAndWait('switch off', (r) => r?.enabled === false && r.level === 'off');
  const a = await scenario('offa');
  record('hot off', a.wrote && !a.reminder && a.log.length === 0 && !a.slateText, `saved → settings.remind off in ${offMs} ms; session A wrote the file: ${a.wrote} (try ${a.attempt}); reminder: ${a.reminder ? `${a.reminder.kind}/${a.reminder.delivery}` : 'none'}; log entries: ${a.log.length}; Slate text in ${a.requests} model requests: ${a.slateText}`, a);
  await save();

  // 2. Back on (Light).
  await sp.getByRole('switch', { name: 'Remind the model' }).click();
  const onMs = await saveAndWait('switch on', (r) => r?.enabled === true && r.level === 'standard' && r.types.gap && r.types.stale);
  const b = await scenario('onb');
  record('hot on', b.wrote && ['stale', 'gap'].includes(b.reminder?.kind) && b.log.length === 1, `saved → settings.remind standard in ${onMs} ms; session B wrote the file: ${b.wrote} (try ${b.attempt}); reminder: ${b.reminder ? `${b.reminder.kind}/${b.reminder.delivery}` : 'none'}; log entries: ${b.log.length}`, b);
  await save();

  // 3. Custom: the two kinds this turn can trigger, off.
  await sp.locator('[data-slate-custom-toggle]').click();
  await sp.getByRole('switch', { name: 'Changed after testing' }).click();
  await sp.getByRole('switch', { name: 'Changed, not tested' }).click();
  const customMs = await saveAndWait('custom', (r) => r?.custom === true && r.types.gap === false && r.types.stale === false && r.types.loop === true);
  const c = await scenario('customc');
  record('hot custom', c.wrote && !c.reminder && c.log.length === 0, `saved → settings.remind custom (stale, gap off) in ${customMs} ms; session C wrote the file: ${c.wrote} (try ${c.attempt}); reminder: ${c.reminder ? `${c.reminder.kind}/${c.reminder.delivery}` : 'none'}; log entries: ${c.log.length}`, c);
  await save();

  // 4. Restore defaults; same process all along.
  const reset = sp.locator('[data-slate-reset]');
  await reset.click();
  await reset.click();
  const t4 = Date.now();
  let back = false;
  while (Date.now() - t4 < 3000 && !back) {
    const r = (await api.snapshot()).settings.remind;
    back = r.enabled && r.level === 'standard' && !r.custom;
    if (!back) await sleep(25);
  }
  record('no restart', back && srv.child.exitCode === null && srv.child.pid === pid, `restore defaults reached the Host: ${back}; server pid unchanged and alive: ${srv.child.exitCode === null && srv.child.pid === pid}`);
  results.browserErrors = [...api.errors].filter((e) => /slate/i.test(e));
} catch (error) {
  results.error = String(error?.stack || error).slice(0, 3000);
  console.log('ERROR', error);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await stopProc(srv.child).catch(() => {});
  // The recording proxy keeps the event loop alive; close it so the script exits.
  if (proxy) await proxy.close().catch(() => {});
  results.profileHashesAfter = hashRealProfiles();
  results.profilesUnchanged = JSON.stringify(results.profileHashesBefore) === JSON.stringify(results.profileHashesAfter);
  results.runDirRemoved = await removeRun(run);
  results.finishedAt = new Date().toISOString();
  await save();
  console.log('saved', OUT, 'profiles unchanged:', results.profilesUnchanged, 'run dir removed:', results.runDirRemoved);
  const failed = Object.values(results.checks).some((c) => c.status !== 'PASS') || results.error || !results.profilesUnchanged;
  process.exitCode = failed ? 1 : 0;
}
