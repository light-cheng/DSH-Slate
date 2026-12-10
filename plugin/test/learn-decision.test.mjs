import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SETTINGS,
  LEARN_MODEL_MODES,
  resolveSettings,
  sanitizeDecisionBaseUrl,
  snapshotSettings,
} from '../src/settings.js';
import {
  completeDecisionChoice,
  detectDecisionModels,
  extractLogprobDistribution,
  inspectDefaultModelReasoning,
  inspectLearnModelEnvironment,
  isDecisionModelDescriptor,
  isDisableReasoningEffort,
  parseDecisionResult,
  resolveDecisionApiKey,
  testDecisionEndpoint,
} from '../src/learn/llm.js';
import {
  buildDecisionPrompt,
  classifyProjectWithDecisionModel,
  clusterLearningCandidates,
  DECISION_OPTIONS,
  decisionToCandidate,
  routeDecisionCandidate,
} from '../src/learn/decision.js';
import { createLearnRunner } from '../src/learn/runner.js';
import { createLearnStore } from '../src/learn/store.js';
import { createRulesStore } from '../src/rules/store.js';
import { createRuleCompiler } from '../src/rules/compiler.js';
import { buildDecisionSetupPrompt } from '../src/dispatch.js';
import { createEngineEndpoints } from '../src/rpc.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('Phase 2: decision model settings & sanitization', () => {
  it('resolves auto/default/custom modes and never leaks raw apiKey into snapshotSettings', () => {
    assert.deepEqual(LEARN_MODEL_MODES, ['auto', 'default', 'custom']);
    assert.equal(DEFAULT_SETTINGS.learnModelMode, 'auto');

    const resolved = resolveSettings({
      learnEnabled: true,
      learnModelMode: 'custom',
      learnDecisionBaseUrl: 'https://user:secret@api.example.com/v1/?token=abc#frag',
      learnDecisionModel: 'decision-1',
      learnDecisionApiKey: 'sk-test-never-expose-value',
    });
    assert.equal(resolved.learnModelMode, 'custom');
    assert.equal(resolved.learnDecisionModel, 'decision-1');

    const snap = snapshotSettings(resolved);
    assert.equal(snap.learn.modelMode, 'custom');
    assert.equal(snap.learn.customBaseUrl, 'https://api.example.com/v1');
    assert.equal(snap.learn.customModel, 'decision-1');
    assert.equal(snap.learn.customHasApiKey, true);
    assert.equal(JSON.stringify(snap).includes('sk-test-never-expose-value'), false);
    assert.equal(JSON.stringify(snap).includes('secret'), false);

    assert.equal(sanitizeDecisionBaseUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeDecisionBaseUrl('https://api.example.com/v1/'), 'https://api.example.com/v1');
  });

  it('resolves env var names and literal keys cleanly', () => {
    const env = { DECISION_API_KEY: 'env-resolved-token' };
    assert.deepEqual(resolveDecisionApiKey('DECISION_API_KEY', env), {
      token: 'env-resolved-token',
      kind: 'env',
      envName: 'DECISION_API_KEY',
    });
    assert.deepEqual(resolveDecisionApiKey('$DECISION_API_KEY', env), {
      token: 'env-resolved-token',
      kind: 'env',
      envName: 'DECISION_API_KEY',
    });
    assert.deepEqual(resolveDecisionApiKey('literal-key', env), {
      token: 'literal-key',
      kind: 'inline',
    });
    assert.deepEqual(resolveDecisionApiKey('', env), { token: '', kind: 'none' });
  });
});

