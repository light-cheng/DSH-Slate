// SPEC §5.6 / §6.3.1: every redaction shape, home → ~, clamping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { clampLine, homeToTilde, redactBlock, redactLine, redactSecrets } from '../src/redact.js';

const CASES = [
  ['OpenAI key', 'key sk-proj-abcdefghijklmnop1234', 'sk-proj-abcdefghijklmnop1234'],
  ['GitHub classic', 'token ghp_abcdefghijklmnopqrstuvwxyz0123', 'ghp_abcdefghijklmnopqrstuvwxyz0123'],
  ['GitHub fine-grained', 'github_pat_11ABCDEFG0123456789_abcdefghij', 'github_pat_11ABCDEFG0123456789_abcdefghij'],
  ['Slack xoxb', 'xoxb' + '-1234567890-abcdefghij', 'xoxb' + '-1234567890-abcdefghij'],
  ['Slack xoxa', 'xoxa' + '-1234567890-abcdefghij', 'xoxa' + '-1234567890-abcdefghij'],
  ['Slack xoxp', 'xoxp' + '-1234567890-abcdefghij', 'xoxp' + '-1234567890-abcdefghij'],
  ['AWS', 'AKIA' + 'IOSFODNN7EXAMPLE', 'AKIA' + 'IOSFODNN7EXAMPLE'],
  ['Bearer', 'curl -H "Authorization: Bearer abcdef1234567890xyz"', 'abcdef1234567890xyz'],
  ['bare bearer', 'use bearer abcdef1234567890xyz now', 'abcdef1234567890xyz'],
  ['URL credentials', 'git clone https://user:hunter2pass@example.com/r.git', 'hunter2pass'],
  ['--password=', 'mysql --password=s3cretValue -u root', 's3cretValue'],
  ['--token flag', 'npm publish --token npm_abcdef123456', 'npm_abcdef123456'],
  ['*_KEY=', 'OPENAI_API_KEY=abc123xyz node run.js', 'abc123xyz'],
  ['*_TOKEN=', 'export NPM_TOKEN="tok-987654"', 'tok-987654'],
  ['*_SECRET=', 'AWS_SECRET=zzzzSECRETzzzz make deploy', 'zzzzSECRETzzzz'],
  ['JWT', 'eyJh' + 'bGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
  ['private key', '----' + '-BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----', 'MIIE'],
  ['password: (Mem0)', 'password: opensesame', 'opensesame'],
  ['密码 (Mem0)', '密码：abc123', 'abc123'],
];

test('§5.6 patterns are all redacted', () => {
  for (const [label, input, secret] of CASES) {
    const out = redactSecrets(input);
    assert.equal(out.includes(secret), false, `${label}: ${out}`);
    assert.ok(out.includes('[REDACTED]'), label);
  }
});

test('plain text is left alone', () => {
  for (const text of ['npm test', 'the bearer of this letter', '密码是什么', 'git status', 'TOKEN_COUNT is 5']) {
    assert.equal(redactSecrets(text), text);
  }
  assert.equal(redactSecrets(null), '');
  assert.equal(redactSecrets({ a: 'sk-abcdefghijklmnop' }).includes('sk-abcdefghijklmnop'), false);
});

test('home directory shows as ~; lines are collapsed and clamped; blocks are byte-capped', () => {
  const home = homedir();
  assert.equal(homeToTilde(`cd ${home}/proj && ls`), 'cd ~/proj && ls');
  assert.equal(homeToTilde('x', '/'), 'x');
  assert.equal(redactLine(`  ran\n\n tests in ${home}/a `, 120), 'ran tests in ~/a');
  assert.equal(clampLine('一二三四五六', 4), '一二三…');
  const block = redactBlock('é'.repeat(100), 51);
  assert.equal(block.truncated, true);
  assert.ok(Buffer.byteLength(block.content) <= 51);
  assert.equal(block.content, 'é'.repeat(25));
  assert.deepEqual(redactBlock('ok\nfine', 100), { content: 'ok\nfine', bytes: 7, truncated: false });
});
