import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_SETTINGS,
  LEGACY_BOARD_KEYS,
  LEGACY_LEARN_KEYS,
  SETTINGS_KEYS,
  resolveSettings,
  sanitizeDecisionBaseUrl,
  settingsLegacyDropOps,
  settingsResetOps,
  snapshotSettings,
} from '../src/settings.js';
import {
  completeWithDecisionModel,
  createDecisionModelService,
  detectDecisionModels,
  extractLogprobDistribution,
  inspectDefaultModelReasoning,
  inspectLearnModelEnvironment,
  isDecisionModelDescriptor,
  isDisableReasoningEffort,
  parseDecisionResult,
  resolveDecisionApiKey,
  resolveRuleLearningTarget,
  testDecisionEndpoint,
} from '../src/learn/llm.js';
import {
  isLikelyEmbeddingModel,
  listEndpointChatModels,
  localServiceCandidates,
  probeCandidatesFromEnv,
  probeLocalDecisionServices,
} from '../src/learn/local-probe.js';

describe('决策模型 settings & sanitization', () => {
  it('keeps the custom decision model, never leaks the raw apiKey into snapshotSettings', () => {
    const resolved = resolveSettings({
      learnDecisionBaseUrl: 'https://user:pw@api.example.com/v1/?token=abc#frag',
      learnDecisionModel: 'decision-1',
      learnDecisionApiKey: 'sk-test-never-expose-value',
    });
    assert.equal(resolved.learnDecisionModel, 'decision-1');

    const snap = snapshotSettings(resolved);
    assert.equal(snap.decisionModel.customBaseUrl, 'https://api.example.com/v1');
    assert.equal(snap.decisionModel.customModel, 'decision-1');
    assert.equal(snap.decisionModel.customHasApiKey, true);
    assert.equal(JSON.stringify(snap).includes('sk-test-never-expose-value'), false);
    assert.equal(JSON.stringify(snap).includes('pw@'), false);

    assert.equal(sanitizeDecisionBaseUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeDecisionBaseUrl('https://api.example.com/v1/'), 'https://api.example.com/v1');
  });

  it('ignores stored keys of the removed 规则学习 card on read and unsets them on save', () => {
    const legacy = {
      learnEnabled: true,
      learnModelMode: 'default',
      learnFrequency: 'daily',
      learnOnSessionEnd: true,
      learnDisableApplied: true,
      learnRunInputCap: 9000,
      learnRunOutputCap: 900,
      learnMonthlyCap: 90000,
    };
    assert.deepEqual(Object.keys(legacy).sort(), [...LEGACY_LEARN_KEYS].sort());
    const resolved = resolveSettings({ ...legacy, offerSaveToMemory: false });
    for (const key of LEGACY_LEARN_KEYS) assert.equal(key in resolved, false, key);
    assert.equal(resolved.offerSaveToMemory, false);
    assert.deepEqual(resolveSettings(legacy), resolveSettings({}));
    const drop = settingsLegacyDropOps({ ...DEFAULT_SETTINGS, ...legacy });
    const reset = settingsResetOps();
    for (const key of LEGACY_LEARN_KEYS) {
      assert.ok(drop.some((op) => op.op === 'unset' && op.path.join('.') === key), `drop ${key}`);
      assert.ok(reset.some((op) => op.op === 'unset' && op.path.join('.') === key), `reset ${key}`);
    }
    assert.deepEqual(settingsLegacyDropOps({ dockEnabled: true, offerSaveToMemory: false }), []);
  });

  it('ignores stored keys of the removed 项目板 / 刷新 cards: fixed internal values, unset on save', () => {
    const stored = { refreshSeconds: 10, recentDoneHours: 72, awaySummary: false, dockDetails: true };
    assert.deepEqual([...LEGACY_BOARD_KEYS].sort(), ['awaySummary', 'recentDoneHours', 'refreshSeconds']);
    let resolved;
    assert.doesNotThrow(() => { resolved = resolveSettings(stored); });
    assert.equal(resolved.refreshSeconds, DEFAULT_SETTINGS.refreshSeconds);
    assert.equal(resolved.recentDoneHours, DEFAULT_SETTINGS.recentDoneHours);
    assert.equal(resolved.awaySummary, DEFAULT_SETTINGS.awaySummary);
    assert.equal(resolved.dockDetails, true, 'kept settings still resolve');
    assert.doesNotThrow(() => resolveSettings({ refreshSeconds: 'x', recentDoneHours: -1, awaySummary: 'no' }), 'odd old values do not throw');
    const drop = settingsLegacyDropOps(stored).map((op) => op.path.join('.')).sort();
    assert.deepEqual(drop, ['awaySummary', 'recentDoneHours', 'refreshSeconds']);
    const reset = settingsResetOps().map((op) => op.path.join('.'));
    for (const key of LEGACY_BOARD_KEYS) assert.ok(reset.includes(key), `reset ${key}`);
    for (const key of LEGACY_BOARD_KEYS) assert.equal(SETTINGS_KEYS.includes(key), false, `no setting for ${key}`);
  });

  it('picks custom → host decision → host default (resolveRuleLearningTarget)', () => {
    const llm = { stream() {}, listModels: () => [{ provider: 'p', id: 'decision-1' }, { provider: 'p', id: 'chat' }] };
    const agentDefaultModel = { currentSelection: () => ({ provider: 'p', model: 'chat' }) };
    const custom = { learnDecisionBaseUrl: 'https://api.example.com/v1', learnDecisionModel: 'm', learnDecisionApiKey: 'k', learnDecisionEnabled: true };
    assert.equal(resolveRuleLearningTarget({ llm, agentDefaultModel }, custom, {}).kind, 'custom');
    assert.deepEqual(resolveRuleLearningTarget({ llm, agentDefaultModel }, {}, {}), { kind: 'host', provider: 'p', model: 'decision-1' });
    const plain = { stream() {}, listModels: () => [{ provider: 'p', id: 'chat' }] };
    assert.equal(resolveRuleLearningTarget({ llm: plain, agentDefaultModel }, {}, {}).kind, 'default');
    assert.equal(resolveRuleLearningTarget({}, {}, {}), null);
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
      {},
    );
    assert.equal(env1.envState, 'detected');
    assert.equal(env1.activeSource, 'host-decision');
    assert.equal(env1.activeModel.model, 'decision-1');

    // 2. None (standard default model)
    const env2 = inspectLearnModelEnvironment(
      {
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
        llm: { listModels: () => [{ provider: 'p', id: 'chat' }] },
      },
      {},
    );
    assert.equal(env2.envState, 'none');
    assert.equal(env2.activeSource, 'host-default');

    // 3. Forced thinking
    const env3 = inspectLearnModelEnvironment(
      {
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'reasoner' }) },
        llm: { listModels: () => [{ provider: 'p', id: 'reasoner', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }] },
      },
      {},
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
  });
});