describe('Phase 2: auto-detection, forced-thinking inspection & 3-state env', () => {
  it('detects decision models by generic tokens (decision/jev) or explicit capability', () => {
    assert.equal(isDecisionModelDescriptor('gemini-decision-1'), true);
    assert.equal(isDecisionModelDescriptor('jev-1'), true);
    assert.equal(isDecisionModelDescriptor({ id: 'fast-cls', capabilities: { decision: true } }), true);
    assert.equal(isDecisionModelDescriptor({ id: 'fast-cls', tags: ['classifier'] }), true);
    assert.equal(isDecisionModelDescriptor({ id: 'general-chat-4', name: 'General Chat' }), false);

    const llm = {
      listProviders: () => [
        {
          id: 'prov-a',
          models: [
            { id: 'chat-pro', name: 'Chat Pro' },
            { id: 'decision-1', name: 'Decision 1' },
          ],
        },
        {
          id: 'prov-b',
          models: [{ id: 'jev-mini', name: 'Jev Mini' }],
        },
      ],
    };
    const detected = detectDecisionModels(llm);
    assert.equal(detected.detected, true);
    assert.equal(detected.models.length, 2);
    assert.deepEqual(detected.primary, { provider: 'prov-a', model: 'decision-1', name: 'Decision 1' });
  });

  it('distinguishes disable-able reasoning vs forced-thinking default models', () => {
    assert.equal(isDisableReasoningEffort('none'), true);
    assert.equal(isDisableReasoningEffort('off'), true);
    assert.equal(isDisableReasoningEffort('low'), false);

    const canDisable = inspectDefaultModelReasoning({
      agentDefaultModel: { currentSelection: () => ({ provider: 'p1', model: 'm-opt' }) },
      llm: {
        getModel: () => ({ reasoning: { efforts: [{ id: 'none' }, { id: 'low' }, { id: 'high' }] } }),
      },
    });
    assert.equal(canDisable.forcedThinking, false);
    assert.equal(canDisable.canDisableThinking, true);
    assert.equal(canDisable.lowestEffort, 'none');

    const forced = inspectDefaultModelReasoning({
      agentDefaultModel: { currentSelection: () => ({ provider: 'p1', model: 'm-forced' }) },
      llm: {
        getModel: () => ({ reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] } }),
      },
    });
    assert.equal(forced.forcedThinking, true);
    assert.equal(forced.canDisableThinking, false);
    assert.equal(forced.lowestEffort, 'low');
  });

  it('computes all 3 UI environment states (detected / none / forced_thinking)', () => {
    // 1. Detected
    const env1 = inspectLearnModelEnvironment(
      {
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
        llm: { listModels: () => [{ provider: 'p', id: 'decision-1' }, { provider: 'p', id: 'chat' }] },
      },
      { learnModelMode: 'auto' },
    );
    assert.equal(env1.envState, 'detected');
    assert.equal(env1.activeSource, 'host-decision');
    assert.equal(env1.activeModel.model, 'decision-1');

    // User switches to default even when decision model is detected
    const env1Default = inspectLearnModelEnvironment(
      {
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
        llm: { listModels: () => [{ provider: 'p', id: 'decision-1' }, { provider: 'p', id: 'chat' }] },
      },
      { learnModelMode: 'default' },
    );
    assert.equal(env1Default.envState, 'detected');
    assert.equal(env1Default.activeSource, 'host-default');

    // 2. None (standard default model)
    const env2 = inspectLearnModelEnvironment(
      {
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
        llm: { listModels: () => [{ provider: 'p', id: 'chat' }] },
      },
      { learnModelMode: 'auto' },
    );
    assert.equal(env2.envState, 'none');
    assert.equal(env2.activeSource, 'host-default');

    // 3. Forced thinking
    const env3 = inspectLearnModelEnvironment(
      {
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'reasoner' }) },
        llm: { listModels: () => [{ provider: 'p', id: 'reasoner', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }] },
      },
      { learnModelMode: 'auto' },
    );
    assert.equal(env3.envState, 'forced_thinking');
    assert.equal(env3.activeSource, 'host-default');
  });
});

