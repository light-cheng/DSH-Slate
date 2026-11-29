import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptySnapshot, createRpcDispatcher, registerRpc, RPC_PATH, SSE_PATH } from '../src/rpc.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { canonicalizeWorkspacePath, createSlateStore, workspaceKey } from '../src/store.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/snapshot-v3.json', import.meta.url), 'utf8'));

const RETIRED_ENDPOINTS = [
  'getState', 'updateGoal', 'restoreGoal', 'createTask', 'updateTask', 'restoreTask', 'completeTask',
  'verifyTask', 'archiveTask', 'deleteTask', 'deleteCheck', 'setIssueStatus', 'deleteIssue',
  'attachObservedCheck', 'dismissObservedCheck', 'getCheckOutput', 'getWorkspaceContext',
  'quickInit', 'dispatchFixSession', 'dispatchTaskSession', 'project_progress_report', 'project_progress_get',
  'toString', '__proto__', 'constructor', '',
];

async function withStore(fn) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-'));
  try {
    return await fn(createSlateStore({ dshHome: root }), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('placeholder getSnapshot matches the §5.3 / snapshot-v3.json shape with no paths', async () => {
  await withStore(async (store) => {
    const rpc = createRpcDispatcher({ store });
    const res = await rpc('getSnapshot', {});
    assert.equal(res.ok, true);
    const snap = res.value;
    for (const key of ['v', 'revision', 'reconciledAt', 'eventAt', 'settings', 'capabilities', 'projects', 'sessions']) {
      assert.ok(key in snap, `snapshot has ${key}`);
    }
    assert.equal(snap.v, fixture.v);
    assert.deepEqual(Object.keys(snap.settings).sort(), Object.keys(fixture.settings).sort());
    assert.deepEqual(Object.keys(snap.capabilities).sort(), Object.keys(fixture.capabilities).sort());
    assert.deepEqual(snap.settings, DEFAULT_SETTINGS);
    assert.deepEqual(snap.projects, []);
    assert.deepEqual(snap.sessions, []);
    assert.deepEqual(createEmptySnapshot({ settings: { refreshSeconds: 10 } }).settings.refreshSeconds, 10);
  });
});

test('retired local-0.2 endpoints and unknown names return slate/unknown-endpoint', async () => {
  await withStore(async (store) => {
    const rpc = createRpcDispatcher({ store });
    for (const endpoint of RETIRED_ENDPOINTS) {
      const res = await rpc(endpoint, { workspacePath: '/etc' });
      assert.deepEqual(res.ok, false, endpoint);
      assert.equal(res.error.code, 'slate/unknown-endpoint', endpoint);
    }
  });
});

test('listLegacy / exportLegacy over RPC: folder names only, key must come from the list, errors are slate/* codes', async () => {
  await withStore(async (store, root) => {
    const ws = join(root, 'ws', 'bookstore');
    await mkdir(ws, { recursive: true });
    const key = workspaceKey(canonicalizeWorkspacePath(ws));
    await mkdir(store.paths.legacyProjectsDir, { recursive: true });
    await writeFile(join(store.paths.legacyProjectsDir, `${key}.json`), JSON.stringify({ schemaVersion: 1, workspacePath: ws, goal: `目标 ${ws}` }));
    const rpc = createRpcDispatcher({ store });

    const list = await rpc('listLegacy', {});
    assert.deepEqual(list, { ok: true, value: [{ key, folder: 'bookstore', tasks: 0, issues: 0 }] });
    const exported = await rpc('exportLegacy', { key, locale: 'en' });
    assert.equal(exported.ok, true);
    assert.ok(exported.value.markdown.includes('bookstore'));
    assert.equal(exported.value.markdown.includes(root), false);

    assert.equal((await rpc('exportLegacy', { key: '../../x' })).error.code, 'slate/invalid-params');
    assert.equal((await rpc('exportLegacy', { key: 'c'.repeat(24) })).error.code, 'slate/legacy-not-found');
    assert.equal((await rpc('exportLegacy', null)).error.code, 'slate/invalid-params');
  });
});

test('extraEndpoints extend the table (M2 hook); non-slate errors are reported as slate/internal', async () => {
  await withStore(async (store) => {
    const rpc = createRpcDispatcher({
      store,
      getSnapshot: () => ({ ...createEmptySnapshot(), revision: 7 }),
      extraEndpoints: {
        echo: (payload) => payload,
        boom: () => { throw new Error('kaput'); },
        conflict: () => { const e = new Error('changed'); e.code = 'slate/conflict'; throw e; },
      },
    });
    assert.equal((await rpc('getSnapshot')).value.revision, 7);
    assert.deepEqual((await rpc('echo', { a: 1 })).value, { a: 1 });
    assert.deepEqual((await rpc('echo', [1, 2])).value, {}, 'array payloads are not passed through');
    assert.deepEqual((await rpc('boom')).error, { code: 'slate/internal', message: 'kaput' });
    assert.equal((await rpc('conflict')).error.code, 'slate/conflict');
  });
});

function mockConnCtx() {
  const routes = new Map();
  const disposers = [];
  return {
    routes,
    disposers,
    effect(fn) { const d = fn(); disposers.push(d); return d; },
    connection: {
      fetch: {
        register(def) {
          routes.set(def.path, def);
          return () => routes.delete(def.path);
        },
      },
    },
  };
}

async function readEvents(response, count) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const events = [];
  while (events.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /^event: (.+)$/m.exec(chunk)?.[1];
      const data = /^data: (.+)$/m.exec(chunk)?.[1];
      if (ev) events.push({ ev, data: JSON.parse(data) });
    }
  }
  reader.releaseLock();
  return events;
}

