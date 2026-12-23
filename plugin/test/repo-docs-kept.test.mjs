import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createManagedDocStore } from '../src/docs/managed-store.js';
import { readRepoDocsSync, syncRepoMarkdownFiles } from '../src/docs/repo-docs.js';

const START = '<!-- slate:managed:start -->';
const END = '<!-- slate:managed:end -->';
const CONFIG = JSON.stringify({ version: 1, paths: { spec: 'docs/SPEC.md', context: 'docs/CONTEXT.md', decision: 'docs/adr', progress: 'docs/PROGRESS.md', rules: 'docs/RULES.md' } });
const FILES = { spec: 'docs/SPEC.md', context: 'docs/CONTEXT.md', progress: 'docs/PROGRESS.md', rules: 'docs/RULES.md', decision: 'docs/adr/ADR-decision1.md' };
const SECTIONS = ['spec', 'context', 'decision', 'progress'];
const PID = 'p_kept_0001';
const count = (text, part) => text.split(part).length - 1;
const one = { source: 'user', status: 'active', createdAt: 1, updatedAt: 1 };

/** A repository with one entry in every file, known to a store. */
async function withProject(run, contextMeta = { verifyCmd: 'npm test', terms: ['term one'], notes: 'old note' }) {
  const base = await mkdtemp(join(tmpdir(), 'slate-kept-'));
  try {
    const repo = join(base, 'repo');
    await mkdir(join(repo, 'docs/adr'), { recursive: true });
    await writeFile(join(repo, 'docs/.slate.json'), CONFIG, 'utf8');
    const read = (rel) => readFile(join(repo, rel), 'utf8');
    const write = async (rel, text) => { await mkdir(dirname(join(repo, rel)), { recursive: true }); await writeFile(join(repo, rel), text, 'utf8'); };
    const doc = { version: 1, contextMeta };
    for (const key of SECTIONS) doc[key] = [{ id: `${key}1`, text: `${key} entry`, ...one }];
    const rules = [{ id: 'rules1', text: 'rules entry', active: true, source: 'manual', createdAt: 1, updatedAt: 1 }];
    assert.equal((await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules })).ok, true);
    const store = createManagedDocStore({ dshHome: join(base, 'dsh') });
    await store.ensureProject(PID, { name: 'repo', repoRoot: repo });
    const ack = async () => assert.equal((await store.acknowledgeExternalEdits(PID, { repoRoot: repo })).ok, true);
    await ack();
    let n = 0;
    /** Slate writes every file: one entry more in each. */
    const slateWrites = async () => {
      n += 1;
      await store.addRule(PID, { id: `rnew${n}`, text: `new rule ${n}`, active: true, source: 'manual' });
      await store.mutateDoc(PID, (d) => {
        for (const key of ['spec', 'context', 'progress']) d[key].push({ id: `${key}new${n}`, text: `new ${key} ${n}`, ...one });
        d.decision = d.decision.map((i) => (i.id === 'decision1' ? { ...i, updatedAt: 1 + n } : i));
        return d;
      }, { targetPath: 'doc', repoRoot: repo });
    };
    /** Read and written again as it is. */
    const again = async () => {
      const now = readRepoDocsSync(repo);
      const adrRelById = Object.fromEntries(Object.entries(now.decisionByRel).flatMap(([rel, items]) => items.map((i) => [i.id, rel])));
      assert.equal((await syncRepoMarkdownFiles({ repoRoot: repo, doc: now.doc, rules: now.rules, adrRelById })).ok, true);
    };
    await run({ repo, read, write, store, ack, slateWrites, again });
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

const all = async (read) => Object.fromEntries(await Promise.all(Object.entries(FILES).map(async ([k, rel]) => [k, await read(rel)])));
const inBlock = (text) => text.slice(text.indexOf(START), text.indexOf(END));
const after = (text) => text.slice(text.indexOf(END) + END.length);

test('notes at the end of the managed block are read without the marker, and stay the same', async () => {
  await withProject(async ({ repo, read, write, again }) => {
    assert.equal(readRepoDocsSync(repo).doc.contextMeta.notes, 'old note');
    for (const edit of [(t) => t, (t) => t.replace(`old note\n${END}`, `old note ${END}`), (t) => t.replace(`${START}\n`, `${START} `)]) {
      await write(FILES.context, edit(await read(FILES.context)));
      const { doc } = readRepoDocsSync(repo);
      assert.equal(doc.contextMeta.notes, 'old note');
      assert.deepEqual(doc.context.map((i) => i.id), ['context1']);
      await again();
      const first = await read(FILES.context);
      for (let i = 0; i < 4; i += 1) {
        await again();
        assert.equal(await read(FILES.context), first);
      }
      assert.equal(count(first, 'old note'), 1);
      assert.equal(count(first, END), 1);
    }
  });
});

