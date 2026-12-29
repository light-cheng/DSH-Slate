/**
 * Relay packs when two DSH processes share one DSH_HOME, when a write fails, and when a process
 * ends halfway (OCR findings 7, 11, 13, 16, 17, 18 on PR #77).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHandoffPlanner } from '../src/handoff/brief.js';
import { acquireFileLock } from '../src/store.js';
import { DAY, packFiles, packOf, rawOf, T0, withDir, withEngines } from './helpers/relay-harness.mjs';

const RELAY_JS = new URL('../src/handoff/relay.js', import.meta.url).href;
const noModes = process.platform === 'win32' || process.getuid?.() === 0 ? 'file modes do not apply here' : false;
const relayNotice = { role: 'user', content: [{ type: 'text', text: 'progress' }], source: { kind: 'dsh-slate', form: 'notice', purpose: 'relay' } };
const purposes = (notices) => notices.map((m) => m.source.purpose);
const relayState = async (h, pid) => (await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-new' })).v3Ledger.relay;
/** A `sessions` service holding one chat with this history. */
const loaded = (history) => ({ sessions: { get: (id) => (id === 'sess-new' ? { id, deriveMessages: () => history } : undefined) } });
const lockOf = (dir) => acquireFileLock(join(dir, 'relay.lock'));

