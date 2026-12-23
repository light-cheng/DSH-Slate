// SPEC §5.6: values by the name of their key. `[input]` stays as it is; `[input, output]` with
// `[R]` for `[REDACTED]`. The numbered cases are the list agreed with DSH-Mem0 (2026-12-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from '../src/redact.js';

const raw = String.raw;
const lines = (n) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n');

const AGREED = {
  1: ["密码: 'aaa bbb'", "密码: '[R]'"],
  2: ['密码："aaa，bbb"', '密码："[R]"'],
  3: ['密码: “aaa bbb”', '密码: “[R]”'],
  4: ['密码是 "aaa bbb"', '密码是 "[R]"'],
  5: ['密码: "aaa\nbbb"', '密码: "[R]"'],
  6: ['密码：aaa,bbb', '密码：[R]'],
  7: ['密码=“aaa bbb”', '密码=“[R]”'],
  8: [raw`password=\"x\"`, raw`password=\"[R]\"`],
  9: [raw`password=\'x\'`, raw`password=\'[R]\'`],
  10: [raw`password=\"aaa bbb\"`, raw`password=\"[R]\"`],
  11: [raw`password: \"x\"`, raw`password: \"[R]\"`],
  12: [raw`AWS_SECRET_ACCESS_KEY=\"x\"`, raw`AWS_SECRET_ACCESS_KEY=\"[R]\"`],
  13: [raw`db_password=\"aaa bbb\"`, raw`db_password=\"[R]\"`],
  14: ['token: “aaa bbb”', 'token: “[R]”'],
  15: ['“password”: “aaa bbb”', '“password”: “[R]”'],
  16: ['token: `aaa`', 'token: `[R]`'],
  17: ['`password`: `aaa`', '`password`: `[R]`'],
  18: ['password=「aaa bbb」', 'password=「[R]」'],
  19: ['password=“aaa\nbbb”', 'password=“[R]”'],
  20: ['password="aaa\n\nbbb"', 'password="[R]"'],
  21: [`password="${lines(65)}\nend"`, 'password="[R]"'],
  22: [`password="${lines(70)}\nend"`, 'password="[R]"'],
  23: [`password="a\n${'x'.repeat(4100)}"`, 'password="[R]"'],
  24: ['password="aaa\nprose goes on'],
  25: ['token: abcdefgh'],
  26: ['token: 12345678'],
  27: ['user_token = abcdef', 'user_token = [R]'],
  28: ['pwd: hunter2', 'pwd: [R]'],
  29: ['db_password=\nZq8kfake1', 'db_password=\n[R]'],
  30: ['dbtoken="x"', 'dbtoken="[R]"'],
  31: ['password => "x"', 'password => "[R]"'],
  32: ['password := "x"', 'password := "[R]"'],
  33: ['--password x', '--password [R]'],
  34: ['<password>x</password>', '<password>[R]</password>'],
  35: ['password is Zq8kfake1', 'password is [R]'],
  36: ['| password | Zq8kfake1 |', '| password | [R] |'],
  37: ['密码 Zq8kfake1', '密码 [R]'],
  38: ['passphrase=x passcode=x', 'passphrase=[R] passcode=[R]'],
  39: ['pass=x'],
  40: ['{"token": 12345678}'],
  41: ['{"password": 12345678}', '{"password": "[R]"}'],
  42: ['db_password=getPwd(1)'],
  43: ['db_password=config.db.pwd'],
  44: ['凭证=x 密钥=x', '凭证=[R] 密钥=[R]'],
  45: ['密钥：Zq8kfake1', '密钥：[R]'],
  46: ['api key: Zq8kfake1', 'api key: [R]'],
  47: ['db_passwords=x'],
  48: ['password: null'],
  49: ['password: string;'],
  50: ['accessToken: string;'],
  51: ['access_token: 1200'],
  52: ['password: undefined, x: 1'],
  53: ['password: true'],
  54: ['password: ${DB_PASSWORD}'],
  55: ['password=$DB_PASSWORD'],
  56: ['password: <password>'],
  57: ['password=getPassword()'],
  58: ['password: config.db.password'],
  59: ['password: str | None = None'],
  60: ['"access_token": "1200"'],
  61: ['password === other'],
  62: ['if (password == x)'],
  63: ['const password = req.body.password'],
  64: ['password:\n  explain how to reset it'],
  65: ['password:\nexplain how to reset it'],
  66: ['password: required'],
  67: ['Password: at least 8 characters'],
  68: ['密码：至少 8 位'],
  69: ['密码：必填'],
  // Was kept; since 2026-12-24 a value in Chinese goes unless it reads like a note.
  70: ['密码:\n  说明文字', '密码:\n  [R]'],
  71: ['密码是 8 位以上'],
  72: ['口令为 null'],
  73: ['password: 见文档'],
  74: ['secret: see the docs'],
  75: ['密码：空'],
  76: ['credential: the user must sign in'],
  77: ['db_password: the one from the docs'],
};