describe('决策模型 test connection: which key is sent', () => {
  const saved = { learnDecisionBaseUrl: 'https://old.example.com/v1', learnDecisionModel: 'decision-1', learnDecisionApiKey: 'saved-key-example' };
  const run = async (payload) => {
    const sent = [];
    const service = createDecisionModelService({
      getSettings: () => saved,
      env: {},
      fetchImpl: async (url, init) => {
        sent.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') });
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"choice":"doc","confidence":0.9}' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    const res = await service.testDecisionModel(payload);
    return { res, sent };
  };

  it('a cleared key is no key: the saved one is not sent, to a new address or the old one', async () => {
    for (const baseUrl of ['https://new.example.com/v1', saved.learnDecisionBaseUrl]) {
      const { res, sent } = await run({ baseUrl, model: 'm', apiKey: '' });
      assert.equal(res.ok, true);
      assert.ok(sent.length > 0);
      assert.ok(sent.every((r) => r.url.startsWith(baseUrl) && r.auth === null), JSON.stringify(sent));
    }
  });

  it('a key left out of the request falls back to the saved one only for the saved address', async () => {
    assert.ok((await run({ baseUrl: 'https://new.example.com/v1', model: 'm' })).sent.every((r) => r.auth === null));
    assert.ok((await run({})).sent.every((r) => r.auth === 'Bearer saved-key-example'));
  });
});

describe('custom decision pause & learnDecisionEnabled', () => {
  const servicesWithHost = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
    llm: { stream() {}, listModels: () => [{ provider: 'p', id: 'decision-1' }, { provider: 'p', id: 'chat' }] },
  };
  const servicesDefaultOnly = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
    llm: { stream() {}, listModels: () => [{ provider: 'p', id: 'chat' }] },
  };

  it('pauses legacy 0.3.1 configs (learnModelMode: auto or learnEnabled: false + custom URL/model) and skips custom-decision', () => {
    for (const legacy of [
      { learnModelMode: 'auto', learnDecisionBaseUrl: 'https://api.example.com/v1', learnDecisionModel: 'custom-m' },
      { learnEnabled: false, learnDecisionBaseUrl: 'https://api.example.com/v1', learnDecisionModel: 'custom-m' },
    ]) {
      const resolved = resolveSettings(legacy);
      assert.equal('learnDecisionEnabled' in resolved, false);
      assert.equal(snapshotSettings(resolved).decisionModel.customPaused, true);
      const env = inspectLearnModelEnvironment(servicesWithHost, resolved);
      assert.equal(env.customDecision.configured, true);
      assert.equal(env.customDecision.paused, true);
      assert.equal(env.mode, 'auto');
      assert.equal(env.activeSource, 'host-decision');
      assert.equal(resolveRuleLearningTarget(servicesWithHost, resolved).kind, 'host');
    }
  });

  it('pauses 0.3.2-0.3.5 custom URL/model configs missing learnDecisionEnabled and falls back to host decision or default', () => {
    const resolved = resolveSettings({
      learnDecisionBaseUrl: 'https://api.example.com/v1',
      learnDecisionModel: 'custom-m',
      learnDecisionApiKey: 'k',
    });
    assert.equal(snapshotSettings(resolved).decisionModel.customPaused, true);
    const envHost = inspectLearnModelEnvironment(servicesWithHost, resolved);
    assert.equal(envHost.customDecision.paused, true);
    assert.equal(envHost.activeSource, 'host-decision');
    const envDefault = inspectLearnModelEnvironment(servicesDefaultOnly, resolved);
    assert.equal(envDefault.customDecision.paused, true);
    assert.equal(envDefault.mode, 'auto');
    assert.equal(envDefault.activeSource, 'host-default');
    assert.equal(resolveRuleLearningTarget(servicesDefaultOnly, resolved).kind, 'default');
  });

  it('activates custom-decision when learnDecisionEnabled is true and unsets it on reset', () => {
    const resolved = resolveSettings({
      learnDecisionBaseUrl: 'https://api.example.com/v1',
      learnDecisionModel: 'custom-m',
      learnDecisionApiKey: 'k',
      learnDecisionEnabled: true,
    });
    assert.equal(resolved.learnDecisionEnabled, true);
    assert.equal(snapshotSettings(resolved).decisionModel.customPaused, false);
    const env = inspectLearnModelEnvironment(servicesWithHost, resolved);
    assert.equal(env.customDecision.paused, false);
    assert.equal(env.mode, 'custom');
    assert.equal(env.activeSource, 'custom-decision');
    assert.equal(resolveRuleLearningTarget(servicesWithHost, resolved).kind, 'custom');
    assert.ok(settingsResetOps().some((op) => op.op === 'unset' && op.path.join('.') === 'learnDecisionEnabled'));
  });
});

