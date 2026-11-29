// SPEC §2.2 / §6.3.1 / AC-01 (unit part): Slate registers no tools, no system-prompt
// sections, no system-prompt/assemble listener and no runtime context; without a
// `connection` service it mounts nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

// The engine reads $DSH_HOME on mount: never let a test touch the real ~/.dsh.
const TMP_HOME = mkdtempSync(join(tmpdir(), 'dsh-slate-zt-'));
process.env.DSH_HOME = TMP_HOME;
process.on('exit', () => rmSync(TMP_HOME, { recursive: true, force: true }));
const { default: DshSlate, ...entry } = await import('../index.js');

const ROOT = resolve(import.meta.dirname, '..');

function spyCtx({ withConnection }) {
  const calls = {
    toolsRegister: 0,
    systemPromptSection: 0,
    systemPromptAny: 0,
    runtimeContext: 0,
    followup: 0,
    sessionPrompt: 0,
    on: [],
    injectDeps: [],
    fetchRegister: [],
    effects: 0,
  };
  const make = () => ({
    tools: { register() { calls.toolsRegister += 1; return () => {}; } },
    systemPrompt: new Proxy({}, { get(_t, key) { calls.systemPromptAny += 1; return () => { if (key === 'section') calls.systemPromptSection += 1; return () => {}; }; } }),
    runtimeContext: new Proxy({}, { get() { calls.runtimeContext += 1; return () => () => {}; } }),
    agent: { followup() { calls.followup += 1; } },
    on(name) { calls.on.push(name); return () => {}; },
    effect(fn) { calls.effects += 1; return fn(); },
    get(name) {
      if (name === 'typertGateway') return { invoke: async (req) => { if (req?.method === 'prompt') calls.sessionPrompt += 1; return {}; } };
      return undefined;
    },
    connection: withConnection
      ? { fetch: { register(def) { calls.fetchRegister.push(def.path); return () => {}; } } }
      : undefined,
  });
  const ctx = make();
  ctx.inject = (deps, cb) => {
    calls.injectDeps.push(deps);
    // cordis semantics: the callback runs only once every dependency is present
    if (deps.every((d) => d === 'connection' ? withConnection : Boolean(ctx[d]))) cb(make());
    return { dispose() {} };
  };
  return { ctx, calls };
}

test('plugin declares no hard dependencies (inject = [])', () => {
  assert.deepEqual(entry.inject, []);
  assert.deepEqual(DshSlate.inject, []);
  assert.equal(entry.name, 'dsh-slate');
  assert.equal('apply' in entry, false, 'class plugin, no functional apply export');
});

test('Headless (no connection): nothing is mounted, nothing touches tools / prompts / sessions', () => {
  const { ctx, calls } = spyCtx({ withConnection: false });
  new DshSlate(ctx, {});
  assert.deepEqual(calls.injectDeps, [['connection']]);
  assert.equal(calls.fetchRegister.length, 0);
  assert.equal(calls.effects, 0);
  assert.deepEqual(calls.on, []);
  assert.equal(calls.toolsRegister, 0);
  assert.equal(calls.systemPromptSection, 0);
  assert.equal(calls.systemPromptAny, 0);
  assert.equal(calls.runtimeContext, 0);
  assert.equal(calls.followup, 0);
  assert.equal(calls.sessionPrompt, 0);
});

test('With connection: only RPC + SSE routes mount; 0 tools.register, 0 systemPrompt, 0 system-prompt/assemble', () => {
  const { ctx, calls } = spyCtx({ withConnection: true });
  const plugin = new DshSlate(ctx, { refreshSeconds: 30, dockDetails: true });
  assert.deepEqual(calls.fetchRegister.sort(), ['/api/dsh-slate/events', '/api/dsh-slate/rpc']);
  assert.equal(calls.toolsRegister, 0);
  assert.equal(calls.systemPromptSection, 0);
  assert.equal(calls.systemPromptAny, 0);
  assert.equal(calls.runtimeContext, 0);
  assert.equal(calls.followup, 0);
  assert.equal(calls.sessionPrompt, 0);
  assert.equal(calls.on.includes('system-prompt/assemble'), false);
  // Host events only: settings hot reload and the optional Strata fold event (SPEC §3.2).
  assert.deepEqual(calls.on, ['loader/volatile-update', 'strata/fold-landed']);
  plugin.engine?.dispose();
  assert.equal(plugin.settings.refreshSeconds, 30);
  assert.equal(plugin.settings.dockDetails, true);
});

