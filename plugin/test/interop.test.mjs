// SPEC §3 / §6.3.1: strataBudget, fold-landed and mem0Context degrade silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { interopCapabilities, mem0ContextAvailable, normalizeFoldLanded, samplePressure, siblingInstalled, strataBudget } from '../src/interop.js';
import { createSessionIndex, createTracker } from '../src/tracker.js';

const ctxWith = (services) => ({ get: (n) => services[n] });
const session = { id: 'session-1' };

test('strataBudget: missing, wrong version, throwing or bad shapes count as absent', () => {
  assert.equal(strataBudget(ctxWith({})), null);
  // v2 only adds lines() (§3.1 rule 5): it is accepted like v1; v3 is not.
  assert.notEqual(strataBudget(ctxWith({ strataBudget: { version: 2, pressure: () => ({ ratio: 0.7 }) } })), null);
  assert.equal(strataBudget(ctxWith({ strataBudget: { version: 3, pressure: () => ({ ratio: 0.7 }) } })), null);
  assert.equal(strataBudget(ctxWith({ strataBudget: { version: 1 } })), null);
  assert.equal(strataBudget({ get() { throw new Error('boom'); } }), null);
  assert.equal(samplePressure(ctxWith({ strataBudget: { version: 1, pressure() { throw new Error('x'); } } }), session), null);
  assert.equal(samplePressure(ctxWith({ strataBudget: { version: 1, pressure: () => ({ ratio: 'high' }) } }), session), null);
  assert.equal(samplePressure(ctxWith({ strataBudget: { version: 1, pressure: () => null } }), session), null);
  assert.equal(samplePressure(ctxWith({ strataBudget: { version: 1, pressure: () => ({ ratio: 0.5 }) } }), null), null);
  const ok = samplePressure(ctxWith({ strataBudget: { version: 1, pressure: () => ({ ratio: 0.68, stage: 'tight', totalTokens: 1, window: 2 }) } }), session, 42);
  assert.deepEqual(ok, { ratio: 0.68, at: 42 });
  assert.equal(interopCapabilities(ctxWith({ strataBudget: { version: 1, pressure: () => ({}) } })).strata, true);
  assert.equal(interopCapabilities(ctxWith({})).strata, false);
});

test('pressure is sampled at turn/end only, never at render, and stage is ignored', () => {
  let calls = 0;
  const ctx = ctxWith({ strataBudget: { version: 1, pressure: () => { calls += 1; return { ratio: 0.8, stage: 'normal' }; } } });
  const index = createSessionIndex();
  const tracker = createTracker(ctx, { index });
  tracker.handleEvent(session, { type: 'turn/start', seq: 1, data: { turn: 1 } });
  tracker.handleEvent(session, { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: 'hi' }] } } });
  assert.equal(calls, 0);
  tracker.handleEvent(session, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } });
  assert.equal(calls, 1);
  assert.equal(index.get('session-1').ratio.ratio, 0.8);
  tracker.dispose();
});

test('fold-landed: bad payloads rejected; only foldId, tier, redacted topic ≤60 and time are kept, never summary', () => {
  for (const bad of [null, 'x', {}, { sessionId: 1, foldId: 'f' }, { sessionId: 's', foldId: 2 }, { sessionId: '', foldId: 'f' }]) {
    assert.equal(normalizeFoldLanded(bad), null);
  }
  const out = normalizeFoldLanded({ sessionId: 's', foldId: 'f1', tier: 2, topic: `Storage migration with sk-abcdefghijklmnop ${'x'.repeat(80)}`, summary: 'SECRET SUMMARY TEXT', range: { start: 1, end: 9, seqs: [] } }, 7);
  assert.equal(out.sessionId, 's');
  assert.deepEqual(Object.keys(out.fold).sort(), ['at', 'foldId', 'tier', 'topic']);
  assert.ok(Array.from(out.fold.topic).length <= 60);
  assert.equal(out.fold.topic.includes('sk-abcdefghijklmnop'), false);
  assert.equal(JSON.stringify(out).includes('SECRET SUMMARY'), false);
  assert.equal(normalizeFoldLanded({ sessionId: 's', foldId: 'f', tier: 'x' }).fold.tier, 1, 'auto / tier may be missing');

  const index = createSessionIndex();
  const tracker = createTracker(ctxWith({}), { index });
  tracker.handleFoldLanded({ sessionId: 'unknown', foldId: 'f', topic: 't' });
  assert.equal(index.size, 0, 'folds for sessions outside the index are dropped');
  tracker.handleEvent(session, { type: 'turn/start', seq: 1, data: { turn: 1 } });
  for (let i = 0; i < 5; i += 1) tracker.handleFoldLanded({ sessionId: 'session-1', foldId: `f${i}`, topic: `t${i}`, summary: 'nope' });
  const folds = index.get('session-1').folds;
  assert.equal(folds.length, 3);
  assert.equal(folds.at(-1).topic, 't4');
  assert.equal(JSON.stringify(folds).includes('nope'), false);
  tracker.dispose();
});

