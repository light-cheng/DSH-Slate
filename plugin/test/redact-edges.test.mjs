// SPEC §5.6: how far the three classes approved on 2026-12-24 reach, in both directions, and tokens
// right after a line break or a tab in JSON, one sample for every rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECRET_PATTERNS, redactSecrets } from '../src/redact.js';

const MARK = '[REDACTED]';
const raw = String.raw;
const all = (texts, want) => {
  const wrong = [];
  for (const text of texts) {
    const expected = want(text);
    for (const input of [text, JSON.stringify({ text, n: 1 }), JSON.stringify({ text: JSON.stringify({ text }), n: 1 })]) {
      let out = redactSecrets(input);
      if (redactSecrets(out) !== out) wrong.push(`${input}: the second run changes it`);
      while (out.startsWith('{"text"')) out = JSON.parse(out).text;
      if (out !== expected) wrong.push(`${input} -> ${out}`);
    }
  }
  assert.deepEqual(wrong, []);
};
const stays = (texts) => all(texts, (text) => text);
/** `[]` around what has to go. */
const goes = (texts) => {
  const wanted = new Map(texts.map((text) => [text.replace(/[⟦⟧]/g, ''), text.replace(/⟦[^⟧]*⟧/g, MARK)]));
  all([...wanted.keys()], (text) => wanted.get(text));
};

test('directories: only for pwd, two parts or more, nothing random in them', () => {
  goes([
    'db_pwd=⟦/Users/x/proj⟧', 'user_pwd="⟦/Users/x/proj⟧"', 'password=⟦/Users/x/proj⟧', '--pwd=⟦/Users/x/proj⟧', 'Pwd=⟦Zq7fakeA9⟧', 'Pwd="⟦/fake⟧"', 'Pwd=“⟦/Users/aB3xQ9z/a⟧”', 'db_oldpwd=⟦/fake⟧',
    'pwd=⟦/aB3xQ/9KdZ+w==⟧', 'PWD=⟦/fake⟧', 'pwd=⟦/fake/⟧', 'pwd=⟦~/fake⟧', 'pwd="⟦/Users/x=9/a⟧"', 'pwd=⟦/Users/a+b/c⟧', 'pwd=⟦/Users/aB3xQ9z/a⟧', 'pwd="⟦/Users/aB3xQ9z/a⟧"',
    'pwd=⟦./src/app⟧', 'pwd=⟦../src/app⟧', raw`pwd=⟦C:\proj\a⟧`, 'pwd: ⟦/Users//x⟧', 'pwd=⟦/8765/4321⟧', 'pwd=⟦/a/8f3k2j5h6g7d8s9a0q1w⟧', 'pwd=⟦/Users/x!9/a⟧', '密码=⟦/Users/x/proj⟧',
  ]);
  stays(['OLDPWD=/Users/x/proj', 'OLDPWD=/', 'OLDPWD="/root"', 'Pwd=/Users/x/proj', 'Pwd=/tmp', 'Pwd=./src', 'pwd=/Users/x/proj', 'PWD="/Users/x/my-proj"', 'pwd: ~/code/app', 'pwd=“/Users/x/proj”', "pwd='/srv/app_1/v2.3/'", 'PWD="/Users/x/my proj"', '(pwd=/Users/x/proj)', 'pwd: /Users/x/项目, next', 'cd x; pwd=/a/b; ls']);
});

test('calls: names and properties only, nothing stuck to the end', () => {
  goes([
    'apiKey: ⟦text("fakeSecret9")⟧', 'apiKey: ⟦text(`fakeSecret9`)⟧', "apiKey: ⟦text('fakeSecret9')⟧,", 'password: ⟦getPassword(9)⟧', 'password: ⟦config.get("fakeSecret9")⟧;', 'password = ⟦getPassword("a b", x)⟧',
    'password: ⟦getPassword(x, "fake")⟧', 'password: ⟦getPassword(Zq7fakeA9)⟧', 'password: ⟦getPassword({ a: 1 })⟧', 'password: ⟦load(x).get("fakeSecret9")⟧', 'password: ⟦load(x).get(y).slice(9)⟧;', 'password: ⟦await load("fakeSecret9")⟧',
    'password: ⟦new Password("fakeSecret9")⟧', 'password=⟦$(echo fakeSecret9)⟧', 'password = ⟦getPassword("a)b")⟧, c', 'password: ⟦config.get("fakeSecret9",⟧\n  x)', 'password=⟦fake(x)⟧', 'password=⟦fake(9)⟧', 'token=⟦load("fakeSecret9")⟧', 'token: ⟦getToken("fakeSecret9")⟧',
    'apiKey: ⟦text(config.api_key)!9⟧', 'apiKey: ⟦text(config.api_key)Zq7⟧', 'password: ⟦getPassword()Zq7⟧', 'password: ⟦getPassword()_x⟧', 'password: ⟦getPassword()#9⟧', 'password: ⟦getPassword()中⟧',
  ]);
  stays([
    'apiKey: text(config.api_key)', 'apiKey: text(config.api_key),', 'password: getPassword();', 'password: await load()', 'password: new Password(x)', 'password: getPassword(user, config.db.name)', 'password: getPassword(...args)',
    '{ password: getPassword() }', '(password = getPassword())', 'password: getPassword().trim()', 'password: load(x).get(y.z).trim();', 'password: getPassword()?.value', 'password: getPassword() || x',
    '`password = getPassword()`', '密码=getPwd()，然后', 'password: getPassword(', 'token = tokens.slice(1, 3)', 'password=$(get_password)', 'password: function (x) {',
  ]);
});

test('calls: an argument like a random string goes, by parts between dots', () => {
  goes(['text(Zq7fakeA9)', 'load(config.Zq7fakeA9)', 'load(Zq7fakeA9.value)', 'load(abcdefghij0123456789)', 'load(oauth2Token)', 'load(config.oauth2Token)', 'load(a.oauth2Tk.b)', 'load(userKey1)', 'load(auth2Tk)', 'a(b(Zq7fakeA9))', 'load(name, Zq7fakeA9)', 'cfg.load(name).get(Zq7fakeA9)', 'load(x, config.oauth2Token)', 'load(x).get(config.oauth2Token)']
    .flatMap((call) => [`password: ⟦${call}⟧`, `apiKey = ⟦${call}⟧;`]));
  goes(['nextToken = ⟦load(config.oauth2Token)⟧;', 'token = ⟦load(config.oauth2Token)⟧;']);
  // One character or one case short of it, or no digit. `auth2Tk` goes: a digit inside a name.
  stays(['load(config.api_key)', 'load(key2)', 'load(config.db1)', 'load(userKy1)', 'load(config.apiKey2.x)', 'load(my_long_key_name_1)', 'load(configurationOfTheWholeApp)', 'load(name, key2)', 'load(x).get(key2)'].map((call) => `password: ${call}`));
});

test('calls: an index or a property after the brackets, as an argument', () => {
  const texts = (calls, mark) => calls.flatMap((call) => ['password=', 'apiKey: ', 'authToken = '].map((key) => `${key}${mark ? `⟦${call}⟧` : call}`));
  goes(texts(['load(x)[Zq7fakeA9]', 'load(x)[0][Zq7fakeA9]', 'load(x)[Zq7fakeA9].get(y)', 'load(x)[config.oauth2Token]', 'load(x)["Zq7fakeA9"]', 'load(x)[abcdefghij0123456789xyz]', 'load(x).Zq7fakeA9', 'load(x).Zq7fakeA9.y', 'load(x).oauth2Token'], true));
  // Any index: something right after the bracket. Without a call an index stays.
  goes(['password=', 'apiKey: ', 'auth_token=', '密码:'].flatMap((key) => ['load(x)[0]', 'load(x)[i]', 'load(x)[987654]', 'load(x)?.[0].name', 'load(x)[config.db1]', 'load()[0].y'].map((call) => `${key}⟦${call}⟧`)));
  stays(texts(['load(x).value', 'load(x).toString()']));
  stays(['nextToken = tokens.filter(x)[0];', 'firstToken = load(x)[i]']);
});

test('calls: open at the end of the line, with names only too', () => {
  const keys = ['password', 'api_key', 'apiKey', 'secret', 'access_token', 'refreshToken', 'client_secret', '密码'];
  goes(keys.flatMap((key) => [' = ', ': '].flatMap((separator) => ['load(987,', 'getPassword(sunshine, 987', 'load(x, 9', 'load("a",'].map((call) => `${key}${separator}⟦${call}⟧\n  y)`))));
  stays(keys.flatMap((key) => [' = ', ': '].flatMap((separator) => ['load(x,', 'getPassword(user, config.db.name'].map((call) => `${key}${separator}${call}\n  y)`))));
  stays(['token = load(987,\n  y)', 'nextToken = tokens.slice(1,\n  3)']);
});

test('an index without a call goes as a whole, as before 0.3.6', () => {
  const indexes = ['args[name]', 'argv[1]', 'process.argv[2]', 'os.environ["DB"]', "row['password']", 'rows[0]["password"]', 'args[i + 1]', 'config.db[0].password', 'summer[9]', 'args?.[0]'];
  const separators = ['=', ' = ', ': '];
  for (const key of ['password', 'apiKey', 'api_key', 'secret', '密码', 'access_token', 'accessToken', 'refresh_token', 'refreshToken', 'session_token', 'sessionToken', 'client_secret', 'clientSecret']) goes(separators.flatMap((separator) => indexes.flatMap((index) => [`${key}${separator}⟦${index}⟧`, `${key}${separator}⟦${index}⟧;`])));
  // A token that is a variable in code.
  const tokens = ['token', 'authToken', 'auth_token', 'userToken', 'user_token', 'leftToken'];
  goes(tokens.flatMap((key) => indexes.map((index) => `${key}=⟦${index}⟧`)));
  goes(tokens.flatMap((key) => [' = ', ': '].flatMap((separator) => ['process.argv[2]', 'tokens[0]', 'summer[9]', 'load[Zq7fakeA9]'].map((index) => `${key}${separator}⟦${index}⟧;`))));
  stays(tokens.flatMap((key) => [' = ', ': '].flatMap((separator) => ['args[name]', 'argv[1]', 'match[0]', 'left[i]', 'tokens[i - 1]', 'os.environ["DB"]'].map((index) => `${key}${separator}${index};`))));
});

test('a note, a call or a stand-in goes in brackets and in backticks, as before 0.3.6', () => {
  const inner = ['required', 'see wiki', 'the one from', 'at least 8 characters', 'none', '至少 8 位', '必填', '见文档', '$DB_PASSWORD', '<your-password>', 'config.db.password', 'text(config.api_key)'];
  const keys = ['password', 'apiKey', 'secret', '密码', 'accessToken', 'refresh_token'];
  goes(keys.flatMap((key) => ['=', ' = ', ': '].flatMap((separator) => inner.map((value) => `${key}${separator}⟦(${value})⟧`))));
  goes(keys.flatMap((key) => inner.slice(0, 8).map((value) => `${key}: ⟦（${value}）⟧`)));
  goes([...keys, 'authToken'].flatMap((key) => ['none', '$DB_PASSWORD', '<your-password>', '${TOKEN}'].map((value) => `${key}: \`⟦${value}⟧\``)));
  goes(["password = ⟦ENV['X']⟧", "password=⟦$_POST['password']⟧ b", 'accessToken = ⟦newToken⟧;']);
  stays(['password: required', 'password: $DB_PASSWORD', 'password: getPassword()', 'token: (optional)', 'token: `$TOKEN`', 'authToken = newToken;', "initToken = `setup_${randomBytes(16).toString('hex')}`;"]);
});

