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
import { listHostSessions } from '../src/discovery.js';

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
async function setup(home, state, { watchMs = WATCH_MS, engineOptions = {} } = {}) {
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
    ...engineOptions,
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
    assert.equal(engine.index.has('s1'), false, 'no record for the archived session in the engine index');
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

// ---- #73 follow-up (OCR review of 2624af1): edge cases of the archive watcher ----

/** A `session/list` the test can hold (gate) or fail once, around the real one. */
function controlledList() {
  const ctl = { gate: null, failNext: false, calls: 0 };
  ctl.listSessions = async (ctx) => {
    ctl.calls += 1;
    if (ctl.gate) await ctl.gate;
    if (ctl.failNext) {
      ctl.failNext = false;
      throw new Error('session/list failed');
    }
    return listHostSessions(ctx);
  };
  ctl.hold = () => {
    let release;
    ctl.gate = new Promise((r) => { release = r; });
    return () => { ctl.gate = null; release(); };
  };
  return ctl;
}

test('A: unarchive while a reconcile is in flight brings the session back without another reconcile', async () => {
  await withHome(async (home) => {
    const ctl = controlledList();
    const { host, engine, stateOf } = await setup(home, 'approval', { engineOptions: { listSessions: ctl.listSessions } });
    host.state.archived = ['s1'];
    assert.equal(await waitFor(() => stateOf() === undefined), true);
    await sleep(60);
    // A cycle starts while s1 is still archived (it read the old archived set), then stalls.
    const release = ctl.hold();
    const calls0 = ctl.calls;
    const inFlight = engine.reconciler.run();
    assert.equal(await waitFor(() => ctl.calls > calls0), true, 'the old cycle reached session/list');
    const seen0 = engine.scheduler.stats.sessionSet;
    host.state.archived = [];
    // The watcher sees the unarchive while the old cycle is still running.
    assert.equal(await waitFor(() => engine.scheduler.stats.sessionSet > seen0), true, 'the watcher saw the unarchive');
    release();
    await inFlight;
    assert.equal(await waitFor(() => stateOf() === 'approval'), true, `after unarchive during a reconcile: ${stateOf()}`);
    engine.dispose();
  });
});

test('A: a reconcile that fails after an unarchive is retried', async () => {
  await withHome(async (home) => {
    const ctl = controlledList();
    const { host, engine, stateOf } = await setup(home, 'approval', { engineOptions: { listSessions: ctl.listSessions } });
    host.state.archived = ['s1'];
    assert.equal(await waitFor(() => stateOf() === undefined), true);
    await sleep(60);
    ctl.failNext = true;
    host.state.archived = [];
    assert.equal(await waitFor(() => stateOf() === 'approval', 800), true, `after a failed reconcile: ${stateOf()}`);
    engine.dispose();
  });
});

test('B: a question known only from the pending poll comes back on unarchive, and polling resumes', async () => {
  await withHome(async (home) => {
    const { host, engine, stateOf } = await setup(home, 'question');
    assert.deepEqual(host.state.pending, [{ event: 'user-questions/request', agentId: 's1' }]);
    host.state.archived = ['s1'];
    assert.equal(await waitFor(() => stateOf() === undefined), true);
    // Long enough for the pending poll to see nothing running and stop.
    await waitFor(() => !engine.tracker.isPolling(), 2500);
    assert.equal(engine.tracker.isPolling(), false, 'polling stops while the only running session is archived');
    host.state.archived = [];
    assert.equal(await waitFor(() => stateOf() === 'question'), true, `after unarchive: ${stateOf()}`);
    assert.equal(engine.tracker.isPolling(), true, 'polling resumes for the unarchived running session');
    engine.dispose();
  });
});

test('C: a session dropped from the registry before its dispose leaves the board at dispose', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, repo, stateOf } = await setup(home, 'approval');
    host.state.workspaces = [{ id: 'w', path: repo, sessionIds: ['s2'] }];
    host.state.list = host.state.list.filter((i) => i.sessionId !== 's1');
    // The watcher runs while s1 is still live, so that pass keeps it.
    await sleep(200);
    assert.equal(stateOf(), 'approval', 'still live: kept');
    host.liveMap.delete('s1');
    engine.tracker.handleDisposed(s1);
    assert.equal(await waitFor(() => stateOf() === undefined), true, `deleted session still on the board as ${stateOf()}`);
    assert.equal(engine.index.has('s1'), false);
    assert.equal(dockAttention(engine.hub.current()), 0);
    engine.dispose();
  });
});

