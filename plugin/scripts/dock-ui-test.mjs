// M4 live check on an isolated DSH (SPEC §4.8–§4.10, AC-17 / AC-18 runtime parts,
// X10 / X11 runtime halves). 0 Token: the only model is a dummy provider at
// 127.0.0.1:1, used once to create a session so a composer (and its dock) exists.
//
// - New temporary DSH_HOME under .test-runtime/ with a `web` profile; the plugin is
//   installed from `npm pack` plus @deepseek-ai/schemastery (as in a real profile).
// - Hot settings: Save on the settings page must reach the Host's snapshot settings
//   within 1 s, without a restart (refreshSeconds is what M2's timers read).
// - Dock scenarios use the fixture snapshot through a stand-in EventSource for
//   `api/dsh-slate/events` only; everything else is the real Host.
// - Screenshots (Mem0 / Strata stand-ins beside the Slate dock) go to M4_SHOTS_DIR.
// - Cleanup: stops the server, deletes the runtime, and checks that
//   ~/.dsh/profiles/{desktop,web}/package.json are unchanged (SHA-256).
//
// Usage: node scripts/dock-ui-test.mjs   (KEEP_RUNTIME=1 keeps the temp folder)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..');
const DSH_BIN = '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';
const PLAYWRIGHT_ENTRY = process.env.PLAYWRIGHT_ENTRY || '/Users/light/.npm/_npx/41b79885fbdb2a18/node_modules/playwright/index.mjs';
const SHOTS_DIR = process.env.M4_SHOTS_DIR || join(REPO_ROOT, 'test-results', 'm4-shots');
const RUN_DIR = join(REPO_ROOT, '.test-runtime', `m4-dock-${Date.now().toString(36)}`);
const DSH_HOME = join(RUN_DIR, 'dsh-home');
const PROFILE_DIR = join(DSH_HOME, 'profiles', 'web');
const fixture = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'test', 'fixtures', 'snapshot-v3.json'), 'utf8'));
const results = [];
const note = (label, detail = '') => {
  results.push(`${label}${detail ? ` — ${detail}` : ''}`);
  console.log(`[m4-live] ✔ ${label}${detail ? ` — ${detail}` : ''}`);
};

const chromiumPath = [
  join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium_headless_shell-1234', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => existsSync(p));

function hashRealProfiles() {
  return ['desktop', 'web'].map((name) => {
    const file = join(homedir(), '.dsh', 'profiles', name, 'package.json');
    return [name, existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing'];
  });
}

const PATCH = `- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: "2026-09-28.1"
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      local-dummy:
        displayName: Local Dummy
        apiKeyEnv: DSH_DUMMY_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:1/v1
        models:
          - id: dummy-model
            name: Dummy Model
            contextWindow: 128000
            maxTokens: 4096
            input: [text]
- id: agent-default-model
  config:
    provider: local-dummy
    model: "dummy-model"
`;

function startServer() {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(DSH_BIN, ['--profile', 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
      cwd: RUN_DIR,
      env: { ...process.env, DSH_HOME, DSH_DUMMY_KEY: 'dummy-unused' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => rejectPromise(new Error(`server start timeout\n${output}`)), 60_000);
    const onData = (chunk) => {
      output += chunk.toString();
      const m = output.match(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\S*)/);
      if (m) {
        clearTimeout(timer);
        setTimeout(() => resolvePromise({ child, url: m[1], output: () => output }), 500);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => rejectPromise(new Error(`server exited (${code})\n${output}`)));
  });
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const t = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      done();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(t);
      done();
    });
    try { child.kill('SIGTERM'); } catch {}
  });
}

