// SPEC §2.13 / FR-30 / AC-34 (unit half): away detection across windows and the summary numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../src/i18n/index.js';
import * as A from '../src/away.js';

const tz = createTranslator('zh');
const te = createTranslator('en');
const T0 = Date.parse('2026-11-30T02:00:00.000Z');
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();

test('one window: hidden ≥ 30 minutes then shown → an absence with the checklist counts from when it hid', () => {
  let s = A.awayParse(null);
  s = A.awayOnVisible(s, { clientId: 'w1', now: T0 }).state;
  s = A.awayOnHidden(s, { clientId: 'w1', now: T0 + MIN, checklist: { p1: 9 } });
  const short = A.awayOnVisible(s, { clientId: 'w1', now: T0 + MIN + 29 * MIN });
  assert.equal(short.returned, null, '29 minutes is not away');
  s = A.awayOnHidden(short.state, { clientId: 'w1', now: T0 + 40 * MIN, checklist: { p1: 9 } });
  const back = A.awayOnVisible(s, { clientId: 'w1', now: T0 + 160 * MIN });
  assert.deepEqual(back.returned, { since: T0 + 40 * MIN, until: T0 + 160 * MIN, checklist: { p1: 9 }, dismissed: false });
  assert.deepEqual(back.state.last, back.returned);
  // Stored and read back (localStorage round trip), then dismissed until the next absence.
  const stored = A.awayParse(JSON.stringify(back.state));
  assert.deepEqual(stored.last, back.returned);
  const dismissed = A.awayDismiss(stored);
  assert.equal(dismissed.last.dismissed, true);
  assert.equal(A.awaySummary(tz, { sessions: [], projects: [] }, dismissed.last), null, 'closed banner stays closed');
  const again = A.awayOnVisible(A.awayOnHidden(dismissed, { clientId: 'w1', now: T0 + 200 * MIN, checklist: {} }), { clientId: 'w1', now: T0 + 240 * MIN });
  assert.equal(again.returned.dismissed, false, 'the next absence shows again');
});

test('several windows: away only while every window is hidden; it starts when the last one hid', () => {
  let s = A.awayParse(null);
  s = A.awayOnVisible(s, { clientId: 'w1', now: T0 }).state;
  s = A.awayOnVisible(s, { clientId: 'w2', now: T0 }).state;
  s = A.awayOnHidden(s, { clientId: 'w1', now: T0 + MIN, checklist: { p1: 3 } });
  // w2 is still visible (heartbeat): w1 coming back after an hour is not a return.
  s = A.awayHeartbeat(s, { clientId: 'w2', now: T0 + 60 * MIN });
  assert.equal(A.awayOnVisible(s, { clientId: 'w1', now: T0 + 61 * MIN }).returned, null);
  // Now both hide; w2 last at +70. w1 returns at +110: away 40 minutes, w2's checklist counts.
  s = A.awayOnHidden(s, { clientId: 'w1', now: T0 + 65 * MIN, checklist: { p1: 3 } });
  s = A.awayOnHidden(s, { clientId: 'w2', now: T0 + 70 * MIN, checklist: { p1: 4 } });
  const back = A.awayOnVisible(s, { clientId: 'w1', now: T0 + 110 * MIN });
  assert.equal(back.returned.since, T0 + 70 * MIN);
  assert.deepEqual(back.returned.checklist, { p1: 4 });
});

test('a window closed without a pagehide stops counting as visible after 3 minutes without a heartbeat', () => {
  let s = A.awayParse(null);
  s = A.awayOnVisible(s, { clientId: 'gone', now: T0 }).state;
  s = A.awayOnHidden(s, { clientId: 'w1', now: T0 + MIN, checklist: {} });
  const back = A.awayOnVisible(s, { clientId: 'w1', now: T0 + 45 * MIN });
  assert.ok(back.returned, 'the stale visible entry is ignored');
  assert.equal('gone' in back.state.windows, false, 'and pruned');
});

test('malformed storage reads as empty', () => {
  for (const raw of [null, '', 'x', '[]', '{"v":2}', JSON.stringify({ v: 1, windows: { a: { at: 'x' } }, last: { since: 5, until: 1 } })]) {
    const s = A.awayParse(raw);
    assert.equal(s.last, null);
    assert.deepEqual(Object.keys(s.windows), []);
  }
});

