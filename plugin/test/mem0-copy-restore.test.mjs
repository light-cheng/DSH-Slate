// Mem0 copies of rules and decisions: which copies a retired rule marks outdated (`scope`), and what a
// restore or an undo brings back (SPEC §3.3.3). The fake Mem0 follows the agreed contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { promoteRuleToMem0, recordDecisionToMem0 } from '../src/interop.js';
import { formatDecisionSupersededEvent } from '../src/slate-context.js';
import { createUserMessageCache } from '../src/docs/user-messages.js';
import { mountWriteTools } from '../src/docs/write-tools.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { keptMem0Event } from '../src/docs/managed-store.js';
import { undoLedgerActivity } from '../src/ledger/auto-ledger.js';
import { PID, settled, until, withEngine } from './helpers/fake-mem0.mjs';

const RULE = 'u.rule0001';
const TEXT = '统一用 pnpm 安装依赖';

/** A rule saved to Mem0: `global` / `project` are the event each copy was first answered with. */
async function seedRule({ store, mem0 }, { id = RULE, text = TEXT, global = null, project = null, source = 'auto' } = {}) {
  await store.addRule(PID, { id, text, active: true, source });
  for (const [area, event] of [['global', global], [PID, project]]) {
    if (!event) continue;
    const row = mem0.addExisting(area, text);
    Object.assign(row, { slateId: id, bySlate: event !== 'DEDUP' });
    if (area === 'global') await store.markRulePromotedToMem0(PID, id, { event, id: row.id }, [PID]);
    else await store.markDecisionRecordedToMem0(PID, id, { event, id: row.id });
  }
}
const metaOf = async (store) => (await store.readProject(PID)).meta;
const promotedEvent = async (store, id = RULE) => (await metaOf(store)).promotedMem0Rules?.[id]?.event;
const recordedEvent = async (store, id = RULE) => (await metaOf(store)).recordedMem0Decisions?.[id]?.event;

async function addDecision({ store, engine, mem0 }, id = 'dec_pg', text = 'Use PostgreSQL as the primary store') {
  await store.transactDocEdit(PID, ({ doc }) => {
    doc.decision.push({ id, text, status: 'active', source: 'agent', createdAt: 1, updatedAt: 1 });
    return { ok: true, mode: 'apply', targetPath: 'decision', doc, editMeta: { op: 'add:decision' } };
  });
  if (mem0.sync.recordDecision) await engine.ledgerHooks.onDecisionRecorded(PID, id, text);
}

const del = (h) => h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });

/** A supersede of one decision waiting for confirmation, as `slate_propose` queues it. */
async function queueSupersede({ store }, id, extra = {}) {
  const tx = await store.transactDocEdit(PID, ({ doc, now }) => {
    const item = doc.decision.find((d) => d.id === id);
    const supersededEvent = { projectId: PID, decisionId: id, oldSummary: item.text, ...extra };
    Object.assign(item, { status: 'superseded', supersededAt: now, updatedAt: now });
    return { ok: true, mode: 'pending', targetPath: 'decision', doc, editMeta: { op: 'supersede:decision', supersededEvent } };
  });
  return tx.edit.id;
}

/* ------------------------------------------------------------------ 1. scope */

test('scope: three values on a rule, only `project` on a decision, version stays 1', () => {
  const base = { projectId: PID, decisionId: RULE, oldSummary: 'Use npm', at: 1000 };
  for (const scope of ['global', 'project', 'all']) {
    const ev = formatDecisionSupersededEvent({ ...base, kind: 'rule', scope });
    assert.equal(ev.scope, scope);
    assert.equal(ev.version, 1);
    const dec = formatDecisionSupersededEvent({ ...base, kind: 'decision', scope });
    assert.equal(dec.scope, scope === 'project' ? 'project' : undefined, `decision with ${scope}`);
    assert.equal('scope' in dec, scope === 'project');
    assert.equal(dec.version, 1);
    assert.equal('scope' in formatDecisionSupersededEvent({ ...base, scope }), false, 'not without a kind');
  }
  for (const kind of ['rule', 'decision']) {
    for (const scope of ['ALL', 'everything', '', null, true, ['all'], ['project'], undefined]) {
      assert.equal('scope' in formatDecisionSupersededEvent({ ...base, kind, scope }), false, `dropped: ${String(scope)}`);
    }
  }
});

test('scope: deleting a rule marks both copies outdated', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    assert.equal((await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE })).mem0Superseded, true);
    await settled(h);
    assert.deepEqual(h.events.map((e) => [e.kind, e.scope]), [['rule', 'all']]);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
    assert.equal(h.mem0.copy(PID, RULE), 'outdated');
  });
});

test('scope: retiring a rule does not tell ADD from DEDUP', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'DEDUP', project: 'DEDUP' });
    await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
    await settled(h);
    assert.deepEqual(h.events.map((e) => e.scope), ['all']);
  });
});

test('scope: taking back a promotion marks only the global copy', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    assert.equal((await h.engine.endpoints.unpromoteLedgerMemory({ projectId: PID, memoryId: RULE })).ok, true);
    await settled(h);
    assert.deepEqual(h.events.map((e) => [e.kind, e.scope]), [['rule', 'global']]);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
    assert.equal(h.mem0.copy(PID, RULE), 'live');
  });
});

