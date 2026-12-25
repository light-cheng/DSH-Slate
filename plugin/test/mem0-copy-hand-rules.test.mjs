// Rules deleted or switched off by hand in RULES.md, then confirmed in Slate: their Mem0 copies follow, as
// when the rule is deleted in the ledger (SPEC §3.3.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { PID, settled, tick, until, withEngine } from './helpers/fake-mem0.mjs';

const RULE = 'u.rule0001';
const TEXT = 'Install dependencies with pnpm';
const KEEP = 'u.rule0002';
const RETIRED = [[RULE, 'rule', TEXT, 'all']];

/** Two rules copied to Mem0 (`RULE` also saved to global) in a repo whose docs Slate keeps. */
async function withRules(fn, { global = true, copied = true, existing = false } = {}) {
  await withEngine({}, async (h) => {
    if (existing) for (const area of ['global', PID]) h.mem0.addExisting(area, TEXT);
    for (const [id, text] of [[RULE, TEXT], [KEEP, 'Indent with tabs']]) {
      await h.store.addRule(PID, { id, text, active: true, source: 'auto' });
      if (copied || id === KEEP) await h.engine.ledgerHooks.onDecisionRecorded(PID, id, text);
    }
    if (global) assert.equal((await h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true })).ok, true);
    const repo = join(h.dir, 'repo');
    await mkdir(repo, { recursive: true });
    const { initToken } = await h.store.inspectRepoInit(PID, repo, { locale: 'en', issueToken: true });
    assert.equal((await h.store.commitRepoInit(PID, { repoRoot: repo, initToken })).ok, true);
    const path = join(repo, 'docs', 'RULES.md');
    const src = await readFile(path, 'utf8');
    const line = src.split('\n').find((l) => l.includes(`id=${RULE}`));
    const f = { path, src, line, repo, write: (text) => { assert.notEqual(text, src); return writeFile(path, text); } };
    const ack = async (relPaths) => {
      const res = await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID, ...(relPaths ? { relPaths } : {}) });
      assert.equal(res.ok, true, JSON.stringify(res));
      await settled(h);
      await tick();
    };
    await fn(h, f, ack);
  });
}
const events = (h) => h.events.map((e) => [e.decisionId, e.kind, e.oldSummary, e.scope]);
const copies = (h, id = RULE) => [h.mem0.copy('global', id), h.mem0.copy(PID, id)];
const shownGlobal = async (h) => (await h.engine.endpoints.getOverlayState({ projectId: PID })).v3Ledger.memories.find((m) => m.id === RULE)?.global;
const byHand = {
  deleted: (f) => f.src.replace(`${f.line}\n`, ''),
  unticked: (f) => f.src.replace(f.line, f.line.replace('- [x]', '- [ ]')),
  'marked inactive': (f) => f.src.replace(f.line, f.line.replace('active=true', 'active=false')),
};

for (const [how, change] of Object.entries(byHand)) {
  test(`a rule ${how} by hand: both copies are retired on confirming, and live again when it is back`, async () => {
    for (const existing of [false, true]) {
      await withRules(async (h, f, ack) => {
        await f.write(change(f));
        await ack();
        assert.deepEqual(events(h), RETIRED);
        assert.deepEqual(copies(h), ['outdated', 'outdated']);
        assert.equal(h.mem0.copy(PID, KEEP), 'live');
        await ack();
        assert.equal(h.events.length, 1, 'confirmed again: nothing new');
        await writeFile(f.path, f.src);
        await ack();
        assert.ok(await until(() => copies(h).every((c) => c === 'live')), `${how}: ${copies(h)}`);
        await settled(h);
        assert.equal(h.events.length, 1);
        assert.equal(await shownGlobal(h), true);
        const rec = (await h.store.readProject(PID)).meta;
        assert.deepEqual([rec.promotedMem0Rules[RULE].event, rec.recordedMem0Decisions[RULE].event], existing ? ['DEDUP', 'DEDUP'] : ['ADD', 'ADD']);
      }, { existing });
    }
  });

  test(`a rule ${how} by hand: the same events and marks as deleting it in the ledger`, async () => {
    const seen = [];
    for (const ledger of [true, false]) {
      await withRules(async (h, f, ack) => {
        if (ledger) await h.engine.endpoints.deleteLedgerMemory({ projectId: PID, memoryId: RULE });
        else { await f.write(change(f)); await ack(); }
        await settled(h);
        seen.push([events(h), copies(h), h.events.map((e) => Object.keys(e).sort())]);
      });
    }
    assert.deepEqual(seen[1], seen[0]);
  });
}

test('RULES.md deleted by hand: every copied rule is retired', async () => {
  await withRules(async (h, f, ack) => {
    await rm(f.path);
    await ack();
    assert.deepEqual(h.events.map((e) => e.decisionId).sort(), [RULE, KEEP]);
  });
});

test('the last rule deleted by hand is a deletion too', async () => {
  await withRules(async (h, f, ack) => {
    await f.write(f.src.split('\n').filter((l) => !l.includes('slate:rule')).join('\n'));
    await ack();
    assert.deepEqual(h.events.map((e) => e.decisionId).sort(), [RULE, KEEP]);
  });
});