test('a marker stored with the notes, or on the line of an entry, is not written into the block', async () => {
  await withProject(async ({ repo, read, write, again }) => {
    const { doc, rules } = readRepoDocsSync(repo);
    await write(FILES.context, '');
    doc.contextMeta = { ...doc.contextMeta, notes: `old note ${END}`, terms: [`term one ${END}`] };
    await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules, sections: ['context'] });
    const text = await read(FILES.context);
    assert.equal(count(text, 'slate:managed:'), 2);
    assert.match(text, /## Notes\n\nold note\n<!-- slate:managed:end -->\n$/);

    // The last entry and the marker on one line.
    for (const key of ['spec', 'progress', 'rules']) await write(FILES[key], (await read(FILES[key])).replace(`\n${END}`, ` ${END}`));
    await again();
    const now = readRepoDocsSync(repo);
    assert.deepEqual([now.doc.spec[0].id, now.doc.progress[0].id, now.rules[0].id], ['spec1', 'progress1', 'rules1']);
    for (const rel of Object.values(FILES)) assert.equal(count(await read(rel), 'slate:managed:'), 2, rel);
  });
});

const LONG = `${'long '.repeat(120)}end`;
const LOOSE = 'A loose paragraph, password=Zq1fake9\nwith a second line.';
const CHILD = '  - an indented child\n    - deeper';
const MINE = `## Mine\n\nText of mine, token=Zq2fake9.\n\n- [x] my bullet\n- ${LONG}\n\n### Below\n\n\`\`\`sh\n## no heading\n- no bullet\n\`\`\`\n\n1. first\n2. second`;