test('C: a session disposed but still in its workspace (closed, not deleted) stays on the board', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, stateOf } = await setup(home, 'approval');
    host.liveMap.delete('s1');
    engine.tracker.handleDisposed(s1);
    await sleep(150);
    assert.notEqual(stateOf(), undefined, 'a closed session must not leave the board');
    assert.equal(engine.index.has('s1'), true);
    engine.dispose();
  });
});

test('overlay: pendingSession never names an archived session, even before the watcher runs', async () => {
  await withHome(async (home) => {
    const { host, engine } = await setup(home, 'approval', { watchMs: 60_000 });
    const pid = engine.index.get('s1')?.projectId;
    assert.ok(pid, 's1 has a project');
    const before = await engine.endpoints.getOverlayState({ projectId: pid, sessionId: 's2' });
    assert.equal(before.v3Ledger.pendingSession?.sessionId, 's1', 'the approval shows before the archive');
    host.state.archived = ['s1'];
    const after = await engine.endpoints.getOverlayState({ projectId: pid, sessionId: 's2' });
    assert.notEqual(after.v3Ledger.pendingSession?.sessionId, 's1', 'archived session still offered by the overlay');
    assert.equal(after.v3Ledger.sessionCount, 1, 'the archived session is not counted');
    engine.dispose();
  });
});

test('archive: a late event drops the record, then an unarchive before the next watch still brings it back', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, stateOf } = await setup(home, 'approval', { watchMs: 150 });
    host.state.pending = [{ event: 'approval/request', agentId: 's1' }];
    await sleep(160);
    host.state.archived = ['s1'];
    // A late event drops the record before the watcher notices the archive.
    engine.tracker.handleEvent(s1, ev.asked('a1', 'c1', 'bash', Date.now()));
    assert.equal(engine.index.has('s1'), false);
    host.state.archived = [];
    assert.equal(await waitFor(() => stateOf() === 'approval', 800), true, `after archive + late event + unarchive: ${stateOf()}`);
    engine.dispose();
  });
});

test('archive: a late event of one archived session does not swallow another session\'s unarchive', async () => {
  await withHome(async (home) => {
    const { host, engine, s1, stateOf } = await setup(home, 'approval', { watchMs: 300 });
    host.state.archived = ['s2'];
    assert.equal(await waitFor(() => !engine.index.has('s2'), 900), true);
    await sleep(120);
    // Between two watches: unarchive s2, archive s1, late event on s1.
    host.state.archived = ['s1'];
    engine.tracker.handleEvent(s1, ev.asked('a1', 'c1', 'bash', Date.now()));
    assert.equal(await waitFor(() => stateOf('s2') !== undefined, 1500), true, 's2 was unarchived but never came back');
    engine.dispose();
  });
});

// ---- PR #75 review round 2 ----

/** 200 newer done sessions whose logs each need a decode, listed ahead of s1. */
async function crowdDecodeBudget(home, host, repo) {
  const t = Date.now();
  const ids = [];
  for (let i = 0; i < 200; i += 1) {
    const id = `n${i}`;
    ids.push(id);
    await writeSessionLog(home, repo, id, [ev.turnStart(1, t), ev.turnEnd({ kind: 'completed' }, t)]);
  }
  host.state.list = [...ids.map((id) => ({ sessionId: id, updatedAt: t + 1000, cwd: repo, running: false, projections: { values: {} } })), ...host.state.list];
  host.state.workspaces = [{ id: 'w', path: repo, sessionIds: ['s1', 's2', ...ids] }];
}

