// SPEC §5.6: secrets that run over more than one line (quoted values, YAML block scalars), what
// must stay untouched around them, the paths that flatten text, and the cost on long text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import * as redact from '../src/redact.js';
import { summarizeOutput } from '../src/evidence.js';
import { firstSentence } from '../src/state-machine.js';
import { normalizeFoldLanded } from '../src/interop.js';
import { planLedgerOps, validateLedgerOps } from '../src/ledger/auto-ledger.js';

const { redactSecrets } = redact;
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

// `db_password`, `dbPassword`, ...: a prefix before the word, on one line and over several.
const PREFIXED = {
  'after other words': ['看下 mysql_password="aaa" 对吗', '看下 mysql_password="[REDACTED]" 对吗'],
  'escaped quote': ['db_password: "a\\"b" c', 'db_password: "[REDACTED]" c'],
  'several on a line': ['{"db_password":"aaa","user":"bob","apiToken":"bbb"}', '{"db_password":"[REDACTED]","user":"bob","apiToken":"[REDACTED]"}'],
  'env, upper case': ['DB_PASSWORD="aaa"', 'DB_PASSWORD=[REDACTED]'],
  'env, no quotes': ['db_password=aaa b', 'db_password=[REDACTED] b'],
};
for (const [key, sep] of [
  ['db_password', '='], ['db_password', ': '], ['dbPassword', ': '], ['DB_PASSWORD', ': '], ['"db_password"', ': '], ["'db_password'", ':'],
  ['mysql-password', ': '], ['user_token', '='], ['mysqlToken', ': '], ['spring.datasource.password', '='], ['"spring.datasource.password"', ': '],
  ['aws_secret_access_key', ' = '], ['"stripeClientSecret"', ': '], ['x_private_key', ': '], [`"${'long_'.repeat(60)}password"`, ': '],
]) {
  for (const q of ['"', "'"]) {
    const name = `${key.slice(0, 40)}${sep}${q}`;
    PREFIXED[name] = [`a\n${key}${sep}${q}aaa bbb${q} c`, `a\n${key}${sep}${q}[REDACTED]${q} c`];
    PREFIXED[`${name}, lines`] = [`a\n${key}${sep}${q}aaa\nbbb${q} c`, `a\n${key}${sep}${q}[REDACTED]${q} c`];
  }
}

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
  'list item, sibling at the key column only': ['- password: |\n  user: x', '- password: [REDACTED]\n  user: x'],
  'nested list item': ['  - - password: |\n        aaa\n      user: x', '  - - password: [REDACTED]\n      user: x'],
  'blank lines first': ['password: |\n\n  \n  aaa\nuser: bob', 'password: [REDACTED]\nuser: bob'],
  'blank lines first, to the end': ['password: |\n\n  aaa\n', 'password: [REDACTED]\n'],
  'CRLF, blank lines in and after': ['password: |\r\n  aaa\r\n\r\n  bbb\r\n\r\n正文\r\n', 'password: [REDACTED]\r\n\r\n正文\r\n'],
  'mixed line ends stay': ['a\r\npassword: |\n  aaa\r\nb\nc\r\n', 'a\r\npassword: [REDACTED]\r\nb\nc\r\n'],
  'tab indentation': ['password: |\n\taaa\n\tbbb\nuser: bob', 'password: [REDACTED]\nuser: bob'],
  'tab below a key indented with spaces': ['db:\n  password: |\n\taaa\n  user: bob', 'db:\n  password: [REDACTED]\n  user: bob'],
  'tab-indented key': ['\tpassword: |\n\t\taaa\n\tuser: bob', '\tpassword: [REDACTED]\n\tuser: bob'],
  'space before the colon': ['password : |\n  aaa\nuser: bob', 'password : [REDACTED]\nuser: bob'],
  'no space after it': ['password:|\n  aaa\nuser: bob', 'password:[REDACTED]\nuser: bob'],
  'equals sign': ['password = |\n  aaa\nuser: bob', 'password = [REDACTED]\nuser: bob'],
  'indicator on the next line': ['password:\n  |\n  aaa\nuser: bob', 'password:\n  [REDACTED]\nuser: bob'],
  'tag and anchor': ['password: !!str &pw |\n  aaa\nuser: bob', 'password: [REDACTED]\nuser: bob'],
  'Chinese key': ['密码：|\n  aaa\n用户: bob', '密码：[REDACTED]\n用户: bob'],
  'Chinese key, plain colon': ['口令: |\n  aaa\n用户: bob', '口令: [REDACTED]\n用户: bob'],
  'two blocks': ['password: |\n  aaa\ntoken: >\n  bbb\nend', 'password: [REDACTED]\ntoken: [REDACTED]\nend'],
  'body after a blank line': ['password: |\n  aaa\n\n后面的正文\n  缩进的正文', 'password: [REDACTED]\n\n后面的正文\n  缩进的正文'],
};
// Every key the copied Mem0 rules know, and prefixed or quoted forms of it.
for (const key of ['api_key', 'api-key', 'apikey', 'secret', 'secret_access_key', 'secretAccessKey', 'access_token', 'access-token', 'refresh_token', 'session_token', 'password', 'passwd', 'credential',
  'db_password', 'DB_PASSWORD', 'dbPassword', 'spring.datasource.password', 'mysql-password', 'AWS_SECRET_ACCESS_KEY', '"db_password"', "'spring.datasource.password'"]) {
  YAML[`key ${key}`] = [`x:\n  ${key}: |\n    aaa\n  user: bob`, `x:\n  ${key}: [REDACTED]\n  user: bob`];
}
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
  'words after the keyword': same('passwordless="x" token_count="5" password_hint="x" dbPasswordHint: "x" "db_password_hint": "x"'),
  'words after the keyword, lines': same('token_count="5\n6" db_password_hint="x\ny" "user_token_id": "x\ny"'),
  'a sentence in quotes, not a key': same('ok ? "enter the password" : "cancel"'),
  'other keys': same('note: |\n  aaa\n  bbb\nuser: bob'),
  'table cells': same('| token: | note |\n| --- | --- |\n| a | b |'),
  'table, last cell, indented rows': same('| x | token: |\n  | --- | --- |\n  | a | b |'),
  'quoted lines': same('> token: see below\n>   more\n\ntoken:\n> a quote\n  going on'),
  'arrow function': same('const f = token =>\n  check(token)'),
  'prose in a list': same('- the token | and more:\n  - one\n    - two'),
  'plain lines': same('first line\n  second "line"\n\n\tthird | line\r\nlast > one\n'),
};