test('one rule deleted and an unrelated one written by hand in the same edit: the deleted one is retired', async () => {
  await withRules(async (h, f, ack) => {
    await f.write(f.src.replace(f.line, '- [x] Never commit secrets'));
    await ack();
    assert.deepEqual(events(h), RETIRED);
  });
});

test('not confirmed yet: Slate sees the change and sends nothing', async () => {
  for (const [how, change] of Object.entries(byHand)) {
    await withRules(async (h, f, ack) => {
      await f.write(change(f));
      const asked = () => h.mem0.calls.record.length + h.mem0.calls.promote.length;
      const before = asked();
      const quiet = async (when) => {
        await h.engine.endpoints.getOverlayState({ projectId: PID });
        assert.ok((await h.store.getExternalEdits(PID, f.repo)).some((e) => e.relPath === 'docs/RULES.md'), `${how}, ${when}`);
        await settled(h);
        await tick();
        assert.deepEqual([events(h), copies(h), asked()], [[], ['live', 'live'], before], `${how}, ${when}`);
      };
      await quiet('seen');
      const spec = join(f.repo, 'docs', 'SPEC.md');
      await writeFile(spec, `${await readFile(spec, 'utf8')}\nA note.\n`);
      await ack(['docs/SPEC.md']);
      await quiet('another file confirmed');
      await ack();
      assert.deepEqual(events(h), RETIRED, how);
    });
  }
});

test('deleted by hand while a copy is under way: retired once it lands', async () => {
  for (const method of ['recordDecision', 'promoteRule']) {
    await withRules(async (h, f) => {
      const real = h.mem0.sync[method];
      let open;
      const held = new Promise((r) => { open = r; });
      let arrived = 0;
      h.mem0.sync[method] = async (p) => { arrived += 1; await held; return real(p); };
      const call = method === 'promoteRule'
        ? h.engine.endpoints.promoteLedgerMemory({ projectId: PID, memoryId: RULE, confirmedByUser: true })
        : h.engine.ledgerHooks.onDecisionRecorded(PID, RULE, TEXT);
      assert.ok(await until(() => arrived === 1));
      await f.write(byHand.deleted(f));
      assert.equal((await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID })).ok, true, 'does not wait for Mem0');
      await tick();
      assert.deepEqual(events(h), []);
      open();
      await call;
      await settled(h);
      await tick();
      assert.deepEqual(events(h), RETIRED, method);
      assert.equal(h.mem0.copy(method === 'promoteRule' ? 'global' : PID, RULE), 'outdated');
    }, { global: false, copied: false });
  }
});

test('a rule that was never copied, or Mem0 switched off: nothing is sent', async () => {
  await withRules(async (h, f, ack) => {
    await f.write(byHand.deleted(f));
    await ack();
    assert.deepEqual(events(h), []);
  }, { global: false, copied: false });
  await withRules(async (h, f, ack) => {
    h.mem0.state.available = false;
    await f.write(byHand.deleted(f));
    await ack();
    assert.deepEqual(events(h), []);
  });
});

test('not a deletion: reworded, id lost, or a file Slate cannot parse', async () => {
  const kept = {
    reworded: (f) => f.src.replace(TEXT, 'Install dependencies with pnpm 9'),
    'id lost': (f) => f.src.replace(f.line, `- [x] ${TEXT}`),
    'id lost and reworded': (f) => f.src.replace(f.line, '- [x] Install all dependencies with pnpm 9'),
    'marker damaged': (f) => f.src.replace(f.line, f.line.replace(' -->', '')),
    'checkbox damaged': (f) => f.src.replace(f.line, f.line.replace('[x]', '[x')),
    empty: () => '',
    'inside an open code fence': (f) => `\`\`\`\n${f.src}`,
    'an open code fence halfway': (f) => f.src.replace(f.line, `\`\`\`\n${f.line}`),
    'indented as code': (f) => f.src.replace(f.line, `      ${f.line}`),
    'moved in the file': (f) => `${f.src.replace(`${f.line}\n`, '')}\n${f.line}\n`,
  };
  for (const [name, change] of Object.entries(kept)) {
    await withRules(async (h, f, ack) => {
      await f.write(change(f));
      await ack();
      assert.deepEqual(events(h), [], name);
      assert.deepEqual(copies(h), ['live', 'live'], name);
      assert.equal(h.mem0.copy(PID, KEEP), 'live', name);
    });
  }
});

test('not a deletion: RULES.md or its folder cannot be read for now', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  for (const what of ['file', 'folder']) {
    await withRules(async (h, f) => {
      const target = what === 'file' ? f.path : join(f.repo, 'docs');
      await chmod(target, 0);
      try {
        await h.engine.endpoints.acknowledgeExternalEdits({ projectId: PID });
        await settled(h);
        await tick();
      } finally {
        await chmod(target, 0o755);
      }
      assert.deepEqual(events(h), [], what);
      assert.deepEqual(copies(h), ['live', 'live'], what);
    });
  }
});