describe('Phase 2: OpenAI-compatible decision endpoint & logprobs calibration', () => {
  it('extracts calibrated probabilities from logprobs and parses JSON decision output', () => {
    const dist = extractLogprobDistribution(
      {
        content: [
          {
            token: 'ignore',
            logprob: Math.log(0.92),
            top_logprobs: [
              { token: 'ignore', logprob: Math.log(0.92) },
              { token: 'doc', logprob: Math.log(0.06) },
              { token: 'code', logprob: Math.log(0.02) },
            ],
          },
        ],
      },
      ['code', 'doc', 'ignore'],
    );
    assert.ok(dist.ignore > 0.91);
    assert.ok(dist.doc > 0.05 && dist.doc < 0.07);

    const parsed = parseDecisionResult({
      rawText: '{"choice":"doc","confidence":0.84,"reason":"markdown notes"}',
      options: ['code', 'doc', 'ignore'],
    });
    assert.equal(parsed.choice, 'doc');
    assert.equal(parsed.confidence, 0.84);
    assert.equal(parsed.calibrated, true);
  });

  it('retries without logprobs on HTTP 400 and tests connectivity cleanly', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, hasLogprobs: Boolean(body.logprobs), auth: init.headers.authorization });
      if (body.logprobs) {
        return { ok: false, status: 400, json: async () => ({ error: 'logprobs unsupported' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: { content: '{"choice":"doc","confidence":0.95,"reason":"README is documentation"}' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 24, completion_tokens: 14, total_tokens: 38 },
        }),
      };
    };

    const res = await testDecisionEndpoint(
      { baseUrl: 'https://api.example.com/v1', model: 'decision-1', apiKey: 'TEST_KEY_ENV' },
      { env: { TEST_KEY_ENV: 'secret-token-xyz' }, fetchImpl: mockFetch },
    );
    assert.equal(res.ok, true);
    assert.equal(res.choice, 'doc');
    assert.equal(res.confidence, 0.95);
    assert.equal(res.supportsProbabilities, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].hasLogprobs, true);
    assert.equal(calls[1].hasLogprobs, false);
    assert.equal(calls[0].auth, 'Bearer secret-token-xyz');
    assert.equal(JSON.stringify(res).includes('secret-token-xyz'), false);
  });

  it('falls back to /v1/systemone when /v1/chat/completions rejects a decision-only model with HTTP 400 and caches the route', async () => {
    const urls = [];
    const mockFetch = async (url) => {
      urls.push(url);
      if (url.endsWith('/chat/completions')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { message: 'model does not support chat completions' } }),
        };
      }
      if (url.endsWith('/systemone')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            answers: {
              decision: {
                type: 'choice',
                choice: 'doc',
                confidence: 0.9912,
                probabilities: { doc: 0.9912, code: 0.0088 },
              },
            },
            usage: { input_tokens: 96, output_tokens: 0 },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const cfg = { baseUrl: 'https://decision-api.example.com/v1', model: 'decision-cls-1', apiKey: 'DECISION_TEST_KEY' };
    const env = { DECISION_TEST_KEY: 'tok-abc' };

    const first = await testDecisionEndpoint(cfg, { env, fetchImpl: mockFetch });
    assert.equal(first.ok, true);
    assert.equal(first.choice, 'doc');
    assert.equal(first.confidence, 0.9912);
    assert.equal(first.supportsProbabilities, true);
    assert.deepEqual(urls, [
      'https://decision-api.example.com/v1/chat/completions',
      'https://decision-api.example.com/v1/chat/completions',
      'https://decision-api.example.com/v1/systemone',
    ]);

    // Subsequent call to the same baseUrl+model goes directly to /v1/systemone via endpoint cache.
    const second = await completeDecisionChoice(
      {},
      {
        target: { kind: 'custom', ...cfg },
        prompt: 'Classify README.md',
        options: ['code', 'doc'],
        env,
        fetchImpl: mockFetch,
      },
    );
    assert.equal(second.choice, 'doc');
    assert.equal(second.calibrated, true);
    assert.equal(second.usage.inputTokens, 96);
    assert.equal(urls.length, 4);
    assert.equal(urls[3], 'https://decision-api.example.com/v1/systemone');
  });
});

