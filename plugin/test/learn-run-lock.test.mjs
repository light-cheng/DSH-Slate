// Learning run lock (review item 9): a stale lock is removed only if it is still the stale
// one, and a long run keeps its lock fresh so another host does not take it over.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createLearnStore } from '../src/learn/store.js';

test('two hosts that find the same stale lock: only one of them runs', async () => {
  const dshHome = await mkdtemp(join(tmpdir(), 'slate-runlock-'));
  try {
    const stores = Array.from({ length: 4 }, () => createLearnStore({ dshHome }));
    await mkdir(dirname(stores[0].paths.runLock), { recursive: true });
    for (let round = 0; round < 10; round += 1) {
      await writeFile(stores[0].paths.runLock, JSON.stringify({ pid: 999999, ts: Date.now(), token: `dead-${round}` }), 'utf8');
      let inside = 0;
      let most = 0;
      const results = await Promise.all(stores.map((s) => s.withRunLock(async () => {
        inside += 1;
        most = Math.max(most, inside);
        await new Promise((r) => setTimeout(r, 20));
        inside -= 1;
        return 'ran';
      })));
      assert.equal(most, 1, `round ${round}: never two runs at once`);
      assert.ok(results.includes('ran'), `round ${round}: one run went ahead`);
    }
  } finally {
    await rm(dshHome, { recursive: true, force: true });
  }
});

test('a long run refreshes its lock timestamp', async () => {
  const dshHome = await mkdtemp(join(tmpdir(), 'slate-runlock-'));
  let clock = 1_000_000;
  try {
    const store = createLearnStore({ dshHome, now: () => clock });
    const out = await store.withRunLock(async () => {
      const first = JSON.parse(await readFile(store.paths.runLock, 'utf8'));
      clock += 60_000;
      await new Promise((r) => setTimeout(r, 1_300));
      const later = JSON.parse(await readFile(store.paths.runLock, 'utf8'));
      return { first: first.ts, later: later.ts, same: first.token === later.token };
    }, { staleMs: 3_000 });
    assert.equal(out.first, 1_000_000);
    assert.equal(out.later, 1_060_000, 'the heartbeat wrote the new time');
    assert.equal(out.same, true);
  } finally {
    await rm(dshHome, { recursive: true, force: true });
  }
});
