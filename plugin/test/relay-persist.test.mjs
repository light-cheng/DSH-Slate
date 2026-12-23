/**
 * Relay packs (带着进度开新对话) on disk: they outlive a DSH restart for 7 days, the delivered
 * flag included, and a pack that expired or cannot be read is said so in the overlay instead of
 * quietly turning into the automatic handoff.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import * as relay from '../src/handoff/relay.js';
import { createHandoffPlanner } from '../src/handoff/brief.js';

const { buildRelayPack, createRelayPackStore } = relay;
const DAY = 24 * 3600 * 1000;
const T0 = 1_800_000_000_000;

function packOf(over = {}) {
  return buildRelayPack({
    fromSessionId: 'sess-1', fromTitle: 'Orders paging', projectId: 'p0123456789abcdef', at: T0, strataOn: false,
    recap: { now: '分页已改成 cursor。', next: '补测试。' },
    memories: [{ text: '按 cursor 分页' }], todos: [{ text: '补测试', done: false }],
    ...over,
  });
}

async function withDir(fn) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-slate-relay-disk-'));
  const dir = join(home, 'storages', 'dsh-slate', 'v3', 'state', 'relay');
  const clock = { t: T0 };
  const stores = [];
  const open = (opts = {}) => {
    const store = createRelayPackStore({ dir, now: () => clock.t, ...opts });
    stores.push(store);
    return store;
  };
  try {
    await fn({ home, dir, clock, open });
  } finally {
    for (const s of stores) await s.dispose?.();
    rmSync(home, { recursive: true, force: true });
  }
}

const packFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []);
const rawOf = (dir) => packFiles(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');

test('a pack survives a restart and is there on the first synchronous read', async () => {
  await withDir(async ({ open }) => {
    const saved = await open().put('new-1', packOf());
    assert.equal(saved?.persisted, true);
    // No await between opening the store and the read: the first turn may come right away.
    const p = open().pending('new-1');
    assert.ok(p, 'pack is back after a restart');
    assert.equal(p.stageText, '分页已改成 cursor。 补测试。');
    assert.deepEqual(p.memories, ['按 cursor 分页']);
    assert.deepEqual(p.todos, ['补测试']);
    assert.equal(p.fromSessionId, 'sess-1');
  });
});

test('packs last 7 days; an unused one leaves a marker without content', async () => {
  assert.equal(relay.RELAY_PACK_TTL_MS, 7 * DAY);
  await withDir(async ({ dir, clock, open }) => {
    await open().put('new-1', packOf());
    clock.t = T0 + 7 * DAY;
    assert.ok(open().pending('new-1'), 'still there on day 7');
    clock.t = T0 + 7 * DAY + 1;
    const late = open();
    assert.equal(late.get('new-1'), null);
    assert.equal(late.notice('new-1').reason, 'expired');
    assert.equal(late.notice('never-had-one'), null, 'no pack ever is not a lost pack');
    await late.flush();
    assert.doesNotMatch(rawOf(dir), /cursor|补测试|Orders paging/, 'the content is gone from disk');
    assert.equal(open().notice('new-1').reason, 'expired', 'the marker survives a restart');
  });
});

test('sweep clears expired packs nobody opens, and old markers too', async () => {
  await withDir(async ({ dir, clock, open }) => {
    const a = open();
    await a.put('unused', packOf());
    await a.put('used', packOf());
    a.markDelivered('used');
    await a.flush();
    clock.t = T0 + 8 * DAY;
    await open().sweep();
    assert.doesNotMatch(rawOf(dir), /cursor/);
    assert.equal(packFiles(dir).length, 1, 'a delivered pack leaves nothing behind');
    assert.equal(open().notice('used'), null);
    clock.t = T0 + 400 * DAY;
    await open().sweep();
    assert.equal(packFiles(dir).length, 0);
  });
});

test('delivered flag survives a restart: never injected twice, still shown in the card', async () => {
  await withDir(async ({ open }) => {
    const a = open();
    await a.put('new-1', packOf());
    a.markDelivered('new-1');
    assert.equal(a.pending('new-1'), null, 'takes effect at once');
    await a.flush();
    const b = open();
    assert.equal(b.pending('new-1'), null);
    assert.equal(b.get('new-1').delivered, true);
    assert.equal(b.get('new-1').deliveredAt, T0);
    b.drop('new-1');
    await b.flush();
    assert.equal(open().get('new-1')?.delivered, true, 'dropping never undoes a delivery');
    assert.equal(open().notice('new-1'), null);
  });
});

test('two stores on one directory keep each other\'s packs and deliveries', async () => {
  await withDir(async ({ open }) => {
    const a = open();
    const b = open();
    await Promise.all([
      ...Array.from({ length: 8 }, (_, i) => a.put(`a-${i}`, packOf({ fromTitle: `A${i}` }))),
      ...Array.from({ length: 8 }, (_, i) => b.put(`b-${i}`, packOf({ fromTitle: `B${i}` }))),
    ]);
    const c = open();
    for (let i = 0; i < 8; i += 1) {
      assert.equal(c.get(`a-${i}`)?.fromTitle, `A${i}`);
      assert.equal(c.get(`b-${i}`)?.fromTitle, `B${i}`);
    }
    b.markDelivered('a-0');
    await b.flush();
    assert.equal(a.pending('a-0'), null, 'a delivery by the other process counts');
    await b.remove('a-1');
    a.markDelivered('a-1');
    await a.flush();
    assert.equal(open().get('a-1'), null, 'a removed pack is not written back');
  });
});

test('cap: delivered packs go first, an evicted unused pack is reported', async () => {
  await withDir(async ({ clock, open }) => {
    const a = open({ cap: 2 });
    await a.put('s1', packOf({ at: T0 + 1 }));
    await a.put('s2', packOf({ at: T0 + 2 }));
    a.markDelivered('s2');
    await a.flush();
    clock.t = T0 + 10;
    await a.put('s3', packOf({ at: T0 + 3 }));
    await a.flush();
    assert.ok(open().get('s1'), 'the unused pack outlives a delivered one');
    assert.equal(open().get('s2'), null);
    await a.put('s4', packOf({ at: T0 + 4 }));
    await a.flush();
    assert.equal(open().get('s1'), null);
    assert.equal(open().notice('s1').reason, 'lost');
    assert.ok(open().get('s4'));
  });
});

test('a damaged file never throws, and only its own chat is told', async () => {
  for (const bad of ['', '{"version":1,"pack":{"stageT', '[]', 'null', '{"version":1}', '{"version":99,"pack":{}}']) {
    await withDir(async ({ dir, open }) => {
      const a = open();
      await a.put('new-1', packOf());
      const [file] = packFiles(dir);
      await a.put('new-2', packOf());
      writeFileSync(join(dir, file), bad);
      const b = open();
      assert.equal(b.get('new-1'), null);
      assert.equal(b.pending('new-1'), null);
      assert.equal(b.notice('new-1').reason, 'lost', `reported for ${JSON.stringify(bad)}`);
      assert.ok(b.pending('new-2'), 'other packs are fine');
      await b.sweep();
    });
  }
});

test('when the disk cannot be written the pack still works in this process', async () => {
  await withDir(async ({ home, open }) => {
    mkdirSync(join(home, 'storages'), { recursive: true });
    writeFileSync(join(home, 'storages', 'dsh-slate'), 'a file where the folder should be');
    const a = open();
    const res = await a.put('new-1', packOf());
    assert.equal(res.persisted, false);
    assert.ok(a.pending('new-1'));
    a.markDelivered('new-1');
    assert.equal(a.get('new-1').delivered, true);
    assert.equal(a.notice('other'), null, 'an unusable folder does not mark every chat as lost');
  });
});

test('what reaches the disk is redacted', async () => {
  await withDir(async ({ dir, open }) => {
    await open().put('new-1', {
      ...packOf(),
      fromTitle: `Fix ${homedir()}/work/secret-app`,
      stageText: 'token ghp_abcdefghijklmnop1234567890 in /Users/someone/work/app/config.js',
      memories: ['password=hunter2hunter2', 'C:\\Users\\someone\\app\\main.js'],
      todos: ['see /private/tmp/build-x/out.log'],
    });
    const raw = rawOf(dir);
    assert.ok(raw);
    assert.doesNotMatch(raw, /ghp_abc|hunter2|\/Users\/someone|Users\\\\someone|build-x/);
    assert.ok(!raw.includes(homedir()), 'no home path');
  });
});

test('dismissing the notice is remembered, the chat still never gets the automatic handoff', async () => {
  await withDir(async ({ clock, open }) => {
    await open().put('new-1', packOf());
    clock.t = T0 + 8 * DAY;
    const a = open();
    await a.dismissNotice('new-1');
    assert.equal(a.notice('new-1'), null);
    const b = open();
    assert.equal(b.notice('new-1'), null);
    assert.equal(b.isGone('new-1'), true);
  });
});

// ---- through the engine ----

function makeEngine(home, clock, { settings = {}, services = {} } = {}) {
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
  const step = async (sid, cwd, text = '继续') => {
    const messages = [{ role: 'user', content: [{ type: 'text', text }] }];
    const out = await handlers.get('agent/pre-step')(
      { agent: { id: sid, session: { id: sid, cwd } } },
      async () => ({ kind: 'enter', messages }),
    );
    return out.messages.filter((m) => m.source?.form === 'notice');
  };
  return { engine, step, services };
}

async function withEngines(fn) {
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
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test('restart: the first turn right after start carries the pack, once', async () => {
  await withEngines(async ({ repo, open, close, firstRun, noteNew }) => {
    const pid = await firstRun();
    const second = open();
    second.engine.start(); // not awaited: the first turn races the loading
    noteNew(second, pid);
    const notices = await second.step('sess-new', repo);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].source.purpose, 'relay');
    await close(second);

    const third = open();
    third.engine.start();
    noteNew(third, pid);
    const again = await third.step('sess-new', repo);
    assert.ok(!again.some((m) => m.source.purpose === 'relay'), 'not injected again');
    const ov = await third.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' });
    assert.equal(ov.v3Ledger.relay.incoming.delivered, true, 'what was carried is still shown');
  });
});

test('restart with the automatic handoff switched off: the pack still goes out', async () => {
  await withEngines(async ({ repo, open, firstRun, noteNew }) => {
    const pid = await firstRun();
    const h = open({ settings: { handoffEnabled: false } });
    h.engine.start();
    noteNew(h, pid);
    const notices = await h.step('sess-new', repo);
    assert.equal(notices[0]?.source.purpose, 'relay');
  });
});

for (const kind of ['expired', 'lost']) {
  test(`${kind} pack: no silent automatic handoff, the overlay says so until dismissed`, async () => {
    await withEngines(async ({ repo, clock, open, firstRun, noteNew, relayDir }) => {
      const pid = await firstRun();
      if (kind === 'expired') clock.t = T0 + 8 * DAY;
      else for (const f of packFiles(relayDir)) writeFileSync(join(relayDir, f), '{broken');
      const h = open();
      h.engine.start();
      noteNew(h, pid);
      const notices = await h.step('sess-new', repo);
      assert.ok(!notices.some((m) => ['handoff', 'relay'].includes(m.source.purpose)), 'nothing stands in for the pack');
      const read = async () => (await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' })).v3Ledger.relay;
      const before = await read();
      assert.equal(before.incoming, null);
      assert.equal(before.gone?.reason, kind);
      // The same project's ordinary new chat still gets the automatic handoff.
      Object.assign(h.engine.index.ensure('sess-plain'), { projectId: pid, cwd: repo, turn: 1, live: true });
      assert.equal((await h.step('sess-plain', repo))[0]?.source.purpose, 'handoff');
      await h.engine.endpoints.dismissRelayNotice({ sessionId: 'sess-new' });
      assert.equal((await read()).gone, null);
    });
  });
}

test('only a session that is really gone takes its pack along', async () => {
  await withEngines(async ({ clock, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    const ids = new Set(['sess-1', 'sess-new']);
    const services = {
      workspaceRegistry: { archivedSessionIds: new Set(), list: () => [{ id: 'w', path: '/w', sessionIds: [...ids] }] },
      // The brand-new chat is a blank draft, so the host's list leaves it out.
      typertGateway: { async invoke() { return { items: [] }; } },
    };
    const h = open({ services });
    const handlers = new Map();
    h.engine.tracker.mount({ on: (name, fn) => { handlers.set(name, fn); return () => {}; } });
    const disposed = async () => {
      handlers.get('session/disposed')({ id: 'sess-new' });
      await h.engine.relayPacks.flush?.();
    };
    const has = () => Boolean(createRelayPackStore({ dir: relayDir, now: () => clock.t }).get('sess-new'));

    await h.engine.scheduler.refreshNow();
    await disposed();
    assert.ok(has(), 'a blank chat missing from the list keeps its pack');

    noteNew(h, pid);
    services.workspaceRegistry.archivedSessionIds.add('sess-new');
    ids.delete('sess-new');
    await disposed();
    assert.ok(has(), 'an archived chat keeps its pack');

    services.workspaceRegistry.archivedSessionIds.clear();
    ids.add('sess-new');
    noteNew(h, pid);
    await disposed();
    assert.ok(has(), 'an unloaded chat keeps its pack');

    ids.clear();
    noteNew(h, pid);
    await disposed();
    assert.ok(has(), 'a registry emptied by a shutdown deletes nothing');

    ids.add('sess-1');
    noteNew(h, pid);
    await disposed();
    assert.ok(!has(), 'a deleted chat does not');
    assert.equal(packFiles(relayDir).length, 0, 'and leaves nothing on disk');
  });
});

test('planner: a pack that is gone settles the chat without a handoff', () => {
  const planner = createHandoffPlanner({
    managedStore: { isManaged: () => true, getSnapshot: () => { throw new Error('must not build a brief'); } },
    identity: null,
    index: { get: () => ({ id: 's', turn: 1, projectId: 'p0123456789abcdef' }) },
    getRelay: () => null,
    isRelayGone: () => true,
  });
  assert.equal(planner('s', { id: 's' }, [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]), null);
});
