// SPEC §5.6: what the rules before 0.3.6 hid stays hidden, over every combination of
// redact-combos.cases.mjs. What may come through now is in ALLOWED, with the reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { redactNamedValues, redactSecrets } from '../src/redact.js';
import { redactYamlBlocks } from '../src/redact-named.js';
import { CONTEXTS, KEYS, QUOTES, SEPARATORS, VALUES, cellOf, readBefore, visitCases, wordsOf } from './redact-combos.cases.mjs';

const BARE = ['', '()'];
/**
 * `separators` and `keys`: where it is allowed, else everywhere. `approved`: the decision that allows
 * it. What has none is a leak: mend the rule, a reason of one's own is not enough.
 */
const ALLOWED = [
  { why: 'a call with names only', approved: 'calls, 2026-12-24', values: ['fakeFn(x)', 'load(name)', 'text(config.api_key)', 'await load(name)'], quotes: BARE },
  { why: 'an index into what programs read values from', approved: 'calls, 2026-12-24: an index stays as it was', values: ['os.environ["DB"]', 'argv[1]'], quotes: BARE },
  { why: 'a property with a name about secrets', approved: 'agreed case 58', values: ['config.db.password'], quotes: BARE },
  { why: 'a stand-in: a variable by its name, a placeholder', approved: 'agreed cases 54 to 56', values: ['$DB_PASSWORD', '<your-password>'], quotes: [...BARE, '``'] },
  { why: 'a variable with a name about secrets', approved: 'list of 2026-12-23: `accessToken = newToken;`', values: ['newToken'], quotes: [''], keys: /^access_?token$/i, separators: [' = '] },
  { why: 'a type after a colon', approved: 'agreed case 49', values: ['string'], quotes: [''], separators: [': ', '：', ':\n  ', ':\n\n'] },
  { why: 'a note: required, not right after `=`', approved: 'agreed case 66', values: ['required'], quotes: [''], separators: [': ', ' = ', '：', ':\n  ', ':\n\n'] },
  { why: 'a note in brackets as a whole', approved: 'review of 27bed58, 1', values: ['(required)', '(see wiki)'], quotes: BARE },
  { why: 'a note in brackets as a whole', approved: 'review of 27bed58, 1', values: ['required'], quotes: ['()', '（）'] },
  { why: 'a sentence that starts with a function word, not right after `=`', approved: 'agreed cases 74, 76, 77', values: ['the one from'], quotes: [''], separators: [': ', ' = ', '：', ':\n  ', ':\n\n'] },
  { why: 'a sentence in brackets', approved: 'review of 27bed58, 1', values: ['the one from'], quotes: ['()', '（）'] },
  { why: 'a length', approved: 'agreed case 68', values: ['至少八位'], quotes: ['', '()', '（）'] },
  { why: 'a length', approved: 'review of 27bed58, 1', values: ['（至少 8 位）'], quotes: BARE },
  { why: 'the working directory', approved: 'directories, 2026-12-24', values: ['/Users/fake/proj', '~/fake/app'], quotes: QUOTES, keys: /^pwd$/ },
  { why: 'Chinese after a mark after a value without any', approved: 'Chinese marks, 2026-12-24', values: ['Zq7fake，然后登录'], quotes: ['', '**'], words: ['然后登录'] },
];

test('whatever was hidden before 0.3.6 is hidden, or allowed with a reason', () => {
  const before = readBefore();
  const shown = new Map();
  const used = new Map();
  let unstable = 0;
  let count = 0;
  for (const quotes of QUOTES) {
    for (const value of VALUES) {
      const words = wordsOf(value);
      const hidden = before.get(cellOf(value, quotes));
      assert.equal(hidden?.length, KEYS.length * SEPARATORS.length * CONTEXTS.length, 'redact-combos.before.json is out of date, see redact-combos.cases.mjs');
      const rules = ALLOWED.filter((rule) => rule.values.includes(value) && rule.quotes.includes(quotes));
      visitCases(value, quotes, (text, index, key, separator) => {
        count += 1;
        const out = redactSecrets(text);
        if (index % 7 === 0 && redactSecrets(out) !== out) unstable += 1;
        const left = hidden[index] === '0' ? [] : words.filter((word, i) => (parseInt(hidden[index], 32) & (1 << i)) && out.includes(word));
        if (left.length === 0) return;
        const rule = rules.find((one) => (!one.words || left.every((word) => one.words.includes(word))) && (!one.keys || one.keys.test(key)) && (!one.separators || one.separators.includes(separator)));
        if (rule) used.set(rule, (used.get(rule) ?? 0) + 1);
        else if (!shown.has(cellOf(value, quotes))) shown.set(cellOf(value, quotes), `${JSON.stringify(text)} -> ${JSON.stringify(out)}`);
      });
    }
  }
  assert.ok(count > 300_000);
  assert.deepEqual([...shown.values()].slice(0, 40), [], `${shown.size} values with their quotes`);
  assert.equal(unstable, 0, 'the second run changes nothing');
  assert.deepEqual(ALLOWED.filter((rule) => !used.has(rule) || !rule.approved), [], 'no reason that is not needed or not approved');
  if (process.env.REDACT_COMBOS_TABLE) for (const [rule, cases] of used) console.log(JSON.stringify([cases, rule.why, rule.values, rule.approved]));
});