test('a directory in `Pwd`: not in quotes when it looks like more than one', () => {
  goes(['Pwd="⟦/fakeone⟧"', 'Pwd="⟦/fake/sla+sh9⟧"', 'Pwd="⟦/fake/aB3xQ9z⟧"']);
  stays(['Pwd="/Users/x/proj"', 'Pwd=/fake/slash9']);
});

test('a name in escaped quotes in a text in quotes: what is in brackets or marks goes', () => {
  const values = ['<Zq7fakeA9>', '(Zq7fakeA9)', '{Zq7fakeA9}', '[Zq7fakeA9]', '$Zq7fakeA9', '%Zq7fakeA9%', '{{Zq7fakeA9}}', '（Zq7fakeA9）', '<Zq7fakeA9', '(Zq7fakeA9', 'Zq7fakeA9', '芝麻开门'];
  const shown = [];
  for (const key of ['password', 'api_key', 'token', 'authToken', 'secret', '密码']) for (const separator of [':', '=', ': ', ' = ', '：']) for (const value of values) for (const quote of ['\\"', "\\'"]) {
    const text = `"${quote}${key}${quote}${separator}"${value}""`;
    const out = redactSecrets(text);
    if (/Zq7|芝麻/.test(out) || redactSecrets(out) !== out) shown.push(`${text} -> ${out}`);
  }
  assert.deepEqual(shown, []);
});

test('Chinese marks: prose after a value without Chinese, part of any other', () => {
  goes([
    '密码：⟦芝麻，开门⟧', 'password: ⟦芝麻，开门⟧', 'password：⟦芝麻，开门⟧', 'password: ⟦Zq7芝麻，开门⟧', 'password: ⟦(Zq7fake，开门)⟧', '密码：⟦（芝麻，开门）⟧', '密码：⟦芝麻，开门⟧。然后登录', '密码：⟦芝麻、开门：大吉⟧ 然后', '密码：⟦芝麻，开门⟧！好',
    '密码：⟦芝麻，开门⟧\n下一行', '密码=⟦芝麻“开门”吧⟧', '（密码：⟦芝麻，开门⟧）后面', '【口令：⟦芝麻，开门⟧】', '密码：⟦芝麻⟧，口令：⟦开门⟧', '密码：⟦芝麻，开门⟧，', '密码：“⟦芝麻，开门⟧”，然后', 'password: "⟦Zq7fake，然后登录⟧"',
    'password: ⟦Zq7fake⟧，然后登录', '密码：⟦Zq7fake⟧，然后登录', '密码：⟦Zq7fake⟧。然后登录', 'password: ⟦Zq7fake，A9b⟧',
  ]);
  stays(['密码：至少 8 位，区分大小写', '密码：必填，不能为空', '密码：请输入密码，然后登录', '忘记密码：联系管理员，然后重置']);
});

test('quotes that nothing closes: the first word at least, up to the end of the text they are in', () => {
  goes([
    'password:\n\n⟦“hunterfake⟧ one\nnext', 'password:\n\n⟦"hunterfake⟧ one\nnext', 'password: ⟦“{"fake":9}⟧\nnext', 'password: \n\n⟦"芝麻开门⟧\nnext', 'authToken:\n\n⟦“芝麻开门⟧\nnext',
    'password:⟦“fake"mid9⟧', 'password:⟦“fake"mid9⟧ next', '{"a":1, password:⟦“aaa bbb ccc⟧, "b": 2}', '{"a":1, password: \n\n⟦"aaa bbb ccc⟧, "b": 2}', 'a password:⟦“lookup("Zq7fakeA9")⟧.', 'password:⟦“hunterfake。然后重启⟧\nnext',
  ]);
  // Cut off: all of it.
  assert.equal(redactSecrets('apiKey: \n\n"小明a'), 'apiKey: \n\n"[REDACTED]"');
  assert.equal(redactSecrets('password:\n\n“hunterfake one'), 'password:\n\n“[REDACTED]”');
  assert.equal(redactSecrets(raw`"\"password\":"<Zq7fakeA9>"`), raw`"\"password\":"[REDACTED]"`);
  // Another quote of the kind on the line: up to it, as before 0.3.6, but not over the next name.
  goes([
    'password=⟦"aaa bbb b⟧ "c" d', "api_key: ⟦'aaa;x⟧ 'c' d 'e'", '密码：⟦"芝麻开门 b⟧ "c" d', 'token=⟦"aaa bbb b⟧ "c" d', 'password=⟦"aaa \\"bbb⟧ "c" d', 'password=⟦"aaa bbb⟧ token="⟦fake9 x⟧" y',
    'password: \n\n⟦"aaa bbb b⟧ "c" d', '"密码=⟦"aaa bbb⟧ "c" d""', "'密码=⟦'aaa bbb⟧ 'c' d''", 'password=⟦“aaa bbb⟧ "c" d', '--password=⟦\\"aaa bbb⟧ "c" d\\""', '{"a":"password=⟦\\"aaa bbb⟧ "c" d\\""}', 'password=⟦“fake“mid”9”⟧ b "c"', '密码:⟦\\"fake"mid9\\"⟧', '密码:⟦\\"lookup("Zq7fakeA9")\\"⟧', 'passwd:\n\n⟦“aaa bbb⟧ "c" d', '密码：⟦“aaa，bbb⟧ "c" d',
    'passwd:\n\n⟦"aaa⟧ bbb \'c\' d\nnext', "密码:⟦'O'Neil9fake⟧\nnext", "password: \n\n⟦'O'Neil9fake⟧\nnext", "password=⟦'O'Neil9 x⟧ 'c' d",
  ]);
  assert.equal(redactSecrets('passwd:\n\n"aaa bbb \'c\' d'), 'passwd:\n\n"[REDACTED]"');
  // One word: right after `=` or `:` of a name for secrets.
  goes(['password', 'auth_token', 'authToken', 'api_key', 'DB_PASSWORD', '密码', 'credentials', 'secret_key', 'private_key', 'access_key'].flatMap((key) => ['=', ': ', '：', ' = '].flatMap((separator) => ['sunshine', 'fake9', '芝麻开门'].map((value) => `${key}${separator}⟦"${value}⟧\nnext`))));
  stays(['token="sunshine\nnext', 'the password "sunshine\nnext', 'password: "\nnext']);
  stays(['about the password:\n\n"the first line\nsecond line" and more']);
});

test('names of tokens: with something before `token` as after access_token, but code stays', () => {
  for (const key of ['access_token', 'accessToken', 'auth_token', 'authToken', 'userToken', 'user_token', 'id_token']) {
    goes([...['fake’mid9', 'fake|pipe9', 'fake,comma9', '$ummerfake9'].map((value) => `${key} = ⟦${value}⟧`), ...['$ummerfake', '{Zq7fakeA9}', '<Zq7fakeA9>'].map((value) => `${key}:\`⟦${value}⟧\``), `"${key}"=⟦芝麻开门⟧`, `${key}=⟦芝麻开门⟧`, `${key}: ⟦hunterfake⟧`]);
  }
  goes(['"token"=⟦芝麻开门⟧', '"令牌"=⟦芝麻开门⟧', '"secret"=⟦芝麻开门⟧', '"password"=⟦芝麻开门⟧']);
  stays(['prevToken = token;', 'const leftToken = left[i],', 'isAToken = isAToken;', 'nextToken = source.getTokenAfter(node, 1);', 'let firstToken = node.callee;', 'type NodeOrToken = Node | Token;', 'getFirstToken: SourceCode.Options;',
    '{ setupToken: token }', '{ setupToken: tok }', 'idToken: IdToken', 'idToken = (lastToken = a.b(c))', 'd ? firstToken : offsetBase', 'id-token: write', 'if [ -n "${NPM_TOKEN:-}" ]; then', 'the `{token}` part', 'token:`$TOKEN`']);
});

// ---- a quoted value over several lines, below its key ----

const CLOSING = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’', '「': '」' };
const GAPS = ['', '\n', '\n  ', '\n\n', '\n  \n', '\n\n  ', '\n\n\n', '\r\n\r\n'];

test('a quoted value over several lines goes as a whole, blank lines before it or not, up to 3 layers of JSON', () => {
  const wrong = [];
  let count = 0;
  const check = (key, separator, gap, open, value) => {
    const end = gap.includes('\r') ? '\r\n' : '\n';
    let text = `${key}${separator}${gap}${open}${value}${end}moonlight${CLOSING[open]}${end}after`;
    for (let layer = 0; layer <= 3; layer += 1) {
      count += 1;
      const out = redactSecrets(text);
      if (out.includes(value.split(' ')[0]) || out.includes('moonlight') || !out.includes('after')) wrong.push(`${text} -> ${out}`);
      else if (count % 5 === 0 && redactSecrets(out) !== out) wrong.push(`twice: ${text}`);
      text = JSON.stringify({ text });
    }
  };
  for (const separator of [':', '：', '=', ' = ', ': ']) {
    for (const gap of GAPS) {
      for (const value of ['sunshine', '芝麻开门', 'fake-dash', '12345678', 'correct horse', 'load(name)', 'Zq7fakeA9']) {
        for (const key of ['密码', '口令', '数据库密码', '**密码**', '- 密码']) for (const open of Object.keys(CLOSING)) check(key, separator, gap, open, value);
        for (const key of ['password', 'DB_PASSWORD', 'api_key', 'access_token', 'secret', 'token']) for (const open of key === 'token' ? ['“', '「'] : ['“', '「', "'"]) check(key, separator, gap, open, value);
      }
      for (const key of ['password', 'DB_PASSWORD', 'api_key', 'access_token', 'secret']) for (const open of ['"', "'", '`']) check(key, separator, gap, open, 'Zq7fakeA9');
    }
  }
  assert.deepEqual(wrong.slice(0, 20), [], `${wrong.length} of ${count}`);
});

test('below a blank line: prose in straight quotes after an English key and code fences stay', () => {
  stays(['password:\n\n"See the guide\nfor details."', 'about the secret:\n\n"the first line\nsecond line" and more', "token:\n\n'first line\nsecond line'", 'password:\n\n```\nsome code\n```', 'password:\n\n```js\ncode\nmore\n```', '密码：\n\n```\nsome code\n```', '密码：\n```sh\nnpm run dev\n```\nend']);
  // Never closed: the first word, as on the line of the key.
  goes(['密码:\n\n⟦"sunshine⟧\nmoonlight\nafter']);
});