for (const visible of [false, true]) {
  test(`decode budget: a pending-only question comes back on unarchive behind a decode backlog (window ${visible ? 'visible' : 'hidden'})`, async () => {
    await withHome(async (home) => {
      const { host, engine, repo, stateOf } = await setup(home, 'question');
      const closeWindow = visible ? engine.onSseOpen('win-1') : null;
      host.state.archived = ['s1'];
      assert.equal(await waitFor(() => stateOf() === undefined), true);
      await waitFor(() => !engine.tracker.isPolling(), 2500);
      await crowdDecodeBudget(home, host, repo);
      host.state.archived = [];
      const ok = await waitFor(() => stateOf() === 'question', 9000);
      const detail = `state=${stateOf()} backlog=${engine.reconciler.stats.backlog} polling=${engine.tracker.isPolling()}`;
      closeWindow?.();
      engine.dispose();
      assert.ok(ok, detail);
    });
  });
}

test('session/list failure: a list-only session unarchived while the gateway list throws comes back on retry', async () => {
  await withHome(async (home) => {
    const { host, engine, repo, stateOf } = await setup(home, 'error');
    host.state.workspaces = [{ id: 'w', path: repo, sessionIds: ['s2'] }];
    await sleep(150);
    host.state.archived = ['s1'];
    assert.equal(await waitFor(() => stateOf() === undefined), true);
    await sleep(100);
    const gw = host.ctx.get('typertGateway');
    const orig = gw.invoke;
    let failed = 0;
    gw.invoke = async (req) => {
      if (req.method === 'list' && !failed) {
        failed += 1;
        throw new Error('gateway down');
      }
      return orig(req);
    };
    host.state.archived = [];
    const ok = await waitFor(() => stateOf() === 'error', 1500);
    engine.dispose();
    assert.ok(ok, `failed=${failed} state=${stateOf()}`);
  });
});

test('session/list failure: retries back off and stop, they do not rerun on every watch', async () => {
  await withHome(async (home) => {
    const { host, engine, repo, stateOf } = await setup(home, 'error');
    host.state.workspaces = [{ id: 'w', path: repo, sessionIds: ['s2'] }];
    await sleep(100);
    const gw = host.ctx.get('typertGateway');
    const orig = gw.invoke;
    let lists = 0;
    gw.invoke = async (req) => {
      if (req.method === 'list') {
        lists += 1;
        throw new Error('gateway down');
      }
      return orig(req);
    };
    host.state.archived = ['s1'];
    await sleep(1500); // 75 watches at 20 ms
    const seen = lists;
    assert.ok(seen >= 2, `retried at least once (${seen})`);
    assert.ok(seen <= 10, `bounded retries, got ${seen} list calls`);
    await sleep(500);
    assert.equal(lists, seen, 'no more retries once given up');
    assert.equal(stateOf(), undefined);
    engine.dispose();
  });
});

for (const alsoList of [false, true]) {
  test(`dispose: an unreadable registry does not count as a delete (session/list ${alsoList ? 'down too' : 'ok'})`, async () => {
    await withHome(async (home) => {
      const { host, engine, s1 } = await setup(home, 'approval', { watchMs: 60_000 });
      const reg = host.ctx.get('workspaceRegistry');
      const origList = reg.list;
      const gw = host.ctx.get('typertGateway');
      const origInvoke = gw.invoke;
      reg.list = () => { throw new Error('registry down'); };
      if (alsoList) gw.invoke = async () => { throw new Error('down'); };
      host.liveMap.delete('s1');
      engine.tracker.handleDisposed(s1);
      const rightAfter = engine.index.has('s1');
      await sleep(300);
      reg.list = origList;
      gw.invoke = origInvoke;
      await sleep(300);
      const later = engine.index.has('s1');
      engine.dispose();
      assert.ok(rightAfter && later, `right after=${rightAfter} later=${later}`);
    });
  });
}

