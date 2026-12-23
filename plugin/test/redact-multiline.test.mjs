// SPEC §5.6: secrets that run over more than one line (quoted values, YAML block scalars), what
// must stay untouched around them, the paths that flatten text, and the cost on long text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { redactSecrets } from '../src/redact.js';
import { summarizeOutput } from '../src/evidence.js';
import { firstSentence } from '../src/state-machine.js';
import { normalizeFoldLanded } from '../src/interop.js';
import { planLedgerOps, validateLedgerOps } from '../src/ledger/auto-ledger.js';

const same = (text) => [text, text];

const QUOTED = {
  'double quotes': ['a password="aaa\nbbb" b', 'a password="[REDACTED]" b'],
  'single quotes': ["a password='aaa\nbbb' b", "a password='[REDACTED]' b"],
  'value on its own lines': ['password="\naaa\n"\nnext', 'password="[REDACTED]"\nnext'],
  'escaped quote inside': ['password="aa\\"a\nbbb\\" ccc" b', 'password="[REDACTED]" b'],
  'quoted key': ['{ "api_key": "aaa\nbbb", "user": "bob" }', '{ "api_key": "[REDACTED]", "user": "bob" }'],
  'quoted key, single': ["{'secret': 'aaa\nbbb'}", "{'secret': '[REDACTED]'}"],
  CRLF: ['token = "aaa\r\nbbb"\r\nnext', 'token = "[REDACTED]"\r\nnext'],
  'value on the line below': ['"password":\n  "aaa\n  bbb"\nnext', '"password":\n  "[REDACTED]"\nnext'],
  'text right after the quote': ['password="aaa\nbbb"帮我看看', 'password="[REDACTED]"帮我看看'],
  'other quotes later on the line': ['password="aaa\nbbb" and "hello"', 'password="[REDACTED]" and "hello"'],
  'apostrophe in a single-quoted value': ["password='aaa\nisn't it' b", "password='[REDACTED]' b"],
  'two in a row': ['password="a1\na2"\ntoken="b1\nb2"\nend', 'password="[REDACTED]"\ntoken="[REDACTED]"\nend'],
  'partly redacted already': ['password="[REDACTED]\nbbb"', 'password="[REDACTED]"'],
};

const YAML = {
  literal: ['password: |\n  aaa\n  bbb\nuser: bob', 'password: [REDACTED]\nuser: bob'],
  folded: ['password: >\n  aaa\nuser: bob', 'password: [REDACTED]\nuser: bob'],
  'at the end': ['password: |\n  aaa', 'password: [REDACTED]'],
  'only this package knows the word': ['token: |\n  aaa\nuser: bob', 'token: [REDACTED]\nuser: bob'],
  comment: ['password: |  # rotate me\n  aaa\nuser: bob', 'password: [REDACTED] # rotate me\nuser: bob'],
  'blank line inside': ['password: |\n  aaa\n\n  bbb\n\nuser: bob', 'password: [REDACTED]\n\nuser: bob'],
  'indented key': ['db:\n  password: |\n    aaa\n  user: bob', 'db:\n  password: [REDACTED]\n  user: bob'],
  'list item': ['- password: |\n    aaa\n  user: bob\n- user: x', '- password: [REDACTED]\n  user: bob\n- user: x'],
  'quoted key': ['"password": |\n  aaa\nuser: bob', '"password": [REDACTED]\nuser: bob'],
  'prefixed key': ['MYSQL_ROOT_PASSWORD: |\n  aaa\nuser: bob', 'MYSQL_ROOT_PASSWORD: [REDACTED]\nuser: bob'],
  CRLF: ['password: |\r\n  aaa\r\n  bbb\r\nuser: bob\r\n', 'password: [REDACTED]\r\nuser: bob\r\n'],
  'after words on the line': ['看下 password: |\n  aaa\n正文', '看下 password: [REDACTED]\n正文'],
  'body after a blank line': ['password: |\n  aaa\n\n后面的正文\n  缩进的正文', 'password: [REDACTED]\n\n后面的正文\n  缩进的正文'],
};
for (const ind of ['|-', '|+', '>-', '>+', '|2', '|2-', '|-2', '>2+']) {
  YAML[`indicator ${ind}`] = [`password: ${ind}\n  aaa\nuser: bob`, 'password: [REDACTED]\nuser: bob'];
}