test('a second key after an escaped quote, in a string that is not closed or that is the name', () => {
  const wrong = [];
  for (const key of ['密码', 'password', 'secret', 'api_key']) {
    for (const start of ['', '密码is', 'password: ', 'note ']) {
      for (const escape of ['\\"', '\\n', '\\"x\\" ', 'a\\nb ']) {
        // A quote after the name counts only when one opens before it.
        for (const quote of key === '密码' && escape === '\\"' ? ['', '\\"'] : ['']) {
          for (const separator of [':', '：', '=', ' = ']) {
            for (const gap of ['\n', '\n  ', '\r\n']) {
              for (const value of ['Zq7fakeA9', "'Zq7fakeA9'", '"Zq7fakeA9"', "'sunshine'"]) {
                const text = `"${start}${escape}${key}${quote}${separator}${gap}${value}\nend`;
                const out = redactSecrets(text);
                if (/Zq7|sunshine/.test(out) || !out.endsWith('end') || redactSecrets(out) !== out) wrong.push(`${text} -> ${out}`);
              }
            }
          }
        }
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 20), [], `${wrong.length} texts`);
});

/** Texts whose value is still there (`go`) or that did not stay, as written and in 1 and 2 layers of JSON. */
function wrongIn({ go = [], stay = [] }, pieces = /Zq7fakeA9|fakeB8|sunshine|moon|芝麻|天王/) {
  const wrong = [];
  for (const [texts, hide] of [[go, true], [stay, false]]) {
    for (const text of texts) {
      for (let layer = 0, t = text; layer < 3; layer += 1, t = JSON.stringify({ text: t, user: 'bob' })) {
        const out = redactSecrets(t);
        if ((hide ? pieces.test(out) || !out.includes('[REDACTED]') : out !== t) || redactSecrets(out) !== out) wrong.push(`${t} -> ${out}`);
        if (layer > 0) JSON.parse(out);
      }
    }
  }
  return wrong;
}

test('a value on a line below 是, below blank lines or in an open curly quote', () => {
  assert.deepEqual(wrongIn({
    go: ['密码是\nZq7fakeA9', '密码是\nsunshine', '密码是\n"芝麻开门"', '密码是\n芝麻开门', '密码是\n\n"芝麻开门\n天王盖地虎"', '密码为\r\n\r\nsunshine',
      '密码=\n\n芝麻开门', '口令 =\n\n\n芝麻开门', '密码:"芝麻开门\n\n天王盖地虎" 后面', "password:'sunshine\n\nmoonlight' and more"],
    stay: ['密码是\n\n请在设置里改', '密码是\n必填项', '密码=\n\n请输入密码', 'about the password:\n\n"a quoted\nsentence"'],
  }), []);
  assert.equal(redactSecrets('token=\n“芝麻开门\nabc'), 'token=\n[REDACTED]\nabc');
});

test('a value in a code block below its name', () => {
  const block = (code, language = '') => `\`\`\`${language}\n${code}\n\`\`\``;
  const go = [];
  for (const key of ['密码:', '密码：', 'password:', 'api_key:', '密码 =']) {
    for (const gap of [' ', '\n', '\n\n', '\r\n']) {
      for (const language of ['', 'text', 'sh']) {
        for (const value of ['Zq7fakeA9', 'sunshine', '芝麻开门', '"芝麻开门"', "'sunshine'", '"sunshine\nmoonlight"', '\nsunshine']) {
          for (const after of ['', '\nafter']) go.push(key + gap + block(value, language) + after);
        }
      }
    }
  }
  go.push("密码:\n```\n'芝麻开门'", `密码:\n${block('Zq7fakeA9\nmore of it')}`, `token:\n${block('Zq7fakeA9')}`, '- 密码:\n  ```\n  sunshine\n  ```');
  const stay = [block('const a = load(x);', 'js'), block('npm run reset'), block('{"a": 1}', 'json'), block('const\na'), block('load(name)'), block('"use strict";\nrun();', 'js'), block(''), block('required'), block('usage: login\nlogout')].map((code) => `password:\n${code}`);
  stay.push(`token:\n${block('code')}`);
  assert.deepEqual(wrongIn({ go, stay }).slice(0, 20), []);
  assert.equal(redactSecrets(`password:\n${block('sunshine', 'text')}\nafter`), `password:\n${block('[REDACTED]', 'text')}\nafter`);
});

test('prose in quotes below a blank line stays only when all of its words are plain', () => {
  const texts = (rest) => ['password', 'api_key'].map((key) => `${key}:\n\n"the word ${rest}"`);
  assert.deepEqual(wrongIn({ stay: ['is\nnot here.', "isn't\nhere, well-known; (see below)!"].flatMap(texts) }), []);
  const left = ['is\nZq7fakeA9', 'is\n1234', 'is\nmoon$', 'is\nmoon_light', 'is\n芝麻开门', 'a@b\nmore'].flatMap(texts).concat('密码:\n\n"the word\nis here"').filter((text) => !/\n\n"\[REDACTED\]"$/.test(redactSecrets(text)));
  assert.deepEqual(left, []);
});

test('a value in a quote or in the first item of a list below its name', () => {
  const go = ['> 密码:\n> "芝麻开门"', '> 密码:\n> sunshine', '密码:\n> "芝麻开门"', '> 密码:\n>\n> 芝麻开门\n\nafter', '> password:\n> "sunshine\n> moonlight"\n\nafter', '>> api_key:\n>> Zq7fakeA9',
    '> 密码:\n> ```\n> sunshine\n> ```', '密码:\n> - sunshine', '密码:\n- ```\n  sunshine\n  ```', 'token是"芝麻开门\n天王盖地虎"', 'password是\n"芝麻开门\n天王盖地虎"', 'password是\nZq7fakeA9', 'credentials=\nsunshine', '密码 => \n\n"sunshine\nmoon"'];
  for (const key of ['密码:', '密码：', 'password:', 'api_key:', 'client_secret:', '**密码**：']) {
    for (const gap of ['\n', '\n  ', '\n\n', '\r\n']) {
      for (const mark of ['- ', '* ', '+ ', '1. ', '2) ']) {
        for (const value of ['sunshine', 'Zq7fakeA9', '芝麻开门', '"sunshine"', '「芝麻开门」', '`sunshine`']) go.push(`${key}${gap}${mark}${value}`, `${key}${gap}${mark}${value}\n${mark}other`);
      }
    }
  }
  const stay = ['密码:\n- 至少 8 位\n- 必须有数字', 'password:\n- at least 8 characters\n- one digit', 'Reset the password:\n1. Open settings\n2. Click reset', '忘记密码:\n1. 打开设置\n2. 点重置', '密码:\n1. 打开设置', '密码=\n\n* 打开设置',
    '修改密码:\n- [ ] 打开设置', '修改密码:\n- [x] done', '> 密码:\n> 至少 8 位', 'password:\n- "Forgot it" opens a form', 'password:\n- must be long', 'token:\n- code', 'token:\n> code', 'password:\n- required', 'credentials:\n- user name\n- password',
    'password:\n- load(name)', '密码:\n- 见文档', 'password:\n- user: bob'];
  assert.deepEqual(wrongIn({ go, stay }).slice(0, 20), []);
  assert.equal(redactSecrets('> 密码:\n> - sunshine\n> - other'), '> 密码:\n> - [REDACTED]\n> - other');
  assert.equal(redactSecrets('密码:\n1. sunshine\n2. moon'), '密码:\n1. [REDACTED]\n2. moon');
});

/** The text as written and in 1 and 2 layers of JSON, each decoded again after redaction. */
function decoded(text) {
  return [0, 1, 2].map((layers) => {
    let t = text;
    for (let i = 0; i < layers; i += 1) t = JSON.stringify({ text: t });
    t = redactSecrets(t);
    assert.equal(redactSecrets(t), t);
    for (let i = 0; i < layers; i += 1) t = JSON.parse(t).text;
    return t;
  });
}

test('the line below: only a real line break in a string of JSON leaves it', () => {
  // A line break in JSON: the value is on the first line.
  assert.equal(redactSecrets(String.raw`{"t":"password:Zq7fakeA9\nnext line"}`), String.raw`{"t":"password:[REDACTED]\nnext line"}`);
  // Written out in plain text, or as a backslash and an n in JSON: part of the value.
  assert.equal(redactSecrets(String.raw`password:Zq7fakeA9\nnext line`), 'password:[REDACTED] line');
  assert.equal(redactSecrets(String.raw`{"t":"password:Zq7fakeA9\\nnext line"}`), '{"t":"password:[REDACTED] line"}');
  assert.equal(redactSecrets(String.raw`"密码:'load(name)\nnext"`), String.raw`"密码:[REDACTED]\nnext"`);
});

test('JSON that was cut: `--password` at the end of the line keeps the value below it, also after an open quote', () => {
  for (const open of ['\\"', "'", '“', '「', '']) {
    for (const between of [' ', '\\n', '\\n\\n']) {
      for (const flag of ['--password', '--token', '--api-key', '--password ']) {
        const text = `{"text":"secret=${open}Zq7fakeA9${between}${flag}\nZq7fakeB8 and more`;
        const out = redactSecrets(text);
        assert.doesNotMatch(out, /Zq7fake/, text);
        assert.ok(out.endsWith(' and more'), out);
        assert.equal(redactSecrets(out), out);
      }
    }
  }
});

test('a quote over several lines: closed, all of it goes; never closed, the lines below stay', () => {
  for (const key of ['密码:', 'password:', 'api_key=']) {
    for (const gap of ['', '\n', '\n\n']) {
      for (const [open, close] of [['"', '"'], ["'", "'"], ['“', '”'], ['「', '」']]) {
        for (const between of ['\n', '\n\n', '\nstarlight\n', '\n\nstarlight\ndaylight\n\n', '\nstar'.repeat(30) + '\n']) {
          for (const out of decoded(`${key}${gap}${open}sunshine${between}moonlight${close}\nafter`)) assert.ok(!/sunshine|star|daylight|moonlight/.test(out) && out.endsWith('after'), `${key}${gap}${open}${between}: ${out}`);
        }
        for (const out of decoded(`${key}${gap}${open}sunshine\nmoonlight\nafter`)) assert.equal(out.replace(/["'“「]?\[REDACTED\]["'”」]?/, '*'), `${key}${gap}*\nmoonlight\nafter`);
      }
    }
  }
});

test('a closing quote far away counts only where nothing goes on after it', () => {
  const far = '\nline'.repeat(70);
  assert.equal(redactSecrets(`password:"sunshine${far}\nmoonlight"\nafter`), 'password:"[REDACTED]"\nafter');
  // Over 64 lines or 4096 characters with text after the quote: read as never closed.
  assert.equal(redactSecrets(`password:"sunshine${far}\nmoonlight" and more`), `password:[REDACTED]${far}\nmoonlight" and more`);
});

test('a call that is not closed stays when the string around it ends there', () => {
  const same = ['"密码:load(name,"', '"password:load(name,"', '{"a":"password:load(name,","b":1}', '["password: load(name,"]', '{"password:load(name,":1}', '"password=load("', '"password=load(name"'];
  assert.deepEqual(same.filter((text) => redactSecrets(text) !== text), []);
  const go = ['password:load(name,"hunter2")', 'password:load(name,"hunter2', 'password=load("hunter2")', 'password=load("hunter2', 'password:load(name, "hunter2"', '"password:load(name,"hunter2', '"password:load(name," hunter2',
    "password:load(name,'hunter2')", 'password:load(name,`hunter2`)', '{"password:load(\\"hunter2\\",":1}'];
  assert.deepEqual(go.filter((text) => redactSecrets(text).includes('hunter2')), []);
  assert.equal(redactSecrets('{"password:hunter2":1}'), '{"password:[REDACTED]":1}');
});

test('the exception for prose below a blank line: the same for straight quotes of every kind', () => {
  const quoted = (key, quote, value) => `${key}:\n\n${quote}${value}${quote}`;
  const all = (keys, values) => keys.flatMap((key) => ['"', '`', "'"].flatMap((quote) => values.map((value) => quoted(key, quote, value))));
  const latin = ['password', 'about the password', 'api_key', 'DB_PASSWORD'];
  assert.deepEqual(wrongIn({ stay: [...all(latin, ['a quoted\nsentence', 'the first-time login,\nis it?']), "password:\n\n'a isn't quoted\nsentence!'", "about the password:\n\n'the dog's\nname'"] }), []);
  const go = [...all(latin, ['a Zq7fakeA9\nstar', 'a dog!9\nstar', 'the code is\n4821', 'the word is\nZq7fakeA9', 'star\nlight']), ...all(['密码', '数据库密码'], ['a quoted\nsentence', 'the word is\nstar']),
    "password:\n\n'a isn't Zq7fakeA9\nstar'", "密码:\n\n'a isn't quoted\nsentence!'", quoted('token', '"', 'a Zq7fakeA9\nstar'), quoted('token', '"', 'some words\nZq7fakeA9'), ...all(['token', 'credentials'], ['12345678\nstar', 'some words\n12345678'])];
  assert.deepEqual(wrongIn({ go }, /Zq7|dog|4821|1234|star|light|quoted|sentence/), []);
  // A quote that is no apostrophe ends the value.
  assert.equal(redactSecrets("password:\n\n'a sunshine'\nmoonlight'"), "password:\n\n'[REDACTED]'\nmoonlight'");
  for (const key of ['密码', 'password']) assert.equal(redactSecrets(`"${key}:"sunshine\n\nmoonlight""`), `"${key}:"[REDACTED]""`);
});

test('an open call in the name of a field: the fields after it are read on their own', () => {
  for (const key of ['密码', 'password']) {
    for (const call of ['load(', 'load(name', 'load(name,']) {
      for (const nested of [false, true]) {
        const wrap = (text) => (nested ? JSON.stringify({ in: text, n: 1 }) : text);
        const build = (name, value) => wrap(`{"${name}": 1,"b":"password: ${value}","password":"${value}","c":2}`);
        assert.equal(redactSecrets(build(`${key}:${call}`, 'Zq7fakeA9')), build(`${key}:${call}`, '[REDACTED]'));
        // No code: up to the quote.
        assert.equal(redactSecrets(build(`${key}:load(9,`, 'Zq7fakeA9')), build(`${key}:[REDACTED]`, '[REDACTED]'));
      }
    }
  }
});

test('an apostrophe does not end a value in single quotes after NAME_PASSWORD= and --password', () => {
  for (const head of ['DB_PASSWORD=', 'API_KEY=', 'AUTH_TOKEN = ', '--password ', '--password=', 'DB_PASSWORD=\n', 'DB_PASSWORD=\n\n']) {
    for (const value of ["a isn't Zq7fakeA9", "a isn't Zq7fakeA9\nstar", "star don't light\nZq7fakeA9"]) {
      assert.deepEqual(wrongIn({ go: [`${head}'${value}'`, `${head}'${value}' `] }, /Zq7|star|light|isn|don/), []);
    }
  }
  for (const head of ['--password ', '--password=', 'DB_PASSWORD=', 'DB_PASSWORD = ']) {
    assert.deepEqual(wrongIn({ go: [`${head}"a isn't Zq7fakeA9"`, `${head}"a isn't Zq7fakeA9" `, `${head}"star don't light\nZq7fakeA9"`] }, /Zq7|star|light|isn|don/), []);
    // What comes after it stays, also with an apostrophe of its own.
    for (const quote of ["'", '"']) {
      for (const rest of [" --host 'db'", " DB_HOST='db'", " --note 'it isn't here' --host 'db'", ` --note "it isn't here"`, " # don't share"]) {
        for (const wrap of [(t) => t, (t) => JSON.stringify({ t })]) {
          const out = redactSecrets(wrap(`${head}${quote}a isn't Zq7fakeA9${quote}${rest}`));
          assert.equal(out, wrap(`${head}[REDACTED]${rest}`));
        }
      }
    }
  }
  // A word right after the quote, and an apostrophe in the text after it.
  assert.equal(redactSecrets("DB_PASSWORD='Zq7'def and don't stop"), "DB_PASSWORD=[REDACTED] and don't stop");
  assert.equal(redactSecrets("DB_PASSWORD='star'def and 'more' text"), "DB_PASSWORD=[REDACTED] and 'more' text");
});

test('JSON that was cut right after a quote inside a string: a written line break stays part of the value', () => {
  for (const head of ['DB_PASSWORD=', 'password: ', '密码:', 'accessToken = ', '--password ']) {
    for (const tail of ['"', ' x"', ', x"', ', secret: Zq7fakeA9"']) {
      const whole = `some words before ${head}fake\\nid9${tail}`;
      const once = JSON.stringify({ text: whole });
      const twice = JSON.stringify({ in: once, n: 1 });
      for (const cut of [whole, once.slice(0, -2), twice.slice(0, twice.lastIndexOf('\\"}')), `${once.slice(0, -2)}…`, `${once.slice(0, -2)}\n(cut)\nnext`]) {
        assert.doesNotMatch(redactSecrets(cut), /fake|id9|Zq7/, cut);
      }
    }
  }
});

test('a block of code below the name: a line with a word like a random string goes whole, all else stays', () => {
  const block = (key, body, fence = '```', end = `\n${fence}`) => `${key}${fence}\n${body}${end}`;
  const both = (text) => [[text, (t) => t], [JSON.stringify({ t: text }), (t) => JSON.stringify({ t })], [JSON.stringify({ in: JSON.stringify({ t: text }) }), (t) => JSON.stringify({ in: JSON.stringify({ t }) })]];
  const same = (text, want) => { for (const [source, wrap] of both(text)) assert.equal(redactSecrets(source), wrap(want), source); };
  for (const key of ['密码:\n', 'password:\n', 'DB_PASSWORD = \n', 'DB_PASSWORD=', 'api_key:\n\n', '密码是\n']) {
    for (const fence of ['```', '~~~', '```sh', '~~~text', '```js ']) {
      const close = fence.slice(0, 3);
      for (const [body, want] of [
        ['correct Zq7fakeA9', '[REDACTED]'], ['admin Zq7fakeA9', '[REDACTED]'], ['Zq7fakeA9 # note', '[REDACTED]'],
        ['Zq7fakeA9 correct', '[REDACTED]'], ['correct horse\nZq7fakeA9', 'correct horse\n[REDACTED]'], ['Zq7fakeA9', '[REDACTED]'], ['sunshine', '[REDACTED]'],
        ['npm run reset\n\n  echo "Zq7fakeA9" x\nls', 'npm run reset\n\n  [REDACTED]\nls'], ['user: admin\nlogin Zq7!fakeA9#x now', 'user: admin\n[REDACTED]'],
        ['first line\nfake-dash-99', 'first line\n[REDACTED]'], ['run it\nDB_PASSWORD=sunshine\nZq7fakeA9', 'run it\nDB_PASSWORD=[REDACTED]\n[REDACTED]'],
        ['run it\n\tDB_HOST=db DB_PASSWORD=star Zq7fakeA9 x\nend it', 'run it\n\t[REDACTED]\nend it'], ['correct horse', 'correct horse'], ['correct horse\nbattery staple', 'correct horse\nbattery staple'],
      ]) {
        same(block(key, body, fence, `\n${close}\nafter Zq7Other9`), block(key, want, fence, `\n${close}\nafter Zq7Other9`));
        same(block(key, body, fence, ''), block(key, want, fence, ''));
      }
    }
  }
  // The line in the block is a name of its own, its value is below.
  for (const name of ['password是', 'DB_PASSWORD=', 'api_key: ']) same(`MY_SECRET=~~~\n${name}\n~~~\nZq7fakeA9\n~~~\n`, `MY_SECRET=~~~\n${name}\n~~~\n[REDACTED]\n~~~\n`);
  // A name at the end of a line that goes stays, its value is below.
  for (const name of ['api_key:', '密码：', '**密码**:', 'DB_PASSWORD=', '密码是']) {
    same(block('password:\n', `login Zq7fakeA9 ${name}\nsunshine\nls`), block('password:\n', `[REDACTED] ${name}\n[REDACTED]\nls`));
    same(block('密码:\n', `Zq7fakeA9 ${name}\n~~~\nsunshine\n~~~`), block('密码:\n', `[REDACTED] ${name}\n~~~\n[REDACTED]\n~~~`));
  }
  same(block('密码:\n', 'x Zq7fakeA9 Zq7fakeA9password:'), block('密码:\n', '[REDACTED]'));
  const far = `${'plain words\n'.repeat(2000)}login Zq7fakeA9`;
  assert.doesNotMatch(redactSecrets(block('密码:\n', far)), /Zq7/);
  for (const key of ['密码:\n', 'password:\n', 'DB_PASSWORD = \n']) {
    for (const body of ['npm install dsh@0.3.6', 'docker run -p 8080:80 nginx:1.25', 'openssl rand -base64 32', 'ssh-keygen -t ed25519', 'cd /Users/x/app2 && ./run.sh',
      'python3 reset.py --user admin1', '{"a": 1}', 'curl http://localhost:3000/reset', 'UPDATE users SET x = 1', 'cat /Users/x/MyApp2Builder/notes', 'correct horse',
      'first step\nretry2(attempt);\n/opt/tools2/bin\nhttps://example2.com/a']) same(block(key, body), block(key, body));
  }
});

test('a list below NAME_PASSWORD= and --password: the first item is the value, its mark stays', () => {
  for (const head of ['DB_PASSWORD=\n', 'API_KEY = \n', 'AUTH_TOKEN=\n\n', '--password \n', '--password=\n', '--api-key\n', 'DB_PASSWORD=\r\n']) {
    for (const mark of ['- ', '* ', '+ ', '1. ', '1) ', '  - ', '> - ']) {
      for (const [item, want] of [['Zq7fakeA9', '[REDACTED]'], ['"Zq7fakeA9"', '"[REDACTED]"'], ['sunshine', '[REDACTED]'], ['Zq7fakeA9\n- next item', '[REDACTED]\n- next item'],
        ['[ ] do it', '[ ] do it'], ['[x] do it', '[x] do it'], ['open the settings page', 'open the settings page'], ['at least 8 characters', 'at least 8 characters'], ['打开设置', '打开设置']]) {
        if (!mark.endsWith('- ') && item.startsWith('[')) continue;
        for (const wrap of [(t) => t, (t) => JSON.stringify({ t }), (t) => JSON.stringify({ in: JSON.stringify({ t }) })]) {
          assert.equal(redactSecrets(wrap(`${head}${mark}${item}`)), wrap(`${head}${mark}${want}`));
        }
      }
    }
  }
  assert.equal(redactSecrets('--password \n> at least 8 characters'), '--password \n> at least 8 characters');
  assert.equal(redactSecrets('--password \n> Zq7fakeA9'), '--password \n> [REDACTED]');
  // On the same line the mark belongs to the value.
  assert.doesNotMatch(redactSecrets('DB_PASSWORD=-Zq7fakeA9'), /Zq7/);
});

// ---- marks around a value ----

const leaves = (text) => /Zq7fake|fakeB8|sunshine|芝麻|horse/.test(redactSecrets(text));
const inJson = (text) => JSON.stringify({ text, user: 'bob' });

test('a value in marks on the line below its name goes: tags, brackets, emphasis, quotes in them', () => {
  const leaks = [];
  for (const head of ['password:\n', 'password=\n  ', '密码:\n', '"password":\r\n', 'DB_PASSWORD:\n\n', "'secret':\n"]) {
    for (const [open, close] of [['<b>', '</b>'], ['<code>', '</code>'], ['<span class="x">', '</span>'], ['(', ')'], ['（', '）'], ['[', ']'], ['{', '}'], ['<', '>'], ['**', '**'], ['_', '_']]) {
      for (const value of ['sunshine', '"sunshine"', '\\"sunshine\\"', "'\"sunshine\"'", '「sunshine」', '「Zq7fakeA9」', '“correct horse”', '芝麻开门', 'Zq7fakeA9']) {
        for (const after of ['', '\nafter', '; next', '。后面']) {
          const text = `${head}${open}${value}${close}${after}`;
          for (const t of [text, inJson(text)]) if (leaves(t) || redactSecrets(redactSecrets(t)) !== redactSecrets(t) || (after && !redactSecrets(t).includes(after.trim()))) leaks.push([t, redactSecrets(t)]);
        }
      }
    }
  }
  assert.deepEqual(leaks.slice(0, 8), []);
  for (const text of ['密码是\n[芝麻开门 sunshine]', '密码是 \n_芝麻开门 sunshine_', '密码是\n**芝麻开门**; next', '密码是\n<芝麻开门>。后面', '密码是\n{芝麻开门}, user: bob', 'token:\n<code>「Zq7fakeA9」</code>', 'token:\n<b>“Zq7fakeA9</b>', '密码:""芝麻开门""', "token:\n\n'isn't\nsunshine'"]) {
    for (const t of [text, inJson(text)]) assert.ok(!leaves(t), `${t} -> ${redactSecrets(t)}`);
  }
  for (const text of ['password:\n<b>Click reset</b>', 'password:\n<ul>\n<li>at least 8 characters</li>', 'password:\n<div class="x">', '密码:\n<b>必填</b>', 'password:\n<b>Note:</b> ask the admin']) {
    assert.equal(redactSecrets(text), text);
  }
});

test('in a string of JSON: an open quote takes its line, `=` and a line break go before a value', () => {
  assert.equal(redactSecrets(String.raw`{"text":"api_key:'correct horse\n- other"}`), String.raw`{"text":"api_key:[REDACTED]\n- other"}`);
  assert.equal(redactSecrets(String.raw`{"text":"password:“sunshine horse\n\nafter text"}`), String.raw`{"text":"password:[REDACTED]\n\nafter text"}`);
  assert.equal(redactSecrets("api_key:'correct horse\n- other"), 'api_key:[REDACTED] horse\n- other');
  for (const text of ['token=\n<code>sunshine</code>', '密码=\n芝麻开门 sunshine', '密码=\n芝麻开门; next', 'token=\nsunshine', 'token=~~~\nsunshine\n~~~', '密码是 ~~~sh\n芝麻开门\n~~~', '密码:```text\n""芝麻开门""\n```']) assert.ok(!/sunshine\\n|sunshine"|芝麻/.test(redactSecrets(inJson(text))), redactSecrets(inJson(text)));
});

test('a block of code with a longer fence, or in <pre>', () => {
  for (const [open, close] of [['````', '````'], ['~~~~~', '~~~~~'], ['````text', '````'], ['<pre>', '</pre>'], ['<pre class="x">', '</pre>']]) {
    for (const value of ['芝麻开门', 'sunshine', 'Zq7fakeA9']) {
      const text = `密码:\n${open}\n${value}\n${close}\nafter`;
      assert.equal(redactSecrets(text), `密码:\n${open}\n[REDACTED]\n${close}\nafter`);
      assert.equal(JSON.parse(redactSecrets(inJson(text))).text, `密码:\n${open}\n[REDACTED]\n${close}\nafter`);
    }
    assert.equal(redactSecrets(`password:${open}\nZq7fakeA9 more\nls\n${close}`), `password:${open}\n[REDACTED]\nls\n${close}`);
    assert.equal(redactSecrets(`password:\n${open}\nnpm run reset\n${close}`), `password:\n${open}\nnpm run reset\n${close}`);
  }
  // The shorter fence in it closes nothing.
  assert.equal(redactSecrets('密码:\n````\n```\nx Zq7fakeA9\n```\n````'), '密码:\n````\n```\n[REDACTED]\n```\n````');
});

test('8 digits after a lone `token` or `credentials` go, counts stay', () => {
  for (const name of ['token', 'Token', '令牌', 'credentials']) {
    for (const [between, tail] of [[': ', ''], [':', ', user: bob'], ['=', ''], [' = ', '\nafter'], [':\n', '\nafter'], [':\r\n  ', '\r\nafter'], [':\n\n', ''], ['=\n', '\nafter'], ['：', '。后面']]) {
      for (const digits of ['12345678', '1234567890123456']) {
        const text = `${name}${between}${digits}${tail}`;
        const want = `${name}${between}[REDACTED]${tail}`;
        assert.equal(redactSecrets(text), want);
        assert.equal(redactSecrets(want), want);
        assert.equal(JSON.parse(redactSecrets(inJson(text))).text, want);
      }
    }
    assert.deepEqual(JSON.parse(redactSecrets(`{"${name}":12345678,"b":1}`)), { [name]: '[REDACTED]', b: 1 });
    for (const [a, b] of [['[', ']'], ['**', '**'], ['<b>', '</b>'], ['```\n', '\n```']]) assert.ok(!redactSecrets(`${name}:\n${a}12345678${b}`).includes('12345678'), name + a);
    assert.deepEqual(JSON.parse(redactSecrets(`{"${name}": 12345678}`)), { [name]: '[REDACTED]' });
  }
  assert.equal(redactSecrets('credentials=1234567'), 'credentials=[REDACTED]');
  for (const text of ['credentials: 1234567', 'token: 1234567', 'token:\n1234567', '{"token":1234567}', 'token: 1,200', 'token: 12,345,678', 'token:\n12,345,678', 'tokens: 12345678', 'max_tokens: 12345678', '{"max_tokens": 16000000}', 'total_tokens=12345678', '{"tokens":12345678}', 'token: 用完了']) {
    assert.equal(redactSecrets(text), text);
    assert.equal(redactSecrets(inJson(text)), inJson(text));
  }
});

test('a value that starts with a word of a sentence: all of it goes when one of its words is not plain', () => {
  for (const [value, tail] of [['the Zq7fakeA9', ''], ['the Zq7fakeA9', ', user: bob'], ['the sunshine Zq7fakeA9 horse', '\nafter'], ['the 12345678', ''], ['the sun$hine', ''], ['the key (Zq7fakeA9)', ''], ['the p@ss word', '; user=bob'], ['<the Zq7fakeA9>', ''], ['the Zq7fakeA9', '。后面']]) {
    for (const head of ['password:', 'password: ', '密码：', '"password": ']) {
      assert.equal(redactSecrets(`${head}${value}${tail}`), `${head}[REDACTED]${tail}`);
      assert.equal(JSON.parse(redactSecrets(inJson(`${head}${value}${tail}`))).text, `${head}[REDACTED]${tail}`);
    }
  }
  for (const text of ['password:the sunshine', 'password:<the>', 'password: the one from the docs', 'password: must be at least 8 characters', 'password: use the `reset` command', 'password: is the first-time login', 'password: is stored in SHA-256 form', 'API_KEY: every speech goes out as an mp3/wav sample', 'password: must have 8-64 characters, one digit', '密码：at least 12 characters']) {
    assert.equal(redactSecrets(text), text);
    assert.equal(redactSecrets(inJson(text)), inJson(text));
  }
});

test('random strings behind a type, in lists and objects, behind marks', () => {
  const kept = ['**密码**是必填项，见 commit a1B2c3D4e5', '**password** is stored with a1B2c3D4e5', "{ credential: { value: 'm0-stored', source: 'file' } }", 'password: string = ""', 'const password: string = getPassword();', '{"password":{"type":"string","minLength":8}}', '{"password":{"value":"","label":"Password"}}', 'password => hash(password)', 'password => sha256Sum(password)', '(password) => password.length', 'password:\n- [ ] Reset it', 'password:- at least 8 characters', '**密码**是必填项', '**password** is required', 'password是（必填）', 'password: Optional[str] = None', 'password: str', 'passwords = ["admin", "root"]', 'password = [];', 'password = {};', 'const password = [ ];', 'let password: string[] = [];', '| password | note |\n|---|---|\n| required | at least 8 |', 'password:| required |', '{"password":{"$ref":"#/definitions/Password2Field"}}'];
  for (const text of kept) {
    assert.equal(redactSecrets(text), text);
    assert.equal(redactSecrets(inJson(text)), inJson(text));
  }
  for (const secret of ['Zq7fakeA9', 'fakeB8more9', 'fakeab12cd34ef56ab78cd90']) {
    for (const [before, after] of [['password: str = "', '"'], ["const password: string = '", "';"], ['password: str | None = "', '"'], ['password: Optional[str] = "', '"'], ['password: string="', '"'], ['password = ["', '"]'], ['password: ["admin", "', '"]'], ['{"password":["', '","root"]}'], ['{"password":{"value":"', '"}}'], ['{"password":{"type":"string","default":"', '","minLength":8}}'], ['password => ', ''], ['password = """\n', '\n"""'], ["password='''", "'''"], ['api_key:""', '""'], ['password:\\"sunshine\n', '\\"'], ['password:- ', ''], ['password:\n- [ ] ', ''], ['password:- [ ] ', ''], ['password:<pre>\n', '\n</pre>'], ['**密码**是 ', ''], ['**密码**是', '。'], ['**密码**是\n', ''], ['**密码**是 ```\n', '\n```'], ['**密码**是<b>', '</b>'], ['**password**是""', '""'], ['--password是', ''], ['--password是（', '）'], ['**密码**是(', ')'], ['password => \n', ''], ['credentials:\n```\n', ' sunshine\n```'], ['DB_PASSWORD=""sunshine ', '""'], ['password:\nZq7 ', ''], ['password:_"sunshine\n\n', '"_'], ['**password** is ', ''], ['password是（', '）'], ['密码是（', '）'], ['password:# ', ''], ['password:| ', ' |'], ['password:> ', ''], ['password:1. ', ''], ['password:sunshine ', '\nafter'], ['| user | password |\n|---|---|\n| bob | ', ' |\n| eve | none |'], ['| 密码 | 备注 |\n| :-- | --- |\n| root1 | x |\n| `', '` | x |'], ['token:\n```\nsunshine ', '\n```']]) {
      const text = `${before}${secret}${after}`;
      for (const t of [text, inJson(text)]) {
        const out = redactSecrets(t);
        assert.ok(!out.includes(secret), `${t} -> ${out}`);
        assert.equal(redactSecrets(out), out);
        if (t !== text) assert.equal(JSON.parse(out).user, 'bob');
      }
    }
  }
  assert.equal(redactSecrets('{"password":{"value":"Zq7fakeA9","n":1},"b":2}'), '{"password":{"value":"[REDACTED]","n":1},"b":2}');
  assert.equal(redactSecrets('password: str = "Zq7fakeA9"  # note'), 'password: str = "[REDACTED]"  # note');
  assert.equal(redactSecrets('| id | password | note |\n|---|---|---|\n| a1b2C3d4e5 | Zq7fakeA9 | x9Kfake2Lm |'), '| id | password | note |\n|---|---|---|\n| a1b2C3d4e5 | [REDACTED] | x9Kfake2Lm |');
});

test('a call that is open where the quote around its name ends: nothing after the quote goes', () => {
  for (const q of ["'", '"', '`']) {
    for (const key of ['密码', 'password', 'token']) {
      for (const inner of ['', 'name', 'a.b, c']) {
        const text = `{${q}${key}:load(${inner}${q}: 1}`;
        assert.equal(redactSecrets(text), text);
        assert.equal(redactSecrets(inJson(text)), inJson(text));
      }
      const out = redactSecrets(`{${q}${key}:load(Zq7fakeA9${q}: 1}`);
      assert.ok(!out.includes('Zq7') && out.endsWith(`${q}: 1}`), out);
    }
  }
  assert.equal(redactSecrets("password:load(name,'hunter2'"), 'password:[REDACTED]');
  assert.equal(redactSecrets("password:load('hunter2"), 'password:[REDACTED]');
});

test('a value that was cut: 4 characters or more before the mark of the cut go, 3 stay', () => {
  const value = 'Zq7fakeA9';
  for (const name of ['token：', 'token: ', 'credentials：', 'credentials:', 'token:\n', 'credentials:\n  ', 'DB_PASSWORD是', 'password是', 'api_key是', 'password是\n', 'token: "', 'token:\n- ']) {
    for (const mark of ['…', '...', ' …', '\n… [truncated]', '\n[output truncated; full output: /tmp/x]', '\n...[output excerpt truncated]...\nmore', '[...]']) {
      for (let n = 3; n <= value.length; n += 1) {
        const text = `${name}${value.slice(0, n)}${mark}`;
        for (const t of [text, inJson(text)]) {
          const out = redactSecrets(t);
          assert.equal(redactSecrets(out), out);
          assert.equal(out.includes(value.slice(0, 4)), false, `${t} -> ${out}`);
          if (n === 3 && !name.endsWith('"') && /^\s?…/.test(mark)) assert.equal(out, t);
          if (n > 3) assert.ok(!out.includes('Zq7') && out.includes('[REDACTED]') && (t === text ? out : JSON.parse(out).text).endsWith(mark), `${t} -> ${out}`);
        }
      }
    }
  }
  for (const name of ['password：', 'secret：', 'access_token：', 'token=']) for (const mark of ['…', '...']) for (let n = 1; n <= 9; n += 1) assert.ok(!redactSecrets(`${name}${value.slice(0, n)}${mark}`).includes(`${value.slice(0, n)}${mark}`));
  for (const text of ['token: 1200…', 'token: 1200...', '密码是必填…', 'token: 见文档...', 'password是 see the wiki…', 'token: 见第3章…', 'password是Zq7fa', 'token: args[1]…', 'token: used up...']) {
    assert.equal(redactSecrets(text), text);
    assert.equal(redactSecrets(inJson(text)), inJson(text));
  }
});

test('`… [cut N more characters …]` below a value is the mark of a cut, a line of its own is not', () => {
  for (const name of ['token: ', 'credentials: ', 'token：', 'DB_PASSWORD是', 'password是', '**密码**是', 'credentials=', 'token:\n']) {
    for (const mark of ['…', '...', '…\n后面的文字', '...\nuser: 你好', '\n… [cut 120 more characters; raise max_chars]', '\n… [cut 7 more characters (answer size limit)]', '\r\n… [cut 31000 more characters (answer size limit)]', '\n… [cut 9 more characters; raise max_chars]\nuser: 你好']) {
      for (const n of [4, 5, 6, 9]) {
        const text = `${name}${'Zq7fakeA9'.slice(0, n)}${mark}`;
        assert.equal(redactSecrets(text), `${name}[REDACTED]${mark}`);
        assert.equal(JSON.parse(redactSecrets(inJson(text))).text, `${name}[REDACTED]${mark}`);
      }
    }
  }
  for (const text of ['token: Zq7f\n…', 'token: Zq7f\n… and more', 'token: Zq7f\n...', 'token: Zq7\n… [cut 120 more characters; raise max_chars]', 'token: Zq7\n… [cut 1200 more characters (answer size limit)]', 'token: Zq7…\n后面的文字', 'DB_PASSWORD是Zq7…']) {
    assert.equal(redactSecrets(text), text);
    assert.equal(redactSecrets(inJson(text)), inJson(text));
  }
  for (const text of ['DB_PASSWORD是Zq7...', ...['password:', '密码:'].flatMap((name) => ['…', '...', '\n… [cut 9 more characters; raise max_chars]', '\n… [cut 44 more characters (answer size limit)]'].flatMap((mark) => ['Z', 'Zq', 'Zq7'].map((v) => `${name}${v}${mark}`)))]) {
    for (const t of [text, inJson(text)]) assert.ok(/\[REDACTED\]/.test(redactSecrets(t)) && !/Z/.test(redactSecrets(t)), `${t} -> ${redactSecrets(t)}`);
  }
});

test('`MY_KEY=` before marks: not less than before 0.3.6, and what looks random goes', () => {
  for (const name of ['MY_KEY', 'SIGNING_KEY', 'APP_KEY', 'API_KEY', 'DB_PASSWORD', 'APP_SECRET', 'CI_TOKEN']) {
    assert.ok(!redactSecrets(`${name}=""sunshine""`).includes('sunshine'));
    for (const [a, b] of [['| ', ''], ['# ', ''], ['<pre>\n', '\n</pre>'], ['```\n', '\n```'], ['````sh\n', '\n````'], ['~~~\n', '\n~~~'], ['""', '""']]) {
      const text = `${name}=${a}Zq7fakeA9${b}`;
      for (const t of [text, inJson(text)]) {
        assert.ok(!redactSecrets(t).includes('Zq7'), `${t} -> ${redactSecrets(t)}`);
        assert.equal(redactSecrets(redactSecrets(t)), redactSecrets(t));
      }
    }
  }
  for (const text of ['password: the version is v0.3.6', 'password: the PR is #79 today', 'password: see section 5.6 for it']) assert.equal(redactSecrets(text), text);
  assert.ok(!/dog|Zq7/.test(redactSecrets('password: my dog!9 Zq7fakeA9')));
});

test('what goes ends before the next name, and an arrow leads to quotes of several lines', () => {
  for (const tail of [' and --password:\t`Zq7fakeA9`', " | accessToken:\tZq7'mid9x and ", ' then password: hunter2x', ' api_key=x9Kfake2Lm', ' MYSQL_PWD是Zq7fakeA9', ' 新密码为 Zq7fakeA9']) {
    for (const lead of ['密码=\n芝麻Zq7fake', '密码=\r\n芝麻开门', '口令 =\n天王盖地虎 moonlight']) {
      const out = redactSecrets(inJson(`${lead}${tail}`));
      assert.ok(!/Zq7|hunter2|x9K|芝麻|天王/.test(out), out);
      JSON.parse(out);
    }
  }
  for (const name of ['密码', 'password', 'api_key', 'token']) {
    for (const sep of [' => ', ' => \n']) {
      for (const [a, b] of ['“”', '‘’', '「」', '『』']) assert.equal(redactSecrets(`${name}${sep}${a}Zq7fakeA9\n天王盖地虎${b} end`), `${name}${sep}${a}[REDACTED]${b} end`);
    }
  }
});

test('8 digits after `token` go in quotes inside marks as well', () => {
  for (const [a, b] of [['**', '**'], ['<b>', '</b>'], ['<code>', '</code>'], ['[', ']'], ['(', ')'], ['<', '>']]) {
    for (const [q, z] of [['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['"', '"'], ["'", "'"], ['“', '']]) {
      for (const text of [`token:\n${a}${q}12345678${z}${b}`, `token:\n${a}${q}12345678 sunshine${z}${b}`]) {
        for (const t of [text, inJson(text)]) assert.ok(!redactSecrets(t).includes('12345678'), `${t} -> ${redactSecrets(t)}`);
      }
      const usage = `token:\n${a}${q}1234567${z}${b}`;
      assert.equal(redactSecrets(usage), usage);
    }
  }
});

// ---- URLs that were cut in the password ----

test('a URL cut at any place in the password: only 1 to 5 digits, a port so far, stay', () => {
  for (const password of ['Zq7fakeA9Zq7fa', 'sunshine', '12345678', '123!Zq7fakeA9', '(Zq7;fake,A9)', 'pa:ss9', '$ummer?x=9#a', '芝麻开门']) {
    for (const head of ['postgres://u:', 'see redis://:', 'https://a.b-c:', 'DATABASE_URL=mysql://u:']) {
      for (let length = 1; length <= password.length; length += 1) {
        const cut = password.slice(0, length);
        const port = /^\d{1,5}!?$/.test(cut);
        for (const mark of ['', '…', '...']) {
          const out = redactSecrets(`${head}${cut}${mark}`);
          assert.equal(out, port ? `${head}${cut}${mark}` : `${head}[REDACTED]${mark}`, cut);
          assert.equal(redactSecrets(out), out);
        }
        const json = JSON.stringify({ url: head + cut, list: [head + cut, 1], n: 1 });
        const want = JSON.stringify({ url: head + (port ? cut : MARK), list: [head + (port ? cut : MARK), 1], n: 1 });
        assert.equal(redactSecrets(json), want);
        assert.equal(redactSecrets(JSON.stringify({ json })), JSON.stringify({ json: want }));
        // The JSON was cut too.
        if (!port) assert.equal(redactSecrets(json.slice(0, json.indexOf(head + cut) + head.length + cut.length)), `{"url":"${head}[REDACTED]`);
      }
    }
  }
});

test('a port, a stand-in for one and an address stay at the end of a text', () => {
  const after = (values) => values.map((value) => `http://localhost:${value}`);
  const ports = ['3', '3000', '65535'];
  const punctuation = ['', ')', '],', '.', '。', '）；', '…', '...', '**', '|', '>', ':', '!', '~', '-3005', '（开发）', '即可', '，然后登录', '，打开Chrome即可', '？x=1'];
  stays(after(ports.flatMap((port) => punctuation.map((end) => port + end))));
  stays(after(['3000?', '3000?x=1', '3000?x=1&y=ab', '3000#a', '3000#top)', '3306;databaseName=x', '3306;databaseName=x;user=sa', '3000,http', '6379,h2:6379', '6379,cache-b.example.com:6379,h3', '3000\n', '3000\r\n\t', '3000 ', raw`3000\n`, raw`3000\r\n`, '3000\n…']));
  const names = ['${PORT}', '${port}', '${process.env.PORT}', '${APP_PORT}', '$PORT', '$port', '$APP_PORT', '%PORT%', '{port}', '{{port}}', '{{ .Values.port }}', '<port>', '<PORT>', '<your-port>', 'PORT', ':port', '端口', '{端口}', '<端口>', '${端口}', 'xxxx', 'XXXX', 'NNNN', 'nn'];
  stays(after([...names, ...names.map((name) => `${name})。`), ...names.map((name) => `${name}，然后登录`), '*', '***']));
  stays(['<http://localhost:3000>', '**http://localhost:3000**', '`http://localhost:3000`', '“http://localhost:3000”', 'http://[::1]:3000', 'http://[::1', 'http://localhost', 'http://localhost:', 'http://h?t=12:x', 'jdbc:mysql://localhost:3306', 'redis://h1:6379,h2:6379', 'postgres://u:', 'note: x', 'postgres://u:Zq7fakeA9 next', 'f("http://h:%d")']);
  stays([raw`file://C:\work\a.txt`, raw`FILE://C:\work`, 'see file://C:x']);
});

test('what is no port goes, also before a line break at the end', () => {
  const passwords = ['123456', '123456，然后', '123!Zq7fakeA9', '123,Zq7fakeA9', '123,Zq7fakeA9:1', '123，Zq7fakeA9', '123，打开Zq7fakeA9', '12$ab', 'x', 'xxxxxx', 'aaaa', 'xxxx9', 'xxNN', '123#Zq7fakeA9', '123?Zq7fakeA9', '123?x=Zq7fakeA9', '123?x=1&y=Zq7fakeA9', '123;x=Zq7fakeA9', '芝麻开门', '${Zq7fakeA9', '${Zq7fakeA9}', '${PORT}Zq7fakeA9', '$portZq7fakeA9', '%Zq7fakeA9%', '*123', '*Zq7', 'Zq7:fakeA9', '[Zq7fakeA9'];
  goes(passwords.flatMap((password) => ['', '\n', '\r\n', ' \t', '\n…', raw`\n`, raw`\r\n`, raw`\t…`].map((end) => `postgres://u:⟦${password}⟧${end}`)));
  goes(['xfile://u:⟦Zq7fakeA9⟧']);
});

test('a cut URL in JSON with a line break and a backslash: the second run changes nothing', () => {
  for (const end of ['\n\\', '\n9=}=a\\', 'Zq7fakeA9\\', 'Zq7fakeA9\\\\']) {
    const out = redactSecrets(JSON.stringify({ u: `http://h:${end}`, k: 1 }));
    assert.equal(JSON.parse(out).k, 1);
    assert.ok(!shows(out), out);
    assert.equal(redactSecrets(out), out);
  }
});

test('many cut URLs: linear', () => {
  for (const unit of ['a://b:', 'a://b:c', '"a://b:c",', 'a://b:c" ', 'a://b:1,c:2,', 'a://b:port', 'a://b:c\\n', 'a://b:c   ', 'a://b:c……', 'a://', '"   ']) {
    const cost = (length) => {
      const text = unit.repeat(length / unit.length);
      let best = Infinity;
      for (let i = 0; i < 3; i += 1) {
        const t = performance.now();
        redactSecrets(text);
        best = Math.min(best, performance.now() - t);
      }
      return best;
    };
    const small = Math.max(2, cost(25_000));
    const big = cost(200_000);
    assert.ok(big < Math.max(400, small * 24), `${unit}: ${small.toFixed(1)} ms, 8 times as long: ${big.toFixed(1)} ms`);
  }
});

// ---- after an escape ----

const R = 'Zq7fakeA9b'.repeat(4);
/** For each rule in turn: a text it changes, no word about secrets around it. */
const SAMPLES = [
  `DB_PASSWORD=("a ${R}")`, `--password=${R}`, raw`A_KEY=\"Zq7fakeA9b\"`, `A_KEY=\\"a b\n${R}\\"`, `A_KEY=""${R}""`, `A_KEY=| ${R}`, `A_KEY=${R}`,
  `-----BEGIN PRIVATE KEY-----\n${R}\n-----END PRIVATE KEY-----`, `Authorization: Bearer ${R}`, `Bearer ${R}`, 'postgres://u:Zq7fakeA9b@h/db', `password=${R}`,
  `sk-${R}`, `ghp_${R}`, `sk_live_${R}`, `glpat-${R}`, `hf_${R}`, 'AKIAZQ7FAKEA9BCDEFGH', `tvly-${R}`, `AIza${R.slice(0, 35)}`, `eyJhbGciOiJI.eyJzdWIiOiIx.${R}`,
  'redis://:Zq7fakeA9b@h', 'https://Zq7fakeA9b@h/x', 'postgres://u:Zq7fakeA9b', `https://h/x?token=${R}`,
  `psk-${R}`, `github_pat_${R}`, 'ASIAZQ7FAKEA9BCDEFGH', `x_tvly-${R}`, `x_AIza${R.slice(0, 35)}`, `x_eyJhbGciOiJI.eyJzdWIiOiIx.${R}`, `xoxa-${R}`,
  `rk_live_${R}`, `whsec_${R}`, `x_glpat-${R}`, `npm_${R}`, `x_hf_${R}`, `gho_${R}`,
  `Authorization: Basic ${R}`, `Cookie: a=${R}`, `curl -u bob:${R} x`, `mysql -p${R} x`, `AccountKey=${R}`,
];
const shows = (text) => /Zq7fake|ZQ7FAKE/.test(text);

test('every rule has a sample of its own', () => {
  assert.equal(SAMPLES.length, SECRET_PATTERNS.length, 'a new rule needs a sample in SAMPLES at its place');
  SECRET_PATTERNS.forEach((rule, i) => {
    const out = typeof rule === 'function' ? rule(SAMPLES[i]) : SAMPLES[i].replace(...rule);
    assert.ok(!shows(out), `rule ${i}: ${SAMPLES[i]}`);
  });
});

test('right after \\n, \\r\\n or \\t in JSON: whole, cut at either end, or in a log', () => {
  const shown = [];
  // A cut URL counts only where the text ends.
  for (const sample of SAMPLES.filter((text) => !/^postgres:[^@]*$/.test(text))) {
    for (const before of ['\n', '\r\n', '\t', '\n\n', '\n\t', 'x\n', '。\n']) {
      let json = `note:${before}${sample}\nend`;
      for (let layer = 1; layer <= 5; layer += 1) {
        json = JSON.stringify({ text: json, u: 'b' });
        const out = redactSecrets(json);
        if (shows(out)) shown.push(`${layer}: ${json}`);
        let inner = out;
        // Deeper than 4 it is read as it stands: nothing shows, but it need not parse.
        for (let i = 0; layer <= 4 && i < layer; i += 1) {
          const parsed = JSON.parse(inner);
          assert.equal(parsed.u, 'b');
          inner = parsed.text;
        }
        if (layer <= 4) assert.match(inner, /^note:[\s\S]*\nend$/);
        assert.equal(redactSecrets(out), out);
        const secret = json.search(/Zq7fake|ZQ7FAKE/);
        for (const cut of [json.slice(0, json.lastIndexOf('end') + 3), json.slice(0, json.lastIndexOf('end') - 1).replace(/\\+$/, ''), json.slice(json.indexOf('note') + 2), `…${json.slice(json.indexOf('note') + 2, secret + 60)}`, `msg=${json.slice(json.indexOf('note'), json.lastIndexOf('end') + 3)}`]) {
          const left = redactSecrets(cut);
          if (shows(left)) shown.push(`${layer} cut: ${cut} -> ${left}`);
        }
      }
    }
  }
  assert.deepEqual(shown.slice(0, 10), [], `${shown.length} texts`);
});

test('strings with escapes and nothing secret, and paths, keep every byte', () => {
  for (const text of [
    raw`C:\new\token_dir`, raw`D:\tsk-notes`, raw`D:\tsk-notes-2024-backup`, raw`cd D:\new\tsk-notes-2024-list`, raw`docs\tsk-notes-2024.md`, raw`\\host\nsk-files-2024`, raw`{"a":"D:\\tsk-notes-2024-backup"}`,
    raw`{"a":"D:\tsk-notes-2024-backup"}`, raw`~\nsk-files-2024\a`, raw`{"a":"x\ny\/\u4e2d\"z\"","b":["\\d+\n"]}`, raw`print("a\n\tb")`, raw`/\btask-list-item\b/`, raw`{"a":"one\nrisk-assessment"}`,
  ]) assert.equal(redactSecrets(text), text);
  assert.equal(redactSecrets(raw`"C:\new\token=x"`), raw`"C:\new\token=[REDACTED]"`);
  assert.ok(!shows(redactSecrets(raw`D:\tsk-${R}`)));
  assert.ok(!shows(redactSecrets(raw`{"a":"see C:\new\token=x\nsk-${R}"}`)));
});

test('what goes up to the end of a line stops before the next name', () => {
  const shown = [];
  const heads = [
    'password: sunshine( and , ', '密码=sunshine( and , ', 'secret:\nsunshine( and , ', 'password=load(a, ', '密码:sunshine(，', // a call never closed
    'password:the x9Hfake2Lm and ', 'password: <the x9Hfake2Lm ', // a sentence
    "password:'sunshine and star, ", "password:'sunshine and star ", '密码:“sunshine star ', // a quote never closed
    'password:\n```\nx9Hfake2Lm and ', // a line of a block
    'password:sunshine x9Hfake2Lm ', '密码=\n芝麻 开门 吧 ', // the words after the first one
    'password => x9Hfake2Lm ', 'password: **x9Hfake2Lm ', 'password:\n- x9Hfake2Lm ', 'password:\n> x9Hfake2Lm ', 'password: x9Hf… ', 'password: str = x9Hfake2Lm, ', "authToken: 'sunshine; ",
  ];
  const names = ['api_key:', 'DB_PASSWORD:', '密码:', '密码是', '令牌:', 'secret =', '**api_key**:', 'api_key: |', 'api_key:  ', 'api_key: ```'];
  for (const head of heads) for (const name of names) for (const value of ['Kd83hfakeQ2', '"Kd83hfakeQ2"']) {
    const text = `${head}${name}\n${name.endsWith('|') ? '  ' : ''}${value}${name.endsWith('`') ? '\n```' : ''}`;
    for (const written of [text, `${text}\nend`, JSON.stringify({ t: text }), JSON.stringify({ t: JSON.stringify({ t: text }) }), `x="a\\n${text}`]) {
      const out = redactSecrets(written);
      if (out.includes('Kd83')) shown.push(`${written} -> ${out}`);
      // A block of YAML goes on the line of its name, then a string that was cut is one line longer: `load(a, api_key: [REDACTED]`.
      if (!(written.startsWith('x=') && head.includes('load(') && name.endsWith('|'))) assert.equal(redactSecrets(out), out);
    }
  }
  assert.deepEqual(shown.slice(0, 10), [], `${shown.length} texts`);
  assert.equal(redactSecrets('password: sunshine( and , api_key:\nKd83hfakeQ2'), 'password: [REDACTED] api_key:\n[REDACTED]');
});

test('a quote in a value before a written \\n opens no string of JSON', () => {
  assert.equal(redactSecrets(raw`authToken: 'sunshine; ; token="sunshine'\n`), raw`authToken: '[REDACTED]'\n`);
  // In the quotes of anything else it does.
  assert.equal(redactSecrets('const reason = `cut near password="demo example val\\\\`\nnext()'), 'const reason = `cut near password=[REDACTED]\nnext()');
  assert.equal(redactSecrets(raw`secret: 'Zq7fakeA9(; DB_PASSWORD = Zq7fakeA9\n", secret：芝麻开门' the wiki`), "secret: '[REDACTED]' the wiki");
  assert.ok(!redactSecrets('token="sunshine\\n; access_token=`芝麻开门\\n\\n 密码: |\n  芝麻开门\n').includes('芝麻'));
});

test('names in names: as fast as one after the other, and nothing missed', () => {
  const time = (text) => {
    let best = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const t = performance.now();
      redactSecrets(text);
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  const flat = time('{"token":1,'.repeat(20000));
  for (const unit of ['{"token":{', '{"password":[', '{"a":{"password":{']) for (const front of ['', 'password="']) {
    const took = time(front + unit.repeat(Math.ceil(200000 / unit.length)));
    assert.ok(took < 10 * flat + 150, `${front}${unit}: ${took.toFixed(0)} ms, ${flat.toFixed(0)} ms for a flat one`);
  }
  for (const deep of [1, 10, 300, 390, 500, 1000]) assert.ok(!redactSecrets(`${'{"token":{'.repeat(deep)}"a":"Zq7fakeA9bKd83hf"${'}}'.repeat(deep)}`).includes('Zq7fake'), `${deep} deep`);
});

test('marks and quotes right after `DB_PASSWORD=` and `--password=`', () => {
  const shown = [];
  const X = 'Zq7fakeA9b';
  const values = ['**`x`**', '<code>`x`</code>', '**"x"**', '("a x")', '(“a x”)', '(`x`)', '- x', '> x', '~~~\nx\n~~~', '<pre>\nx\n</pre>', '```\nx\n```',
    raw`\"a x\"`, raw`\"a x`, raw`\'a x\'`, `${raw`\"a x`}\ny Kd83hfake\\"`, `${raw`\"a`}\nx\ny\\"`];
  for (const name of ['DB_PASSWORD=', 'password=', 'API_KEY=', '--password=']) for (const value of values) for (const after of ['', '\nnext line', '\napi_key: Zq7fakeA9b']) {
    const text = `${name}${value.replace('x', X)}${after}`;
    for (const written of [text, JSON.stringify({ t: text }), JSON.stringify({ t: JSON.stringify({ t: text }) })]) {
      const out = redactSecrets(written);
      if (/Zq7fake|Kd83/.test(out) || (after === '\nnext line' && !out.includes('next line'))) shown.push(`${written} -> ${out}`);
      assert.equal(redactSecrets(out), out);
      if (written.startsWith('{')) JSON.parse(out);
    }
  }
  assert.deepEqual(shown.slice(0, 10), [], `${shown.length} texts`);
  assert.equal(redactSecrets('DB_PASSWORD=**`sunshine`**'), 'DB_PASSWORD=[REDACTED]'); // as `api_key=**`sunshine`**`
  assert.equal(redactSecrets('MY_KEY=**`Zq7fakeA9b`**'), 'MY_KEY=**`[REDACTED]`**');
  for (const [name, command] of [['KEY', 'npm start'], ['SIGNING_KEY', 'npm run build'], ['A_KEY', 'B=1 node x.js']]) assert.ok(redactSecrets(`${name}="" ${command}`).endsWith(` ${command}`));
});

test('`credentials => x`, 8 digits in a block, a quote never closed in JSON', () => {
  for (const name of ['token', 'credentials', 'password']) {
    assert.equal(redactSecrets(`${name} => Zq7fakeA9b`), `${name} => [REDACTED]`);
    assert.equal(redactSecrets(`${name} => 12345678, ok`), `${name} => [REDACTED], ok`);
    for (const text of [`${name} => load(name)`, `${name} => sunshine`, `${name} => { user }`, `${name} => name.value`]) assert.equal(redactSecrets(text), text);
  }
  assert.equal(redactSecrets('token => 1234567'), 'token => 1234567');
  for (const name of ['token:', 'credentials: ']) for (const [open, close] of [['<pre>', '</pre>'], ['~~~', '~~~'], ['```', '```']]) for (const quote of ['“', '"', "'", '`', '']) {
    const text = `${name}${open}\n${quote}12345678\n${close}`;
    for (const written of [text, JSON.stringify({ t: text })]) assert.ok(!redactSecrets(written).includes('12345678'), written);
  }
  for (const quote of ["'", '"', '“']) for (const join of [', ', ' ', ' | ']) for (const colon of [':', ': ', '：', '=']) {
    const out = redactSecrets(JSON.stringify({ t: `password是${quote}a Zq7fakeA9${join}api_key${colon}Zq7fakeB9,"Zq7fakeC9 | auth_token: 'Zq7fakeD9\n\n`, u: 'b' }));
    assert.ok(!out.includes('Zq7fake'), out);
    assert.equal(JSON.parse(out).u, 'b');
  }
  assert.equal(redactSecrets('api_key: Zq7fakeB9,"user1234abcd":"bob"'), 'api_key: [REDACTED],"user1234abcd":"bob"');
});

test('what the last version hid is hidden: the first word after `密码是` in JSON, brackets after `=>`', () => {
  const json = (text) => JSON.stringify({ t: text });
  for (const gap of ['\n', '\n\n']) for (const rest of [' sunshine', '; next']) {
    const text = `密码是${gap}芝麻开门${rest}`;
    assert.equal(redactSecrets(json(text)), json(`密码是${gap}[REDACTED]${rest}`));
    assert.equal(redactSecrets(json(json(text))), json(json(`密码是${gap}[REDACTED]${rest}`)));
  }
  assert.ok(!redactSecrets(json('密码是\n芝麻开门，然后')).includes('芝麻'));
  for (const note of ['请在设置里改', '必填']) assert.equal(redactSecrets(json(`密码是\n${note}`)), json(`密码是\n${note}`));
  for (const name of ['password', 'secret', 'api_key']) {
    for (const word of ['sunshine', 'Zq7fakeA9']) for (const [open, close] of ['()', '[]', '{}']) assert.equal(redactSecrets(`${name}=>${open}${word}${close}, ok`), `${name}=>${open}[REDACTED]${close}, ok`);
    assert.equal(redactSecrets(`${name}=>{Zq7fakeA9 getPass(user, id)}`), `${name}=>{[REDACTED] getPass(user, id)}`);
    for (const code of ['hash(password)', '{return hash(password)}', '(await load())', '(load(name))', '(name)=>load(name)', '(a, b) => load(a)', '{ user: 1 }', '(name).trim()']) assert.equal(redactSecrets(`${name}=>${code}`), `${name}=>${code}`);
  }
  for (const code of ['token=>{user}', 'authToken=>(name)', '密码=>(name)']) assert.equal(redactSecrets(code), code);
  assert.ok(!redactSecrets('token:\n\n\'"# note # note isn\'t\nsunshine"\'').includes('isn'));
});

test('marks with quotes in them after `DB_PASSWORD=`: all of what they close, whatever is between', () => {
  for (const name of ['DB_PASSWORD=', '--password=', 'NPM_TOKEN=', 'API_KEY=', 'SIGNING_KEY=', 'DB_PASSWORD = ', 'DB_PASSWORD=\n', 'API_KEY=\n', 'SIGNING_KEY=\n']) {
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}'], ['<', '>'], ['（', '）'], ['【', '】'], ['**', '**'], ['<b>', '</b>']]) {
      for (const [q, e] of [['"', '"'], ["'", "'"], ['`', '`'], ['“', '”'], ['\\"', '\\"']]) for (const value of [R, `a ${R}`, `${R} a`]) {
        const text = `${name}${open}${q}${value}${e}${close} user=bob`;
        assert.ok(!shows(redactSecrets(text)) && redactSecrets(text).endsWith(' user=bob'), redactSecrets(text));
        assert.ok(!shows(redactSecrets(JSON.stringify({ t: text }))));
      }
      for (const text of [`${name}${open}\\"a","${R}\\"${close}`, `${name}${open}"k":"${R}"${close}`, `${name}${open}"${R}","${R}"${close}`]) for (const t of [text, JSON.stringify({ t: text })]) assert.ok(!shows(redactSecrets(t)), t);
    }
    if (!name.startsWith('SIGNING_KEY=')) assert.ok(!shows(redactSecrets(`${name}1. ${R}`)));
  }
  for (const text of [`DB_PASSWORD=['${R}\nisn't']`, `DB_PASSWORD=('a\nisn't ${R}')`, `DB_PASSWORD=['${R} isn't]`, `DB_PASSWORD=['a ${R}`]) assert.ok(!shows(redactSecrets(text)), text);
  assert.ok(!shows(redactSecrets(JSON.stringify({ t: `--password=\n<a":1,"b":"${R}>` }))));
  assert.equal(redactSecrets('password:\n<a>'), 'password:\n<a>');
  assert.equal(redactSecrets('PRIMARY_KEY = ["id", "name"]'), 'PRIMARY_KEY = [REDACTED] "name"]');
});
