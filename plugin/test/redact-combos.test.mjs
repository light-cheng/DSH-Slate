// SPEC §5.6: what the rules before 0.3.6 hid stays hidden, over every combination of
// redact-combos.cases.mjs. What may come through now is in ALLOWED, with the reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { redactNamedValues, redactSecrets } from '../src/redact.js';
import { redactYamlBlocks } from '../src/redact-named.js';
import { CONTEXTS, KEYS, QUOTES, SEPARATORS, VALUES, cellOf, readBefore, visitCases, wordsOf } from './redact-combos.cases.mjs';

const BARE = ['', '()'];
/** `separators` and `keys`: where it is allowed, else everywhere. */
const ALLOWED = [
  { why: 'a call, by the form or the name of the function', values: ['getPassword(9)', 'fakeFn(x)', 'load(name)'], quotes: BARE },
  { why: 'an index into what programs read values from', values: ['os.environ["DB"]', 'argv[1]'], quotes: BARE },
  { why: 'a property with a name about secrets', values: ['config.db.password'], quotes: BARE },
  { why: 'a stand-in: a variable by its name, a placeholder', values: ['$DB_PASSWORD', '<your-password>'], quotes: [...BARE, '``'] },
  { why: 'a variable with a name about secrets', values: ['newToken'], quotes: [''], keys: /^access_?token$/i, separators: [' = '] },
  { why: 'a type after a colon', values: ['string'], quotes: BARE, separators: [': ', '：', ':\n  '] },
  { why: 'a note: required, not right after `=`', values: ['required'], quotes: [''], separators: [': ', ' = ', '：', ':\n  '] },
  { why: 'a note in brackets as a whole', values: ['(required)', '(see wiki)'], quotes: BARE },
  { why: 'a note in brackets as a whole', values: ['required'], quotes: ['()', '（）'] },
  { why: 'a sentence that starts with a function word, not right after `=`', values: ['the one from'], quotes: [''], separators: [': ', ' = ', '：', ':\n  '] },
  { why: 'a sentence in brackets', values: ['the one from'], quotes: ['()', '（）'] },
  { why: 'a length', values: ['至少八位'], quotes: ['', '()', '（）'] },
  { why: 'a length', values: ['（至少 8 位）'], quotes: BARE },
  { why: 'the next key: a name with a colon on the line below', values: ['fake：com9'], quotes: ['', '**'], keys: /^密码$/, separators: [':\n  '] },
  { why: 'the working directory', values: ['/fake/'], quotes: ['""', "''", '“”', '「」'], keys: /^pwd$/ },
];

test('whatever was hidden before 0.3.6 is hidden, or allowed with a reason', () => {
  const before = readBefore();
  const shown = new Map();
  const used = new Set();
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
        if (hidden[index] === '0' || !words.some((word, i) => (parseInt(hidden[index], 32) & (1 << i)) && out.includes(word))) return;
        const rule = rules.find((one) => (!one.keys || one.keys.test(key)) && (!one.separators || one.separators.includes(separator)));
        if (rule) used.add(rule);
        else if (!shown.has(cellOf(value, quotes))) shown.set(cellOf(value, quotes), `${JSON.stringify(text)} -> ${JSON.stringify(out)}`);
      });
    }
  }
  assert.ok(count > 300_000);
  assert.deepEqual([...shown.values()].slice(0, 40), [], `${shown.size} values with their quotes`);
  assert.equal(unstable, 0, 'the second run changes nothing');
  assert.deepEqual(ALLOWED.filter((rule) => !used.has(rule)), [], 'no reason that is not needed');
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
