/**
 * 0.3.2: 「从纠正里学规则」 merged into 「边聊边记」.
 *
 * One user correction must land once, as a project memory, and reach the AI once.
 * Before the merge the same correction could be written twice (边聊边记 from the chat line, then the
 * correction extractor from a manual fold summary that restated it), and the project-rule reminder
 * repeated a memory the first-turn handoff had already carried.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createManagedDocStore } from '../src/docs/managed-store.js';
import { applyLedgerOps, planLedgerOps } from '../src/ledger/auto-ledger.js';
import { extractProjectRulesFromText } from '../src/learn/project-rules.js';
import { buildHandoffBrief, createRuleNoticePlanner } from '../src/handoff/brief.js';

const PID = 'p0f1e2d3c4b5a6978';
const CORRECTION = '以后都用 offset 分页，别用 cursor';

function mockCtx(reply, calls) {
  return {
    get: (name) => ({
      agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'decision-mini' }) },
      llm: {
        models: [{ provider: 'mock', model: 'decision-mini' }],
        async *stream() {
          calls.n += 1;
          yield { type: 'text-delta', text: JSON.stringify(reply) };
          yield { type: 'finish', reason: { kind: 'stop' }, usage: { inputTokens: 10, outputTokens: 10 } };
        },
      },
    })[name],
  };
}

async function seedStore() {
  const dir = mkdtempSync(join(tmpdir(), 'slate-correction-merge-'));
  const store = createManagedDocStore({ dshHome: dir });
  await store.ensureProject(PID, { name: 'Orders' });
  return { dir, store };
}

const activeMemories = (store) => (store.getSnapshot(PID)?.rules || []).filter((r) => r && r.active !== false);

test('one correction is stored once: 边聊边记 memory, then a manual fold that restates it adds nothing', async () => {
  const { dir, store } = await seedStore();
  try {
    // 1. 边聊边记 records the chat line (no model: deterministic planner).
    const plan = await planLedgerOps({ text: CORRECTION, useModel: false });
    assert.deepEqual(plan.ops.map((o) => o.op), ['add_memory']);
    await applyLedgerOps({ managedStore: store, projectId: PID, sessionId: 's1', ops: plan.ops });
    assert.equal(activeMemories(store).length, 1);

    // 2. A manual Strata fold whose summary restates the same correction; the model rephrases it.
    const calls = { n: 0 };
    const ctx = mockCtx({ rules: [{ text: '统一使用 offset 分页，不要使用 cursor 分页' }] }, calls);
    await extractProjectRulesFromText({
      ctx,
      settings: {},
      projectId: PID,
      text: `本轮结论：${CORRECTION}`,
      existingRules: store.getSnapshot(PID).rules,
      managedStore: store,
      source: 'fold-learned',
    });
    const mem = activeMemories(store);
    assert.equal(mem.length, 1, `stored once, got: ${JSON.stringify(mem.map((r) => r.text))}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one memory is injected once: no project-rule reminder after the handoff already carried it', async () => {
  const { dir, store } = await seedStore();
  try {
    const plan = await planLedgerOps({ text: CORRECTION, useModel: false });
    await applyLedgerOps({ managedStore: store, projectId: PID, sessionId: 's0', ops: plan.ops });
    const memory = activeMemories(store)[0];
    assert.ok(memory);

    const index = new Map([['s1', { id: 's1', projectId: PID, turn: 1 }]]);
    const brief = buildHandoffBrief({ sessionId: 's1', managedStore: store, index, nowMs: Date.now() });
    assert.ok(brief, 'first turn gets a handoff');
    assert.ok(brief.text.includes(memory.text), 'the handoff carries the memory');

    const planner = createRuleNoticePlanner({ managedStore: store, index });
    const messages = [
      { role: 'user', content: [{ type: 'text', text: '开始做订单列表接口' }] },
      brief.notice,
      { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
      { role: 'user', content: [{ type: 'text', text: '列表接口的 offset 分页参数怎么定' }] },
    ];
    const reminder = planner('s1', { id: 's1' }, messages, { maxChars: 800 });
    assert.equal(reminder, null, `injected twice: ${reminder ? reminder.content[0].text : ''}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rule reminder: only the whole text counts as delivered, and a reworded rule is sent again', () => {
  const start = 'For the orders list endpoint always return at most fifty rows per page and ';
  const rule = { id: 'r1', text: `${start}sort them by creation time`, active: true };
  const store = { getSnapshot: () => ({ projectId: PID, rules: [rule] }), isManaged: () => true };
  const planner = createRuleNoticePlanner({ managedStore: store, index: new Map([['s1', { id: 's1', projectId: PID }]]) });
  const say = (role, text) => ({ role, content: [{ type: 'text', text }] });
  const notice = (text) => ({ ...say('user', text), source: { kind: 'plugin', form: 'notice' } });
  const ask = (...notices) => planner('s1', { id: 's1' }, [say('user', 'hello'), ...notices, say('assistant', 'ok'), say('user', 'Now the orders endpoint')], { maxChars: 800 });
  const old = `${start}sort them by id`;
  const sent = ask(notice(`Handoff:\n- [Rule] ${old} (rules)`), notice(`Latest:\n- Changed to: something else (was: ${rule.text})`));
  assert.ok(sent?.content[0].text.includes(rule.text), 'an older wording does not count');
  assert.equal(ask(sent), null, 'once');
  rule.text = `${start}sort them by customer`;
  assert.ok(ask(sent)?.content[0].text.includes('by customer'), 'reworded: once more');
  for (const [i, line] of [`- [Rule] ${start}page (rules)`, `- New agreement: ${start}page`, `- Changed to: ${start}page (was: x)`, `Project rule note: ${start}page`].entries()) {
    rule.id = `d${i}`;
    rule.text = `${start}\`page\``;
    assert.equal(ask(notice(`Header\n${line}`)), null, line);
  }
  rule.id = 'short';
  rule.text = 'Use npm for the orders build';
  assert.ok(ask(notice('- New agreement: Do not Use npm for the orders build')), 'part of an opposite rule is not that rule');
});

test('manual fold: a rule that is only in the repo docs is not recorded a second time', async () => {
  const { dir, store } = await seedStore();
  try {
    const repoRules = [{ id: 'repo1', text: 'Always use pnpm to install dependencies', active: true, source: 'repo-file' }];
    const docsStore = { ...store, getSnapshot: (pid) => ({ ...store.getSnapshot(pid), docsDetected: true, rules: repoRules }) };
    const run = (text) => extractProjectRulesFromText({ ctx: mockCtx({ rules: [{ text }] }, { n: 0 }), projectId: PID, text: `Always use pnpm here. ${text}`, managedStore: docsStore });
    assert.deepEqual((await run('Always use pnpm to install dependencies')).added, []);
    assert.deepEqual(activeMemories(store), []);
    assert.deepEqual((await run('Always run the linter before a push')).added, ['Always run the linter before a push']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
