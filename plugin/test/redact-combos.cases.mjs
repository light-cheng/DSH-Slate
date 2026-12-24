// Every combination of a key, a separator, a value, quotes and a context for redact-combos.test.mjs,
// and what the rules before 0.3.6 hid in it. Those rules are not kept here, only their result in
// `redact-combos.before.json`. After a change to the lists below write it again from checkouts of
// e601ff4 (v0.3.5) and a9582c2 (#78):
//   node test/redact-combos.cases.mjs <e601ff4>/plugin/src/redact.js <a9582c2>/plugin/src/redact.js
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const KEYS = ['password', 'pwd', 'dbPassword', 'secret', 'api_key', 'access_token', 'accessToken', 'auth_token', 'token', 'private_key', '密码', '令牌', '--password', 'DB_PASSWORD', 'authToken', 'userToken'];
/** `":` and `"=` close a quote that opens before the key. */
export const SEPARATORS = ['=', ': ', ' = ', '：', ':\n  ', '": ', ' => ', '"=', ':\n\n'];
export const QUOTES = ['', '""', "''", '``', '“”', '「」', '**', '()', '（）', '"', '“'];
export const CONTEXTS = [(x) => x, (x) => `{${x}}`, (x) => `${x}\nnext line`, (x) => `${x}, "b": 2`];
export const VALUES = [
  'Zq7fakeA9', 'fakepass', 'FakePass', 'fakeCamel', '87654321', '12-34-56-78', '芝麻开门', '芝麻fake9', 'пароль9', 'fake🙂9',
  // a mark first
  '$ummerfake', '$Zq7fake', '%fake', '%fake%', '#fake', '@Zq7fake', '!fakeb', '*fake*', '_fake_', '&fake', '~fake', '/fake/', '/Zq7fake/', '\\fake', '+fake', '-fake9', '--fake', '.fake', ',fake9', ';fake9', ':fake9', '=fake9', '?fake9', '|fake9', '^fake', '...fake', "'fake9", '"fake9', '`fake9', '>fake9', '：fake9', '》fake9', '”fake9', '“fake9', '「fake9',
  // a mark last or inside
  'fake!', 'fake?', 'fake.', 'fake#', 'fake$', 'fake%', 'fake*', 'fake/', 'fake\\', 'fake=', 'fake...', 'fake)', 'fake]', 'fake}', 'fake>', '芝麻开门！',
  'fake;semi9', 'fake;semi', 'fake,com', 'fake.dot', 'fake.dot9', 'fake-dash', 'fake_us', 'fake:col9', 'fake=eq9', 'fake&com', 'fake|com', 'fake@com.x', 'fake::com', 'fake\\n9', 'fake：com9', 'fake》com9', 'fake“com9', 'fake，com9', 'fake，com', 'fake“mid”com9', 'fake‘mid’com9', "O'Neil9fake", 'fake’mid9', 'fake"mid"com9', 'fake|pipe9', 'fake)com9', 'fake;com9,mid7',
  // brackets
  '(Zq7fakeA9)', '(fakeparen)', '(fakeparen', '(fake paren)', '((fake))', '(fake)-x', '（fakeparen）', '（芝麻开门）', '(芝麻开门)', 'fake）paren9', '【芝麻开门】', '《芝麻开门》', '「芝麻开门」', '『芝麻开门』',
  '[fakebr]', '[fake br]', '{fakebr}', '{fake:9}', '{"fake":9}', '<fakebr>', '{Zq7fakeA9}', '<Zq7fakeA9>', '<fake br>', '%{fake}', '#{fake}', 'fake{9}', 'fake<9>',
  'fake(9)', 'fake(x)', 'Fake(9)', 'fake.Dot()', '$fake(x)', '$(fake)', '$(fake x)', 'fake[9]', 'fake[x]', 'fake["x9"]', '`$ummerfake`', '`fake(9)`',
  // words of code and notes, and what only starts like them
  'nullfake', 'truefake', 'stringfake', 'requiredfake', 'awaitfake9', 'newfake9', 'thefake', 'functionfake', 'write', 'string', 'required', '(required)', '(see wiki)',
  '$DB_PASSWORD', '<your-password>', 'newToken', 'getPassword(9)', 'fakeFn(x)', 'load(name)', 'getPassword("fake9")', 'text(config.api_key)', 'text(config.api_key)!fake9', 'load(name).get("fake9")', 'load(x)[Zq7fakeA9]', 'load(x).Zq7fakeA9', 'await load(name)', 'await load("fake9")', 'config.db.password', 'os.environ["DB"]', 'argv[1]', 'the one from', 'at least 8 characters', '至少八位', '（至少 8 位）',
  // directories, and Chinese after a mark
  '/Users/fake/proj', '~/fake/app', './fake/app', '/fake/Zq7fA9b', '/fake/a+b9=', '芝麻，开门', 'Zq7芝麻，开门', '(Zq7fake，开门)', 'Zq7fake，然后登录',
];

/** The pieces of a value none of which may come through: 3 characters or more, or a digit. At most 5. */
export const wordsOf = (value) => (value.match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 || /[\d\p{Script=Han}]/u.test(word)).slice(0, 5);

/** Calls `visit(text, index)` for every key, separator and context with this value in these quotes. */
export function visitCases(value, quotes, visit) {
  const [open, close] = quotes.length === 2 ? quotes : [quotes, '"“'.includes(quotes) ? '' : quotes];
  let index = 0;
  for (const key of KEYS) {
    for (const separator of SEPARATORS) {
      const line = `${separator.startsWith('"') ? '"' : ''}${key}${separator}${open}${value}${close}`;
      for (const context of CONTEXTS) visit(context(line), index++, key, separator);
    }
  }
}

export const cellOf = (value, quotes) => `${quotes} ${value}`;
const SAVED = new URL('./redact-combos.before.json', import.meta.url);

/** For a cell a string with one digit (base 32) a case: bit 1 the first piece was hidden, bit 2 the second. */
export function readBefore() {
  const { patterns, cells } = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
  const unpacked = patterns.map((packed) => packed.replace(/([\da-v])(?:x(\d+),)?/g, (_, digit, times) => digit.repeat(Number(times ?? 1))));
  return new Map(Object.entries(cells).map(([cell, index]) => [cell, unpacked[index]]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const before = await Promise.all(process.argv.slice(2).map(async (file) => (await import(pathToFileURL(fs.realpathSync(file)).href)).redactSecrets));
  if (before.length !== 2) throw new Error('two versions of redact.js are needed');
  const patterns = new Map();
  const cells = {};
  for (const quotes of QUOTES) {
    for (const value of VALUES) {
      const words = wordsOf(value);
      let digits = '';
      visitCases(value, quotes, (text) => {
        const outs = before.map((redact) => redact(text));
        digits += words.reduce((sum, word, i) => sum + (outs.some((out) => !out.includes(word)) ? 1 << i : 0), 0).toString(32);
      });
      const packed = digits.replace(/([\da-v])\1{3,}/g, (run) => `${run[0]}x${run.length},`);
      if (!patterns.has(packed)) patterns.set(packed, patterns.size);
      cells[cellOf(value, quotes)] = patterns.get(packed);
    }
  }
  fs.writeFileSync(SAVED, `${JSON.stringify({ patterns: [...patterns.keys()], cells }).replace(/","/g, '",\n"')}\n`);
}