/** Chat line → decision model (mocked fetch) → a real replace through the engine's own ledger deps. */
async function replaceByChat(h, newText) {
  Object.assign(h.engine.index.ensure('sess-1'), { projectId: PID, live: true });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ ops: [{ op: 'replace_memory', oldId: RULE, text: newText }], confidence: 0.95 }) } }] }),
  });
  try {
    return await h.engine.ledgerHooks.onUserText('sess-1', `以后${newText}`, { id: 'm1' });
  } finally {
    globalThis.fetch = realFetch;
  }
}
const MODEL = { learnDecisionBaseUrl: 'https://decision.example.com/v1', learnDecisionModel: 'decision-1', learnDecisionApiKey: 'k', learnDecisionEnabled: true };

test('scope: a rule replaced while chatting marks both copies outdated', async () => {
  await withEngine({ settings: MODEL }, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    const [act] = await replaceByChat(h, '统一用 bun 安装依赖');
    assert.equal(act?.kind, 'replace_memory');
    assert.equal(act.mem0Superseded, true);
    await settled(h);
    assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, e.scope]), [[RULE, 'rule', 'all']]);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
    assert.equal(h.mem0.copy(PID, RULE), 'outdated');
  });
});

test('scope: a decision deleted or superseded carries none', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h, 'dec_a', 'Use PostgreSQL as the primary store');
    await addDecision(h, 'dec_b', 'Use Redis for the job queue');
    await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: 'dec_a', sourceKind: 'doc', docSection: 'decision' });
    const editId = await queueSupersede(h, 'dec_b', { scope: 'all' });
    assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId })).ok, true);
    await settled(h);
    assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, 'scope' in e]), [['dec_a', 'decision', false], ['dec_b', 'decision', false]]);
  });
});

test('scope: every rule event built in src/ names one; of the decision events only an undone new decision does', async () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith('.js'));
  let rules = 0;
  const scopedDecisions = [];
  for (const file of files) {
    const src = await readFile(join(root, file), 'utf8');
    for (const line of src.split('\n').filter((l) => /oldSummary/.test(l) && /kind: '/.test(l))) {
      for (const [fields] of line.matchAll(/kind: '(?:rule|decision)'[^}]*/g)) {
        const scope = /\bscope(?:: ([^,\s}]+))?/.exec(fields);
        if (fields.startsWith("kind: 'decision'")) {
          if (scope) scopedDecisions.push(scope[1]);
          continue;
        }
        rules += 1;
        assert.ok(scope, `${file}: a rule event without scope: ${line.trim()}`);
      }
    }
  }
  assert.ok(rules >= 3, `found ${rules} rule events`);
  assert.deepEqual(scopedDecisions, ["'project'"]);
});

test('scope: an older Mem0 ignores it and still handles the event', async () => {
  await withEngine({ legacy: true }, async (h) => {
    await seedRule(h, { global: 'ADD' });
    await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
    await settled(h);
    assert.equal(h.events.length, 1);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
  });
});

/* ------------------------------------------------------------------ 2. restore brings the project copy back */

test('restore: a rule copied to the project is copied again with the same id and text, later than the mark', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { project: 'ADD' });
    const gone = await del(h);
    await settled(h);
    assert.equal(h.mem0.copy(PID, RULE), 'outdated');
    assert.equal((await h.engine.endpoints.restoreLedgerMemory(gone.undo)).ok, true);
    assert.ok(await until(() => h.mem0.copy(PID, RULE) === 'live'), 'the project copy is live again');
    assert.equal(h.mem0.calls.record.length, 1);
    const [call] = h.mem0.calls.record;
    assert.deepEqual([call.decisionId, call.projectId, call.text, call.kind], [RULE, PID, TEXT, 'decision']);
    assert.equal(call.at, new Date(Date.parse(call.at)).toISOString());
    assert.ok(Date.parse(call.at) > Date.parse(h.events[0].at));
    assert.equal(h.mem0.calls.promote.length, 0, 'never promoted: no global call');
  });
});

test('restore: both copies of a promoted rule come back', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    const gone = await del(h);
    await settled(h);
    await h.engine.endpoints.restoreLedgerMemory(gone.undo);
    assert.ok(await until(() => h.mem0.copy(PID, RULE) === 'live'));
    assert.equal(h.mem0.copy('global', RULE), 'live');
  });
});

test('restore: a project decision is copied again', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h);
    const gone = await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: 'dec_pg', sourceKind: 'doc', docSection: 'decision' });
    await settled(h);
    assert.equal(h.mem0.copy(PID, 'dec_pg'), 'outdated');
    assert.equal((await h.engine.endpoints.restoreLedgerMemory(gone.undo)).ok, true);
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'live'));
    assert.equal(h.mem0.calls.record.at(-1).text, 'Use PostgreSQL as the primary store');
  });
});

test('restore: undoing a replacement brings back both copies of the old rule', async () => {
  await withEngine({ settings: MODEL }, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    const [act] = await replaceByChat(h, '统一用 bun 安装依赖');
    await settled(h);
    assert.ok(await until(() => recordedEvent(h.store, act.targetId)));
    const undone = await h.engine.endpoints.undoLedgerActivity({ projectId: PID, activityId: act.id });
    assert.equal(undone.mem0Restored, true);
    assert.ok(await until(() => h.mem0.copy(PID, RULE) === 'live'));
    assert.equal(h.mem0.copy('global', RULE), 'live');
    assert.equal(h.mem0.copy(PID, act.targetId), 'outdated', 'the replacement is retired');
    const again = h.mem0.calls.record.at(-1);
    assert.deepEqual([again.decisionId, again.text], [RULE, TEXT]);
  });
});