test('config: volatile references are unwrapped and re-read on loader/volatile-update; bad values fall back', () => {
  let current = { refreshSeconds: 10 };
  const volatile = { get: () => current };
  const handlers = new Map();
  const conn = {
    on(name, fn) { handlers.set(name, fn); return () => {}; },
    effect(fn) { return fn(); },
    connection: { fetch: { register() { return () => {}; } } },
  };
  const plugin = new DshSlate({ inject: (_deps, cb) => cb(conn) }, volatile);
  assert.equal(plugin.settings.refreshSeconds, 10);
  current = { refreshSeconds: 7, recentDoneHours: 72, dockEnabled: 'yes' };
  handlers.get('loader/volatile-update')();
  assert.equal(plugin.settings.refreshSeconds, 60, 'out-of-range value falls back to default');
  assert.equal(plugin.settings.recentDoneHours, 72);
  assert.equal(plugin.settings.dockEnabled, true);
  assert.doesNotThrow(() => new DshSlate({}, null));
  assert.doesNotThrow(() => new DshSlate(null, undefined));
});

test('cordis.patch.yml config defaults equal DEFAULT_SETTINGS', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/settings.js');
  const yml = await readFile(join(ROOT, 'cordis.patch.yml'), 'utf8');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    assert.match(yml, new RegExp(`^\\s+${key}: ${value}$`, 'm'), `patch default for ${key}`);
  }
});

test('static: no tool names, tool / prompt registration or followups anywhere in Host or Client code', async () => {
  const files = ['index.js'];
  for (const dir of ['src', 'lib']) {
    const walk = async (rel) => {
      for (const ent of await readdir(join(ROOT, rel), { withFileTypes: true })) {
        const p = join(rel, ent.name);
        if (ent.isDirectory()) await walk(p);
        else if (/\.(?:m?js)$/.test(ent.name)) files.push(p);
      }
    };
    await walk(dir);
  }
  for (const rel of files) {
    const text = await readFile(join(ROOT, rel), 'utf8');
    assert.equal(/project_progress_(?:report|get)/.test(text), false, `${rel}: X1`);
    assert.equal(/tools\.register|systemPrompt|system-prompt\/assemble|agent\.followup/.test(text), false, `${rel}: X2`);
  }
});

// ---- M4: config section (SPEC §4.9.3 / FR-16) ----
// lib/config.js needs `@deepseek-ai/schemastery`, which the Host provides at run
// time. Here it is resolved from this checkout, or else from a sibling DSH-Strata
// checkout; with neither, the schema checks are skipped (the fallback test still runs).
import { createRequire, registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function findSchemastery() {
  try {
    return createRequire(join(ROOT, 'package.json')).resolve('@deepseek-ai/schemastery');
  } catch {}
  for (const base of [resolve(ROOT, '..', '..', '..', '..', '..', 'DSH-Strata'), resolve(ROOT, '..', '..', 'DSH-Strata')]) {
    if (!existsSync(join(base, 'node_modules', '@deepseek-ai', 'schemastery'))) continue;
    try {
      return createRequire(join(base, 'package.json')).resolve('@deepseek-ai/schemastery');
    } catch {}
  }
  return null;
}

async function loadConfig() {
  const target = findSchemastery();
  if (!target) return null;
  if (typeof registerHooks === 'function') {
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier === '@deepseek-ai/schemastery') return { url: pathToFileURL(target).href, shortCircuit: true };
        return next(specifier, context);
      },
    });
  }
  return (await import('../lib/config.js')).Config;
}

