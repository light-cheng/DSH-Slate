import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../index.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { sanitizeHandoffText } from '../src/slate-context.js';
import { buildRelaySummaryPrompt, summarizeRelayWithModel } from '../src/handoff/relay-summary.js';
import { buildRelayPack } from '../src/handoff/relay.js';
import {
  buildHandoffBrief,
  createHandoffPlanner,
  createRuleNoticePlanner,
  HANDOFF_MAX_CHARS,
  RELAY_MAX_CHARS,
} from '../src/handoff/brief.js';
import { createDeliverer, mountStepHooks } from '../src/remind/deliver.js';

test('sanitizeHandoffText: preserves repo-relative paths, strips @[path]:, redacts secrets & external paths', () => {
  const repo = '/Users/alice/workspace/AlphaProject';
  const raw = [
    `@/Users/alice/workspace/AlphaProject/src/foo.js: 更新了 ${repo}/evaluation.py`,
    '参考 @/Users/bob/secret-other/notes.md: 以及 /etc/passwd',
    '临时文件 /var/folders/xx/abc/T/tmp123/out.txt',
    '携带 api_key="sk-1234567890abcdef123456" 和 token="cut-secret-value',
  ].join('\n');
  const out = sanitizeHandoffText(raw, { repoRoots: [repo], multiline: true });
  assert.match(out, /src\/foo\.js/);
  assert.match(out, /evaluation\.py/);
  assert.doesNotMatch(out, /@\[path\]/);
  assert.doesNotMatch(out, /secret-other/);
  assert.doesNotMatch(out, /\/etc\/passwd/);
  assert.doesNotMatch(out, /sk-1234567890/);
  assert.doesNotMatch(out, /cut-secret-value/);
  assert.match(out, /\[REDACTED\]/);
  assert.match(out, /\[temp path\]/);
});

test('summarizeRelayWithModel: sanitized <=4000-char prompt, valid JSON, and 4.5s/custom timeout + error fallback to null', async () => {
  const repo = '/Users/alice/workspace/AlphaProject';
  const longText = '讨论了 AlphaProject 的分页方案并修改文件。'.repeat(120);
  const prompt = buildRelaySummaryPrompt({
    sourceTitle: '@/Users/other/secret/title.md: AlphaProject 调试',
    folds: [{ topic: '分页', summary: `${longText} ${repo}/src/pager.js` }],
    recentTurns: [{ user: `请检查 ${repo}/evaluation.py 和 /Users/other/private.pem`, assistant: '已完成修复。' }],
    files: [`${repo}/src/pager.js`, `${repo}/evaluation.py`],
    checks: ['npm test (12/12 passed)'],
    todos: ['补充集成测试'],
    memories: ['分页必须使用 cursor；api_key="sk-99999999999999"'],
    repoRoots: [repo],
  });
  assert.ok(prompt.length > 0 && Array.from(prompt).length <= 4000);
  assert.doesNotMatch(prompt, /@\[path\]/);
  assert.doesNotMatch(prompt, /sk-99999999999999/);
  assert.doesNotMatch(prompt, /\/Users\/other/);
  assert.match(prompt, /src\/pager\.js/);
  assert.match(prompt, /evaluation\.py/);

  // 1. Model succeeds with structured JSON.
  let seenBody = null;
  const ok = await summarizeRelayWithModel({
    settings: {
      learnDecisionBaseUrl: 'https://model.example.test/v1',
      learnDecisionModel: 'decision-1',
      learnDecisionApiKey: 'test-key',
      learnDecisionEnabled: true,
    },
    sourceTitle: 'AlphaProject 调试',
    folds: [{ topic: '分页', summary: `完成了 ${repo}/src/pager.js 改造` }],
    recentTurns: [{ user: '继续完善校验', assistant: '已加校验逻辑' }],
    files: [`${repo}/src/pager.js`],
    checks: ['npm test (12/12 passed)'],
    todos: ['补充端到端测试'],
    memories: ['AlphaProject 不直接改生产库'],
    repoRoots: [repo],
    fetchImpl: async (_url, init) => {
      seenBody = JSON.parse(init.body);
      return {
        ok: true,
        async json() {
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  goal: '完成 AlphaProject 分页与校验改造',
                  done: ['完成了 src/pager.js 分页改造', '通过 npm test 12/12'],
                  changed: ['src/pager.js: 改为 cursor 分页'],
                  next: ['补充端到端测试'],
                }),
              },
            }],
          };
        },
      };
    },
  });
  assert.ok(ok);
  assert.equal(ok.goal, '完成 AlphaProject 分页与校验改造');
  assert.deepEqual(ok.changed, ['src/pager.js: 改为 cursor 分页']);
  assert.match(seenBody.messages[0].content, /JSON/);

  // 2. Hard timeout triggers fallback -> null cleanly.
  const timedOut = await summarizeRelayWithModel({
    settings: {
      learnDecisionBaseUrl: 'https://model.example.test/v1',
      learnDecisionModel: 'decision-1',
      learnDecisionApiKey: 'test-key',
      learnDecisionEnabled: true,
    },
    sourceTitle: 'AlphaProject',
    recentTurns: [{ user: '检查一下', assistant: '好的' }],
    timeoutMs: 30,
    fetchImpl: () => new Promise(() => {}),
  });
  assert.equal(timedOut, null);

  // 3. Invalid JSON or HTTP error -> null cleanly.
  const badJson = await summarizeRelayWithModel({
    settings: {
      learnDecisionBaseUrl: 'https://model.example.test/v1',
      learnDecisionModel: 'decision-1',
      learnDecisionApiKey: 'test-key',
      learnDecisionEnabled: true,
    },
    sourceTitle: 'AlphaProject',
    recentTurns: [{ user: 'check tests', assistant: 'running' }],
    fetchImpl: async () => ({
      ok: true,
      async json() { return { choices: [{ message: { content: 'not json' } }] }; },
    }),
  });
  assert.equal(badJson, null);
});

