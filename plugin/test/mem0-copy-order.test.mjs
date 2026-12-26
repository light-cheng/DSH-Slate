// Mem0 copies and retirements of one entry in the order they were asked for, whatever Mem0's speed
// (SPEC §3.3.3). Slow calls are held by a gate, never by a delay.
import test from 'node:test';
import assert from 'node:assert/strict';

import { keptMem0Event } from '../src/docs/managed-store.js';
import { applyLedgerOps } from '../src/ledger/auto-ledger.js';
import { PID, settled, tick, until, withEngine } from './helpers/fake-mem0.mjs';

const RULE = 'u.rule0001';
const TEXT = '统一用 pnpm 安装依赖';
const V1 = 'Use PostgreSQL as the primary store';
const V2 = 'Use PostgreSQL 17 as the primary store';
const DOC = { projectId: PID, memoryId: 'dec_a', sourceKind: 'doc', docSection: 'decision' };

/** Holds each call of `method` until `open()`; `before` counts the ones that arrived. */
function gate(h, method = 'recordDecision') {
  const real = h.mem0.sync[method];
  const g = { arrived: [], open: null };
  let opened = new Promise((r) => { g.open = r; });
  h.mem0.sync[method] = async (p) => {
    g.arrived.push(p);
    const wait = opened;
    await wait;
    return real(p);
  };
  g.arrives = (n = 1) => until(() => g.arrived.length >= n);
  g.close = () => { opened = new Promise((r) => { g.open = r; }); };
  return g;
}
const meta = async (h) => (await h.store.readProject(PID)).meta;
const copyRecord = async (h, id) => (await meta(h)).recordedMem0Decisions?.[id];
const record = (h, id, text) => h.engine.ledgerHooks.onDecisionRecorded(PID, id, text);
const addRule = (h, id = RULE, text = TEXT) => h.store.addRule(PID, { id, text, active: true, source: 'auto' });

/** One decision edit confirmed by the user; returns its edit id. */
async function edit(h, op, change, supersededEvent = null) {
  const tx = await h.store.transactDocEdit(PID, ({ doc, now }) => {
    change(doc.decision, now);
    return { ok: true, mode: 'pending', targetPath: 'decision', doc, editMeta: { op, ...(supersededEvent ? { supersededEvent } : {}) } };
  });
  assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId: tx.edit.id })).ok, true);
  return tx.edit.id;
}
const addDecision = (h, id = 'dec_a', text = V1) => edit(h, 'add:decision', (d, now) => d.push({ id, text, status: 'active', source: 'agent', createdAt: now, updatedAt: now }));
const reword = (h, text, id = 'dec_a') => edit(h, 'update:decision', (d) => { d.find((x) => x.id === id).text = text; });
const replace = (h, id = 'dec_a', by = 'dec_b', text = 'Use SQLite') => edit(h, 'supersede:decision', (d, now) => {
  Object.assign(d.find((x) => x.id === id), { status: 'superseded', supersededAt: now, supersededBy: by });
  d.push({ id: by, text, status: 'active', source: 'agent', createdAt: now, updatedAt: now });
}, { projectId: PID, decisionId: id, oldSummary: V1, replacementSummary: text });
const undo = async (h, editId) => assert.equal((await h.engine.endpoints.undoDocEdit({ projectId: PID, editId })).ok, true);
const note = (h, ops) => applyLedgerOps({ managedStore: h.store, projectId: PID, ops, deps: h.engine.ledgerHooks.ledgerDeps });

test('delete a rule while its first copy is under way: the copy is retired once it lands', async () => {
  for (const existing of [false, true]) {
    await withEngine({}, async (h) => {
      if (existing) h.mem0.addExisting(PID, TEXT);
      const g = gate(h);
      await addRule(h);
      record(h, RULE, TEXT);
      assert.ok(await g.arrives());
      assert.equal((await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE })).ok, true, 'does not wait for Mem0');
      await tick();
      assert.equal(h.events.length, 0);
      g.open();
      await settled(h);
      assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, e.scope]), [[RULE, 'rule', 'all']]);
      assert.equal(h.mem0.copy(PID, RULE), 'outdated');
    });
  }
});