test('config: lib/config.js schema has the patch defaults, the allowed choices, and is volatile', async (t) => {
  const { DEFAULT_SETTINGS, REFRESH_SECONDS_CHOICES, RECENT_DONE_HOURS_CHOICES } = await import('../src/settings.js');
  const Config = await loadConfig();
  if (!Config) {
    t.skip('@deepseek-ai/schemastery not resolvable here');
    return;
  }
  const { unwrapConfig } = await import('../src/settings.js');
  const live = (raw) => unwrapConfig(Config(raw));
  const ref = Config({});
  assert.equal(typeof ref.get, 'function', 'volatile: the plugin receives a live reference, re-read on loader/volatile-update');
  assert.deepEqual({ ...live({}) }, { ...DEFAULT_SETTINGS }, 'empty config resolves to the defaults');
  for (const value of REFRESH_SECONDS_CHOICES) assert.equal(live({ refreshSeconds: value }).refreshSeconds, value);
  for (const value of RECENT_DONE_HOURS_CHOICES) assert.equal(live({ recentDoneHours: value }).recentDoneHours, value);
  assert.throws(() => live({ refreshSeconds: 7 }), 'refreshSeconds outside the choices is rejected');
  assert.throws(() => live({ recentDoneHours: 5 }));
  assert.throws(() => live({ dockDetails: 'yes' }));
  const zhDesc = Config.dict?.dockDetails?.meta?.description;
  if (zhDesc && typeof zhDesc === 'object') assert.match(String(zhDesc.zh || ''), /停留 8 秒/);
});

test('config: the plugin still loads with built-in defaults when lib/config.js cannot load', async () => {
  const source = await readFile(join(ROOT, 'index.js'), 'utf8');
  assert.match(source, /try \{\s*SlateConfig = \(await import\('\.\/lib\/config\.js'\)\)\.Config;\s*\} catch \{\}/);
  const { resolveSettings, DEFAULT_SETTINGS } = await import('../src/settings.js');
  assert.deepEqual(resolveSettings(undefined), { ...DEFAULT_SETTINGS });
  assert.deepEqual(resolveSettings({ get: () => { throw new Error('volatile gone'); } }), { ...DEFAULT_SETTINGS });
});

test('config: the Client never reads configForms outside the settings page (§4.9.3)', async () => {
  const client = await readFile(join(ROOT, 'src', 'client.js'), 'utf8');
  const dock = await readFile(join(ROOT, 'src', 'dock.js'), 'utf8');
  assert.equal(/configForms/.test(client), false);
  assert.equal(/configForms/.test(dock), false);
  const page = await readFile(join(ROOT, 'src', 'settings-page.js'), 'utf8');
  assert.match(page, /ctx\.inject\(\['configForms'\]/);
});

test('config: hot reload listens on the plugin\'s own ctx (the loader never emits on the connection child)', () => {
  let current = { refreshSeconds: 60 };
  const volatile = { get: () => current };
  const rootHandlers = new Map();
  const childHandlers = new Map();
  const disposed = [];
  const conn = {
    on(name, fn) { childHandlers.set(name, fn); return () => {}; },
    effect(fn) { const dispose = fn(); disposed.push(dispose); return dispose; },
    connection: { fetch: { register() { return () => {}; } } },
  };
  const root = {
    on(name, fn) { rootHandlers.set(name, fn); return () => rootHandlers.delete(name); },
    inject: (_deps, cb) => cb(conn),
  };
  const plugin = new DshSlate(root, volatile);
  assert.equal(childHandlers.has('loader/volatile-update'), false, 'not on the inject child');
  assert.equal(typeof rootHandlers.get('loader/volatile-update'), 'function', 'on the root ctx');
  current = { refreshSeconds: 10, dockDetails: true };
  rootHandlers.get('loader/volatile-update')([[]]);
  assert.equal(plugin.settings.refreshSeconds, 10);
  assert.equal(plugin.settings.dockDetails, true);
  disposed.forEach((dispose) => dispose?.());
  assert.equal(rootHandlers.has('loader/volatile-update'), false, 'listener goes away with the connection child');
});
