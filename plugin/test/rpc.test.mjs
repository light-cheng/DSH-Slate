import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptySnapshot, createRpcDispatcher, registerRpc, RPC_PATH, SSE_PATH } from '../src/rpc.js';
import { DEFAULT_SETTINGS, snapshotSettings } from '../src/settings.js';
import { canonicalizeWorkspacePath, createSlateStore, workspaceKey } from '../src/store.js';
// A made-up key, split so the source never holds a complete token shape.
const FAKE_SK = 'sk-' + 'abcdefghijklmnop1234';

const fixture = JSON.parse(await readFile(new URL('./fixtures/snapshot-v3.json', import.meta.url), 'utf8'));

const RETIRED_ENDPOINTS = [
  'getState', 'updateGoal', 'restoreGoal', 'createTask', 'updateTask', 'restoreTask', 'completeTask',
  'verifyTask', 'archiveTask', 'deleteTask', 'deleteCheck', 'setIssueStatus', 'deleteIssue',
  'attachObservedCheck', 'dismissObservedCheck', 'getCheckOutput', 'getWorkspaceContext',
  'quickInit', 'dispatchFixSession', 'dispatchTaskSession', 'project_progress_report', 'project_progress_get',
  'setGoal', 'clearGoal', 'toString', '__proto__', 'constructor', '',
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
    assert.deepEqual(snap.settings, snapshotSettings(DEFAULT_SETTINGS));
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

test('listLegacy / exportLegacy over RPC: one row per project, folder names only, key must come from the list, errors are slate/* codes', async () => {
  await withStore(async (store, root) => {
    const ws = join(root, 'ws', 'bookstore');
    await mkdir(ws, { recursive: true });
    const key = workspaceKey(canonicalizeWorkspacePath(ws));
    await mkdir(store.paths.legacyProjectsDir, { recursive: true });
    await writeFile(join(store.paths.legacyProjectsDir, `${key}.json`), JSON.stringify({ schemaVersion: 1, workspacePath: ws, goal: `目标 ${ws}` }));
    const rpc = createRpcDispatcher({ store });

    const list = await rpc('listLegacy', {});
    assert.equal(list.ok, true);
    assert.equal(list.value.length, 1);
    assert.match(list.value[0].key, /^group:[0-9a-f]{16}$/);
    assert.deepEqual({ ...list.value[0], key: '' }, { key: '', name: 'bookstore', tasks: 0, issues: 0, goal: true });
    const exported = await rpc('exportLegacy', { key: list.value[0].key, locale: 'en' });
    assert.equal((await rpc('exportLegacy', { key, locale: 'en' })).ok, true, 'a single-file key of earlier builds still exports');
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

// ---------------------------------------------------------------------------
// M2: §5.2 endpoints on the collection engine (AC-16, AC-19 unit parts)
// ---------------------------------------------------------------------------

const { createSlateEngine } = await import('../index.js');
const { fakeHost, ev } = await import('./helpers/session-log.mjs');
const { DEFAULT_SETTINGS: DEFAULTS } = await import('../src/settings.js');
const { realpath } = await import('node:fs/promises');

async function withEngine(fn) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-eng-')));
  const repo = join(home, 'repos', 'App');
  await mkdir(repo, { recursive: true });
  const a = { id: 'session-a', header: { cwd: repo } };
  const b = { id: 'session-b', header: { cwd: repo } };
  const host = fakeHost({
    live: [a, b],
    workspaces: [{ id: 'w', path: repo, sessionIds: ['session-a', 'session-b'] }],
    list: [a, b].map((s) => ({ sessionId: s.id, updatedAt: Date.now(), cwd: repo, projections: { values: { title: s.id } } })),
  });
  const dispatched = [];
  const engine = createSlateEngine(host.ctx, {
    getSettings: () => DEFAULTS,
    dshHome: home,
    git: async (cwd, args) => (args[0] === 'rev-parse' ? { stdout: `${repo}\n${repo}/.git`, error: null } : { stdout: '', error: 'failed' }),
    branchOf: async () => ({ branch: 'main' }),
  });
  try {
    await engine.reconciler.run();
    return await fn({ engine, host, a, b, repo, home, dispatched, rpc: createRpcDispatcher({ store: engine.store, getSnapshot: () => engine.hub.current(), extraEndpoints: engine.endpoints }) });
  } finally {
    engine.dispose();
    await rm(home, { recursive: true, force: true });
  }
}

test('getSessionDetail / getEvidenceOutput: ring buffer, short output, cross-session and forged ids refused (AC-16)', async () => {
  await withEngine(async ({ engine, a, b, rpc }) => {
    const long = `${('line of output with ' + FAKE_SK + '\n').repeat(3000)}[exit code: 1]`;
    for (const e of [ev.turnStart(), ev.bash('c1', 'npm test'), ev.result('c1', long), ev.bash('c2', 'npm run lint'), ev.result('c2', 'ok\n[exit code: 0]'), ev.turnEnd()]) engine.tracker.handleEvent(a, e);
    engine.tracker.handleEvent(b, ev.turnStart());
    const detail = await rpc('getSessionDetail', { sessionId: 'session-a' });
    assert.equal(detail.ok, true);
    assert.equal(detail.value.evidence.length, 2);
    const [lint, testEv] = detail.value.evidence;
    assert.equal(lint.command, 'npm run lint');
    assert.equal(testEv.status, 'failed');
    assert.equal(JSON.stringify(detail.value).includes(FAKE_SK), false);

    const out = await rpc('getEvidenceOutput', { sessionId: 'session-a', evidenceId: testEv.id });
    assert.equal(out.ok, true);
    assert.equal(out.value.truncated, true);
    assert.ok(Buffer.byteLength(out.value.content) <= 64 * 1024);
    assert.ok(out.value.bytes > 64 * 1024);
    assert.equal(out.value.content.includes(FAKE_SK), false, 'output is redacted');
    const short = await rpc('getEvidenceOutput', { sessionId: 'session-a', evidenceId: lint.id });
    assert.deepEqual(short.value, { content: 'ok\n[exit code: 0]', bytes: 17, truncated: false });

    assert.equal((await rpc('getEvidenceOutput', { sessionId: 'session-b', evidenceId: testEv.id })).error.code, 'slate/evidence-not-found', 'cross-session id');
    assert.equal((await rpc('getEvidenceOutput', { sessionId: 'session-a', evidenceId: 'e0000000000000000' })).error.code, 'slate/evidence-not-found');
    assert.equal((await rpc('getEvidenceOutput', { sessionId: 'session-a', evidenceId: '../../etc/passwd' })).error.code, 'slate/invalid-params');
    assert.equal((await rpc('getSessionDetail', { sessionId: 'session-nope' })).error.code, 'slate/session-not-found');
    assert.equal((await rpc('getSessionDetail', { sessionId: { $ne: 1 } })).error.code, 'slate/invalid-params');
    assert.equal((await rpc('getSessionDetail', { workspacePath: '/etc' })).error.code, 'slate/invalid-params', 'clients cannot pass paths');
  });
});

test('cold output: the tool/result is read back from the session log by call id', async () => {
  const { writeSessionLog } = await import('./helpers/session-log.mjs');
  const home = await realpath(await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-cold-')));
  try {
    const repo = join(home, 'repos', 'Cold');
    await mkdir(repo, { recursive: true });
    const t = Date.now() - 3600e3;
    const big = `${'x'.repeat(500)}\n[exit code: 2]`;
    await writeSessionLog(home, repo, 'session-c', [ev.turnStart(1, t), ev.bash('k', 'make test', t), ev.result('k', big, { time: t }), ev.turnEnd({ kind: 'completed' }, t)]);
    const host = fakeHost({ workspaces: [{ id: 'w', path: repo, sessionIds: ['session-c'] }], list: [{ sessionId: 'session-c', updatedAt: t, cwd: repo, projections: { values: {} } }] });
    const engine = createSlateEngine(host.ctx, { getSettings: () => DEFAULTS, dshHome: home, git: async () => ({ stdout: '', error: 'failed' }), branchOf: async () => ({}) });
    await engine.reconciler.run();
    const detail = await engine.endpoints.getSessionDetail({ sessionId: 'session-c' });
    assert.equal(detail.evidence[0].source, 'log');
    const out = await engine.endpoints.getEvidenceOutput({ sessionId: 'session-c', evidenceId: detail.evidence[0].id });
    assert.equal(out.content, big);
    engine.dispose();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('refresh is limited to once per 3 s per client; presence validates clientId; saveMilestone is Phase 2', async () => {
  await withEngine(async ({ engine, rpc }) => {
    const first = await rpc('refresh', { clientId: 'win-1' });
    assert.deepEqual(first.value, { accepted: true });
    assert.deepEqual((await rpc('refresh', { clientId: 'win-1' })).value, { accepted: false });
    assert.deepEqual((await rpc('refresh', { clientId: 'win-2' })).value, { accepted: true });
    assert.deepEqual((await rpc('presence', { clientId: 'win-1', visible: true })).value, {});
    assert.equal(engine.presence.anyVisible(), true);
    await rpc('presence', { clientId: 'win-1', visible: false });
    assert.equal(engine.presence.anyVisible(), false);
    assert.equal((await rpc('presence', { clientId: '../x', visible: true })).error.code, 'slate/invalid-params');
    assert.equal((await rpc('saveMilestone', { sessionId: 'session-a' })).error.code, 'slate/unavailable');
  });
});

test('dispatchFix / dispatchSession: validated targets, redacted prompts, session/prompt only through dispatch.js', async () => {
  await withEngine(async ({ engine, host, a, b, rpc }) => {
    for (const e of [ev.turnStart(), ev.bash('c', 'API_TOKEN=supersecret npm test'), ev.result('c', 'fail with ghp_abcdefghijklmnopqrstuvwxyz\n[exit code: 1]'), ev.turnEnd()]) engine.tracker.handleEvent(a, e);
    engine.tracker.handleEvent(b, ev.turnStart());
    const fix = await rpc('dispatchFix', { sessionId: 'session-a' });
    assert.equal(fix.ok, true, JSON.stringify(fix));
    assert.equal(fix.value.sessionId, 'session-created-1');
    const create = host.state.invokes.find((r) => r.method === 'create');
    assert.deepEqual(create.args.request, { workspaceId: 'w' }, 'workspaceId preferred over cwd');
    const prompt = host.state.invokes.find((r) => r.method === 'prompt').args.request.content[0].text;
    assert.match(prompt, /npm test/);
    assert.equal(/supersecret|ghp_abcdefghijklmnop|project_progress/.test(prompt), false);

    const pid = engine.hub.current().sessions.find((s) => s.id === 'session-a').projectId;
    assert.equal((await rpc('dispatchSession', { projectId: pid, brief: '' })).error.code, 'slate/invalid-params');
    assert.equal((await rpc('dispatchSession', { projectId: pid, brief: 'x'.repeat(2001) })).error.code, 'slate/invalid-params');
    assert.equal((await rpc('dispatchSession', { projectId: pid, brief: 'go', targetSessionId: 'session-b' })).error.code, 'slate/session-busy', 'running target refused');
    assert.equal((await rpc('dispatchSession', { projectId: pid, brief: 'go', targetSessionId: 'session-zzz' })).error.code, 'slate/session-not-found');
    engine.tracker.handleEvent(b, ev.turnEnd());
    const reuse = await rpc('dispatchSession', { projectId: pid, brief: 'Write the changelog', targetSessionId: 'session-b' });
    assert.deepEqual(reuse.value, { sessionId: 'session-b', reused: true });
    const fresh = await rpc('dispatchSession', { projectId: pid, brief: 'New thing' });
    assert.deepEqual(fresh.value, { sessionId: 'session-created-1', reused: false });
  });
});

test('dispatchSession resume (§4.4, M11): interrupted only, fixed request queued to that session, brief ignored, refused while running elsewhere', async () => {
  await withEngine(async ({ engine, host, rpc }) => {
    const pid = engine.hub.current().sessions.find((s) => s.id === 'session-a').projectId;
    const busy = await rpc('dispatchSession', { projectId: pid, targetSessionId: 'session-a', resume: true, brief: '' });
    assert.equal(busy.error.code, 'slate/session-busy', 'not interrupted');
    assert.equal((await rpc('dispatchSession', { projectId: pid, resume: true })).error.code, 'slate/invalid-params', 'needs a target');
    const rec = engine.index.get('session-a');
    rec.state = 'interrupted';
    rec.stateAt = Date.now();
    rec.turnOpen = false;
    const before = host.state.invokes.length;
    const ok = await rpc('dispatchSession', { projectId: pid, targetSessionId: 'session-a', resume: true, brief: 'ignored text', locale: 'zh' });
    assert.deepEqual(ok.value, { sessionId: 'session-a', reused: true });
    const calls = host.state.invokes.slice(before);
    assert.equal(calls.some((r) => r.method === 'create'), false, 'no new session');
    const prompt = calls.find((r) => r.method === 'prompt').args.request;
    assert.equal(prompt.sessionId, 'session-a');
    assert.equal(prompt.mode, 'queue');
    assert.match(prompt.requestId, /^slate-resume-/);
    assert.equal(prompt.content[0].text, '上次运行在中途断了。请先看看做到哪一步（工作区改动和最后的输出），再把没做完的做完，做完跑相关验证。');
    const en = await rpc('dispatchSession', { projectId: pid, targetSessionId: 'session-a', resume: true, locale: 'en' });
    assert.equal(en.ok, true);
    assert.match(host.state.invokes.at(-1).args.request.content[0].text, /^The last run stopped partway/);
    rec.runningElsewhere = true;
    rec.live = false;
    assert.equal((await rpc('dispatchSession', { projectId: pid, targetSessionId: 'session-a', resume: true })).error.code, 'slate/session-elsewhere');
  });
});

test('SSE: one global snapshot stream per window; an open stream counts as a visible client until it closes', async () => {
  await withEngine(async ({ engine }) => {
    const ctx = mockConnCtx();
    registerRpc(ctx, {
      store: engine.store,
      getSnapshot: () => engine.hub.current(),
      subscribe: (send) => engine.hub.subscribe(send),
      extraEndpoints: engine.endpoints,
      onSseOpen: (id) => engine.onSseOpen(id),
    });
    assert.equal(engine.presence.anyVisible(), false);
    const abort = new AbortController();
    const res = await ctx.routes.get(SSE_PATH).fetch(new Request('http://h/api/dsh-slate/events?clientId=win-9', { signal: abort.signal }));
    const [first] = await readEvents(res, 1);
    assert.equal(first.data.v, 3);
    assert.equal(engine.presence.anyVisible(), true);
    assert.equal(engine.hub.subscribers, 1);
    abort.abort();
    assert.equal(engine.presence.anyVisible(), false);
    assert.equal(engine.hub.subscribers, 0);
    for (const dispose of ctx.disposers) dispose();
  });
});
