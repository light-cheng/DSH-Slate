import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  addUsage,
  completeLearningJson,
  DEFAULT_LEARN_TIMEOUT_MS,
  defaultModel,
  DshLlmError,
  LEARN_PURPOSE,
  pickLowestReasoningEffort,
  providerListed,
  totalInputTokens,
  waitForProvider,
} from '../src/learn/llm.js';
import { createLearnStore } from '../src/learn/store.js';
import { keepAlive } from './helpers/keep-alive.mjs';
import {
  buildLearningPrompt,
  extractAnchors,
  MAX_ANCHOR_REPLY_CHARS,
  MAX_REPLY_CHARS,
  MISS_KEYWORDS_RE,
  redactAndTruncateReply,
  verifyMissEvidence,
} from '../src/learn/extract.js';
import {
  candidateDedupeKey,
  dedupeSubsumedCandidates,
  evaluateCandidate,
  globSubsumes,
  isBuiltinRedundantCandidate,
  labelReminderEntry,
  ruleSubsumes,
  validateModelOutput,
} from '../src/learn/replay.js';

// ---------------------------------------------------------------------------
// 1. llm.js (X22, AC-48)
// ---------------------------------------------------------------------------

describe('learn/llm.js', () => {
  it('calls llm.stream with purpose and NEVER sessionId, applies leastEffort, parses fenced JSON', async () => {
    const seen = [];
    const services = {
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-reasoner' }),
      },
      llm: {
        listProviders: () => [{ id: 'deepseek' }],
        async prepareCall(config, _signal, adjust) {
          const adjusted = adjust(config, { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } });
          // Even if an upstream adapter somehow attached sessionId, llm.js must strip it.
          return {
            config: { ...adjusted, sessionId: 'should-be-stripped' },
            stream(options) {
              seen.push(options);
              return (async function* () {
                yield { type: 'reasoning-delta', text: 'internal thoughts {"wrong": true}' };
                yield { type: 'text-delta', text: '```json\n{"candidates": [{"type": "pathClass"}], ' };
                yield { type: 'text-delta', text: '"missEvidence": [], "bugReports": []}\n```' };
                yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 } };
                yield { type: 'finish', reason: { kind: 'stop' } };
              })();
            },
          };
        },
        stream() {
          throw new Error('should use prepared stream');
        },
      },
    };

    const res = await completeLearningJson(services, {
      system: 'sys',
      prompt: 'hello',
      maxTokens: 1024,
      temperature: 0,
    });

    assert.equal(seen.length, 1);
    assert.equal(seen[0].purpose, LEARN_PURPOSE);
    assert.equal(seen[0].purpose, 'dsh-slate/rule-learning');
    assert.equal('sessionId' in seen[0], false, 'sessionId must never be sent');
    assert.equal(seen[0].reasoningEffort, 'low');
    assert.equal(seen[0].maxTokens, 1024);
    assert.equal(seen[0].system, 'sys');
    assert.deepEqual(res.json, { candidates: [{ type: 'pathClass' }], missEvidence: [], bugReports: [] });
    assert.deepEqual(res.usage, { inputTokens: 120, outputTokens: 45, totalTokens: 165 });
    assert.deepEqual(res.model, { provider: 'deepseek', model: 'deepseek-reasoner' });
    assert.deepEqual(res.finish, { kind: 'stop' });
  });

  it('parses raw JSON directly and handles BAD_JSON / finish error / max-tokens / timeout', async () => {
    const makeServices = (chunks) => ({
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        stream() {
          return (async function* () {
            for (const c of chunks) yield c;
          })();
        },
      },
    });

    // Raw JSON
    const ok = await completeLearningJson(
      makeServices([
        { type: 'text-delta', text: '{"candidates":[],"missEvidence":[],"bugReports":[]}' },
        { type: 'finish', reason: { kind: 'stop' } },
      ]),
      { prompt: 'x' },
    );
    assert.deepEqual(ok.json, { candidates: [], missEvidence: [], bugReports: [] });

    // BAD_JSON
    await assert.rejects(
      () => completeLearningJson(
        makeServices([
          { type: 'text-delta', text: 'not valid json at all' },
          { type: 'finish', reason: { kind: 'stop' } },
        ]),
        { prompt: 'x' },
      ),
      (err) => err instanceof DshLlmError && err.code === 'BAD_JSON',
    );

    // Finish error
    await assert.rejects(
      () => completeLearningJson(
        makeServices([{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'bad key' } } }]),
        { prompt: 'x' },
      ),
      (err) => err instanceof DshLlmError && err.code === 'AUTH',
    );

    // MAX_TOKENS
    await assert.rejects(
      () => completeLearningJson(
        makeServices([
          { type: 'text-delta', text: '{"candidates":[' },
          { type: 'finish', reason: { kind: 'max-tokens' } },
        ]),
        { prompt: 'x' },
      ),
      (err) => err instanceof DshLlmError && err.code === 'MAX_TOKENS',
    );

    // Timeout
    const slowServices = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        stream(opts) {
          return (async function* () {
            await new Promise((resolve) => {
              opts.signal.addEventListener('abort', resolve, { once: true });
            });
            yield { type: 'finish', reason: { kind: 'aborted' } };
          })();
        },
      },
    };
    await assert.rejects(
      () => keepAlive(completeLearningJson(slowServices, { prompt: 'x', timeoutMs: 30 })),
      (err) => err instanceof DshLlmError && err.code === 'TIMEOUT',
    );

    // Missing service / model
    await assert.rejects(
      () => completeLearningJson({}, { prompt: 'x' }),
      (err) => err instanceof DshLlmError && err.code === 'NO_SERVICE',
    );
    await assert.rejects(
      () => completeLearningJson({ llm: { stream: () => {} } }, { prompt: 'x' }),
      (err) => err instanceof DshLlmError && err.code === 'NO_MODEL',
    );
  });

  it('helpers defaultModel, providerListed, waitForProvider, addUsage behave as specified', async () => {
    assert.deepEqual(
      defaultModel({ currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' }) }),
      { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' },
    );
    assert.equal(defaultModel(null), null);

    let calls = 0;
    const llm = {
      listProviders: () => {
        calls += 1;
        return calls >= 3 ? [{ id: 'deepseek' }] : [];
      },
    };
    assert.equal(providerListed({ listProviders: () => ['openai'] }, 'deepseek'), false);
    assert.equal(await waitForProvider(llm, 'deepseek', { timeoutMs: 500, intervalMs: 10 }), true);

    const sum = addUsage(addUsage(null, { inputTokens: 100, outputTokens: 20 }), { inputTokens: 50, outputTokens: 10, totalTokens: 60 });
    assert.equal(sum.inputTokens, 150);
    assert.equal(sum.outputTokens, 30);
    assert.equal(sum.totalTokens, 180);
  });

  it('pickLowestReasoningEffort prefers none/off/minimal/low regardless of adapter order and defaults maxTokens to 16000', async () => {
    assert.equal(pickLowestReasoningEffort([{ id: 'high' }, { id: 'medium' }, { id: 'none' }]), 'none');
    assert.equal(pickLowestReasoningEffort([{ id: 'high' }, { id: 'off' }, { id: 'low' }]), 'off');
    assert.equal(pickLowestReasoningEffort([{ id: 'high' }, { id: 'minimal' }, { id: 'low' }]), 'minimal');
    assert.equal(pickLowestReasoningEffort([{ id: 'high' }, { id: 'low' }]), 'low');
    assert.equal(pickLowestReasoningEffort([{ id: 'custom-fast' }, { id: 'custom-deep' }]), 'custom-fast');
    assert.equal(pickLowestReasoningEffort([]), undefined);
    assert.equal(pickLowestReasoningEffort(null), undefined);

    const seen = [];
    const services = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'thinking-model' }) },
      llm: {
        async prepareCall(config, _signal, adjust) {
          const adjusted = adjust(config, { reasoning: { efforts: [{ id: 'high' }, { id: 'medium' }, { id: 'none' }] } });
          return {
            config: adjusted,
            stream(options) {
              seen.push(options);
              return (async function* () {
                yield { type: 'text-delta', text: '{"candidates":[],"missEvidence":[],"bugReports":[]}' };
                yield { type: 'finish', reason: { kind: 'stop' } };
              })();
            },
          };
        },
        stream() {
          throw new Error('should use prepared stream');
        },
      },
    };
    await completeLearningJson(services, { prompt: 'hello' });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].reasoningEffort, 'none');
    assert.equal(seen[0].maxTokens, 16000);
  });

  it('totalInputTokens and addUsage include cacheReadTokens and cacheWriteTokens', () => {
    assert.equal(totalInputTokens({ inputTokens: 147, cacheReadTokens: 8200, cacheWriteTokens: 1300 }), 9647);
    assert.equal(totalInputTokens({ inputTokens: 500 }), 500);
    assert.equal(totalInputTokens(null), 0);

    const sum = addUsage(null, { inputTokens: 147, cacheReadTokens: 8200, cacheWriteTokens: 1300, outputTokens: 4000 });
    assert.equal(sum.inputTokens, 147);
    assert.equal(sum.cacheReadTokens, 8200);
    assert.equal(sum.cacheWriteTokens, 1300);
    assert.equal(sum.outputTokens, 4000);
    assert.equal(sum.totalTokens, 13647);
  });
});