describe('local-probe: localServiceCandidates, env overrides, probeLocalDecisionServices & listEndpointChatModels', () => {
  it('differentiates macOS (with oMLX 8000) vs Linux candidates and uses /api/tags probe with /v1 baseUrl for Ollama', () => {
    const mac = localServiceCandidates('darwin');
    assert.deepEqual(mac.map((c) => [c.id, c.port, c.baseUrl, c.probeUrl]), [
      ['ollama', 11434, 'http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/api/tags'],
      ['ollama-15434', 15434, 'http://127.0.0.1:15434/v1', 'http://127.0.0.1:15434/api/tags'],
      ['lmstudio', 1234, 'http://127.0.0.1:1234/v1', 'http://127.0.0.1:1234/v1/models'],
      ['omlx', 8000, 'http://127.0.0.1:8000/v1', 'http://127.0.0.1:8000/v1/models'],
    ]);
    const linux = localServiceCandidates('linux');
    assert.equal(linux.some((c) => c.port === 8000 || c.kind === 'omlx'), false);
    assert.equal(linux.length, 3);
  });

  it('validates DSH_SLATE_PROBE_CANDIDATES strictly (loopback plain http only, no credentials/query/hash/extra paths)', () => {
    const { candidates, rejected } = probeCandidatesFromEnv([
      'openai=http://127.0.0.1:49152/v1',
      'ollama=http://localhost:49153',
      'bad=http://127.0.0.1:49154',
      'openai=https://127.0.0.1:49155/v1',
      'openai=http://192.168.1.2:49156/v1',
      'openai=http://user:pass@127.0.0.1:49157/v1',
      'openai=http://127.0.0.1:49158/v1?x=1',
      'openai=http://127.0.0.1:49159/v1#frag',
      'openai=http://127.0.0.1:49160/other',
      'openai=http://127.0.0.1/v1',
    ].join(', '));
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].baseUrl, 'http://127.0.0.1:49152/v1');
    assert.equal(candidates[0].probeUrl, 'http://127.0.0.1:49152/v1/models');
    assert.equal(candidates[1].baseUrl, 'http://localhost:49153/v1');
    assert.equal(candidates[1].probeUrl, 'http://localhost:49153/api/tags');
    assert.equal(rejected.length, 8);
  });

  it('probes Ollama /api/tags and OpenAI /v1/models, filters embedding models, detects 401/403 needsKey, and handles timeout/refusal', async () => {
    assert.equal(isLikelyEmbeddingModel('bge-m3'), true);
    assert.equal(isLikelyEmbeddingModel('nomic-embed-text'), true);
    assert.equal(isLikelyEmbeddingModel('e5-large-v2'), true);
    assert.equal(isLikelyEmbeddingModel('qwen3:8b'), false);

    const seenInits = [];
    const fetchImpl = async (url, init) => {
      seenInits.push({ url: String(url), redirect: init?.redirect, hasSignal: Boolean(init?.signal) });
      if (String(url) === 'http://127.0.0.1:11434/api/tags') {
        return new Response(JSON.stringify({
          models: [
            { name: 'qwen2.5:7b' },
            { model: 'bge-m3:latest' },
            { name: 'llama3.2:3b' },
            { name: 'nomic-embed-text' },
          ],
        }), { status: 200, headers: { 'content-type': 'application/json', 'x-secret': 'never-leak' } });
      }
      if (String(url) === 'http://127.0.0.1:15434/api/tags') {
        const err = new Error('connect ECONNREFUSED');
        err.code = 'ECONNREFUSED';
        throw err;
      }
      if (String(url) === 'http://127.0.0.1:1234/v1/models') {
        return new Response(JSON.stringify({
          data: [
            { id: 'local-chat-7b' },
            { id: 'text-embedding-gte-large' },
            { id: 'mxbai-embed-large' },
          ],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (String(url) === 'http://127.0.0.1:8000/v1/models') {
        return new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'www-authenticate': 'Bearer secret-realm' },
        });
      }
      throw new Error('timeout');
    };

    const res = await probeLocalDecisionServices({ platform: 'darwin', fetchImpl, env: {} });
    assert.equal(seenInits.every((item) => item.redirect === 'error' && item.hasSignal), true);
    assert.equal(res.length, 4);

    const ollama = res.find((s) => s.id === 'ollama');
    assert.deepEqual(ollama, {
      id: 'ollama',
      kind: 'ollama',
      label: 'Ollama',
      port: 11434,
      baseUrl: 'http://127.0.0.1:11434/v1',
      ok: true,
      running: true,
      needsKey: false,
      models: ['qwen2.5:7b', 'llama3.2:3b'],
    });

    const ollamaAlt = res.find((s) => s.id === 'ollama-15434');
    assert.equal(ollamaAlt.ok, false);
    assert.equal(ollamaAlt.running, false);
    assert.equal(ollamaAlt.needsKey, false);

    const lm = res.find((s) => s.id === 'lmstudio');
    assert.equal(lm.ok, true);
    assert.deepEqual(lm.models, ['local-chat-7b']);

    const omlx = res.find((s) => s.id === 'omlx');
    assert.equal(omlx.ok, false);
    assert.equal(omlx.running, true);
    assert.equal(omlx.needsKey, true);
    assert.equal(JSON.stringify(res).includes('never-leak'), false);
    assert.equal(JSON.stringify(res).includes('secret-realm'), false);
  });

  it('caps models per probed service at 100 and respects DSH_SLATE_NO_DEFAULT_PROBE', async () => {
    const visited = [];
    const many = Array.from({ length: 120 }, (_, i) => ({ id: `chat-model-${i}` }));
    const fetchImpl = async (url) => {
      visited.push(String(url));
      return new Response(JSON.stringify({ data: [{ id: 'bge-small' }, ...many] }), { status: 200 });
    };
    const res = await probeLocalDecisionServices({
      platform: 'darwin',
      fetchImpl,
      env: {
        DSH_SLATE_NO_DEFAULT_PROBE: '1',
        DSH_SLATE_PROBE_CANDIDATES: 'openai=http://127.0.0.1:51234/v1',
      },
    });
    assert.deepEqual(visited, ['http://127.0.0.1:51234/v1/models']);
    assert.equal(res.length, 1);
    assert.equal(res[0].ok, true);
    assert.equal(res[0].models.length, 100);
    assert.equal(res[0].models[0], 'chat-model-0');
  });

  it('listEndpointChatModels enforces HTTPS/loopback, sends auth, filters embeddings, and supports Ollama /api/tags fallback with /v1 hint', async () => {
    let called = 0;
    const insecure = await listEndpointChatModels({
      baseUrl: 'http://remote.example.com/v1',
      fetchImpl: async () => {
        called += 1;
        return new Response('{}');
      },
    });
    assert.equal(insecure.ok, false);
    assert.equal(insecure.errorCode, 'INSECURE_URL');
    assert.equal(called, 0);

    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url: String(url), auth: init?.headers?.authorization, redirect: init?.redirect });
      if (String(url) === 'https://api.example.com/v1/models') {
        return new Response(JSON.stringify({
          data: [{ id: 'decision-fast' }, { id: 'jina-embeddings-v3' }, { id: 'chat-mini' }],
        }), { status: 200 });
      }
      if (String(url) === 'http://127.0.0.1:11434/api/tags') {
        return new Response(JSON.stringify({
          models: [{ name: 'qwen2.5:7b' }, { name: 'snowflake-arctic-embed' }],
        }), { status: 200 });
      }
      return new Response('nope', { status: 403 });
    };

    const cloud = await listEndpointChatModels({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'DECISION_LIST_KEY',
      env: { DECISION_LIST_KEY: 'tok-list-secret' },
      fetchImpl,
    });
    assert.equal(cloud.ok, true);
    assert.deepEqual(cloud.models, ['decision-fast', 'chat-mini']);
    assert.equal(requests[0].auth, 'Bearer tok-list-secret');
    assert.equal(requests[0].redirect, 'error');

    const ollamaRoot = await listEndpointChatModels({
      baseUrl: 'http://127.0.0.1:11434',
      fetchImpl,
    });
    assert.equal(ollamaRoot.ok, true);
    assert.deepEqual(ollamaRoot.models, ['qwen2.5:7b']);
    assert.equal(ollamaRoot.suggestedBaseUrl, 'http://127.0.0.1:11434/v1');
  });

  it('zero startup/idle probe: createDecisionModelService keeps localServices=[] until refreshModelEnv({ probeLocal: true })', async () => {
    let probeCalls = 0;
    const saved = { learnDecisionBaseUrl: 'https://saved.example.com/v1', learnDecisionApiKey: 'saved-secret' };
    const authSeen = [];
    const fetchImpl = async (url, init) => {
      if (String(url).includes('/models') && String(url).startsWith('http://127.0.0.1:')) {
        probeCalls += 1;
        return new Response(JSON.stringify({ data: [{ id: 'mock-local-chat' }] }), { status: 200 });
      }
      authSeen.push({ url: String(url), auth: init?.headers?.authorization ?? null });
      return new Response(JSON.stringify({ data: [{ id: 'remote-chat' }] }), { status: 200 });
    };
    const svc = createDecisionModelService({
      services: {
        llm: { stream() {}, listModels: () => [{ provider: 'p', id: 'chat' }] },
        agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'chat' }) },
      },
      getSettings: () => saved,
      env: { DSH_SLATE_NO_DEFAULT_PROBE: '1', DSH_SLATE_PROBE_CANDIDATES: 'openai=http://127.0.0.1:51235/v1' },
      fetchImpl,
    });

    assert.deepEqual(svc.getModelEnv().localServices, []);
    const noProbe = await svc.refreshModelEnv();
    assert.equal(probeCalls, 0);
    assert.deepEqual(noProbe.localServices, []);

    const probed = await svc.refreshModelEnv({ probeLocal: true });
    assert.equal(probeCalls, 1);
    assert.equal(probed.localServices.length, 1);
    assert.deepEqual(probed.localServices[0].models, ['mock-local-chat']);
    assert.deepEqual(svc.getModelEnv().localServices[0].models, ['mock-local-chat']);

    await svc.listDecisionModels({});
    await svc.listDecisionModels({ baseUrl: 'https://other.example.com/v1' });
    await svc.listDecisionModels({ baseUrl: saved.learnDecisionBaseUrl, apiKey: '' });
    assert.deepEqual(authSeen, [
      { url: 'https://saved.example.com/v1/models', auth: 'Bearer saved-secret' },
      { url: 'https://other.example.com/v1/models', auth: null },
      { url: 'https://saved.example.com/v1/models', auth: null },
    ]);
  });
});

