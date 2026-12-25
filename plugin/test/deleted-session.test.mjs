// A session whose log is gone from disk leaves the board at the next reconcile, even while the
// host's workspace registry (an in-memory index built at start) still lists it. Everything that
// only looks like a deletion keeps its session.
//
// Host facts behind these cases (DSH 0.3.0-rc.3, checked live): `workspaceRegistry` keeps the id
// until DSH restarts; `session/list` reads the disk every time and drops it; a sessions root that
// does not exist reads as an empty list, not as a failure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { buildRelayPack } from '../src/handoff/relay.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { dockAttentionTotal, dockCounts, dockOthers } from '../src/dock-model.js';
import { ev, fakeHost, writeSessionLog } from './helpers/session-log.mjs';

/** Two closed sessions in one workspace: `gone` (interrupted, asks for attention) and `keep`. */
async function withBoard(fn, { live = [] } = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'dsh-slate-del-')));
  let engine = null;
  try {
    const repo = join(home, 'repos', 'Proj');
    await mkdir(repo, { recursive: true });
    const t = Date.now() - 60 * 60 * 1000;
    const goneLog = await writeSessionLog(home, repo, 'gone', [ev.turnStart(1, t), ev.bash('c1', 'npm run build', t)]);
    const keepLog = await writeSessionLog(home, repo, 'keep', [ev.turnStart(1, t), ev.turnEnd({ kind: 'completed' }, t)]);
    const item = (id) => ({ sessionId: id, updatedAt: t, cwd: repo, running: false, projections: { values: { title: `T ${id}` } } });
    const host = fakeHost({
      live: live.map((id) => ({ id, header: { cwd: repo } })),
      workspaces: [{ id: 'w', path: repo, sessionIds: ['gone', 'keep'] }],
      list: [item('gone'), item('keep')],
    });
    engine = createSlateEngine(host.ctx, {
      getSettings: () => DEFAULT_SETTINGS,
      dshHome: home,
      git: async () => ({ stdout: '', error: 'failed' }),
      branchOf: async () => ({ branch: null }),
      archiveWatchMs: 0,
    });
    await engine.reconciler.run();
    const ids = () => engine.hub.current().sessions.map((s) => s.id).sort();
    const attention = () => dockAttentionTotal(dockCounts(dockOthers(engine.hub.current(), 'current-session')));
    const unlist = (...names) => { host.state.list = host.state.list.filter((i) => !names.includes(i.sessionId)); };
    assert.deepEqual(ids(), ['gone', 'keep']);
    await fn({ home, repo, host, engine, ids, attention, unlist, item, root: join(home, 'sessions'), goneDir: dirname(goneLog), goneLog, keepDir: dirname(keepLog) });
  } finally {
    engine?.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('deleted log: the session leaves the list, the dock count and the overlay at the next reconcile, though its workspace still lists it', async () => {
  await withBoard(async ({ home, engine, ids, attention, unlist, goneDir }) => {
    assert.equal(attention(), 1);
    const projectId = engine.index.get('keep').projectId;
    await rename(goneDir, join(home, 'trash'));
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep']);
    assert.equal(attention(), 0, 'dock attention count');
    assert.equal(engine.index.has('gone'), false);
    const overlay = await engine.endpoints.getOverlayState({ projectId });
    assert.equal(overlay.v3Ledger.sessionCount, 1);
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep'], 'the registry entry must not bring it back');
  });
});

test('deleted log: only the log file removed, its directory left behind', async () => {
  await withBoard(async ({ engine, ids, unlist, goneLog }) => {
    await rm(goneLog);
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep']);
  });
});

test('deleted log: the last sessions of the store', async () => {
  await withBoard(async ({ engine, ids, unlist, goneDir, keepDir }) => {
    await rm(goneDir, { recursive: true, maxRetries: 10, retryDelay: 100 });
    await rm(keepDir, { recursive: true, maxRetries: 10, retryDelay: 100 });
    unlist('gone', 'keep');
    await engine.reconciler.run();
    assert.deepEqual(ids(), []);
  });
});

test('deleted log: a session put back returns', async () => {
  await withBoard(async ({ home, host, engine, ids, unlist, item, goneDir }) => {
    await rename(goneDir, join(home, 'trash'));
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep']);
    await rename(join(home, 'trash'), goneDir);
    host.state.list.push(item('gone'));
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
  });
});

test('deleted log: a record still marked live whose session the host no longer holds goes in one pass', async () => {
  await withBoard(async ({ home, host, engine, ids, unlist, goneDir }) => {
    // The host let go of it without a `session/disposed` reaching Slate.
    host.liveMap.delete('gone');
    assert.equal(engine.index.get('gone').live, true);
    await rename(goneDir, join(home, 'trash'));
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep']);
  }, { live: ['gone'] });
});

test('kept: a live session whose log is not on disk (just started, or removed while open)', async () => {
  await withBoard(async ({ home, engine, ids, unlist, goneDir }) => {
    await rename(goneDir, join(home, 'trash'));
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
  }, { live: ['gone'] });
});

test('kept: listed by session/list though Slate finds no log (another storage backend)', async () => {
  await withBoard(async ({ home, engine, ids, goneDir }) => {
    await rename(goneDir, join(home, 'trash'));
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
  });
});

test('kept: missing from session/list but the log is there', async () => {
  await withBoard(async ({ engine, ids, unlist }) => {
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
  });
});

test('kept: a log of another format version or encoding counts as there', async () => {
  for (const name of ['session.v3.jsonl.zstd', 'session.v5.jsonl']) {
    await withBoard(async ({ engine, ids, unlist, goneLog }) => {
      await rename(goneLog, join(dirname(goneLog), name));
      unlist('gone');
      await engine.reconciler.run();
      assert.deepEqual(ids(), ['gone', 'keep'], name);
    });
  }
});

test('kept: session/list failed, gave no list, or the gateway is not there', async () => {
  for (const kind of ['throws', 'malformed', 'no gateway']) {
    await withBoard(async ({ home, host, engine, ids, goneDir }) => {
      await rename(goneDir, join(home, 'trash'));
      const gateway = host.ctx.get('typertGateway');
      if (kind === 'throws') gateway.invoke = async () => { throw new Error('listing failed'); };
      else if (kind === 'malformed') gateway.invoke = async () => ({});
      else gateway.invoke = undefined;
      await engine.reconciler.run();
      assert.deepEqual(ids(), ['gone', 'keep'], kind);
    });
  }
});

test('kept: the sessions root is not mounted (missing, or an empty directory in its place)', async () => {
  await withBoard(async ({ engine, ids, unlist, root }) => {
    await rename(root, `${root}.away`);
    unlist('gone', 'keep');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'missing root');
    await mkdir(root);
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'empty mount point');
    // Another volume with other sessions on it is not this one either.
    await mkdir(join(root, '--other--', 'elsewhere'), { recursive: true });
    await writeFile(join(root, '--other--', 'elsewhere', 'session.v4.jsonl.zstd'), 'x');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'another volume');
  });
});

