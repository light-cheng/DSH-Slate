// M12: snapshot hub push bookkeeping (found by M11, SPEC §5.3 / FR-07).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshotBody, createSnapshotHub, line2Of } from '../src/snapshot.js';
import { applyEvent, createRecord } from '../src/state-machine.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { ev } from './helpers/session-log.mjs';

test('second line strips only leading directory changes from failing and passed checks', () => {
  const cases = [
    [`cd /${'很长/路径/'.repeat(12)} && npm test`, 'npm test'],
    ['cd a && cd b && npm test -- --x', 'npm test -- --x'],
    ['pushd a && npm test', 'npm test'],
    ['Set-Location "C:\\dir; name"; npm test && npm run lint', 'npm test && npm run lint'],
    ['cd "dir && name"; CI=1 bash -c "npm test"', 'CI=1 bash -c "npm test"'],
    ['npm test && cd a && npm run lint', 'npm test && cd a && npm run lint'],
    ['cd a && cd b', 'cd a && cd b'],
    ['cd a || npm test', 'cd a || npm test'],
    ['cd a # && npm test', 'cd a # && npm test'],
    ['bash -c "cd a && npm test"', 'bash -c "cd a && npm test"'],
    ['CI=1 && cd a && npm test', 'CI=1 && cd a && npm test'],
    ['WORK=/tmp/cd && npm test', 'WORK=/tmp/cd && npm test'],
    ['npm test -- --test-name-pattern "cart totals round half up"', 'npm test -- --test-name-pattern "cart totals…'],
  ];

  for (const [command, shown] of cases) {
    const failed = Object.freeze({ command, status: 'failed', exitCode: 1 });
    const passed = Object.freeze({ command, status: 'passed', exitCode: 0 });
    assert.deepEqual(line2Of({ evidence: [failed] }, 'failing'), { kind: 'failing', text: `exit 1 · ${shown}` }, command);
    assert.deepEqual(line2Of({ evidence: [passed] }, 'done'), { kind: 'evidence', text: `exit 0 · ${shown}` }, command);
  }
});

function manualHub() {
  let body = { n: 0 };
  let pending = null;
  const hub = createSnapshotHub({
    build: () => ({ ...body }),
    setTimer: (fn) => { pending = fn; return {}; },
    clearTimer: () => { pending = null; },
  });
  return {
    hub,
    set(n) { body = { n }; },
    fire() { const fn = pending; pending = null; fn?.(); },
  };
}

test('a getSnapshot (current()) between a change and the coalesced push does not swallow the push', () => {
  const h = manualHub();
  const got = [];
  h.hub.subscribe((s) => got.push(s.revision));
  h.hub.current();
  h.set(1);
  h.hub.markDirty();
  const polled = h.hub.current(); // RPC poll rebuilds and bumps revision first
  h.fire();
  assert.deepEqual(got, [polled.revision], 'subscribers still receive the changed snapshot');
});

test('no change: the coalesced flush pushes nothing twice', () => {
  const h = manualHub();
  const got = [];
  h.hub.subscribe((s) => got.push(s.revision));
  h.hub.markDirty();
  h.fire();
  h.hub.markDirty();
  h.fire();
  assert.equal(got.length, 1);
  h.set(2);
  h.hub.markDirty();
  h.fire();
  assert.equal(got.length, 2);
});

// 0.2.3 (SPEC §5.3 / §5.6, probe Q): a host error carrying the truncation notice put its temp
// path into `line2`. Through the state machine, and at the snapshot boundary for a record
// whose text was never cleaned (built before 0.2.3).
test('error line2 with the host truncation notice: no temp path in the snapshot', () => {
  const path = '/var/folders/aa/bb/T/dsh-tool-results/r.txt';
  const message = `Tool failed (Omitted 42 bytes. Full formatted result stored at: ${path})`;
  const now = Date.now();
  const live = Object.assign(createRecord('session-live'), { projectId: 'p1', live: true });
  for (const e of [ev.turnStart(1, now - 2000), ev.turnEnd({ kind: 'error', error: { code: 'tool_failed', message } }, now - 1000)]) applyEvent(live, e, { now });
  const raw = Object.assign(createRecord('session-raw'), {
    projectId: 'p1', live: true, state: 'error', stateAt: now - 1000,
    eventTitle: 'fix C:\\Users\\me\\AppData\\Local\\Temp\\x.txt',
    error: { code: 'tool_failed', message },
  });
  const failing = Object.assign(createRecord('session-failing'), {
    projectId: 'p1', live: true, state: 'failing', stateAt: now - 1000,
    evidence: [{ id: 'e1', command: 'npm test --prefix /tmp/dsh/app', status: 'failed', exitCode: 1, at: now - 1000, interesting: true }],
  });
  const body = buildSnapshotBody({ records: [live, raw, failing], projects: new Map([['p1', { name: 'x', kind: 'git' }]]), settings: { ...DEFAULT_SETTINGS }, capabilities: {}, now, reconciledAt: 0, eventAt: 0 });
  const json = JSON.stringify(body);
  for (const leak of ['/var/folders', 'AppData', '/tmp/']) assert.equal(json.includes(leak), false, `${leak}: ${json}`);
  const byId = Object.fromEntries(body.sessions.map((s) => [s.id, s]));
  assert.deepEqual(byId['session-live'].line2, { kind: 'error', text: 'Tool failed (Omitted 42 bytes. Full formatted result stored at: [host temp file])' });
  assert.deepEqual(byId['session-raw'].line2, byId['session-live'].line2, 'snapshot boundary backstop');
  assert.equal(byId['session-raw'].title, 'fix [temp path]');
  assert.equal(byId['session-failing'].line2.text, 'exit 1 · npm test --prefix [temp path]');
  assert.equal(byId['session-failing'].failure.command, 'npm test --prefix [temp path]');
});
