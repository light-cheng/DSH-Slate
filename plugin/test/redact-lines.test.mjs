// Text that is read line by line: secrets over several lines go before the split, positions stay,
// and what Slate writes back keeps the user's own words (SPEC §5.6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChecklist, createChecklistService, checklistSnapshot } from '../src/checklist.js';
import { readRepoDocsSync, syncRepoMarkdownFiles, buildRepoInitPreview, SLATE_CONFIG_REL } from '../src/docs/repo-docs.js';
import { createManagedDocStore } from '../src/docs/managed-store.js';
import { redactLines } from '../src/redact-lines.js';

const KEY = ['-----BEGIN PRIVATE KEY-----', '- Zq1fakefakefake', '- [ ] Zq2fakefakefake', '-----END PRIVATE KEY-----'];

async function withRepo(files, fn) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'slate-lines-')));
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

test('redactLines: one entry per line, each at its place', () => {
  assert.deepEqual(redactLines('a\nb\r\nc'), ['a', 'b', 'c']);
  assert.deepEqual(redactLines('a\npassword: Zq1fake\nc'), ['a', 'password: [REDACTED]', 'c']);
  assert.deepEqual(
    redactLines(['a', 'password="Zq1', 'Zq2', 'Zq3" then', 'b', 'token: |', '  Zq4', '', '  Zq5', 'c', ...KEY, 'd'].join('\n')),
    ['a', 'password="[REDACTED]', '[REDACTED]', '[REDACTED]" then', 'b', 'token: [REDACTED]', '[REDACTED]', '[REDACTED]', '[REDACTED]', 'c',
      '[REDACTED]', '[REDACTED]', '[REDACTED]', '[REDACTED]', 'd'],
  );
});

test('redactLines: random texts keep their number of lines and show no part of a secret', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const blocks = [
    () => ['- [ ] same'], () => [''], () => ['## h'], () => ['same', 'same'], () => ['password="Zq1', '', 'Zq2"'], () => ['密码: |', '  Zq1', '  Zq2'],
    () => ['a password: "Zq1', 'Zq2" b'], () => KEY, () => ['token=Zq1fakefake9'], () => ['- x: 密码：', 'Zq1fake9'], () => ['same'],
  ];
  for (let i = 0; i < 3000; i += 1) {
    const lines = Array.from({ length: 2 + rnd(10) }, () => blocks[rnd(blocks.length)]()).flat();
    const out = redactLines(lines.join('\n'));
    assert.equal(out.length, lines.length, lines.join('\n'));
    assert.doesNotMatch(out.join('\n'), /Zq\d/, lines.join('\n'));
    lines.forEach((line, n) => { if (line === '- [ ] same' || line === '## h') assert.equal(out[n], line, `${n}: ${lines.join('\n')}`); });
  }
});

test('checklist: a secret over several lines is not shown, boxes keep their number', async () => {
  const text = ['- [x] first', ...KEY, '- [ ] set password="Zq3', '- [ ] Zq4fake"', '- [ ] last'].join('\n');
  const { items } = parseChecklist(text);
  assert.deepEqual(items.map((i) => [i.index, i.done]), [[1, true], [2, false], [3, false], [4, false], [5, false]]);
  assert.deepEqual([items[0].text, items[4].text], ['first', 'last']);
  assert.doesNotMatch(JSON.stringify(items), /Zq\d/);
  await withRepo({ 'PROGRESS.md': text }, async ({ repo }) => {
    const svc = createChecklistService();
    await svc.refresh('p1', { roots: [repo] });
    const snap = checklistSnapshot(svc.get('p1'));
    assert.equal(snap.total, 5);
    assert.doesNotMatch(JSON.stringify(snap), /Zq\d/);
  });
});

test('repository docs: a secret over several lines is in no item, rule or term', async () => {
  const body = ['# T', '- first', ...KEY, '- login password="Zq3', '- Zq4fake"', '- last'].join('\n');
  const rules = ['# R', '- [x] first', ...KEY.map((l) => l.replace(/^- (?=Zq1)/, '- [x] ')), '- [x] last'].join('\n');
  await withRepo({
    'docs/.slate.json': CONFIG, 'docs/SPEC.md': body, 'docs/CONTEXT.md': `${body}\n## Glossary Tags\n${KEY.join('\n')}\n- term\n`,
    'docs/adr/ADR-1.md': body, 'docs/RULES.md': rules, 'docs/PROGRESS.md': `<!-- slate:managed:start -->\n${body}\n<!-- slate:managed:end -->\n`,
  }, async ({ repo }) => {
    const r = readRepoDocsSync(repo);
    assert.doesNotMatch(JSON.stringify([r.doc, r.rules]), /Zq\d/);
    for (const key of ['spec', 'context', 'decision']) {
      const texts = r.doc[key].map((i) => i.text);
      assert.ok(texts.includes('first') && texts.includes('last'), `${key}: ${texts}`);
    }
    assert.deepEqual(r.doc.contextMeta.terms.at(-1), 'term');
    assert.ok(r.rules.some((x) => x.text === 'last'));
  });
});

test('writing docs back changes no line of the user, also one with a secret', async () => {
  const own = '# Mine\n\npassword="Zq1\nZq2"\n\n- [x] my rule with token=Zq3fake9 in it';
  await withRepo({ 'docs/.slate.json': CONFIG }, async ({ repo, read }) => {
    // The markers come from what Slate writes itself.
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
    const pid = 'p_lines_0002';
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

test('a plain rule with a secret near it can still be taken out', async () => {
  const text = `# R\n\n- [x] keep password="Zq1\n- [x] Zq2"\n- [x] use token=Zq3fake9 here\n- [x] plain\n`;
  await withRepo({ 'docs/.slate.json': CONFIG, 'docs/RULES.md': text }, async ({ repo, read }) => {
    const { rules, doc } = readRepoDocsSync(repo);
    const target = rules.find((r) => r.text.startsWith('use token'));
    await syncRepoMarkdownFiles({ repoRoot: repo, doc, rules: [], sections: ['rules'], removePlainRuleTexts: [target.text] });
    const after = await read('docs/RULES.md');
    assert.ok(after.startsWith('# R\n\n- [x] keep password="Zq1\n- [x] Zq2"\n- [x] plain\n'), after);
  });
});

test('init preview: the page gets no secret, the draft keeps the file as it is', async () => {
  const own = `# Spec\n\n${KEY.join('\n')}\n\n- login password="Zq3\n- Zq4fake"\n`;
  await withRepo({ 'docs/SPEC.md': own }, async ({ base, repo }) => {
    const raw = await buildRepoInitPreview({ repoRoot: repo });
    assert.ok(raw.drafts.specMd.startsWith(own.trimEnd()), 'the file keeps its words');
    assert.doesNotMatch(JSON.stringify(raw.sections), /Zq\d/);
    const store = createManagedDocStore({ dshHome: join(base, 'dsh') });
    const shown = await store.previewRepoDocsInit?.('p_lines_0001', { repoRoot: repo });
    if (shown) assert.doesNotMatch(JSON.stringify(shown), /Zq\d/);
  });
  assert.equal(SLATE_CONFIG_REL, 'docs/.slate.json');
});