// A break before, after and inside the value, and a block.
const IN_JSON = [(x) => x, (x) => `${x}\nnext line`, (x) => `see:\n${x}, and more`, (x) => x.replace(/[:=：]\s*(?=\S)/, (sep) => `${sep.trim()}\r\n\t`), (x) => x.replace(/[:：]\s*(?=\S)/, ': |\n    first9\n    ')];

test('in JSON the same goes and the same stays, one layer or two', () => {
  const named = (text) => redactNamedValues(redactYamlBlocks(text));
  const wrong = [];
  let count = 0;
  let turn = 0;
  for (const redact of [redactSecrets, named]) {
    for (const quotes of QUOTES) {
      for (const value of VALUES) {
        visitCases(value, quotes, (line) => {
          turn += 1;
          if (turn % (redact === named ? 101 : 29) !== 0) return;
          const text = IN_JSON[count % IN_JSON.length](line);
          count += 1;
          const plain = redact(text);
          let json = text;
          let done = plain;
          for (let layer = 1; layer <= 2; layer += 1) {
            json = JSON.stringify({ text: json, user: 'bob' });
            done = JSON.stringify({ text: done, user: 'bob' });
            const out = redact(json);
            // Every byte: the fields beside it, the breaks and the escapes too.
            if (out !== done) wrong.push(`${json} -> ${out}`);
            else if (redact(plain) === plain && redact(done) !== done) wrong.push(`twice: ${done}`);
          }
        });
      }
    }
  }
  assert.ok(count > 15_000);
  assert.deepEqual(wrong.slice(0, 20), [], `${wrong.length} texts`);
});

test('a quote inside a value: no piece of it stays, in JSON neither', () => {
  const shown = [];
  for (const key of KEYS) {
    for (const separator of ['=', ': ', '：', ' = ']) {
      for (const value of ['fake"mid9', "fake'mid9", 'fake`mid9', 'fake”mid9', 'fake"mid"com9', 'Zq7"fakeA9"b8', 'fake"$mid9', 'fake!"mid9']) {
        for (const context of [(x) => x, (x) => `${x} next`, (x) => `${x}\nnext`, (x) => `${x};next`]) {
          const text = context(`${key}${separator}${value}`);
          for (const input of [text, JSON.stringify({ text, k: 1 }), JSON.stringify({ text: JSON.stringify({ text }), k: 1 })]) {
            const out = redactSecrets(input);
            if (/fake|mid|com9|Zq7|b8/.test(out)) shown.push(`${input} -> ${out}`);
            if (input !== text) assert.equal(JSON.parse(out).k, 1);
          }
        }
      }
    }
  }
  assert.deepEqual(shown.slice(0, 20), [], `${shown.length} texts`);
});

test('values in JSON that are no strings: it still parses, the fields beside them stay', () => {
  const values = [12345, 0, -12345, 12.5, -0.5, 1.5e30, 12345678901234, true, false, null, [], {}, [12345], [12345, 678], [-1, 2.5, 'abc'], ['fakeA9', 'b8fake'],
    [true, null, 12345], [[1, 2], [345]], [{ a: 1 }, 5], [1, { password: 678, a: 1 }], { a: 12345 }, [' ', '"', 'a,b]'], [''], '12345', ['required', 'min:8']];
  const digits = /12345|678|12\.5|345/;
  for (const key of [...KEYS, 'passwords', 'userToken', 'a "password"']) {
    for (const value of values) {
      for (const indent of [0, 2, '\t']) {
        for (const make of [(o) => o, (o) => [o, o], (o) => ({ o, z: [1] })]) {
          const json = JSON.stringify(make({ a: 1, [key]: value, k: 'keep' }), null, indent);
          for (const input of [json, JSON.stringify({ json, k: 2 }), `body ${json}\nnext`, json.replace(/[\u4e00-\u9fff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16)}`)]) {
            const out = redactSecrets(input);
            const named = redactNamedValues(redactYamlBlocks(input));
            for (const done of [out, named]) {
              let parsed = JSON.parse(done.replace(/^body |\nnext$/g, ''));
              if (parsed.json) parsed = JSON.parse(parsed.json);
              const object = parsed.o ?? parsed[0] ?? parsed;
              assert.equal(object.k, 'keep', done);
              assert.equal(object.a, 1, done);
              assert.equal(Array.isArray(object[key]), Array.isArray(value), done);
              // Below an object the names count for themselves.
              if (/password$|pwd|secret|api_key|private_key|密码/i.test(key) && !/^a /.test(key) && !JSON.stringify(value).includes('{')) assert.doesNotMatch(JSON.stringify(object[key]), digits, input);
            }
            assert.equal(redactSecrets(out), out);
          }
        }
      }
    }
  }
  assert.equal(redactSecrets('password: 12345'), 'password: [REDACTED]');
  assert.equal(redactSecrets('{"password":12345'), '{"password":"[REDACTED]"');
});
