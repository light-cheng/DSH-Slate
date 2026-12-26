// Writing repository docs back keeps the user's own words when Slate has not changed the entry
// (secrets, over-length lines, colliding bullets, notes, open questions, and init preview).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRepoInitPreview, readRepoDocsSync, SLATE_CONFIG_REL, syncRepoMarkdownFiles } from '../src/docs/repo-docs.js';
import { createManagedDocStore } from '../src/docs/managed-store.js';

async function withRepo(files, fn) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'slate-preserve-')));
  try {
    const repo = join(base, 'repo');
    await mkdir(join(repo, 'docs', 'adr'), { recursive: true });
    for (const [rel, text] of Object.entries(files)) await writeFile(join(repo, rel), text, 'utf8');
    await fn({ base, repo, read: (rel) => readFile(join(repo, rel), 'utf8') });
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const CONFIG = `${JSON.stringify({
  version: 1,
  paths: { spec: 'docs/SPEC.md', context: 'docs/CONTEXT.md', decision: 'docs/adr', progress: 'docs/PROGRESS.md', rules: 'docs/RULES.md' },
})}\n`;

test('writing docs back changes no line of the user, also one with a secret', async () => {
  const own = '# Mine\n\npassword="Zq1\nZq2"\n\n- [x] my rule with token=Zq3fake9 in it';
  await withRepo({ 'docs/.slate.json': CONFIG }, async ({ repo, read }) => {
    const seed = readRepoDocsSync(repo);
    const doc = { ...seed.doc, spec: [{ id: 's1', text: 'MARK ONE', source: 'user', status: 'active', createdAt: 1, updatedAt: 1 }], contextMeta: { verifyCmd: 'VERIFY', terms: ['TERM'] } };
    const rules = [{ id: 'r1', text: 'RULE ONE', active: true, source: 'manual', createdAt: 1, updatedAt: 1 }];
    assert.equal((await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules })).ok, true);
    const edit = async (rel, from, to) => writeFile(join(repo, rel), `${own}\n\n${(await read(rel)).replace(from, () => to)}`, 'utf8');
    await edit('docs/SPEC.md', 'MARK ONE', 'log in with password=Zq4fake9 first');
    await edit('docs/CONTEXT.md', /VERIFY/, 'npm test --token=Zq5fake9');
    await edit('docs/RULES.md', 'RULE ONE', 'use api_key=Zq6fake9 only here');
    const before = { spec: await read('docs/SPEC.md'), context: await read('docs/CONTEXT.md'), rules: await read('docs/RULES.md') };

    const now = readRepoDocsSync(repo);
    assert.doesNotMatch(JSON.stringify([now.doc, now.rules]), /Zq\d/);
    assert.equal((await syncRepoMarkdownFiles({ repoRoot: repo, doc: { ...now.doc, spec: now.doc.spec.filter((i) => i.id === 's1') }, rules: now.rules.filter((r) => r.id === 'r1') })).ok, true);
    assert.equal(await read('docs/SPEC.md'), before.spec);
    assert.equal(await read('docs/RULES.md'), before.rules);
    assert.ok((await read('docs/CONTEXT.md')).includes('npm test --token=Zq5fake9'));
    assert.ok((await read('docs/CONTEXT.md')).startsWith(own));

    // A changed item is written as it is now.
    const changed = now.doc.spec.map((i) => (i.id === 's1' ? { ...i, text: 'new words' } : i)).filter((i) => i.id === 's1');
    await syncRepoMarkdownFiles({ repoRoot: repo, doc: { ...now.doc, spec: changed }, rules: now.rules, sections: ['spec'] });
    assert.match(await read('docs/SPEC.md'), /- new words <!-- slate:item id=s1 /);
    assert.doesNotMatch(await read('docs/SPEC.md'), /Zq4/);
  });
});

test('through the store: entries over the limits, terms, notes and questions of the user are written back whole', async () => {
  const long = (mark, n) => `${mark} ${'words '.repeat(n)}end${mark}`;
  await withRepo({ 'docs/.slate.json': CONFIG }, async ({ base, repo, read }) => {
    const seed = readRepoDocsSync(repo);
    const rules = [{ id: 'r1', text: 'RULE ONE', active: true, source: 'manual', createdAt: 1, updatedAt: 1 }];
    const doc = { ...seed.doc, spec: [{ id: 's1', text: 'MARK ONE', source: 'user', status: 'active', createdAt: 1, updatedAt: 1 }], contextMeta: { verifyCmd: 'VERIFY', terms: ['TERM'], notes: 'NOTES' } };
    assert.equal((await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules, openQuestions: ['QUESTION'] })).ok, true);
    const store = createManagedDocStore({ dshHome: join(base, 'dsh') });
    const pid = 'p_preserve_0002';
    await store.ensureProject(pid, { name: 'repo', repoRoot: repo });
    await store.acknowledgeExternalEdits(pid, { repoRoot: repo });

    const edit = async (rel, pairs) => {
      let text = await read(rel);
      for (const [from, to] of pairs) {
        assert.ok(text.includes(from), `${rel} has ${from}`);
        text = text.replace(from, () => to);
      }
      await writeFile(join(repo, rel), text, 'utf8');
    };
    await edit('docs/SPEC.md', [['MARK ONE', long('item', 120)], ['- QUESTION', `- ${long('question', 90)}\n- with password=Zq1fake9`]]);
    await edit('docs/CONTEXT.md', [['VERIFY', long('verify', 50)], ['- TERM', `- ${long('term', 30)}1\n- ${long('term', 30)}2\n- token=Zq2fake9\n- token=Zq3fake9`], ['NOTES', `${long('note', 90)}\n\nsecond line, password=Zq4fake9\n\n- a list ${long('entry', 90)}\n\n\`\`\`sh\n## not a heading\n\`\`\``]]);
    await edit('docs/RULES.md', [['RULE ONE', long('rule', 80)]]);
    const before = { spec: await read('docs/SPEC.md'), context: await read('docs/CONTEXT.md'), rules: await read('docs/RULES.md') };

    assert.equal((await store.acknowledgeExternalEdits(pid, { repoRoot: repo })).ok, true);
    await store.addRule(pid, { id: 'r2', text: 'one more rule', active: true, source: 'manual' });
    const at = Date.now();
    await store.mutateDoc(pid, (d) => {
      for (const sec of ['spec', 'context']) d[sec].push({ id: `${sec}2`, text: `one more ${sec}`, source: 'user', status: 'active', createdAt: at, updatedAt: at });
      return d;
    }, { targetPath: 'doc', repoRoot: repo });
    const without = (text) => text.split('\n').filter((line) => !line.includes('one more ') && !/^_No .*yet\._$/.test(line)).join('\n');
    for (const [key, rel] of [['spec', 'docs/SPEC.md'], ['context', 'docs/CONTEXT.md'], ['rules', 'docs/RULES.md']]) {
      const after = await read(rel);
      assert.match(after, /one more /, `${rel} was written`);
      assert.equal(without(after), without(before[key]), rel);
    }
    assert.doesNotMatch(JSON.stringify(store.getSnapshot(pid)), /Zq\d/);
  });
});