test('restore: undoing a doc edit that superseded a decision copies the decision again, and only that one', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h, 'dec_keep', 'Use Redis for the job queue');
    await addDecision(h);
    const editId = await queueSupersede(h, 'dec_pg');
    assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId })).ok, true);
    await settled(h);
    assert.equal(h.mem0.copy(PID, 'dec_pg'), 'outdated');
    const before = h.mem0.calls.record.length;
    assert.equal((await h.engine.endpoints.undoDocEdit({ projectId: PID, editId })).ok, true);
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'live'));
    assert.deepEqual(h.mem0.calls.record.slice(before).map((c) => c.decisionId), ['dec_pg']);
  });
});

test('restore: never copied → not copied; Mem0 off → no call; an older Mem0 → no error', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h);
    const gone = await del(h);
    assert.equal((await h.engine.endpoints.restoreLedgerMemory(gone.undo)).ok, true);
    await settled(h);
    assert.equal(h.mem0.calls.record.length + h.mem0.calls.promote.length, 0);
  });
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    const gone = await del(h);
    h.mem0.state.available = false;
    assert.equal((await h.engine.endpoints.restoreLedgerMemory(gone.undo)).ok, true);
    await settled(h);
    assert.equal(h.mem0.calls.record.length + h.mem0.calls.promote.length, 0);
  });
  await withEngine({ legacy: true }, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    const gone = await del(h);
    const back = await h.engine.endpoints.restoreLedgerMemory(gone.undo);
    assert.equal(back.ok, true);
    assert.equal((await h.store.readProject(PID)).rules.find((r) => r.id === RULE).active, true);
  });
});

test('restore: a failing or hanging copy never holds the restore up, and only this rule is copied', async () => {
  for (const reply of [async () => { throw new Error('boom'); }, async () => ({ ok: false, reason: 'error' }), () => new Promise(() => {})]) {
    await withEngine({}, async (h) => {
      await seedRule(h, { project: 'ADD' });
      await seedRule(h, { id: 'u.other001', text: '提交前先跑 verify', project: 'ADD' });
      const gone = await del(h);
      h.mem0.state.recordReply = reply;
      assert.equal((await h.engine.endpoints.restoreLedgerMemory(gone.undo)).ok, true);
      assert.ok(await until(() => h.mem0.calls.record.length > 0));
      assert.deepEqual(h.mem0.calls.record.map((c) => c.decisionId), [RULE]);
      assert.equal(await recordedEvent(h.store), 'ADD', 'the record of the copy is kept');
    });
  }
});

test('restore: the project copy record keeps saying whose memory it is', async () => {
  for (const event of ['ADD', 'DEDUP']) {
    await withEngine({}, async (h) => {
      await seedRule(h, { project: event });
      const gone = await del(h);
      await settled(h);
      const before = (await metaOf(h.store)).recordedMem0Decisions[RULE].at;
      await h.engine.endpoints.restoreLedgerMemory(gone.undo);
      assert.ok(await until(async () => (await metaOf(h.store)).recordedMem0Decisions[RULE].at > before));
      assert.equal(await recordedEvent(h.store), event);
    });
  }
});

/* ------------------------------------------------------------------ 3. a restored promotion can still be taken back */

for (const [event, canTakeBack] of [['ADD', true], ['DEDUP', false]]) {
  test(`restored promotion: recorded as ${event}, it stays ${event} after delete → restore`, async () => {
    await withEngine({}, async (h) => {
      await seedRule(h, { global: event, project: event });
      const gone = await del(h);
      await settled(h);
      await h.engine.endpoints.restoreLedgerMemory(gone.undo);
      assert.equal(h.mem0.calls.promote.length, 1);
      assert.equal(h.mem0.copy('global', RULE), 'live');
      assert.equal(await promotedEvent(h.store), event);
      h.events.length = 0;
      const back = await h.engine.endpoints.unpromoteLedgerMemory({ projectId: PID, memoryId: RULE });
      await settled(h);
      assert.equal(back.ok, canTakeBack);
      if (canTakeBack) assert.deepEqual(h.events.map((e) => e.scope), ['global']);
      else assert.equal(back.reason, 'mem0-dedup-existing');
      assert.equal(h.mem0.copy('global', RULE), canTakeBack ? 'outdated' : 'live');
    });
  });

  test(`restored promotion: an undone replacement keeps ${event}`, async () => {
    await withEngine({ settings: MODEL }, async (h) => {
      await seedRule(h, { global: event });
      const [act] = await replaceByChat(h, '统一用 bun 安装依赖');
      await settled(h);
      const undone = await h.engine.endpoints.undoLedgerActivity({ projectId: PID, activityId: act.id });
      assert.equal(undone.mem0Restored, true);
      assert.equal(await promotedEvent(h.store), event);
    });
  });
}

test('restored promotion: a DEDUP record stays DEDUP when Mem0 answers restored or queued, and is ours after an ADD', async () => {
  for (const reply of [{ ok: true, event: 'ADD', id: 'mem_new' }, { ok: true, event: 'DEDUP', id: 'mem_1', restored: true }, { ok: true, event: 'QUEUED', eventId: 'evt_1' }]) {
    await withEngine({}, async (h) => {
      await seedRule(h, { global: 'DEDUP' });
      const gone = await del(h);
      h.mem0.state.promoteReply = async () => reply;
      await h.engine.endpoints.restoreLedgerMemory(gone.undo);
      assert.equal(h.mem0.calls.promote.length, 1);
      assert.equal(await promotedEvent(h.store), reply.event === 'ADD' ? 'ADD' : 'DEDUP');
    });
  }
});