test('registerRpc: POST route (400 on bad body), SSE pushes snapshots, dedupes revisions, cleans up on abort', async () => {
  await withStore(async (store) => {
    const ctx = mockConnCtx();
    const listeners = new Set();
    let revision = 1;
    let unsubscribed = 0;
    registerRpc(ctx, {
      store,
      getSnapshot: () => ({ ...createEmptySnapshot(), revision }),
      subscribe(fn) { listeners.add(fn); return () => { unsubscribed += 1; listeners.delete(fn); }; },
    });
    assert.deepEqual([...ctx.routes.keys()].sort(), [RPC_PATH, SSE_PATH].sort());
    assert.deepEqual(ctx.routes.get(RPC_PATH).methods, ['POST']);
    assert.deepEqual(ctx.routes.get(SSE_PATH).methods, ['GET']);

    const rpcRoute = ctx.routes.get(RPC_PATH);
    const bad = await rpcRoute.fetch(new Request('http://h/api/dsh-slate/rpc', { method: 'POST', body: '{nope' }));
    assert.equal(bad.status, 400);
    const missing = await rpcRoute.fetch(new Request('http://h/api/dsh-slate/rpc', { method: 'POST', body: '{}' }));
    assert.equal(missing.status, 400);
    const ok = await rpcRoute.fetch(new Request('http://h/api/dsh-slate/rpc', { method: 'POST', body: JSON.stringify({ endpoint: 'getSnapshot', payload: {} }) }));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal((await ok.json()).value.revision, 1);
    const old = await rpcRoute.fetch(new Request('http://h/api/dsh-slate/rpc', { method: 'POST', body: JSON.stringify({ endpoint: 'getState', payload: {} }) }));
    assert.equal((await old.json()).error.code, 'slate/unknown-endpoint');

    const abort = new AbortController();
    const sse = await ctx.routes.get(SSE_PATH).fetch(new Request('http://h/api/dsh-slate/events?clientId=abc', { signal: abort.signal }));
    assert.equal(sse.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const first = await readEvents(sse, 1);
    assert.equal(first[0].ev, 'snapshot');
    assert.equal(first[0].data.revision, 1);
    assert.equal(listeners.size, 1);
    const push = [...listeners][0];
    push({ ...createEmptySnapshot(), revision: 1 }); // same revision: not re-sent
    push({ ...createEmptySnapshot(), revision: 2 });
    const second = await readEvents(sse, 1);
    assert.equal(second[0].data.revision, 2);
    abort.abort();
    assert.equal(unsubscribed, 1);
    assert.equal(listeners.size, 0);

    for (const dispose of ctx.disposers) dispose();
    assert.equal(ctx.routes.size, 0);
  });
});