describe('Phase 2: deterministic pre-clustering, 3 classifiers & calibrated probability routing', () => {
  it('pre-clusters paths, commands, and projectMode with 0 model calls while filtering built-in common sense', () => {
    const clusters = clusterLearningCandidates({
      projectId: 'p0123456789abcdef',
      projectName: 'DemoApp',
      detectedMode: 'code',
      effectiveMode: 'code',
      reminderLog: [
        // Built-in doc file without feedback -> filtered out
        { kind: 'gap', causeId: 'c1', params: { files: ['docs/guide.md'] } },
        // Unknown dir with feedback -> clustered as scratch/**
        { kind: 'gap', causeId: 'c2', wrong: true, params: { files: ['scratch/a.dat', 'scratch/b.dat'] } },
        // Unknown command with feedback -> clustered as custom-lint check
        { kind: 'failing', causeId: 'c3', wrong: true, params: { cmd: 'custom-lint check --fast', exitCode: 1 } },
        // Built-in npm test without feedback -> filtered out
        { kind: 'failing', causeId: 'c4', params: { cmd: 'npm test', exitCode: 1 } },
      ],
      feedback: [
        { id: 'fb1', projectId: 'p0123456789abcdef', causeId: 'c2', reason: 'not-code', note: 'scratch output' },
        { id: 'fb2', projectId: 'p0123456789abcdef', causeId: 'c3', reason: 'is-check', note: 'project lint' },
        { id: 'fb3', projectId: 'p0123456789abcdef', causeId: 'c9', reason: 'wrong-mode', note: 'docs repo' },
      ],
    });

    const kinds = clusters.map((c) => c.kind);
    assert.ok(kinds.includes('projectMode'));
    assert.ok(kinds.includes('command'));
    assert.ok(kinds.includes('path'));

    const pathCluster = clusters.find((c) => c.kind === 'path');
    assert.equal(pathCluster.glob, 'scratch/**');
    const cmdCluster = clusters.find((c) => c.kind === 'command');
    assert.equal(cmdCluster.exe, 'custom-lint');
    assert.equal(clusters.some((c) => c.glob === 'docs/**'), false, 'built-in doc path filtered');
    assert.equal(clusters.some((c) => c.exe === 'npm'), false, 'built-in npm test filtered');
  });

  it('enforces calibrated thresholds (>90% auto-apply, 60-90% suggestion, <60% watch) and G1-G6 / revocation hard overrides', () => {
    const basePathCand = {
      scope: 'project',
      type: 'pathClass',
      match: { glob: ['scratch/**'] },
      effect: { class: 'ignore' },
      reason: 'temporary output folder',
      evidence: [{ kind: 'feedback', quote: 'not code' }],
      hasFeedbackEvidence: true,
    };
    const reminderLog = [
      { kind: 'gap', causeId: 'c1', projectId: 'p1', sessionId: 's1', wrong: true, params: { files: ['scratch/out.dat'] } },
    ];

    // > 90% and non-high-impact and passes G1-G6 -> auto-apply
    const rHigh = routeDecisionCandidate({
      candidate: basePathCand,
      confidence: 0.94,
      projectId: 'p1',
      reminderLog,
    });
    assert.equal(rHigh.verdict, 'auto-apply');

    // 60% - 90% -> suggestion
    const rMid = routeDecisionCandidate({
      candidate: basePathCand,
      confidence: 0.82,
      projectId: 'p1',
      reminderLog,
    });
    assert.equal(rMid.verdict, 'suggestion');

    // < 60% -> watch
    const rLow = routeDecisionCandidate({
      candidate: basePathCand,
      confidence: 0.45,
      projectId: 'p1',
      reminderLog,
    });
    assert.equal(rLow.verdict, 'watch');

    // High-impact type (projectMode) even at 99% -> MUST stay suggestion
    const rMode = routeDecisionCandidate({
      candidate: {
        scope: 'project',
        type: 'projectMode',
        match: { project: true },
        effect: { mode: 'general' },
        reason: 'non-code workspace',
        evidence: [{ kind: 'feedback', quote: 'wrong-mode' }],
        hasFeedbackEvidence: true,
      },
      confidence: 0.99,
      projectId: 'p1',
      reminderLog,
    });
    assert.equal(rMode.verdict, 'suggestion');

    // 30-day user revocation blacklist -> MUST reject even at 99%
    const rRevoked = routeDecisionCandidate({
      candidate: basePathCand,
      confidence: 0.99,
      projectId: 'p1',
      reminderLog,
      revokedKeys: new Set(['pathClass:scratch/**']),
    });
    assert.equal(rRevoked.verdict, 'reject');
    assert.equal(rRevoked.reason, 'recently-revoked');

    // G2 hard-positive protection -> MUST reject even at 99%
    const rG2 = routeDecisionCandidate({
      candidate: basePathCand,
      confidence: 0.99,
      projectId: 'p1',
      reminderLog: [
        { kind: 'gap', causeId: 'c-pos', projectId: 'p1', sessionId: 's1', responseCode: 'fixed', params: { files: ['scratch/out.dat'] } },
      ],
    });
    assert.equal(rG2.verdict, 'reject');
    assert.equal(rG2.reason, 'removes-hard-positive');
  });

  it('runs all 3 closed-set classifiers end-to-end via classifyProjectWithDecisionModel', async () => {
    const prompts = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const userText = body.messages[body.messages.length - 1].content;
      prompts.push(userText);
      let reply = '{"choice":"ignore","confidence":0.95,"reason":"scratch artifacts"}';
      if (userText.includes('["code","general"]')) {
        reply = '{"choice":"general","confidence":0.88,"reason":"writing workspace"}';
      } else if (userText.includes('["verify","probe","other"]')) {
        reply = '{"choice":"probe","confidence":0.93,"reason":"read-only inspection"}';
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: reply }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 },
        }),
      };
    };

    const res = await classifyProjectWithDecisionModel({
      services: {},
      target: { kind: 'custom', baseUrl: 'https://api.example.com/v1', model: 'decision-1', apiKey: 'k' },
      projectId: 'p0123456789abcdef',
      projectName: 'NotesRepo',
      detectedMode: 'code',
      effectiveMode: 'code',
      reminderLog: [
        { kind: 'gap', causeId: 'c1', wrong: true, params: { files: ['exports/draft.bin'] } },
        { kind: 'failing', causeId: 'c2', wrong: true, params: { cmd: 'my-inspector --status' } },
      ],
      feedback: [
        { id: 'f1', projectId: 'p0123456789abcdef', causeId: 'c1', reason: 'not-code' },
        { id: 'f2', projectId: 'p0123456789abcdef', causeId: 'c2', reason: 'expected-fail' },
        { id: 'f3', projectId: 'p0123456789abcdef', causeId: 'c3', reason: 'wrong-mode' },
      ],
      fetchImpl: mockFetch,
    });

    assert.equal(res.classifications, 3);
    assert.equal(res.candidates.length, 3);
    assert.ok(res.candidates.some((c) => c.type === 'projectMode' && c.effect.mode === 'general'));
    assert.ok(res.candidates.some((c) => c.type === 'probeCommand' && c.match.exe === 'my-inspector'));
    assert.ok(res.candidates.some((c) => c.type === 'pathClass' && c.effect.class === 'ignore'));
    assert.equal(res.inputTokens, 120);
    assert.equal(res.outputTokens, 54);
  });
});