test('duration text: minutes / hours / days, zh and en', () => {
  assert.equal(A.awayDurationText(tz, 30 * MIN), '30 分钟');
  assert.equal(A.awayDurationText(tz, 125 * MIN), '2 小时');
  assert.equal(A.awayDurationText(tz, 3 * 24 * 60 * MIN), '3 天');
  assert.equal(A.awayDurationText(te, 61 * MIN), '1 hour');
  assert.equal(A.awayDurationText(te, 45 * MIN), '45 minutes');
  assert.equal(A.awayDurationText(te, 25 * 60 * MIN), '1 day');
});

// The AC-34 numbers fixture (also rendered by the ui-stress "away" scene).
const SINCE = T0;
const UNTIL = T0 + 120 * MIN;
const after = iso(SINCE + 10 * MIN);
const before = iso(SINCE - 10 * MIN);
export const AWAY_FIXTURE = {
  last: { since: SINCE, until: UNTIL, checklist: { p1: 9 }, dismissed: false },
  snapshot: {
    sessions: [
      { id: 'd1', projectId: 'p1', state: 'done', doneAt: after, stateAt: after, verified: true },
      { id: 'd2', projectId: 'p1', state: 'done', doneAt: after, stateAt: after, verified: true },
      { id: 'd3', projectId: 'p1', state: 'done', doneAt: after, stateAt: after, verified: false },
      { id: 'd0', projectId: 'p1', state: 'done', doneAt: before, stateAt: before, verified: true },
      { id: 'f1', projectId: 'p1', state: 'failing', stateAt: after },
      { id: 'f0', projectId: 'p1', state: 'failing', stateAt: before },
      { id: 'a1', projectId: 'p1', state: 'approval', stateAt: before },
      { id: 'r1', projectId: 'p1', state: 'running', stateAt: after, escalated: true },
      { id: 'x1', projectId: 'p2', state: 'done', doneAt: after, stateAt: after, verified: false },
      { id: 'x2', projectId: 'p2', state: 'error', stateAt: after },
    ],
    projects: [
      { projectId: 'p1', checklist: { status: 'ok', done: 12, total: 30 }, reminderLog: [
        { at: after, response: 'none' }, { at: after, response: 'ok' }, { at: before, response: 'none' },
      ] },
      { projectId: 'p2', checklist: null, reminderLog: [{ at: after, response: 'escalated' }] },
    ],
  },
};

test('summary numbers: project view (with checklist a → b) and all projects (no checklist)', () => {
  const p1 = A.awaySummary(tz, AWAY_FIXTURE.snapshot, AWAY_FIXTURE.last, { projectId: 'p1' });
  assert.deepEqual(
    { ...p1, durationText: p1.durationText },
    { sinceMs: SINCE, untilMs: UNTIL, durationText: '2 小时', done: 3, verified: 2, failing: 1, errors: 0, waiting: 2, checklistFrom: 9, checklistTo: 12, reminders: 2, unanswered: 1 }
  );
  const all = A.awaySummary(tz, AWAY_FIXTURE.snapshot, AWAY_FIXTURE.last, { projectId: null });
  assert.equal(all.done, 4);
  assert.equal(all.verified, 2);
  assert.equal(all.errors, 1);
  assert.equal(all.reminders, 3);
  assert.equal(Number.isNaN(all.checklistFrom), true, 'all projects: no checklist');
  assert.equal(A.awaySummary(tz, AWAY_FIXTURE.snapshot, null), null, 'never away');
});

test('checklist counts at departure come from the snapshot; unusable checklists are left out', () => {
  assert.deepEqual(A.awayChecklistCounts(AWAY_FIXTURE.snapshot), { p1: 12 });
  assert.deepEqual(A.awayChecklistCounts(null), {});
});

test('confirmed rules (user 2026-11-30): "waiting" counts everything that needs you now; done-then-escalated counts as done only', () => {
  const since = SINCE;
  const snap = {
    sessions: [
      // needed you before you left and still does: counted
      { id: 'w-old', projectId: 'p1', state: 'question', stateAt: iso(since - 3 * 60 * MIN) },
      { id: 'w-int', projectId: 'p1', state: 'interrupted', stateAt: iso(since - 10 * MIN) },
      // finished while you were away, then escalated: done, not waiting
      { id: 'd-esc', projectId: 'p1', state: 'done', doneAt: iso(since + 10 * MIN), stateAt: iso(since + 10 * MIN), verified: false, escalated: true },
    ],
    projects: [{ projectId: 'p1', checklist: null, reminderLog: [] }],
  };
  const s = A.awaySummary(tz, snap, { since, until: UNTIL, checklist: {}, dismissed: false }, { projectId: 'p1' });
  assert.equal(s.waiting, 2);
  assert.equal(s.done, 1);
});
