// Decision files deleted or retired by hand in the repo, then confirmed in Slate: their Mem0 copies follow
// (SPEC §3.3.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { PID, settled, tick, until, withEngine } from './helpers/fake-mem0.mjs';

const V1 = 'Use PostgreSQL as the primary store';
const KEEP = 'Use Redis for the job queue';

async function add(h, id, text) {
  const tx = await h.store.transactDocEdit(PID, ({ doc, now }) => {
    doc.decision.push({ id, text, status: 'active', source: 'agent', createdAt: now, updatedAt: now });
    return { ok: true, mode: 'pending', targetPath: 'decision', doc, editMeta: { op: 'add:decision' } };
  });
  assert.equal((await h.engine.endpoints.approvePendingEdit({ projectId: PID, editId: tx.edit.id })).ok, true);
}

/** Two copied decisions in a repo whose docs Slate keeps; `f` works on dec_a's file. */
async function withRepo(fn, { existing = false, copied = true } = {}) {
  await withEngine({}, async (h) => {
    if (existing) h.mem0.addExisting(PID, V1);
    await add(h, 'dec_keep', KEEP);
    await settled(h);
    if (!copied) h.mem0.state.available = false;
    await add(h, 'dec_a', V1);
    await settled(h);
    h.mem0.state.available = true;
    const repo = join(h.dir, 'repo');
    await mkdir(repo, { recursive: true });
    const { initToken } = await h.store.inspectRepoInit(PID, repo, { locale: 'en', issueToken: true });
    assert.equal((await h.store.commitRepoInit(PID, { repoRoot: repo, initToken })).ok, true);
    const adr = join(repo, 'docs', 'adr');
    const name = (await readdir(adr)).find((x) => x.includes('dec_a'));
    const path = join(adr, name);
    const src = await readFile(path, 'utf8');
    const f = { adr, name, path, src, rel: `docs/adr/${name}`, write: (text) => writeFile(path, text) };
    const ack = async (items) => {
      const res = await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID, ...(items ? { items } : {}) });
      assert.equal(res.ok, true, JSON.stringify(res));
      await settled(h);
      await tick();
      return res;
    };
    await fn(h, f, ack);
    assert.equal(h.mem0.copy(PID, 'dec_keep'), 'live', 'the other decision is left alone');
  });
}
const events = (h) => h.events.map((e) => [e.decisionId, e.kind, e.oldSummary, 'scope' in e]);
const RETIRED = [['dec_a', 'decision', V1, false]];
const superseded = {
  marker: (src) => src.replace('status=active', 'status=superseded'),
  'status line': (src) => src.replace('- Status: Active', '- Status: Superseded'),
};

test('a decision file deleted by hand: its copy is retired on confirming, and live again when the file is back', async () => {
  for (const existing of [false, true]) {
    await withRepo(async (h, f, ack) => {
      await rm(f.path);
      await settled(h);
      assert.deepEqual(events(h), [], 'nothing before it is confirmed');
      await ack();
      assert.deepEqual(events(h), RETIRED);
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'outdated');
      await ack();
      assert.equal(h.events.length, 1, 'confirmed again: nothing new');
      await f.write(f.src);
      await ack();
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'live');
      assert.equal(h.events.length, 1);
    }, { existing });
  }
});

for (const [how, change] of Object.entries(superseded)) {
  test(`a decision marked superseded by hand (${how}): retired on confirming, live again when taken back`, async () => {
    await withRepo(async (h, f, ack) => {
      assert.notEqual(change(f.src), f.src);
      await f.write(change(f.src));
      await ack();
      assert.equal((await h.store.readProject(PID)).doc.decision.find((d) => d.id === 'dec_a').status, 'superseded');
      assert.deepEqual(events(h), RETIRED);
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'outdated');
      await f.write(f.src);
      await ack();
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'live');
    });
  });
}

test('not confirmed yet: Slate sees the file deleted or marked superseded, and sends nothing', async () => {
  for (const how of ['deleted', ...Object.keys(superseded)]) {
    await withRepo(async (h, f, ack) => {
      if (how === 'deleted') await rm(f.path);
      else await f.write(superseded[how](f.src));
      const before = h.mem0.calls.record.length;
      const quiet = async (when) => {
        await h.engine.endpoints.getOverlayState({ projectId: PID });
        const seen = await h.store.getExternalEdits(PID, join(h.dir, 'repo'));
        assert.ok(seen.some((e) => e.relPath === f.rel), `${how}, ${when}: Slate sees the change`);
        await settled(h);
        await tick();
        assert.deepEqual(events(h), [], `${how}, ${when}`);
        assert.equal(h.mem0.calls.record.length, before, `${how}, ${when}`);
        assert.equal(h.mem0.copy(PID, 'dec_a'), 'live', `${how}, ${when}`);
      };
      await quiet('seen');
      const keep = (await readdir(f.adr)).find((x) => x.includes('dec_keep'));
      await writeFile(join(f.adr, keep), `${await readFile(join(f.adr, keep), 'utf8')}\nA note.\n`);
      await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID, relPaths: [`docs/adr/${keep}`] });
      await quiet('another file confirmed');
      await ack();
      assert.deepEqual(events(h), RETIRED, `${how}, confirmed`);
    });
  }
});

