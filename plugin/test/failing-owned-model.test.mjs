// 0.2.2 (user 2026-12-05, E2 / E6): a `failing` the reminder engine still handles
// (`failingOwned`, not escalated) is not "needs you" anywhere — state machine, sidebar model,
// Dock — and carries no fix buttons; once escalated it is, with 在原会话修复. Plan tests 16–18.
import test from 'node:test';
import assert from 'node:assert/strict';
import { displayRank, needsAttention, STATE_PRIORITY } from '../src/state-machine.js';
import { sbAllView, sbCanFix, sbCurrentView, sbFixHere, sbFixTarget, sbNeedsYou, sbOwnedFailing } from '../src/ui/model.js';
import { dockAttentionTotal, dockCounts, dockKind, dockTriggerValid } from '../src/dock-model.js';

const env = { protocol: 'http:', capabilities: { dispatch: true } };
const session = (over = {}) => ({ id: 's1', projectId: 'p1', state: 'failing', escalated: false, failingOwned: false, stateAt: '2026-12-05T10:00:00.000Z', lastActivityAt: '2026-12-05T10:00:00.000Z', reminder: null, ...over });
const escalatedFailing = { kind: 'failing', causeId: 'c0123456789abcdef', response: 'escalated', attempt: 2 };

test('16: needsAttention(failing, escalated, owned)', () => {
  assert.equal(needsAttention('failing', false, true), false, 'Slate handles it');
  assert.equal(needsAttention('failing', true, true), true, 'escalated');
  assert.equal(needsAttention('failing', false, false), true, 'came straight to the user');
  assert.equal(needsAttention('failing', false), true, 'default: not owned');
  assert.equal(needsAttention('error', false, true), true, 'owned only speaks for failing');
  assert.equal(displayRank('failing', false, true), STATE_PRIORITY.done, 'sorts with recently done');
  assert.equal(displayRank('failing', true, true), STATE_PRIORITY.failing);
});

test('16 (board): an owned failing sits under recently done with its ✕; escalated or unowned it needs you', () => {
  const owned = session({ id: 'own', failingOwned: true });
  const straight = session({ id: 'straight' });
  const esc = session({ id: 'esc', failingOwned: true, escalated: true, reminder: escalatedFailing });
  const snap = { sessions: [owned, straight, esc], projects: [{ projectId: 'p1', name: 'x', kind: 'git' }] };
  assert.equal(sbOwnedFailing(owned), true);
  assert.equal(sbNeedsYou(owned), false);
  assert.equal(sbNeedsYou(straight), true);
  assert.equal(sbNeedsYou(esc), true);
  const all = sbAllView(snap);
  assert.deepEqual(all.attention.map((s) => s.id).sort(), ['esc', 'straight']);
  assert.deepEqual(all.done.map((s) => s.id), ['own']);
  const cur = sbCurrentView(snap, 'own');
  assert.deepEqual(cur.done.map((s) => s.id), ['own']);
  assert.deepEqual(cur.need.map((s) => s.id).sort(), ['esc', 'straight']);
});

test('16 (Dock): an owned failing is neither counted nor red; escalated it is a red failing again', () => {
  const owned = session({ id: 'own', failingOwned: true });
  assert.equal(dockKind(owned), 'owned-failing');
  let counts = dockCounts([owned]);
  assert.equal(counts.failing, 0);
  assert.equal(dockAttentionTotal(counts), 0);
  counts = dockCounts([{ ...owned, escalated: true }]);
  assert.equal(counts.failing, 1);
  assert.equal(counts.unanswered, 0, 'counted once, as failing');
  assert.equal(dockTriggerValid({ members: [{ sessionId: 'own', kind: 'failing' }] }, [owned]), false, 'a dwell for it ends once Slate owns it');
});

test('17: sbCanFix — none while Slate handles it; escalated yes (also once the state moved on); straight-to-user yes; error unchanged', () => {
  assert.equal(sbCanFix(session({ failingOwned: true }), env), false);
  assert.equal(sbCanFix(session({ failingOwned: true, escalated: true, reminder: escalatedFailing }), env), true);
  assert.equal(sbCanFix(session({ state: 'done', escalated: true, reminder: escalatedFailing }), env), true, 'the cause is still escalated after a later turn ended done');
  assert.equal(sbCanFix(session({ state: 'done', escalated: true, reminder: { ...escalatedFailing, kind: 'gap' } }), env), false, 'another kind: no fix button');
  assert.equal(sbCanFix(session(), env), true, 'fallback path: as before');
  assert.equal(sbCanFix(session({ state: 'error' }), env), true);
  assert.equal(sbCanFix(session({ state: 'done' }), env), false);
  assert.equal(sbCanFix(session(), { protocol: 'file:', capabilities: { dispatch: true } }), false);
  assert.deepEqual(sbFixTarget(session({ state: 'done', escalated: true, reminder: escalatedFailing })), { kind: 'failing', causeId: 'c0123456789abcdef' });
  assert.deepEqual(sbFixTarget(session()), { kind: 'failing', causeId: null });
  assert.deepEqual(sbFixTarget(session({ state: 'error' })), { kind: 'error', causeId: null });
});

test('18: 在原会话修复 only on escalated (or straight-to-user) rows; greyed while the session runs or runs elsewhere', () => {
  assert.equal(sbFixHere(session({ failingOwned: true }), env), null, 'not on a row Slate still handles');
  assert.deepEqual(sbFixHere(session({ failingOwned: true, escalated: true, reminder: escalatedFailing }), env), { causeId: 'c0123456789abcdef', busy: false, elsewhere: false });
  assert.deepEqual(sbFixHere(session({ state: 'running', escalated: true, reminder: escalatedFailing }), env), { causeId: 'c0123456789abcdef', busy: true, elsewhere: false }, 'running: offered greyed (mock-up fix-states), the Host refuses with slate/session-busy');
  assert.deepEqual(sbFixHere(session({ state: 'error', elsewhere: true }), env), { causeId: null, busy: false, elsewhere: true });
  assert.equal(sbFixHere(session({ state: 'running' }), env), null, 'nothing to fix');
});