test('restored promotion: a failed call keeps the old record', async () => {
  for (const reply of [async () => { throw new Error('boom'); }, async () => ({ ok: false, reason: 'error' })]) {
    await withEngine({}, async (h) => {
      await seedRule(h, { global: 'ADD' });
      const gone = await del(h);
      h.mem0.state.promoteReply = reply;
      const back = await h.engine.endpoints.restoreLedgerMemory(gone.undo);
      assert.equal(back.ok, true);
      assert.equal(h.mem0.calls.promote.length, 1);
      assert.equal(await promotedEvent(h.store), 'ADD');
    });
  }
});

test('restored promotion: with Mem0 off the old record is kept', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD' });
    const gone = await del(h);
    h.mem0.state.available = false;
    await h.engine.endpoints.restoreLedgerMemory(gone.undo);
    assert.equal(h.mem0.calls.promote.length, 0);
    assert.equal(await promotedEvent(h.store), 'ADD');
  });
});

test('promoteRule: `restored` passes only as true', async () => {
  const ask = (restored) => promoteRuleToMem0(
    { get: (n) => (n === 'mem0Sync' ? { version: 1, available: () => true, promoteRule: async () => ({ ok: true, event: 'DEDUP', id: 'mem_1', restored }) } : undefined) },
    { ruleId: RULE, text: TEXT, sourceProjects: [PID], confirmedByUser: true },
  );
  assert.deepEqual(await ask(true), { ok: true, event: 'DEDUP', id: 'mem_1', restored: true });
  for (const v of [false, 'true', 1, {}, undefined]) assert.deepEqual(await ask(v), { ok: true, event: 'DEDUP', id: 'mem_1' });
});

test('promote again after taking it back: ours when Mem0 says restored, otherwise DEDUP as before', async () => {
  for (const [restored, event] of [[true, 'ADD'], [undefined, 'DEDUP']]) {
    await withEngine({}, async (h) => {
      await seedRule(h, { global: 'ADD' });
      await h.engine.endpoints.unpromoteLedgerMemory({ projectId: PID, memoryId: RULE });
      await settled(h);
      if (!restored) h.mem0.state.promoteReply = async () => ({ ok: true, event: 'DEDUP', id: 'mem_1' });
      const again = await h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true });
      assert.equal(again.ok, true);
      assert.equal(again.event, event, 'the overlay offers to take it back only for ADD');
      assert.equal(await promotedEvent(h.store), event);
    });
  }
});

test('whose memory a copy is: DEDUP stays, ADD stays unless Mem0 names a different memory', () => {
  const kept = (prev, res) => keptMem0Event(prev, { id: 'm1', ...res });
  for (const event of ['DEDUP', 'QUEUED']) assert.equal(kept({ event: 'DEDUP', id: 'm1' }, { event, id: 'm2', restored: true }), 'DEDUP');
  assert.equal(kept({ event: 'ADD', id: 'm1' }, { event: 'DEDUP' }), 'ADD');
  assert.equal(kept({ event: 'ADD' }, { event: 'DEDUP' }), 'ADD');
  assert.equal(kept({ event: 'ADD', id: 'm1' }, { event: 'QUEUED', id: undefined }), 'ADD');
  assert.equal(kept({ event: 'ADD', id: 'm1' }, { event: 'DEDUP', id: 'm2' }), 'DEDUP', 'the user had saved the same text themselves');
  assert.equal(kept({ event: 'ADD', id: 'm1' }, { event: 'DEDUP', id: 'm2', restored: true }), 'ADD');
  assert.equal(kept(undefined, { event: 'DEDUP' }), 'DEDUP');
  assert.equal(kept({ event: 'QUEUED' }, { event: 'ADD' }), 'ADD');
});

/* ------------------------------------------------------------------ 4. undoing an automatic entry */

const UNDO_CASES = [
  // [promotion record, project copy record, expected scope]
  ['ADD', 'ADD', 'all'],
  ['ADD', null, 'all'],
  [null, 'ADD', 'all'],
  [null, 'QUEUED', 'all'],
  ['DEDUP', 'ADD', 'project'],
  ['DEDUP', 'QUEUED', 'project'],
  ['ADD', 'DEDUP', 'global'],
  ['DEDUP', 'DEDUP', null],
  ['DEDUP', null, null],
  [null, 'DEDUP', null],
  [null, null, null],
  ['QUEUED', null, null],
  ['QUEUED', 'DEDUP', null],
];
for (const kind of ['add_memory', 'replace_memory']) {
  test(`undo ${kind}: a memory Mem0 already had is never marked outdated`, async () => {
    for (const [global, project, scope] of UNDO_CASES) {
      await withEngine({}, async (h) => {
        const label = `promoted ${global}, project copy ${project}`;
        await seedRule(h, { global, project });
        if (kind === 'replace_memory') {
          await seedRule(h, { id: 'u.old00001', text: '统一用 npm 安装依赖' });
          await h.store.toggleRule(PID, 'u.old00001', false);
        }
        await h.store.recordLedgerActivity(PID, { id: 'la_1', kind, targetId: RULE, text: TEXT, ...(kind === 'replace_memory' ? { oldId: 'u.old00001', oldText: '统一用 npm 安装依赖' } : {}) });
        const undone = await h.engine.endpoints.undoLedgerActivity({ projectId: PID, activityId: 'la_1' });
        assert.equal(undone.ok, true, label);
        await settled(h);
        assert.deepEqual(h.events.map((e) => [e.decisionId, e.scope]), scope ? [[RULE, scope]] : [], label);
        if (global === 'DEDUP') assert.equal(h.mem0.copy('global', RULE), 'live', label);
        if (project === 'DEDUP') assert.equal(h.mem0.copy(PID, RULE), 'live', label);
        assert.equal((await h.store.readProject(PID)).rules.some((r) => r.id === RULE), false, label);
      });
    }
  });
}