test('deleted by hand while a copy is under way: retired once it lands', async () => {
  await withRepo(async (h, f) => {
    const real = h.mem0.sync.recordDecision;
    let open;
    const held = new Promise((r) => { open = r; });
    let arrived = 0;
    h.mem0.sync.recordDecision = async (p) => { arrived += 1; await held; return real(p); };
    h.engine.ledgerHooks.onDecisionRecorded(PID, 'dec_a', V1);
    assert.ok(await until(() => arrived === 1));
    await rm(f.path);
    assert.equal((await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID })).ok, true, 'does not wait for Mem0');
    await tick();
    assert.deepEqual(events(h), []);
    open();
    await settled(h);
    await tick();
    assert.deepEqual(events(h), RETIRED);
    assert.equal(h.mem0.copy(PID, 'dec_a'), 'outdated');
  }, { copied: false });
});

test('a decision that was never copied, or Mem0 switched off: nothing is sent', async () => {
  await withRepo(async (h, f, ack) => {
    await rm(f.path);
    await ack();
    assert.deepEqual(events(h), []);
  }, { copied: false });
  await withRepo(async (h, f, ack) => {
    h.mem0.state.available = false;
    await rm(f.path);
    await ack();
    assert.deepEqual(events(h), []);
  });
});

test('not a deletion: a renamed file, also when only the old name is confirmed', async () => {
  for (const onlyOld of [false, true]) {
    await withRepo(async (h, f, ack) => {
      await rename(f.path, join(f.adr, '0001-store.md'));
      await ack(onlyOld ? [{ relPath: f.rel, expectedHash: null }] : null);
      assert.deepEqual(events(h), []);
      await ack();
      assert.deepEqual(events(h), []);
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'live');
    });
  }
});

test('not a deletion: a file Slate cannot parse any more, or whose id was lost', async () => {
  const broken = {
    empty: () => '',
    'inside an open code fence': (src) => `\`\`\`\n${src}`,
    'marker removed': (src) => src.replace(/\s*<!-- slate:item[^>]*-->/, ''),
    'marker damaged and reworded': (src) => src.replace(/<!-- slate:item[^>]*-->/, '<!-- slate:it -->').replace(V1, 'Use PostgreSQL 17'),
    'merge conflict': (src) => src.replace(/^- .*slate:item.*$/m, (l) => `<<<<<<< HEAD\n${l.replace(' -->', '')}\n=======\n>>>>>>> x`),
  };
  for (const [name, change] of Object.entries(broken)) {
    await withRepo(async (h, f, ack) => {
      assert.notEqual(change(f.src), f.src, name);
      await f.write(change(f.src));
      await ack();
      assert.deepEqual(events(h), [], name);
      assert.equal(h.mem0.copy(PID, 'dec_a'), 'live', name);
    });
  }
});

test('not a deletion: files that cannot be read for now', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  for (const what of ['file', 'folder', 'a sibling while the file is gone']) {
    await withRepo(async (h, f, ack) => {
      const sibling = join(f.adr, (await readdir(f.adr)).find((x) => x.includes('dec_keep')));
      const target = { file: f.path, folder: f.adr, 'a sibling while the file is gone': sibling }[what];
      if (target === sibling) await rm(f.path);
      await chmod(target, 0);
      try {
        await ack();
      } finally {
        await chmod(target, 0o755);
      }
      assert.deepEqual(events(h), [], what);
    });
  }
});

test('a line taken out of a file with several decisions retires that one only', async () => {
  await withRepo(async (h, f, ack) => {
    const line = f.src.split('\n').find((l) => l.includes('id=dec_a'));
    const other = line.replace('id=dec_a', 'id=dec_c').replace(V1, 'Use S3 for files');
    await f.write(f.src.replace(line, `${line}\n${other}`));
    await ack();
    await f.write(f.src.replace(line, other));
    await ack();
    assert.deepEqual(events(h), RETIRED);
  });
});
