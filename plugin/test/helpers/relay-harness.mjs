/** Shared by the relay pack tests: a temporary DSH_HOME, stores and engines on it. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../../index.js';
import { DEFAULT_SETTINGS } from '../../src/settings.js';
import { buildRelayPack, createRelayPackStore } from '../../src/handoff/relay.js';

export const DAY = 24 * 3600 * 1000;
export const T0 = 1_800_000_000_000;

export function packOf(over = {}) {
  return buildRelayPack({
    fromSessionId: 'sess-1', fromTitle: 'Orders paging', projectId: 'p0123456789abcdef', at: T0, strataOn: false,
    recap: { now: '分页已改成 cursor。', next: '补测试。' },
    memories: [{ text: '按 cursor 分页' }], todos: [{ text: '补测试', done: false }],
    ...over,
  });
}

export async function withDir(fn) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-slate-relay-disk-'));
  const dir = join(home, 'storages', 'dsh-slate', 'v3', 'state', 'relay');
  const clock = { t: T0 };
  const stores = [];
  const open = (opts = {}) => {
    const store = createRelayPackStore({ dir, now: () => clock.t, writeWaitMs: 60_000, ...opts });
    stores.push(store);
    return store;
  };
  try {
    await fn({ home, dir, clock, open });
  } finally {
    for (const s of stores) await s.dispose?.();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

export const packFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []);
export const rawOf = (dir) => packFiles(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');

export function makeEngine(home, clock, { settings = {}, services = {} } = {}) {
  const handlers = new Map();
  const ctx = {
    get: (name) => services[name],
    on: (name, fn) => {
      handlers.set(name, fn);
      return () => {};
    },
    emit: () => {},
  };
  services.typertGateway ||= {
    async invoke(req) {
      return req.method === 'create' ? { sessionId: 'sess-new' } : {};
    },
  };
  services.workspaceRegistry ||= { list: () => [] };
  const engine = createSlateEngine(ctx, {
    dshHome: home,
    getSettings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    now: () => clock.t,
    archiveWatchMs: 0,
  });
  engine.mountHooks(ctx);
  /** `history`: what the conversation holds before this message. */
  const step = async (sid, cwd, text = '继续', history = []) => {
    const messages = [...history, { role: 'user', content: [{ type: 'text', text }] }];
    const out = await handlers.get('agent/pre-step')(
      { agent: { id: sid, session: { id: sid, cwd } } },
      async () => ({ kind: 'enter', messages }),
    );
    return out.messages.filter((m) => m.source?.form === 'notice' && !history.includes(m));
  };
  return { engine, step, services };
}

export async function withEngines(fn) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-slate-relay-restart-'));
  const home = join(root, 'dsh-home');
  const repo = join(root, 'orders-api');
  mkdirSync(repo, { recursive: true });
  const clock = { t: T0 };
  const engines = [];
  const open = (opts) => {
    const h = makeEngine(home, clock, opts);
    engines.push(h.engine);
    return h;
  };
  const close = async (h) => {
    h.engine.dispose();
    await h.engine.relayPacks.flush?.();
  };
  /** The first DSH run: a managed project with a memory, then "New chat with progress". */
  const firstRun = async () => {
    const h = open();
    const { engine } = h;
    await engine.managedStore.preloadAll();
    const { projectId: pid } = await engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    await engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    Object.assign(engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Orders paging', turn: 40, live: true, lastEventAt: T0 - 1000 });
    await engine.ledgerHooks.onUserText('sess-1', '以后都按 cursor 分页', { id: 'a1' });
    const res = await engine.endpoints.startRelaySession({ sessionId: 'sess-1' });
    assert.equal(res.ok, true);
    await close(h);
    return pid;
  };
  const noteNew = (h, pid) => Object.assign(h.engine.index.ensure('sess-new'), { projectId: pid, cwd: repo, listTitle: '新对话', turn: 1, live: true });
  try {
    await fn({ home, repo, clock, open, close, firstRun, noteNew, relayDir: join(home, 'storages', 'dsh-slate', 'v3', 'state', 'relay') });
  } finally {
    for (const e of engines) e.dispose();
    for (const e of engines) await e.relayPacks.flush?.();
    await new Promise((r) => setTimeout(r, 50));
    // Not rmSync: on Windows it throws at once when a folder inside is still in use (EBUSY), maxRetries or not.
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}