test('undo an automatic entry while its first copy is under way: ours is retired, one Mem0 had is not', async () => {
  for (const kind of ['add_memory', 'replace_memory']) {
    for (const existing of [false, true]) {
      await withEngine({}, async (h) => {
        const label = `${kind}, Mem0 had it: ${existing}`;
        if (existing) h.mem0.addExisting(PID, TEXT);
        await addRule(h, 'u.old00001', '统一用 npm 安装依赖');
        const g = gate(h);
        const [act] = await note(h, [kind === 'add_memory' ? { op: kind, text: TEXT } : { op: kind, oldId: 'u.old00001', text: TEXT }]);
        assert.ok(await g.arrives());
        assert.equal((await h.engine.endpoints.undoLedgerActivity({ projectId: PID, activityId: act.id })).ok, true, label);
        g.open();
        await settled(h);
        assert.deepEqual(h.events.map((e) => [e.decisionId, e.scope]), existing ? [] : [[act.targetId, 'all']], label);
        assert.equal(h.mem0.copy(PID, act.targetId), existing ? 'live' : 'outdated', label);
      });
    }
  }
});

test('replace a rule while its first copy is under way: the old copy ends outdated, and an undo leaves it live', async () => {
  for (const undone of [false, true]) {
    await withEngine({}, async (h) => {
      const g = gate(h);
      await addRule(h);
      record(h, RULE, TEXT);
      assert.ok(await g.arrives());
      const [act] = await note(h, [{ op: 'replace_memory', oldId: RULE, text: '统一用 bun 安装依赖' }]);
      if (undone) assert.equal((await h.engine.endpoints.undoLedgerActivity({ projectId: PID, activityId: act.id })).ok, true);
      g.open();
      await settled(h);
      assert.equal(h.mem0.copy(PID, RULE), undone ? 'live' : 'outdated');
      assert.notEqual(h.mem0.copy(PID, act.targetId), undone ? 'live' : 'outdated');
    });
  }
});

test('a rule replaced and brought back before its copy was sent is copied after all', async () => {
  await withEngine({}, async (h) => {
    await addRule(h);
    record(h, RULE, TEXT); // still reading the project when the rule is stopped
    await h.store.toggleRule(PID, RULE, false);
    const undoInfo = (await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE })).undo;
    await settled(h);
    assert.equal((await h.engine.endpoints.restoreLedgerMemory(undoInfo)).ok, true);
    await settled(h);
    assert.equal(h.mem0.copy(PID, RULE), 'live');
  });
});

test('delete or supersede a decision while a copy of it is under way or queued: it ends outdated', async () => {
  for (const how of ['delete', 'supersede']) {
    for (const reworded of [false, true]) {
      await withEngine({}, async (h) => {
        const label = `${how}, reworded: ${reworded}`;
        if (reworded) { await addDecision(h); await settled(h); }
        const g = gate(h);
        if (reworded) { await reword(h, V2); assert.ok(await g.arrives()); await reword(h, V1); } else { await addDecision(h); assert.ok(await g.arrives()); }
        if (how === 'delete') assert.equal((await h.engine.endpoints.deleteLedgerMemory(DOC)).ok, true);
        else await replace(h);
        await tick();
        assert.equal(h.events.length, 0, label);
        g.open();
        await settled(h);
        assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, 'scope' in e]), [['dec_a', 'decision', false]], label);
        assert.equal(h.mem0.copy(PID, 'dec_a'), 'outdated', label);
        if (how === 'supersede') assert.equal(h.mem0.copy(PID, 'dec_b'), 'live', label);
        const sent = h.mem0.calls.record.filter((c) => c.decisionId === 'dec_a');
        assert.equal(sent.length, reworded ? 2 : 1, 'a copy whose turn comes after the decision ended is not sent');
        for (const c of sent) assert.ok(Date.parse(c.at) < Date.parse(h.events[0].at), label);
      });
    }
  }
});

test('supersede, then undo, while the first copy is under way: the old decision stays live, the replacement does not', async () => {
  await withEngine({}, async (h) => {
    const g = gate(h);
    await addDecision(h);
    assert.ok(await g.arrives());
    const editId = await replace(h);
    await undo(h, editId);
    g.open();
    await settled(h);
    assert.equal(h.mem0.copy(PID, 'dec_a'), 'live');
    assert.notEqual(h.mem0.copy(PID, 'dec_b'), 'live');
    assert.equal(h.events.some((e) => e.decisionId === 'dec_a'), false);
  });
});

test('a queued copy sends the text that holds when its turn comes', async () => {
  await withEngine({}, async (h) => {
    const g = gate(h);
    await addDecision(h);
    assert.ok(await g.arrives());
    await reword(h, V2);
    await reword(h, 'Use PostgreSQL 18 as the primary store');
    g.open();
    await settled(h);
    assert.equal(h.mem0.textOf(PID, 'dec_a'), 'Use PostgreSQL 18 as the primary store');
    assert.equal(h.mem0.calls.record.some((c) => c.text === V2), false, 'the text in between is never sent');
  });
});

