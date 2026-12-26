/**
 * 0.3.2: copied summaries, the progress recap and the /recap capsule are plain text: Markdown
 * goes before any cut, and a cut never lands inside a marker. Example data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainClip, stripInlineMarkdown, trimCutMarker } from '../src/plain-text.js';
import { ovBuildPlainSummaryText } from '../src/ui/overlay-model.js';
import { sanitizeExportText } from '../src/slate-context.js';
import { firstSentence } from '../src/state-machine.js';
import { buildRelayPack } from '../src/handoff/relay.js';
import { cleanFoldFields } from '../src/ledger/fold-text.js';

const t = (key, vars = {}) => `${key}${vars.project ? `:${vars.project}` : ''}`;

test('plain text: Markdown removed, words kept', () => {
  assert.equal(stripInlineMarkdown('已改成 **cursor 分页**，用 `listOrders` 取数据'), '已改成 cursor 分页，用 listOrders 取数据');
  assert.equal(stripInlineMarkdown('看 [分页文档](https://docs.example.com/a_(b)) 和 *重点*'), '看 分页文档 和 重点');
  assert.equal(stripInlineMarkdown('- [ ] 补测试\n1. 第一步\n## 小结\n> 引用'), '补测试\n第一步\n小结\n引用');
  assert.equal(stripInlineMarkdown('```js\nconst a = 1;\n```'), 'const a = 1;');
  for (const kept of ['a*b*c', 'snake_case_name', '2 * 3 = 6', '订单列表用 cursor 分页']) assert.equal(stripInlineMarkdown(kept), kept);
});

test('plain text: a cut never lands inside a marker or a code span', () => {
  assert.equal(trimCutMarker('看一下 [s0001'), '看一下');
  assert.equal(trimCutMarker('账号 {{ACCOUNT_ab'), '账号');
  const line = '已经把 `[s00012 m3]` 里的 **cursor 分页** 改完了，测试全部通过';
  for (let max = 6; max <= 40; max += 1) {
    const out = plainClip(line, max);
    assert.doesNotMatch(out, /[`*]|\[[^\]]*…$|\[…/, `${max}: ${out}`);
    assert.ok(Array.from(out).length <= max, `${max}: ${out}`);
  }
  assert.doesNotMatch(sanitizeExportText('查看 /Users/example/work/orders.js 里的分页', 9), /\[[a-z]*…$/);
});

test('plain text: copy summary, progress line, relay note and fold text carry no Markdown', () => {
  const ledger = {
    projectName: 'orders-demo',
    progressRecap: { now: '已改成 **cursor 分页**，用 `listOrders`', next: '补 `CSV` 导出的单测' },
    memories: [{ text: '分页统一用 **cursor**' }],
    todos: [{ text: '核对 `orders.js` 的分页', done: false }],
  };
  const copied = ovBuildPlainSummaryText(t, { projectName: 'orders-demo', ledger });
  assert.doesNotMatch(copied, /[`*]/);
  assert.match(copied, /已改成 cursor 分页，用 listOrders/);
  assert.equal(firstSentence('已改成 **cursor 分页**。接下来补测试。'), '已改成 cursor 分页。');
  const pack = buildRelayPack({ fromSessionId: 's1', fromTitle: '**订单**', projectId: 'p', at: 1, strataOn: true, fold: { topic: '`分页`', summary: '改成 **cursor**' }, memories: [{ text: '用 `pnpm`' }], todos: [{ text: '补 **测试**' }] });
  assert.doesNotMatch(JSON.stringify(pack), /[`*]/);
  const fold = cleanFoldFields({ topic: 'automatic digest (2 messages)', summary: '- [user s00001] 把 `listOrders` 改成 cursor 分页 - [assistant s00002] 已改成 **cursor 分页**，测试通过。' });
  assert.doesNotMatch(JSON.stringify(fold), /[`*]/);
});

test('plain text: what is inside code is literal', () => {
  assert.equal(stripInlineMarkdown('Always add `__init__.py`'), 'Always add __init__.py');
  assert.equal(stripInlineMarkdown('**改 `src/**/*.test.js` 和 `lib/**`**，别动 `*_old_*`'), '改 src/**/*.test.js 和 lib/**，别动 *_old_*');
  assert.equal(stripInlineMarkdown('用 ``a`b`` 和 `[x](y)`'), '用 a`b 和 [x](y)');
  assert.equal(stripInlineMarkdown('```py\nfrom __init__ import *args\n```'), 'from __init__ import *args');
  // Without backticks too: a file name and a glob are not emphasis.
  for (const kept of ['Always add __init__.py', 'src/**/*.js and lib/**/*.ts']) assert.equal(stripInlineMarkdown(kept), kept);
  assert.equal(stripInlineMarkdown('__重点__ and **bold**.'), '重点 and bold.');
  assert.equal(stripInlineMarkdown('an unpaired ` tick'), 'an unpaired tick');
});

test('plain text: a stored copy keeps where a link points, without credentials', () => {
  const copy = (text) => stripInlineMarkdown(text, { links: true });
  assert.equal(copy('Use [the API](https://example.org/v1)'), 'Use the API (https://example.org/v1)');
  assert.notEqual(copy('Use [the API](https://example.org/v1)'), copy('Use [the API](https://example.org/v2)'));
  assert.equal(copy('[`my_api_v1`](https://example.org/_a_/__b__ "t")'), 'my_api_v1 (https://example.org/_a_/__b__)');
  assert.equal(copy('[https://example.org](https://example.org)'), 'https://example.org');
  assert.equal(copy('[a](https://user:pw@example.org/x?page=2)'), 'a (https://example.org/x?page=2)');
  assert.equal(copy('[a](https://example.org/x?page=2&X-Amz-Signature=abc#top)'), 'a (https://example.org/x)');
  assert.equal(stripInlineMarkdown('Use [the API](https://example.org/v1)'), 'Use the API', 'shown text keeps the label only');
});

test('plain text: a very long link query takes linear time', () => {
  const copy = (query) => stripInlineMarkdown(`[a](https://x.y/${query})`, { links: true });
  const long = `?${'&a'.repeat(100_000)}`;
  copy('?a=1');
  const started = performance.now();
  assert.equal(copy(long), `a (https://x.y/${long})`);
  assert.equal(copy(`${long}&token=abc`), 'a (https://x.y/)');
  assert.equal(copy(`?${'a=1&'.repeat(50_000)}api_key=x`), 'a (https://x.y/)');
  const ms = performance.now() - started;
  // Quadratic: several seconds at this length.
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`);
  assert.equal(copy('?token&x=1'), 'a (https://x.y/)');
  assert.equal(copy('monkey=1?page=2'), 'a (https://x.y/monkey=1?page=2)');
});

test('plain text: a long run of `[` without a link takes linear time', () => {
  const run = '['.repeat(100_000);
  stripInlineMarkdown('[a](https://x.y)');
  const started = performance.now();
  assert.equal(stripInlineMarkdown(run), run);
  const ms = performance.now() - started;
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`);
});
