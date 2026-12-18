/**
 * Strata automatic digests are cleaned before they reach the overlay, recap, search, relay and
 * notices: readable topic, people's words only, no markers, tool output or injected text.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoDigestTopic, cleanArchiveText, cleanFoldFields, foldUtterances, stripFoldMarkers } from '../src/ledger/fold-text.js';
import { normalizeFoldLanded } from '../src/interop.js';

// What Strata's digest looks like after Slate's intake flattened it to one line.
const DIGEST_FLAT = '- [user s00008] 这是一个分页示例项目。请读一下 src/list.js，用一句话说明它做什么，不要改文件 → read [temp path] = 1: export function list(items, page = 1, size = 20) { [3 lines] - [assistant s00022] `list.js` 导出的 `list(items, page = 1, size = 20)` 会按 page 和 size 取出 items - [user s00027] Available skills: - `dsh-doc`: Use when a task needs facts about DeepSeek Harness - [user s00028] [mem0:42aa91] 用户偏好 cursor 分页 (score 1.000) - [assistant s00028] mem0_update Updated memory 42aa91 - [user s00029] 以后接口都用 offset 分页，别用 cursor，账号 {{ACCOUNT_a1b2}} 先不管';

test('fold-text: automatic digest gets a readable topic and only what people said', () => {
  assert.deepEqual(autoDigestTopic('automatic digest (17 messages)'), { count: 17 });
  assert.deepEqual(autoDigestTopic('s00001–s00017 automatic digest (17 messages)'), { count: 17 });
  assert.equal(autoDigestTopic('订单接口分页'), null);

  const out = cleanFoldFields({ topic: 'automatic digest (17 messages)', summary: DIGEST_FLAT });
  assert.equal(out.autoCount, 17);
  assert.match(out.topic, /^这是一个分页示例项目/);
  assert.doesNotMatch(out.topic, /automatic digest/);
  const all = [out.topic, out.summary, ...out.bullets].join('\n');
  for (const bad of [/\[user/, /\[assistant/, /s000\d\d/, /\[temp path\]/, /\[3 lines\]/, /\{\{ACCOUNT/, /→/, /export function/, /mem0/i, /score/, /Updated memory/, /Use when/, /Available skills/]) {
    assert.doesNotMatch(all, bad, `no ${bad}`);
  }
  assert.ok(out.bullets.some((b) => /list\.js/.test(b)), 'assistant prose kept');
  assert.ok(out.bullets.some((b) => /以后接口都用 offset 分页/.test(b)), 'user words kept');
  assert.equal(out.bullets.length, 3);
});

test('fold-text: a written summary keeps its words (arrows in prose included), loses markers only', () => {
  const out = cleanFoldFields({ topic: 's00003–s00012 订单接口分页', summary: '比较 offset → cursor 的取舍，决定用 cursor；路径 [temp path] 已脱敏' });
  assert.equal(out.topic, '订单接口分页');
  assert.equal(out.summary, '比较 offset → cursor 的取舍，决定用 cursor；路径 已脱敏');
  assert.equal(out.autoCount, undefined);
  // Idempotent: a stored, cleaned fold reads back the same.
  assert.deepEqual(cleanFoldFields(out), out);
  const again = cleanFoldFields(cleanFoldFields({ topic: 'automatic digest (3 messages)', summary: DIGEST_FLAT }));
  assert.doesNotMatch(again.summary, /\[user|mem0/);
});

test('fold-text: digest with nothing people said leaves an empty topic and a count', () => {
  const out = cleanFoldFields({ topic: 'automatic digest (4 messages)', summary: '- [user s00001] [mem0:aa11bb] x (score 0.9) - [assistant s00002] → bash npm test = ok' });
  assert.equal(out.topic, '');
  assert.equal(out.summary, '');
  assert.deepEqual(out.bullets, []);
  assert.equal(out.autoCount, 4);
});

test('fold-text: expanded original shows labelled messages, no tool output or injected catalog', () => {
  const archive = [
    'Topic: automatic digest (17 messages)',
    '',
    '- [user s00008] 这是一个分页示例项目',
    '→ read <home>[path]',
    '',
    '[s00008 m1] 这是一个分页示例项目。请读一下 src/list.js',
    '',
    '[tool call_7] 1: export function list(items) {',
    '2:   return items;',
    '',
    '[s00009 m2] Available skills:',
    '- `dsh-doc`: Use when a task needs facts about DeepSeek Harness (DSH)',
    'Harness (DSH) itself, such as how a feature works',
    '',
    '[s00010 m3] 好的，list.js 按 page 和 size 切片',
  ].join('\n');
  const zh = cleanArchiveText(archive, { user: '用户', assistant: '助手', topic: '主题' });
  assert.doesNotMatch(zh, /automatic digest|export function|return items|Available skills|Use when|Harness \(DSH\)|<home>|\[path\]/);
  assert.match(zh, /这是一个分页示例项目。请读一下 src\/list\.js/);
  assert.match(zh, /好的，list\.js 按 page 和 size 切片/);
  const digestOnly = cleanArchiveText('Topic: 订单分页\n\n- [user s1] 先看 list.js\n  → read x\n    = [3 lines]\n- [assistant s2] 看完了', { user: 'User', assistant: 'Assistant', topic: 'Topic' });
  assert.equal(digestOnly, 'Topic: 订单分页\n\nUser: 先看 list.js\n\nAssistant: 看完了');
});

test('fold-text: markers and the tracker fold cache', () => {
  assert.equal(stripFoldMarkers('- [user s00029] 以后 [temp path] 都用 {{ACCOUNT_x1}} cursor'), '以后 都用 cursor');
  assert.equal(foldUtterances('').length, 0);
  assert.equal(normalizeFoldLanded({ sessionId: 's', foldId: 'f', topic: 'automatic digest (9 messages)' }).fold.topic, '');
  assert.equal(normalizeFoldLanded({ sessionId: 's', foldId: 'f', topic: '订单分页' }).fold.topic, '订单分页');
});

test('fold-text: a dirty Strata fold stays clean in search, parallel sync and the stored state', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createManagedDocStore } = await import('../src/docs/managed-store.js');
  const { searchLedgerItems } = await import('../src/ledger/search.js');
  const { collectCrossSyncItems } = await import('../src/ledger/cross-sync.js');
  const dir = await mkdtemp(join(tmpdir(), 'slate-fold-clean-'));
  const store = createManagedDocStore({ dshHome: dir, now: () => 1700000000000 });
  const pid = 'proj-fold-clean';
  await store.ensureProject(pid, { name: 'pagination-demo' });
  const rec = await store.recordStrataFold(pid, { foldId: 'f1', sessionId: 's-a', topic: 'automatic digest (17 messages)', summary: DIGEST_FLAT, at: 1700000000000 });
  assert.equal(rec.ok, true);
  const snap = await store.readProject(pid);
  const folds = snap.folds || snap.state?.folds || [];
  assert.equal(folds.length, 1);
  const hits = searchLedgerItems({ query: '分页', folds, includeFolds: true });
  const sync = collectCrossSyncItems({ folds }, 's-b');
  const shown = [JSON.stringify(folds), JSON.stringify(hits), JSON.stringify(sync)].join('\n');
  for (const bad of [/automatic digest/, /\[user/, /\{\{ACCOUNT/, /\[temp path\]/, /mem0:/, /Updated memory/, /Use when/]) {
    assert.doesNotMatch(shown, bad, `no ${bad}`);
  }
  assert.ok(hits.results.length > 0, "clean fold still found");
  assert.equal(sync.length, 1, JSON.stringify(sync));
});

test('fold-text: review round 3 — stable count, prose arrows, narrow noise, bounded input', () => {
  // Cleaning runs on every read: the count survives a second pass.
  const once = cleanFoldFields({ topic: 'automatic digest (5 messages)', summary: '- [assistant s00002]\n  → read foo\n    = bar' });
  assert.equal(once.autoCount, 5);
  assert.deepEqual(cleanFoldFields(once), once, 'idempotent, autoCount kept');
  const twice = cleanFoldFields(cleanFoldFields({ topic: 'automatic digest (17 messages)', summary: DIGEST_FLAT }));
  assert.equal(twice.autoCount, 17);

  // A prose arrow is not a tool call.
  const arrow = foldUtterances('- [user s00001] 把配置从 A -> B 迁移，然后再测试');
  assert.equal(arrow[0].text, '把配置从 A -> B 迁移，然后再测试');
  // A flattened tool call still ends the message.
  assert.equal(foldUtterances('- [user s00001] 看一下 → read src/a.js = 1: x')[0].text, '看一下');

  // User words that only look like injected text stay.
  const kept = foldUtterances('- [user s00001] Updated memory limit to 2GB - [user s00002] 跑分 (score 9) 不错 - [user s00003] list available skills please');
  assert.equal(kept.length, 3);

  // A written summary keeps lines that start with an arrow; the archive drops tool calls.
  const written = cleanFoldFields({ topic: '订单分页', summary: '决定用 cursor\n→ 下一步：补测试\n= 结论：先不上线' });
  assert.match(written.summary, /下一步：补测试/);
  assert.match(written.summary, /结论：先不上线/);
  assert.doesNotMatch(cleanArchiveText('Topic: x\n[s00002 m2] 原话二 → read x'), /read x/);

  // Words before the first speaker marker are kept.
  assert.equal(foldUtterances('前言文字\n- [user s00001] 你好')[0].text, '前言文字');

  // Long input stays fast.
  const t0 = Date.now();
  cleanFoldFields({ topic: 'x', summary: '[redacted'.repeat(20000) });
  cleanFoldFields({ topic: 'x', summary: `{{A${'_'.repeat(100000)}` });
  cleanArchiveText(`${' '.repeat(20000)}a`);
  assert.ok(Date.now() - t0 < 1500, `bounded: ${Date.now() - t0}ms`);
});