/** Another DSH process that is about to send the pack, and ends before anything else is written. */
function claimAndDie(dir, sid, at = T0) {
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { createRelayPackStore } = await import(${JSON.stringify(RELAY_JS)});
    const store = createRelayPackStore({ dir: ${JSON.stringify(dir)}, now: () => ${at} });
    store.pending(${JSON.stringify(sid)});
    if (store.claim && !store.claim(${JSON.stringify(sid)})) process.exit(3);
    process.exit(0);
  `], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
}

// ---- 7: closing the notice ----

test('#7 closing the notice while the disk is busy: said so, still there, and closable', async () => {
  await withEngines(async ({ clock, open, close, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    clock.t = T0 + 8 * DAY;
    const h = open();
    await h.engine.managedStore.preloadAll();
    noteNew(h, pid);
    assert.equal((await relayState(h, pid)).gone?.reason, 'expired');
    await h.engine.relayPacks.flush();
    const release = await lockOf(relayDir);
    try {
      const started = Date.now();
      const res = await h.engine.endpoints.dismissRelayNotice({ sessionId: 'sess-new' });
      assert.ok(Date.now() - started < 3000, 'the click does not hang');
      assert.equal(res.ok, true);
      assert.equal(res.saved, false, 'not reported as saved');
      const { gone } = await relayState(h, pid);
      assert.equal(gone?.reason, 'expired', 'the notice stays');
      assert.equal(gone.unsaved, true, 'and says why');
    } finally {
      await release();
    }
    assert.equal((await h.engine.endpoints.dismissRelayNotice({ sessionId: 'sess-new' })).saved, true, 'pressing again saves it');
    assert.equal((await relayState(h, pid)).gone, null);
    await close(h);
    const later = open();
    await later.engine.managedStore.preloadAll();
    noteNew(later, pid);
    assert.equal((await relayState(later, pid)).gone, null, 'closed after a restart too');
  });
});

test('#7 a write that failed is tried again behind it, and the notice then goes by itself', { skip: noModes }, async () => {
  await withDir(async ({ dir, clock, open }) => {
    await open().put('new-1', packOf());
    clock.t = T0 + 8 * DAY;
    const a = open({ retryMs: [300] });
    assert.ok(a.isGone('new-1'));
    await a.flush();
    chmodSync(dir, 0o500);
    try {
      assert.equal(await a.dismissNotice('new-1'), false);
      assert.equal(a.notice('new-1')?.unsaved, true);
    } finally {
      chmodSync(dir, 0o700);
    }
    for (let i = 0; i < 60 && a.notice('new-1'); i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.equal(a.notice('new-1'), null);
    assert.equal(open().notice('new-1'), null);
  });
});

test('#7 closing the notice of a file that cannot be opened survives a restart, the file untouched', { skip: noModes }, async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    const file = join(dir, packFiles(dir)[0]);
    const before = readFileSync(file, 'utf8');
    chmodSync(file, 0);
    assert.equal(await a.dismissNotice('new-1'), true);
    assert.equal(open().notice('new-1'), null);
    chmodSync(file, 0o600);
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.ok(open().pending('new-1'), 'and the pack still goes out');
  });
});

// ---- 11: the new chat opened, its pack is not on disk ----

test('#11 a pack that is not on disk yet is said to be so, until it is', async () => {
  await withEngines(async ({ repo, open, noteNew, relayDir }) => {
    const h = open();
    await h.engine.managedStore.preloadAll();
    const { projectId: pid } = await h.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    await h.engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    Object.assign(h.engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Orders paging', turn: 40, live: true });
    await h.engine.ledgerHooks.onUserText('sess-1', '以后都按 cursor 分页', { id: 'a1' });
    const release = await lockOf(relayDir);
    try {
      const started = Date.now();
      const res = await h.engine.endpoints.startRelaySession({ sessionId: 'sess-1' });
      assert.ok(Date.now() - started < 3000, 'the new chat is not held up');
      assert.equal(res.ok, true);
      assert.equal(res.unsaved, true);
      noteNew(h, pid);
      const { incoming } = await relayState(h, pid);
      assert.equal(incoming.delivered, false);
      assert.equal(incoming.unsaved, true, 'the card says so too');
    } finally {
      await release();
    }
    await h.engine.relayPacks.flush();
    assert.equal((await relayState(h, pid)).incoming.unsaved, false, 'over once written');
  });
});

test('#11 a saved pack and an empty one carry no warning', async () => {
  await withEngines(async ({ repo, open }) => {
    const h = open();
    await h.engine.managedStore.preloadAll();
    const { projectId: pid } = await h.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    Object.assign(h.engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Empty', turn: 1, live: true });
    assert.equal((await h.engine.endpoints.startRelaySession({ sessionId: 'sess-1' })).unsaved, false, 'nothing to lose');
    await h.engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    await h.engine.ledgerHooks.onUserText('sess-1', '以后都按 cursor 分页', { id: 'a1' });
    assert.equal((await h.engine.endpoints.startRelaySession({ sessionId: 'sess-1' })).unsaved, false);
  });
});

// ---- 13: two processes start the same chat ----

test('#13 two engines stepping one new chat at once: carried once, and no automatic handoff beside it', async () => {
  await withEngines(async ({ repo, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    const pair = [open(), open()];
    for (const h of pair) {
      await h.engine.managedStore.preloadAll();
      noteNew(h, pid);
    }
    // Neither can write down that it delivered: only the claim keeps them apart.
    const release = await lockOf(relayDir);
    try {
      const out = await Promise.all(pair.map((h) => h.step('sess-new', repo)));
      assert.deepEqual(out.flatMap(purposes), ['relay']);
    } finally {
      await release();
    }
    for (const h of pair) await h.engine.relayPacks.flush();
    for (const h of pair) {
      assert.deepEqual(purposes(await h.step('sess-new', repo, '再来')), [], 'nor later');
      assert.equal((await relayState(h, pid)).incoming.delivered, true);
    }
    assert.equal(readdirSync(relayDir).filter((f) => f.includes('.claim')).length, 0, 'claims are cleaned up');
  });
});

test('#13 the process that claimed the pack died before the chat had it: another one sends it', async () => {
  await withEngines(async ({ repo, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    claimAndDie(relayDir, 'sess-new');
    const pair = [open(), open()];
    for (const h of pair) {
      await h.engine.managedStore.preloadAll();
      noteNew(h, pid);
    }
    const out = await Promise.all(pair.map((h) => h.step('sess-new', repo)));
    assert.deepEqual(out.flatMap(purposes), ['relay'], 'only one takes the claim over');
  });
});

test('#13 a claim holds while its process lives, for 15 minutes at most', async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    const claim = join(dir, `${packFiles(dir)[0]}.claim.1`);
    writeFileSync(claim, JSON.stringify({ pid: process.ppid, owner: 'someone-else' }));
    assert.equal(a.claim('new-1'), false);
    const old = Date.now() / 1000 - 16 * 60;
    utimesSync(claim, old, old);
    assert.equal(a.claim('new-1'), true, 'a reused pid does not keep the progress back for good');
    assert.equal(open().claim('new-1'), false, 'now it is held again');
    // Cut off while being written: its process may still be at it, for a moment.
    writeFileSync(join(dir, `${packFiles(dir)[0]}.claim.2`), '');
    assert.equal(open().claim('new-1'), false);
    const minute = Date.now() / 1000 - 60;
    utimesSync(join(dir, `${packFiles(dir)[0]}.claim.2`), minute, minute);
    assert.equal(open().claim('new-1'), true);
  });
});

test('#13 a claim taken after the pack was delivered or removed is no claim', async () => {
  for (const act of ['markDelivered', 'remove']) {
    await withDir(async ({ dir, open }) => {
      const a = open();
      const b = open();
      await a.put('new-1', packOf());
      assert.ok(b.pending('new-1'), 'read before');
      a[act]('new-1');
      await a.flush();
      assert.equal(b.claim('new-1'), false, act);
      assert.equal(readdirSync(dir).filter((f) => f.includes('.claim')).length, 0);
    });
  }
});

test('#13 a disk that takes no claims does not keep the progress back', { skip: noModes }, async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    await a.flush();
    chmodSync(dir, 0o500);
    try {
      assert.equal(a.claim('new-1'), true);
    } finally {
      chmodSync(dir, 0o700);
    }
  });
});

// ---- 16: carried, but the process ended before it was written down ----

test('#16 carried and never written down: no "not carried" after 7 days, before or after the next message', async () => {
  for (const first of ['overlay', 'step']) {
    await withEngines(async ({ repo, clock, open, firstRun, noteNew, relayDir }) => {
      const pid = await firstRun();
      claimAndDie(relayDir, 'sess-new');
      clock.t = T0 + 8 * DAY;
      const history = [{ role: 'user', content: [{ type: 'text', text: '继续' }] }, relayNotice, { role: 'assistant', content: [{ type: 'text', text: '好' }] }];
      const h = open({ services: loaded(history) });
      await h.engine.managedStore.preloadAll();
      await h.engine.relayPacks.sweep();
      noteNew(h, pid);
      if (first === 'overlay') assert.equal((await relayState(h, pid)).gone, null);
      assert.deepEqual(purposes(await h.step('sess-new', repo, '下一句', history)).filter((p) => p !== 'cross-sync'), []);
      assert.equal((await relayState(h, pid)).gone, null);
      await h.engine.relayPacks.flush();
      assert.equal(packFiles(relayDir).length, 0, 'the obsolete marker is cleared');
      // Even where the history is not at hand.
      const later = open();
      await later.engine.managedStore.preloadAll();
      noteNew(later, pid);
      assert.equal((await relayState(later, pid)).gone, null);
    });
  }
});

test('#16 a claimed pack of a chat that is not loaded: nothing is said until its history is known', async () => {
  await withEngines(async ({ repo, clock, open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    claimAndDie(relayDir, 'sess-new');
    clock.t = T0 + 8 * DAY;
    const h = open();
    await h.engine.managedStore.preloadAll();
    noteNew(h, pid);
    assert.equal((await relayState(h, pid)).gone, null, 'cannot tell yet');
    // The message shows it was never carried.
    assert.deepEqual(purposes(await h.step('sess-new', repo)), []);
    assert.equal((await relayState(h, pid)).gone?.reason, 'expired');
    await h.engine.relayPacks.flush();
    const later = open();
    await later.engine.managedStore.preloadAll();
    noteNew(later, pid);
    assert.equal((await relayState(later, pid)).gone?.reason, 'expired', 'and that is remembered');
  });
});

test('#16 within the 7 days: the card does not promise what the chat already has', async () => {
  await withEngines(async ({ open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    claimAndDie(relayDir, 'sess-new');
    const h = open({ services: loaded([relayNotice]) });
    await h.engine.managedStore.preloadAll();
    noteNew(h, pid);
    assert.equal((await relayState(h, pid)).incoming?.delivered, true);
  });
});

test('#16 carried, then the file was damaged: no notice, and the file is left as it is', async () => {
  await withEngines(async ({ open, firstRun, noteNew, relayDir }) => {
    const pid = await firstRun();
    const file = join(relayDir, packFiles(relayDir)[0]);
    writeFileSync(file, '{broken');
    const h = open({ services: loaded([relayNotice]) });
    await h.engine.managedStore.preloadAll();
    noteNew(h, pid);
    assert.equal((await relayState(h, pid)).gone, null);
    await h.engine.relayPacks.flush();
    assert.equal(readFileSync(file, 'utf8'), '{broken');
    const later = open();
    await later.engine.managedStore.preloadAll();
    noteNew(later, pid);
    assert.equal((await relayState(later, pid)).gone, null);
  });
});

// ---- 17: the other process had the first turn before the pack was on disk ----

test('#17 a pack that lands after the first turn is carried by the next message', async () => {
  await withEngines(async ({ repo, open, noteNew, relayDir }) => {
    const a = open();
    const b = open();
    await a.engine.managedStore.preloadAll();
    const { projectId: pid } = await a.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    await a.engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    Object.assign(a.engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Orders paging', turn: 40, live: true });
    await a.engine.ledgerHooks.onUserText('sess-1', '以后都按 cursor 分页', { id: 'a1' });
    const release = await lockOf(relayDir);
    try {
      assert.equal((await a.engine.endpoints.startRelaySession({ sessionId: 'sess-1' })).ok, true);
      await b.engine.managedStore.preloadAll();
      noteNew(b, pid);
      assert.ok(!purposes(await b.step('sess-new', repo)).includes('relay'), 'not visible to the other process yet');
    } finally {
      await release();
    }
    await a.engine.relayPacks.flush();
    b.engine.index.ensure('sess-new').turn = 2;
    const history = [{ role: 'user', content: [{ type: 'text', text: '继续' }] }, { role: 'assistant', content: [{ type: 'text', text: '好' }] }];
    assert.deepEqual(purposes(await b.step('sess-new', repo, '第二句', history)), ['relay']);
    assert.equal((await relayState(b, pid)).incoming.delivered, true, 'the card no longer waits');
    assert.ok(!purposes(await b.step('sess-new', repo, '第三句', history)).includes('relay'), 'once');
  });
});

// ---- 18: the chat is deleted while another process still has its pack to write ----

test('#18 a pack still queued when its chat is deleted is never written', async () => {
  // Who gets the lock first is chance: a few rounds see both orders.
  for (let round = 0; round < 4; round += 1) {
    await withDir(async ({ dir, open }) => {
      const a = open({ writeWaitMs: 20 });
      const b = open();
      const release = await lockOf(dir);
      assert.equal((await a.put('new-1', packOf())).persisted, false);
      const removed = b.remove('new-1');
      await release();
      await removed;
      await a.flush();
      await b.flush();
      assert.equal(packFiles(dir).length, 0);
      assert.equal(a.get('new-1'), null, 'gone in the writer too');
      assert.equal(open().get('new-1'), null);
    });
  }
});

test('#18 the deletion is remembered for 7 days, without any content, then swept', async () => {
  await withDir(async ({ dir, open }) => {
    const b = open();
    await b.remove('new-1');
    const c = open();
    await c.put('new-1', packOf());
    await c.flush();
    assert.equal(packFiles(dir).length, 0);
    assert.equal(rawOf(dir), '');
    const [note] = readdirSync(dir).filter((f) => f.endsWith('.json.removed'));
    assert.ok(note);
    await b.sweep();
    assert.ok(existsSync(join(dir, note)));
    const old = (Date.now() - 8 * DAY) / 1000;
    utimesSync(join(dir, note), old, old);
    await b.sweep();
    assert.deepEqual(readdirSync(dir), []);
  });
});

test('#18 deleting a chat also clears a delivered pack whose file is damaged', async () => {
  await withDir(async ({ dir, open }) => {
    const a = open();
    await a.put('new-1', packOf());
    a.markDelivered('new-1');
    await a.flush();
    writeFileSync(join(dir, packFiles(dir)[0]), '{broken');
    await open().remove('new-1');
    assert.deepEqual(readdirSync(dir).filter((f) => !f.endsWith('.removed')), []);
  });
});

test('#18 a deletion cut off halfway is finished by the next sweep, and never undone', async () => {
  await withDir(async ({ dir, open }) => {
    await open().put('new-1', packOf());
    const [file] = packFiles(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${file}.removed`), '{}');
    const b = open();
    assert.equal(b.get('new-1'), null);
    assert.equal(b.notice('new-1'), null);
    await b.sweep();
    assert.equal(packFiles(dir).length, 0);
  });
});