test('quoted secrets over several lines are redacted, the text around them stays', () => {
  for (const [name, [input, want]] of Object.entries(QUOTED)) assert.equal(redactSecrets(input), want, name);
});

test('a prefixed key counts like the bare word, on one line and over several', () => {
  for (const [name, [input, want]] of Object.entries(PREFIXED)) assert.equal(redactSecrets(input), want, name);
});

test('YAML block secrets go up to the end of their indentation, and no further', () => {
  for (const [name, [input, want]] of Object.entries(YAML)) assert.equal(redactSecrets(input), want, name);
});

test('a YAML indicator without a block below it takes nothing with it', () => {
  assert.equal(redactSecrets('token: |\nuser: bob'), 'token: |\nuser: bob');
  assert.equal(redactSecrets('- token: |\n  user: bob'), '- token: |\n  user: bob');
  // Left to the later rules, as before.
  assert.equal(redactSecrets('password: |\nuser: bob'), 'password: [REDACTED]\nuser: bob');
  assert.equal(redactSecrets('password: |\n\nuser: bob'), 'password: [REDACTED]\n\nuser: bob');
  assert.equal(redactSecrets('password: |'), 'password: [REDACTED]');
  assert.equal(redactSecrets('const f = password =>\n  check(password)'), 'const f = password =[REDACTED]\n  check(password)');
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
  for (const [name, [input]] of Object.entries({ ...QUOTED, ...PREFIXED, ...YAML, ...UNTOUCHED })) {
    const once = redactSecrets(input);
    assert.equal(redactSecrets(once), once, name);
  }
});

function assertLinear(run, inputs) {
  const cost = (text) => {
    let best = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const t = process.hrtime.bigint();
      run(text);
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
}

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
    'one long word': 'a'.repeat(n),
    'a quote before every name': '"a_a.a-a '.repeat(n / 9),
    'keywords run together': `"${'token'.repeat(n / 5)}`,
    'prefixed keywords, unclosed': 'db_password="aaa\n'.repeat(n / 17),
    'spaces after keywords': `password${' '.repeat(n)}x`,
  });
  assertLinear(redactSecrets, inputs);
});

test('looking for the prefix of a quoted key is linear in the length of the name', () => {
  // The two rules on their own: URL and env patterns, older than them, are slow on such names.
  const [pattern, replacement] = redact.QUOTED_VALUE_PATTERN;
  const inputs = (n) => ({
    'one word': 'a'.repeat(n),
    'one word, quoted': `"${'a'.repeat(n)}`,
    underscores: 'a_'.repeat(n / 2),
    'dots, quoted': `"${'a.'.repeat(n / 2)}`,
    'dots, quoted, a keyword at the end': `"${'a.'.repeat(n / 2)}password`,
    'keywords, quoted': `"${'token_'.repeat(n / 6)}`,
    quotes: '"\''.repeat(n / 2),
  });
  assertLinear((text) => text.replace(pattern, replacement), inputs);
  assertLinear((text) => redact.redactMultilineQuotes(`${text}\n`), inputs);
});

const SHAPES = { quoted: 'password="Zq8kfake\nZq8kmore"', yaml: 'password: |\n  Zq8kfake\n  Zq8kmore', prefixed: 'db_password: "Zq8kfake"', 'prefixed, lines': '"dbPassword": "Zq8kfake\nZq8kmore"' };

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
