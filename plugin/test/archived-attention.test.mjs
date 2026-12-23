// An archived (or deleted) session leaves the dock and the overlay at once, whatever state
// it was in; an unarchived one comes back while it still needs you (0.3.4 user report:
// 「归档后 Slate 还是提示我有一个待审批」).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { dockAttentionTotal, dockCounts, dockOthers } from '../src/dock-model.js';
import { appendSessionEvents, ev, fakeHost, writeSessionLog } from './helpers/session-log.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WATCH_MS = 20;
const SETTLE_MS = 400;

async function withHome(fn) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'dsh-slate-arch-')));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** Wait until `check()` is truthy or `ms` passes; returns the last value. */
async function waitFor(check, ms = SETTLE_MS) {
  const until = Date.now() + ms;
  let v = check();
  while (!v && Date.now() < until) {
    await sleep(10);
    v = check();
  }
  return v;
}

/**
 * One session `s1` in `state`, plus a quiet done session `s2` in the same workspace.
 * approval / question are live (events + pending poll); error / failing / interrupted come
 * from the cold log of a session no longer held live.
 */
async function setup(home, state, { watchMs = WATCH_MS } = {}) {
  const repo = join(home, 'repos', 'Proj');
  await mkdir(repo, { recursive: true });
  const live = state === 'approval' || state === 'question';
  // A cold turn left open reads interrupted only once it is old; live ones happen now.
  const t = live ? Date.now() : Date.now() - 60 * 60 * 1000;
  const byState = {
    approval: [ev.user('go', 'user', t), ev.turnStart(1, t), ev.bash('c1', 'rm -rf build', t), ev.asked('a1', 'c1', 'bash', t)],
    question: [ev.user('go', 'user', t), ev.turnStart(1, t)],
    error: [ev.turnStart(1, t), ev.turnEnd({ kind: 'error', error: { message: '429 rate limited', code: 'RATE_LIMIT' } }, t)],
    failing: [ev.turnStart(1, t), ev.bash('c1', 'npm test', t), ev.result('c1', '[stderr]\nnot ok\n[exit code: 1]', { time: t }), ev.turnEnd({ kind: 'completed' }, t)],
    interrupted: [ev.turnStart(1, t), ev.bash('c1', 'npm run build', t)],
  };
  const events = byState[state];
  const logFile = await writeSessionLog(home, repo, 's1', events);
  await writeSessionLog(home, repo, 's2', [ev.turnStart(1, t), ev.turnEnd({ kind: 'completed' }, t)]);
  const s1 = { id: 's1', header: { cwd: repo } };
  const s2 = { id: 's2', header: { cwd: repo } };
  const item = (id, running) => ({ sessionId: id, updatedAt: t, cwd: repo, running, projections: { values: { title: `T ${id}` } } });
  const host = fakeHost({
    live: live ? [s1, s2] : [s2],
    workspaces: [{ id: 'w', path: repo, sessionIds: ['s1', 's2'] }],
    list: [item('s1', live), item('s2', false)],
    pending: state === 'question' ? [{ event: 'user-questions/request', agentId: 's1' }] : [],
  });
  const engine = createSlateEngine(host.ctx, {
    getSettings: () => DEFAULT_SETTINGS,
    dshHome: home,
    git: async () => ({ stdout: '', error: 'failed' }),
    branchOf: async () => ({ branch: null }),
    archiveWatchMs: watchMs,
  });
  await engine.reconciler.run();
  if (live) for (const e of events) engine.tracker.handleEvent(s1, e);
  if (state === 'question') engine.tracker.pollPending();
  const stateOf = (id = 's1') => engine.hub.current().sessions.find((s) => s.id === id)?.state;
  assert.equal(await waitFor(() => stateOf() === state), true, `s1 starts as ${state}`);
  return { host, engine, s1, s2, stateOf, repo, logFile };
}

function dockAttention(snapshot) {
  return dockAttentionTotal(dockCounts(dockOthers(snapshot, 'current-session')));
}

