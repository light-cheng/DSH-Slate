import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createManagedDocStore } from '../src/docs/managed-store.js';

// A handoff the user still has to confirm: backfilled, not yet synced, and not an internal relay
// pre-save. Read straight from what the store persisted, so the guard does not depend on any
// retired counter helper.
async function unsyncedBackfillIds(store, pid) {
  const { handoffs } = await store.readProject(pid);
  return handoffs.filter((h) => h && h.backfilled && !h.synced && !h.relayPrepared).map((h) => h.id);
}

test('relay pre-saves never count as pending (待确认) items', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'slate-relay-pending-'));
  let clock = 1700000000000;
  const store = createManagedDocStore({ dshHome: dir, now: () => (clock += 10) });
  const pid = 'proj-relay-pending';
  await store.ensureProject(pid, { name: 'orders-api' });

  for (let i = 0; i < 3; i++) {
    await store.appendHandoff(pid, {
      id: `relay_ho_${i}`,
      sessionId: 's-1',
      backfilled: true,
      relayPrepared: true,
      synced: false,
      items: [{ section: 'stage', text: `stage ${i}`, isBackfill: true }],
    });
  }
  const stored = (await store.readProject(pid)).handoffs;
  assert.equal(stored.length, 3);
  assert.ok(stored.every((h) => h.relayPrepared === true), 'relay flag survives persistence');
  assert.deepEqual(await unsyncedBackfillIds(store, pid), [], 'relay pre-saves add no pending count');

  // An ordinary backfilled handoff still counts, and sync never picks a relay pre-save.
  await store.appendHandoff(pid, {
    id: 'ho-plain',
    sessionId: 's-2',
    backfilled: true,
    synced: false,
    items: [{ section: 'stage', text: 'plain backfill', isBackfill: true }],
  });
  assert.deepEqual(await unsyncedBackfillIds(store, pid), ['ho-plain']);
  const synced = await store.syncBackfillHandoff(pid);
  assert.equal(synced.ok, true);
  assert.equal(synced.handoff.id, 'ho-plain');
  assert.deepEqual(await unsyncedBackfillIds(store, pid), [], 'count returns to 0 after confirm');
  const after = (await store.readProject(pid)).handoffs;
  assert.ok(after.filter((h) => h.relayPrepared).every((h) => !h.synced), 'relay pre-saves are never synced');
});
