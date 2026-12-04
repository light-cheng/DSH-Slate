// SPEC §2.11.2 rules 4–7, 9 (FR-24): cause dedupe, repeat interval, cap, escalation and its
// release, priority order. Pure bookkeeping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { byPriority, causeIdOf, createCauseBook, MIN_STEPS_BETWEEN } from '../src/remind/causes.js';

test('one cause = (session, kind, key): deterministic id, distinct per part', () => {
  const a = causeIdOf('s1', 'stale', 'npm test');
  assert.match(a, /^c[0-9a-f]{16}$/);
  assert.equal(a, causeIdOf('s1', 'stale', 'npm test'));
  assert.notEqual(a, causeIdOf('s2', 'stale', 'npm test'));
  assert.notEqual(a, causeIdOf('s1', 'loop', 'npm test'));
  assert.notEqual(a, causeIdOf('s1', 'stale', 'npm run lint'));
  const book = createCauseBook();
  assert.equal(book.ensure('s1', 'stale', 'npm test'), book.ensure('s1', 'stale', 'npm test'), 'same cause object');
});

test('restrained (max 2): remind, wait while < 2 steps, remind again, then escalate, then never again', () => {
  const book = createCauseBook();
  const c = book.ensure('s1', 'stale', 'npm test');
  let v = book.judge(c, { step: 1, maxRepeats: 2 });
  assert.deepEqual(v, { action: 'remind', attempt: 1 });
  book.reminded(c, 1);
  v = book.judge(c, { step: 1 + MIN_STEPS_BETWEEN - 1, maxRepeats: 2 });
  assert.equal(v.action, 'wait', 'at least 2 steps between reminders');
  v = book.judge(c, { step: 1 + MIN_STEPS_BETWEEN, maxRepeats: 2 });
  assert.deepEqual(v, { action: 'remind', attempt: 2 });
  book.reminded(c, 3);
  v = book.judge(c, { step: 9, maxRepeats: 2 });
  assert.deepEqual(v, { action: 'escalate', attempts: 2 });
  book.escalate(c);
  for (let i = 0; i < 5; i += 1) assert.equal(book.judge(c, { step: 20 + i * 5, maxRepeats: 2 }).action, 'wait');
  assert.equal(book.open('s1').length, 1);
  book.resolve(c);
  assert.equal(book.open('s1').length, 0, 'resolution releases the escalation');
});

test('the same judging point never reminds twice; active (max 3) and custom (max 1)', () => {
  for (const [max, expected] of [[1, ['remind', 'escalate']], [3, ['remind', 'remind', 'remind', 'escalate']]]) {
    const book = createCauseBook();
    const c = book.ensure('s1', 'gap', 'turn 1');
    const seen = [];
    let step = 0;
    for (let i = 0; i < 6; i += 1) {
      step += 2;
      const v = book.judge(c, { step, maxRepeats: max });
      if (v.action === 'remind') book.reminded(c, step);
      if (v.action === 'escalate') book.escalate(c);
      if (v.action !== 'wait') seen.push(v.action);
    }
    assert.deepEqual(seen, expected, `max ${max}`);
  }
});

test('a resolved cause that comes back starts a fresh round', () => {
  const book = createCauseBook();
  const c = book.ensure('s1', 'loop', 'npm test');
  book.reminded(c, 1);
  book.reminded(c, 4);
  book.resolve(c);
  assert.deepEqual(book.judge(c, { step: 5, maxRepeats: 2 }), { action: 'remind', attempt: 1 });
});

test('rule 9 priority: gap > stale > regress > loop > conflict > relay > recon', () => {
  const kinds = ['recon', 'relay', 'conflict', 'loop', 'regress', 'stale', 'gap'].map((kind) => ({ kind }));
  assert.deepEqual(kinds.sort(byPriority).map((k) => k.kind), ['gap', 'stale', 'regress', 'loop', 'conflict', 'relay', 'recon']);
});

test('dropping a session forgets its causes', () => {
  const book = createCauseBook();
  book.reminded(book.ensure('s1', 'gap', 't1'), 1);
  book.reminded(book.ensure('s2', 'gap', 't1'), 1);
  book.dropSession('s1');
  assert.equal(book.forSession('s1').length, 0);
  assert.equal(book.forSession('s2').length, 1);
});

test('closed by the user (0.2.1): never reminded or escalated while closed; re-armed, a fresh round from 1', () => {
  const book = createCauseBook();
  const c = book.ensure('s1', 'stale', 'npm test');
  book.reminded(c, 1);
  book.closeByUser(c);
  assert.equal(book.closedByUser(c), true);
  assert.deepEqual(book.open('s1'), [], 'no longer open');
  assert.deepEqual(book.judge(c, { step: 9, maxRepeats: 2 }), { action: 'wait' }, 'the same problem: silent');
  book.rearm(c);
  assert.equal(book.closedByUser(c), false);
  assert.deepEqual(book.judge(c, { step: 10, maxRepeats: 2 }), { action: 'remind', attempt: 1 });
  // A cause closed for another reason (recon "no response") is not re-armed.
  const r = book.ensure('s1', 'recon', 'turn 1');
  book.close(r);
  book.rearm(r);
  assert.equal(r.state, 'closed');
});