const UNTOUCHED = {
  'unclosed quote': same('password="aaa\nprose goes on\nand on'),
  'unclosed quote, then a quoted word': same('password="aaa\nthen he said "hello" to me\nand left'),
  'unclosed quote, then CJK quotes': same('password="aaa\n他说"你好"然后走了'),
  'unclosed quote, then another key': same('password="aaa\nuser="bob"\nprose'),
  'unclosed quote, then a paragraph': same('password="aaa\n\nnew paragraph 5" wide'),
  'unclosed single quote, then an apostrophe': same("password='aaa\nwe don't know\nthe rest"),
  'the word, quotes some lines later': same('about the password, see:\nbelow\n\n"a quoted\nsentence"\nend'),
  'the word and a colon, a quote after a blank line': same('about the password:\n\n"a quoted\nsentence"\nend'),
  'the word without a separator': same('the password\n"a quoted\nsentence"'),
  'a longer word': same('passwordless="aaa\nbbb"'),
  'other keys': same('note: |\n  aaa\n  bbb\nuser: bob'),
  'plain lines': same('first line\n  second "line"\n\n\tthird | line\r\nlast > one\n'),
};

test('quoted secrets over several lines are redacted, the text around them stays', () => {
  for (const [name, [input, want]] of Object.entries(QUOTED)) assert.equal(redactSecrets(input), want, name);
});

test('YAML block secrets go up to the end of their indentation, and no further', () => {
  for (const [name, [input, want]] of Object.entries(YAML)) assert.equal(redactSecrets(input), want, name);
});

test('a YAML indicator without a block below it takes nothing with it', () => {
  assert.equal(redactSecrets('token: |\nuser: bob'), 'token: |\nuser: bob');
  assert.equal(redactSecrets('- token: |\n  user: bob'), '- token: |\n  user: bob');
  assert.match(redactSecrets('password: |\nuser: bob'), /\nuser: bob$/);
});

test('unclosed quotes, prose and other keys are left alone', () => {
  for (const [name, [input, want]] of Object.entries(UNTOUCHED)) assert.equal(redactSecrets(input), want, name);
});

test('a quoted value past the limits is left as it was, not half redacted', () => {
  const lines = `password="${'aaa\n'.repeat(80)}"`;
  const chars = `password="aaa\n${'b'.repeat(5000)}"`;
  assert.equal(redactSecrets(lines), lines);
  assert.equal(redactSecrets(chars), chars);
  assert.equal(redactSecrets(`password="${'aaa\n'.repeat(60)}" b`), 'password="[REDACTED]" b');
});

test('redacting twice changes nothing more', () => {
  for (const [name, [input]] of Object.entries({ ...QUOTED, ...YAML, ...UNTOUCHED })) {
    const once = redactSecrets(input);
    assert.equal(redactSecrets(once), once, name);
  }
});

test('cost grows with the length of the text, not with its square', () => {
  const inputs = (n) => ({
    'plain lines': 'a plain line of some text, "quoted" here\n'.repeat(n / 40),
    'unclosed quotes': 'password="aaa\n'.repeat(n / 14),
    'unclosed quotes, both kinds': 'password="aaa\npassword=\'bbb\n'.repeat(n / 28),
    'one unclosed quote per paragraph': `password="${'aaa bbb\n'.repeat(30)}\n`.repeat(n / 250),
    'keywords': 'password:\n'.repeat(n / 10),
    'keywords on one line': 'password: '.repeat(n / 10),
    'empty blocks': 'token: |\n'.repeat(n / 9),
    'one long block': `token: |\n${'  aaa bbb\n'.repeat(n / 10)}`,
    'deep indentation': `token: |\n${`${' '.repeat(2000)}a\n`.repeat(n / 2002)}`,
    'blank lines after a block': `token: |\n  a${'\n'.repeat(n)}x`,
    'spaces after keywords': `password${' '.repeat(n)}x`,
  });
  const cost = (text) => {
    let best = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const t = process.hrtime.bigint();
      redactSecrets(text);
      best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6);
    }
    return best;
  };
  const small = inputs(125_000);
  const big = inputs(1_000_000);
  for (const name of Object.keys(big)) {
    // 8 times the text: 64 times the time would be quadratic. Short times are noise.
    const limit = Math.max(1500, cost(small[name]) * 40);
    const ms = cost(big[name]);
    assert.ok(ms < limit, `${name}: ${ms.toFixed(0)} ms, limit ${limit.toFixed(0)} ms`);
  }
});