test('undo: nothing is marked when the entry could not be removed', async () => {
  const events = [];
  const res = await undoLedgerActivity({
    managedStore: {
      readProject: async () => ({ rules: [{ id: RULE, text: TEXT }], meta: { ledgerActivity: [{ id: 'la_1', kind: 'add_memory', targetId: RULE }] } }),
      deleteRule: async () => ({ ok: false, reason: 'conflict' }),
    },
    projectId: PID,
    activityId: 'la_1',
    deps: { isPromoted: () => true, emitSuperseded: (...a) => { events.push(a); return true; } },
  });
  assert.deepEqual(res, { ok: false, reason: 'conflict' });
  assert.deepEqual(events, []);
});

/* ------------------------------------------------------------------ 5. undoing the doc edit that added a decision */

/** A decision proposed and confirmed; `event` is what Mem0 first answered for its copy (null: never copied). */
async function confirmNewDecision(h, event, { id = 'dec_new', text = 'Use SQLite for the local cache', supersedes = '' } = {}) {
  if (event === 'DEDUP') h.mem0.addExisting(PID, text);
  if (event === 'QUEUED') h.mem0.state.recordReply = async () => ({ ok: true, event: 'QUEUED', eventId: 'evt_1' });
  if (event === null) h.mem0.state.recordReply = async () => ({ ok: false, reason: 'error' });
  const tx = await h.store.transactDocEdit(PID, ({ doc, now }) => {
    const old = doc.decision.find((d) => d.id === supersedes);
    if (old) Object.assign(old, { status: 'superseded', supersededAt: now, updatedAt: now, supersededBy: id });
    doc.decision.push({ id, text, status: 'active', source: 'agent', createdAt: now, updatedAt: now });
    const supersededEvent = old ? { projectId: PID, decisionId: old.id, oldSummary: old.text, replacementSummary: text } : null;
    return { ok: true, mode: 'pending', targetPath: 'decision', doc, editMeta: { op: old ? 'supersede:decision' : 'add:decision', ...(supersededEvent ? { supersededEvent } : {}) } };
  });
  assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId: tx.edit.id })).ok, true);
  assert.ok(await until(() => h.mem0.calls.record.some((c) => c.decisionId === id)));
  if (event) assert.ok(await until(async () => (await recordedEvent(h.store, id)) === event));
  await settled(h);
  h.mem0.state.recordReply = null;
  h.events.length = 0;
  return tx.edit.id;
}
const undoDoc = (h, editId) => h.engine.endpoints.undoDocEdit({ projectId: PID, editId });

for (const [event, marked] of [['ADD', true], ['QUEUED', true], ['DEDUP', false], [null, false]]) {
  test(`undo a new decision: project copy recorded as ${event} → ${marked ? 'marked outdated' : 'nothing sent'}`, async () => {
    await withEngine({}, async (h) => {
      await addDecision(h, 'dec_keep', 'Use Redis for the job queue');
      const editId = await confirmNewDecision(h, event);
      assert.equal((await undoDoc(h, editId)).ok, true);
      await settled(h);
      assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, e.oldSummary, e.scope, 'ruleId' in e]), marked ? [['dec_new', 'decision', 'Use SQLite for the local cache', 'project', false]] : []);
      if (event === 'ADD') assert.equal(h.mem0.copy(PID, 'dec_new'), 'outdated');
      if (event === 'DEDUP') assert.equal(h.mem0.copy(PID, 'dec_new'), 'live');
      assert.equal(h.mem0.copy(PID, 'dec_keep'), 'live');
    });
  });
}

test('undo a supersede with a replacement: the replacement is retired, the old decision comes back', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h);
    const editId = await confirmNewDecision(h, 'ADD', { supersedes: 'dec_pg' });
    assert.equal(h.mem0.copy(PID, 'dec_pg'), 'outdated');
    assert.equal((await undoDoc(h, editId)).ok, true);
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'live'));
    await settled(h);
    assert.deepEqual(h.events.map((e) => [e.decisionId, e.scope]), [['dec_new', 'project']], 'the old decision is in no event');
    assert.equal(h.mem0.copy(PID, 'dec_new'), 'outdated');
  });
});

test('undo a new decision: a refused undo, or Mem0 off, sends nothing', async () => {
  await withEngine({}, async (h) => {
    const editId = await confirmNewDecision(h, 'ADD');
    await addDecision(h, 'dec_later', 'Use Redis for the job queue');
    const refused = await undoDoc(h, editId);
    assert.deepEqual([refused.ok, refused.reason], [false, 'conflict']);
    await settled(h);
    assert.deepEqual(h.events, []);
  });
  await withEngine({}, async (h) => {
    const editId = await confirmNewDecision(h, 'ADD');
    h.mem0.state.available = false;
    assert.equal((await undoDoc(h, editId)).ok, true);
    await settled(h);
    assert.deepEqual(h.events, []);
  });
});

/* ------------------------------------------------------------------ 6. rewording a decision */

