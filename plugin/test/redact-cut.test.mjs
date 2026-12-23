// SPEC §5.6: every entry that cuts a text redacts it first, and a text that arrives already cut
// shows nothing of the secret it was cut in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { createWriteTools } from '../src/docs/write-tools.js';
import { readStrataArchive } from '../src/interop.js';
import { readLegacyRecord, selectLegacyGoal } from '../src/legacy.js';
import * as redact from '../src/redact.js';

const { redactSecrets, redactCutEnd = (x) => x } = redact;

const filesIn = (d) => (existsSync(d) ? readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? filesIn(join(d, n)) : [join(d, n)])) : []);
const SECRETS = {
  quoted: 'password="Zq8kfake Zq8kmore"',
  lines: 'password="Zq8kfake\nZq8kmore"',
  url: 'https://bob:Zq8kfake1more@db.example/x',
  token: `ghp_${'Zq8kfake1'.repeat(3)}`,
};
/** `secret` in a text of plain words, starting `before` characters ahead of the cut at `limit`. */
const across = (head, limit, before, secret) => {
  const room = Math.max(head.length + 1, limit - before);
  return `${`${head} ${'word '.repeat(300)}`.slice(0, room - 1)} ${secret} end`;
};

async function withEngine(fn) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-slate-redact-cut-')));
  const home = join(root, 'dsh-home');
  const repo = join(root, 'orders');
  mkdirSync(repo);
  const prompts = [];
  const services = {
    typertGateway: { invoke: async (req) => { prompts.push(JSON.stringify(req)); return req.method === 'create' ? { sessionId: 'sess-new' } : {}; } },
    workspaceRegistry: { list: () => [] },
  };
  const engine = createSlateEngine({ get: (name) => services[name], on: () => () => {}, emit() {} }, { dshHome: home, getSettings: () => ({ ...DEFAULT_SETTINGS }), archiveWatchMs: 0 });
  try {
    await engine.managedStore.preloadAll();
    const { projectId } = await engine.identity.resolveCwd(repo, { sessionId: 's1' });
    await engine.managedStore.ensureProject(projectId, { name: 'orders', repoRoot: repo });
    Object.assign(engine.index.ensure('s1'), { projectId, cwd: repo, live: true, turn: 1 });
    await fn({ engine, projectId, home, repo, prompts, stored: () => filesIn(root).map((f) => readFileSync(f, 'utf8')).join('\n') });
  } finally {
    engine.dispose();
    await new Promise((r) => setTimeout(r, 50));
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

const fold = (n, over) => ({ sessionId: 's1', foldId: `f${n}`, tier: 1, topic: 'Paging', summary: 'ok', auto: false, archiveRef: `strata://archive/s1/f${n}`, createdAt: new Date().toISOString(), ...over });
/** Entry → the length its text is cut at, and the call a user or an agent makes. */
const ENTRIES = {
  todo: [[240, 300], (e, text) => e.engine.endpoints.addLedgerTodo({ projectId: e.projectId, text })],
  memory: [[300], (e, text) => e.engine.endpoints.addLedgerMemory({ projectId: e.projectId, text })],
  rule: [[240], (e, text) => e.engine.endpoints.addManualRule({ projectId: e.projectId, text })],
  'fold topic': [[60, 120], (e, topic, n) => e.engine.handleFoldLandedM3(fold(n, { topic }))],
  'fold summary': [[600], (e, summary, n) => e.engine.handleFoldLandedM3(fold(n, { summary }))],
  'fold bullet': [[160, 200], (e, text, n) => e.engine.handleFoldLandedM3(fold(n, { bullets: [text] }))],
  'automatic fold': [[160, 600], (e, text, n) => e.engine.handleFoldLandedM3(fold(n, { auto: true, topic: 'Folded 3 messages', summary: `[user] ${text}` }))],
  'chat line': [[80, 120, 160], (e, text, n) => e.engine.tracker.handleEvent({ id: 's1', cwd: e.repo }, { type: 'user/message', id: `m${n}`, seq: n, time: Date.now(), data: { source: { kind: 'user' }, content: [{ type: 'text', text: `记得改 ${text}` }] } })],
};

for (const [entry, [limits, call]] of Object.entries(ENTRIES)) {
  test(`secret across the cut: ${entry}`, async () => {
    await withEngine(async (e) => {
      let n = 0;
      const answers = [];
      for (const limit of limits) {
        for (const secret of Object.values(SECRETS)) {
          for (const before of [secret.length - 1, 24, 18, 12]) answers.push(await call(e, across(`mark${entry.replaceAll(' ', '')}`, limit, before, secret), n += 1));
        }
      }
      const mark = `mark${entry.replaceAll(' ', '')}`;
      for (let i = 0; i < 100 && !e.stored().includes(mark); i += 1) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(e.stored().includes(mark), 'the text was stored');
      assert.doesNotMatch(e.stored(), /Zq8k/, 'on disk');
      assert.doesNotMatch(JSON.stringify([answers, e.engine.managedStore.getSnapshot(e.projectId)]), /Zq8k/, 'on the page');
      if (entry.includes('fold')) {
        for (let i = 1; i <= n; i += 1) assert.doesNotMatch(JSON.stringify(await e.engine.endpoints.readStrataFoldDetail({ projectId: e.projectId, foldId: `f${i}` })), /Zq8k/);
      }
    });
  });
}

/** Strata's own archive service: it cuts at `maxChars`, says so, and knows fewer secrets. */
const strata = (text) => ({
  version: 1, compat: 1,
  exists: () => ({ ok: true, status: 'available' }),
  get: (_s, _a, { maxChars }) => (text.length <= maxChars
    ? { ok: true, status: 'available', text, truncated: false }
    : { ok: true, status: 'available', text: `${text.slice(0, maxChars)}\n… [truncated]`, truncated: true }),
});
const CUT_SECRETS = {
  ...SECRETS,
  'key block': `-----BEGIN PRIVATE KEY-----\n${'Zq8kfakeZq8kfakeZq8kfakeZq8kfake\n'.repeat(6)}-----END PRIVATE KEY-----`,
  'Chinese key': '密码：“Zq8kfake Zq8kmore Zq8klast”',
  bearer: 'x Bearer Zq8kfake1Zq8kfake2',
};

test('an archive Strata has cut shows nothing of the secret at its end', async () => {
  for (const [shape, secret] of Object.entries(CUT_SECRETS)) {
    // Up to the first letter of the value: what is left of the value is what must not be seen.
    for (let kept = secret.indexOf('Zq8k') + 1; kept < secret.length; kept += 1) {
      const text = across('archivemark', 1000, kept, secret);
      const ctx = { get: (name) => (name === 'strataArchive' ? strata(text) : undefined) };
      const got = await readStrataArchive(ctx, 'strata://archive/s1/f1', { maxChars: 1000 });
      assert.equal(got.ok, true);
      assert.equal(got.partial, true);
      assert.match(got.content, /archivemark/);
      assert.doesNotMatch(got.content, /Zq/, `${shape}, ${kept} characters kept`);
    }
  }
});

test('redactCutEnd: only an open secret at the end goes', () => {
  for (const text of ['see http://localhost:3000', 'ends in "an open quote', 'password="[REDACTED]" and then "more', 'a -----BEGIN CERTIFICATE----- MIIB', 'token: string', '密码：必填']) {
    assert.equal(redactSecrets(redactCutEnd(text)), text);
  }
  assert.equal(redactCutEnd('a password="Zq1 Zq2\nZq3'), 'a password="[REDACTED]');
});

test('a key block with no end: its lines go, the text after them stays', () => {
  const body = 'Zq8kfakeZq8kfakeZq8kfakeZq8kfake';
  assert.equal(redactSecrets(`a\n-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,Zq8k\n\n${body}\n${body}\nZq8k==\nthen this`), 'a\n[REDACTED]\nthen this');
  assert.equal(redactSecrets(`"-----BEGIN PRIVATE KEY-----\\n${body}\\n${body}" x`), '"[REDACTED]" x');
  const words = 'a file that starts with -----BEGIN PRIVATE KEY----- is a key\nand this is text';
  assert.equal(redactSecrets(words), words);
});

test('a key block with no end: linear', () => {
  for (const unit of ['-----BEGIN PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\nZq8kfakeZq8kfakeZq8k\n', '-----BEGIN PRIVATE KEY-----\n+ + ']) {
    const started = performance.now();
    redactSecrets(unit.repeat(Math.ceil(500_000 / unit.length)));
    assert.ok(performance.now() - started < 5000, JSON.stringify(unit));
  }
});

const LEGACY = (goal, criterion) => readLegacyRecord({ schemaVersion: 1, workspacePath: '/w/a', goal, acceptanceCriteria: [criterion], updatedAt: '2026-11-01T00:00:00Z' });

test('the goal taken over from 0.1 is redacted before it is cut', () => {
  for (const [shape, secret] of Object.entries(SECRETS)) {
    for (const before of [secret.length - 1, 24, 18, 12]) {
      const text = across('goalmark', 120, before, secret);
      const goal = selectLegacyGoal([{ key: 'a', project: LEGACY(text, text) }]);
      assert.match(goal.text, /goalmark/);
      assert.doesNotMatch(JSON.stringify(goal), /Zq8k/, `${shape}, ${before}`);
    }
  }
});

test('a goal an earlier version stored cut does not reach a new session', async () => {
  await withEngine(async ({ engine, projectId, prompts }) => {
    const cut = 'goalmark password="Zq8kfake Zq8kmore';
    engine.projects.set(projectId, { ...(engine.projects.get(projectId) || { projectId }), goal: { text: cut, criteria: [cut], source: 'legacy', updatedAt: '2026-11-01T00:00:00Z' } });
    await engine.endpoints.dispatchSession({ projectId, brief: 'go on' });
    assert.match(prompts.join('\n'), /goalmark/);
    assert.doesNotMatch(prompts.join('\n'), /Zq8k/);
  });
});

test('secret across the cut: what an agent records', async () => {
  await withEngine(async ({ engine, projectId, repo, stored }) => {
    const deps = { managedStore: engine.managedStore, userMessageCache: { has: () => true, isRecentUserQuote: () => true }, identity: engine.identity, index: engine.index, getSettings: () => ({ ...DEFAULT_SETTINGS }), now: Date.now };
    const tool = createWriteTools(deps).find((t) => t.name === 'slate_record');
    const answers = [];
    for (const limit of [200, 300, 400]) {
      for (const secret of Object.values(SECRETS)) {
        for (const before of [secret.length - 1, 24, 12]) {
          const text = across(`mark${answers.length}`, limit, before, secret);
          answers.push(await tool.execute({ text, evidence: text, completed: false }, { agent: { id: 's1', session: { id: 's1', cwd: repo } } }));
        }
      }
    }
    assert.match(stored(), /mark0/, answers[0]);
    assert.doesNotMatch(stored(), /Zq8k/);
    assert.doesNotMatch(JSON.stringify([answers, engine.managedStore.getSnapshot(projectId)]), /Zq8k/);
  });
});