const SHAPES = { quoted: 'password="Zq8kfake\nZq8kmore"', yaml: 'password: |\n  Zq8kfake\n  Zq8kmore' };

test('paths that flatten or cut text redact it first', async () => {
  for (const [shape, secret] of Object.entries(SHAPES)) {
    const text = `先记一下 ${secret}\ndone`;
    assert.doesNotMatch(firstSentence(text), /Zq8k/, `${shape}: progress sentence`);
    assert.doesNotMatch(firstSentence(`${secret.replace('fake', 'fake. ')}`), /Zq8k/, `${shape}: cut at a sentence`);
    assert.doesNotMatch(summarizeOutput(`${text}\n${'line of output\n'.repeat(80)}`), /Zq8k/, `${shape}: output summary, start`);
    assert.doesNotMatch(summarizeOutput(`a\nb\n${secret}\n${'line of output\n'.repeat(80)}`), /Zq8k/, `${shape}: output summary, across the gap`);
    assert.doesNotMatch(JSON.stringify(normalizeFoldLanded({ sessionId: 's', foldId: 'f', topic: `x\n  ${secret.replaceAll('\n', '\n  ')}` })), /Zq8k/, `${shape}: fold topic`);
    for (const op of ['add_todo', 'add_memory']) {
      assert.doesNotMatch(JSON.stringify(validateLedgerOps([{ op, text }])), /Zq8k/, `${shape}: ${op}`);
    }
    const plan = await planLedgerOps({ text: `记得改 ${secret}`, useModel: false });
    assert.equal(plan.ops.length, 1);
    assert.doesNotMatch(JSON.stringify(plan), /Zq8k/, `${shape}: keyword plan`);
  }
});

test('nothing of a multi-line secret reaches the disk: message cache, todos, folds', async () => {
  const filesIn = (d) => (existsSync(d) ? readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? filesIn(join(d, n)) : [join(d, n)])) : []);
  for (const [shape, secret] of Object.entries(SHAPES)) {
    const root = mkdtempSync(join(tmpdir(), 'dsh-slate-redact-lines-'));
    const home = join(root, 'dsh-home');
    const repo = join(root, 'orders');
    mkdirSync(repo);
    const engine = createSlateEngine({ get: () => undefined, on: () => () => {}, emit() {} }, { dshHome: home, getSettings: () => ({ ...DEFAULT_SETTINGS }), setTimer: () => null });
    const stored = (name) => filesIn(home).filter((f) => f.includes(name)).map((f) => readFileSync(f, 'utf8')).join('\n');
    const until = async (name, mark) => {
      for (let i = 0; i < 200 && !stored(name).includes(mark); i += 1) await new Promise((r) => setTimeout(r, 20));
      assert.ok(stored(name).includes(mark), `${shape}: ${name} was written`);
    };
    try {
      await engine.managedStore.preloadAll();
      const { projectId } = await engine.identity.resolveCwd(repo, { sessionId: 's1' });
      await engine.managedStore.ensureProject(projectId, { name: 'orders', repoRoot: repo });
      Object.assign(engine.index.ensure('s1'), { projectId, cwd: repo, live: true, turn: 1 });
      engine.tracker.handleEvent({ id: 's1', cwd: repo }, { type: 'user/message', id: 'm1', seq: 1, time: Date.now(), data: { source: { kind: 'user' }, content: [{ type: 'text', text: `cachemark ${secret}\ntail` }] } });
      await engine.endpoints.addLedgerTodo({ projectId, text: `todomark ${secret}\ntail` });
      await engine.handleFoldLandedM3({ sessionId: 's1', foldId: 'f1', tier: 1, topic: 'Paging', summary: `foldmark ${secret}\ntail`, auto: false, archiveRef: 'strata://archive/s1/f1', createdAt: new Date().toISOString() });
      await until('user-messages', 'cachemark');
      await until('todos.json', 'todomark');
      await until('folds.json', 'foldmark');
      const leaked = filesIn(home).filter((f) => /Zq8k/.test(readFileSync(f, 'utf8')));
      assert.deepEqual(leaked, [], shape);
    } finally {
      engine.dispose();
      await new Promise((r) => setTimeout(r, 50));
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }
});
