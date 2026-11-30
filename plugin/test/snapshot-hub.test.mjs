// M12: snapshot hub push bookkeeping (found by M11, SPEC §5.3 / FR-07).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshotHub } from '../src/snapshot.js';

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