const REDACTED = {
  '为 and curly quotes': ['密码为“aaa bbb”', '密码为“[R]”'],
  'full-width colon': ['password：Zq7fakeA9', 'password：[R]'],
  'full-width colon, quotes': ['password："aaa bbb"', 'password："[R]"'],
  'full-width equals sign': ['密码＝Zq7fakeA9 password＝Zq7fakeA9 密码＝x', '密码＝[R] password＝[R] 密码＝[R]'],
  'full-width colon, quoted key': ['"密码"："x" "password"："x"', '"密码"："[R]" "password"："[R]"'],
  'comma, semicolon inside': ['密码是Zq7,fake;A9', '密码是[R]'],
  'comma at the end': ['password: hunter2, then 密码：hunter2, then', 'password: [R], then 密码：[R], then'],
  'next key stays': ['token=ab,user=bob 密码：ab,用户：bob', 'token=[R],user=bob 密码：[R],用户：bob'],
  'other Chinese names': ['API密钥：Zq7fakeA9b8 令牌：Zq7fakeA9b8 秘钥=x', 'API密钥：[R] 令牌：[R] 秘钥=[R]'],
  'escaped value, key without quotes': [raw`{password:\"aaa bbb\"}`, raw`{password:\"[R]\"}`],
  'escaped value in a JSON string': [raw`{"a":"密码: \"aaa bbb\"","b":"c"}`, raw`{"a":"密码: \"[R]\"","b":"c"}`],
  'Chinese prefix, quoted': ['{"数据库password": "x"}', '{"数据库password": "[R]"}'],
  'no boundary': ['dbpassword=x mypasswd: x usertoken=x MYSQLPASSWORD: x appsecret=x', 'dbpassword=[R] mypasswd: [R] usertoken=[R] MYSQLPASSWORD: [R] appsecret=[R]'],
  'curly quotes': ['password: “aaa bbb” 密码：‘aaa bbb’ token=「aaa bbb」', 'password: “[R]” 密码：‘[R]’ token=「[R]」'],
  'curly quotes, apostrophe': ['password: ‘it’s x’ b', 'password: ‘[R]’ b'],
  backticks: ['密码: `aaa bbb` password: `x` `password: "aaa bbb"`', '密码: `[R]` password: `[R]` `password: "[R]"`'],
  'space or mark first': ['密码: " aaa bbb" 密码: ",aaa bbb"', '密码: "[R]" 密码: "[R]"'],
  'two joined by a word': ['密码: "a b"和口令: "c d"', '密码: "[R]"和口令: "[R]"'],
  'text right after the quote': ['密码: "a b"-KEEP 密码: "a b"/old', '密码: "[R]"-KEEP 密码: "[R]"/old'],
  'more of the word after the quote': ['密码: "aaa"bbb c password="aaa"bbb c', '密码: "[R]" c password="[R]" c'],
  'Chinese key, blank line': ['密码: "aaa\n\nbbb", c', '密码: "[R]", c'],
  'Markdown around the key': ['**password**: x **密码**：x **密码：** x', '**password**: [R] **密码**：[R] **密码：** [R]'],
  'a dollar sign is no variable': ['password=$ecret9! pwd=$ecret1 token={abc123}', 'password=[R] pwd=[R] token=[R]'],
  'a path under another key': ['db_pwd=/abc123 pwd=/abc123', 'db_pwd=[R] pwd=[R]'],
  'short dotted token': ['token=ab1.cd2.ef3 password=sun.shine', 'token=[R] password=[R]'],
  'named key, weak value': ['db_pwd: 12345678 user_token: abcdef auth_token: abc client-secret: abc', 'db_pwd: [R] user_token: [R] auth_token: [R] client-secret: [R]'],
  'plain word': ['password: sunshine password=string', 'password: [R] password=[R]'],
  'Chinese and more': ['密码：芝麻123 密码：芝麻开门123 密码：至少abc123', '密码：[R] 密码：[R] 密码：[R]'],
  'Chinese in quotes': ['密码：“芝麻开门” 密码="空"', '密码：“[R]” 密码="[R]"'],
  'value on the next line': ['password:\n  hunter2\nb', 'password:\n  [R]\nb'],
  'command line': ['app --db-password abc --pwd x', 'app --db-password [R] --pwd [R]'],
  'element on the next line': ['<dbPassword>\n x\n</dbPassword>', '<dbPassword>[R]</dbPassword>'],
  'table, Chinese': ['| 密码 | `Zq8kfake1` | b |', '| 密码 | `[R]` | b |'],
  'YAML in a quote': ['> password: |\n>   aaa\n>   bbb\n> user: bob', '> password: [R]\n> user: bob'],
  'YAML in a nested quote': ['> > db:\n> >   密码: |\n> >     aaa\n> >\n> >     bbb\n> > 正文', '> > db:\n> >   密码: [R]\n> > 正文'],
  'unclosed, first word': ['password="Zq8kfake1 and so on\nnext', 'password=[R] and so on\nnext'],
  'unclosed, quoted words later': ['password="aaa then he said "hello" to me', 'password=[R] then he said "hello" to me'],
  'unclosed, Chinese': ['密码: "aaa 见 "(附录)" 里', '密码: [R] 见 "(附录)" 里'],
  'scheme before the token': ['access_token: Bearer abcdef1234567890xyz b', 'access_token: Bearer [R] b'],
  'Chinese is/为 after an English key': ['password是Zq7fakeA9 token 为 Zq7fakeA9', 'password是[R] token 为 [R]'],
  'a literal in a comparison': ['if (password == "hunter2") token==Zq7fakeA9', 'if (password == "[R]") token==[R]'],
  'the next key right after a value': ['密码：hunter2|{token: "aaa\nbbb"}', '密码：[R]{token: "[R]"}'],
  'cut off at the end': ['a password: "aaa bbb ccc', 'a password: "[R]"'],
  'shell, a scheme': ['DB_PASSWORD=Bearer abcdef1234567890xyz --token = "aaa bbb" b', 'DB_PASSWORD=Bearer [R] --token = "[R]" b'],
  'braces inside': ['token=${TOKEN}abc-9 b', 'token=[R] b'],
};