test('what Slate does not know in the managed block goes below it, as it is and in order', async () => {
  await withProject(async ({ repo, read, write, store, ack, slateWrites, again }) => {
    for (const rel of Object.values(FILES)) {
      const text = await read(rel);
      const head = /\n(- .*entry <!-- slate:.*-->)/.exec(text);
      const edited = text.replace(head[1], () => `${LOOSE}\n\n${head[1]}\n${CHILD}`).replace(`\n${END}`, () => `\n\n${MINE}\n${END}`);
      await write(rel, `${edited.trimEnd()}\n\n## Outside\n\nmy last line\n`);
    }
    await ack();
    await slateWrites();
    const first = await all(read);
    for (const [key, text] of Object.entries(first)) {
      assert.doesNotMatch(inBlock(text), /loose paragraph|## Mine|### Below|no heading|second line| {4}- deeper/, key);
      const below = after(text);
      const places = [LOOSE, CHILD, MINE, '## Outside\n\nmy last line\n'].map((part) => below.indexOf(part));
      assert.ok(places.every((at, i) => at >= 0 && (i === 0 || at > places[i - 1])), `${key}: ${places}\n${text}`);
      assert.equal(count(text, 'loose paragraph'), 1, key);
      assert.equal(count(text, '## Mine'), 1, key);
      assert.doesNotMatch(text, /REDACTED/, key);
    }
    const now = readRepoDocsSync(repo);
    assert.doesNotMatch(JSON.stringify([now.doc, now.rules, store.getSnapshot(PID)]), /Zq\d/);
    for (const [key, list] of Object.entries({ ...now.doc, rules: now.rules })) {
      if (!Array.isArray(list)) continue;
      assert.equal(new Set(list.map((i) => i.text)).size, list.length, key);
      assert.ok(list.filter((i) => i.text === 'my bullet').length === 1, `${key} has my bullet once`);
      assert.ok(!list.some((i) => /no bullet/.test(i.text)), key);
    }
    for (let i = 0; i < 3; i += 1) {
      await again();
      assert.deepEqual(await all(read), first, `write ${i + 1}`);
    }
    // More text later goes to the same place, after what is there.
    await write(FILES.spec, first.spec.replace(`\n${END}`, () => `\nmore words\n${END}`));
    await ack();
    await slateWrites();
    const more = await read(FILES.spec);
    assert.ok(more.indexOf('more words') > more.indexOf('2. second') && more.indexOf('more words') < more.indexOf('## Outside'));
    assert.equal(count(more, 'slate:kept:start'), 1);
  });
});

test('an entry deleted in Slate does not come back from the text below the block', async () => {
  await withProject(async ({ repo, read, write, store, ack, slateWrites, again }) => {
    for (const rel of Object.values(FILES)) await write(rel, (await read(rel)).replace(/- .*entry <!-- slate:.*-->/, (line) => `${line}\n  - [x] a child\n\n## Mine\n\n- [x] my bullet`));
    await ack();
    await slateWrites();
    const gone = (i) => i.text !== 'my bullet' && i.text !== 'a child';
    await store.mutateDoc(PID, (d) => {
      for (const key of SECTIONS) d[key] = d[key].filter(gone);
      return d;
    }, { targetPath: 'doc', repoRoot: repo });
    for (const r of store.getSnapshot(PID).rules.filter((i) => !gone(i))) await store.deleteRule(PID, r.id);
    await slateWrites();
    await again();
    const now = readRepoDocsSync(repo);
    for (const [key, list] of Object.entries({ ...now.doc, rules: now.rules })) if (Array.isArray(list)) assert.ok(list.every(gone), key);
    const snap = store.getSnapshot(PID);
    assert.ok([...SECTIONS.flatMap((key) => snap.doc[key]), ...snap.rules].every(gone));
    for (const rel of Object.values(FILES)) assert.ok(after(await read(rel)).includes('  - [x] a child\n\n## Mine\n\n- [x] my bullet\n'), rel);
  });
});

test('edits next to Slate\'s own lines: nothing is lost, nothing of Slate\'s is moved', async () => {
  await withProject(async ({ repo, read, write, ack, slateWrites, again }) => {
    const edit = async (rel, from, to) => write(rel, (await read(rel)).replace(from, () => to));
    await edit(FILES.context, '- Verify command: `npm test`', '- Verify command: `npm test`\n- Verify command: `npm run e2e`\nNeeds node 22.');
    await edit(FILES.context, '- term one', '- term one\n- term two\n\nAbout the terms.');
    // The line of an entry copied and changed, a comment, an open fence, another section's name.
    const line = /- spec entry <!--.*-->/.exec(await read(FILES.spec))[0];
    await edit(FILES.spec, line, `${line}\n${line.replace('spec entry', 'copied entry')}\n<!--\n- hidden\n-->\n- why <!-- because -->\n\n## Notes\n\n- a note in SPEC\n\n~~~\n- in a fence`);
    await edit(FILES.rules, `\n${END}`, `\n- no box\n${END}`);
    await edit(FILES.decision, '- Status: Active', '- Status: Active\n- Status: agreed with the team\n- a reason');
    await ack();
    await slateWrites();
    const texts = await all(read);
    for (const [key, parts] of Object.entries({
      context: ['- Verify command: `npm run e2e`\nNeeds node 22.', 'About the terms.'],
      spec: ['copied entry', '<!--\n- hidden\n-->', '- why <!-- because -->', '## Notes\n\n- a note in SPEC\n\n~~~\n- in a fence'],
      rules: ['- no box'],
      decision: ['- Status: agreed with the team'],
    })) for (const part of parts) assert.ok(after(texts[key]).includes(part), `${key}: ${part}\n${texts[key]}`);
    assert.match(inBlock(texts.context), /- Verify command: `npm test`\n[\s\S]*- term one\n- term two\n/);
    assert.doesNotMatch(after(texts.context), /npm test|term one|_No /);
    assert.doesNotMatch(after(texts.decision), /Status: Active|decision entry/);
    assert.deepEqual(readRepoDocsSync(repo).doc.decision.map((i) => i.text), ['decision entry', 'a reason']);
    for (let i = 0; i < 3; i += 1) {
      await again();
      assert.deepEqual(await all(read), texts);
    }
  }, { verifyCmd: 'npm test', terms: ['term one'] });
});

test('a secret over several lines of the block stays in one piece and is not read', async () => {
  await withProject(async ({ repo, read, write, store, ack, slateWrites, again }) => {
    const secret = 'password="Zq1fake more Zq2\n- [x] Zq3 words\nZq4 end"';
    for (const rel of Object.values(FILES)) await write(rel, (await read(rel)).replace(/- .*entry <!-- slate:.*-->/, (line) => `${line}\n- [x] login ${secret}`));
    await ack();
    await slateWrites();
    const first = await all(read);
    for (const [key, text] of Object.entries(first)) assert.ok(after(text).includes(`- [x] login ${secret}\n`), `${key}\n${text}`);
    await again();
    assert.deepEqual(await all(read), first);
    const now = readRepoDocsSync(repo);
    assert.doesNotMatch(JSON.stringify([now.doc, now.rules, store.getSnapshot(PID)]), /Zq\d|words|more|end"/);
  });
});

test('a block without anything of the user gets no text below it', async () => {
  await withProject(async ({ read, slateWrites, again }) => {
    await slateWrites();
    await again();
    for (const rel of Object.values(FILES)) assert.equal(after(await read(rel)), '\n', rel);
  });
});