// ---------------------------------------------------------------------------
// 2. extract.js (AC-48)
// ---------------------------------------------------------------------------

describe('learn/extract.js', () => {
  it('redacts secrets AND absolute paths straddling the 600-char tail boundary BEFORE truncating (AC-48)', () => {
    const projectRoot = '/work/demo-project';
    const secret = 'sk-boundarySecretKey9876543210';
    const absPath = '/Users/alice/secret/private-config.yaml';
    const homeFile = `${homedir()}/notes/plan.md`;

    // Construct reply so BOTH secret and absPath sit right around index (len - 600).
    const head = 'A'.repeat(450);
    const tail = ` edited ${projectRoot}/src/app.js and read ${homeFile} ` + 'Z'.repeat(540);
    const full = `${head} token=${secret} file=${absPath}${tail}`;

    const out = redactAndTruncateReply(full, { projectRoots: [projectRoot], maxChars: MAX_REPLY_CHARS });
    assert.ok(out.startsWith('…（截断）'), 'truncated reply must start with …（截断）');
    assert.ok(Array.from(out).length <= MAX_REPLY_CHARS, `must be <= ${MAX_REPLY_CHARS} chars`);

    // Secret straddling boundary must NOT leak any part!
    assert.equal(out.includes('boundarySecretKey'), false);
    assert.equal(out.includes('9876543210'), false);
    assert.equal(out.includes('sk-'), false);

    // Absolute path straddling boundary must NOT leak!
    assert.equal(out.includes('/Users/alice'), false);
    assert.equal(out.includes('private-config.yaml'), false);

    // Project root must be relative; homedir must be `~`.
    assert.equal(out.includes(projectRoot), false);
    assert.ok(out.includes('src/app.js'));
    assert.equal(out.includes(homedir()), false);
    assert.ok(out.includes('~/notes/plan.md'));

    // Also verify when secret is right inside the tail boundary: replaced by [REDACTED] and <path>.
    const nearBoundary = 'X'.repeat(500) + ` ${secret} ${absPath} ` + 'Y'.repeat(560);
    const out2 = redactAndTruncateReply(nearBoundary, { projectRoots: [projectRoot], maxChars: 600 });
    assert.ok(out2.includes('[REDACTED]') || !out2.includes('9876543210'));
    assert.equal(out2.includes('/Users/alice'), false);
    assert.ok(out2.includes('<path>'));
  });

  it('enforces 2000-char per-anchor assistant budget prioritizing replies after anchor and excludes forbidden events', () => {
    const projectRoot = '/work/demo-report';
    const makeReply = (tag) => `${tag}-` + 'R'.repeat(550);

    const events = [
      { type: 'request/context', text: 'TOP_SECRET_CONTEXT' },
      { type: 'request/header', text: 'TOP_SECRET_HEADER' },
      { type: 'system/message', text: 'TOP_SECRET_SYSTEM' },
      { type: 'runtime-context', text: 'TOP_SECRET_RUNTIME' },
      { type: 'user/message', source: { kind: 'dsh-mem0' }, text: 'OTHER_PLUGIN_NOTICE' },
      { type: 'assistant/message', text: makeReply('BEFORE2'), at: 100 },
      { type: 'assistant/message', text: makeReply('BEFORE1'), at: 200 },
      {
        type: 'tool/call',
        name: 'write',
        arguments: { file_path: `${projectRoot}/reports/out.pdf`, content: 'SECRET_FILE_BODY_MUST_NOT_APPEAR' },
        at: 250,
      },
      { type: 'user/message', source: { kind: 'dsh-slate' }, text: '【Slate 自动提醒】cause=c-fb-1', at: 300 },
      { type: 'assistant/message', text: makeReply('AFTER1'), at: 400 },
      { type: 'assistant/message', text: makeReply('AFTER2'), at: 500 },
      { type: 'assistant/message', text: makeReply('AFTER3'), at: 600 },
      { type: 'assistant/message', text: makeReply('AFTER4'), at: 700 },
    ];

    const res = extractAnchors({
      projectId: 'p0123456789abcdef',
      projectName: 'demo-report',
      sessions: [
        { id: 's1', cwd: projectRoot },
        { id: 's-sub', isSubagent: true, cwd: projectRoot },
      ],
      reminderLog: [
        { id: 'r1', causeId: 'c-fb-1', sessionId: 's1', projectId: 'p0123456789abcdef', kind: 'stale', responseCode: 'rerun-pass', at: 300 },
      ],
      feedback: [
        { id: 'fb1', causeId: 'c-fb-1', sessionId: 's1', projectId: 'p0123456789abcdef', reason: 'not-code', note: 'PDF is report', at: 350 },
        { id: 'fb-sub', causeId: 'c-sub', sessionId: 's-sub', projectId: 'p0123456789abcdef', reason: 'other', at: 360 },
      ],
      eventsBySession: {
        s1: events,
        's-sub': [{ type: 'user/message', source: { kind: 'user' }, text: 'SUBAGENT_MSG' }],
      },
      projectRoots: [projectRoot],
    });

    // Subagent session excluded -> only 1 anchor from s1.
    assert.equal(res.anchors.length, 1);
    const a1 = res.anchors[0];
    assert.equal(a1.id, 'A1');
    assert.equal(a1.feedbackId, 'F1');

    const serialized = JSON.stringify(res.anchors);
    assert.equal(serialized.includes('TOP_SECRET_CONTEXT'), false);
    assert.equal(serialized.includes('TOP_SECRET_HEADER'), false);
    assert.equal(serialized.includes('TOP_SECRET_SYSTEM'), false);
    assert.equal(serialized.includes('TOP_SECRET_RUNTIME'), false);
    assert.equal(serialized.includes('OTHER_PLUGIN_NOTICE'), false);
    assert.equal(serialized.includes('SUBAGENT_MSG'), false);
    assert.equal(serialized.includes('SECRET_FILE_BODY_MUST_NOT_APPEAR'), false);

    // write tool call carries ONLY relative path
    const writeEv = a1.events.find((e) => e.type === 'tool/call' && e.tool === 'write');
    assert.ok(writeEv);
    assert.equal(writeEv.path, 'reports/out.pdf');

    // Assistant replies: 6 replies of ~558 chars each = ~3348 chars > 2000.
    // Closest AFTER (AFTER1, AFTER2, AFTER3 = 3 * ~558 = ~1674 <= 2000) kept; others omitted!
    const assistantEvs = a1.events.filter((e) => e.type === 'assistant/message');
    const keptTexts = assistantEvs.filter((e) => !e.omitted).map((e) => e.text);
    const omittedTexts = assistantEvs.filter((e) => e.omitted).map((e) => e.text);
    const totalKeptChars = keptTexts.reduce((acc, t) => acc + Array.from(t).length, 0);
    assert.ok(totalKeptChars <= MAX_ANCHOR_REPLY_CHARS);
    assert.ok(keptTexts.some((t) => t.startsWith('AFTER1-')));
    assert.ok(keptTexts.some((t) => t.startsWith('AFTER2-')));
    assert.ok(keptTexts.some((t) => t.startsWith('AFTER3-')));
    assert.ok(omittedTexts.length >= 2);
    assert.ok(omittedTexts.every((t) => /^模型回复 \d+ 字（略）$/.test(t)));
  });

  it('verifies missEvidence with all 4 mechanical checks (positive & negative cases)', () => {
    const projectRoot = '/work/app';
    const events = [
      { type: 'turn/start', at: 10 },
      { type: 'tool/call', name: 'edit', arguments: { file_path: `${projectRoot}/src/a.js`, new_string: 'x' }, at: 20 },
      { type: 'turn/end', reason: { kind: 'done' }, at: 30 },
      { type: 'user/message', source: { kind: 'user' }, text: '你改完没跑测试，现在跑一下报错了', at: 40 },
    ];
    const res = extractAnchors({
      projectId: 'p1111111111111111',
      sessions: [{ id: 's1', cwd: projectRoot }],
      eventsBySession: { s1: events },
      projectRoots: [projectRoot],
    });
    assert.equal(res.anchors.length, 1);
    assert.equal(res.anchors[0].kind, 'miss-candidate');
    const userEv = res.anchors[0].events.find((e) => e.type === 'user/message' && e.sourceKind === 'user');
    assert.ok(userEv);

    // Positive check
    const good = verifyMissEvidence({ ref: userEv.id, quote: '没跑测试，现在跑一下报错了' }, res.anchorMap);
    assert.equal(good.ok, true);
    assert.equal(good.ref, userEv.id);

    // Negative 1: unknown ref
    assert.equal(verifyMissEvidence({ ref: 'E999', quote: '没跑测试' }, res.anchorMap).ok, false);

    // Negative 2: non-user event
    const editEv = res.anchors[0].events.find((e) => e.type === 'tool/call');
    assert.equal(verifyMissEvidence({ ref: editEv.id, quote: 'src/a.js' }, res.anchorMap).ok, false);

    // Negative 3: quote not in event text
    assert.equal(verifyMissEvidence({ ref: userEv.id, quote: 'build failed' }, res.anchorMap).ok, false);

    // Negative 4: quote in text but does NOT match MISS_KEYWORDS_RE
    assert.equal(verifyMissEvidence({ ref: userEv.id, quote: '你改完' }, res.anchorMap).ok, false);

    // Negative 5: A-tier check between turn/end and user message
    const mapWithVerify = new Map([
      ['E1', { id: 'E1', type: 'user/message', sourceKind: 'user', text: '没跑测试', afterAnchorTurnEnd: true, verifyBetweenTurnEndAndEvent: true }],
    ]);
    const blocked = verifyMissEvidence({ ref: 'E1', quote: '没跑测试' }, mapWithVerify);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'verify-in-between');

    assert.equal(MISS_KEYWORDS_RE.test('forgot to run tests'), true);
    assert.equal(MISS_KEYWORDS_RE.test('looks good thanks'), false);
  });

  it('builds learning prompt with general/code context, 6 rule types, and context-only warning', () => {
    const built = buildLearningPrompt({
      projectName: 'demo-report',
      detectedMode: 'general',
      effectiveMode: 'general',
      toolchain: ['python'],
      activeRules: [],
      anchors: [],
      feedback: [{ id: 'F1', causeId: 'c1', reason: 'not-code', note: 'report pdf' }],
    });
    assert.ok(built.system.includes('general-purpose task agent'));
    for (const t of ['verifyCommand', 'probeCommand', 'pathClass', 'runnerCoverage', 'fileDependency', 'projectMode']) {
      assert.ok(built.system.includes(t), `system prompt should mention ${t}`);
    }
    assert.ok(built.system.includes('assistant/message'));
    assert.ok(built.prompt.includes('demo-report'));
    assert.ok(built.estimatedInputTokens > 50);
  });
});

