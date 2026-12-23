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
    'db_pwd=⟦/Users/x/proj⟧', 'user_pwd="⟦/Users/x/proj⟧"', 'password=⟦/Users/x/proj⟧', '--pwd=⟦/Users/x/proj⟧', 'OLDPWD=⟦/Users/x/proj⟧', 'Pwd=⟦/Users/x/proj⟧',
    'pwd=⟦/aB3xQ/9KdZ+w==⟧', 'PWD=⟦/fake⟧', 'pwd=⟦/fake/⟧', 'pwd=⟦~/fake⟧', 'pwd="⟦/Users/x=9/a⟧"', 'pwd=⟦/Users/a+b/c⟧', 'pwd=⟦/Users/aB3xQ9z/a⟧', 'pwd="⟦/Users/aB3xQ9z/a⟧"',
    'pwd=⟦./src/app⟧', 'pwd=⟦../src/app⟧', raw`pwd=⟦C:\proj\a⟧`, 'pwd: ⟦/Users//x⟧', 'pwd=⟦/8765/4321⟧', 'pwd=⟦/a/8f3k2j5h6g7d8s9a0q1w⟧', 'pwd=⟦/Users/x!9/a⟧', '密码=⟦/Users/x/proj⟧',
  ]);
  stays(['pwd=/Users/x/proj', 'PWD="/Users/x/my-proj"', 'pwd: ~/code/app', 'pwd=“/Users/x/proj”', "pwd='/srv/app_1/v2.3/'", 'PWD="/Users/x/my proj"', '(pwd=/Users/x/proj)', 'pwd: /Users/x/项目, next', 'cd x; pwd=/a/b; ls']);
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
    '{ password: getPassword() }', '(password = getPassword())', 'password: getPassword().trim()', 'password: load(x).get(y.z).trim();', 'password: getPassword()?.value', 'password = os.environ["DB"]', 'password = argv[1]', 'password: getPassword() || x',
    '`password = getPassword()`', '密码=getPwd()，然后', 'password: getPassword(', 'token = tokens.slice(1, 3)', 'password=$(get_password)', 'password: function (x) {',
  ]);
});

test('Chinese marks: prose after a value without Chinese, part of any other', () => {
  goes([
    '密码：⟦芝麻，开门⟧', 'password: ⟦芝麻，开门⟧', 'password：⟦芝麻，开门⟧', 'password: ⟦Zq7芝麻，开门⟧', 'password: ⟦(Zq7fake，开门)⟧', '密码：⟦（芝麻，开门）⟧', '密码：⟦芝麻，开门⟧。然后登录', '密码：⟦芝麻、开门：大吉⟧ 然后', '密码：⟦芝麻，开门⟧！好',
    '密码：⟦芝麻，开门⟧\n下一行', '密码=⟦芝麻“开门”吧⟧', '（密码：⟦芝麻，开门⟧）后面', '【口令：⟦芝麻，开门⟧】', '密码：⟦芝麻⟧，口令：⟦开门⟧', '密码：⟦芝麻，开门⟧，', '密码：“⟦芝麻，开门⟧”，然后', 'password: "⟦Zq7fake，然后登录⟧"',
    'password: ⟦Zq7fake⟧，然后登录', '密码：⟦Zq7fake⟧，然后登录', '密码：⟦Zq7fake⟧。然后登录', 'password: ⟦Zq7fake，A9b⟧',
  ]);
  stays(['密码：至少 8 位，区分大小写', '密码：必填，不能为空', '密码：请输入密码，然后登录', '忘记密码：联系管理员，然后重置']);
});

// ---- after an escape ----

const R = 'Zq7fakeA9b'.repeat(4);
/** For each rule in turn: a text it changes, no word about secrets around it. */
const SAMPLES = [
  `--password=${R}`, raw`A_KEY=\"Zq7fakeA9b\"`, `A_KEY=${R}`,
  `-----BEGIN PRIVATE KEY-----\n${R}\n-----END PRIVATE KEY-----`, `Authorization: Bearer ${R}`, `Bearer ${R}`, 'postgres://u:Zq7fakeA9b@h/db', `password=${R}`,
  `sk-${R}`, `ghp_${R}`, `sk_live_${R}`, `glpat-${R}`, `hf_${R}`, 'AKIAZQ7FAKEA9BCDEFGH', `tvly-${R}`, `AIza${R.slice(0, 35)}`, `eyJhbGciOiJI.eyJzdWIiOiIx.${R}`,
  'redis://:Zq7fakeA9b@h', 'https://Zq7fakeA9b@h/x', `https://h/x?token=${R}`,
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
  for (const sample of SAMPLES) {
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