const V1 = 'Use PostgreSQL as the primary store';
const V2 = 'Use PostgreSQL 17 as the primary store';
const V3 = 'Use PostgreSQL 18 as the primary store';
/** Rewrites one saved record the way an older Slate left it, then reloads. */
async function setRecordedEvent(h, id, event) {
  const root = join(h.dir, 'storages', 'dsh-slate');
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith('meta.json'));
  for (const f of files) {
    const meta = JSON.parse(await readFile(join(root, f), 'utf8'));
    if (!meta.recordedMem0Decisions?.[id]) continue;
    meta.recordedMem0Decisions[id].event = event;
    await writeFile(join(root, f), JSON.stringify(meta));
  }
  await h.store.preloadAll();
}
async function reword(h, text, id = 'dec_pg') {
  const tx = await h.store.transactDocEdit(PID, ({ doc }) => {
    doc.decision.find((d) => d.id === id).text = text;
    return { ok: true, mode: 'pending', targetPath: 'decision', doc, editMeta: { op: 'update:decision' } };
  });
  assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId: tx.edit.id })).ok, true);
  return tx.edit.id;
}
const textIs = (h, text) => until(() => h.mem0.textOf(PID, 'dec_pg') === text);

test('reword: the project copy follows, its record stays ADD, and an undo brings the old text back', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h);
    const first = await reword(h, V2);
    assert.ok(await textIs(h, V2));
    const second = await reword(h, V3);
    assert.ok(await textIs(h, V3));
    assert.equal((await undoDoc(h, second)).ok, true);
    assert.ok(await textIs(h, V2));
    assert.equal((await undoDoc(h, first)).ok, true);
    assert.ok(await textIs(h, V1));
    const calls = h.mem0.calls.record;
    assert.deepEqual(calls.map((c) => [c.decisionId, c.text]), [V1, V2, V3, V2, V1].map((x) => ['dec_pg', x]));
    for (let i = 1; i < calls.length; i += 1) assert.ok(Date.parse(calls[i].at) > Date.parse(calls[i - 1].at));
    await settled(h);
    assert.equal(await recordedEvent(h.store, 'dec_pg'), 'ADD');
    assert.deepEqual(h.events, [], 'the decision still holds: nothing is marked');
  });
});

test('reword then undo at once: calls stay in order with a later `at`, even while Mem0 is slow and the clock stands still', async () => {
  for (const copiedBefore of [true, false]) {
    await withEngine({ frozen: true }, async (h) => {
      if (copiedBefore) await addDecision(h);
      else {
        h.mem0.state.recordReply = async () => ({ ok: false, reason: 'error' });
        await addDecision(h);
        h.mem0.state.recordReply = null;
      }
      const real = h.mem0.sync.recordDecision;
      let release;
      const gate = new Promise((r) => { release = r; });
      const order = [];
      h.mem0.sync.recordDecision = async (p) => {
        order.push(p.text);
        if (p.text === V2) await gate;
        return real(p);
      };
      const editId = await reword(h, V2);
      assert.ok(await until(() => order.length === 1));
      assert.equal((await undoDoc(h, editId)).ok, true, 'the undo does not wait for Mem0');
      // Another entry's copy goes all the way through meanwhile.
      await h.store.addRule(PID, { id: 'dec_probe', text: 'Probe', active: true });
      await h.engine.ledgerHooks.onDecisionRecorded(PID, 'dec_probe', 'Probe');
      assert.deepEqual(order, [V2, 'Probe'], 'the second call waits for the first');
      release();
      await settled(h);
      assert.equal(h.mem0.textOf(PID, 'dec_pg'), V1, 'the text from before the rewording stays');
      assert.deepEqual(order, [V2, 'Probe', V1]);
      const [a, b] = h.mem0.calls.record.filter((c) => c.decisionId === 'dec_pg').slice(-2);
      assert.ok(Date.parse(b.at) > Date.parse(a.at));
    });
  }
});

test('reword: a memory Mem0 already had, or one edited there, is left alone and its record stays', async () => {
  await withEngine({}, async (h) => {
    h.mem0.addExisting(PID, V1);
    await addDecision(h);
    const editId = await reword(h, V2);
    assert.ok(await until(() => h.mem0.calls.record.length === 2));
    await undoDoc(h, editId);
    assert.ok(await until(() => h.mem0.calls.record.length === 3));
    await settled(h);
    assert.equal(h.mem0.textOf(PID, 'dec_pg'), V1);
    assert.equal(await recordedEvent(h.store, 'dec_pg'), 'DEDUP');
  });
});

test('reword a new decision, undo both edits: its copy is still retired, by id', async () => {
  await withEngine({}, async (h) => {
    const added = await confirmNewDecision(h, 'ADD', { id: 'dec_pg', text: V1 });
    const reworded = await reword(h, V2);
    assert.ok(await textIs(h, V2));
    assert.equal((await undoDoc(h, reworded)).ok, true);
    assert.equal((await undoDoc(h, added)).ok, true);
    assert.ok(await until(() => h.events.length === 1));
    assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, e.scope, e.oldSummary]), [['dec_pg', 'decision', 'project', V1]]);
    assert.equal(h.mem0.copy(PID, 'dec_pg'), 'outdated');
    assert.equal(h.mem0.textOf(PID, 'dec_pg'), V1);
  });
});