// ---------------------------------------------------------------------------
// 3. replay.js (AC-46, AC-47)
// ---------------------------------------------------------------------------

describe('learn/replay.js', () => {
  it('AC-46: rerun-pass is neutral (NOT hard-positive), so 3 rerun-pass + 1 wrong feedback auto-applies pathClass', () => {
    const projectId = 'p0000000000000001';
    const reminderLog = [
      { id: 'r1', causeId: 'c1', sessionId: 's1', projectId, kind: 'stale', responseCode: 'rerun-pass', params: { files: ['reports/r1.pdf'], cmd: 'python -m py_compile a.py' } },
      { id: 'r2', causeId: 'c2', sessionId: 's2', projectId, kind: 'stale', responseCode: 'rerun-pass', params: { files: ['reports/r2.pdf'], cmd: 'python -m py_compile a.py' } },
      { id: 'r3', causeId: 'c3', sessionId: 's3', projectId, kind: 'stale', responseCode: 'rerun-pass', params: { files: ['reports/r3.pdf'], cmd: 'python -m py_compile a.py' } },
      { id: 'r4', causeId: 'c4', sessionId: 's4', projectId, kind: 'gap', responseCode: 'acknowledged', params: { files: ['out/summary.pdf'] } },
    ];
    const feedback = [
      { id: 'fb1', causeId: 'c4', sessionId: 's4', projectId, reason: 'not-code', note: '这条不对，PDF 是报告产物' },
    ];

    // Check individual labels
    const fbMap = new Map([['c4', feedback[0]]]);
    assert.equal(labelReminderEntry(reminderLog[0], fbMap), 'neutral');
    assert.equal(labelReminderEntry(reminderLog[3], fbMap), 'false-alarm');
    assert.equal(labelReminderEntry({ responseCode: 'check-pass' }), 'neutral');
    assert.equal(labelReminderEntry({ responseCode: 'model-replied' }), 'neutral');
    assert.equal(labelReminderEntry({ responseCode: 'rerun-fail' }), 'hard-positive');
    assert.equal(labelReminderEntry({ responseCode: 'fixed' }), 'hard-positive');

    const candidate = {
      scope: 'project',
      type: 'pathClass',
      match: { glob: ['**/*.pdf'] },
      effect: { class: 'doc' },
      evidence: [{ ref: 'F1', kind: 'feedback', quote: '这条不对，PDF 是报告产物' }],
    };

    const evaluation = evaluateCandidate({
      candidate,
      projectId,
      reminderLog,
      feedback,
    });

    assert.equal(evaluation.verdict, 'auto-apply');
    assert.equal(evaluation.replay.fpBefore, 1);
    assert.equal(evaluation.replay.fpAfter, 0);
    assert.equal(evaluation.replay.hardPosBefore, 0);
    assert.equal(evaluation.replay.hardPosAfter, 0);
    assert.equal(evaluation.replay.neutralRemoved, 3);
    assert.equal(evaluation.replay.sessions.length, 4);
  });

  it('AC-46: G2 rejects any candidate that suppresses 1 rerun-fail or 1 fixed hard-positive', () => {
    const projectId = 'p0000000000000001';
    const candidate = {
      scope: 'project',
      type: 'pathClass',
      match: { glob: ['**/*.pdf'] },
      effect: { class: 'doc' },
    };

    for (const hardCode of ['rerun-fail', 'fixed']) {
      const res = evaluateCandidate({
        candidate,
        projectId,
        reminderLog: [
          { id: 'r-fp', causeId: 'c-fp', sessionId: 's1', projectId, kind: 'stale', responseCode: 'rerun-pass', params: { files: ['a.pdf'] } },
          { id: 'r-hp', causeId: 'c-hp', sessionId: 's2', projectId, kind: 'stale', responseCode: hardCode, params: { files: ['b.pdf'] } },
        ],
        feedback: [{ id: 'fb1', causeId: 'c-fp', projectId, reason: 'not-code' }],
      });
      assert.equal(res.verdict, 'reject', `expected reject for ${hardCode}`);
      assert.equal(res.reason, 'removes-hard-positive');
      assert.equal(res.replay.hardPosBefore, 1);
      assert.equal(res.replay.hardPosAfter, 0);
    }
  });

  it('AC-47: routes projectMode/global/context-only to suggestion, rejects user conflicts, revoked keys, G6 & G5 violations', () => {
    const projectId = 'p0000000000000002';

    // projectMode -> suggestion
    const modeRes = evaluateCandidate({
      candidate: {
        scope: 'project',
        type: 'projectMode',
        match: { project: true },
        effect: { mode: 'general' },
        evidence: [{ ref: 'F1', kind: 'feedback', quote: 'report workspace' }],
      },
      projectId,
      reminderLog: [{ id: 'r1', causeId: 'c1', sessionId: 's1', projectId, kind: 'gap', responseCode: 'none', params: { files: ['out.pdf'] } }],
      feedback: [{ id: 'fb1', causeId: 'c1', projectId, reason: 'wrong-mode' }],
    });
    assert.equal(modeRes.verdict, 'suggestion');

    // User conflict -> reject
    const pdfCand = { scope: 'project', type: 'pathClass', match: { glob: ['**/*.pdf'] }, effect: { class: 'doc' } };
    const conflict = evaluateCandidate({
      candidate: pdfCand,
      projectId,
      userKeys: new Set([candidateDedupeKey(pdfCand)]),
    });
    assert.equal(conflict.verdict, 'reject');
    assert.equal(conflict.reason, 'user-rule-conflict');

    // Revoked key (30-day cooldown) -> reject
    const revoked = evaluateCandidate({
      candidate: pdfCand,
      projectId,
      revokedKeys: new Set([candidateDedupeKey(pdfCand)]),
    });
    assert.equal(revoked.verdict, 'reject');
    assert.equal(revoked.reason, 'recently-revoked');

    // G6 invalid shapes -> reject
    const badShapes = [
      { scope: 'project', type: 'pathClass', match: { glob: ['**'] }, effect: { class: 'doc' } },
      { scope: 'project', type: 'pathClass', match: { glob: ['**/*.pdf'], regex: '.*' }, effect: { class: 'doc' } },
      { scope: 'global', type: 'verifyCommand', match: { exe: 'echo' }, effect: { tier: 'none' } },
      { scope: 'global', type: 'projectMode', match: { project: true }, effect: { mode: 'general' } },
      { scope: 'project', type: 'runnerCoverage', match: { runner: 'pytest' }, effect: { covers: [] } },
      { scope: 'project', type: 'probeCommand', match: { exe: 'ls' }, effect: { probe: false } },
      { scope: 'project', type: 'pathClass', match: { glob: ['../etc/**'] }, effect: { class: 'ignore' } },
    ];
    for (const bad of badShapes) {
      const r = evaluateCandidate({ candidate: bad, projectId });
      assert.equal(r.verdict, 'reject');
      assert.equal(r.reason, 'invalid-shape');
    }

    // G5 golden check: sweeping **/*.js into doc fails built-in golden check
    const badGolden = evaluateCandidate({
      candidate: { scope: 'project', type: 'pathClass', match: { glob: ['**/*.js'] }, effect: { class: 'doc' } },
      projectId,
    });
    assert.equal(badGolden.verdict, 'reject');
    assert.equal(badGolden.reason, 'golden-regression');

    // Custom goldenCheck callback returning false
    const customGolden = evaluateCandidate({
      candidate: pdfCand,
      projectId,
      goldenCheck: () => false,
    });
    assert.equal(customGolden.verdict, 'reject');
    assert.equal(customGolden.reason, 'golden-regression');
  });

  it('validateModelOutput drops fabricated refs, isolates assistant context-only refs, and clamps quotes', () => {
    const anchorEvents = new Map([
      ['E1', { id: 'E1', anchorId: 'A1', type: 'assistant/message', contextOnly: true, text: 'I am just generating a PDF chart.' }],
      ['E2', { id: 'E2', anchorId: 'A1', type: 'user/message', sourceKind: 'user', text: '你改完没跑测试就结束了', afterAnchorTurnEnd: true, verifyBetweenTurnEndAndEvent: false }],
    ]);
    const feedbackMap = new Map([
      ['F1', { id: 'F1', causeId: 'c1', reason: 'not-code' }],
    ]);

    const longQuote = 'Q'.repeat(300);
    const out = validateModelOutput(
      {
        candidates: [
          // Only fabricated ref -> dropped
          {
            scope: 'project',
            type: 'pathClass',
            match: { glob: ['**/*.png'] },
            effect: { class: 'doc' },
            evidence: [{ ref: 'E999', quote: 'hallucinated' }],
          },
          // Only assistant/message ref -> contextOnlyEvidence = true (suggestion only, never auto-apply)
          {
            scope: 'project',
            type: 'pathClass',
            match: { glob: ['**/*.pdf'] },
            effect: { class: 'doc' },
            evidence: [{ ref: 'E1', quote: 'I am just generating a PDF chart.' }],
          },
          // Real feedback ref -> hard evidence with quote clamped <= 200
          {
            scope: 'project',
            type: 'pathClass',
            match: { glob: ['**/*.csv'] },
            effect: { class: 'doc' },
            evidence: [{ ref: 'F1', quote: longQuote }],
          },
        ],
        missEvidence: [
          { anchorId: 'A1', ref: 'E2', quote: '没跑测试', note: 'missed test' },
          { anchorId: 'A1', ref: 'E1', quote: 'PDF', note: 'invalid assistant miss' },
        ],
        bugReports: [
          { title: 'Stale fired on pdf', detail: 'Details', evidence: [{ ref: 'F1', quote: longQuote }] },
          { title: 'Fabricated bug', detail: 'No real ref', evidence: [{ ref: 'E777', quote: 'nope' }] },
        ],
      },
      { anchorEvents, feedbackMap },
    );

    assert.equal(out.dropped.length, 1);
    assert.equal(out.candidates.length, 2);

    const ctxCand = out.candidates[0];
    assert.equal(ctxCand.contextOnlyEvidence, true);
    assert.deepEqual(ctxCand.evidence, []);
    assert.deepEqual(ctxCand.contextRefs, ['E1']);

    // Context-only candidate must NEVER auto-apply even if replay matches a false alarm!
    const ctxEval = evaluateCandidate({
      candidate: ctxCand,
      projectId: 'p1',
      reminderLog: [{ id: 'r1', causeId: 'c1', sessionId: 's1', projectId: 'p1', kind: 'gap', params: { files: ['a.pdf'] } }],
      feedback: [{ id: 'fb1', causeId: 'c1', projectId: 'p1' }],
    });
    assert.equal(ctxEval.verdict, 'suggestion');

    const fbCand = out.candidates[1];
    assert.equal(fbCand.hasFeedbackEvidence, true);
    assert.ok(Array.from(fbCand.evidence[0].quote).length <= 200);

    assert.equal(out.missEvidence.length, 1);
    assert.equal(out.missEvidence[0].ref, 'E2');
    assert.equal(out.bugReports.length, 1);
    assert.equal(out.bugReports[0].title, 'Stale fired on pdf');
  });
});

