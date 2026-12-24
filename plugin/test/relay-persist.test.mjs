/**
 * Relay packs (带着进度开新对话) on disk: they outlive a DSH restart for 7 days, the delivered
 * flag included, and a pack that expired or cannot be read is said so in the overlay instead of
 * quietly turning into the automatic handoff.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { acquireFileLock } from '../src/store.js';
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
    const store = createRelayPackStore({ dir, now: () => clock.t, writeWaitMs: 60_000, ...opts });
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
    const later = open();
    await later.sweep();
    assert.equal(later.isGone('unused'), true, 'kept while the chat has not had its first turn');
    await later.markGoneUsed('unused');
    clock.t += 89 * DAY;
    await later.sweep();
    assert.equal(later.isGone('unused'), true);
    clock.t += 2 * DAY;
    await later.sweep();
    assert.equal(packFiles(dir).length, 0, 'cleared 90 days after the first turn');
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

test('cap: only delivered packs are evicted, never one still waiting', async () => {
  await withDir(async ({ clock, open }) => {
    const a = open({ cap: 2 });
    await a.put('s1', packOf({ at: T0 + 1 }));
    await a.put('s2', packOf({ at: T0 + 2 }));
    a.markDelivered('s2');
    await a.flush();
    clock.t = T0 + 10;
    for (const sid of ['s3', 's4', 's5']) await a.put(sid, packOf({ at: clock.t }));
    await a.flush();
    const b = open();
    for (const sid of ['s1', 's3', 's4', 's5']) assert.ok(b.pending(sid), `${sid} still waits`);
    assert.equal(b.get('s2'), null);
    assert.equal(b.notice('s2'), null);
  });
});

test('a delivered pack never turns into "no progress carried over"', async () => {
  await withDir(async ({ dir, clock, open }) => {
    const a = open();
    await a.put('expired', packOf());
    a.markDelivered('expired');
    await a.flush();
    clock.t = T0 + 7 * DAY + 1;
    const b = open();
    assert.equal(b.get('expired'), null);
    assert.equal(b.notice('expired'), null);
    assert.equal(b.isGone('expired'), false);
    await b.flush();
    assert.equal(readdirSync(dir).length, 0, 'nothing left on disk');

    clock.t = T0;
    await a.put('damaged', packOf());
    a.markDelivered('damaged');
    await a.flush();
    writeFileSync(join(dir, packFiles(dir)[0]), '{broken');
    const c = open();
    assert.equal(c.notice('damaged'), null, 'delivery is known even when the file is damaged');
    assert.equal(c.isGone('damaged'), false);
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
      assert.equal(b.notice('new-1').reason, 'unreadable', `reported for ${JSON.stringify(bad)}`);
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

test('a busy lock does not hold the new chat up: the pack works now and is written later', async () => {
  await withDir(async ({ dir, open }) => {
    const release = await acquireFileLock(join(dir, 'relay.lock'));
    const a = open({ writeWaitMs: undefined }); // the product's own limit
    try {
      const started = Date.now();
      const res = await a.put('new-1', packOf());
      assert.ok(Date.now() - started < 3000, `returned after ${Date.now() - started} ms`);
      assert.equal(res.persisted, false);
      assert.ok(a.pending('new-1'));
      assert.equal(open().get('new-1'), null, 'not on disk yet');
    } finally {
      await release();
    }
    await a.flush();
    assert.ok(open().pending('new-1'), 'written once the lock is free');
  });
});

test('a pack with nothing in it is not kept', async () => {
  const empty = packOf({ recap: null, memories: [], todos: [] });
  const redactedAway = { ...empty, stageText: 'ghp_abcdefghijklmnop1234567890', memories: ['/Users/someone/work/app/config.js'] };
  await withDir(async ({ dir, open }) => {
    const a = open();
    for (const pack of [empty, { ...empty, stageText: '  ' }, redactedAway]) {
      await a.put('new-1', pack);
      assert.equal(a.get('new-1'), null);
      assert.equal(a.isGone('new-1'), false);
      assert.equal(packFiles(dir).length, 0);
    }
    await a.put('new-1', { ...empty, todos: ['补测试'] });
    assert.ok(a.pending('new-1'), 'a todo alone is worth carrying');
  });
});

test('a stop between the sent flag and the pack file still counts as delivered', async () => {
  await withDir(async ({ dir, open }) => {
    await open().put('new-1', packOf());
    const [file] = packFiles(dir);
    writeFileSync(join(dir, `${file}.sent`), '{}');
    const b = open();
    assert.equal(b.pending('new-1'), null, 'never sent twice');
    assert.equal(b.get('new-1')?.delivered, true, 'still shown as carried');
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
    assert.doesNotMatch(raw, /ghp_abc|hunter2hunter2|\/Users\/someone|Users\\\\someone|build-x/);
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

const SECRETS = {
  'quoted password': 'password="Zq8kfakevalue99 with spaces and more of it"',
  'sk key': `sk-${'Zq8kfakevalue'.repeat(4)}`,
  bearer: `Authorization: Bearer Zq8kfakevalue${'a1'.repeat(20)}`,
};

for (const [name, secret] of Object.entries(SECRETS)) {
  test(`redaction runs before any cut: ${name} across the limit of every field`, async () => {
    const at = (limit, cut) => `${'progress '.repeat(60).slice(0, limit - cut - 1)} ${secret}`;
    for (const cut of [8, 14, 20, 30]) {
      const packs = {
        summary: { strataOn: true, fold: { topic: 'topic', summary: at(294, cut) } },
        topic: { strataOn: true, fold: { topic: at(300, cut), summary: 's' } },
        recap: { recap: { now: at(300, cut) } },
        title: { fromTitle: at(60, cut) },
        memory: { memories: [{ text: at(150, cut) }] },
        todo: { todos: [{ text: at(120, cut) }] },
      };
      for (const [field, over] of Object.entries(packs)) {
        await withDir(async ({ dir, open }) => {
          await open().put('new-1', packOf(over));
          assert.doesNotMatch(rawOf(dir), /Zq8k/, `${field}, ${cut} characters before the cut`);
        });
      }
    }
  });
}

test('redaction: a secret split over topic and summary, or cut off by whoever wrote it', async () => {
  for (const over of [
    { strataOn: true, fold: { topic: 'password="Zq8kfake', summary: 'Zq8kvalue99" done' } },
    { strataOn: true, fold: { topic: 't', summary: 'used password="Zq8kfake value with no closing quote' } },
    { recap: { now: "token: 'Zq8kfake value cut off" } },
    { memories: [{ text: '-----BEGIN PRIVATE KEY----- Zq8kfake' }] },
  ]) {
    await withDir(async ({ dir, open }) => {
      await open().put('new-1', packOf(over));
      assert.ok(rawOf(dir));
      assert.doesNotMatch(rawOf(dir), /Zq8k/);
    });
  }
});

const cannotLockOut = process.platform === 'win32' || process.getuid?.() === 0 ? 'file modes do not apply here' : false;

test('a file that cannot be opened for a while is never written over', { skip: cannotLockOut }, async () => {
  for (const act of ['dismissNotice', 'markGoneUsed', 'sweep']) {
    await withDir(async ({ dir, clock, open }) => {
      const a = open();
      await a.put('new-1', packOf());
      await a.flush();
      const file = join(dir, packFiles(dir)[0]);
      const old = (T0 - 30 * DAY) / 1000;
      utimesSync(file, old, old);
      chmodSync(file, 0);
      assert.equal(a.notice('new-1').reason, 'unreadable');
      const done = a[act]('new-1');
      // Readable again before the lock was even taken, and after.
      if (act !== 'sweep') chmodSync(file, 0o600);
      await done;
      await a.flush();
      chmodSync(file, 0o600);
      assert.ok(a.pending('new-1'), `${act} left the pack alone: it still goes out`);
      assert.ok(open().pending('new-1'));
      assert.ok(clock.t);
    });
  }
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    const file = join(dir, packFiles(dir)[0]);
    chmodSync(file, 0);
    await a.dismissNotice('new-1');
    assert.equal(a.notice('new-1'), null, 'closed for this run');
    assert.equal(a.isGone('new-1'), true);
    assert.equal(open().notice('new-1').reason, 'unreadable', 'but not on disk');
    chmodSync(file, 0o600);
    assert.ok(a.pending('new-1'), 'closing the notice does not keep the pack back');
    writeFileSync(file, '{broken');
    assert.equal(a.notice('new-1')?.reason, 'unreadable', 'real damage later is a new notice');
  });
});

test('a damaged file that is whole again by the time of the write keeps its pack', async () => {
  for (const act of ['dismissNotice', 'markGoneUsed']) {
    await withDir(async ({ dir, open }) => {
      const a = open();
      await a.put('new-1', packOf());
      await a.flush();
      const file = join(dir, packFiles(dir)[0]);
      const good = readFileSync(file, 'utf8');
      writeFileSync(file, '{broken');
      const release = await acquireFileLock(join(dir, 'relay.lock'));
      const done = a[act]('new-1');
      writeFileSync(file, good);
      await release();
      await done;
      await a.flush();
      assert.ok(a.pending('new-1'), act);
    });
  }
});

test('a record without content is damaged, unless it was delivered', async () => {
  const empty = JSON.stringify({ version: 1, pack: { at: T0, stageText: '', memories: ['[REDACTED]'] } });
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    const file = join(dir, packFiles(dir)[0]);
    writeFileSync(file, empty);
    assert.equal(a.pending('new-1'), null);
    assert.equal(a.notice('new-1')?.reason, 'unreadable');
    writeFileSync(`${file}.sent`, '{}');
    assert.equal(a.notice('new-1'), null);
    assert.equal(a.isGone('new-1'), false);
  });
});

test('an oversized file is damaged, counted in bytes', async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    const file = join(dir, packFiles(dir)[0]);
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    // Under 64 Ki characters, over 64 KiB.
    writeFileSync(file, JSON.stringify({ ...raw, pad: '进'.repeat(40_000) }));
    assert.equal(a.get('new-1'), null);
    assert.equal(a.notice('new-1').reason, 'unreadable');
  });
});

test('closing the notice and starting the chat in two processes keep each other, in either order', async () => {
  for (const order of [['dismissNotice', 'markGoneUsed'], ['markGoneUsed', 'dismissNotice']]) {
    await withDir(async ({ dir, clock, open }) => {
      await open().put('new-1', packOf());
      clock.t = T0 + 8 * DAY;
      const first = open();
      assert.equal(first.isGone('new-1'), true);
      await first.flush();
      const stores = [first, open()];
      // Both read the marker before either writes it.
      await Promise.all(order.map((act, i) => stores[i][act]('new-1')));
      const { gone } = JSON.parse(rawOf(dir));
      assert.equal(gone.seen, true, order.join(' then '));
      assert.equal(gone.usedAt, clock.t, order.join(' then '));
    });
  }
});

test('a marker written meanwhile by another process is merged, not replaced', async () => {
  const day8 = T0 + 8 * DAY;
  for (const { act, at, theirs, want } of [
    { act: 'markGoneUsed', at: day8 + DAY, theirs: { usedAt: day8 }, want: { seen: false, usedAt: day8 } },
    { act: 'markGoneUsed', at: day8, theirs: { usedAt: day8 + DAY }, want: { seen: false, usedAt: day8 } },
    { act: 'markGoneUsed', at: day8, theirs: { seen: true }, want: { seen: true, usedAt: day8 } },
    { act: 'dismissNotice', at: day8, theirs: { usedAt: day8 }, want: { seen: true, usedAt: day8 } },
  ]) {
    await withDir(async ({ dir, clock, open }) => {
      await open().put('new-1', packOf());
      clock.t = day8;
      const a = open();
      a.isGone('new-1');
      await a.flush();
      const file = join(dir, packFiles(dir)[0]);
      const release = await acquireFileLock(join(dir, 'relay.lock'));
      clock.t = at;
      const done = a[act]('new-1'); // read the marker, waits for the lock
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...raw, gone: { ...raw.gone, ...theirs } }));
      await release();
      await done;
      await a.flush();
      const { seen, usedAt } = JSON.parse(readFileSync(file, 'utf8')).gone;
      assert.deepEqual({ seen, usedAt }, want, `${act} after ${JSON.stringify(theirs)}`);
    });
  }
});

test('every failed write has its own retries, and closing tries all of them once more', async () => {
  await withDir(async ({ home, open }) => {
    const blocker = join(home, 'storages', 'dsh-slate');
    mkdirSync(join(home, 'storages'), { recursive: true });
    writeFileSync(blocker, 'x');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const a = open({ retryMs: [20, 20, 200] });
    await a.put('early', packOf());
    await wait(500); // its retries are used up
    await a.put('late', packOf());
    rmSync(blocker);
    for (let i = 0; i < 100 && !open().get('late'); i += 1) await wait(50);
    assert.ok(open().get('late'), 'a later write still gets its retries');
    assert.equal(open().get('early'), null);
    await a.dispose();
    assert.ok(open().get('early'), 'written on the way out, timer or not');
  });
});

test('delivery holds for the pack that was picked, even if its 7 days end meanwhile', async () => {
  await withDir(async ({ clock, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    clock.t = T0 + 7 * DAY;
    const picked = a.pending('new-1');
    clock.t += 1;
    assert.equal(a.pending('new-1'), null);
    a.markDelivered('new-1', picked);
    await a.flush();
    for (const s of [a, open()]) {
      assert.equal(s.notice('new-1'), null);
      assert.equal(s.get('new-1')?.delivered, true);
    }
  });
});

test('removing a chat wins over a delivery not written yet', async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    const release = await acquireFileLock(join(dir, 'relay.lock'));
    a.markDelivered('new-1');
    a.remove('new-1');
    await release();
    await a.flush();
    assert.deepEqual(readdirSync(dir).filter((f) => /\.json/.test(f)), []);
  });
});

test('sweep removes a sent flag whose pack is gone, and only that', async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    a.markDelivered('new-1');
    await a.flush();
    const orphan = join(dir, `${'0'.repeat(32)}.json.sent`);
    writeFileSync(orphan, '{}');
    await a.sweep();
    assert.ok(!existsSync(orphan));
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.sent')).length, 1);
    assert.equal(open().get('new-1').delivered, true);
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

test('nothing to carry: the new chat opens as an ordinary one', async () => {
  await withEngines(async ({ repo, clock, open, noteNew, relayDir }) => {
    const h = open();
    const { engine } = h;
    await engine.managedStore.preloadAll();
    const { projectId: pid } = await engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    Object.assign(engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Empty', turn: 1, live: true });
    const res = await engine.endpoints.startRelaySession({ sessionId: 'sess-1' });
    assert.equal(res.ok, true);
    assert.equal(res.sessionId, 'sess-new');
    assert.equal(packFiles(relayDir).length, 0);
    noteNew(h, pid);
    const read = async () => (await engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' })).v3Ledger.relay;
    assert.equal((await read()).incoming, null, 'no card that promises progress');
    // By its first turn the project has something of its own: an ordinary automatic handoff.
    await engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    await engine.ledgerHooks.onUserText('sess-1', '以后都按 cursor 分页', { id: 'a1' });
    assert.equal((await h.step('sess-new', repo))[0]?.source.purpose, 'handoff');
    clock.t = T0 + 8 * DAY;
    assert.equal((await read()).gone, null);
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

for (const kind of ['expired', 'unreadable']) {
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
      if (kind === 'expired') {
        assert.equal(before.gone.fromSessionId, '', 'the original chat is not known to exist: no way back is offered');
        Object.assign(h.engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, turn: 40 });
        assert.equal((await read()).gone.fromSessionId, 'sess-1');
      }
      // The same project's ordinary new chat still gets the automatic handoff.
      Object.assign(h.engine.index.ensure('sess-plain'), { projectId: pid, cwd: repo, turn: 1, live: true });
      assert.equal((await h.step('sess-plain', repo))[0]?.source.purpose, 'handoff');
      await h.engine.endpoints.dismissRelayNotice({ sessionId: 'sess-new' });
      assert.equal((await read()).gone, null);
    });
  });
}

test('only a session that is really gone takes its pack along', async () => {
  await withEngines(async ({ home, clock, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    const ids = new Set(['sess-1', 'sess-new']);
    const services = {
      workspaceRegistry: { archivedSessionIds: new Set(), list: () => [{ id: 'w', path: '/w', sessionIds: [...ids] }] },
      // The brand-new chat is a blank draft, so the host's list leaves it out.
      typertGateway: { async invoke() { return { items: [] }; } },
    };
    const log = join(home, 'sessions', '--orders--', 'sess-new');
    const h = open({ services });
    const handlers = new Map();
    h.engine.tracker.mount({ on: (name, fn) => { handlers.set(name, fn); return () => {}; } });
    const disposed = async () => {
      handlers.get('session/disposed')({ id: 'sess-new' });
      await h.engine.reconciler.runFresh();
      await new Promise((r) => setTimeout(r, 50));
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
    assert.ok(has(), 'a chat whose log was never written keeps its pack');

    mkdirSync(log, { recursive: true });
    writeFileSync(join(log, 'session.v4.jsonl.zstd'), 'x');
    await h.engine.reconciler.locator.refresh();
    noteNew(h, pid);
    await disposed();
    assert.ok(has(), 'a chat in no workspace, its log still there, keeps its pack');

    rmSync(log, { recursive: true, force: true });
    noteNew(h, pid);
    await disposed();
    assert.ok(!has(), 'a deleted chat does not');
    assert.equal(packFiles(relayDir).length, 0, 'and leaves nothing on disk');
  });
});

test('a pack delivered and then cleared after 7 days shows no notice in the overlay', async () => {
  await withEngines(async ({ repo, clock, open, close, firstRun, noteNew }) => {
    const pid = await firstRun();
    const h = open();
    h.engine.start();
    noteNew(h, pid);
    assert.equal((await h.step('sess-new', repo))[0].source.purpose, 'relay');
    await close(h);
    clock.t = T0 + 8 * DAY;
    const later = open();
    later.engine.start();
    noteNew(later, pid);
    const { relay: r } = (await later.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' })).v3Ledger;
    assert.equal(r.incoming, null);
    assert.equal(r.gone, null);
  });
});

test('crossing the 7 days while the first turn is planned still counts as delivered', async () => {
  await withEngines(async ({ repo, clock, open, firstRun, noteNew }) => {
    const pid = await firstRun();
    clock.t = T0 + 7 * DAY;
    let armed = false;
    const h = open({ settings: { get handoffEnabled() { if (armed) clock.t = T0 + 7 * DAY + 1; return true; } } });
    h.engine.start();
    await h.engine.whenReady();
    noteNew(h, pid);
    armed = true;
    const notices = await h.step('sess-new', repo);
    assert.equal(clock.t, T0 + 7 * DAY + 1);
    assert.equal(notices[0]?.source.purpose, 'relay');
    const { relay: r } = (await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' })).v3Ledger;
    assert.equal(r.gone, null);
    assert.equal(r.incoming?.delivered, true);
  });
});

test('an unreadable pack is only told about in its own chat\'s project', async () => {
  await withEngines(async ({ repo, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    writeFileSync(join(relayDir, packFiles(relayDir)[0]), '{broken');
    const h = open();
    await h.engine.managedStore.preloadAll();
    noteNew(h, pid);
    const otherRepo = join(repo, '..', 'other-app');
    mkdirSync(otherRepo, { recursive: true });
    const { projectId: other } = await h.engine.identity.resolveCwd(otherRepo, { sessionId: 'sess-x' });
    await h.engine.managedStore.ensureProject(other, { name: 'other-app', repoRoot: otherRepo });
    assert.notEqual(other, pid);
    const gone = async (projectId) => (await h.engine.endpoints.getOverlayState({ projectId, sessionId: 'sess-new' })).v3Ledger.relay.gone;
    assert.equal((await gone(pid))?.reason, 'unreadable');
    assert.equal((await gone(pid)).sessionId, 'sess-new', 'the notice names its chat');
    assert.equal(await gone(other), null);
    h.engine.index.delete('sess-new');
    assert.equal((await gone(pid))?.reason, 'unreadable', 'an unknown project is no mismatch');
  });
});

test('overlay: a notice shows only in its own chat and stays closed once dismissed', async () => {
  const { ovRelayGoneKey, ovVisibleRelayGone } = await import('../src/ui/overlay-model.js');
  const gone = { reason: 'unreadable', sessionId: 'a', fromSessionId: '', at: 1 };
  const key = ovRelayGoneKey(gone);
  assert.equal(ovVisibleRelayGone(gone, 'a', []), gone);
  assert.equal(ovVisibleRelayGone(gone, 'b', []), null, 'the last chat\'s notice is not this chat\'s');
  assert.equal(ovVisibleRelayGone({ ...gone, at: 2 }, 'a', [key]), null, 'an older response cannot bring it back');
  assert.ok(ovVisibleRelayGone({ ...gone, reason: 'expired' }, 'a', [key]), 'another reason is another notice');
  assert.equal(ovVisibleRelayGone({ ...gone, sessionId: 'b' }, 'b', [key]).sessionId, 'b');
  assert.equal(ovVisibleRelayGone(null, 'a', []), null);
  assert.equal(ovVisibleRelayGone(gone, null, []), null);
});

test('a pack that was unreadable for a while still goes out after its notice was closed', { skip: cannotLockOut }, async () => {
  await withEngines(async ({ repo, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    const file = join(relayDir, packFiles(relayDir)[0]);
    const h = open();
    h.engine.start();
    await h.engine.whenReady();
    noteNew(h, pid);
    chmodSync(file, 0);
    const goneNow = async () => (await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' })).v3Ledger.relay.gone;
    assert.equal((await goneNow())?.reason, 'unreadable');
    assert.equal((await h.engine.endpoints.dismissRelayNotice({ sessionId: 'sess-new' })).ok, true);
    assert.equal(await goneNow(), null);
    assert.deepEqual(await h.step('sess-new', repo), [], 'and no automatic handoff meanwhile');
    await h.engine.relayPacks.flush();
    chmodSync(file, 0o600);
    assert.equal((await h.step('sess-new', repo))[0]?.source.purpose, 'relay');
  });
});

test('a password whose closing quote was cut off before it got here stays out of the file', async () => {
  await withEngines(async ({ repo, open, relayDir }) => {
    const h = open();
    await h.engine.managedStore.preloadAll();
    const { projectId: pid } = await h.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    await h.engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    Object.assign(h.engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Orders paging', turn: 40, live: true, lastEventAt: T0 - 1000 });
    // Todos are cut to 300 characters when stored, before any redaction: the closing quote is lost.
    await h.engine.managedStore.addTodoItem(pid, { text: `rotate password="Zq8kfake value ${'more words '.repeat(40)}"` });
    const stored = h.engine.managedStore.getSnapshot(pid);
    assert.match(JSON.stringify(stored.todos), /Zq8k/, 'the shape under test: cut without its closing quote');
    assert.equal((await h.engine.endpoints.startRelaySession({ sessionId: 'sess-1' })).ok, true);
    assert.match(rawOf(relayDir), /rotate password/);
    assert.doesNotMatch(rawOf(relayDir), /Zq8k|more words/);
  });
});

const userMsg = (text) => ({ role: 'user', content: [{ type: 'text', text }] });
const answer = { role: 'assistant', content: [{ type: 'text', text: 'a' }] };
const otherNotice = { role: 'user', content: [{ type: 'text', text: 'n' }], source: { kind: 'dsh-other', form: 'notice' } };

function waitingPlanner(pack, rec = { id: 's', turn: 1 }) {
  const delivered = [];
  let pending = pack;
  const planner = createHandoffPlanner({
    managedStore: { isManaged: () => false, getSnapshot: () => null },
    identity: null,
    index: { get: () => rec, values: () => [] },
    getRelay: () => pending,
    onHandoff: (b) => { delivered.push(b); pending = null; },
    onRelayAlreadyCarried: () => { pending = null; },
  });
  return { planner, delivered, waiting: () => Boolean(pending) };
}

test('a readable pack that could not go out this time waits for the next message', () => {
  const { planner, delivered, waiting } = waitingPlanner(packOf());
  assert.equal(planner('s', { id: 's' }, [userMsg('1'), otherNotice], { hasOtherNotice: true, hasSlateNotice: false }), null);
  assert.ok(waiting());
  const notice = planner('s', { id: 's' }, [userMsg('1'), otherNotice, answer, userMsg('2')], { hasOtherNotice: false, hasSlateNotice: false });
  assert.equal(notice?.source.purpose, 'relay');
  assert.equal(delivered.length, 1);
});

test('a chat past its first turn still gets the pack it never received', () => {
  const { planner, delivered } = waitingPlanner(packOf(), { id: 's', turn: 5 });
  assert.equal(planner('s', { id: 's' }, [userMsg('1'), answer, userMsg('2')])?.source.purpose, 'relay');
  assert.equal(delivered.length, 1);
});

test('a pack already in the conversation is not sent again, even if its flag was never saved', () => {
  const { planner, delivered, waiting } = waitingPlanner(packOf(), { id: 's', turn: 2 });
  const carried = { ...userMsg('x'), source: { kind: 'dsh-slate', form: 'notice', purpose: 'relay' } };
  assert.equal(planner('s', { id: 's' }, [userMsg('1'), carried, answer, userMsg('2')]), null);
  assert.equal(delivered.length, 0);
  assert.equal(waiting(), false, 'recorded as delivered instead');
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