test('dispose: a registry list that is not an array does not count as a delete', async () => {
  await withHome(async (home) => {
    const { host, engine, s1 } = await setup(home, 'approval', { watchMs: 60_000 });
    host.ctx.get('workspaceRegistry').list = () => null;
    host.liveMap.delete('s1');
    engine.tracker.handleDisposed(s1);
    assert.equal(engine.index.has('s1'), true);
    engine.dispose();
  });
});

test('overlay: a session archived while getOverlayState waits on I/O is not the pendingSession', async () => {
  await withHome(async (home) => {
    const { host, engine } = await setup(home, 'approval', { watchMs: 60_000 });
    const pid = engine.index.get('s1').projectId;
    const orig = engine.managedStore.readProject;
    engine.managedStore.readProject = async (...a) => {
      host.state.archived = ['s1'];
      return orig.apply(engine.managedStore, a);
    };
    const r = await engine.endpoints.getOverlayState({ projectId: pid, sessionId: 's2' });
    engine.dispose();
    assert.notEqual(r.v3Ledger.pendingSession?.sessionId, 's1');
    assert.equal(r.v3Ledger.attentionSessions.some((x) => x.sessionId === 's1'), false, 'archived session must not appear in attentionSessions');
    assert.equal(r.v3Ledger.attentionTotal, 0, 'archived session must not count toward attentionTotal');
    assert.equal(r.v3Ledger.sessionCount, 1);
    assert.equal(r.projects.find((p) => p.projectId === pid)?.sessionCount, 1, 'the project list count agrees');
  });
});

test('overlay: cross-project archived session is excluded from attentionSessions immediately', async () => {
  await withHome(async (home) => {
    const { host, engine } = await setup(home, 'error', { watchMs: 60_000 });
    const repoOther = join(home, 'repos', 'OtherProj');
    await mkdir(repoOther, { recursive: true });
    const t = Date.now();
    await writeSessionLog(home, repoOther, 's_other', [ev.turnStart(1, t), ev.turnEnd({ kind: 'completed' }, t)]);
    const sOther = { id: 's_other', header: { cwd: repoOther } };
    host.state.workspaces.push({ id: 'w2', path: repoOther, sessionIds: ['s_other'] });
    host.state.list.push({ sessionId: 's_other', updatedAt: t, cwd: repoOther, running: false, projections: { values: { title: 'Other cur' } } });
    host.liveMap.set('s_other', sOther);
    await engine.reconciler.run();
    const otherPid = engine.index.get('s_other').projectId;

    const before = await engine.endpoints.getOverlayState({ projectId: otherPid, sessionId: 's_other' });
    assert.equal(before.v3Ledger.attentionTotal, 1);
    assert.equal(before.v3Ledger.attentionSessions[0].sessionId, 's1');

    host.state.archived = ['s1'];
    const after = await engine.endpoints.getOverlayState({ projectId: otherPid, sessionId: 's_other' });
    engine.dispose();
    assert.equal(after.v3Ledger.attentionTotal, 0);
    assert.deepEqual(after.v3Ledger.attentionSessions, []);
  });
});

test('dispose: a fresh cycle queued behind the one in flight does not run after dispose', async () => {
  await withHome(async (home) => {
    let gate = null;
    let calls = 0;
    const listSessions = async (c) => {
      calls += 1;
      if (gate) await gate;
      return listHostSessions(c);
    };
    const { engine } = await setup(home, 'approval', { watchMs: 60_000, engineOptions: { listSessions } });
    let release;
    gate = new Promise((r) => { release = r; });
    const a = engine.reconciler.run();
    await waitFor(() => calls > 0);
    const b = engine.reconciler.runFresh();
    const before = calls;
    engine.dispose();
    gate = null;
    release();
    await a;
    await b;
    assert.equal(calls, before, `extra cycles after dispose: ${calls - before}`);
  });
});