const KEPT = {
  prose: '忘记密码：点这里重置',
  'length, no spaces': '密码：至少8位 密码是8-16位 密码: 8位以上',
  'length, English': 'password: 8 characters or more',
  'Chinese, notes': '忘记密码：点这里重置 忘记密码：联系管理员 重置密码：去设置里改 密码：必填 密码：空 密码=无 密码：请输入密码 密码是必填项 token：空 密码为空',
  'label in JSON': '{"label":"密码:","x":"y"} {"x":"password: ","y":"z w"}',
  'label in a sentence': '提示"请输入密码："，然后点"确定"',
  'label in HTML': '<input placeholder="密码:">说明 一 "x"',
  ternary: 'ok ? "请输入密码" : "取消"',
  empty: '密码: "" b password=\'\' token=“”',
  'other names': 'tokenizer: x1 max_tokens=x1 passwordless=x secretary: abcd1234 tokenize("x")',
  types: 'password: string | null; token: Uint8Array; secret?: string; password: Optional[str] = None, idToken: IdToken',
  variables: 'password=%PASSWORD% password=$env:DB_PASSWORD password={{password}} password: <your password> password=$1 password: ${{ secrets.DB }}',
  properties: "password: process.env.DB_PASSWORD, password = ENV['X'] password=$_POST['password'] password: this.password",
  expressions: "const initToken = typeof x === 'string' ? x : ''; token = await load(); apiKey: new Key(x)",
  'workflow, CSS': 'id-token: write\n颜色 token：`--dsw-label-{1,2}`',
  comparisons: 'password==x password !== y password === "x"',
  arrow: 'const f = password =>\n  check(password)',
  object: 'password: { type: "text" }, {"password": {"min": 8}} password: [',
  'next line is a key': 'credential:\n  user: bob',
  'table head': '| password | string |\n| 密码 | 说明 |\n| password | description |',
  element: 'type <password> here, <password></password>',
  'Chinese, then a word': '密码 sha256 加密，密码 见 README',
  'unclosed, lines': 'password="aaa\n\nuser="bob"\n\n"x", y',
  'usage numbers': 'token: 1200 令牌：1200 max_token = 4096 token: 12345678 access_token: 1200 access_token=1234567 token: "850" {"token":"1,200"} "access_token": "1234567"',
};

const full = (text) => text.replaceAll('[R]', '[REDACTED]');
const table = (cases) => () => {
  const wrong = [];
  for (const [name, [input, want = input]] of Object.entries(cases)) {
    const got = redactSecrets(input);
    if (got !== full(want)) wrong.push({ name, input: input.slice(0, 200), got: got.slice(0, 200), want });
    else if (redactSecrets(got) !== got) wrong.push({ name, once: got, twice: redactSecrets(got) });
  }
  assert.deepEqual(wrong, []);
};

test('the cases agreed with Mem0', table(AGREED));
test('values that are redacted', table(REDACTED));
test('text that stays', table(Object.fromEntries(Object.entries(KEPT).map(([k, v]) => [k, [v]]))));

test('a value of some megabytes goes, the text around it stays', () => {
  const long = 'aaa '.repeat(1_000_000);
  for (const [open, close] of ['""', "''", '``', '“”', '「」']) {
    for (const key of ['password=', '密码: ', 'token：']) {
      assert.equal(redactSecrets(`head ${key}${open}${long}${close} tail`), `head ${key}${open}[REDACTED]${close} tail`);
      assert.equal(redactSecrets(`head ${key}${open}${long}\n\nend${close}\ntail`), `head ${key}${open}[REDACTED]${close}\ntail`);
    }
  }
});