describe('Phase 2: runner decision path, fallback to default LLM, RPC & UI', () => {
  it('auto-applies >90% safe rules, suggests 60-90% with confidence, and falls back to default LLM on decision failure', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'slate-p2-runner-'));
    try {
      const pid = 'p0123456789abcdef';
      const learnStore = createLearnStore({ dshHome: dir });
      const rulesStore = createRulesStore({ dshHome: dir });
      const ruleCompiler = createRuleCompiler({ rulesStore });
      const projects = new Map([[pid, { name: 'Demo', kind: 'git', mode: 'auto' }]]);
      const index = new Map([['ses-1', { id: 'ses-1', projectId: pid, cwd: dir, evidence: [] }]]);

      await learnStore.appendFeedback({
        projectId: pid,
        sessionId: 'ses-1',
        causeId: 'c0123456789abcdef',
        kind: 'gap',
        reason: 'not-code',
        note: 'scratch output',
        at: Date.now() - 5000,
      });

      const reminderLog = [
        {
          id: 'r1',
          causeId: 'c0123456789abcdef',
          projectId: pid,
          sessionId: 'ses-1',
          kind: 'gap',
          key: 'sandbox/out.xyz',
          wrong: true,
          at: Date.now() - 10_000,
          params: { files: ['sandbox/out.xyz'] },
        },
        {
          id: 'r2',
          causeId: 'c0123456789abcde0',
          projectId: pid,
          sessionId: 'ses-1',
          kind: 'gap',
          key: 'exports/report.dat',
          wrong: true,
          at: Date.now() - 9_000,
          params: { files: ['exports/report.dat'] },
        },
      ];

      let failDecision = false;
      let defaultLlmCalls = 0;
      const services = {
        agentDefaultModel: { currentSelection: () => ({ provider: 'host', model: 'default-chat' }) },
        llm: {
          listModels: () => [
            { provider: 'host', id: 'decision-1', name: 'Decision 1' },
            { provider: 'host', id: 'default-chat', name: 'Default Chat' },
          ],
          stream(options) {
            if (options.model === 'decision-1') {
              if (failDecision) {
                return (async function* () {
                  yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TIMEOUT', message: 'decision timeout' } } };
                })();
              }
              const prompt = options.messages?.[0]?.content?.[0]?.text || '';
              let text = '{"choice":"doc","confidence":0.78,"reason":"export folder"}';
              if (prompt.includes('["code","general"]')) {
                text = '{"choice":"code","confidence":0.92,"reason":"software repo"}';
              } else if (prompt.includes('sandbox/**')) {
                text = '{"choice":"ignore","confidence":0.95,"reason":"sandbox output folder"}';
              }
              return (async function* () {
                yield { type: 'text-delta', text };
                yield { type: 'usage', usage: { inputTokens: 30, outputTokens: 12, totalTokens: 42 } };
                yield { type: 'finish', reason: { kind: 'stop' } };
              })();
            }
            defaultLlmCalls += 1;
            return (async function* () {
              yield { type: 'text-delta', text: '{"candidates":[],"missEvidence":[],"bugReports":[]}' };
              yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } };
              yield { type: 'finish', reason: { kind: 'stop' } };
            })();
          },
        },
      };

      const runner = createLearnRunner({
        learnStore,
        rulesStore,
        ruleCompiler,
        index,
        projects,
        reminders: { rawProjectLog: () => reminderLog },
        getSettings: () => resolveSettings({ learnEnabled: true, learnModelMode: 'auto' }),
        llmServices: () => services,
      });

      // 1. Happy path with Host decision model
      const r1 = await runner.runNow({ projectId: pid, trigger: 'manual', force: true });
      assert.equal(r1.status, 'ok');
      assert.equal(r1.engine, 'decision');
      assert.equal(r1.applied, 1, '>90% sandbox/** auto-applied');
      assert.equal(r1.suggestions, 1, '78% exports/** routed to suggestion');
      const cands = await learnStore.readCandidates(pid);
      assert.equal(cands[0].confidence, 0.78);

      // 2. Fault-tolerant fallback to default LLM when decision model fails
      failDecision = true;
      await learnStore.appendFeedback({
        projectId: pid,
        sessionId: 'ses-1',
        causeId: 'c0123456789abcde1',
        kind: 'gap',
        reason: 'not-code',
        note: 'another scratch',
        at: Date.now(),
      });
      reminderLog.push({
        id: 'r3',
        causeId: 'c0123456789abcde1',
        projectId: pid,
        sessionId: 'ses-1',
        kind: 'gap',
        key: 'artifacts/a.bin',
        wrong: true,
        at: Date.now(),
        params: { files: ['artifacts/a.bin'] },
      });

      const r2 = await runner.runNow({ projectId: pid, trigger: 'manual', force: true });
      assert.equal(r2.status, 'ok');
      assert.equal(r2.fallbackUsed, true);
      assert.equal(r2.engine, 'default');
      assert.ok(defaultLlmCalls >= 1, 'fell back to default LLM');

      // 3. RPC endpoints: detectLearnModels + testDecisionModel + assistDecisionModelSetup
      let assistCalled = 0;
      const endpoints = createEngineEndpoints({
        ctx: {},
        store: {},
        index,
        outputs: {},
        coldlog: {},
        projects,
        hub: { markDirty() {}, flushNow() {} },
        presence: {},
        refreshNow: async () => {},
        getSettings: () => resolveSettings({ learnEnabled: true, learnModelMode: 'auto' }),
        learnRunner: runner,
        learnStore,
        rulesStore,
        dispatch: {
          triggerDecisionSetupSession: async (_ctx, opts) => {
            assistCalled += 1;
            return { sessionId: `ses-setup-${opts.lang}`, renamed: true };
          },
        },
        redact: (x) => x,
        redactBlock: (x) => ({ content: x, bytes: x.length, truncated: false }),
        effectiveState: () => 'idle',
      });

      const det = await endpoints.detectLearnModels({});
      assert.equal(det.modelEnv.envState, 'detected');
      assert.equal(det.modelEnv.detectedDecision.model, 'decision-1');

      const assist = await endpoints.assistDecisionModelSetup({ locale: 'zh' });
      assert.equal(assistCalled, 1);
      assert.equal(assist.sessionId, 'ses-setup-zh');

      const promptZh = buildDecisionSetupPrompt('zh');
      const promptEn = buildDecisionSetupPrompt('en');
      assert.ok(promptZh.includes('绝不读取') && promptEn.includes('NEVER read'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exposes 3-state settings card markers and client API helpers', async () => {
    const pageSrc = await readFile(join(ROOT, 'src', 'settings-page.js'), 'utf8');
    for (const marker of [
      'data-slate-learn-model-box',
      'data-slate-learn-rec-banner',
      'data-slate-learn-model-cards',
      'data-slate-learn-ask-dsh',
      'data-slate-learn-manual-toggle',
      'data-slate-learn-manual-form',
      'data-slate-learn-manual-test',
      'data-slate-learn-manual-save',
      'data-slate-learn-rescan',
      'data-slate-learn-forced-warn',
      'data-slate-learn-conf',
    ]) {
      assert.ok(pageSrc.includes(marker), `settings-page.js missing ${marker}`);
    }

    const clientSrc = await readFile(join(ROOT, 'src', 'client.js'), 'utf8');
    for (const fn of ['detectLearnModels', 'testDecisionModel', 'assistDecisionModelSetup']) {
      assert.ok(clientSrc.includes(`${fn}:`), `client.js missing ${fn}`);
    }
  });
});