test('kept: a directory that cannot be read', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  await withBoard(async ({ engine, ids, unlist, root, goneDir }) => {
    unlist('gone');
    for (const dir of [root, dirname(goneDir), goneDir]) {
      await chmod(dir, 0o000);
      try {
        await engine.reconciler.run();
        assert.deepEqual(ids(), ['gone', 'keep'], dir);
      } finally {
        await chmod(dir, 0o700);
      }
    }
  });
});

test('kept: an archived session whose log is there comes back on unarchive', async () => {
  await withBoard(async ({ host, engine, ids }) => {
    host.state.archived = ['gone'];
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep']);
    host.state.archived = [];
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
  });
});

test('blank draft: a failing or empty session/list does not put it on the board; a draft that started a turn meanwhile shows', async () => {
  await withBoard(async ({ repo, host, engine, ids, item }) => {
    const draft = { id: 'draft', header: { cwd: repo } };
    host.liveMap.set('draft', draft);
    host.state.workspaces = [{ id: 'w', path: repo, sessionIds: ['draft', 'gone', 'keep'] }];
    host.state.list.push({ ...item('draft'), blank: true });
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
    const listed = host.state.list;
    host.state.list = [];
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'blank draft while the sessions root is away (empty list)');
    host.state.list = listed;
    host.ctx.get('typertGateway').invoke = async () => { throw new Error('listing failed'); };
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'blank draft while the listing fails');
    engine.tracker.handleEvent(draft, ev.turnStart(1, Date.now()));
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['draft', 'gone', 'keep'], 'no longer blank');
  });
});

test('kept: a session outside every workspace while session/list fails or the sessions root is away', async () => {
  await withBoard(async ({ host, engine, ids, root }) => {
    // Its workspace was removed: only session/list still names it ("Ungrouped" in DSH).
    host.state.workspaces = [];
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep']);
    const listed = host.state.list;
    host.state.list = [];
    await rename(root, `${root}.away`);
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'sessions root away');
    await rename(`${root}.away`, root);
    host.state.list = listed;
    const gateway = host.ctx.get('typertGateway');
    const invoke = gateway.invoke;
    gateway.invoke = async () => { throw new Error('listing failed'); };
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['gone', 'keep'], 'session/list failed');
    gateway.invoke = invoke;
    host.state.list = listed.filter((i) => i.sessionId !== 'gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep'], 'a good list without it');
  });
});

/** Stage a relay pack for `id`, as "new chat with progress" does. */
async function stagePack(engine, id) {
  await engine.relayPacks.put(id, buildRelayPack({ fromSessionId: 'keep', fromTitle: 'Orders', projectId: 'p', at: Date.now(), strataOn: false, recap: { now: 'Paging uses a cursor now.', next: 'Add tests.' } }));
  assert.ok(engine.relayPacks.pending(id), 'pack staged');
}

/** The host lets go of a session: out of the store first, then `session/disposed`. */
async function close(host, engine, id) {
  const session = host.liveMap.get(id);
  host.liveMap.delete(id);
  engine.tracker.handleDisposed(session);
  await engine.reconciler.runFresh();
  await new Promise((r) => setTimeout(r, 50));
  await engine.relayPacks.flush();
}