test('cost is linear in long names and repeated words', () => {
  const cost = (text) => {
    let best = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const t = performance.now();
      redactSecrets(text);
      best = Math.min(best, performance.now() - t);
    }
    return best;
  };
  for (const unit of ['密码是', '密码为', 'password是', '密码改', '密码（', 'password (', 'a.', 'a+', 'password=“a', 'password=“a ', 'password=‘a ', 'password=「a ', 'token: "a, ', '`password`:`', 'eyJaaaaaaaa-', 'eyJaaaaaaaa_', 'a_', 'A_', '_', 'a_TOKEN', 'curl ', 'mysql ', 'cookie', '-----BEGIN PRIVATE KEY-----', '密码', '密码 ', '密码: "a', "password='a ", 'password="a"b"', '密码: "a b"好', '"密码', '“password', '`token`:`', '<password>', '| password | a', 'password: {', 'token=(', 'token=a,', 'password\n', 'password:\n', '--password ', 'password is ', '**密码', '> password: |\n', 'password=“a\n\n', 'token=$', 'token={{', 'password: a.']) {
    // The end of the line matters: a look for a closing quote stops there.
    for (const [end, n] of [['', 200_000], ['\n', 200_000], [' and more text，然后。\nnext "line" (x)\n', 100_000]]) {
      const small = Math.max(2, cost(unit.repeat(n / 8 / unit.length) + end));
      const big = cost(unit.repeat(n / unit.length) + end);
      assert.ok(big < Math.max(400, small * 24), `${unit} ${JSON.stringify(end)}: ${small.toFixed(1)} ms, 8 times as long: ${big.toFixed(1)} ms`);
    }
  }
});

test('vendor prefixes that Mem0 has', () => {
  assert.equal(redactSecrets(`a gsk_${'a1'.repeat(12)} hf_${'a1'.repeat(10)} b`), 'a [REDACTED] [REDACTED] b');
});

const REVIEW_REDACTED = {
  'tilde first': ['password=~Zq8k! x', 'password=[R] x'],
  'a digit and a measure word inside': ['password=8Characters! password: 8Characters! password=8chars', 'password=[R] password: [R] password=[R]'],
  'single quotes, the next key right after': ["token='Aq8x'password='Zq8k bb'", "token='[R]'password='[R]'"],
  'single quotes, other keys right after': ["secret='Aq8x'db_password: 'Zq8k bb' 密码='Aq8x'口令='b b'", "secret='[R]'db_password: '[R]' 密码='[R]'口令='[R]'"],
  'dots, letters and digits': ['password=app.Zq8kfake b password=user.password9x b', 'password=[R] b password=[R] b'],
  'is, quoted': ['password is "hunter2" b', 'password is "[R]" b'],
  'a word for a password': ['password = mytoken', 'password = [R]'],
  'is and a colon': ['my password is: hunter2 b', 'my password is: [R] b'],
  'a note in brackets': ['Password (temporary): Zq8kfake1 密码（临时）：Zq8kfake1', 'Password (temporary): [R] 密码（临时）：[R]'],
  'changed to': ['密码改成 Zq8kfake1，密码改为：Zq8kfake1，密码改为Zq8kfake1', '密码改成 [R]，密码改为：[R]，密码改为[R]'],
  arrow: ['新密码 → Zq8kfake1', '新密码 → [R]'],
  'an index that is no name': ['token=config[Zq1xw9k3] b', 'token=[R] b'],
  'shell values, the next key right after': ["--password=Zq1xw9k3|token='aa bb1' A_KEY=Zq1xw9k3;--token “aa bb1” b", "--password=[R]|token='[R]' A_KEY=[R];--token “[R]” b"],
  'shell value, an escaped key right after': ['A_TOKEN=Zq1xw9k3|\\"password\\":\\"aa bb1\\" b', 'A_TOKEN=[R]\\"password\\":\\"[R]\\" b'],
  'in backticks': ['`password`: hunter2 `password`: hunter, `token`: `Zq1xw9k3aa` token = `Zq1xw9k3${a}`', '`password`: [R] `password`: [R], `token`: `[R]` token = `[R]`'],
  'two blocks, the second key on the last line of the first': ['- DB_PASSWORD:|\n    Zq1\n    Zq2&x=1| 口令:\n  |\n    Zq3\n    Zq4 b', '- DB_PASSWORD:[R] 口令:\n  [R]'],
  'an operator after a password': ["password: typeof x === 'string', apiKey: await x", "password: [R] x === 'string', apiKey: [R] x"],
  'in the list below': ['密码：\n- Zq1xw9k3\n- b', '密码：\n- [R]\n- b'],
  'environment, _PASS': ['DB_PASS=Zq8kfake1 b DB_PASS="aaa bb1"', 'DB_PASS=[R] b DB_PASS="[R]"'],
};
const REVIEW_KEPT = {
  'regular expression': 'if (token =~ /x/) [[ $token =~ ^a ]] password =~ "a"',
  'length, Chinese': '密码：8位 密码是8位数字 password: 8 characters',
  properties: 'password=config.db.password token = req.body.token password=process.env.DB_X password: cfg.db1.password',
  'call that goes on': 'const nextToken = sourceCode.getTokenAfter(\n  node)',
  identifiers: 'prevToken = token; previousItemToken = currentItemToken; exports.isArrowToken = isArrowToken;',
  'is, words': 'token is `in` or `of`, token is "of"',
  'index, generic, function': 'rightToken = right[i]; lastToken = tokensAndComments[leftIndex + 1]; token is ArrowToken$1; options.onToken = function (token) {',
  'code found by comparing repositories': 'this.nextToken = -1; x.arrowToken = /** @type {Token} */ (a), firstKeyToken = node.computed\nidToken = (lastToken = a.b(c)), let firstToken = node.callee; a ? b : c, d ? firstNonToken : offsetBase, token = parts[i][0]; case "apiKey": return "X"; return { "x-api-key": apiKey }; { setupToken: tok }, getToken: Source.Options; nodeOrToken: Tree.Node | Ast.Token; const token = `setup_${a(1)}`',
  'prose with code marks': 'every node and token: `start` and `end`. `apiKey`: prefer `apiKeyRef`. `--api-key` sets the key',
  'Chinese prose with code marks': '`apiKey`：优先使用 `apiKeyRef`，`password`：登录密码',
  'a list of notes below': '密码：\n- 至少 8 位\n- letters and digits\npassword:\n- min 12 characters\n- a-z, 0-9',
  'said in passing': 'password (optional): string, 密码（至少 8 位）：必填 密码改成功 密码改为空 bypass=Zq8kfake1 pass=Zq8kfake1 TESTS_PASS=3 tests_pass=Zq8kfake1',
};
test('review: values that are redacted', table(REVIEW_REDACTED));
test('review: text that stays', table(Object.fromEntries(Object.entries(REVIEW_KEPT).map(([k, v]) => [k, [v]]))));

