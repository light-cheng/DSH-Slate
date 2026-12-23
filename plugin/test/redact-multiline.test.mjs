// SPEC §5.6: secrets that run over more than one line (quoted values, YAML block scalars), what
// must stay untouched around them, the paths that flatten text, and the cost on long text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { ev, fakeHost, writeSessionLog } from './helpers/session-log.mjs';
import * as redact from '../src/redact.js';
import { summarizeOutput } from '../src/evidence.js';
import { buildRelayPack, createRelayPackStore, relayPackDir } from '../src/handoff/relay.js';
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

// Camel case and acronyms are a boundary too; the word itself is found in any case.
for (const key of ['DBPassword', 'awsSecretAccessKey', 'db.Password', 'db_PassWord', 'db2Password', 'x-api-key', 'MYSQL.PASSWORD', '密码token']) {
  PREFIXED[`boundary ${key}`] = [`${key}: "aaa" b`, `${key}: "[REDACTED]" b`];
}

// JSON inside a string: the quotes carry backslashes, one more layer doubles them.
const raw = String.raw;
const ESCAPED = {
  'bare word': [raw`{\"password\": \"aaa\"}`, raw`{\"password\": \"[REDACTED]\"}`],
  prefixed: [raw`{\"db_password\": \"aaa\"}`, raw`{\"db_password\": \"[REDACTED]\"}`],
  'camel case': [raw`{\"dbPassword\":\"aaa\"}`, raw`{\"dbPassword\":\"[REDACTED]\"}`],
  'next key stays': [raw`{\"password\": \"aaa\", \"user\": \"bob\"}`, raw`{\"password\": \"[REDACTED]\", \"user\": \"bob\"}`],
  'escaped quote inside': [raw`{\"password\": \"a\\\"b\", \"user\": \"bob\"}`, raw`{\"password\": \"[REDACTED]\", \"user\": \"bob\"}`],
  'backslash at the end': [raw`{\"password\": \"ab\\\\\", \"user\": \"bob\"}`, raw`{\"password\": \"[REDACTED]\", \"user\": \"bob\"}`],
  'written-out line break': [raw`{\"password\": \"aaa\nbbb\\nccc\", \"user\": \"bob\"}`, raw`{\"password\": \"[REDACTED]\", \"user\": \"bob\"}`],
  'in a JSON string': [raw`{"body":"{\"token\":\"aaa\"}","user":"bob"}`, raw`{"body":"{\"token\":\"[REDACTED]\"}","user":"bob"}`],
  'one more layer': [raw`{\\\"password\\\": \\\"aaa\\\", \\\"user\\\": \\\"bob\\\"}`, raw`{\\\"password\\\": \\\"[REDACTED]\\\", \\\"user\\\": \\\"bob\\\"}`],
  'one more layer, escaped quote inside': [raw`\\\"password\\\": \\\"a\\\\\\\"b\\\", \\\"user\\\": 1`, raw`\\\"password\\\": \\\"[REDACTED]\\\", \\\"user\\\": 1`],
  'bare key': [raw`"export token=\"aaa bbb\" && go"`, raw`"export token=\"[REDACTED]\" && go"`],
  'bare value': [raw`{\"cmd\": \"token=aaa\", \"user\": \"bob\"}`, raw`{\"cmd\": \"token=[REDACTED]\", \"user\": \"bob\"}`],
};

