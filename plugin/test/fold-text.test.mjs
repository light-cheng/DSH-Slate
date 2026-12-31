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

// A digest as Strata writes it (one line per message), with the Host's time-context note, tool
// calls and their output, and the assistant's Markdown. Example data only.
const TIME_NOTE = 'Time sampled while preparing turn 3, step 1: 2026-12-18T15:02:11+08:00[Asia/Shanghai]\nBrowser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.\nElapsed since the preceding model-visible message: 2m 4s.';
const DIGEST_REAL = [
  '- [user s00003] Time sampled while preparing turn 3, step 1: 2026-12-18T15:02:11+08:00[Asia/Shanghai] Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone. Elapsed since the preceding model-visible message: 2m 4s.',
  '- [user s00004] 订单列表接口要支持分页。先看一下 src/orders.js 现在怎么取数据',
  '  → read src/orders.js',
  '    = 1: export async function listOrders(db) { [42 lines]',
  '- [assistant s00005] 现在 `listOrders` 一次取出全部订单，没有分页。可以加 page 和 size 两个参数。',
  '- [user s00006] 那就按 cursor 分页吧，每页 20 条',
  '  → bash npm test',
  '    = ERROR 2 failing [exit 1]',
  '- [assistant s00007] 已改成 **cursor 分页**，每页 20 条，测试全部通过。',
].join('\n');

test('fold-text 0.3.2: an automatic digest reads like a person wrote it — one-line topic, 1–3 sentences, no 「；」 chain', () => {
  const out = cleanFoldFields({ topic: 's00003–s00007 automatic digest (5 messages)', summary: DIGEST_REAL });
  assert.equal(out.topic, '订单列表接口要支持分页');
  assert.doesNotMatch(out.summary, /；/);
  const sentences = out.summary.split(/(?<=[。！？.!?])/).filter((x) => x.trim());
  assert.ok(sentences.length >= 1 && sentences.length <= 3, out.summary);
  assert.match(out.summary, /cursor 分页/);
  const all = [out.topic, out.summary, ...out.bullets].join('\n');
  for (const bad of [/Time sampled/, /Browser time zone/, /Elapsed since/, /Asia\/Shanghai/, /2026-12-18T/, /export async function/, /npm test/, /exit 1/, /\[42 lines\]/]) {
    assert.doesNotMatch(all, bad, `no ${bad}`);
  }
  // Stored and read again: the same text.
  assert.deepEqual(cleanFoldFields(out), out);
  // A digest stored before 0.3.2 (messages strung with 「；」) reads as a short summary too.
  const legacy = cleanFoldFields({ topic: '订单列表接口要支持分页', summary: '订单列表接口要支持分页；现在一次取出全部订单；那就按 cursor 分页吧，每页 20 条；已改成 cursor 分页，每页 20 条', autoCount: 5 });
  assert.doesNotMatch(legacy.summary, /；/);
  assert.ok(legacy.summary.length < 80, legacy.summary);
});

test('fold-text 0.3.2: the expanded original has no time note and no tool output', () => {
  const archive = [
    'Topic: s00003–s00007 automatic digest (5 messages)',
    '',
    DIGEST_REAL,
    '',
    `[s00003 m3] ${TIME_NOTE}`,
    '',
    '[s00004 m4] 订单列表接口要支持分页。先看一下 src/orders.js 现在怎么取数据',
    '',
    '[s00005 m5] <path>src/orders.js</path>\n<content>\n1: export async function listOrders(db) {\n2:   return db.all();\n3: }\n</content>',
    '',
    '[s00006 m6] 现在 listOrders 一次取出全部订单，没有分页。',
    '',
    '[s00007 m7] > slate-demo@1.0.0 test\n$ node --test\n[exit code: 1]',
  ].join('\n');
  const zh = cleanArchiveText(archive, { user: '用户', assistant: '助手', topic: '主题' });
  for (const bad of [/Time sampled/, /Browser time zone/, /Elapsed since/, /export async function/, /return db/, /<path>/, /exit code/, /node --test/, /automatic digest/]) {
    assert.doesNotMatch(zh, bad, `no ${bad}`);
  }
  assert.match(zh, /订单列表接口要支持分页/);
  assert.match(zh, /一次取出全部订单/);
});

