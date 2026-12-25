// Mem0 copies of rules and decisions: which copies a retired rule marks outdated (`scope`), and what a
// restore or an undo brings back (SPEC §3.3.3). The fake Mem0 follows the agreed contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { promoteRuleToMem0 } from '../src/interop.js';
import { formatDecisionSupersededEvent } from '../src/slate-context.js';
import { PID, tick, until, withEngine } from './helpers/fake-mem0.mjs';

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

test('scope: only the three known values, only on rules, version stays 1', () => {
  const base = { projectId: PID, decisionId: RULE, oldSummary: 'Use npm', at: 1000 };
  for (const scope of ['global', 'project', 'all']) {
    const ev = formatDecisionSupersededEvent({ ...base, kind: 'rule', scope });
    assert.equal(ev.scope, scope);
    assert.equal(ev.version, 1);
    assert.equal('scope' in formatDecisionSupersededEvent({ ...base, kind: 'decision', scope }), false, 'not on a decision');
    assert.equal('scope' in formatDecisionSupersededEvent({ ...base, scope }), false, 'not without a kind');
  }
  for (const scope of ['ALL', 'everything', '', null, true, ['all'], undefined]) {
    assert.equal('scope' in formatDecisionSupersededEvent({ ...base, kind: 'rule', scope }), false, `dropped: ${String(scope)}`);
  }
});

test('scope: deleting a rule marks both copies outdated', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    assert.equal((await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE })).mem0Superseded, true);
    await tick();
    assert.deepEqual(h.events.map((e) => [e.kind, e.scope]), [['rule', 'all']]);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
    assert.equal(h.mem0.copy(PID, RULE), 'outdated');
  });
});

test('scope: retiring a rule does not tell ADD from DEDUP', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'DEDUP', project: 'DEDUP' });
    await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
    await tick();
    assert.deepEqual(h.events.map((e) => e.scope), ['all']);
  });
});

test('scope: taking back a promotion marks only the global copy', async () => {
  await withEngine({}, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    assert.equal((await h.engine.endpoints.unpromoteLedgerMemory({ projectId: PID, memoryId: RULE })).ok, true);
    await tick();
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
const MODEL = { learnDecisionBaseUrl: 'https://decision.example.com/v1', learnDecisionModel: 'decision-1', learnDecisionApiKey: 'k' };

test('scope: a rule replaced while chatting marks both copies outdated', async () => {
  await withEngine({ settings: MODEL }, async (h) => {
    await seedRule(h, { global: 'ADD', project: 'ADD' });
    const [act] = await replaceByChat(h, '统一用 bun 安装依赖');
    assert.equal(act?.kind, 'replace_memory');
    assert.equal(act.mem0Superseded, true);
    await tick();
    assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, e.scope]), [[RULE, 'rule', 'all']]);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
    assert.equal(h.mem0.copy(PID, RULE), 'outdated');
  });
});

test('scope: decision events never carry it (delete, confirmed supersede)', async () => {
  await withEngine({}, async (h) => {
    await addDecision(h, 'dec_a', 'Use PostgreSQL as the primary store');
    await addDecision(h, 'dec_b', 'Use Redis for the job queue');
    await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: 'dec_a', sourceKind: 'doc', docSection: 'decision' });
    const editId = await queueSupersede(h, 'dec_b', { scope: 'all' });
    assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId })).ok, true);
    await tick();
    assert.deepEqual(h.events.map((e) => [e.decisionId, e.kind, 'scope' in e]), [['dec_a', 'decision', false], ['dec_b', 'decision', false]]);
  });
});

test('scope: every place in src/ that sends a rule event names one', async () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith('.js'));
  let senders = 0;
  for (const file of files) {
    const src = await readFile(join(root, file), 'utf8');
    for (const m of src.matchAll(/(?<!function )emitDecisionSuperseded\(/g)) {
      const call = src.slice(m.index, src.indexOf(');', m.index));
      if (!/['"]rule['"]/.test(call)) continue;
      senders += 1;
      assert.match(call, /\bscope\b/, `${file}: a rule event without scope: ${call}`);
    }
  }
  assert.ok(senders >= 3, `found ${senders} senders`);
});

test('scope: an older Mem0 ignores it and still handles the event', async () => {
  await withEngine({ legacy: true }, async (h) => {
    await seedRule(h, { global: 'ADD' });
    await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
    await tick();
    assert.equal(h.events.length, 1);
    assert.equal(h.mem0.copy('global', RULE), 'outdated');
  });
});
