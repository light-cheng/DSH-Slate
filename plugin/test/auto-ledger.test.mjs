/**
 * 0.3.2 ④ 边聊边记 (auto ledger): cue gate, planner, validation, apply/undo through the engine,
 * Mem0 supersede only when the old memory was saved to Mem0, and the Slate-only path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import {
  bigramCoverage,
  classifyLedgerCue,
  planLedgerOps,
  planLedgerOpsDeterministic,
  validateLedgerOps,
} from '../src/ledger/auto-ledger.js';

function makeHarness(tmpDir, { workspaces = [], mem0Sync = null } = {}) {
  let t = 1_800_000_000_000;
  const emitted = [];
  const services = {
    workspaceRegistry: { list: () => workspaces },
    ...(mem0Sync ? { mem0Sync } : {}),
  };
  const ctx = {
    get: (name) => services[name],
    on: () => () => {},
    emit: (name, payload) => emitted.push({ name, payload }),
  };
  const engine = createSlateEngine(ctx, {
    dshHome: join(tmpDir, 'dsh-home'),
    getSettings: () => ({ ...DEFAULT_SETTINGS }),
    now: () => t,
    setTimer: () => null,
  });
  engine.mountHooks(ctx);
  return { engine, emitted, advance(ms) { t += ms; }, close() { engine.dispose(); } };
}

const tick = () => new Promise((r) => setImmediate(r));

async function setupProject(h, dir, name = 'pocket-ledger') {
  const repo = join(dir, name);
  mkdirSync(repo, { recursive: true });
  await h.engine.managedStore.preloadAll();
  const id = await h.engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
  await h.engine.managedStore.ensureProject(id.projectId, { name, repoRoot: repo });
  const rec = h.engine.index.ensure('sess-1');
  Object.assign(rec, { projectId: id.projectId, cwd: repo, listTitle: 'Orders API', turn: 3, live: true, lastEventAt: 1_800_000_000_000 });
  return id.projectId;
}

test('auto-ledger cue gate: questions, chit-chat, pastes and code never plan anything', () => {
  for (const t of ['要不要改成 cursor？', '为什么这里报错', 'should we switch to pnpm', 'can you check the logs', '好的谢谢', '继续', 'ok']) {
    assert.ok(classifyLedgerCue(t).skip, `skips: ${t}`);
  }
  assert.equal(classifyLedgerCue('x'.repeat(700)).skip, 'too-long');
  assert.equal(classifyLedgerCue('```\n// 以后都按 cursor 分页\n```').skip, 'too-short');
  assert.deepEqual(classifyLedgerCue('以后都按 cursor 分页').cues, { rule: true, replace: false, todo: false, done: false });
  assert.equal(classifyLedgerCue('回头要补 CSV 导出的单测').cues.todo, true);
  assert.equal(classifyLedgerCue('CSV 导出做完了').cues.done, true);
  assert.equal(classifyLedgerCue('分页改成 cursor，不用 offset 了').cues.replace, true);
});

test('auto-ledger deterministic planner and validation', () => {
  const memories = [{ id: 'u.old', text: '订单列表用 offset 分页', active: true }];
  const todos = [{ id: 'td_1', text: '补齐 CSV 导出', done: false }, { id: 'td_2', text: '已完成的旧事项', done: true }];
  const p = (text) => {
    const cls = classifyLedgerCue(text);
    return validateLedgerOps(planLedgerOpsDeterministic({ text: cls.text, cues: cls.cues, memories, todos }), { memories, todos });
  };
  assert.deepEqual(p('以后都按 cursor 分页'), [{ op: 'add_memory', text: '按 cursor 分页' }]);
  assert.deepEqual(p('分页改成 cursor 方式，不用 offset 了'), [{ op: 'replace_memory', oldId: 'u.old', text: '分页改成 cursor 方式，不用 offset 了' }]);
  assert.deepEqual(p('回头要补一下 CSV 导出的单测'), [{ op: 'add_todo', text: '补一下 CSV 导出的单测' }]);
  assert.deepEqual(p('CSV 导出做完了'), [{ op: 'done_todo', todoId: 'td_1' }]);
  assert.deepEqual(p('登录页做完了'), [], 'done without a matching open todo is ignored');
  assert.ok(bigramCoverage('补齐 CSV 导出', 'CSV 导出做完了') >= 0.5);

  // Model output is never trusted blindly.
  const ops = validateLedgerOps([
    { op: 'replace_memory', oldId: 'u.missing', text: '用 cursor 分页' },
    { op: 'done_todo', todoId: 'td_2' },
    { op: 'add_memory', text: '订单列表用 offset 分页' },
    { op: 'add_memory', text: '低置信度条目', confidence: 0.4 },
    { op: 'add_todo', text: 'a' },
    { op: 'add_todo', text: '写迁移脚本' },
    { op: 'add_todo', text: '补接口文档' },
    { op: 'add_todo', text: '整理发布说明' },
    { op: 'add_todo', text: '第四条超出上限' },
  ], { memories, todos });
  assert.deepEqual(ops.map((o) => o.text), ['写迁移脚本', '补接口文档', '整理发布说明'], 'invalid ids, duplicates, low confidence and >3 ops are dropped');
  assert.deepEqual(validateLedgerOps([{ op: 'add_todo', text: '写迁移脚本' }], { memories, todos, overallConfidence: 0.5 }), []);
});

test('auto-ledger planner: zero model calls without a model, chat skipped before planning', async () => {
  const r1 = await planLedgerOps({ text: '好的谢谢', memories: [], todos: [] });
  assert.equal(r1.llmCalls, 0);
  assert.equal(r1.skip, 'chat');
  const r2 = await planLedgerOps({ ctx: { get: () => undefined }, text: '以后都按 cursor 分页', memories: [], todos: [] });
  assert.equal(r2.llmCalls, 0);
  assert.equal(r2.planner, 'rules');
  assert.equal(r2.ops.length, 1);
});

test('auto-ledger engine: add / replace (Mem0 supersede) / todo / done, per-item undo and the 边聊边记 switch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-slate-autoledger-'));
  const promoteCalls = [];
  const mem0Sync = {
    version: 1,
    available: () => true,
    async promoteRule(payload) {
      promoteCalls.push(payload);
      return { ok: true, event: 'ADD', id: `mem0-${promoteCalls.length}` };
    },
  };
  const h = makeHarness(dir, { mem0Sync });
  try {
    const pid = await setupProject(h, dir);
    const run = (text, entry = null) => h.engine.ledgerHooks.onUserText('sess-1', text, entry);

    // Chit-chat: nothing recorded.
    assert.deepEqual(await run('好的，谢谢'), []);

    // New agreement.
    const [addAct] = await run('以后都按 cursor 分页', { id: 'm1' });
    assert.equal(addAct.kind, 'add_memory');
    let ov = await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-1' });
    let mem = ov.v3Ledger.memories.find((m) => m.text === '按 cursor 分页');
    assert.ok(mem, 'auto memory visible');
    assert.equal(mem.auto, true);
    assert.equal(mem.sessionId, 'sess-1');
    assert.equal(mem.activity.kind, 'add_memory');
    assert.equal(ov.v3Ledger.autoLedger.enabled, true);
    assert.ok(ov.v3Ledger.autoLedger.seq >= 1);
    assert.equal(ov.v3Ledger.autoLedger.latest.id, addAct.id);

    // Same host entry delivered twice lands once.
    assert.deepEqual(await run('以后都按 cursor 分页', { id: 'm1' }), []);

    // Save to Mem0, then change our mind -> old stopped, replaced, Mem0 told the old one is superseded.
    const prom = await h.engine.endpoints.promoteLedgerMemory({ projectId: pid, memoryId: mem.id, confirmedByUser: true });
    assert.equal(prom.ok, true);
    const before = h.emitted.length;
    const [repAct] = await run('分页改成 keyset 方式，不按 cursor 了', { id: 'm2' });
    await tick();
    assert.equal(repAct.kind, 'replace_memory');
    assert.equal(repAct.oldId, mem.id);
    assert.equal(repAct.mem0Superseded, true);
    const sup = h.emitted.slice(before).filter((e) => e.name === 'slate/decision-superseded');
    assert.equal(sup.length, 1, 'one decision-superseded event for the promoted old memory');
    ov = await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-1' });
    assert.equal(ov.v3Ledger.memories.some((m) => m.id === mem.id), false, 'old memory no longer listed');
    const repl = ov.v3Ledger.memories.find((m) => m.id === repAct.targetId);
    assert.equal(repl.activity.kind, 'replace_memory');
    assert.equal(repl.activity.oldText, '按 cursor 分页');
    assert.equal(repl.activity.mem0Superseded, true);
    const stateAfterReplace = await h.engine.managedStore.readProject(pid);
    const oldRule = stateAfterReplace.rules.find((r) => r.id === mem.id);
    assert.equal(oldRule.active, false, 'old memory kept as stopped history');
    assert.equal(oldRule.replacedBy, repAct.targetId);

    // Undo the replacement: new one gone, old one back, Mem0 entry restored.
    const promoteBefore = promoteCalls.length;
    const undoRep = await h.engine.endpoints.undoLedgerActivity({ projectId: pid, activityId: repAct.id });
    assert.equal(undoRep.ok, true);
    assert.equal(undoRep.kind, 'replace_memory');
    assert.equal(undoRep.mem0Restored, true);
    assert.equal(promoteCalls.length, promoteBefore + 1);
    assert.ok(undoRep.overlayState.v3Ledger.memories.some((m) => m.id === mem.id && m.global === true));
    assert.equal(undoRep.overlayState.v3Ledger.memories.some((m) => m.id === repAct.targetId), false);
    assert.equal((await h.engine.endpoints.undoLedgerActivity({ projectId: pid, activityId: repAct.id })).reason, 'already-undone');

    // Todo added, then confirmed done; both revertible.
    const [todoAct] = await run('回头要补一下 CSV 导出的单测', { id: 'm3' });
    assert.equal(todoAct.kind, 'add_todo');
    ov = await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-1' });
    const td = ov.v3Ledger.todos.find((x) => x.id === todoAct.targetId);
    assert.equal(td.auto, true);
    const [doneAct] = await run('CSV 导出的单测补好了', { id: 'm4' });
    assert.equal(doneAct.kind, 'done_todo');
    ov = await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-1' });
    const tdDone = ov.v3Ledger.todos.find((x) => x.id === todoAct.targetId);
    assert.equal(tdDone.done, true);
    assert.equal(tdDone.autoDone, true);
    assert.equal(tdDone.activity.kind, 'done_todo');
    const undoDone = await h.engine.endpoints.undoLedgerActivity({ projectId: pid, activityId: doneAct.id });
    assert.equal(undoDone.overlayState.v3Ledger.todos.find((x) => x.id === todoAct.targetId).done, false);
    const undoTodo = await h.engine.endpoints.undoLedgerActivity({ projectId: pid, activityId: todoAct.id });
    assert.equal(undoTodo.overlayState.v3Ledger.todos.some((x) => x.id === todoAct.targetId), false);

    // Undo a plain add.
    const undoAdd = await h.engine.endpoints.undoLedgerActivity({ projectId: pid, activityId: addAct.id });
    assert.equal(undoAdd.ok, true);

    // Switch off: nothing is recorded; the choice survives a restart (Slate-owned prefs file).
    const off = await h.engine.endpoints.setAutoLedger({ enabled: false });
    assert.equal(off.enabled, false);
    assert.deepEqual(await run('以后都用 pnpm', { id: 'm5' }), []);
    ov = await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-1' });
    assert.equal(ov.v3Ledger.autoLedger.enabled, false);
    await assert.rejects(() => h.engine.endpoints.setAutoLedger({ enabled: 'yes' }));
  } finally {
    h.close();
    rmSync(dir, { recursive: true, force: true });
  }
  const h2 = makeHarness(dir);
  try {
    await h2.engine.managedStore.preloadAll();
    assert.equal(h2.engine.managedStore.getPrefsSync().autoLedger, true, 'fresh home defaults to on');
  } finally {
    h2.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auto-ledger Slate only: replace never emits Mem0 events and the view shows no expired hint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-slate-autoledger-solo-'));
  const h = makeHarness(dir);
  try {
    const pid = await setupProject(h, dir, 'solo-proj');
    await h.engine.ledgerHooks.onUserText('sess-1', '以后都用 offset 分页', { id: 's1' });
    const [rep] = await h.engine.ledgerHooks.onUserText('sess-1', '分页改成 cursor，不用 offset 了', { id: 's2' });
    await tick();
    assert.equal(rep.kind, 'replace_memory');
    assert.equal(rep.mem0Superseded, undefined);
    assert.equal(h.emitted.filter((e) => e.name === 'slate/decision-superseded').length, 0);
    const ov = await h.engine.endpoints.getOverlayState({ projectId: pid, sessionId: 'sess-1' });
    assert.equal(ov.v3Ledger.trioActive, false);
    const m = ov.v3Ledger.memories.find((x) => x.id === rep.targetId);
    assert.equal(m.activity.mem0Superseded, undefined);
    assert.equal(m.global, false);
  } finally {
    h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