test('fold-digest 0.3.2: the decision model writes the topic and summary once, cached on the fold', async () => {
  const { summarizeDigestWithModel, buildDigestPrompt } = await import('../src/ledger/fold-digest.js');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createManagedDocStore } = await import('../src/docs/managed-store.js');

  const prompt = buildDigestPrompt(DIGEST_REAL);
  assert.match(prompt, /^User: 订单列表接口要支持分页/m);
  assert.match(prompt, /^Assistant: /m);
  assert.doesNotMatch(prompt, /Time sampled|export async function|npm test/);

  const settings = { learnDecisionBaseUrl: 'https://decision.example.com/v1', learnDecisionModel: 'decision-1', learnDecisionApiKey: 'k', learnDecisionEnabled: true };
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    const answer = { topic: '**订单列表分页**', summary: '用户要给订单列表加分页。先看了现有实现，决定按 `cursor` 分页、每页 20 条。改完后测试通过。多余的第四句。' };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }) };
  };
  const res = await summarizeDigestWithModel({ ctx: { get: () => undefined }, settings, summary: DIGEST_REAL, env: {}, fetchImpl });
  assert.equal(res.called, true);
  assert.equal(calls, 1);
  assert.equal(res.digest.topic, '订单列表分页');
  assert.equal(res.digest.summary, '用户要给订单列表加分页。先看了现有实现，决定按 cursor 分页、每页 20 条。改完后测试通过。');

  const none = await summarizeDigestWithModel({ ctx: { get: () => undefined }, settings: {}, summary: DIGEST_REAL, env: {}, fetchImpl });
  assert.deepEqual(none, { called: false, digest: null }, 'no model: nothing is called');
  assert.equal(calls, 1);

  const dir = await mkdtemp(join(tmpdir(), 'slate-fold-digest-'));
  const store = createManagedDocStore({ dshHome: dir, now: () => 1700000000000 });
  const pid = 'proj-fold-digest';
  await store.ensureProject(pid, { name: 'orders-demo' });
  const raw = { foldId: 'f1', sessionId: 's-a', topic: 's00003–s00007 automatic digest (5 messages)', summary: DIGEST_REAL, at: 1700000000000 };
  await store.recordStrataFold(pid, raw);
  const set = await store.setFoldDigest(pid, { foldId: 'f1', sessionId: 's-a', ...res.digest });
  assert.equal(set.ok, true);
  assert.equal((await store.setFoldDigest(pid, { foldId: 'f1', sessionId: 's-a', topic: '别的', summary: '别的。' })).deduped, true, 'written once');
  await store.recordStrataFold(pid, raw);
  const [fold] = (await store.readProject(pid)).folds;
  assert.equal(fold.topic, '订单列表分页');
  assert.equal(fold.summary, res.digest.summary, 'a fold landing again keeps the model text');
  assert.equal(fold.digestBy, 'model');
  assert.equal(fold.autoCount, 5);
});

