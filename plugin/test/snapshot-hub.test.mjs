// M12: snapshot hub push bookkeeping (found by M11, SPEC §5.3 / FR-07).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshotHub, line2Of } from '../src/snapshot.js';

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