test('a copy that lands after the 10-second wait is put right: retired, or given the text that holds', async () => {
  for (const then of ['undo', 'delete', 'reword']) {
    await withEngine({}, async (h) => {
      h.engine.ledgerHooks.copyWaitMs = 20;
      const g = gate(h);
      const added = await addDecision(h);
      assert.ok(await g.arrives());
      await settled(h); // given up on, still under way
      if (then === 'undo') await undo(h, added);
      if (then === 'delete') await h.engine.endpoints.deleteLedgerMemory(DOC);
      if (then === 'reword') { h.mem0.state.available = false; await reword(h, V2); h.mem0.state.available = true; }
      await settled(h);
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'none', then);
      g.open();
      assert.ok(await until(() => (then === 'reword' ? h.mem0.textOf(PID, 'dec_a') === V2 : h.mem0.copy(PID, 'dec_a') === 'outdated')), then);
      await settled(h);
      assert.equal(h.mem0.copy(PID, 'dec_a'), then === 'reword' ? 'live' : 'outdated', then);
      assert.equal(g.arrived.length, then === 'reword' ? 2 : 1, 'no further calls');
    });
  }
});

test('stored at once but answered after the wait, with a delete and a restore in between: live again', async () => {
  for (const method of ['recordDecision', 'promoteRule']) {
    await withEngine({}, async (h) => {
      h.engine.ledgerHooks.copyWaitMs = 20;
      const real = h.mem0.sync[method];
      let answer;
      const held = new Promise((r) => { answer = r; });
      let calls = 0;
      h.mem0.sync[method] = async (p) => {
        const res = await real(p);
        if ((calls += 1) === 1) await held;
        return res;
      };
      const global = method === 'promoteRule';
      const target = global ? { projectId: PID, memoryId: RULE } : DOC;
      const area = global ? 'global' : PID;
      let saving = null;
      if (global) {
        await addRule(h);
        await record(h, RULE, TEXT);
        saving = h.engine.endpoints.promoteLedgerMemory({ ...target, confirmedByUser: true });
      } else await addDecision(h);
      assert.ok(await until(() => calls === 1));
      await settled(h);
      const gone = await h.engine.endpoints.deleteLedgerMemory(target);
      await settled(h);
      assert.equal(h.mem0.copy(area, target.memoryId), 'outdated');
      await h.engine.endpoints.restoreLedgerMemory(gone.undo);
      await settled(h);
      answer();
      await saving;
      assert.ok(await until(() => h.mem0.copy(area, target.memoryId) === 'live'), method);
      await settled(h);
      assert.equal(calls, 2);
    });
  }
});

test('a late copy of a memory Mem0 already had is not retired when the decision is undone', async () => {
  await withEngine({}, async (h) => {
    h.mem0.addExisting(PID, V1);
    h.engine.ledgerHooks.copyWaitMs = 20;
    const g = gate(h);
    const added = await addDecision(h);
    assert.ok(await g.arrives());
    await settled(h);
    await undo(h, added);
    g.open();
    assert.ok(await until(async () => (await copyRecord(h, 'dec_a'))?.event === 'DEDUP'));
    await settled(h);
    assert.deepEqual(h.events, []);
    assert.equal(h.mem0.copy(PID, 'dec_a'), 'live');
  });
});

test('delete a rule while it is being saved to Mem0: both copies are retired once it lands', async () => {
  for (const back of [false, true]) {
    await withEngine({}, async (h) => {
      await addRule(h);
      await record(h, RULE, TEXT);
      const g = gate(h, 'promoteRule');
      const saving = h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true });
      assert.ok(await g.arrives());
      const gone = await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
      if (back) await h.engine.endpoints.restoreLedgerMemory(gone.undo);
      g.open();
      assert.equal((await saving).ok, true);
      await settled(h);
      assert.equal(h.mem0.copy('global', RULE), back ? 'live' : 'outdated');
      assert.equal(h.mem0.copy(PID, RULE), back ? 'live' : 'outdated');
    });
  }
});

test('a rule deleted while being saved to Mem0 and restored after that is live again in both places', async () => {
  await withEngine({}, async (h) => {
    await addRule(h);
    await record(h, RULE, TEXT);
    const g = gate(h, 'promoteRule');
    const saving = h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true });
    assert.ok(await g.arrives());
    const gone = await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
    g.open();
    await saving;
    await settled(h);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
    await h.engine.endpoints.restoreLedgerMemory(gone.undo);
    await settled(h);
    assert.equal(h.mem0.copy('global', RULE), 'live');
    assert.equal(h.mem0.copy(PID, RULE), 'live');
  });
});