test('Issue #89 fold-text: T2 nested fold metadata stripped, empty segments & ([path]) cleaned, legacy records re-cleaned, multiline & limits relaxed', async () => {
  const { normalizeFoldLandedFull } = await import('../src/interop.js');
  const t2Raw = [
    '- (fold f1) Fold f1 · T1 · s00015–s00728 · 239 nodes · ~165503 tokens folded',
    'Topic: Documents\\Work 去重归档：盘点、确认与执行',
    '任务：用户说「去重归档到我们的workspace」→ 目标 (/Users/alice/workspace)。时间线树整理完成，已核对全部目录。',
    'Contains: f0 (T0)',
    'Tool results folded here (2 calls):',
    '- [bash] npm test',
    '- [read] /Users/alice/workspace/index.js',
    'Restore: decompress("f1")',
    '- (fold f2) Fold f2 · T1 · s00732–s00804 · 24 nodes · ~17493 tok…',
  ].join('\n');

  const norm = normalizeFoldLandedFull({
    sessionId: 'sess-89',
    foldId: 'f3',
    tier: 2,
    auto: true,
    topic: 's00001–s00050 automatic digest (6 messages)',
    summary: t2Raw,
  });
  assert.ok(norm);
  assert.ok(norm.summary.includes('\n'), 'normalizeFoldLandedFull keeps newlines for cleanFoldFields');
  assert.match(norm.topic, /automatic digest \(6 messages\)/, '200-char topic avoids truncating auto-digest label');

  const cleaned = cleanFoldFields({ topic: norm.topic, summary: norm.summary });
  assert.equal(cleaned.autoCount, 6);
  const all = [cleaned.topic, cleaned.summary, ...cleaned.bullets].join('\n');
  for (const bad of [/Fold f1/, /Fold f2/, /239 nodes/, /~165503/, /~17493/, /Contains:/, /Tool results folded here/, /Restore:\s*decompress/, /npm test/, /\(\)/, /Topic:/]) {
    assert.doesNotMatch(all, bad, `must strip ${bad}`);
  }
  assert.equal(cleaned.bullets.length, 1, 'metadata-only f2 segment dropped cleanly');
  assert.match(cleaned.bullets[0], /Documents\\Work 去重归档：盘点、确认与执行/);
  assert.match(cleaned.bullets[0], /目标。时间线树整理完成/);
  assert.deepEqual(cleanFoldFields(cleaned), cleaned, 'idempotent');

  // Empty parens cleanup does not break code identifiers like list().
  assert.equal(stripFoldMarkers('`list()` 导出的 `list(items)` 在 ([path]) 里'), '`list()` 导出的 `list(items)` 在 里');

  // Legacy corrupted fold already persisted by 0.3.7 is re-cleaned on read.
  const legacyCorrupted = cleanFoldFields({
    topic: 'Fold f1 · T1 · s00015–s00728 · 239 node…',
    summary: 'Fold f1 · T1 · s00015–s00728 · 239 nodes · ~165503 tokens folded Topic: Documents\\Work 去重归档：盘点、确认与执行 任务：用户说「去重归档到我们的workspace」→ 目标 ([path])。 时间线树 tree 整理完成',
    bullets: [
      'Fold f1 · T1 · s00015–s00728 · 239 nodes · ~165503 tokens folded Topic: Documents\\Work 去重归档：盘点、确认与执行 任务：用户说「去重归档到我们的workspace」→ 目标 ()。 时间线树 tree 整理完成',
      'Fold f2 · T1 · s00732–s00804 · 24 nodes · ~17493 tok…',
    ],
    autoCount: 6,
  });
  assert.equal(legacyCorrupted.autoCount, 6);
  assert.doesNotMatch(legacyCorrupted.topic, /Fold f1|239 node/);
  assert.match(legacyCorrupted.topic, /Documents\\Work 去重归档/);
  assert.equal(legacyCorrupted.bullets.length, 1);
  assert.doesNotMatch(legacyCorrupted.bullets[0], /Fold f1|Topic:|\(\)/);
  assert.match(legacyCorrupted.bullets[0], /目标。 时间线树 tree 整理完成/);

  // Hand-written multi-section summary (> 500 chars) splits into multiple bullets and does not hard-cut at 160/280/500.
  const longSectionA = `【当前任务】用户正在整理文档并确认归档方案。${'补充说明细节内容与目录结构确认。'.repeat(35)}`;
  const longSectionB = `【当前进展】已完成第一步盘点，tasks: t1-understand 进行中，接下来核对重复条目并执行迁移。${'详细记录各阶段核对进展。'.repeat(25)}`;
  const longMulti = `${longSectionA}\n${longSectionB}\n- 第一项：核对重名文件\n- 第二项：确认最终目录`;
  const multiCleaned = cleanFoldFields({ topic: '文档归档整理', summary: longMulti });
  assert.equal(multiCleaned.bullets.length, 4, JSON.stringify(multiCleaned.bullets));
  assert.ok(multiCleaned.bullets[0].length > 500, `bullet 0 kept > 500 chars (${multiCleaned.bullets[0].length})`);
  assert.ok(multiCleaned.summary.length > 900, `summary kept > 900 chars (${multiCleaned.summary.length})`);
  assert.equal(multiCleaned.bullets[2], '第一项：核对重名文件');
  assert.equal(multiCleaned.bullets[3], '第二项：确认最终目录');

  // Natural sentence boundary clipping in the last 30% of max.
  const boundarySrc = `${'甲'.repeat(950)}。${'乙'.repeat(400)}`;
  const boundaryOut = cleanFoldFields({ topic: '边界测试', summary: boundarySrc });
  assert.ok(boundaryOut.bullets[0].endsWith('。…'), `clips at sentence boundary: ${boundaryOut.bullets[0].slice(-10)}`);
});