// Stand-in EventSource for the Slate stream only (window.__slateEmit / __slateFail).
const FAKE_SSE = `(() => {
  const Orig = window.EventSource;
  class FakeES extends EventTarget {
    constructor(url) {
      super();
      this.url = url; this.readyState = 0; window.__slateES = this;
      setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); if (window.__slatePending) this.emit(window.__slatePending); }, 0);
    }
    emit(snap) { if (this.readyState === 1) this.dispatchEvent(new MessageEvent('snapshot', { data: JSON.stringify(snap) })); }
    fail() { this.readyState = 2; this.dispatchEvent(new Event('error')); }
    close() { this.readyState = 2; }
  }
  const Wrapped = function (url, opts) { return String(url).includes('api/dsh-slate/events') ? new FakeES(url) : new Orig(url, opts); };
  Wrapped.prototype = Orig.prototype; Wrapped.CONNECTING = 0; Wrapped.OPEN = 1; Wrapped.CLOSED = 2;
  window.EventSource = Wrapped;
  window.__slateEmit = (snap) => { window.__slatePending = snap; window.__slateES && window.__slateES.emit(snap); };
  window.__slateFail = () => window.__slateES && window.__slateES.fail();
})();`;

// Mem0 / Strata stand-ins: same chip rules as their docks (.mem0-dock / .strata-dock), static glyphs.
const MOCK_CSS = `.m4-mock{display:inline-flex;align-items:center;gap:5px;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:1.5;padding:0 2px;white-space:nowrap;max-width:100%}
.m4-mock svg{width:18px;height:18px;flex:none;color:var(--dsw-alias-label-primary)}`;
const MEM0_GLYPH = '<svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><circle cx="16" cy="16" r="9" opacity=".25"/><circle cx="16" cy="16" r="5.5" opacity=".6"/><circle cx="16" cy="16" r="2.4"/></svg>';
const STRATA_GLYPH = '<svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><ellipse cx="16" cy="8.6" rx="10.6" ry="2.9" opacity=".3"/><ellipse cx="16" cy="13.7" rx="7.8" ry="2.2" opacity=".55"/><ellipse cx="16" cy="17.9" rx="5.1" ry="1.5" opacity=".8"/><ellipse cx="16" cy="21.1" rx="2.7" ry=".9"/><circle cx="16" cy="24.8" r="1.45"/></svg>';

let revision = 5000;
const snapshotWith = (mutate = (s) => s, settings = {}) => {
  const base = JSON.parse(JSON.stringify(fixture));
  base.revision = ++revision;
  base.reconciledAt = new Date().toISOString();
  base.settings = { ...base.settings, ...settings };
  return mutate(base);
};
const setSession = (snap, id, patch) => {
  const s = snap.sessions.find((x) => x.id === id);
  Object.assign(s, patch);
  return snap;
};

