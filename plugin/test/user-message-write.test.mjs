// The message cache on disk: written a moment after the message, once for several of one chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { createColdLog } from '../src/coldlog.js';
import { createUserMessageCache } from '../src/docs/user-messages.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { ev, fakeHost, writeSessionLog } from './helpers/session-log.mjs';

/** A cache on a clock run by hand. */
function setup(t, options = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-slate-msgs-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  let now = 1_800_000_000_000;
  const timers = new Map();
  let seq = 0;
  const cache = createUserMessageCache({
    root,
    now: () => now,
    setTimer: (fn, ms) => { timers.set(seq += 1, { fn, at: now + ms }); return seq; },
    clearTimer: (id) => timers.delete(id),
    ...options,
  });
  const file = (sid) => join(root, 'v3', 'cache', 'user-messages', `${sid}.json`);
  return {
    root, cache, file,
    texts: (sid) => (existsSync(file(sid)) ? JSON.parse(readFileSync(file(sid), 'utf8')).messages.map((m) => m.text) : null),
    say: (sid, n) => cache.record(sid, { id: `${sid}-${n}`, seq: n, at: now, text: `message ${n}` }),
    /** Move the clock, run what is due, give real writes time to land. */
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = Math.max(now, due[1].at);
        timers.delete(due[0]);
        due[1].fn();
        await Promise.resolve();
        await cache.waitIdle();
      }
      now = end;
      await Promise.resolve();
      await cache.waitIdle();
    },
  };
}

test('a message is not written at once; several within a second are written once, together', async (t) => {
  const x = setup(t);
  x.say('s1', 1);
  await x.pass(900);
  assert.equal(x.texts('s1'), null);
  x.say('s1', 2);
  await x.pass(900);
  assert.equal(x.texts('s1'), null);
  await x.pass(200);
  assert.deepEqual(x.texts('s1'), ['message 1', 'message 2']);
});

test('messages that keep coming are written after five seconds at the latest', async (t) => {
  const x = setup(t);
  for (let n = 1; n <= 7; n += 1) {
    x.say('s1', n);
    await x.pass(800);
    if (n === 5) assert.equal(x.texts('s1'), null);
  }
  assert.ok(x.texts('s1')?.length >= 6);
});

test('a quote not on disk yet is found in memory', async (t) => {
  const x = setup(t);
  x.say('s1', 1);
  assert.equal((await x.cache.verify('s1', { quote: 'message 1' })).ok, true);
  assert.equal(x.texts('s1'), null);
});

test('waiting messages are not pushed out of memory by many other chats', async (t) => {
  const x = setup(t);
  x.say('s1', 1);
  for (let i = 0; i < 300; i += 1) x.cache.recordBatch(`o${i}`, [{ id: 'm', seq: 1, at: 1, text: 'other' }], { persist: false });
  assert.equal(x.cache.getMessages('s1').length, 1);
  assert.equal(x.cache.getMessages('o0').length, 0);
  await x.pass(1000);
  assert.deepEqual(x.texts('s1'), ['message 1']);
});

test('a chat deleted while its write waits is not written back', async (t) => {
  const deleted = new Set();
  const x = setup(t, { isDeleted: async (sid) => deleted.has(sid) });
  x.say('s1', 1);
  x.say('s2', 1);
  deleted.add('s1');
  await x.pass(1000);
  assert.deepEqual([x.texts('s1'), x.texts('s2')], [null, ['message 1']]);
  x.say('s2', 2);
  rmSync(x.file('s2'));
  deleted.add('s2');
  await x.cache.close();
  assert.equal(x.texts('s2'), null);
});

test('closing writes what waits, then nothing more', async (t) => {
  const x = setup(t);
  x.say('s1', 1);
  x.say('s2', 1);
  await x.cache.close();
  assert.deepEqual([x.texts('s1'), x.texts('s2')], [['message 1'], ['message 1']]);
  rmSync(x.file('s1'));
  x.say('s1', 2);
  await x.pass(10_000);
  await x.cache.close();
  assert.equal(x.texts('s1'), null);
});

test('a failed write reaches nobody, and the next message is written again', async (t) => {
  const x = setup(t);
  mkdirSync(join(x.root, 'v3', 'cache'), { recursive: true });
  writeFileSync(join(x.root, 'v3', 'cache', 'user-messages'), 'in the way');
  x.say('s1', 1);
  await x.pass(1000);
  assert.equal(x.cache.getMessages('s1').length, 1);
  rmSync(join(x.root, 'v3', 'cache', 'user-messages'));
  x.say('s1', 2);
  await x.pass(1000);
  assert.deepEqual(x.texts('s1'), ['message 1', 'message 2']);
});

test('after a crash the last message is missing from the cache, and found in the chat log', async (t) => {
  const x = setup(t);
  const repo = join(x.root, 'orders');
  mkdirSync(repo);
  const at = Date.now() - 60_000;
  x.cache.record('s1', { id: 'm1', seq: 1, at, text: 'Keep the list view' });
  await x.pass(1000);
  x.cache.record('s1', { id: 'm2', seq: 2, at, text: 'Use PostgreSQL for storage' });
  // Killed here: the second one never reached the cache.
  assert.deepEqual(x.texts('s1'), ['Keep the list view']);
  const logPath = await writeSessionLog(x.root, repo, 's1', [ev.user('Keep the list view', 'user', at), ev.user('Use PostgreSQL for storage', 'user', at + 1)]);
  const again = createUserMessageCache({ root: x.root, coldlog: createColdLog() });
  assert.equal((await again.verify('s1', { quote: 'use postgresql', logPath })).ok, false);
  assert.equal((await again.verify('s1', { quote: 'Use PostgreSQL', logPath })).ok, true);
  await again.close();
});