// The value is a password unless it reads like a note.
test('values in Chinese only', table({
  colon: ['密码：芝麻开门 b', '密码：[R] b'],
  equals: ['密码=芝麻开门 数据库密码 = 芝麻开门', '密码=[R] 数据库密码 = [R]'],
  'starts like a word for nothing': ['密码：空山新雨 密码：无名之辈', '密码：[R] 密码：[R]'],
  passphrase: ['口令：天王盖地虎', '口令：[R]'],
  'after a verb': ['重置密码：芝麻开门 忘记密码：芝麻开门 设置密码：芝麻开门', '重置密码：[R] 忘记密码：[R] 设置密码：[R]'],
  'after a verb, mixed': ['忘记密码：Zq8kfake1 重置密码：Zq7fakeA9 修改密码：芝麻开门123 设置密码为 Zq7fakeA9', '忘记密码：[R] 重置密码：[R] 修改密码：[R] 设置密码为 [R]'],
  'starts like a note, mixed': ['密码：请Zq7fakeA9 密码：至少abc123', '密码：[R] 密码：[R]'],
  'Chinese after letters': ['密码是abc芝麻', '密码是[R]'],
  'a digit and a measure word at the end': ['密码：芝麻8位', '密码：[R]'],
}));

// What the rules before 0.3.6 (e601ff4) redacted. The marked part must not come through.
const BEFORE_0_3_6 = [
  'password: «Zq8kfake1»', 'password=«Zq8kfake1»', 'password = «hunter»', 'PASSWORD: «Zq8kfake1»', 'passwd=«Zq8kfake1»', 'password: «correct,horse»',
  'password:\n  «summer» holiday', '口令:\n  «word»，好', '密码：«至少还有你»', '密码：«必须爱你»', 'password: «$summer»', 'password=«%summer%»', 'password: «$env:summer»', 'password: «{summer}»', 'password: «<summer>»',
  'access_token=«12345678»', 'access_token: «12345678»', 'export access_token=«12345678»', 'accessToken: «12345678»', 'refresh_token=«123456789012»', 'session_token: «12345678»',
  'token: "«12345678»"', '{"token":"«12345678»"}', '{"access_token":"«12345678»"}', "token='«12345678»'", 'token="«123456789012»"',
  'password=«12345678»', 'password: «p@ss!w0rd#1»', 'password:«Zq8k)fake(1»', 'password=«~Zq8k!»', 'password=«8Characters!»', 'password: «8Characters!»',
  'password=«app.Zq8kfake»', 'password=«user.password9x»', 'password:\n  «Zq8kfake1»', 'password: «/Zq8k/fake1»', 'password: «$Zq8kfake1»', 'password=«Zq8k=fake==»',
  'api_key=«Zq8kfake1»', 'api-key: «Zq8kfake1»', 'apiKey: «Zq8kfake1»', 'secret=«Zq8kfake1»', 'secret_access_key = «Zq8k/fake+1»', 'access_token=«Zq8kfake1»', 'refresh_token: «Zq8kfake1»',
  'session_token=«Zq8kfake1»', 'credential: «Zq8kfake1»', 'db_password=«Zq8kfake1»', 'MYSQL_PASSWORD=«Zq8kfake1»', 'my password: «hunter»,',
  '密码：«芝麻开门»', '密码: «Zq8kfake1»', '密码：«123456»', '密码是«Zq8kfake1»', '密码为 «Zq8kfake1»', '口令：«天王盖地虎»', '密码：“«芝麻开门»”', '密码：\n«Zq8kfake1»', '重置密码：«芝麻开门»', '数据库密码：«芝麻»',
  '--password=«Zq8kfake1»', '--password «Zq8kfake1»', '--token "«Zq8k fake1»"', "--api-key='«Zq8kfake1»'", '--token=«abc»«Suffix»',
  'NPM_TOKEN=«Zq8kfake1»', 'export GH_TOKEN="«Zq8k fake1»"', "A_SECRET='«Zq8kfake1»'", 'MY_KEY=«Zq8kfake1»',
  'authorization: bearer «Zq8kfake1»', 'Authorization: Token «Zq8kfake1»', 'Bearer «Zq8kfake1Zq8kfake1»', 'https://bob:«Zq8kfake1»@example.com/x', 'redis://:«Zq8kfake1»@h', 'https://x.example/?token=«Zq8kfake1»&a=1',
  'sk-«Zq8kfake1Zq8k»', 'ghp_«Zq8kfake1Zq8k»', 'xoxb-«Zq8kfake1Zq8k»', 'AKIA«ZQ8KFAKEZQ8KFAKE»', '-----BEGIN PRIVATE KEY-----\n«Zq8kfake1»\n-----END PRIVATE KEY-----',
];
test('Chinese after a password name: a first character alone does not make it a note', () => {
  const sayings = ['请君入瓮', '点石成金', '在水一方', '见龙在田', '无中生有', '空山新雨', '不可思议', '不得而知', '去伪存真', '到此一游', '先发制人', '按图索骥', '向死而生', '找不着北', '点到为止'];
  for (const label of ['密码', '口令', '忘记密码', '重置密码', '修改密码', '设置密码']) {
    for (const mark of ['：', '=']) {
      for (const value of sayings) assert.equal(redactSecrets(`${label}${mark}${value}`), `${label}${mark}[REDACTED]`);
    }
  }
  for (const text of [
    '忘记密码：点这里重置', '忘记密码：点击链接', '忘记密码：联系管理员', '忘记密码：请联系客服', '重置密码：打开设置页面', '修改密码：前往设置', '忘记密码：通过邮箱找回',
    '重置密码：需要管理员', '重置密码：可以找管理员', '修改密码：在设置里改', '重置密码：流程见文档', '修改密码：方法如下', '找回密码：去官网申请', '重置密码：找管理员',
    '密码：请输入', '密码：请在这里输入', '密码：请勿外传', '密码：不能为空', '密码：不得少于八位', '密码：见文档', '密码：点此修改', '密码：选填', '密码=空', '密码是什么',
  ]) assert.equal(redactSecrets(text), text);
});