test('bullets the user adds to the managed block keep their words, also two that are read as the same text', async () => {
  const long = (end) => `${'words '.repeat(100)}${end}`;
  await withRepo({ 'docs/.slate.json': CONFIG }, async ({ repo, read }) => {
    const seed = readRepoDocsSync(repo);
    const one = { source: 'user', status: 'active', createdAt: 1, updatedAt: 1 };
    await syncRepoMarkdownFiles({ repoRoot: repo, doc: { ...seed.doc, spec: [{ id: 's1', text: 'first', ...one }] }, rules: [{ id: 'r1', text: 'first', active: true, source: 'manual', createdAt: 1, updatedAt: 1 }] });
    const added = [long('one'), long('two'), 'log in with password=Zq1fake9', 'log in with password=Zq2fake9'];
    for (const [rel, box] of [['docs/SPEC.md', ''], ['docs/RULES.md', '[x] ']]) {
      const text = await read(rel);
      await writeFile(join(repo, rel), text.replace(/(- .*first <!--.*-->)/, (line) => [line, ...added.map((a) => `- ${box}${a}`)].join('\n')), 'utf8');
    }
    for (let round = 0; round < 3; round += 1) {
      const now = readRepoDocsSync(repo);
      assert.doesNotMatch(JSON.stringify([now.doc, now.rules]), /Zq\d/);
      assert.equal((await syncRepoMarkdownFiles({ repoRoot: repo, doc: now.doc, rules: now.rules })).ok, true);
      for (const rel of ['docs/SPEC.md', 'docs/RULES.md']) {
        const text = await read(rel);
        for (const a of added) assert.equal(text.split(a).length, 2, `${rel}, round ${round}: ${a.slice(-20)}`);
        assert.doesNotMatch(text, /REDACTED/);
      }
    }
    // Deleted in Slate: gone from the file too.
    const now = readRepoDocsSync(repo);
    await syncRepoMarkdownFiles({ repoRoot: repo, doc: { ...now.doc, spec: now.doc.spec.filter((i) => i.id === 's1') }, rules: now.rules });
    assert.doesNotMatch(await read('docs/SPEC.md'), /Zq|words/);
  });
});

test('questions of the user stay when Slate has none left; its own default ones go', async () => {
  await withRepo({ 'docs/.slate.json': CONFIG }, async ({ repo, read }) => {
    const { doc, rules } = readRepoDocsSync(repo);
    const questions = ['Core boundary cases and non-goals remain open until confirmed.'];
    await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules, openQuestions: questions });
    const text = await read('docs/SPEC.md');
    await writeFile(join(repo, 'docs/SPEC.md'), text.replace(`- ${questions[0]}`, `- ${questions[0]}\n- mine?`), 'utf8');
    await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules, openQuestions: questions });
    assert.ok((await read('docs/SPEC.md')).includes(`- ${questions[0]}\n- mine?\n`));
    await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules, openQuestions: [] });
    assert.match(await read('docs/SPEC.md'), /## Open Questions\n\n- mine\?\n/);
    assert.doesNotMatch(await read('docs/SPEC.md'), /Core boundary/);
  });
});

test('init preview: the page gets no secret, the draft keeps the file as it is', async () => {
  const own = '# Spec\n\n- login with password=Zq3fake9\n';
  await withRepo({ 'docs/SPEC.md': own }, async ({ base, repo }) => {
    const raw = await buildRepoInitPreview({ repoRoot: repo });
    assert.ok(raw.drafts.specMd.startsWith(own.trimEnd()), 'the file keeps its words');
    assert.doesNotMatch(JSON.stringify(raw.sections), /Zq\d/);
    const store = createManagedDocStore({ dshHome: join(base, 'dsh') });
    const shown = await store.previewRepoDocsInit?.('p_preserve_0001', { repoRoot: repo });
    if (shown) assert.doesNotMatch(JSON.stringify(shown), /Zq\d/);
  });
  assert.equal(SLATE_CONFIG_REL, 'docs/.slate.json');
});