const BARE = {
  'end of the value: space': ['a token=aaa b', 'a token=[REDACTED] b'],
  'end of the value: line': ['token=aaa\r\nb', 'token=[REDACTED]\r\nb'],
  'end of the value: brackets': ['f(token=aaa) [token=aaa] {token=aaa}', 'f(token=[REDACTED]) [token=[REDACTED]] {token=[REDACTED]}'],
  'end of the value: next parameter': ['token=aaa&user=bob', 'token=[REDACTED]&user=bob'],
  'end of the value: comma, semicolon': ['token=aaa,user=bob;pwd=bbb;x', 'token=[REDACTED],user=bob;pwd=[REDACTED];x'],
  'end of the value: quotes': ['"token=aaa" \'token=aaa\' `token=aaa`', '"token=[REDACTED]" \'token=[REDACTED]\' `token=[REDACTED]`'],
  'end of the value: Chinese marks': ['先用 token=aaa，再试（pwd=bbb）。好', '先用 token=[REDACTED]，再试（pwd=[REDACTED]）。好'],
  'digits, not a token': ['pwd=123456 access_key=123456', 'pwd=[REDACTED] access_key=[REDACTED]'],
  'digits, copied rules': ['password="123456" password=123456', 'password="[REDACTED]" password=[REDACTED]'],
  colon: ['token: abcd1234, b', 'token: [REDACTED], b'],
  'colon, prefixed': ['db_pwd: abcd1234 b', 'db_pwd: [REDACTED] b'],
  'colon, quoted key': ['{"userToken": abcd1234}', '{"userToken": [REDACTED]}'],
  'spaces around the equals sign': ['token = abcd1234; b', 'token = [REDACTED]; b'],
  'dotted token': ['token=eyx.Cl2FMQ.ZnCjm1XVW7vRze4b7Cq4 b', 'token=[REDACTED] b'],
  'dotted token, spaces': ['token = eyx.Cl2FMQ.ZnCjm1XVW7vRze4b7Cq4; b', 'token = [REDACTED]; b'],
  'pwd, no path': ['pwd=abc123 db_pwd: Zq8kfake77 PWD="abc/def"', 'pwd=[REDACTED] db_pwd: [REDACTED] PWD="[REDACTED]"'],
  'a path under another key': ['token=/tmp/a1 credentials=./x', 'token=[REDACTED] credentials=[REDACTED]'],
  'more than a variable': ['token=$TOKENabc-9xk2 b', 'token=[REDACTED] b'],
  'more than a variable, braces': ['token=${TOKEN}abc-9 b', 'token=[REDACTED]}abc-9 b'],
  'open brace': ['token={abc123 b', 'token=[REDACTED] b'],
  'open angle bracket': ['token=<abc123 b', 'token=[REDACTED] b'],
  'more than a word': ['token=nullabc token=true1 token=none-9', 'token=[REDACTED] token=[REDACTED] token=[REDACTED]'],
  'too long for a name': ['token=$ZnCjm1XVW7vRze4b7Cq4 token=<ZnCjm1XVW7vRze4b7Cq4>', 'token=[REDACTED] token=[REDACTED]'],
  'flag upper case': ['USER_TOKEN=aaa b', 'USER_TOKEN=[REDACTED] b'],
};
for (const key of ['token', 'user_token', 'auth_token', 'authToken', 'id_token', 'private_key', 'access_key', 'pwd', 'db_pwd', 'credentials', 'apikey', 'client-secret', 'my.sessionToken']) {
  BARE[`${key}=`] = [`a ${key}=aaa b`, `a ${key}=[REDACTED] b`];
}

// `密码` / `口令` at the end of a name, after any prefix.
const CHINESE = {
  'equals sign': ['密码=x', '密码=[REDACTED]'],
  'equals sign, spaces': ['密码 = x', '密码 = [REDACTED]'],
  'other word': ['口令=x 口令 = x', '口令=[REDACTED] 口令 = [REDACTED]'],
  'other word, quotes': ['口令="x" {"口令": "x"}', '口令="[REDACTED]" {"口令": "[REDACTED]"}'],
  quotes: ['密码="x" b', '密码="[REDACTED]" b'],
  'single quotes, spaces': ["密码 = 'a b' c", "密码 = '[REDACTED]' c"],
  'quoted key': ['{"密码": "x", "用户": "bob"}', '{"密码": "[REDACTED]", "用户": "bob"}'],
  'quoted key, single': ["{'密码':'x'}", "{'密码':'[REDACTED]'}"],
  'quoted key, no quotes on the value': ['{"密码": abcd1234}', '{"密码": [REDACTED]}'],
  prefixed: ['数据库密码=x', '数据库密码=[REDACTED]'],
  'prefixed, quoted key': ['{"数据库密码": "x"}', '{"数据库密码": "[REDACTED]"}'],
  'prefixed, Latin': ['db密码=x mysql_密码="x" {"Wi-Fi 密码": "x"}', 'db密码=[REDACTED] mysql_密码="[REDACTED]" {"Wi-Fi 密码": "[REDACTED]"}'],
  'after other words': ['先登录，密码=x，再试', '先登录，密码=[REDACTED]，再试'],
  escaped: [raw`{\"密码\": \"x\", \"用户\": \"bob\"}`, raw`{\"密码\": \"[REDACTED]\", \"用户\": \"bob\"}`],
  'escaped, prefixed': [raw`{\"数据库密码\":\"a\\\"b\"}`, raw`{\"数据库密码\":\"[REDACTED]\"}`],
  'escaped, one more layer': [raw`{\\\"密码\\\": \\\"x\\\"}`, raw`{\\\"密码\\\": \\\"[REDACTED]\\\"}`],
  lines: ['密码="aaa\nbbb" b', '密码="[REDACTED]" b'],
  'lines, quoted key': ['{"数据库密码": "aaa\nbbb"}', '{"数据库密码": "[REDACTED]"}'],
  'digits, letters, short': ['密码=1 密码 = 123456 密码 = abcdef', '密码=[REDACTED] 密码 = [REDACTED] 密码 = [REDACTED]'],
  'Chinese and more': ['密码=小明123 密码 = 小明a', '密码=[REDACTED] 密码 = [REDACTED]'],
  'more than a variable': ['密码=$DB_PWD-9x b', '密码=[REDACTED] b'],
  // The copied rules, as before.
  'copied: full-width colon': ['密码：x b', '密码：[REDACTED] b'],
  'copied: 是, 为': ['密码是 x 口令为 x', '密码是 [REDACTED] 口令为 [REDACTED]'],
  'copied: prefixed': ['数据库密码：x', '数据库密码：[REDACTED]'],
  'copied: YAML': ['数据库密码：|\n  aaa\n用户: bob', '数据库密码：[REDACTED]\n用户: bob'],
};