test('words below a password name: the first goes unless they read like a note', () => {
  for (const [input, want] of [
    ['password:\n  summer holiday', 'password:\n  [R] holiday'], ['password:\n  my secret words\nb', 'password:\n  [R] secret words\nb'],
    ['口令:\n  word，好', '口令:\n  [R]，好'], ['db_password:\n  Summer holiday.', 'db_password:\n  [R] holiday.'], ['密码：\n芝麻开门，好', '密码：\n[R]，好'],
  ]) assert.equal(redactSecrets(input), full(want));
  for (const text of [
    'password:\n  explain how to reset it', 'password:\n  see the wiki page', 'password:\n  the wiki has it', 'password:\n  Use a long one', 'password:\n  ask the administrator',
    'password:\n  enter it twice', '口令:\n  see the wiki', 'Password:\nClick the link below', 'password:\n  choose a new one', 'password:\n  at least 8 characters', '密码：\n请输入密码，然后登录',
  ]) assert.equal(redactSecrets(text), text);
});

test('Chinese after a password name: only a whole note stays', () => {
  for (const label of ['密码', '口令', '忘记密码', '修改密码']) {
    for (const value of [
      '至少还有你', '最多三天', '最少爱一次', '不少于想念', '不超过我的想象', '必须爱你', '必须幸福', '请在我身边', '请看我一眼', '请到长城来', '请记住我', '请问芳名', '点击心动', '点一下你', '点这一盏灯',
      '不要和陌生人说话', '不能说的秘密', '不能和你一起', '不能没有你', '不可告人', '不得不爱', '可以不爱你', '需要你', '通过春天', '返回那一年', '联系不到你', '打开心门', '方法总比困难多', '在那遥远的地方里', '找一个你', '见上面的星星',
    ]) assert.equal(redactSecrets(`${label}：${value}`), `${label}：[REDACTED]`);
  }
  for (const text of [
    '密码：至少八位', '密码：最少八个字符', '密码：至少包含数字和字母', '密码：至少一个大写字母', '密码：不少于八位', '密码：最多 16 位', '密码：至少 8 个字符', '密码：不超过二十位',
    '密码：必须是数字', '密码：必须包含大小写字母', '密码：不能与用户名相同', '密码：不能为空', '密码：不要告诉他人', '密码：请妥善保管', '密码：请联系管理员', '密码：点击链接修改', '密码：见附录',
    '密码：90 天有效', '密码：30 天后过期',
  ]) assert.equal(redactSecrets(text), text);
  assert.equal(redactSecrets('密码：520 天 密码：99次'), '密码：[REDACTED] 天 密码：[REDACTED]');
});