// ---- The history is only read where a pack or a marker asks for it ----

for (const handoffEnabled of [true, false]) {
  test(`an ordinary chat's history is not read again at every step (automatic handoff ${handoffEnabled ? 'on' : 'off'})`, async () => {
    await withEngines(async ({ repo, open }) => {
      const h = open({ settings: { handoffEnabled } });
      await h.engine.managedStore.preloadAll();
      const { projectId: pid } = await h.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
      await h.engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
      const settings = () => ({ handoffEnabled });
      const planned = (session, messages, reads, deps = {}) => {
        const plan = createHandoffPlanner({
          getSettings: settings, identity: h.engine.identity, index: h.engine.index, managedStore: h.engine.managedStore, ...deps,
        });
        for (let i = 0; i < 20; i += 1) plan(session.id, session, messages, deps.step);
        return reads();
      };
      const chat = (history) => {
        let n = 0;
        return [{ id: 'plain', cwd: repo, deriveMessages: () => { n += 1; return history; } }, history, () => n];
      };
      const long = [];
      for (let i = 0; i < 50; i += 1) {
        long.push({ role: 'user', content: [{ type: 'text', text: 'a' }] }, { role: 'assistant', content: [{ type: 'text', text: 'b' }] });
      }
      // On: once, to see whether this is the first turn, as before.
      const limit = handoffEnabled ? 1 : 0;
      assert.ok(planned(...chat(long)) <= limit, 'a long chat');
      assert.ok(planned(...chat([long[0]])) <= limit, 'a new chat');
      assert.ok(planned(...chat([long[0]]), { step: { hasOtherNotice: true } }) <= limit, 'a first turn that keeps yielding');
      assert.ok(planned(...chat(long), { isRelayGone: () => true }) <= 1, 'a chat whose pack expired');
    });
  });
}