// `密码: "aaa bbb"`: the whole value goes, not only the part before a space or a mark.
const CHINESE_QUOTED = {
  'one word': ['密码: "x" b', '密码: "[REDACTED]" b'],
  'at the end': ["密码: 'aaa bbb'", "密码: '[REDACTED]'"],
  'end of the line': ['密码: "aaa bbb"\r\nnext', '密码: "[REDACTED]"\r\nnext'],
  prefixed: ["数据库密码: 'aaa bbb' c", "数据库密码: '[REDACTED]' c"],
  'escaped quote inside': [raw`密码: "a\" b\\" c`, '密码: "[REDACTED]" c'],
  'escaped quote inside, single': [raw`密码: 'a\' b' c`, "密码: '[REDACTED]' c"],
  'other quotes inside': [`密码: "a 'b' c" d`, '密码: "[REDACTED]" d'],
  'apostrophe inside': ["密码: 'it's x' b", "密码: '[REDACTED]' b"],
  'in a JSON string': [`{"a":"密码: 'x y'","b":"c"}`, `{"a":"密码: '[REDACTED]'","b":"c"}`],
  'in a JSON string, more after it': [raw`{"a":"密码: 'x y'\n好"}`, raw`{"a":"密码: '[REDACTED]'\n好"}`],
  'in brackets': ['（密码: "a b"）(密码: "a b") [密码: "a b"]', '（密码: "[REDACTED]"）(密码: "[REDACTED]") [密码: "[REDACTED]"]'],
  'marks after it': ['密码: "a b"。密码: "a b", 密码: "a b". c', '密码: "[REDACTED]"。密码: "[REDACTED]", 密码: "[REDACTED]". c'],
  bold: ['**密码: "a b"** c', '**密码: "[REDACTED]"** c'],
  'bold, text right after it': ['**密码: "a b"**，好 **密码: "a b"**帮我看看', '**密码: "[REDACTED]"**，好 **密码: "[REDACTED]"**帮我看看'],
  italic: ["*密码: 'a b'* _密码: 'a b'_ __密码: 'a b'__", "*密码: '[REDACTED]'* _密码: '[REDACTED]'_ __密码: '[REDACTED]'__"],
  'struck through': ['~~密码: "a b"~~', '~~密码: "[REDACTED]"~~'],
  'table cell': ['|密码: "a b"|备注| |密码: "a b"|note|', '|密码: "[REDACTED]"|备注| |密码: "[REDACTED]"|note|'],
  'a note in brackets': ['密码: "a b"(旧的) 密码: "a b"(old one)', '密码: "[REDACTED]"(旧的) 密码: "[REDACTED]"(old one)'],
  'side by side': [`密码: "a b"/口令: "c d"/user: "bob"`, `密码: "[REDACTED]"/口令: "[REDACTED]"/user: "bob"`],
  'text right after it': ['密码: "a b"帮我看看', '密码: "[REDACTED]"帮我看看'],
  'other quotes later on the line': ['密码: "a b" 和 "c d"', '密码: "[REDACTED]" 和 "c d"'],
  'two on a line': [`密码: "a b"，口令：'c d'`, `密码: "[REDACTED]"，口令：'[REDACTED]'`],
  '是, 为': [`密码是"a b" 口令为 'c d'`, `密码是"[REDACTED]" 口令为 '[REDACTED]'`],
  'already redacted': ['密码: "[REDACTED]" b', '密码: "[REDACTED]" b'],
  'escaped JSON': [raw`{\"密码\": \"aaa bbb\"}`, raw`{\"密码\": \"[REDACTED]\"}`],
  // As before: no closing quote, so only the first word goes and the prose stays.
  unclosed: ['密码: "aaa 后面 的话', '密码: [REDACTED] 后面 的话'],
  'unclosed, a mark': ["密码：'aaa，后面的话", '密码：[REDACTED]，后面的话'],
  'unclosed, lines': ['密码: "aaa 后面\n他说 "好" 然后\n"走了"', '密码: [REDACTED] 后面\n他说 "好" 然后\n"走了"'],
  'unclosed, quoted words later': ['密码: "aaa 然后他说"你好"走了', '密码: [REDACTED] 然后他说"你好"走了'],
  'unclosed, quoted words later, spaces': ['密码: "aaa 然后他说 "你好" 走了', '密码: [REDACTED] 然后他说 "你好" 走了'],
  'unclosed, bold quoted words later': ['密码: "aaa 后面 **"重点"** 和 "*重点*" 的', '密码: [REDACTED] 后面 **"重点"** 和 "*重点*" 的'],
  'unclosed, a quoted path later': ['密码: "aaa 放在 "/目录" 里', '密码: [REDACTED] 放在 "/目录" 里'],
  'unclosed, an apostrophe later': ["密码: 'aaa we don't know", "密码: [REDACTED] we don't know"],
  empty: [`密码: "" b 密码：'' c "d"`, '密码: [REDACTED] b 密码：[REDACTED] c "d"'],
  'more right after the quote': ['密码: "aaa"bbb c', '密码: [REDACTED] c'],
  'more right after the quote, marks': ['密码: "aaa"*bbb 密码: "aaa"/bbb 密码: "aaa"~bbb 密码: "aaa"_bbb 密码: "aaa"(bbb c', '密码: [REDACTED] 密码: [REDACTED] 密码: [REDACTED] 密码: [REDACTED] 密码: [REDACTED] c'],
  'redacted already, more right after the quote': ['密码: "[REDACTED]"bbb 密码: "[REDACTED]"_bbb', '密码: [REDACTED] 密码: [REDACTED]'],
  // The quote ends the text around the key; no value follows.
  'label in JSON': ['{"x":"密码: ","y":"z w"}', '{"x":"密码: [REDACTED],"y":"z w"}'],
  'label in code': ['{label:"密码:",type:"a b"}', '{label:"密码:[REDACTED],type:"a b"}'],
  'label in a sentence': ['提示"请输入密码："，然后点"确定"', '提示"请输入密码：[REDACTED]，然后点"确定"'],
  'label in HTML': ['<input placeholder="密码:">说明 一 "x"', '<input placeholder="密码:[REDACTED] 一 "x"'],
};
for (const mark of [' ', ',', '.', ';', '!', '?', '，', '。', '；', '、', '！', '？']) {
  for (const sep of [':', ': ', ' : ', '：', '： ', ' ：']) {
    for (const q of ['"', "'"]) CHINESE_QUOTED[`密码${sep}${q}aaa${mark}bbb`] = [`数据库密码${sep}${q}aaa${mark}bbb${q} c`, `数据库密码${sep}${q}[REDACTED]${q} c`];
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
  'not the end of the name': same('tokenizer="x" max_tokens: "4096" token_count="12" passwordless="true" secretary: "x"'),
  'not the end of the name, no quotes': same('tokenizer=x1 max_tokens=x1 token_count=x1 secretary: abcd1234 secretaries=x1'),
  'not the end of the name, escaped': same(raw`{\"tokenizer\": \"x\", \"max_tokens\": \"4096\", \"passwordless\": \"true\"}`),
  'no boundary before the word': same('dbpassword="x" MYSQLPASSWORD="x" usertoken=abcd1234 mytoken: abcd1234'),
  'usage numbers': same('max_tokens: 4096, token: 1200, token=1200, "token": 1200, tokens: "850", total_token: 850'),
  'usage numbers, quoted': same('token: "850" user_token="1,200" "token": "1_200.5" token=1,200'),
  'usage numbers, escaped': same(raw`{\"token\": 1200, \"token\": \"850\"}`),
  'types': same('token: string; token?: string; token: string | null, id_token: number'),
  'calls': same('const token = getToken(); token=getToken2(); token: auth2.getToken(a1), token = $(cat file1234)'),
  'properties': same('token = args.token; token=args.token, token: process.env.AUTH0_TOKEN'),
  'properties with digits': same('token=config.auth2.token, token = req.headers, token = config.auth2.token'),
  'working directory': same('PWD=/Users/x/proj\npwd: /tmp/abc123def\npwd=C:\\proj --pwd=/tmp/a1 pwd=~/x pwd=./x pwd=../x pwd: D:/proj123/a'),
  'working directory, quoted': same(raw`PWD="/Users/x/my proj" "pwd": "/tmp/a1" {\"pwd\": \"/tmp/a1\"} pwd='C:\proj'`),
  'placeholder words': same('token=null token=undefined, token=true; token=FALSE token=None (token=none)'),
  'variables': same('curl -H "x: token=$TOKEN" token=${TOKEN} token={token} token=<token> token=<your-token>, pwd=$DB_PWD2'),
  'variables, escaped': same(raw`{\"cmd\": \"curl -d token=$TOKEN\", \"x\": \"token=null\"}`),
  'variables, properties': same('<App token={token}><App token={props.token}/> `token=${this.auth2.token}`'),
  'comparisons and arrows': same('if (token==abcd1234 || token === abcd1234) token=>abcd1234(x)'),
  'prose': same('token: 用完了，credentials: include, token = short1, token: abcdefghijkl, pwd: 12345678'),
  'unclosed, escaped': same(raw`"token=\"aaa" bbb "ccc"`),
  'words after the keyword': same('passwordless="x" token_count="5" password_hint="x" dbPasswordHint: "x" "db_password_hint": "x"'),
  'words after the keyword, lines': same('token_count="5\n6" db_password_hint="x\ny" "user_token_id": "x\ny"'),
  'a sentence in quotes, not a key': same('ok ? "enter the password" : "cancel"'),
  'Chinese, prose': same('密码是什么 密码管理器 忘记密码怎么办 "忘记密码"怎么办'),
  'Chinese, value in Chinese only': same('密码=空 密码 = 无，口令=未设置（默认） 数据库密码 = 见文档'),
  'Chinese, not the end of the name': same('密码强度="高" 密码长度=12 {"密码强度": "高"} 口令长度 = 12'),
  'Chinese, not the end of the name, escaped': same(raw`{\"密码强度\": \"高\"}`),
  'Chinese, variables and calls': same('密码=$DB_PWD 密码=${DB_PWD} 密码 = null，密码=getPwd() 密码=config.db.pwd'),
  'Chinese, comparisons': same('if (密码 == x) if (密码 === "x") 密码 => x'),
  'Chinese, nothing after it': same('密码=\nabc 口令 =\n\nabc'),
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

test('JSON inside a string: the value ends at the quote of its own layer', () => {
  for (const [name, [input, want]] of Object.entries(ESCAPED)) assert.equal(redactSecrets(input), want, name);
});

test('values without quotes are redacted when they look like one', () => {
  for (const [name, [input, want]] of Object.entries(BARE)) assert.equal(redactSecrets(input), want, name);
});

test('a Chinese key name counts like an English one', () => {
  for (const [name, [input, want]] of Object.entries(CHINESE)) assert.equal(redactSecrets(input), want, name);
});

test('a quoted value after a Chinese key name and a colon is redacted as a whole', () => {
  for (const [name, [input, want]] of Object.entries(CHINESE_QUOTED)) assert.equal(redactSecrets(input), want, name);
});

test('a very long value after a Chinese key name does not make the redaction fail', () => {
  assert.equal(redactSecrets(`密码: "${'aaa '.repeat(1000)}" b`), '密码: "[REDACTED]" b');
  const long = 'aaa '.repeat(1_000_000);
  assert.equal(redactSecrets(`密码: "${long}" b`), `密码: [REDACTED] ${long.slice(4)}" b`);
});

test('what the copied rules redact stays as it was', () => {
  assert.equal(redactSecrets('password: string;'), 'password: [REDACTED]');
  assert.equal(redactSecrets('accessToken: string;'), 'accessToken: [REDACTED]');
  assert.equal(redactSecrets('access_token: 1200'), 'access_token: [REDACTED]');
  assert.equal(redactSecrets('密码：至少 8 位'), '密码：[REDACTED] 8 位');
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
  for (const [name, [input]] of Object.entries({ ...QUOTED, ...PREFIXED, ...ESCAPED, ...BARE, ...CHINESE, ...CHINESE_QUOTED, ...YAML, ...UNTOUCHED })) {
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
    'Chinese key, unclosed': '密码: "aaa bbb\n'.repeat(n / 13),
    'Chinese key, unclosed, one line': '密码: "aaa bbb '.repeat(n / 13),
    'Chinese key, unclosed, apostrophes': "密码: 'a'b'c ".repeat(n / 12),
    'Chinese key, text after the quote': '密码: "a b"好'.repeat(n / 10),
    'Chinese key, a bracket after the quote': '密码: "a b"('.repeat(n / 11),
    'Chinese key, a slash after the quote': '密码: "a b"/'.repeat(n / 11),
    'Chinese key, stars after the quote': '密码: "a b"**好'.repeat(n / 13),
    'Chinese key, one long value': `密码: "${'aaa '.repeat(n / 4)}"`,
    'Chinese key, one long value, unclosed': `密码: "${'aaa '.repeat(n / 4)}`,
    'empty blocks': 'token: |\n'.repeat(n / 9),
    'one long block': `token: |\n${'  aaa bbb\n'.repeat(n / 10)}`,
    'deep indentation': `token: |\n${`${' '.repeat(2000)}a\n`.repeat(n / 2002)}`,
    'blank lines after a block': `token: |\n  a${'\n'.repeat(n)}x`,
    'one long word': 'a'.repeat(n),
    'a quote before every name': '"a_a.a-a '.repeat(n / 9),
    'keywords run together': `"${'token'.repeat(n / 5)}`,
    'prefixed keywords, unclosed': 'db_password="aaa\n'.repeat(n / 17),
    'token= repeated': 'token='.repeat(n / 6),
    'token= lines': 'token=aaa\n'.repeat(n / 10),
    'one long value': `token=${'a'.repeat(n)}`,
    'escaped JSON': '{\\"token\\": \\"aaa\\"} '.repeat(n / 23),
    'spaces after keywords': `password${' '.repeat(n)}x`,
  });
  assertLinear(redactSecrets, inputs);
});

test('looking for named values is linear in names, repeats and one long value', () => {
  // On its own: URL and env patterns, older than this step, are slow on long names.
  assertLinear(redact.redactNamedValues, (n) => ({
    'one word': 'a'.repeat(n),
    'one word, quoted': `"${'a'.repeat(n)}`,
    underscores: 'a_'.repeat(n / 2),
    'underscores, then a value': `${'a_'.repeat(n / 2)}token=aaa`,
    'dots, quoted': `"${'a.'.repeat(n / 2)}`,
    'dots, quoted, a keyword at the end': `"${'a.'.repeat(n / 2)}password`,
    'keywords, quoted': `"${'token_'.repeat(n / 6)}`,
    quotes: '"\''.repeat(n / 2),
    backslashes: '\\'.repeat(n),
    'escaped quotes': '\\"'.repeat(n / 2),
    'escaped, unclosed': 'token=\\"aaa '.repeat(n / 12),
    'escaped, unclosed, no space': '\\"token\\":\\\\\\"a'.repeat(n / 15),
    'token= repeated': 'token='.repeat(n / 6),
    'token: repeated': 'token:'.repeat(n / 6),
    'token = repeated': 'token = '.repeat(n / 8),
    'calls': 'token=f('.repeat(n / 8),
    'properties': 'token=a.'.repeat(n / 8),
    'paths': 'pwd=/'.repeat(n / 5),
    'variables': 'token=$a'.repeat(n / 8),
    'open braces': 'token={a.'.repeat(n / 9),
    'Chinese keywords': '密码'.repeat(n / 2),
    'Chinese keywords, quoted': `"${'密码'.repeat(n / 2)}`,
    'Chinese keywords, a quote before each': '"密码'.repeat(n / 3),
    '密码= repeated': '密码='.repeat(n / 3),
    '密码 = repeated': '密码 = '.repeat(n / 5),
    '密码=x lines': '密码=x\n'.repeat(n / 5),
    'long Chinese text': '这是一段很长的普通中文文字'.repeat(n / 13),
    'long Chinese text, quoted': `"${'这是一段很长的普通中文文字'.repeat(n / 13)}`,
    'one long Chinese value': `密码=${'空'.repeat(n)}`,
    'one long variable': `token=${'$'}{${'a.'.repeat(n / 2)}`,
    'one long value': `token=${'a'.repeat(n)}`,
    'one long value, spaces': `token = ${'a'.repeat(n)}1`,
    'one long property': `token = ${'a.'.repeat(n / 2)}a`,
    'one long number': `token=${'1'.repeat(n)}`,
    'one long quoted value': `token="${'a'.repeat(n)}`,
  }));
});

const SHAPES = { quoted: 'password="Zq8kfake\nZq8kmore"', yaml: 'password: |\n  Zq8kfake\n  Zq8kmore', prefixed: 'db_password: "Zq8kfake"', 'prefixed, lines': '"dbPassword": "Zq8kfake\nZq8kmore"',
  escaped: raw`{\"db_password\": \"Zq8kfake\", \"user\": \"bob\"}`, bare: 'user_token=Zq8kfake', 'Chinese key': '数据库密码=Zq8kfake', 'Chinese key, quoted': "数据库密码: 'Zq8kfake Zq8kmore'" };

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

test('nor does one in the output of a command: the summary in the session cache', async () => {
  for (const [shape, secret] of Object.entries(SHAPES)) {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-slate-redact-output-')));
    const repo = join(home, 'repos', 'orders');
    mkdirSync(repo, { recursive: true });
    const at = Date.now() - 3600_000;
    await writeSessionLog(home, repo, 's1', [
      ev.user('test it', 'user', at),
      ev.turnStart(1, at),
      ev.bash('c1', 'npm test', at),
      ev.result('c1', `outputmark\n${secret}\n${'line of output\n'.repeat(80)}\n[exit code: 1]`, { time: at }),
      ev.turnEnd({ kind: 'completed' }, at + 1000),
    ]);
    const host = fakeHost({ list: [{ sessionId: 's1', updatedAt: at, running: false, cwd: repo, projections: { values: { title: null } } }] });
    const engine = createSlateEngine(host.ctx, { dshHome: home, getSettings: () => ({ ...DEFAULT_SETTINGS }), git: async () => ({ stdout: '', error: 'failed' }) });
    try {
      await engine.reconciler.run();
      await engine.reconciler.writeCache();
      const cache = readFileSync(engine.store.paths.sessionsCachePath, 'utf8');
      assert.match(cache, /outputmark/, `${shape}: the summary was written`);
      assert.doesNotMatch(cache, /Zq8k/, shape);
    } finally {
      engine.dispose();
      await new Promise((r) => setTimeout(r, 50));
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }
});

// ---- relay packs: `v3/state/relay/*.json` ----

const RELAY_SHAPES = { ...SHAPES, prefixed: 'dbPassword: "Zq8kfake"', 'yaml, nested': 'db:\n  password: |\n    Zq8kfake\n    Zq8kmore', 'yaml, nested, with Markdown': 'run `npm`:\n  password: |\n    Zq8kfake' };
const relayFile = (home) => {
  const dir = join(home, 'storages', 'dsh-slate', 'v3', 'state', 'relay');
  const files = readdirSync(dir).filter((n) => n.endsWith('.json'));
  assert.equal(files.length, 1);
  return readFileSync(join(dir, files[0]), 'utf8');
};

// The word before `after…`: a stored fold drops its [REDACTED] marks, and what follows `password:`
// is then taken for the value when it is redacted again.
/** Title, stage, memory and todo through the entries a user's text takes, then "New chat with progress". */
async function relayedFile({ title, stage, memory, todo }, { rawMemory = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-slate-redact-relay-')));
  const home = join(root, 'dsh-home');
  const repo = join(root, 'orders');
  mkdirSync(repo);
  const services = {
    typertGateway: { invoke: async (req) => (req.method === 'create' ? { sessionId: 'sess-new' } : {}) },
    workspaceRegistry: { list: () => [] },
  };
  const engine = createSlateEngine({ get: (name) => services[name], on: () => () => {}, emit() {} }, { dshHome: home, getSettings: () => ({ ...DEFAULT_SETTINGS }), archiveWatchMs: 0 });
  try {
    await engine.managedStore.preloadAll();
    const { projectId } = await engine.identity.resolveCwd(repo, { sessionId: 's1' });
    await engine.managedStore.ensureProject(projectId, { name: 'orders', repoRoot: repo });
    Object.assign(engine.index.ensure('s1'), { projectId, cwd: repo, live: true, turn: 1 });
    engine.tracker.handleEvent({ id: 's1', cwd: repo }, { type: 'session/title', id: 't1', seq: 1, time: Date.now(), data: { title } });
    assert.ok(engine.index.get('s1').eventTitle, 'the title was taken');
    // The store keeps the line breaks of a memory as it gets it.
    if (rawMemory) await engine.managedStore.addRule(projectId, { id: 'm1', text: memory, active: true, source: 'manual' });
    else await engine.endpoints.addLedgerMemory({ projectId, text: memory });
    await engine.endpoints.addLedgerTodo({ projectId, text: todo });
    await engine.handleFoldLandedM3({ sessionId: 's1', foldId: 'f1', tier: 1, topic: 'Paging', summary: stage, auto: false, archiveRef: 'strata://archive/s1/f1', createdAt: new Date().toISOString() });
    const res = await engine.endpoints.startRelaySession({ sessionId: 's1' });
    assert.equal(res.persisted, true);
    return relayFile(home);
  } finally {
    engine.dispose();
    await engine.relayPacks.flush?.();
    await new Promise((r) => setTimeout(r, 50));
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

const FIELDS = ['title', 'stage', 'memory', 'todo'];
const PLAIN = Object.fromEntries(FIELDS.map((f) => [f, `${f}mark one\n  two "three"\nfour`]));

test('relay file: no secret from any field', async () => {
  for (const [shape, secret] of Object.entries(RELAY_SHAPES)) {
    for (const field of FIELDS) {
      const file = await relayedFile({ ...PLAIN, [field]: `${secret}\nand after${field}` });
      assert.doesNotMatch(file, /Zq8k/, `${shape}: ${field}`);
      // A title has 40 characters, too few for what follows a long one.
      assert.match(file, field === 'title' ? /REDACTED/ : new RegExp(`after${field}`), `${shape}: ${field} was carried`);
    }
  }
});

test('relay file: a memory stored without redaction is redacted before its Markdown is taken out', async () => {
  for (const [shape, secret] of Object.entries(RELAY_SHAPES)) {
    const file = await relayedFile({ ...PLAIN, memory: `${secret}\nand aftermemory` }, { rawMemory: true });
    assert.doesNotMatch(file, /Zq8k/, shape);
    assert.match(file, /aftermemory/, shape);
  }
});

test('relay file: ordinary text over several lines is carried as it is', async () => {
  const { pack } = JSON.parse(await relayedFile(PLAIN));
  assert.equal(pack.fromTitle, 'titlemark one two "three" four');
  assert.match(pack.stageText, /^stagemark one two "three" four/);
  assert.deepEqual(pack.memories, ['memorymark one two "three" four']);
  assert.deepEqual(pack.todos, ['todomark one two "three" four']);
});

test('relay file: raw fields handed straight to the pack', async () => {
  for (const [shape, secret] of Object.entries(RELAY_SHAPES)) {
    const text = `${secret}\nafter`;
    for (const strataOn of [true, false]) {
      const home = mkdtempSync(join(tmpdir(), 'dsh-slate-redact-pack-'));
      const store = createRelayPackStore({ dir: relayPackDir(home), writeWaitMs: 60_000 });
      try {
        const pack = buildRelayPack({
          fromSessionId: 's1', fromTitle: text, projectId: 'p0123456789abcdef', at: Date.now(), strataOn,
          fold: { topic: text, summary: text }, recap: { now: text, next: text }, memories: [{ text }], todos: [{ text }],
        });
        assert.equal((await store.put('sess-new', pack)).persisted, true);
        const file = relayFile(home);
        assert.doesNotMatch(file, /Zq8k/, `${shape}, strata ${strataOn}`);
        assert.equal(file.match(/after/g).length, 5, `${shape}: every field was carried`);
      } finally {
        await store.dispose();
        rmSync(home, { recursive: true, force: true });
      }
    }
  }
});