test('a stand-in: a variable by its name, a template by its form, not any word with a sign', () => {
  for (const value of ['$summer', '$pw1x', '$monkey', '%summer%', '$env:summer', '{summer}', '{{summer}}', '{{ summer }}', '<summer>', '<summer holiday>']) {
    assert.ok(!redactSecrets(`password: ${value}`).includes(value), value);
    assert.ok(!redactSecrets(`db_password=${value}`).includes(value), value);
  }
  for (const value of [
    '$DB_PASSWORD', '$PASS', '$db_password', '$userToken', '$dbPass', '$1', '${DB_PASSWORD}', '${summer}', '%DB_PASSWORD%', '%db_password%', '$env:DB_PASS', '$env:db_password',
    '{password}', '{DB_PASSWORD}', '{config.db}', '{{ db_password }}', '{{ .Values.db.main }}', '{{ PASS }}', '${{ secrets.DB }}', '<password>', '<your-password>', '<YOUR_PASSWORD>', '<your value here>', '<redacted>',
  ]) assert.equal(redactSecrets(`password: ${value}`), `password: ${value}`);
  assert.equal(redactSecrets('token: $summer'), 'token: $summer');
});

test('what was redacted before 0.3.6 still is', () => {
  const shown = BEFORE_0_3_6.filter((line) => {
    const secrets = [...line.matchAll(/«([^»]*)»/g)].map((m) => m[1]);
    const out = redactSecrets(line.replace(/[«»]/g, ''));
    return !out.includes('[REDACTED]') || secrets.some((secret) => out.includes(secret));
  });
  assert.deepEqual(shown, []);
});

test('values with brackets, marks and quotes in odd places', table({
  'in brackets': ['password: (Zq7fakeA9) password=(Zq7fake) 密码：(fakeparen) secret: (hunter)', 'password: [R] password=[R] 密码：[R] secret: [R]'],
  'in brackets and quotes': ['password=("aaa bbb") x', 'password=("[R]") x'],
  'Chinese, names of tokens and keys': ['auth_token=芝麻开门 private_key=芝麻开门 access_token=芝麻开门 auth_token: 芝麻开门', 'auth_token=[R] private_key=[R] access_token=[R] auth_token: [R]'],
  'Chinese in full-width brackets': ['auth_token=（芝麻开门） 密码：（芝麻开门）', 'auth_token=[R]） 密码：[R]）'],
  'spaces around =': ['access_token = fakepass; access_token = fake;semi9 refresh_token = fake;semi', 'access_token = [R]; access_token = [R] refresh_token = [R]'],
  'a sign first': ['access_token:`$ummerfake` auth_token=%fake% auth_token=$ummerfake', 'access_token:`[R]` auth_token=[R] auth_token=[R]'],
  'a word and brackets': ['password=fake(9) password=fake(x) password=fake[9] secret=fake["x9"] secret=Summer(9)', 'password=[R] password=[R] password=[R] secret=[R] secret=[R]'],
  'quotes around quotes': ["password=「「芝麻开门」」 b password=**「芝麻开门」** b 密码: ''fake9' b 密码: **'fake9** b", 'password=[R] b password=[R] b 密码: [R] b 密码: [R] b'],
  'a quote that never closes, text below': ["密码:\n  'fake9\n正文", '密码:\n  [R]\n正文'],
  'angle brackets on the next line': ['password:\n  <fakebr>', 'password:\n  [R]'],
  'a full-width bracket inside': ['password=fake）paren9 b 密码：fake）paren9 b', 'password=[R] b 密码：[R] b'],
  'a Chinese mark first or inside': ['密码: 》fake9 b password=：fake9 b api_key: fake》com9 b token=》fake9 b "token": 芝麻：fake9x b', '密码: [R] b password=[R] b api_key: [R] b token=[R] b "token": [R] b'],
  'an arrow without spaces': ['secret=>fakepass b', 'secret=>[R] b'],
  'the next key after a Chinese mark': ['password=x1（旧）<密码:y2 b', 'password=[R]）<密码:[R] b'],
  'prose after the value': ['（密码：hunter2）后面的字 password: hunter2，后面', '（密码：[R]）后面的字 password: [R]，后面'],
  'a quote that is never closed': ['auth_token:"fake)Zq9, "b": 2', 'auth_token:[R], "b": 2'],
  'never closed, words before the next field': ['token: "sunshine and rain, "b": 2 password:\n"hunterfake, "b": 2', 'token: [R], "b": 2 password:\n[R], "b": 2'],
  'never closed, a next line': ['password=“hunterfake\nnext line', 'password=[R]\nnext line'],
  'backticks around brackets': ['auth_token:`{Zq7fakeA9}` refresh_token:`<Zq7fakeA9>` access_token:`$summer`', 'auth_token:`[R]` refresh_token:`[R]` access_token:`[R]`'],
  'spaces around =': ["accessToken = fake,comma9 accessToken = fake|pipe9 accessToken = O'Neil9fake access_token = hunterfake; y", 'accessToken = [R] accessToken = [R] accessToken = [R] access_token = [R]; y'],
  'a Chinese mark inside, or prose after it': ['password: Zq7fake，A9b password: Zq7fake，然后登录 password: Zq7fake， A9b', 'password: [R] password: [R]，然后登录 password: [R]， A9b'],
  'quotes in quotes': ['password=“fake“mid”9” b 密码: "fake"mid"com9"', 'password=[R] b 密码: "[R]"'],
  'a comparison with a short value': ['password == x9 b', 'password == [R] b'],
}));