test('fold-text: drops legacy and current Slate reminder, handoff, and relay headers completely', async () => {
  const { isFoldNoise } = await import('../src/ledger/fold-text.js');
  const headers = [
    '【Slate 自动交接，不是用户发的】 - [当前阶段] 完成了分页改造 - [定死约定] 用 TS',
    '【Slate 自动提醒，不是用户发的】请跑一次测试',
    '[Slate auto-handoff, not from the user] - [Current stage] finished API',
    '[Slate auto-reminder, not from the user] tests have not run yet',
    '【Slate 项目交接】\n- [当前阶段] 完成列表接口',
    '[Slate project handoff]\n- [Current stage] finished list endpoint',
    '【接力自上一个对话：「Orders paging」（背景交接，非当前用户输入）】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。',
    '【上个对话进度：「Orders paging」】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。',
    '[Handoff from previous chat: "Orders paging" (background context, not from the user)]\nContinue from this progress based on the user\'s new request; no need to repeat this handoff.',
    '[Previous chat progress: "Orders paging"]\nContinue from this progress based on the user\'s new request; no need to repeat this handoff.',
  ];
  for (const h of headers) {
    assert.equal(isFoldNoise(h), true, `isFoldNoise matches: ${h.slice(0, 40)}`);
  }

  // 1. Legacy single-line stored handoff summary & topic
  const legacyFold = cleanFoldFields({
    topic: '【Slate 自动交接，不是用户发的】 - [当前阶段] 完成分页',
    summary: '【Slate 自动交接，不是用户发的】 - [当前阶段] 完成了分页改造 - [定死约定] 用 TS',
    bullets: ['【Slate 自动交接，不是用户发的】 - [当前阶段] 完成了分页改造'],
  });
  assert.equal(legacyFold.topic, '');
  assert.equal(legacyFold.summary, '');
  assert.deepEqual(legacyFold.bullets, []);

  // 2. Automatic digest containing handoff/relay user messages alongside real user messages
  const mixedDigest = [
    '- [user s00001] 【Slate 项目交接】\n- [当前阶段] 旧阶段内容\n- [定死约定] 别漏掉测试',
    '- [user s00002] 【上个对话进度：「Orders paging」】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。\n\n## 上个对话做到哪了\n- 决定用 cursor',
    '- [user s00003] [Previous chat progress: "Alpha"]\nContinue from this progress based on the user\'s new request; no need to repeat this handoff.\n\n## Where the previous chat left off\n- Old work',
    '- [user s00004] [Slate project handoff]\n- [Current stage] old stage',
    '- [user s00005] 这次只改分页接口的入参校验',
    '- [assistant s00006] 已补上入参校验并跑通单测。',
  ].join('\n');
  const utterances = foldUtterances(mixedDigest);
  assert.deepEqual(utterances, [
    { role: 'user', text: '这次只改分页接口的入参校验' },
    { role: 'assistant', text: '已补上入参校验并跑通单测。' },
  ]);

  const cleanedMixed = cleanFoldFields({
    topic: 's00001–s00006 automatic digest (6 messages)',
    summary: mixedDigest,
  });
  assert.equal(cleanedMixed.topic, '这次只改分页接口的入参校验');
  assert.doesNotMatch(cleanedMixed.summary, /Slate|项目交接|上个对话进度|Previous chat progress|旧阶段内容|决定用 cursor/);
  assert.match(cleanedMixed.summary, /已补上入参校验并跑通单测/);

  // 3. Expanded original archive drops multi-line handoff/relay nodes & noisy Topic lines
  const archive = [
    'Topic: 【Slate 自动交接，不是用户发的】 - [当前阶段] 完成了分页改造',
    '',
    '[s00001 m1] 【上个对话进度：「Orders paging」】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。\n\n## 上个对话做到哪了\n- 决定用 cursor',
    '',
    '[s00002 m2] [Slate project handoff]\n- [Current stage] old work',
    '',
    '[user m3] 请帮我查一下订单接口边界情况',
    '',
    '[assistant m4] 已补充边界用例并验证通过。',
  ].join('\n');
  const cleanedArchive = cleanArchiveText(archive, { user: '用户', assistant: '助手', topic: '主题' });
  assert.doesNotMatch(cleanedArchive, /Slate|自动交接|上个对话进度|决定用 cursor|project handoff|old work/);
  assert.match(cleanedArchive, /用户: 请帮我查一下订单接口边界情况/);
  assert.match(cleanedArchive, /助手: 已补充边界用例并验证通过/);
});