test('take a promotion back while it is under way: outdated, or live when saved once more', async () => {
  for (const again of [false, true]) {
    await withEngine({}, async (h) => {
      await addRule(h);
      const save = () => h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true });
      const g = gate(h, 'promoteRule');
      const calls = [save()];
      assert.ok(await g.arrives());
      assert.equal((await h.engine.endpoints.unpromoteLedgerMemory({ projectId: PID, memoryId: RULE })).ok, true);
      if (again) calls.push(save());
      await tick();
      g.open();
      for (const res of await Promise.all(calls)) assert.equal(res.ok, true);
      await settled(h);
      assert.equal(h.mem0.copy('global', RULE), again ? 'live' : 'outdated');
      assert.ok(await until(async () => Boolean((await meta(h)).promotedMem0Rules?.[RULE]) === again));
    });
  }
});

test('a restored rule Mem0 refused is not shown as saved, and saving it again asks Mem0', async () => {
  for (const event of ['ADD', 'DEDUP']) {
    await withEngine({}, async (h) => {
      if (event === 'DEDUP') h.mem0.addExisting('global', TEXT);
      await addRule(h);
      const save = () => h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true });
      const shown = async () => (await h.engine.endpoints.getOverlayState({ projectId: PID })).v3Ledger.memories.find((m) => m.id === RULE)?.global;
      assert.equal((await save()).event, event);
      assert.equal(await shown(), true);
      const gone = await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
      await settled(h);
      h.mem0.state.promoteReply = async () => ({ ok: false, reason: 'error' });
      assert.equal((await h.engine.endpoints.restoreLedgerMemory(gone.undo)).ok, true);
      assert.equal(h.mem0.copy('global', RULE), 'outdated');
      assert.equal(await shown(), false);
      h.mem0.state.promoteReply = null;
      const again = await save();
      assert.deepEqual([again.ok, again.idempotent, again.event], [true, undefined, event], 'and it is still known whose memory it is');
      assert.equal(h.mem0.copy('global', RULE), 'live');
      assert.equal(await shown(), true);
      assert.equal((await save()).idempotent, true);
    });
  }
});

test('whose memory: an explicit ADD of another memory is ours, also over DEDUP', async () => {
  assert.equal(keptMem0Event({ event: 'DEDUP', id: 'm1' }, { event: 'ADD', id: 'm2' }), 'ADD');
  assert.equal(keptMem0Event({ event: 'DEDUP', id: 'm1' }, { event: 'ADD', id: 'm1' }), 'DEDUP');
  assert.equal(keptMem0Event({ event: 'DEDUP', id: 'm1' }, { event: 'DEDUP', id: 'm2' }), 'DEDUP');
  assert.equal(keptMem0Event({ event: 'DEDUP', id: 'm1' }, { event: 'QUEUED' }), 'DEDUP');
  // The user's memory is removed in Mem0, the decision reworded: Slate writes its own, and an undo marks it.
  await withEngine({}, async (h) => {
    h.mem0.addExisting(PID, V1);
    const added = await addDecision(h);
    await settled(h);
    assert.equal((await copyRecord(h, 'dec_a')).event, 'DEDUP');
    h.mem0.rows.length = 0;
    const reworded = await reword(h, V2);
    await settled(h);
    assert.equal((await copyRecord(h, 'dec_a')).event, 'ADD');
    await undo(h, reworded);
    await undo(h, added);
    await settled(h);
    assert.equal(h.mem0.copy(PID, 'dec_a'), 'outdated');
  });
});

test('whose memory: a queued answer without an id keeps the last known one', async () => {
  await withEngine({}, async (h) => {
    const mark = (res) => h.store.markDecisionRecordedToMem0(PID, 'dec_a', res);
    await mark({ event: 'ADD', id: 'm1' });
    await mark({ event: 'QUEUED', eventId: 'evt_1' });
    assert.deepEqual([(await copyRecord(h, 'dec_a')).event, (await copyRecord(h, 'dec_a')).id], ['ADD', 'm1']);
    await mark({ event: 'DEDUP', id: 'm2' });
    assert.deepEqual([(await copyRecord(h, 'dec_a')).event, (await copyRecord(h, 'dec_a')).id], ['DEDUP', 'm2']);
    await h.store.markRulePromotedToMem0(PID, RULE, { event: 'ADD', id: 'm1' }, [PID]);
    await h.store.markRulePromotedToMem0(PID, RULE, { event: 'ADD', eventId: 'evt_1' }, [PID]);
    assert.equal((await meta(h)).promotedMem0Rules[RULE].mem0Id, 'm1');
  });
});