test('notes in brackets, code and tags stay', table(Object.fromEntries([
  'password: (see wiki)', 'password: (required) secret: (optional)', 'password: (at least 8 characters)', 'password: (none)', '密码：（至少 8 位）', '密码：（必填）', '密码：（见文档）',
  'accessToken = newToken;', 'accessToken = session.accessToken', 'token = peek();',
  'password = os.environ["DB_PASSWORD"]', 'password = os.getenv("X")', 'password = sys.argv[1]', 'password = rows[0]["password"]', 'password = input("Password: ")', 'password=$(cat /run/secrets/db)', 'PASSWORD=$(openssl rand -hex 16)',
  'password: (value) => value.length > 8', 'password: (v: string) => void;', 'password: z.string().min(8)', "password = (process.env.DB_PASS ?? '').trim()", 'password = (string) $row["pw"];', 'apiKey: text(config.api_key)', 'credentials: stored.map((item) => item.ref)',
  'password:\n  <input type="password">', 'password:\n  </div>', '{"密码":"","x":"yy"}', 'password="" # none', 'accessToken:`<token>` accessToken:`{token}` auth_token:`$TOKEN`', 'xs.map(password=>hash(password))', 'token=>token',
].map((text) => [text, [text]]))));

test('strings in JSON: each on its own, what stays keeps its bytes', table({
  'written-out line breaks': [raw`{"a":"password:\n  fakeA9","b":"password=\r\n\tfake9","c":"密码：\nfake9"}`, raw`{"a":"password:\n  [R]","b":"password=\r\n\t[R]","c":"密码：\n[R]"}`],
  'a block': [raw`{"a":"password: |\n  first9\n  second9","port":1}`, raw`{"a":"password: [R]","port":1}`],
  'an open quote ends with its string': [raw`{"a":"password=“fakeA9","b":"password:\"hunterfake","c":"keep"}`, raw`{"a":"password=“[R]”","b":"password:\"[R]\"","c":"keep"}`],
  'a quote inside': [raw`{"a":"密码:fake\"mid9","password":"x\"y z9","b":1}`, raw`{"a":"密码:[R]","password":"[R]","b":1}`],
  'other escapes stay': [raw`{"\u5bc6\u7801": "fakepass", "a\/b": "\u4e2d password: x9\/y z\/w \u4e2d"}`, raw`{"\u5bc6\u7801": "[R]", "a\/b": "\u4e2d password: [R] z\/w \u4e2d"}`],
  'cut at the end': [raw`{"a":"password:\n  fakeA9`, raw`{"a":"password:\n  [R]`],
  'cut in an escape, more lines': [raw`{"a":"password:\n  fakeA9\u00` + '\nnext', raw`{"a":"password:\n  [R]\u00` + '\nnext'],
  'a string open at the end of a line, the value below': [raw`"a \"password\":` + '\n  \'fakeA9\' b', raw`"a \"password\":` + '\n  \'[R]\' b'],
  'cut at the front': [raw`x password:\n  fakeA9","b":1}`, raw`x password:\n  [R]","b":1}`],
  'without quotes around it': [raw`password:\n  fakeA9 b password:\n  [REDACTED]`, raw`password:\n  [R] b password:\n  [R]`],
  'a value that starts with a backslash': [raw`password: \nZq7fake b password=\tfake9 b password=C:\new9 b "password=C:\new9" b "C:\new\token=fake9"`, raw`password: [R] b password=[R] b password=[R] b "password=[R]" b "C:\new\token=[R]"`],
  'notes and paths': [raw`{"a":"password:\n  see wiki","pwd":"C:\\Users\\x","b":"forgot \"password\"?"}`, raw`{"a":"password:\n  see wiki","pwd":"C:\\Users\\x","b":"forgot \"password\"?"}`],
}));

test('strings in strings: seven layers, and linear', () => {
  let text = 'password:\n  Zq7fakeA9 x';
  for (let layer = 1; layer <= 7; layer += 1) {
    text = JSON.stringify({ text, b: 1 });
    const out = redactSecrets(text);
    assert.ok(!out.includes('Zq7'), out);
    assert.equal(redactSecrets(out), out);
  }
  for (const unit of [raw`{"a":"password:\n x9","b":1},`, raw`"\\\"password`, raw`"password: |\n  a9\n",`, '"password=“a9",', raw`"\u5bc6\u7801：x9",`, raw`"" token\n`, raw`password:\n  `, '"password":[1,', '"password":["a9",', '"password":[{', '"password":12,', 'password=a"', 'DB_PASSWORD=a"b', '\\']) {
    for (const end of ['', '\n', '"}\nand “more” "text"']) {
      const time = (n) => {
        const t = performance.now();
        redactSecrets(unit.repeat(n / unit.length) + end);
        return performance.now() - t;
      };
      const small = Math.max(4, time(25_000), time(25_000));
      const big = Math.min(time(200_000), time(200_000));
      assert.ok(big < Math.max(400, small * 24), `${unit}: ${small.toFixed(1)} ms, 8 times as long: ${big.toFixed(1)} ms`);
    }
  }
});