test('startRelaySession collects folds + post-fold turns + files + checks + todos + memories, prefers model, and falls back deterministically', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-slate-rq-'));
  const repo = join(dir, 'AlphaProject');
  const otherRepo = join(dir, 'SecretBetaProject');
  mkdirSync(repo, { recursive: true });
  mkdirSync(otherRepo, { recursive: true });

  let modelMode = 'ok';
  const sessionMsgs = [
    { role: 'user', content: 'available skills:\n- `foo`: Use when bar', source: { kind: 'user' } },
    { role: 'user', content: [{ type: 'text', text: 'notice from strata' }], source: { kind: 'strata', form: 'notice' } },
    { role: 'user', content: `[mem0:abcd1234] remembered\n@/${repo.slice(1)}/src/app.js: 先修改这里并兼容 /Users/external/tmp.txt`, source: { kind: 'user' } },
    { role: 'assistant', content: '1 | const a = 1;\n2 | const b = 2;\nreturn a + b;' },
    { role: 'assistant', content: `已在 ${repo}/src/app.js 完成重构，外部文件 @/Users/external/ref.md: 不再依赖。` },
    { role: 'user', content: `请运行 ${repo}/evaluation.py 并确认 AlphaProject 没问题`, source: { kind: 'user' } },
    { role: 'assistant', content: `已跑完 ${repo}/evaluation.py，全部通过。` },
  ];
  const services = {
    workspaceRegistry: { list: () => [] },
    sessions: new Map([['sess-1', { id: 'sess-1', cwd: repo, deriveMessages: () => sessionMsgs }]]),
    strataArchive: {
      version: 1,
      exists: () => ({ ok: true, status: 'available' }),
      async get() { return { ok: true, status: 'available', content: '' }; },
    },
    typertGateway: {
      async invoke(req) {
        if (req.method === 'create') return { sessionId: modelMode === 'ok' ? 'sess-model' : 'sess-fallback' };
        return {};
      },
    },
    llm: {
      models: [{ provider: 'mock', model: 'mock-decision' }],
      async *stream() {
        if (modelMode === 'fail') throw new Error('boom');
        yield {
          type: 'text-delta',
          text: JSON.stringify({
            goal: 'AlphaProject 正在完成 evaluation.py 验证',
            done: ['完成了 src/app.js 重构', '跑通 evaluation.py'],
            changed: ['src/app.js', 'evaluation.py'],
            next: ['提交 PR 并跑 CI'],
          }),
        };
      },
    },
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-decision' }) },
  };
  const ctx = { get: (n) => services[n], on: () => () => {}, emit: () => {} };
  const engine = createSlateEngine(ctx, {
    dshHome: join(dir, 'dsh-home'),
    getSettings: () => ({ ...DEFAULT_SETTINGS }),
    now: () => 1_800_000_000_000,
    archiveWatchMs: 0,
  });
  engine.mountHooks(ctx);

  try {
    await engine.managedStore.preloadAll();
    const { projectId: pid } = await engine.identity.resolveCwd(repo, { sessionId: 'sess-1' });
    const { projectId: otherPid } = await engine.identity.resolveCwd(otherRepo, { sessionId: 'sess-other-proj' });
    await engine.managedStore.ensureProject(pid, { name: 'AlphaProject', repoRoot: repo });
    await engine.managedStore.ensureProject(otherPid, { name: 'SecretBetaProject', repoRoot: otherRepo });
    Object.assign(engine.index.ensure('sess-other-proj'), { projectId: otherPid, cwd: otherRepo });

    Object.assign(engine.index.ensure('sess-1'), {
      projectId: pid,
      cwd: repo,
      listTitle: 'AlphaProject 调试',
      turn: 12,
      live: true,
      changes: {
        top: [
          `${repo}/src/a1.js`,
          'src/a2.js',
          'src/a3.js',
          'src/a4.js',
          'src/a5.js',
          'src/a6.js',
          'src/a7.js',
          'evaluation.py',
          'src/ignored-9th.js',
        ],
      },
      evidence: [{ command: 'python3 evaluation.py', summary: 'evaluation.py 8/8 passed', status: 'passed', counts: { passed: 8, total: 8 }, interesting: true, at: 1_799_999_900_000 }],
      lastCommit: { sha: 'abc1234', subject: 'refactor AlphaProject router', at: 1_799_999_800_000 },
    });

    await engine.managedStore.recordStrataFold(pid, {
      foldId: 'f1', sessionId: 'sess-1', topic: '旧阶段', summary: '完成了基础脚手架', at: 1_799_999_100_000,
    });
    await engine.managedStore.recordStrataFold(pid, {
      foldId: 'f2', sessionId: 'sess-1', topic: '主逻辑', summary: 'AlphaProject 主流程已接入', at: 1_799_999_200_000,
    });
    await engine.managedStore.recordStrataFold(pid, {
      foldId: 'f-other', sessionId: 'sess-peer', topic: '别人对话', summary: '其他会话折叠不应混入', at: 1_799_999_950_000,
    });
    for (let i = 1; i <= 8; i += 1) {
      await engine.managedStore.addRule(pid, { id: `r_${i}`, text: `AlphaProject 约定 #${i}`, source: 'manual', active: true });
    }
    await engine.managedStore.addRule(pid, { id: 'r_dup', text: 'AlphaProject 约定 #8', source: 'auto', active: true });
    await engine.managedStore.addRule(pid, { id: 'r_cross', text: '绝不回退到 SecretBetaProject 的旧协议', source: 'manual', active: true });
    await engine.managedStore.addTodoItem(pid, { text: '补充 AlphaProject 的 README' });

    // 1. Model path
    const resModel = await engine.endpoints.startRelaySession({ sessionId: 'sess-1', locale: 'zh' });
    assert.equal(resModel.ok, true);
    assert.equal(resModel.stageKind, 'model');
    assert.equal(resModel.summaryBy, 'model');
    assert.equal(resModel.memoryCount, 8, 'up to 8 deduplicated rules/decisions carried');
    assert.equal(resModel.todoCount, 1);

    const packModel = engine.relayPacks.pending('sess-model');
    assert.ok(packModel);
    assert.equal(packModel.files.length, 8);
    assert.equal(packModel.files.includes('src/ignored-9th.js'), false);
    assert.ok(packModel.checks.some((c) => c.includes('evaluation.py')));
    assert.ok(packModel.checks.some((c) => c.includes('refactor AlphaProject router')));
    assert.equal(packModel.memories.some((m) => m.includes('AlphaProject')), true, 'same-project name preserved');
    assert.equal(packModel.memories.some((m) => m.includes('SecretBetaProject')), false, 'other-project name scrubbed');
    assert.equal(packModel.memories.some((m) => m.includes('[project]')), true, 'other-project name becomes [project]');

    Object.assign(engine.index.ensure('sess-model'), { projectId: pid, cwd: repo, turn: 1, live: true });
    const preStepResult = await (async () => {
      let captured = null;
      const hookCtx = {
        on(name, fn) {
          if (name === 'agent/pre-step') captured = fn;
          return () => {};
        },
      };
      const deliverer = createDeliverer(ctx);
      const planner = createHandoffPlanner({
        managedStore: engine.managedStore,
        identity: engine.identity,
        index: engine.index,
        getSettings: () => ({ ...DEFAULT_SETTINGS }),
        getRelay: (sid) => engine.relayPacks.pending(sid),
      });
      mountStepHooks(hookCtx, { onToolExecuted: () => {} }, deliverer, { handoffPlanner: planner });
      return captured(
        { agent: { id: 'sess-model', session: { id: 'sess-model', cwd: repo } } },
        async () => ({ kind: 'enter', messages: [{ role: 'user', content: '继续' }] }),
      );
    })();
    const modelText = preStepResult.messages[1].content[0].text;
    assert.match(modelText, /^【上个对话进度：「AlphaProject 调试」】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。/);
    assert.doesNotMatch(modelText, /不是用户发的|非当前用户输入|not from the user/i);
    assert.match(modelText, /## 上个对话做到哪了/);
    assert.match(modelText, /## 刚改过的文件与检查结果/);
    assert.match(modelText, /## 未完成待办与下一步/);
    assert.match(modelText, /## 本项目约定/);
    assert.doesNotMatch(modelText, /\((?:rules|recent-capture|doc\.decision|strata-fold|slate-recap|todos)\)/);
    assert.doesNotMatch(modelText, /@\[path\]/);
    assert.match(modelText, /AlphaProject/);

    // 2. Deterministic fallback path when model throws
    modelMode = 'fail';
    const resFallback = await engine.endpoints.startRelaySession({ sessionId: 'sess-1', locale: 'zh' });
    assert.equal(resFallback.ok, true);
    assert.equal(resFallback.stageKind, 'fold');
    assert.equal(resFallback.summaryBy, 'deterministic');
    const packFb = engine.relayPacks.pending('sess-fallback');
    assert.ok(packFb);
    assert.match(packFb.stageText, /AlphaProject 主流程已接入/);
    assert.ok(packFb.done.some((d) => d.includes('基础脚手架')), '2nd fold retained in fallback');
    assert.ok(packFb.recent.some((r) => r.includes('evaluation.py')), 'post-fold recent turn retained');
    assert.equal(packFb.recent.some((r) => r.includes('available skills')), false, 'skill catalog skipped');
    assert.equal(packFb.recent.some((r) => r.includes('const a = 1')), false, 'tool output skipped');
    assert.equal(packFb.stageText.includes('其他会话折叠不应混入'), false, 'other session fold excluded');
    assert.doesNotMatch(JSON.stringify(packFb), /@\[path\]/);
  } finally {
    engine.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('deliver.js preserves >800..2400 char relay notices while keeping ordinary handoffs <=800, and ruleNoticePlanner deduplicates new-format agreements', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-slate-2400-'));
  const repo = join(dir, 'MyApp');
  mkdirSync(repo, { recursive: true });
  try {
    const engine = createSlateEngine({ get: () => undefined }, {
      dshHome: join(dir, 'dsh-home'),
      getSettings: () => ({ ...DEFAULT_SETTINGS }),
      archiveWatchMs: 0,
    });
    await engine.managedStore.preloadAll();
    const { projectId: pid } = await engine.identity.resolveCwd(repo, { sessionId: 's-src' });
    await engine.managedStore.ensureProject(pid, { name: 'MyApp', repoRoot: repo });
    for (let i = 1; i <= 8; i += 1) {
      await engine.managedStore.addRule(pid, {
        id: `rule_${i}`,
        text: `MyApp rule #${i}: always validate pagination cursors and preserve relative path src/module_${i}.js without truncating details`,
        source: 'manual',
        active: true,
      });
    }
    const longMemories = Array.from({ length: 8 }, (_, i) => `MyApp rule #${i + 1}: always validate pagination cursors and preserve relative path src/module_${i + 1}.js without truncating details`);
    const pack = buildRelayPack({
      fromSessionId: 's-src',
      fromTitle: 'MyApp Refactor',
      projectId: pid,
      at: 1_800_000_000_000,
      strataOn: true,
      repoRoots: [repo],
      locale: 'en',
      modelSummary: {
        goal: 'Finish MyApp pagination and schema validation across all endpoints with full test coverage',
        done: ['Updated src/module_1.js cursor parser and verified backward compatibility', 'Added unit tests for edge cases'],
        changed: ['src/module_1.js', 'src/module_2.js', 'src/module_3.js'],
        next: ['Run full verify matrix in CI and inspect Playwright screenshots'],
      },
      checks: ['NODE_TEST_CONCURRENCY=3 npm run verify (all passed)'],
      memories: longMemories,
      todos: ['Check light and dark UI modes in MyApp'],
    });
    await engine.relayPacks.put('s-new', pack);
    Object.assign(engine.index.ensure('s-new'), { projectId: pid, cwd: repo, turn: 1, live: true });

    const deliverer = createDeliverer({ get: () => undefined });
    const planner = createHandoffPlanner({
      managedStore: engine.managedStore,
      identity: engine.identity,
      index: engine.index,
      getSettings: () => ({ ...DEFAULT_SETTINGS }),
      getRelay: (sid) => engine.relayPacks.pending(sid),
      onHandoff: (b, p) => {
        if (p) engine.relayPacks.markDelivered(b.sessionId, p);
      },
    });
    const rulePlanner = createRuleNoticePlanner({
      managedStore: engine.managedStore,
      identity: engine.identity,
      index: engine.index,
    });
    let preStep = null;
    mountStepHooks(
      { on(name, fn) { if (name === 'agent/pre-step') preStep = fn; return () => {}; } },
      { onToolExecuted: () => {} },
      deliverer,
      { handoffPlanner: planner, ruleNoticePlanner: rulePlanner },
    );

    const step1 = await preStep(
      { agent: { id: 's-new', session: { id: 's-new', cwd: repo } } },
      async () => ({ kind: 'enter', messages: [{ role: 'user', content: 'Continue MyApp work' }] }),
    );
    const relayMsg = step1.messages[1];
    const relayChars = Array.from(relayMsg.content[0].text).length;
    assert.ok(relayChars > HANDOFF_MAX_CHARS && relayChars <= RELAY_MAX_CHARS, `expected 800 < ${relayChars} <= 2400`);
    assert.match(relayMsg.content[0].text, /^\[Previous chat progress: "MyApp Refactor"\]\nContinue from this progress based on the user's new request; no need to repeat this handoff\./);
    assert.doesNotMatch(relayMsg.content[0].text, /不是用户发的|非当前用户输入|not from the user/i);
    assert.match(relayMsg.content[0].text, /## Where the previous chat left off/);
    assert.match(relayMsg.content[0].text, /## Files changed & recent checks/);
    assert.match(relayMsg.content[0].text, /## Open todos & next steps/);
    assert.match(relayMsg.content[0].text, /## Project agreements/);
    assert.equal(relayMsg.content[0].text.includes('[project]'), false);

    // Turn 2: mention rule_1 keywords — ruleNoticePlanner must recognize it was already delivered in the new relay Markdown and NOT repeat it.
    Object.assign(engine.index.get('s-new'), { turn: 2 });
    const step2 = await preStep(
      { agent: { id: 's-new', session: { id: 's-new', cwd: repo } } },
      async () => ({
        kind: 'enter',
        messages: [
          { role: 'user', content: 'Continue MyApp work' },
          relayMsg,
          { role: 'assistant', content: 'Ready.' },
          { role: 'user', content: 'Now check pagination cursors in src/module_1.js' },
        ],
      }),
    );
    assert.equal(step2.messages.some((m) => m?.source?.purpose === 'rule-reminder'), false, 'ruleNoticePlanner deduplicates rules already delivered by new relay format');

    // Ordinary handoff with handoffEnabled: true stays <= 800 chars and has no (sourceTag) tail.
    const ordinaryBrief = buildHandoffBrief({
      sessionId: 's-ord',
      projectId: pid,
      cwd: repo,
      managedStore: engine.managedStore,
      identity: engine.identity,
      index: engine.index,
    });
    assert.ok(ordinaryBrief);
    assert.match(ordinaryBrief.text, /^\[Slate project handoff\]/);
    assert.doesNotMatch(ordinaryBrief.text, /不是用户发的|非当前用户输入|not from the user/i);
    assert.ok(Array.from(ordinaryBrief.text).length <= HANDOFF_MAX_CHARS);
    assert.doesNotMatch(ordinaryBrief.text, /\((?:rules|todos|doc\.decision|recent-capture)\)/);
    assert.equal(ordinaryBrief.text.includes('[project]'), false);
    assert.ok(ordinaryBrief.items.some((it) => it.sourceTag === 'rules' || it.sourceTag === 'todos'));

    engine.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