test('#11 whether a new chat\'s progress is saved can be asked for that chat alone', async () => {
  await withEngines(async ({ repo, open, relayDir }) => {
    const h = open();
    await h.engine.managedStore.preloadAll();
    const { projectId: pid } = await h.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    await h.engine.managedStore.ensureProject(pid, { name: 'orders-api', repoRoot: repo });
    Object.assign(h.engine.index.ensure('sess-1'), { projectId: pid, cwd: repo, listTitle: 'Orders paging', turn: 40, live: true });
    await h.engine.ledgerHooks.onUserText('sess-1', '以后都按 cursor 分页', { id: 'a1' });
    const state = async (sessionId = 'sess-new') => (await h.engine.endpoints.getRelaySaveState({ sessionId })).state;
    const release = await lockOf(relayDir);
    try {
      assert.equal((await h.engine.endpoints.startRelaySession({ sessionId: 'sess-1' })).unsaved, true);
      assert.equal(await state(), 'unsaved');
    } finally {
      await release();
    }
    await h.engine.relayPacks.flush();
    assert.equal(await state(), 'saved');
    assert.equal(await state('sess-other'), 'none', 'no pack: not called saved');
    await assert.rejects(h.engine.endpoints.getRelaySaveState({}), /sessionId/);
  });
});