async function main() {
  const before = hashRealProfiles();
  await mkdir(RUN_DIR, { recursive: true });
  await mkdir(SHOTS_DIR, { recursive: true });
  let server;
  let browser;
  try {
    // ---- install (tarball + schemastery, like a real profile) ----
    execFileSync(process.execPath, [join(PLUGIN_ROOT, 'scripts', 'build.mjs')], { stdio: 'ignore' });
    const packOut = execFileSync('npm', ['pack', '--pack-destination', RUN_DIR, '--json'], { cwd: PLUGIN_ROOT, encoding: 'utf8' });
    const tarball = join(RUN_DIR, packOut.match(/"filename":\s*"([^"]+)"/)[1]);
    execFileSync(DSH_BIN, ['plugin', '--profile', 'web', 'add', tarball, '@deepseek-ai/schemastery@^3.18.5'], { env: { ...process.env, DSH_HOME }, stdio: 'ignore' });
    const patchPath = join(PROFILE_DIR, 'cordis.patch.yml');
    await writeFile(patchPath, PATCH, 'utf8');
    server = await startServer();
    assert.equal(/did not activate|JsonSchemaError/i.test(server.output()), false, `activation warnings:\n${server.output()}`);
    note('isolated DSH started', `DSH 0.2.2-rc.5 web profile, ${server.url.replace(/\?.*$/, '')}`);

    const { chromium } = await import(pathToFileURL(PLAYWRIGHT_ENTRY).href);
    browser = await chromium.launch({ headless: true, ...(chromiumPath ? { executablePath: chromiumPath } : {}) });
    const consoleErrors = [];
    const newPage = async ({ colorScheme = 'light', locale = 'en', fakeSse = false, reducedMotion = 'no-preference', width = 1400, height = 900 } = {}) => {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion });
      if (locale === 'zh') await context.addInitScript(() => localStorage.setItem('dsh-slate:locale', 'zh'));
      if (fakeSse) await context.addInitScript(FAKE_SSE);
      const page = await context.newPage();
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e}`));
      await page.goto(server.url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      return page;
    };
    const rpc = (page, endpoint, payload = {}) =>
      page.evaluate(async ([ep, body]) => (await (await fetch('api/dsh-slate/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: ep, payload: body }) })).json()), [endpoint, payload]);
    const openSettings = async (page) => {
      await page.getByText('Plugins').first().click();
      await page.waitForTimeout(600);
      await page.getByText(/slate/i).first().click();
      const sp = page.locator('[data-slate-settings]');
      await sp.waitFor({ timeout: 15_000 });
      await sp.locator('.slate-segment').first().waitFor();
      return sp;
    };

    // ================================================================ AC-18 + hot settings
    {
      const page = await newPage({ height: 1100 });
      const sp = await openSettings(page);
      const settings0 = (await rpc(page, 'getSnapshot')).value.settings;
      assert.equal(settings0.refreshSeconds, 60);
      assert.equal(settings0.dockDetails, false);
      // Fields and defaults (§4.9.2)
      const radios = await sp.locator('[role=radio]').evaluateAll((els) => els.map((e) => [e.textContent, e.getAttribute('aria-checked')]));
      assert.deepEqual(radios, [['10 s', 'false'], ['30 s', 'false'], ['60 s', 'true'], ['5 min', 'false'], ['Manual', 'false'], ['2 hours', 'false'], ['24 hours', 'true'], ['3 days', 'false']]);
      const toggles = await sp.locator('[role=switch]').evaluateAll((els) => els.map((e) => [e.getAttribute('aria-label'), e.getAttribute('aria-checked')]));
      assert.deepEqual(toggles, [['Show in status bar', 'true'], ['Show details in the status bar', 'false']], 'no interop toggles without Strata / Mem0');
      const text = await sp.innerText();
      assert.ok(text.includes('DSH-Strata not detected') && text.includes('DSH-Mem0 project background service not detected'), 'interop grey lines');
      assert.ok(text.includes('On: the status bar always shows the full details. Off: it shows a short status, and a new notice stays for 8 seconds before moving into the hover card. Display only. Applies immediately.'));
      assert.equal(await sp.locator('[data-slate-save]').isDisabled(), true, 'Save disabled without changes');
      // X11 runtime: header is two lines of text, no hero / gradient / icon / key names / version / width
      const x11 = await sp.evaluate((root) => {
        const header = root.firstElementChild;
        const all = [root, ...root.querySelectorAll('*')];
        return {
          headerTags: [...header.children].map((c) => c.tagName),
          headerText: header.innerText.split('\n').filter(Boolean).join('\n'),
          images: root.querySelectorAll('img,svg,picture,canvas').length,
          gradients: all.filter((el) => /gradient/.test(getComputedStyle(el).backgroundImage)).length,
          keyNames: /\b(refreshSeconds|recentDoneHours|dockEnabled|dockDetails|showContextLevel|showProjectBackground|offerSaveToMemory)\b/.test(root.innerText),
          version: /\b\d+\.\d+\.\d+\b/.test(root.innerText),
          width: /width|宽度|栏宽/i.test(root.innerText),
          maxWidth: getComputedStyle(root).maxWidth,
          cardRadius: getComputedStyle(root.querySelector('.slate-card')).borderTopLeftRadius,
        };
      });
      assert.deepEqual(x11.headerTags, ['H3', 'P']);
      assert.equal(x11.headerText, 'Slate\nWatches session status and checks across your workspaces, grouped by project.');
      assert.equal(x11.images, 0, 'X11: no icon in the page');
      assert.equal(x11.gradients, 0, 'X11: no gradient');
      assert.equal(x11.keyNames, false, 'X11: no internal key names');
      assert.equal(x11.version, false, 'X11: no version');
      assert.equal(x11.width, false, 'X11: no width setting');
      assert.equal(x11.maxWidth, '820px');
      assert.equal(x11.cardRadius, '12px');
      note('AC-18 fields, defaults, header and X11 runtime');

      // Hot reload: Save → Host snapshot settings within 1 s, no restart.
      const waitSettings = async (predicate, limit = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < limit) {
          const s = (await rpc(page, 'getSnapshot')).value.settings;
          if (predicate(s)) return Date.now() - t0;
          await page.waitForTimeout(20);
        }
        return null;
      };
      await sp.getByRole('radio', { name: '10 s' }).click();
      await sp.getByRole('switch', { name: 'Show details in the status bar' }).click();
      assert.equal(await sp.locator('[data-slate-save]').isDisabled(), false);
      const tSave = Date.now();
      await sp.locator('[data-slate-save]').click();
      const hotMs = await waitSettings((s) => s.refreshSeconds === 10 && s.dockDetails === true);
      const hotTotal = hotMs === null ? null : Date.now() - tSave;
      assert.notEqual(hotMs, null, 'saved settings never reached the Host snapshot');
      assert.ok(hotTotal <= 1000, `hot reload took ${hotTotal} ms (> 1 s)`);
      await sp.locator('.slate-ok').waitFor();
      assert.equal(await sp.locator('.slate-ok').innerText(), 'Saved');
      let patch = await readFile(patchPath, 'utf8');
      assert.match(patch, /refreshSeconds: 10/);
      assert.match(patch, /dockDetails: true/);
      note('hot settings: Save → Host snapshot without restart', `refreshSeconds 60 → 10 and dockDetails on in ${hotTotal} ms after the click`);

      // Back to the default value → `unset` (the key leaves the profile row).
      await sp.getByRole('radio', { name: '60 s' }).click();
      await sp.locator('[data-slate-save]').click();
      assert.notEqual(await waitSettings((s) => s.refreshSeconds === 60), null);
      patch = await readFile(patchPath, 'utf8');
      // The page sends `unset` (unit-tested); the Host's config editor then writes the row back
      // with effective values, so the key is either gone or at its default, never the old value.
      assert.equal(/refreshSeconds: (?!60\b)/.test(patch), false, `default value must be unset, patch:\n${patch}`);
      assert.match(patch, /dockDetails: true/, 'other edits untouched');
      note('unset: back to the default value, other edits untouched (Host writes the row back with effective values)');

      // Restore defaults: two clicks, everything unset.
      const reset = sp.locator('[data-slate-reset]');
      await reset.click();
      assert.equal(await reset.innerText(), 'Restore all defaults?');
      await reset.click();
      assert.notEqual(await waitSettings((s) => s.dockDetails === false), null);
      await sp.locator('.slate-ok').waitFor();
      assert.equal(await sp.locator('.slate-ok').innerText(), 'Defaults restored');
      patch = await readFile(patchPath, 'utf8');
      assert.equal(/dockDetails: true|refreshSeconds: (?!60\b)/.test(patch), false, `restore defaults unsets every key:\n${patch}`);
      note('restore defaults: confirm step, all keys unset, Host back to defaults');

      // Screenshots of the settings page (en light here; zh light / dark below).
      await shootSettings(page, sp, join(SHOTS_DIR, 'settings-en-light.png'));
      await page.context().close();
    }
    for (const colorScheme of ['light', 'dark']) {
      const page = await newPage({ colorScheme, locale: 'zh', height: 1100 });
      const sp = await openSettings(page);
      assert.match(await sp.innerText(), /^Slate\n+监控本机各工作区的会话状态与验证记录，按项目归并。/);
      if (colorScheme === 'dark') assert.equal(await page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme')), true, 'host dark theme');
      await shootSettings(page, sp, join(SHOTS_DIR, `settings-zh-${colorScheme}.png`));
      await page.context().close();
    }
    note('settings page screenshots', 'settings-{en-light,zh-light,zh-dark}.png');

    // ================================================================ Dock (fixture-driven)
    {
      // One real session so a composer (and its dock) exists. Dummy model: no tokens.
      const page = await newPage({ fakeSse: true });
      await page.locator('[contenteditable], textarea').first().click();
      await page.keyboard.type('m4 dock check');
      await page.keyboard.press('Enter');
      const dock = page.locator('.slate-dock');
      await dock.waitFor({ timeout: 20_000 });
      const sessionTitleInList = page.getByText('m4 dock check').first();
      await sessionTitleInList.waitFor();
      const label = () => page.locator('.slate-dock-text').innerText();
      const emit = (snap) => page.evaluate((s) => window.__slateEmit(s), snap);

      // Initial fixture: short line only, no dwell, no flash (initial load).
      await emit(snapshotWith());
      await page.waitForFunction(() => document.querySelector('.slate-dock-text')?.textContent === '1 error');
      assert.equal(await dock.getAttribute('data-dwell'), null);
      assert.equal(await page.locator('.slate-glyph.is-success').count(), 0, 'no flash on load');
      assert.equal(await page.locator('.slate-glyph.is-running').count(), 1, 'running pulse');
      // X10 runtime
      const x10 = await page.evaluate(() => {
        const d = document.querySelector('.slate-dock');
        const cs = getComputedStyle(d);
        const text = document.querySelector('.slate-dock-text');
        return {
          border: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
          bg: cs.backgroundColor,
          fontSize: cs.fontSize,
          weight: Number(getComputedStyle(text).fontWeight),
          height: d.getBoundingClientRect().height,
          glyph: [document.querySelector('.slate-glyph').getBoundingClientRect().width, getComputedStyle(document.querySelector('.slate-glyph')).color, cs.color],
          pulseAnim: getComputedStyle(document.querySelector('.slate-pulse')).animationName,
          pulseDur: getComputedStyle(document.querySelector('.slate-pulse')).animationDuration,
        };
      });
      assert.deepEqual(x10.border, ['0px', '0px', '0px', '0px'], 'X10: no border');
      assert.equal(x10.bg, 'rgba(0, 0, 0, 0)', 'X10: no background');
      assert.equal(x10.fontSize, '11px');
      assert.ok(x10.weight < 600, 'X10: not bold');
      assert.ok(x10.height <= 20, `single line (${x10.height}px)`);
      assert.equal(x10.glyph[0], 18);
      assert.equal(x10.glyph[1], x10.glyph[2], 'glyph uses currentColor (monochrome)');
      assert.equal(x10.pulseAnim, 'slate-pulse');
      assert.equal(x10.pulseDur, '2.4s');
      assert.equal(/slate/i.test(await label()), false);
      note('X10 runtime: no border / background, 11px, not bold, one line, 18px monochrome glyph, 2.4 s pulse');

      // Trigger: a running session asks for approval → full sentence for 8 s.
      const tTrig = Date.now();
      await emit(snapshotWith((s) => setSession(s, 'ses_fx06running', { state: 'approval', stateAt: new Date().toISOString(), title: '排查旧版单帧解压截断问题并补充回归测试' })));
      await page.waitForFunction(() => document.querySelector('.slate-dock')?.dataset.dwell === 'true');
      assert.equal(await label(), 'Slate · 排查旧版单帧解压截断问题并补充回… needs approval');
      await page.screenshot({ path: join(SHOTS_DIR, 'dock-dwell-en-light.png'), clip: await composerClip(page) });
      // Hover pauses it: still on show after 9 s.
      await dock.hover();
      await page.waitForTimeout(Math.max(0, 9000 - (Date.now() - tTrig)));
      assert.equal(await dock.getAttribute('data-dwell'), 'true', 'paused while hovered');
      const card = page.locator('.slate-dock-card');
      assert.equal(await card.isVisible(), true);
      const recentText = await page.locator('[data-slate-recent] .slate-dock-card-item').allInnerTexts();
      assert.equal(recentText.length, 1);
      assert.match(recentText[0], /^\d{2}:\d{2} 排查旧版单帧解压截断问题并补充回… needs approval$/);
      // Card holds still while open (AC-12 style): a new snapshot does not change it.
      const cardBefore = await card.innerHTML();
      await emit(snapshotWith((s) => setSession(setSession(s, 'ses_fx06running', { state: 'approval', stateAt: new Date(tTrig).toISOString(), title: '排查旧版单帧解压截断问题并补充回归测试' }), 'ses_fx07running', { state: 'done', doneAt: new Date(Date.now() - 60_000).toISOString(), stateAt: new Date(Date.now() - 60_000).toISOString() })));
      await page.waitForTimeout(300);
      assert.equal(await card.innerHTML(), cardBefore, 'hover card frozen while open');
      await page.screenshot({ path: join(SHOTS_DIR, 'dock-card-en-light.png'), clip: await composerClip(page, 260) });
      // Leave: the remaining ~8 s continue, then the short line returns.
      await page.mouse.move(5, 5);
      await page.waitForTimeout(300);
      assert.equal(await dock.getAttribute('data-dwell'), 'true', 'remaining time continues after leaving');
      await page.waitForFunction(() => !document.querySelector('.slate-dock')?.dataset.dwell, null, { timeout: 9000 });
      assert.equal(await label(), '1 error');
      note('AC-17 dwell: full sentence, paused on hover (> 9 s), card frozen, back to the short line after leaving');

      // Flash: a live running → done, fresh.
      await emit(snapshotWith((s) => setSession(setSession(s, 'ses_fx06running', { state: 'approval', stateAt: new Date(tTrig).toISOString(), title: '排查旧版单帧解压截断问题并补充回归测试' }), 'ses_fx07running', { state: 'running' })));
      await page.waitForTimeout(150);
      await emit(snapshotWith((s) => setSession(setSession(s, 'ses_fx06running', { state: 'approval', stateAt: new Date(tTrig).toISOString(), title: '排查旧版单帧解压截断问题并补充回归测试' }), 'ses_fx07running', { state: 'done', live: true, doneAt: new Date().toISOString(), stateAt: new Date().toISOString() })));
      await page.locator('.slate-glyph.is-success').waitFor({ timeout: 2000 });
      await page.waitForTimeout(400);
      const flashColor = await page.evaluate(() => getComputedStyle(document.querySelector('.slate-glyph.is-success')).color);
      assert.equal(flashColor, 'rgb(56, 189, 248)', 'light theme ice blue #38bdf8');
      await page.screenshot({ path: join(SHOTS_DIR, 'dock-flash-en-light.png'), clip: await composerClip(page) });
      await page.waitForFunction(() => !document.querySelector('.slate-glyph.is-success'), null, { timeout: 9500 });
      note('AC-17 flash: live running → done shows #38bdf8 on the glyph, gone after 8 s');

      // Recent list: newest first; replaced notice kept.
      await dock.hover();
      const recent2 = await page.locator('[data-slate-recent] .slate-dock-card-item').allInnerTexts();
      assert.equal(recent2.length, 2);
      assert.match(recent2[0], /随手问一个 shell 问题 is done$/);
      assert.match(recent2[1], /needs approval$/);
      await page.mouse.move(5, 5);

      // Reload: recent list cleared; old done event does not flash or dwell.
      await page.reload({ waitUntil: 'networkidle' });
      await sessionTitleInList.click().catch(() => {});
      await page.locator('.slate-dock').waitFor({ timeout: 20_000 });
      await emit(snapshotWith((s) => setSession(s, 'ses_fx07running', { state: 'done', live: true, doneAt: new Date(Date.now() - 30_000).toISOString(), stateAt: new Date(Date.now() - 30_000).toISOString() })));
      await page.waitForTimeout(500);
      await page.locator('.slate-dock').hover();
      assert.equal(await page.locator('[data-slate-recent]').count(), 0, 'reload clears the recent list');
      assert.equal(await page.locator('.slate-glyph.is-success').count(), 0, 'reload does not flash');
      assert.equal(await page.locator('.slate-dock').getAttribute('data-dwell'), null);
      await page.mouse.move(5, 5);
      note('AC-17 recent list: newest first, replaced notice kept, cleared on reload; reload neither flashes nor dwells');

      // dockDetails on: always the full sentence.
      await emit(snapshotWith((s) => s, { dockDetails: true }));
      await page.waitForFunction(() => document.querySelector('.slate-dock')?.dataset.details === 'true');
      assert.equal(await page.locator('.slate-dock-text').innerText(), 'Slate · 5 sessions need you');
      note('AC-17 dockDetails on: the full sentence stays');

      // dockEnabled off: nothing rendered.
      await emit(snapshotWith((s) => s, { dockEnabled: false }));
      await page.waitForFunction(() => !document.querySelector('.slate-dock'));
      await emit(snapshotWith());
      await page.locator('.slate-dock').waitFor();

      // Two failed fetches → unavailable.
      await page.route('**/api/dsh-slate/rpc', (route) => route.fulfill({ status: 500, body: 'down' }));
      await page.evaluate(() => window.__slateFail());
      await page.waitForFunction(() => document.querySelector('.slate-dock-text')?.textContent === 'Unavailable', null, { timeout: 15_000 });
      assert.equal(await page.locator('.slate-dock').getAttribute('data-state'), 'unavailable');
      await page.unroute('**/api/dsh-slate/rpc');
      note('AC-17 unavailable: two failed fetches → "Unavailable"');
      await page.context().close();
    }

    // Reduced motion: no pulse / flash animation, colours unchanged.
    {
      const page = await newPage({ fakeSse: true, reducedMotion: 'reduce' });
      await page.getByText('m4 dock check').first().click();
      await page.locator('.slate-dock').waitFor({ timeout: 20_000 });
      await page.evaluate((s) => window.__slateEmit(s), snapshotWith());
      await page.waitForFunction(() => document.querySelector('.slate-glyph.is-running'));
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.slate-pulse')).animationName), 'none');
      await page.context().close();
      note('prefers-reduced-motion: pulse animation off');
    }

    // Dark theme flash colour + the three docks side by side (360 / 560, light / dark, zh).
    for (const colorScheme of ['light', 'dark']) {
      const page = await newPage({ fakeSse: true, colorScheme, locale: 'zh' });
      await page.getByText('m4 dock check').first().click();
      await page.locator('.slate-dock').waitFor({ timeout: 20_000 });
      await page.evaluate((s) => window.__slateEmit(s), snapshotWith());
      await page.waitForFunction(() => document.querySelector('.slate-dock-text')?.textContent === '1 报错');
      if (colorScheme === 'dark') assert.equal(await page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme')), true, 'host dark theme attribute');
      await page.evaluate(({ css, mem0, strata }) => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.appendChild(style);
        const wrap = document.querySelector('.slate-dock-wrap');
        const mk = (glyph, text, cls) => {
          const el = document.createElement('span');
          el.className = `m4-mock ${cls}`;
          el.innerHTML = `${glyph}<span>${text}</span>`;
          return el;
        };
        wrap.before(mk(mem0, '记忆 3', 'm4-mem0'), mk(strata, '上下文 23.4%', 'm4-strata'));
      }, { css: MOCK_CSS, mem0: MEM0_GLYPH, strata: STRATA_GLYPH });
      for (const width of [360, 560]) {
        await setComposerWidth(page, width);
        const row = await page.evaluate(() => {
          const items = [...document.querySelectorAll('.m4-mem0, .m4-strata, .slate-dock-wrap')].map((el) => el.getBoundingClientRect());
          return { tops: items.map((r) => Math.round(r.top)), rights: items.map((r) => r.right), lefts: items.map((r) => r.left), heights: items.map((r) => r.height) };
        });
        assert.equal(new Set(row.tops).size, 1, `${colorScheme} ${width}px: the three docks share one row ${JSON.stringify(row)}`);
        assert.ok(row.rights[0] <= row.lefts[1] + 0.5 && row.rights[1] <= row.lefts[2] + 0.5, `${colorScheme} ${width}px: order Mem0, Strata, Slate without overlap`);
        assert.ok(row.heights.every((hgt) => hgt <= 20), 'no wrapping');
        await page.screenshot({ path: join(SHOTS_DIR, `dock-trio-${width}-${colorScheme}-zh.png`), clip: await composerClip(page) });
      }
      // Flash colour in this theme.
      await page.evaluate((s) => window.__slateEmit(s), snapshotWith((s) => setSession(s, 'ses_fx07running', { state: 'running' })));
      await page.waitForTimeout(150);
      await page.evaluate((s) => window.__slateEmit(s), snapshotWith((s) => setSession(s, 'ses_fx07running', { state: 'done', live: true, doneAt: new Date().toISOString(), stateAt: new Date().toISOString() })));
      await page.locator('.slate-glyph.is-success').waitFor({ timeout: 2000 });
      await page.waitForTimeout(400);
      const color = await page.evaluate(() => getComputedStyle(document.querySelector('.slate-glyph.is-success')).color);
      assert.equal(color, colorScheme === 'dark' ? 'rgb(125, 211, 252)' : 'rgb(56, 189, 248)');
      await page.screenshot({ path: join(SHOTS_DIR, `dock-trio-560-${colorScheme}-zh-flash.png`), clip: await composerClip(page) });
      await page.context().close();
    }
    note('three docks side by side', 'Mem0, Strata, Slate in one row at 360 / 560 px, light / dark; dark flash #7dd3fc');

    assert.deepEqual(consoleErrors.filter((m) => /slate/i.test(m)), [], `Slate console errors:\n${consoleErrors.join('\n')}`);
    note('browser console: no Slate errors', `${consoleErrors.length} host errors total (dummy model retries)`);
  } finally {
    await browser?.close().catch(() => {});
    await stopServer(server?.child);
    if (!process.env.KEEP_RUNTIME) await rm(RUN_DIR, { recursive: true, force: true });
    const after = hashRealProfiles();
    assert.deepEqual(after, before, '~/.dsh/profiles/{desktop,web}/package.json changed');
    console.log(`[m4-live] cleanup: runtime ${process.env.KEEP_RUNTIME ? 'kept' : 'deleted'}; ~/.dsh profile hashes unchanged: ${after.map(([n, h]) => `${n} ${h.slice(0, 8)}…`).join(', ')}`);
  }
  await writeFile(join(SHOTS_DIR, 'RESULTS.md'), `# M4 live check (${new Date().toISOString()})\n\n${results.map((r) => `- ${r}`).join('\n')}\n`, 'utf8');
  console.log(`[m4-live] PASSED (${results.length} checks). Screenshots: ${SHOTS_DIR}`);
}