test('engine: dispose waits for the last messages, and a chat gone from the board is not written', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-slate-msgs-')));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const repo = join(home, 'orders');
  mkdirSync(repo);
  const engine = createSlateEngine({ get: () => undefined, on: () => () => {}, emit() {} }, { dshHome: home, getSettings: () => ({ ...DEFAULT_SETTINGS }), setTimer: () => null });
  const say = (id) => engine.tracker.handleEvent({ id, cwd: repo }, { type: 'user/message', id: `m-${id}`, seq: 1, time: Date.now(), data: { source: { kind: 'user' }, content: [{ type: 'text', text: `from ${id}` }] } });
  say('kept');
  say('gone');
  engine.index.delete('gone');
  const done = engine.dispose();
  assert.equal(typeof done?.then, 'function');
  await done;
  const files = readdirSync(engine.userMessageCache.cacheDir);
  assert.deepEqual(files, ['kept.json']);
});

test('removeSession removes an existing <sid>.json on disk, waits for any in-flight write, and ignores missing files', async (t) => {
  const x = setup(t);
  x.say('s1', 1);
  await x.pass(1000);
  assert.equal(existsSync(x.file('s1')), true);
  await x.cache.removeSession('s1');
  assert.equal(existsSync(x.file('s1')), false);
  assert.deepEqual(x.cache.getMessages('s1'), []);
  // Removing an already missing session never throws.
  await assert.doesNotReject(() => x.cache.removeSession('missing-session'));
});

test('engine: deleting a session removes its <sid>.json from disk; archiving or closing keeps it', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-slate-msg-del-')));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const repo = join(home, 'orders');
  mkdirSync(repo);
  const ts = Date.now() - 60_000;
  const delLog = await writeSessionLog(home, repo, 'deleted', [ev.turnStart(1, ts), ev.turnEnd({ kind: 'completed' }, ts)]);
  await writeSessionLog(home, repo, 'archived', [ev.turnStart(1, ts), ev.turnEnd({ kind: 'completed' }, ts)]);
  await writeSessionLog(home, repo, 'closed', [ev.turnStart(1, ts), ev.turnEnd({ kind: 'completed' }, ts)]);
  const item = (id) => ({ sessionId: id, updatedAt: ts, cwd: repo, running: false, projections: { values: { title: id } } });
  const host = fakeHost({
    live: ['deleted', 'archived', 'closed'].map((id) => ({ id, header: { cwd: repo } })),
    workspaces: [{ id: 'w', path: repo, sessionIds: ['deleted', 'archived', 'closed'] }],
    list: [item('deleted'), item('archived'), item('closed')],
  });
  const engine = createSlateEngine(host.ctx, {
    dshHome: home,
    getSettings: () => ({ ...DEFAULT_SETTINGS }),
    git: async () => ({ stdout: '', error: 'failed' }),
    branchOf: async () => ({ branch: null }),
    archiveWatchMs: 0,
  });
  t.after(() => engine.dispose());

  for (const id of ['deleted', 'archived', 'closed']) {
    engine.tracker.handleEvent(host.liveMap.get(id), {
      type: 'user/message',
      id: `m-${id}`,
      seq: 1,
      time: Date.now(),
      data: { source: { kind: 'user' }, content: [{ type: 'text', text: `msg for ${id}` }] },
    });
  }
  await engine.userMessageCache.flush();
  const cacheFile = (id) => join(engine.userMessageCache.cacheDir, `${id}.json`);
  assert.deepEqual(['deleted', 'archived', 'closed'].map((id) => existsSync(cacheFile(id))), [true, true, true]);

  // 1. Merely closed: <sid>.json stays.
  const closedSession = host.liveMap.get('closed');
  host.liveMap.delete('closed');
  engine.tracker.handleDisposed(closedSession);
  await engine.reconciler.runFresh();
  await engine.userMessageCache.waitIdle();
  assert.equal(existsSync(cacheFile('closed')), true, 'closed session keeps cache file');

  // 2. Archived: <sid>.json stays.
  host.liveMap.delete('archived');
  host.state.archived = ['archived'];
  await engine.reconciler.runFresh();
  await engine.userMessageCache.waitIdle();
  assert.equal(existsSync(cacheFile('archived')), true, 'archived session keeps cache file');

  // 3. Truly deleted (log gone + unlisted): <sid>.json is removed.
  host.liveMap.delete('deleted');
  rmSync(dirname(delLog), { recursive: true, force: true });
  host.state.list = host.state.list.filter((i) => i.sessionId !== 'deleted');
  await engine.reconciler.runFresh();
  await engine.userMessageCache.waitIdle();
  assert.equal(existsSync(cacheFile('deleted')), false, 'deleted session removes cache file');
  assert.equal(existsSync(cacheFile('archived')), true);
  assert.equal(existsSync(cacheFile('closed')), true);
});