for (const state of ['approval', 'question', 'error', 'failing', 'interrupted']) {
  test(`archive: a session in ${state} leaves the snapshot (dock counts, overlay list) without waiting for a timed reconcile`, async () => {
    await withHome(async (home) => {
      const { host, engine, stateOf } = await setup(home, state);
      assert.equal(dockAttention(engine.hub.current()), 1);
      host.state.archived = ['s1'];
      const gone = await waitFor(() => stateOf() === undefined);
      assert.equal(gone, true, `archived ${state} session still on the board as ${stateOf()}`);
      assert.equal(dockAttention(engine.hub.current()), 0, 'dock attention count drops to 0');
      assert.equal(stateOf('s2'), 'done', 'the other session stays');
      engine.dispose();
    });
  });
}

test('archive: the snapshot drops an archived session on its next build, even before the archive watcher or a reconcile notices', async () => {
  await withHome(async (home) => {
    const { host, engine, s2, stateOf } = await setup(home, 'approval', { watchMs: 60_000 });
    host.state.archived = ['s1'];
    // Any other change rebuilds the snapshot.
    engine.tracker.handleEvent(s2, ev.turnStart(2, Date.now()));
    assert.equal(stateOf('s2'), 'running');
    assert.equal(stateOf(), undefined, 'archived approval must not survive a rebuild');
    engine.dispose();
  });
});

test('archive: a late event from the archived live session does not bring it back', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, stateOf } = await setup(home, 'approval', { watchMs: 60_000 });
    host.state.archived = ['s1'];
    await engine.reconciler.run();
    assert.equal(stateOf(), undefined);
    // The host re-sends the pending approval (or any other tracked event) after the archive.
    engine.tracker.handleEvent(s1, ev.asked('a1', 'c1', 'bash', Date.now()));
    host.state.pending = [{ event: 'approval/request', agentId: 's1' }];
    engine.tracker.pollPending();
    await sleep(80);
    assert.equal(stateOf(), undefined, 'the tracker recreated the archived session');
    engine.dispose();
  });
});

test('unarchive: a still-pending approval shows again without a manual refresh', async () => {
  await withHome(async (home) => {
    const { host, engine, stateOf } = await setup(home, 'approval');
    host.state.pending = [{ event: 'approval/request', agentId: 's1' }];
    host.state.archived = ['s1'];
    assert.equal(await waitFor(() => stateOf() === undefined), true);
    host.state.archived = [];
    assert.equal(await waitFor(() => stateOf() === 'approval'), true, `after unarchive: ${stateOf()}`);
    assert.equal(dockAttention(engine.hub.current()), 1);
    engine.dispose();
  });
});

test('unarchive: an approval answered before the archive does not come back', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, stateOf, logFile } = await setup(home, 'approval');
    const answered = [ev.decided('a1', 'allowed-once', Date.now()), ev.turnEnd({ kind: 'completed' }, Date.now())];
    await appendSessionEvents(logFile, answered);
    for (const e of answered) engine.tracker.handleEvent(s1, e);
    assert.equal(await waitFor(() => stateOf() === 'done'), true);
    host.state.archived = ['s1'];
    assert.equal(await waitFor(() => stateOf() === undefined), true);
    host.state.archived = [];
    assert.equal(await waitFor(() => stateOf() !== undefined), true);
    assert.notEqual(stateOf(), 'approval');
    engine.dispose();
  });
});

test('delete: a session removed from its workspace and disposed leaves the board without waiting for a timed reconcile', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, repo, stateOf } = await setup(home, 'approval');
    host.state.workspaces = [{ id: 'w', path: repo, sessionIds: ['s2'] }];
    host.state.list = host.state.list.filter((i) => i.sessionId !== 's1');
    host.liveMap.delete('s1');
    engine.tracker.handleDisposed(s1);
    const gone = await waitFor(() => stateOf() === undefined);
    assert.equal(gone, true, `deleted session still on the board as ${stateOf()}`);
    assert.equal(dockAttention(engine.hub.current()), 0);
    engine.dispose();
  });
});