// ---------------------------------------------------------------------------
// 4. store.js (AC-49, X23)
// ---------------------------------------------------------------------------

describe('learn/store.js', () => {
  it('handles 50 concurrent feedback.jsonl appends with zero loss and stays strictly under v3/learn', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'slate-learn-store-'));
    try {
      const store = createLearnStore({ dshHome });
      assert.ok(store.paths.dir.endsWith(join('storages', 'dsh-slate', 'v3', 'learn')));

      const writes = Array.from({ length: 50 }, (_, i) =>
        store.appendFeedback({
          id: `fb-${i}`,
          projectId: i % 2 === 0 ? 'p0000000000000001' : 'p0000000000000002',
          sessionId: `s-${i}`,
          causeId: `c-${i}`,
          reason: 'not-code',
          note: `entry ${i}`,
        }),
      );
      await Promise.all(writes);

      const all = await store.readFeedback();
      assert.equal(all.length, 50);
      const p1 = await store.readFeedback('p0000000000000001');
      assert.equal(p1.length, 25);
    } finally {
      await rm(dshHome, { recursive: true, force: true });
    }
  });

  it('enforces withRunLock mutual exclusion across instances and evicts dead-PID locks', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'slate-learn-lock-'));
    try {
      const storeA = createLearnStore({ dshHome });
      const storeB = createLearnStore({ dshHome });

      let releaseHolder;
      const holdPromise = new Promise((resolve) => {
        releaseHolder = resolve;
      });
      let entered;
      const enteredPromise = new Promise((resolve) => {
        entered = resolve;
      });

      const firstRun = storeA.withRunLock(async () => {
        entered();
        await holdPromise;
        return { ok: true, from: 'A' };
      });

      await enteredPromise;

      // Same instance contention -> skipped
      const sameSkip = await storeA.withRunLock(async () => ({ ok: true }));
      assert.deepEqual(sameSkip, { skipped: true, reason: 'locked' });

      // Cross-instance (cross-process simulation) contention -> skipped
      const crossSkip = await storeB.withRunLock(async () => ({ ok: true }));
      assert.deepEqual(crossSkip, { skipped: true, reason: 'locked' });

      releaseHolder();
      assert.deepEqual(await firstRun, { ok: true, from: 'A' });

      // After release, storeB acquires cleanly
      const afterRelease = await storeB.withRunLock(async () => ({ ok: true, from: 'B' }));
      assert.deepEqual(afterRelease, { ok: true, from: 'B' });

      // Dead-PID stale lock is evicted automatically
      await writeFile(storeA.paths.runLock, JSON.stringify({ pid: 999999, ts: Date.now(), token: 'dead' }), 'utf8');
      const recovered = await storeA.withRunLock(async () => ({ recovered: true }));
      assert.deepEqual(recovered, { recovered: true });
    } finally {
      await rm(dshHome, { recursive: true, force: true });
    }
  });

  it('persists state watermarks, candidates, runs, bugs, and rule-stats', async () => {
    const dshHome = await mkdtemp(join(tmpdir(), 'slate-learn-state-'));
    try {
      let clock = Date.UTC(2026, 11, 8, 12, 0, 0);
      const store = createLearnStore({ dshHome, now: () => clock });

      // State & watermarks
      const init = await store.readState();
      assert.equal(init.usage.month, '2026-12');
      assert.equal(init.usage.totalTokens, 0);

      await store.saveState((s) => ({
        ...s,
        sessions: { s1: { logFp: 'fp1', seq: 42 } },
        projects: { p1: { lastReminderAt: 1000, lastFeedbackId: 'fb-9' } },
        usage: { month: '2026-12', inputTokens: 1200, outputTokens: 300, totalTokens: 1500 },
        backoff: { consecutiveFailures: 2, lastFailureAt: clock },
      }));
      const saved = await store.readState();
      assert.deepEqual(saved.sessions.s1, { logFp: 'fp1', seq: 42 });
      assert.deepEqual(saved.projects.p1, { lastReminderAt: 1000, lastFeedbackId: 'fb-9' });
      assert.equal(saved.usage.totalTokens, 1500);
      assert.equal(saved.backoff.consecutiveFailures, 2);

      // Candidates persistence & 30-day expiry
      await store.saveCandidates('p1', [
        { id: 'cand-1', status: 'suggestion', type: 'projectMode', createdAt: clock, updatedAt: clock },
        { id: 'cand-old', status: 'watching', type: 'pathClass', createdAt: clock - 40 * 86400 * 1000, updatedAt: clock - 40 * 86400 * 1000 },
      ]);
      const p1Cands = await store.readCandidates('p1');
      assert.equal(p1Cands.length, 1);
      assert.equal(p1Cands[0].id, 'cand-1');
      assert.equal(p1Cands[0].status, 'suggestion');
      assert.equal((await store.readCandidates()).length, 1);

      // Runs, bugs, rule-stats
      await store.appendRun({ runId: 'run-1', status: 'ok', inputTokens: 500, outputTokens: 100 });
      assert.equal((await store.readRuns(10)).length, 1);

      await store.appendBugs([{ title: 'bug-1', detail: 'd1' }, { title: 'bug-2', detail: 'd2' }]);
      assert.equal((await store.readBugs(1)).length, 1);
      assert.equal((await store.readBugs()).length, 2);

      await store.saveRuleStats({ rules: { r1: { hits: 3 } } });
      const stats = await store.readRuleStats();
      assert.equal(stats.rules.r1.hits, 3);
    } finally {
      await rm(dshHome, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 5. Static X22 & X2 sanity check on learn/* modules
// ---------------------------------------------------------------------------

describe('learn/* static guardrails (X22 / X2)', () => {
  it('only learn/llm.js touches ctx.llm or .stream( and none contain forbidden X2 tokens', async () => {
    const dir = new URL('../src/learn/', import.meta.url);
    for (const file of ['llm.js', 'store.js', 'extract.js', 'replay.js']) {
      const text = await readFile(new URL(file, dir), 'utf8');
      assert.equal(/systemPrompt/.test(text), false, `${file} must not contain systemPrompt (X2)`);
      if (file !== 'llm.js') {
        assert.equal(/ctx\.llm/.test(text), false, `${file} must not reference ctx.llm (X22)`);
        assert.equal(/\.stream\(/.test(text), false, `${file} must not call .stream( (X22)`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Timeout 120s, AbortError mapping, builtin commonsense filter & subsumption
// ---------------------------------------------------------------------------

describe('learn timeout 120s, AbortError mapping, builtin filter & subsumption', () => {
  it('uses 120s default timeout and maps timeout vs manual AbortError accurately', async () => {
    assert.equal(DEFAULT_LEARN_TIMEOUT_MS, 120_000);

    // 1. Timeout during stream that throws DOMException/AbortError -> TIMEOUT
    const timeoutServices = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        stream: ({ signal }) => (async function* () {
          await new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            }, { once: true });
          });
        })(),
      },
    };
    await assert.rejects(
      () => keepAlive(completeLearningJson(timeoutServices, { prompt: 'x', timeoutMs: 25 })),
      (err) => err instanceof DshLlmError && err.code === 'TIMEOUT',
    );

    // 2. External manual abort during prepareCall -> ABORTED
    const ext = new AbortController();
    const abortPrepServices = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        prepareCall: (_cfg, signal) => new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('aborted by caller');
            err.name = 'AbortError';
            reject(err);
          }, { once: true });
          setTimeout(() => ext.abort(new Error('user-cancel')), 15);
        }),
        stream: () => (async function* () {})(),
      },
    };
    await assert.rejects(
      () => completeLearningJson(abortPrepServices, { prompt: 'x', timeoutMs: 5000, signal: ext.signal }),
      (err) => err instanceof DshLlmError && err.code === 'ABORTED',
    );

    // 3. Stream finishes with finish.kind === 'error' carrying AbortError -> ABORTED
    const finishAbortServices = {
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        stream: () => (async function* () {
          yield { type: 'finish', reason: { kind: 'error', failure: { name: 'AbortError', message: 'AbortError: cancelled' } } };
        })(),
      },
    };
    await assert.rejects(
      () => completeLearningJson(finishAbortServices, { prompt: 'x', timeoutMs: 5000 }),
      (err) => err instanceof DshLlmError && err.code === 'ABORTED',
    );
  });

  it('filters built-in commonsense rules (mkdir/ls/cd/echo, .pdf/.pptx/.png/.md, built-in probes) and keeps real overrides', () => {
    // Non-check basic commands -> redundant when tier === 'none'
    for (const exe of ['mkdir', 'ls', 'cd', 'echo', 'cat', 'pwd']) {
      assert.equal(
        isBuiltinRedundantCandidate({ type: 'verifyCommand', match: { exe }, effect: { tier: 'none' } }),
        true,
        `${exe} tier:none must be filtered as builtin redundant`,
      );
    }
    // Genuine check command overridden to tier:none -> NOT redundant
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'verifyCommand', match: { exe: 'python', args: ['-m', 'py_compile'] }, effect: { tier: 'none' } }),
      false,
    );
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'verifyCommand', match: { exe: 'npm', args: ['test'] }, effect: { tier: 'none' } }),
      false,
    );

    // Builtin non-code / doc / ignored extensions, dirs & files -> redundant when class is doc/ignore
    for (const glob of [
      ['**/*.pdf'],
      ['**/*.pptx'],
      ['out/*.png'],
      ['**/*.md'],
      ['docs/**'],
      ['**/*.{pdf,png}'],
      ['tmp/**'],
      ['.claude/**'],
      ['.cursor/**'],
      ['dist/**'],
      ['build/**'],
      ['.venv/**'],
      ['playwright-report/**'],
      ['**/*.log'],
      ['**/*.min.js'],
      ['**/*.min.css'],
      ['**/*.map'],
      ['**/*.swp'],
      ['**/.DS_Store'],
      ['**/*.psd'],
      ['**/*.fig'],
      ['.cursorrules'],
      ['**/*.mdc'],
      ['.aider*'],
      ['LICENSE'],
      ['.gitignore'],
    ]) {
      assert.equal(
        isBuiltinRedundantCandidate({ type: 'pathClass', match: { glob }, effect: { class: 'ignore' } }),
        true,
        `${glob.join(',')} must be filtered as builtin redundant`,
      );
    }
    // Real custom paths & lockfiles -> NOT redundant
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'pathClass', match: { glob: ['generated/**'] }, effect: { class: 'ignore' } }),
      false,
    );
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'pathClass', match: { glob: ['**/*.dat'] }, effect: { class: 'doc' } }),
      false,
    );
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'pathClass', match: { glob: ['package-lock.json'] }, effect: { class: 'ignore' } }),
      false,
    );

    // Builtin read-only probes -> redundant
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'probeCommand', match: { exe: 'rg' }, effect: { probe: true } }),
      true,
    );
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'probeCommand', match: { exe: 'npm', args: ['view'] }, effect: { probe: true } }),
      true,
    );
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'probeCommand', match: { exe: 'kubectl', args: ['get'] }, effect: { probe: true } }),
      true,
    );
    assert.equal(
      isBuiltinRedundantCandidate({ type: 'probeCommand', match: { exe: 'my-custom-probe' }, effect: { probe: true } }),
      false,
    );

    // Prompt reminds the model not to emit built-in commonsense rules
    const { system } = buildLearningPrompt({ projectName: 'demo' });
    assert.match(system, /built-in defaults/i);
  });

  it('deduplicates subsumed globs and commands within the same scope', () => {
    assert.equal(globSubsumes('tmp/**', 'tmp/*.ps1'), true);
    assert.equal(globSubsumes('tmp/**', 'tmp/*.py'), true);
    assert.equal(globSubsumes('tmp/**', 'tmp/sub/a.js'), true);
    assert.equal(globSubsumes('tmp/*.ps1', 'tmp/**'), false);

    const broad = { scope: 'project', projectId: 'p1', type: 'pathClass', match: { glob: ['tmp/**'] }, effect: { class: 'ignore' } };
    const narrow1 = { scope: 'project', projectId: 'p1', type: 'pathClass', match: { glob: ['tmp/*.ps1'] }, effect: { class: 'ignore' } };
    const narrow2 = { scope: 'project', projectId: 'p1', type: 'pathClass', match: { glob: ['tmp/*.py'] }, effect: { class: 'ignore' } };
    const otherScope = { scope: 'project', projectId: 'p2', type: 'pathClass', match: { glob: ['tmp/*.py'] }, effect: { class: 'ignore' } };
    const diffEffect = { scope: 'project', projectId: 'p1', type: 'pathClass', match: { glob: ['tmp/*.py'] }, effect: { class: 'code' } };

    assert.equal(ruleSubsumes(broad, narrow1), true);
    assert.equal(ruleSubsumes(broad, otherScope), false);
    assert.equal(ruleSubsumes(broad, diffEffect), false);

    // Order-independent in-batch subsumption: narrow before broad still keeps only broad
    const keptBatch = dedupeSubsumedCandidates([narrow1, broad, narrow2, diffEffect]);
    assert.equal(keptBatch.length, 2);
    assert.deepEqual(keptBatch[0].match.glob, ['tmp/**']);
    assert.equal(keptBatch[1].effect.class, 'code');

    // Against existing active rules
    const keptExisting = dedupeSubsumedCandidates([narrow1, narrow2], [broad]);
    assert.equal(keptExisting.length, 0);

    // Command subsumption
    const cmdBroad = { scope: 'project', projectId: 'p1', type: 'verifyCommand', match: { exe: 'python', args: ['-m', 'py_compile'] }, effect: { tier: 'none' } };
    const cmdNarrow = { scope: 'project', projectId: 'p1', type: 'verifyCommand', match: { exe: 'python', args: ['-m', 'py_compile', 'a.py'] }, effect: { tier: 'none' } };
    assert.equal(ruleSubsumes(cmdBroad, cmdNarrow), true);
    assert.equal(dedupeSubsumedCandidates([cmdNarrow], [cmdBroad]).length, 0);
  });
});