test('undo a rewording: never copied → no call; Mem0 off → no call; a failing or older Mem0 → no error, record unchanged', async () => {
  await withEngine({}, async (h) => {
    h.mem0.state.recordReply = async () => ({ ok: false, reason: 'error' });
    await addDecision(h);
    const editId = await reword(h, V2);
    assert.ok(await until(() => h.mem0.calls.record.length === 2));
    await undoDoc(h, editId);
    await settled(h);
    assert.equal(h.mem0.calls.record.length, 2);
  });
  await withEngine({}, async (h) => {
    await addDecision(h);
    const kept = await reword(h, V2);
    assert.ok(await textIs(h, V2));
    h.mem0.state.available = false;
    const before = h.mem0.calls.record.length;
    const later = await reword(h, V3);
    assert.equal((await undoDoc(h, later)).ok, true);
    assert.equal((await undoDoc(h, kept)).ok, true);
    await settled(h);
    assert.equal(h.mem0.calls.record.length, before);
  });
  await withEngine({}, async (h) => {
    await addDecision(h);
    h.mem0.state.recordReply = async () => { throw new Error('boom'); };
    const editId = await reword(h, V2);
    assert.equal((await undoDoc(h, editId)).ok, true);
    assert.ok(await until(() => h.mem0.calls.record.length === 3));
    assert.equal((await h.store.readProject(PID)).doc.decision[0].text, V1);
    assert.equal(await recordedEvent(h.store, 'dec_pg'), 'ADD');
  });
  await withEngine({ updates: false }, async (h) => {
    await addDecision(h);
    const editId = await reword(h, V2);
    assert.equal((await undoDoc(h, editId)).ok, true);
    assert.ok(await until(() => h.mem0.calls.record.length === 3));
    await settled(h);
    assert.equal(h.mem0.textOf(PID, 'dec_pg'), V1);
    assert.equal(await recordedEvent(h.store, 'dec_pg'), 'ADD');
  });
});

test('reword: a decision file edited by hand and acknowledged is copied again; its siblings are not', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h, 'dec_keep', 'Use Redis for the job queue');
    await addDecision(h);
    const repo = join(h.dir, 'repo');
    await mkdir(repo, { recursive: true });
    const { initToken } = await h.store.inspectRepoInit(PID, repo, { locale: 'en', issueToken: true });
    const init = await h.store.commitRepoInit(PID, { repoRoot: repo, initToken });
    assert.equal(init.ok, true, JSON.stringify(init));
    const adr = join(repo, 'docs', 'adr');
    const file = (await readdir(adr)).find((f) => f.includes('dec_pg'));
    const src = await readFile(join(adr, file), 'utf8');
    await writeFile(join(adr, file), src.replaceAll(V1, V2));
    const before = h.mem0.calls.record.length;
    const ack = await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID });
    assert.equal(ack.ok, true, JSON.stringify(ack));
    assert.equal((await h.store.readProject(PID)).doc.decision.find((d) => d.id === 'dec_pg').text, V2);
    assert.ok(await textIs(h, V2));
    await settled(h);
    assert.deepEqual(h.mem0.calls.record.slice(before).map((c) => [c.decisionId, c.text]), [['dec_pg', V2]]);
  });
});

test('reword: Mem0 cannot reach its embedding service → the edit and its undo succeed, the record is untouched', async () => {
  for (const first of ['ADD', 'DEDUP']) {
    await withEngine({}, async (h) => {
      if (first === 'DEDUP') h.mem0.addExisting(PID, V1);
      await addDecision(h);
      const saved = async () => (await h.store.readProject(PID)).meta.recordedMem0Decisions.dec_pg;
      const before = await saved();
      assert.equal(before.event, first);
      h.mem0.state.recordReply = async () => ({ ok: false, reason: 'error' });
      const editId = await reword(h, V2);
      assert.ok(await until(() => h.mem0.calls.record.length === 2));
      assert.equal((await undoDoc(h, editId)).ok, true);
      assert.ok(await until(() => h.mem0.calls.record.length === 3));
      await settled(h);
      assert.equal(h.mem0.calls.record.length, 3, 'no retry');
      assert.deepEqual(await saved(), before);
      assert.equal((await h.store.readProject(PID)).doc.decision[0].text, V1);
    });
  }
});

test('reword: `updated` corrects a copy recorded as DEDUP by mistake (0.3.3–0.3.5), so undoing the decision marks it', async () => {
  for (const own of [true, false]) {
    await withEngine({}, async (h) => {
      const added = await confirmNewDecision(h, own ? 'ADD' : 'DEDUP', { id: 'dec_pg', text: V1 });
      if (own) {
        await setRecordedEvent(h, 'dec_pg', 'DEDUP');
      }
      assert.equal(await recordedEvent(h.store, 'dec_pg'), 'DEDUP');
      const calls = h.mem0.calls.record.length;
      const reworded = await reword(h, V2);
      assert.ok(await until(() => h.mem0.calls.record.length === calls + 1));
      assert.ok(await until(async () => (await recordedEvent(h.store, 'dec_pg')) === (own ? 'ADD' : 'DEDUP')));
      assert.equal((await undoDoc(h, reworded)).ok, true);
      assert.equal((await undoDoc(h, added)).ok, true);
      assert.ok(await until(() => h.mem0.calls.record.length === calls + 2));
      await settled(h);
      assert.deepEqual(h.events.map((e) => [e.decisionId, e.scope]), own ? [['dec_pg', 'project']] : []);
      assert.equal(h.mem0.copy(PID, 'dec_pg'), own ? 'outdated' : 'live');
    });
  }
});