test('mem0Context: absent, old, unavailable, throwing → false; Phase 1 never offers milestones', () => {
  assert.equal(mem0ContextAvailable(ctxWith({})), false);
  assert.equal(mem0ContextAvailable(ctxWith({ mem0Context: { version: 0, available: () => true } })), false);
  assert.equal(mem0ContextAvailable(ctxWith({ mem0Context: { version: 1, available: () => false } })), false);
  assert.equal(mem0ContextAvailable(ctxWith({ mem0Context: { version: 1, available() { throw new Error('x'); } } })), false);
  assert.equal(mem0ContextAvailable(ctxWith({ mem0Context: { version: 1, available: () => 'yes' } })), false);
  const caps = interopCapabilities(ctxWith({ mem0Context: { version: 1, available: () => true, accepts: () => ({ milestone: true }) } }));
  assert.equal(caps.mem0Context, true);
  assert.equal(caps.mem0Milestone, false);
});

// Settings "Works with" card (user 2026-12-01): the Host loader tells "Mem0 installed without
// mem0Context v1" apart from "Mem0 not installed".
const loaderOf = (entries) => ({ entries: function* () { yield* entries; } });
const entry = (name, disabled = false) => ({ options: { id: name.replace(/^@[^/]+\//, ''), name }, disabled });
const strataV1 = { version: 1, pressure: () => ({ ratio: 0.4 }) };
const mem0V1 = { version: 1, available: () => true };

test('siblingInstalled: loader entries by package name; scoped names; disabled, missing or throwing loader count as not installed', () => {
  const loader = loaderOf([entry('@lightcheng/dsh-slate'), entry('@lightcheng/dsh-strata'), entry('dsh-mem0', true), entry('dsh-mem0')]);
  assert.equal(siblingInstalled(ctxWith({ loader }), 'dsh-strata'), true, 'scoped @lightcheng/dsh-strata');
  assert.equal(siblingInstalled(ctxWith({ loader }), 'dsh-mem0'), true, 'an enabled entry wins over a disabled one');
  assert.equal(siblingInstalled(ctxWith({ loader: loaderOf([entry('dsh-mem0', true)]) }), 'dsh-mem0'), false, 'turned off = not installed');
  assert.equal(siblingInstalled(ctxWith({ loader: loaderOf([entry('dsh-mem0-extra'), entry('x/dsh-mem0x')]) }), 'dsh-mem0'), false, 'no prefix / suffix matches');
  assert.equal(siblingInstalled(ctxWith({ loader: loaderOf([{}, { options: {} }, null]) }), 'dsh-mem0'), false);
  assert.equal(siblingInstalled(ctxWith({}), 'dsh-mem0'), false, 'no loader service');
  assert.equal(siblingInstalled(ctxWith({ loader: { entries() { throw new Error('boom'); } } }), 'dsh-mem0'), false);
});

test('capabilities.family: three states per sibling (user 2026-12-01)', () => {
  const fam = (services) => interopCapabilities(ctxWith(services)).family;
  const slate = entry('@lightcheng/dsh-slate');
  const strataPkg = entry('@lightcheng/dsh-strata');
  const mem0Pkg = entry('dsh-mem0');
  // Neither / both, and each sibling in each state.
  assert.deepEqual(fam({ loader: loaderOf([slate]) }), { strata: 'absent', mem0: 'absent' }, 'neither installed');
  assert.deepEqual(fam({ loader: loaderOf([slate, strataPkg, mem0Pkg]), strataBudget: strataV1, mem0Context: mem0V1 }), { strata: 'linked', mem0: 'linked' }, 'both linked');
  assert.deepEqual(fam({ loader: loaderOf([slate, strataPkg]) }), { strata: 'installed', mem0: 'absent' }, 'Strata installed, no strataBudget');
  assert.deepEqual(fam({ loader: loaderOf([slate, strataPkg]), strataBudget: strataV1 }), { strata: 'linked', mem0: 'absent' }, 'Strata linked');
  assert.deepEqual(fam({ loader: loaderOf([slate, mem0Pkg]) }), { strata: 'absent', mem0: 'installed' }, 'Mem0 0.5.0: installed, no mem0Context');
  assert.deepEqual(fam({ loader: loaderOf([slate, mem0Pkg]), mem0Context: mem0V1 }), { strata: 'absent', mem0: 'linked' }, 'Mem0 linked');
  assert.deepEqual(fam({ loader: loaderOf([slate, entry('dsh-mem0', true), entry('@lightcheng/dsh-strata', true)]) }), { strata: 'absent', mem0: 'absent' }, 'turned off in DSH = not installed');
  const caps = interopCapabilities(ctxWith({ loader: loaderOf([mem0Pkg]) }));
  assert.equal(caps.mem0Context, false, 'board flags are unchanged by the family states');
  assert.equal(caps.mem0Milestone, false);
});