describe('learnDecisionHostModel priority, routing & settings', () => {
  it('resolves priority custom-decision > selected-host > host-decision > host-default and exposes registeredModels', async () => {
    const streamCalls = [];
    const llm = {
      listProviders: () => [
        {
          id: 'deepseek',
          models: [
            { id: 'deepseek-chat', name: 'DeepSeek Chat' },
            { id: 'deepseek-decision', name: 'DeepSeek Decision' },
          ],
        },
        {
          id: 'local',
          models: [{ id: 'qwen-fast', name: 'Qwen Fast' }],
        },
      ],
      async *stream(opts) {
        streamCalls.push(opts);
        yield { type: 'text-delta', text: '{"ok":true}' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const agentDefaultModel = { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) };
    const services = { llm, agentDefaultModel };

    const envSelected = inspectLearnModelEnvironment(services, { learnDecisionHostModel: 'local::qwen-fast' });
    assert.equal(envSelected.activeSource, 'selected-host');
    assert.deepEqual(envSelected.selectedHostModel, {
      provider: 'local',
      model: 'qwen-fast',
      name: 'Qwen Fast',
      value: 'local::qwen-fast',
    });
    assert.equal(envSelected.registeredModels.length, 3);
    assert.deepEqual(resolveRuleLearningTarget(services, { learnDecisionHostModel: 'local::qwen-fast' }), {
      kind: 'selected-host',
      provider: 'local',
      model: 'qwen-fast',
    });

    // Custom enabled wins over selected-host
    const customWins = inspectLearnModelEnvironment(services, {
      learnDecisionHostModel: 'local::qwen-fast',
      learnDecisionBaseUrl: 'https://api.example.com/v1',
      learnDecisionModel: 'custom-cls',
      learnDecisionEnabled: true,
    });
    assert.equal(customWins.activeSource, 'custom-decision');

    // Missing/unknown registered model falls back to host-decision
    const missingHost = inspectLearnModelEnvironment(services, { learnDecisionHostModel: 'removed::gone' });
    assert.equal(missingHost.selectedHostModel, null);
    assert.equal(missingHost.activeSource, 'host-decision');

    // completeWithDecisionModel routes selected-host through completeLearningJson with selection
    const ctx = {
      get(name) {
        if (name === 'llm') return llm;
        if (name === 'agentDefaultModel') return agentDefaultModel;
        return null;
      },
    };
    const result = await completeWithDecisionModel({
      ctx,
      settings: { learnDecisionHostModel: 'local::qwen-fast' },
      prompt: 'test',
    });
    assert.deepEqual(result.json, { ok: true });
    assert.equal(streamCalls.length, 1);
    assert.equal(streamCalls[0].provider, 'local');
    assert.equal(streamCalls[0].model, 'qwen-fast');
    assert.equal('sessionId' in streamCalls[0], false);

    // Settings resolve & reset
    assert.equal('learnDecisionHostModel' in DEFAULT_SETTINGS, false);
    assert.equal(resolveSettings({ learnDecisionHostModel: '  local::qwen-fast  ' }).learnDecisionHostModel, 'local::qwen-fast');
    assert.ok(settingsResetOps().some((op) => op.op === 'unset' && op.path[0] === 'learnDecisionHostModel'));
  });
});