test('retire then restore on a clock that stands still: `at` is later than the event, so the mark goes', async () => {
  const later = (h) => Date.parse(h.mem0.calls.record.at(-1).at) > Date.parse(h.events.at(-1).at);
  // A docs decision deleted and restored.
  await withEngine({ frozen: true }, async (h) => {
    await addDecision(h);
    h.advance(1000);
    const target = { projectId: PID, memoryId: 'dec_pg', sourceKind: 'doc', docSection: 'decision' };
    assert.equal((await h.engine.endpoints.deleteLedgerMemory(target)).ok, true);
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'outdated'));
    assert.equal((await h.engine.endpoints.restoreLedgerMemory(target)).ok, true);
    assert.ok(await until(() => h.mem0.calls.record.length === 2));
    assert.ok(later(h));
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'live'));
  });
  // A decision superseded by a confirmed edit, then that edit undone.
  await withEngine({ frozen: true }, async (h) => {
    await addDecision(h);
    h.advance(1000);
    const tx = await h.store.transactDocEdit(PID, ({ doc }) => {
      doc.decision.find((d) => d.id === 'dec_pg').status = 'superseded';
      const supersededEvent = { projectId: PID, decisionId: 'dec_pg', oldSummary: V1 };
      return { ok: true, mode: 'pending', targetPath: 'decision', doc, supersededEvent, editMeta: { op: 'supersede:decision', supersededEvent } };
    });
    assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId: tx.edit.id })).ok, true);
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'outdated'));
    assert.equal((await undoDoc(h, tx.edit.id)).ok, true);
    assert.ok(await until(() => h.mem0.calls.record.length === 2));
    assert.ok(later(h));
    assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'live'));
  });
});

test('retired by slate_propose, then undone or restored on a clock that stands still: the copy is later than the event', async () => {
  for (const back of ['undo', 'restore']) {
    await withEngine({ frozen: true }, async (h) => {
      const tools = [];
      const toolCtx = {
        tools: { register: (def) => { tools.push(def); return () => {}; } },
        emit: (name, e) => { h.events.push(e); h.mem0.onSuperseded(e); },
      };
      const at = 1_800_000_000_000;
      const userMessageCache = createUserMessageCache({ root: join(h.dir, 'storages', 'dsh-slate'), now: () => at });
      await userMessageCache.record('sess-1', { id: 'um-1', seq: 1, time: at, text: 'Drop the PostgreSQL decision' });
      mountWriteTools(toolCtx, {
        managedStore: h.store,
        userMessageCache,
        identity: { resolveCwd: async () => ({ projectId: PID }) },
        index: h.engine.index,
        getSettings: () => ({ ...DEFAULT_SETTINGS }),
        retireDecision: h.engine.ledgerHooks.onDecisionSuperseded,
        now: () => at,
      });
      h.engine.index.ensure('sess-1').projectId = PID;
      await addDecision(h);
      h.advance(1000);
      const res = JSON.parse(await tools.find((t) => t.name === 'slate_propose').execute(
        { section: 'decision', action: 'supersede', id: 'dec_pg', text: 'No longer used', quote: 'Drop the PostgreSQL decision', userMessageId: 'um-1' },
        { agent: { session: { id: 'sess-1', cwd: h.dir } } },
      ));
      assert.equal(res.status, 'applied', JSON.stringify(res));
      assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'outdated'));
      const done = back === 'undo'
        ? await undoDoc(h, res.editId)
        : await h.engine.endpoints.restoreLedgerMemory({ projectId: PID, memoryId: 'dec_pg', sourceKind: 'doc', docSection: 'decision' });
      assert.equal(done.ok, true);
      assert.ok(await until(() => h.mem0.calls.record.length === 2));
      assert.ok(Date.parse(h.mem0.calls.record[1].at) > Date.parse(h.events[0].at));
      assert.ok(await until(() => h.mem0.copy(PID, 'dec_pg') === 'live'));
    });
  }
});

test('recordDecision: `updated` and `restored` pass only as true, each on its own; `updated` proves the memory is ours', async () => {
  const ask = (extra) => recordDecisionToMem0(
    { get: (n) => (n === 'mem0Sync' ? { version: 1, available: () => true, promoteRule() {}, recordDecision: async () => ({ ok: true, event: 'DEDUP', id: 'mem_1', ...extra }) } : undefined) },
    { decisionId: 'dec_pg', projectId: PID, text: V2, kind: 'decision' },
  );
  const plain = { ok: true, event: 'DEDUP', id: 'mem_1' };
  assert.deepEqual(await ask({ updated: true, restored: true }), { ...plain, updated: true, restored: true });
  for (const v of [false, 'true', 1, {}, undefined]) {
    assert.deepEqual(await ask({ updated: v, restored: v }), plain);
    assert.deepEqual(await ask({ updated: true, restored: v }), { ...plain, updated: true });
    assert.deepEqual(await ask({ updated: v, restored: true }), { ...plain, restored: true });
  }
  for (const flags of [{ updated: true }, { restored: true }, { updated: true, restored: true }]) {
    const res = { event: 'DEDUP', id: 'm1', ...flags };
    const already = flags.updated ? 'ADD' : 'DEDUP';
    assert.equal(keptMem0Event({ event: 'ADD', id: 'm1' }, res), 'ADD');
    assert.equal(keptMem0Event({ event: 'ADD', id: 'm0' }, res), 'ADD');
    assert.equal(keptMem0Event({ event: 'DEDUP', id: 'm1' }, res), already, 'an updated memory is Slate’s; a cleared mark alone changes nothing');
    assert.equal(keptMem0Event({ event: 'QUEUED' }, res), 'ADD', 'only what Slate wrote is updated or restored');
  }
});
