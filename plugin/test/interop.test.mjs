// SPEC §3 / §6.3.1: strataBudget, fold-landed and mem0Context degrade silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { interopCapabilities, mem0ContextAvailable, normalizeFoldLanded, ratioLinesOf, readRelay, relayLineOf, RELAY_LEAD, samplePressure, siblingInstalled, strataBudget, strataBudgetCheck, mem0ContextCheck, strataLines } from '../src/interop.js';
import { createSessionIndex, createTracker } from '../src/tracker.js';

const ctxWith = (services) => ({ get: (n) => services[n] });
const session = { id: 'session-1' };

test('strataBudget: missing, wrong version, throwing or bad shapes count as absent', () => {
  assert.equal(strataBudget(ctxWith({})), null);
  // v2 only adds lines() (§3.1 rule 5): it is accepted like v1. A later version is accepted too
  // while it still serves this Slate (compat ≤ 2, user 2026-12-12); compat 3 is not.
  assert.notEqual(strataBudget(ctxWith({ strataBudget: { version: 2, pressure: () => ({ ratio: 0.7 }) } })), null);
  assert.notEqual(strataBudget(ctxWith({ strataBudget: { version: 3, pressure: () => ({ ratio: 0.7 }) } })), null);
  assert.equal(strataBudget(ctxWith({ strataBudget: { version: 3, compat: 3, pressure: () => ({ ratio: 0.7 }) } })), null);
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

// S1 (Strata master 2026-12-03) + proportional lead for low fold lines: hand-off line = v - min(0.05, 0.1 * v).
const LINES = { autoFoldPct: 0.5, autoFoldForcePct: 0.6, forcePct: 0.75, nudgeStage: true, clamped: false };
test('S1 relay line: proportional lead keeps low fold lines above 0; nudgeStage false is fine; bad shapes → null', () => {
  assert.equal(RELAY_LEAD, 0.05);
  assert.equal(relayLineOf(LINES), 0.45);
  assert.equal(relayLineOf({ ...LINES, autoFoldPct: 0.25, autoFoldForcePct: 0.35 }), 0.225);
  assert.equal(relayLineOf({ ...LINES, autoFoldPct: 0.18, autoFoldForcePct: 0.216, clamped: false }), 0.162);
  assert.equal(relayLineOf({ ...LINES, autoFoldPct: 0.03, autoFoldForcePct: 0.03, clamped: true }), 0.027, 'lowered by a small window → 0.027 (> 0)');
  assert.equal(relayLineOf({ ...LINES, autoFoldPct: 0.6, autoFoldForcePct: 0.6, nudgeStage: false }), 0.55, 'no nudge stage: same rule');
  for (const bad of [null, undefined, 'x', {}, { autoFoldPct: '0.5' }, { autoFoldPct: 0 }, { autoFoldPct: -0.1 }, { autoFoldPct: 1.2 }, { autoFoldPct: NaN }, { autoFoldPct: Infinity }]) {
    assert.equal(relayLineOf(bad), null, JSON.stringify(bad));
  }
  let ratio = 0.46;
  const ctx = ctxWith({ strataBudget: { version: 2, pressure: () => ({ ratio }), lines: () => LINES } });
  assert.deepEqual(readRelay(ctx, session), { ratio: 0.46, line: 0.45 });
  ratio = 0.44;
  assert.deepEqual(readRelay(ctx, session), { ratio: 0.44, line: 0.45 });
  assert.equal(readRelay(ctxWith({ strataBudget: { version: 2, pressure: () => ({ ratio }), lines: () => ({ autoFoldPct: 'x' }) } }), session), null);
});

// S5 (§4.6): with v2 the pressure sample also carries this session's board thresholds.
test('S5 board thresholds: lines() → { showMin, redMin }; v1, throwing or bad lines() keep the ratio without them', () => {
  assert.deepEqual(ratioLinesOf(LINES), { showMin: 0.45, redMin: 0.6 });
  assert.deepEqual(ratioLinesOf({ ...LINES, autoFoldPct: 0.03, autoFoldForcePct: 0.04, clamped: true }), { showMin: 0.027, redMin: 0.04 }, 'small window');
  assert.deepEqual(ratioLinesOf({ ...LINES, autoFoldPct: 0.6, autoFoldForcePct: 0.6, nudgeStage: false }), { showMin: 0.55, redMin: 0.6 });
  for (const bad of [null, {}, { autoFoldPct: 0.5 }, { autoFoldPct: 0.5, autoFoldForcePct: 'x' }, { autoFoldPct: 0.5, autoFoldForcePct: 1.5 }, { autoFoldPct: 0.9, autoFoldForcePct: 0.3 }]) {
    assert.equal(ratioLinesOf(bad), null, JSON.stringify(bad));
  }
  const v2 = (lines) => ctxWith({ strataBudget: { version: 2, pressure: () => ({ ratio: 0.5 }), lines } });
  assert.deepEqual(samplePressure(v2(() => LINES), session, 7), { ratio: 0.5, at: 7, showMin: 0.45, redMin: 0.6 });
  assert.deepEqual(samplePressure(v2(() => { throw new Error('boom'); }), session, 7), { ratio: 0.5, at: 7 }, 'lines() throws → ratio kept, fixed thresholds');
  assert.deepEqual(samplePressure(v2(() => null), session, 7), { ratio: 0.5, at: 7 });
  assert.deepEqual(samplePressure(v2(() => ({ autoFoldPct: 0.9, autoFoldForcePct: 0.3 })), session, 7), { ratio: 0.5, at: 7 });
  assert.deepEqual(samplePressure(ctxWith({ strataBudget: { version: 1, pressure: () => ({ ratio: 0.5 }), lines: () => LINES } }), session, 7), { ratio: 0.5, at: 7 }, 'v1 never reads lines()');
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

test('handleFoldLanded immediately resamples pressure for live sessions before firing onChange', () => {
  let ratio = 0.22;
  const liveSession = { id: 'session-fold' };
  const changes = [];
  const index = createSessionIndex();
  const tracker = createTracker(
    ctxWith({
      sessions: new Map([['session-fold', liveSession]]),
      strataBudget: {
        version: 2,
        pressure: () => ({ ratio }),
        lines: () => ({ autoFoldPct: 0.18, autoFoldForcePct: 0.216 }),
      },
    }),
    {
      index,
      now: () => 1000,
      onChange: (rec, info) => changes.push({ ratio: rec?.ratio?.ratio, type: info.type }),
    },
  );
  tracker.handleEvent(liveSession, { type: 'turn/start', seq: 1, data: { turn: 1 } });
  tracker.handleEvent(liveSession, { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } });
  assert.equal(index.get('session-fold').ratio.ratio, 0.22);

  // Fold drops ratio from 0.22 to 0.09 -> handleFoldLanded must resample before onChange.
  ratio = 0.09;
  tracker.handleFoldLanded({ sessionId: 'session-fold', foldId: 'f-after', topic: 'folded' });
  assert.equal(index.get('session-fold').ratio.ratio, 0.09);
  assert.deepEqual(changes.at(-1), { ratio: 0.09, type: 'strata/fold-landed' });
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

test('capabilities.family: three states per sibling (user 2026-12-01), each { state, detail } (family spec §1)', () => {
  const fam = (services) => interopCapabilities(ctxWith(services)).family;
  const slate = entry('@lightcheng/dsh-slate');
  const strataPkg = entry('@lightcheng/dsh-strata');
  const mem0Pkg = entry('dsh-mem0');
  const ABSENT = { state: 'absent' };
  const linked = (v) => ({ state: 'linked', detail: v });
  const installed = (why) => ({ state: 'installed', detail: why });
  // Neither / both, and each sibling in each state.
  assert.deepEqual(fam({ loader: loaderOf([slate]) }), { strata: ABSENT, mem0: ABSENT }, 'neither installed');
  assert.deepEqual(fam({ loader: loaderOf([slate, strataPkg, mem0Pkg]), strataBudget: strataV1, mem0Context: mem0V1 }), { strata: linked('v1'), mem0: linked('v1') }, 'both linked');
  assert.deepEqual(fam({ loader: loaderOf([slate, strataPkg]) }), { strata: installed('old'), mem0: ABSENT }, 'Strata installed, no strataBudget');
  assert.deepEqual(fam({ loader: loaderOf([slate, strataPkg]), strataBudget: strataV1 }), { strata: linked('v1'), mem0: ABSENT }, 'Strata linked v1');
  assert.deepEqual(fam({ loader: loaderOf([slate, mem0Pkg]) }), { strata: ABSENT, mem0: installed('old') }, 'Mem0 0.5.0: installed, no mem0Context');
  assert.deepEqual(fam({ loader: loaderOf([slate, mem0Pkg]), mem0Context: mem0V1 }), { strata: ABSENT, mem0: linked('v1') }, 'Mem0 linked');
  assert.deepEqual(fam({ loader: loaderOf([slate, entry('dsh-mem0', true), entry('@lightcheng/dsh-strata', true)]) }), { strata: ABSENT, mem0: ABSENT }, 'turned off in DSH = not installed');
  const caps = interopCapabilities(ctxWith({ loader: loaderOf([mem0Pkg]) }));
  assert.equal(caps.mem0Context, false, 'board flags are unchanged by the family states');
  assert.equal(caps.mem0Milestone, false);
});

test('capabilities.family details: v2, old, new, off, error; linked without a loader; board flags unchanged', () => {
  const both = loaderOf([entry('@lightcheng/dsh-strata'), entry('dsh-mem0')]);
  const caps = (services) => interopCapabilities(ctxWith({ loader: both, ...services }));
  const strataV2 = { version: 2, pressure: () => ({ ratio: 0.4 }), lines: () => LINES };
  // linked v2
  let c = caps({ strataBudget: strataV2 });
  assert.deepEqual(c.family.strata, { state: 'linked', detail: 'v2' });
  assert.equal(c.strata, true);
  assert.equal(c.strataLines, true);
  // old: an older version or a bad shape
  assert.deepEqual(caps({ strataBudget: { version: 0, pressure: () => ({}) } }).family.strata, { state: 'installed', detail: 'old' });
  assert.deepEqual(caps({ strataBudget: { version: 1 } }).family.strata, { state: 'installed', detail: 'old' }, 'no pressure() → old');
  assert.deepEqual(caps({ mem0Context: { version: 0, available: () => true } }).family.mem0, { state: 'installed', detail: 'old' });
  // newer and still serving this Slate (no compat, or compat ≤ the known versions): linked as usual
  c = caps({ strataBudget: { version: 3, pressure: () => ({}), lines: () => LINES }, mem0Context: { version: 2, compat: 1, available: () => true } });
  assert.deepEqual(c.family, { strata: { state: 'linked', detail: 'v3' }, mem0: { state: 'linked', detail: 'v2' } });
  assert.equal(c.strata, true, 'v3 drives the board');
  assert.equal(c.strataLines, true, 'v3 keeps lines()');
  assert.equal(c.mem0Context, true);
  // new: newer and no longer serving this Slate (compat above what it knows, or a method gone)
  c = caps({ strataBudget: { version: 3, compat: 3, pressure: () => ({}) }, mem0Context: { version: 2, compat: 2, available: () => true } });
  assert.deepEqual(c.family, { strata: { state: 'installed', detail: 'new' }, mem0: { state: 'installed', detail: 'new' } });
  assert.equal(c.strata, false, 'a breaking v3 does not drive the board');
  assert.equal(c.mem0Context, false);
  assert.deepEqual(caps({ strataBudget: { version: 3 } }).family.strata, { state: 'installed', detail: 'new' }, 'newer without pressure() → new');
  // off: mem0Context present but not available
  c = caps({ mem0Context: { version: 1, available: () => false } });
  assert.deepEqual(c.family.mem0, { state: 'installed', detail: 'off' });
  assert.deepEqual(caps({ mem0Context: { version: 1, available: () => 'yes' } }).family.mem0, { state: 'installed', detail: 'off' }, 'only === true counts');
  // error: available() throws, or ctx.get throws for that service
  assert.deepEqual(caps({ mem0Context: { version: 1, available() { throw new Error('x'); } } }).family.mem0, { state: 'installed', detail: 'error' });
  const throwing = { get: (n) => { if (n === 'loader') return both; throw new Error('boom'); } };
  assert.deepEqual(interopCapabilities(throwing).family, { strata: { state: 'installed', detail: 'error' }, mem0: { state: 'installed', detail: 'error' } });
  // ctx.get throwing for everything, loader included: nothing can be confirmed → absent
  assert.deepEqual(interopCapabilities({ get() { throw new Error('boom'); } }).family, { strata: { state: 'absent' }, mem0: { state: 'absent' } });
  // a reason never outlives a missing / turned-off package
  assert.deepEqual(interopCapabilities(ctxWith({ loader: loaderOf([entry('dsh-mem0', true)]), mem0Context: { version: 1, available: () => false } })).family.mem0, { state: 'absent' }, 'turned off in DSH = not installed');
  // contract first: linked even when the loader cannot be read
  assert.deepEqual(interopCapabilities(ctxWith({ strataBudget: strataV2, mem0Context: mem0V1 })).family, { strata: { state: 'linked', detail: 'v2' }, mem0: { state: 'linked', detail: 'v1' } });
});

test('strataBudget / strataLines / mem0ContextAvailable keep their outward behaviour; available() is called once per snapshot', () => {
  let calls = 0;
  const svc = { version: 1, available: () => { calls += 1; return true; } };
  interopCapabilities(ctxWith({ mem0Context: svc }));
  assert.equal(calls, 1);
  const s2 = { version: 2, pressure: () => ({}), lines: () => LINES };
  assert.equal(strataBudget(ctxWith({ strataBudget: s2 })), s2, 'returns the service itself');
  assert.equal(strataLines(ctxWith({ strataBudget: s2 })), s2);
  assert.equal(strataLines(ctxWith({ strataBudget: strataV1 })), null);
  const s3 = { version: 3, pressure: () => ({}), lines: () => LINES };
  assert.equal(strataLines(ctxWith({ strataBudget: s3 })), s3, 'lines() is used on any version from 2 on');
  assert.equal(strataLines(ctxWith({ strataBudget: { version: 3, pressure: () => ({}) } })), null, 'v3 without lines()');
  assert.equal(strataLines(ctxWith({ strataBudget: { ...s3, compat: 3 } })), null);
  assert.deepEqual(strataBudgetCheck(ctxWith({ strataBudget: { version: 3, compat: 3, pressure: () => ({}) } })), { ok: false, why: 'new' });
  assert.deepEqual(mem0ContextCheck(ctxWith({})), { ok: false, why: 'old' });
  assert.equal(mem0ContextAvailable(ctxWith({ mem0Context: { version: 2, available: () => true } })), true, 'a newer mem0Context that still serves v1 readers is read');
  assert.equal(mem0ContextAvailable(ctxWith({ mem0Context: { version: 2, compat: 2, available: () => true } })), false, 'one that does not is not');
});