/** `gone` lives on under "Ungrouped": its workspace was removed, another one is still there. */
function ungroup(host) {
  host.state.workspaces = [{ id: 'w2', path: '/other', sessionIds: ['zzz'] }];
}

test('closed: an ungrouped session keeps its record and its relay pack', async () => {
  await withBoard(async ({ host, engine, ids }) => {
    ungroup(host);
    await engine.reconciler.run();
    await stagePack(engine, 'gone');
    await close(host, engine, 'gone');
    assert.deepEqual(ids(), ['gone', 'keep']);
    assert.equal(engine.index.get('gone').live, false);
    assert.ok(engine.relayPacks.pending('gone'), 'relay pack');
  }, { live: ['gone'] });
});

test('closed: DSH shutting down (services going away one by one) deletes nothing', async () => {
  for (const kind of ['no gateway', 'session/list fails', 'empty list']) {
    await withBoard(async ({ host, engine, ids }) => {
      ungroup(host);
      await engine.reconciler.run();
      await stagePack(engine, 'gone');
      const gateway = host.ctx.get('typertGateway');
      if (kind === 'no gateway') gateway.invoke = undefined;
      else if (kind === 'session/list fails') gateway.invoke = async () => { throw new Error('stopping'); };
      else host.state.list = [];
      await close(host, engine, 'gone');
      assert.ok(engine.relayPacks.pending('gone'), `${kind}: relay pack`);
      if (kind !== 'empty list') assert.ok(ids().includes('gone'), `${kind}: record`);
    }, { live: ['gone'] });
  }
});

test('closed while session/list fails: the kept session no longer waits for an answer or runs', async () => {
  const asks = {
    approval: () => ev.asked('a1', 'c9', 'bash', Date.now()),
    'open turn': () => ev.turnStart(2, Date.now() - 10 * 60 * 1000),
  };
  for (const [kind, event] of Object.entries(asks)) {
    await withBoard(async ({ host, engine, ids, attention }) => {
      ungroup(host);
      await engine.reconciler.run();
      engine.tracker.handleEvent(host.liveMap.get('gone'), event());
      assert.equal(engine.index.get('gone').state, kind === 'approval' ? 'approval' : 'running', kind);
      host.ctx.get('typertGateway').invoke = async () => { throw new Error('listing failed'); };
      await close(host, engine, 'gone');
      assert.ok(ids().includes('gone'), kind);
      const rec = engine.index.get('gone');
      assert.deepEqual([rec.live, rec.state, rec.approval, rec.turnOpen], [false, 'interrupted', null, false], kind);
      assert.equal(attention(), 1, 'one interrupted session');
    }, { live: ['gone'] });
  }
});

test('closed: a new session whose log was never written keeps its relay pack', async () => {
  await withBoard(async ({ repo, host, engine }) => {
    ungroup(host);
    const fresh = { id: 'fresh', header: { cwd: repo } };
    host.liveMap.set('fresh', fresh);
    engine.tracker.handleEvent(fresh, ev.turnStart(1, Date.now()));
    await engine.reconciler.run();
    await stagePack(engine, 'fresh');
    await close(host, engine, 'fresh');
    assert.ok(engine.relayPacks.pending('fresh'));
  });
});

test('closed: a session whose log was deleted goes, and its relay pack with it', async () => {
  await withBoard(async ({ home, host, engine, ids, unlist, goneDir }) => {
    ungroup(host);
    await engine.reconciler.run();
    await stagePack(engine, 'gone');
    await rename(goneDir, join(home, 'trash'));
    unlist('gone');
    await close(host, engine, 'gone');
    assert.deepEqual(ids(), ['keep']);
    assert.equal(engine.relayPacks.pending('gone'), null);
  }, { live: ['gone'] });
});

test('kept: a project or session directory replaced by a symlink', { skip: process.platform === 'win32' }, async () => {
  for (const kind of ['project', 'session', 'session, dangling', 'project, dangling']) {
    await withBoard(async ({ home, engine, ids, unlist, goneDir }) => {
      const dir = kind.startsWith('project') ? dirname(goneDir) : goneDir;
      await rename(dir, join(home, 'moved'));
      await symlink(join(home, kind.endsWith('dangling') ? 'nowhere' : 'moved'), dir);
      // The host does not follow these links, so its list has none of what is behind them.
      unlist('gone', ...(kind.startsWith('project') ? ['keep'] : []));
      await engine.reconciler.run();
      assert.deepEqual(ids(), ['gone', 'keep'], kind);
    });
  }
});

test('deleted log: a symlink to something else does not keep it', { skip: process.platform === 'win32' }, async () => {
  await withBoard(async ({ home, engine, ids, unlist, root, goneDir }) => {
    await rename(goneDir, join(home, 'trash'));
    await writeFile(join(home, 'note.txt'), 'x');
    await symlink(join(home, 'note.txt'), join(root, 'note'));
    await mkdir(join(home, 'empty'));
    await symlink(join(home, 'empty'), goneDir);
    unlist('gone');
    await engine.reconciler.run();
    assert.deepEqual(ids(), ['keep']);
  });
});