/** Screenshot the settings section: wait for the interop card, scroll it into view, clip by its box. */
async function shootSettings(page, sp, file) {
  await sp.locator('[data-slate-interop]').waitFor({ timeout: 10_000 });
  await sp.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  const box = await sp.boundingBox();
  const vp = page.viewportSize();
  await page.screenshot({ path: file, clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: Math.min(box.width + 32, vp.width), height: Math.min(box.height + 32, vp.height - Math.max(0, box.y - 16)) } });
}

/** Pin the composer column to `width` px. */
async function setComposerWidth(page, width) {
  await page.evaluate((w) => {
    const slot = document.querySelector('[data-slot="conversation.composer.dock"]');
    const editor = document.querySelector('[contenteditable], textarea');
    let el = slot.parentElement;
    while (el && !el.contains(editor)) el = el.parentElement;
    if (!el) return;
    el.style.width = `${w}px`;
    el.style.maxWidth = `${w}px`;
    el.style.minWidth = `${w}px`;
    el.style.marginLeft = 'auto';
    el.style.marginRight = 'auto';
  }, width);
  await page.waitForTimeout(150);
}

/** Screenshot box: the composer plus the dock row (and `above` px for an open card). */
async function composerClip(page, above = 0) {
  return page.evaluate((extra) => {
    const slot = document.querySelector('[data-slot="conversation.composer.dock"]');
    const editor = document.querySelector('[contenteditable], textarea');
    let el = slot.parentElement;
    while (el && !el.contains(editor)) el = el.parentElement;
    const r = (el || slot.parentElement).getBoundingClientRect();
    const pad = 12;
    const y = Math.max(0, r.top - pad - extra);
    return { x: Math.max(0, r.left - pad), y, width: r.width + pad * 2, height: r.bottom - y + pad };
  }, above);
}

await main();
