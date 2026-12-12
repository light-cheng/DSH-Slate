/**
 * Optional out-of-session rule-learning runner (SPEC 0.2.x FR-37, AC-46..AC-49, §6 M4–M7).
 *
 * - Strictly opt-in (`learnEnabled: false` by default → 0 LLM calls).
 * - Never calls `ctx.llm` or `.stream(` directly (X22); all LLM calls go through
 *   `completeLearningJson` in `./llm.js` with `purpose: 'dsh-slate/rule-learning'` and no `sessionId`.
 * - Persists exclusively through `learnStore` (`v3/learn/`) and `rulesStore` (`v3/rules/`) (X23).
 * - Cross-process mutual exclusion via `learnStore.withRunLock`.
 * - Enforces per-run input/output token caps, monthly token cap, per-batch watermark advancement,
 *   and 1-hour failure backoff.
 */

import { randomUUID } from 'node:crypto';
import { searchMem0Recall } from '../interop.js';
import { learnedRuleId, ruleDedupeKey, validateRule } from '../rules/schema.js';
import { buildLearningPrompt, extractAnchors } from './extract.js';
import {
  classifyProjectWithDecisionModel,
  routeDecisionCandidate,
} from './decision.js';
import {
  completeLearningJson,
  defaultModel,
  inspectLearnModelEnvironment,
  listRegisteredModelCatalog,
  refreshRegisteredModels,
  testDecisionEndpoint,
  totalInputTokens,
} from './llm.js';
import {
  candidateDedupeKey,
  dedupeSubsumedCandidates,
  evaluateCandidate,
  isBuiltinRedundantCandidate,
  ruleSubsumes,
  validateModelOutput,
} from './replay.js';

export const MAX_ANCHORS_PER_BATCH = 5;
export const MAX_BATCHES_PER_RUN = 5;
export const MIN_BATCH_OUTPUT_BUDGET = 4000;
export const IDLE_MIN_MS = 5 * 60 * 1000;
export const FAILURE_BACKOFF_MS = 60 * 60 * 1000;
export const FREQUENCY_INTERVAL_MS = Object.freeze({
  daily: 24 * 60 * 60 * 1000,
  '3days': 3 * 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
});

const COLD_READ_MAX_BYTES = 512 * 1024;
const UNASSIGNED_ID = 'unassigned';

function monthKey(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function normalizeReminderForReplay(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const at = typeof entry.at === 'number'
    ? entry.at
    : (typeof entry.at === 'string' ? (Date.parse(entry.at) || 0) : 0);
  return {
    ...entry,
    at,
    key: typeof entry.key === 'string' && entry.key ? entry.key : (typeof entry.causeKey === 'string' ? entry.causeKey : ''),
  };
}

function normalizeMatchForRule(type, match) {
  if (!match || typeof match !== 'object') return match;
  if (type === 'verifyCommand' && typeof match.args === 'string') {
    const args = match.args.trim().split(/\s+/).filter(Boolean);
    return { ...match, ...(args.length ? { args } : {}) };
  }
  return match;
}

function buildRuleFromCandidate(candidate, runId) {
  const match = normalizeMatchForRule(candidate.type, candidate.match);
  const evidence = (Array.isArray(candidate.evidence) ? candidate.evidence : [])
    .slice(0, 5)
    .map((e) => ({
      ...(e.kind ? { kind: String(e.kind) } : {}),
      ...(e.quote ? { quote: String(e.quote).slice(0, 200) } : {}),
    }));
  const base = {
    enabled: true,
    type: candidate.type,
    match,
    effect: candidate.effect,
    source: {
      kind: 'learned',
      ...(runId ? { runId: String(runId) } : {}),
      ...(candidate.reason ? { reason: String(candidate.reason).slice(0, 200) } : {}),
    },
    ...(evidence.length ? { evidence } : {}),
    ...(candidate.reason ? { note: String(candidate.reason).slice(0, 200) } : {}),
  };
  return { id: learnedRuleId(base), ...base };
}

function detectToolchainFromSessions(sessions, reminderLog) {
  const found = new Set();
  const inspect = (cmd) => {
    const s = String(cmd || '').toLowerCase();
    if (!s) return;
    if (/\b(?:npm|pnpm|yarn|bun|vitest|jest|tsc|node)\b/.test(s)) found.add('node');
    if (/\b(?:pytest|python|python3|ruff|mypy|py_compile)\b/.test(s)) found.add('python');
    if (/\b(?:cargo|rustc|clippy)\b/.test(s)) found.add('rust');
    if (/\b(?:go\s+test|go\s+build|golangci-lint)\b/.test(s)) found.add('go');
  };
  for (const s of sessions) {
    for (const e of s.evidence || []) inspect(e.command);
  }
  for (const r of reminderLog) {
    inspect(r.params?.cmd || r.params?.runner || r.causeKey || r.key);
  }
  return [...found];
}

function collectUserRuleKeys(rules) {
  const keys = new Set();
  for (const r of rules || []) {
    if (!r || r.enabled === false || r.source?.kind === 'learned') continue;
    if (r.id) keys.add(r.id);
    const rk = ruleDedupeKey(r);
    if (rk) keys.add(rk);
    const ck = candidateDedupeKey(r);
    if (ck) keys.add(ck);
    if (r.type === 'pathClass' && Array.isArray(r.match?.glob)) {
      for (const g of r.match.glob) keys.add(`pathClass:${String(g).trim()}`);
    }
  }
  return keys;
}

/**
 * Create the out-of-session learning runner.
 * @param {{
 *   ctx?: object,
 *   learnStore: ReturnType<import('./store.js').createLearnStore>,
 *   rulesStore: ReturnType<import('../rules/store.js').createRulesStore>,
 *   ruleCompiler: ReturnType<import('../rules/compiler.js').createRuleCompiler>,
 *   index: { values: () => Iterable<object>, get?: (id: string) => object | undefined },
 *   projects: Map<string, object>,
 *   reminders?: { rawProjectLog?: (pid: string, limit?: number) => object[], projectLog?: (pid: string, limit?: number) => object[] },
 *   coldlog?: { available?: boolean, readTail?: Function },
 *   getSettings: () => object,
 *   projectRootsOf?: (projectId: string) => string[],
 *   projectModeOf?: (projectId: string) => 'code' | 'general',
 *   detectedModeOf?: (projectId: string) => 'code' | 'general',
 *   llmServices?: object | (() => object),
 *   now?: () => number,
 *   onChange?: () => void,
 * }} deps
 */
export function createLearnRunner(deps) {
  const {
    ctx,
    learnStore,
    rulesStore,
    ruleCompiler,
    index,
    projects,
    reminders,
    coldlog,
    getSettings,
  } = deps;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const onChange = typeof deps.onChange === 'function' ? deps.onChange : () => {};
  const projectRootsOf = typeof deps.projectRootsOf === 'function' ? deps.projectRootsOf : () => [];
  const projectModeOf = typeof deps.projectModeOf === 'function' ? deps.projectModeOf : () => 'code';
  const detectedModeOf = typeof deps.detectedModeOf === 'function' ? deps.detectedModeOf : () => 'code';

  let running = false;
  const cached = {
    lastRun: null,
    month: '',
    monthTokens: 0,
    appliedCount: 0,
    suggestionCount: 0,
    watchingCount: 0,
    bugCount: 0,
    suggestionsByProject: new Map(),
  };

  function resolveLlmServices() {
    if (typeof deps.llmServices === 'function') {
      try {
        return deps.llmServices() || {};
      } catch {
        return {};
      }
    }
    if (deps.llmServices && typeof deps.llmServices === 'object') {
      return deps.llmServices;
    }
    let llm;
    let agentDefaultModel;
    try {
      llm = ctx?.get?.('llm');
    } catch {
      llm = undefined;
    }
    try {
      agentDefaultModel = ctx?.get?.('agentDefaultModel');
    } catch {
      agentDefaultModel = undefined;
    }
    return { llm, agentDefaultModel };
  }

  function currentModel() {
    const svc = resolveLlmServices();
    const env = inspectLearnModelEnvironment(svc, getSettings?.() || {}, deps.env);
    if (env.activeModel) return { provider: env.activeModel.provider, model: env.activeModel.model };
    return defaultModel(svc?.agentDefaultModel);
  }

  function getModelEnv() {
    const svc = resolveLlmServices();
    return inspectLearnModelEnvironment(svc, getSettings?.() || {}, deps.env);
  }

  async function testDecisionModel(config = {}) {
    const settings = getSettings?.() || {};
    const merged = {
      baseUrl: typeof config.baseUrl === 'string' && config.baseUrl.trim() ? config.baseUrl.trim() : settings.learnDecisionBaseUrl,
      model: typeof config.model === 'string' && config.model.trim() ? config.model.trim() : settings.learnDecisionModel,
      apiKey: typeof config.apiKey === 'string' && config.apiKey.trim() ? config.apiKey.trim() : settings.learnDecisionApiKey,
    };
    return testDecisionEndpoint(merged, { env: deps.env, fetchImpl: deps.fetchImpl });
  }

  async function refreshModelEnv() {
    const svc = resolveLlmServices();
    await refreshRegisteredModels(svc?.llm);
    return inspectLearnModelEnvironment(svc, getSettings?.() || {}, deps.env);
  }

  async function listModelCatalog() {
    const svc = resolveLlmServices();
    return listRegisteredModelCatalog(svc);
  }

  function hasLlm() {
    const svc = resolveLlmServices();
    const env = inspectLearnModelEnvironment(svc, getSettings?.() || {}, deps.env);
    if (env.activeSource === 'custom-decision') return true;
    return Boolean(svc?.llm && typeof svc.llm.stream === 'function' && (env.activeModel || defaultModel(svc?.agentDefaultModel)));
  }

  async function refreshCache() {
    try {
      const svc = resolveLlmServices();
      await refreshRegisteredModels(svc?.llm).catch(() => {});
      const [state, runs, candidates, bugs] = await Promise.all([
        learnStore.readState(),
        learnStore.readRuns(5),
        learnStore.readCandidates(),
        learnStore.readBugs(100),
      ]);
      const curMonth = monthKey(now());
      cached.month = curMonth;
      cached.monthTokens = state.usage?.month === curMonth ? (Number(state.usage.totalTokens) || 0) : 0;

      const latest = runs.length ? runs[runs.length - 1] : null;
      cached.lastRun = latest
        ? {
            runId: latest.runId || '',
            at: typeof latest.at === 'number' ? new Date(latest.at).toISOString() : (latest.at || null),
            status: latest.status || 'ok',
            applied: Number(latest.applied) || 0,
            suggestions: Number(latest.suggestions) || 0,
            watching: Number(latest.watching) || 0,
            inputTokens: Number(latest.inputTokens) || 0,
            outputTokens: Number(latest.outputTokens) || 0,
            batchesDone: Number(latest.batchesDone) || 0,
            ...(latest.engine ? { engine: String(latest.engine) } : {}),
            ...(Number.isFinite(Number(latest.durationMs)) ? { durationMs: Number(latest.durationMs) } : {}),
            ...(Number.isFinite(Number(latest.classifications)) ? { classifications: Number(latest.classifications) } : {}),
            ...(latest.fallbackUsed === true ? { fallbackUsed: true } : {}),
            ...(latest.fallbackReason ? { fallbackReason: String(latest.fallbackReason) } : {}),
            ...(latest.errorCode ? { errorCode: String(latest.errorCode) } : {}),
            ...(latest.error ? { error: String(latest.error) } : {}),
          }
        : null;

      let suggestionCount = 0;
      let watchingCount = 0;
      const byProject = new Map();
      for (const c of candidates) {
        if (c.status === 'suggestion') {
          suggestionCount += 1;
          if (c.projectId) byProject.set(c.projectId, (byProject.get(c.projectId) || 0) + 1);
        } else if (c.status === 'watching') {
          watchingCount += 1;
        }
      }
      cached.suggestionCount = suggestionCount;
      cached.watchingCount = watchingCount;
      cached.suggestionsByProject = byProject;
      cached.bugCount = bugs.length;

      // Count active learned rules across known projects + global.
      let appliedCount = 0;
      try {
        const gDoc = await rulesStore.readGlobal();
        for (const r of gDoc.rules || []) {
          if (r.enabled !== false && r.source?.kind === 'learned') appliedCount += 1;
        }
        const pids = new Set([...projects.keys()]);
        for (const rec of index.values()) {
          if (rec.projectId && rec.projectId !== UNASSIGNED_ID) pids.add(rec.projectId);
        }
        for (const pid of pids) {
          if (!/^p[0-9a-f]{16}$/.test(pid)) continue;
          const pDoc = await rulesStore.readProject(pid);
          for (const r of pDoc.rules || []) {
            if (r.enabled !== false && r.source?.kind === 'learned') appliedCount += 1;
          }
        }
      } catch {
        // Best-effort count.
      }
      cached.appliedCount = appliedCount;
    } catch {
      // Cache refresh must never break the engine.
    }
  }

  function suggestionsCountFor(projectId) {
    return cached.suggestionsByProject.get(projectId) || 0;
  }

  function getSummary() {
    const s = getSettings?.() || {};
    const curMonth = monthKey(now());
    const monthTokens = cached.month === curMonth ? cached.monthTokens : 0;
    const modelEnv = getModelEnv();
    const model = modelEnv.activeModel
      ? { provider: modelEnv.activeModel.provider, model: modelEnv.activeModel.model }
      : currentModel();
    return {
      lastRun: cached.lastRun,
      monthTokens,
      monthlyCap: Number(s.learnMonthlyCap) || 2_000_000,
      appliedCount: cached.appliedCount,
      suggestionCount: cached.suggestionCount,
      watchingCount: cached.watchingCount,
      bugCount: cached.bugCount,
      running,
      model: model ? { provider: model.provider, model: model.model } : null,
      modelEnv,
    };
  }

  async function collectRevokedKeys(projectId) {
    const set = await rulesStore.revokedKeysInWindow(projectId);
    // Also add candidateDedupeKey + ruleId for recently disabled rules so replay's keySetHasCandidate
    // matches both ruleDedupeKey (JSON) and candidateDedupeKey (compact string).
    try {
      const history = await rulesStore.readHistory({ projectId, limit: 500 });
      const cutoff = now() - 30 * 86400_000;
      const ruleById = new Map();
      const disabledAt = new Map();
      for (const ev of history) {
        if ((ev.action === 'add' || ev.action === 'replace') && ev.rule?.id) {
          ruleById.set(ev.rule.id, ev.rule);
        }
        if (ev.action === 'disable' && ev.by === 'user' && typeof ev.ts === 'number' && ev.ts >= cutoff) {
          disabledAt.set(ev.ruleId, ev.ts);
        } else if (ev.action === 'enable' && ev.by === 'user') {
          disabledAt.delete(ev.ruleId);
        }
      }
      for (const ruleId of disabledAt.keys()) {
        set.add(ruleId);
        const r = ruleById.get(ruleId);
        if (r) {
          const ck = candidateDedupeKey(r);
          if (ck) set.add(ck);
          const rk = ruleDedupeKey(r);
          if (rk) set.add(rk);
        }
      }
    } catch {
      // ignore
    }
    return set;
  }

  async function readEventsForSessions(sessions, relevantIds) {
    const out = {};
    const picked = [];
    const seen = new Set();
    for (const s of sessions) {
      if (relevantIds.has(s.id)) {
        seen.add(s.id);
        picked.push(s);
      }
    }
    // Include up to 5 most recent sessions for miss-candidate scanning.
    const recent = sessions
      .filter((s) => !seen.has(s.id))
      .sort((a, b) => (b.lastEventAt || b.updatedAt || 0) - (a.lastEventAt || a.updatedAt || 0))
      .slice(0, 5);
    picked.push(...recent);

    for (const s of picked) {
      if (Array.isArray(s.events)) {
        out[s.id] = s.events;
        continue;
      }
      if (s.logPath && coldlog?.available && typeof coldlog.readTail === 'function') {
        try {
          const tail = await coldlog.readTail(s.logPath, { untilTurnStart: false, maxDecodedBytes: COLD_READ_MAX_BYTES });
          if (tail && Array.isArray(tail.events)) out[s.id] = tail.events;
        } catch {
          // Skip unreadable log.
        }
      }
    }
    return out;
  }

  async function upsertCandidate(projectId, candidate, status, runId, replay) {
    const existing = await learnStore.readCandidates(projectId);
    const rule = buildRuleFromCandidate(candidate, runId);
    const id = `cand-${rule.id.slice(2)}`;
    const t = now();
    const idx = existing.findIndex((c) => c.id === id);
    const prev = idx >= 0 ? existing[idx] : null;
    // Never resurrect a candidate the user already dismissed or accepted.
    if (prev && (prev.status === 'dismissed' || prev.status === 'accepted')) {
      return false;
    }
    const entry = {
      id,
      projectId,
      scope: candidate.scope === 'global' ? 'global' : 'project',
      type: candidate.type,
      status,
      reason: candidate.reason || '',
      ...(Number.isFinite(Number(candidate.confidence)) ? { confidence: Number(candidate.confidence) } : {}),
      rule,
      replay,
      evidence: candidate.evidence || [],
      runId,
      createdAt: prev?.createdAt || t,
      updatedAt: t,
    };
    const nextRuleShape = { ...rule, scope: entry.scope, projectId };
    // Prune older pending suggestions/watching items that are subsumed by this broader candidate.
    const next = existing.filter((c, i) => {
      if (i === idx) return true;
      if (c.status !== 'suggestion' && c.status !== 'watching') return true;
      const otherShape = { ...(c.rule || c), scope: c.scope === 'global' ? 'global' : 'project', projectId: c.projectId || projectId };
      return !ruleSubsumes(nextRuleShape, otherShape);
    });
    const nextIdx = next.findIndex((c) => c.id === id);
    if (nextIdx >= 0) next[nextIdx] = entry;
    else next.push(entry);
    await learnStore.saveCandidates(projectId, next);
    return true;
  }

  /**
   * Run one bounded learning pass across one project or all projects.
   * @param {{ projectId?: string, trigger?: 'manual' | 'idle' | 'session-end', force?: boolean }} [opts]
   */
  async function runNow(opts = {}) {
    const trigger = opts.trigger || 'manual';
    const runId = `run-${randomUUID().slice(0, 12)}`;
    const settings = getSettings?.() || {};

    // Automatic triggers obey learnEnabled strictly (AC-48: 0 LLM calls when off).
    if (!opts.force && settings.learnEnabled !== true) {
      return {
        runId,
        status: 'disabled',
        applied: 0,
        suggestions: 0,
        watching: 0,
        inputTokens: 0,
        outputTokens: 0,
        batchesDone: 0,
      };
    }

    const lockResult = await learnStore.withRunLock(async () => {
      running = true;
      onChange();
      try {
        const services = resolveLlmServices();
        await refreshRegisteredModels(services?.llm).catch(() => {});
        const modelEnv = inspectLearnModelEnvironment(services, settings, deps.env);
        const canUseHostLlm = Boolean(services?.llm && typeof services.llm.stream === 'function');
        const hostDefaultModel = defaultModel(services?.agentDefaultModel);

        let decisionTarget = null;
        if (modelEnv.activeSource === 'custom-decision') {
          decisionTarget = {
            kind: 'custom',
            baseUrl: settings.learnDecisionBaseUrl,
            model: settings.learnDecisionModel,
            apiKey: settings.learnDecisionApiKey,
          };
        } else if (modelEnv.activeSource === 'host-decision' && canUseHostLlm && modelEnv.detectedDecision) {
          decisionTarget = {
            kind: 'host',
            provider: modelEnv.detectedDecision.provider,
            model: modelEnv.detectedDecision.model,
          };
        }

        if (!decisionTarget && !canUseHostLlm) {
          return {
            runId,
            status: 'unavailable',
            applied: 0,
            suggestions: 0,
            watching: 0,
            inputTokens: 0,
            outputTokens: 0,
            batchesDone: 0,
            errorCode: 'NO_SERVICE',
            error: 'LLM service is unavailable',
          };
        }
        if (!decisionTarget && !hostDefaultModel) {
          return {
            runId,
            status: 'unavailable',
            applied: 0,
            suggestions: 0,
            watching: 0,
            inputTokens: 0,
            outputTokens: 0,
            batchesDone: 0,
            errorCode: 'NO_MODEL',
            error: 'Default model is unavailable',
          };
        }

        const runStartedAt = now();
        let activeEngine = decisionTarget ? 'decision' : 'default';
        let classifications = 0;
        let fallbackUsed = false;
        let fallbackReason = '';

        const runInputCap = Math.max(100, Number(settings.learnRunInputCap) || 60_000);
        const runOutputCap = Math.max(100, Number(settings.learnRunOutputCap) || 16_000);
        const monthlyCap = Math.max(100, Number(settings.learnMonthlyCap) || 2_000_000);
        const curMonth = monthKey(now());

        let state = await learnStore.readState();
        let monthUsed = state.usage?.month === curMonth ? (Number(state.usage.totalTokens) || 0) : 0;
        if (monthUsed >= monthlyCap) {
          const entry = {
            runId,
            at: now(),
            trigger,
            status: 'budget-cap',
            applied: 0,
            suggestions: 0,
            watching: 0,
            inputTokens: 0,
            outputTokens: 0,
            batchesDone: 0,
            errorCode: 'MONTHLY_CAP',
            error: 'monthly-cap-reached',
          };
          await learnStore.appendRun(entry);
          await refreshCache();
          onChange();
          return entry;
        }

        // Determine projects to process.
        const projectIds = [];
        if (typeof opts.projectId === 'string' && opts.projectId.trim()) {
          projectIds.push(opts.projectId.trim());
        } else {
          const seen = new Set();
          for (const pid of projects.keys()) {
            if (pid && pid !== UNASSIGNED_ID && !seen.has(pid)) {
              seen.add(pid);
              projectIds.push(pid);
            }
          }
          for (const rec of index.values()) {
            if (rec.projectId && rec.projectId !== UNASSIGNED_ID && !seen.has(rec.projectId)) {
              seen.add(rec.projectId);
              projectIds.push(rec.projectId);
            }
          }
        }

        let totalApplied = 0;
        let totalSuggestions = 0;
        let totalWatching = 0;
        let runInputTokens = 0;
        let runOutputTokens = 0;
        let batchesDone = 0;
        let status = 'ok';
        let errorCode = '';
        let errorMsg = '';

        const globalDoc = await rulesStore.readGlobal();
        const globalUserKeys = collectUserRuleKeys(globalDoc.rules);

        projectLoop:
        for (const pid of projectIds) {
          if (batchesDone >= MAX_BATCHES_PER_RUN) break;
          if (!/^p[0-9a-f]{16}$/.test(pid)) continue;
          // A rules file that cannot be read is never written over (that would wipe the
          // user's rules); learning for that scope waits until the file is fixed.
          if (globalDoc.fileError) break;
          if ((await rulesStore.readProject(pid)).fileError) continue;

          const sessions = [...index.values()].filter((r) => !r.hidden && !r.subagent && r.projectId === pid);
          const rawLog = typeof reminders?.rawProjectLog === 'function'
            ? reminders.rawProjectLog(pid, 200)
            : (typeof reminders?.projectLog === 'function' ? reminders.projectLog(pid, 200) : []);
          const reminderLog = rawLog.map(normalizeReminderForReplay).filter(Boolean);
          const feedback = await learnStore.readFeedback(pid);
          const roots = projectRootsOf(pid);
          const projectName = projects.get(pid)?.name || pid;
          const detectedMode = detectedModeOf(pid);
          const effectiveMode = projectModeOf(pid);
          const toolchain = detectToolchainFromSessions(sessions, reminderLog);

          const relevantIds = new Set();
          for (const f of feedback) if (f.sessionId) relevantIds.add(f.sessionId);
          for (const r of reminderLog) if (r.sessionId) relevantIds.add(r.sessionId);
          const eventsBySession = await readEventsForSessions(sessions, relevantIds);

          // Optional read-only Mem0 recall (SPEC §6 M4–M6): degrades silently to [].
          let memoryItems = [];
          try {
            const recalled = await searchMem0Recall(ctx, { projectId: pid, limit: 10 });
            if (recalled.available && Array.isArray(recalled.items)) memoryItems = recalled.items;
          } catch {
            memoryItems = [];
          }

          // Phase 2 decision-model path: deterministic pre-clustering + 3 closed-set classifiers
          // with calibrated probability routing, plus safe single-run fallback to default LLM.
          if (decisionTarget && activeEngine === 'decision') {
            const extractedForDecision = extractAnchors({
              projectId: pid,
              projectName,
              sessions,
              reminderLog,
              feedback,
              eventsBySession,
              watermarks: state,
              projectRoots: roots,
              maxAnchors: MAX_ANCHORS_PER_BATCH * 2,
            });
            const projectDoc = await rulesStore.readProject(pid);
            const existingPending = await learnStore.readCandidates(pid);
            const existingEffectiveRules = [
              ...(globalDoc.rules || []).map((r) => ({ ...r, scope: 'global', projectId: null })),
              ...(projectDoc.rules || []).map((r) => ({ ...r, scope: 'project', projectId: pid })),
              ...existingPending
                .filter((c) => c && (c.status === 'suggestion' || c.status === 'watching'))
                .map((c) => ({ ...(c.rule || c), scope: c.scope === 'global' ? 'global' : 'project', projectId: c.projectId || pid })),
            ];

            let decisionOk = false;
            try {
              const clsRes = await classifyProjectWithDecisionModel({
                services,
                target: decisionTarget,
                projectId: pid,
                projectName,
                detectedMode,
                effectiveMode,
                reminderLog,
                feedback,
                anchors: extractedForDecision.anchors,
                existingRules: existingEffectiveRules,
                env: deps.env,
                fetchImpl: deps.fetchImpl,
              });
              decisionOk = true;
              classifications += clsRes.classifications;
              runInputTokens += clsRes.inputTokens;
              runOutputTokens += clsRes.outputTokens;
              if (clsRes.classifications > 0) batchesDone += 1;

              const userKeys = new Set([...globalUserKeys, ...collectUserRuleKeys(projectDoc.rules)]);
              const revokedKeys = await collectRevokedKeys(pid);
              const filteredCandidates = dedupeSubsumedCandidates(
                clsRes.candidates
                  .filter((cand) => !isBuiltinRedundantCandidate(cand))
                  .map((cand) => ({ ...cand, projectId: cand.scope === 'global' ? null : pid })),
                existingEffectiveRules,
              );

              let rulesChanged = false;
              for (const cand of filteredCandidates) {
                const ruleShape = buildRuleFromCandidate(cand, runId);
                const enriched = {
                  ...cand,
                  key: ruleDedupeKey(ruleShape),
                  id: ruleShape.id,
                };
                const routed = routeDecisionCandidate({
                  candidate: enriched,
                  confidence: cand.confidence,
                  projectId: pid,
                  reminderLog,
                  feedback,
                  revokedKeys,
                  userKeys,
                });

                if (routed.verdict === 'auto-apply') {
                  const checked = validateRule(ruleShape, { scope: 'project' });
                  if (checked.ok) {
                    await rulesStore.writeRule('project', pid, checked.rule, {
                      by: 'learned',
                      runId,
                      replay: routed.replay,
                    });
                    rulesChanged = true;
                    totalApplied += 1;
                  }
                } else if (routed.verdict === 'suggestion') {
                  const saved = await upsertCandidate(pid, cand, 'suggestion', runId, routed.replay);
                  if (saved) totalSuggestions += 1;
                } else if (routed.verdict === 'watch') {
                  const saved = await upsertCandidate(pid, cand, 'watching', runId, routed.replay);
                  if (saved) totalWatching += 1;
                }
              }

              if (rulesChanged && ruleCompiler?.compile) {
                await ruleCompiler.compile(pid, roots);
              }

              // Advance watermarks and usage for processed decision anchors.
              const maxRemAt = extractedForDecision.anchors.reduce(
                (mx, a) => Math.max(mx, Number(a.reminder?.at) || 0),
                Number(state.projects?.[pid]?.lastReminderAt) || 0,
              );
              let lastFbId = state.projects?.[pid]?.lastFeedbackId || '';
              for (const fb of feedback) {
                const matched = extractedForDecision.anchors.some(
                  (a) => a.kind === 'feedback' && a.feedback?.causeId === fb.causeId && a.feedback?.at === fb.at,
                );
                if (matched && fb.id) lastFbId = fb.id;
              }
              state = await learnStore.saveState((cur) => {
                const sameMonth = cur.usage?.month === curMonth;
                const prevIn = sameMonth ? (Number(cur.usage.inputTokens) || 0) : 0;
                const prevOut = sameMonth ? (Number(cur.usage.outputTokens) || 0) : 0;
                const prevTot = sameMonth ? (Number(cur.usage.totalTokens) || 0) : 0;
                return {
                  ...cur,
                  projects: {
                    ...(cur.projects || {}),
                    [pid]: {
                      ...(cur.projects?.[pid] || {}),
                      lastReminderAt: maxRemAt,
                      lastFeedbackId: lastFbId,
                      updatedAt: now(),
                    },
                  },
                  usage: {
                    month: curMonth,
                    inputTokens: prevIn + clsRes.inputTokens,
                    outputTokens: prevOut + clsRes.outputTokens,
                    totalTokens: prevTot + clsRes.inputTokens + clsRes.outputTokens,
                  },
                  backoff: { consecutiveFailures: 0, lastFailureAt: 0 },
                };
              });
              monthUsed = state.usage?.month === curMonth ? (Number(state.usage.totalTokens) || 0) : 0;
            } catch (decErr) {
              // Fault tolerance: safely fall back to standard LLM (thinking off) if available.
              if (canUseHostLlm && hostDefaultModel) {
                fallbackUsed = true;
                fallbackReason = typeof decErr?.code === 'string' && decErr.code ? decErr.code : 'DECISION_FAILED';
                activeEngine = 'default';
              } else {
                status = 'error';
                errorCode = typeof decErr?.code === 'string' && decErr.code ? decErr.code : 'LLM_FAILED';
                errorMsg = decErr?.message || String(decErr);
                state = await learnStore.saveState((cur) => ({
                  ...cur,
                  backoff: {
                    consecutiveFailures: (Number(cur.backoff?.consecutiveFailures) || 0) + 1,
                    lastFailureAt: now(),
                  },
                }));
                break projectLoop;
              }
            }
            if (decisionOk) continue projectLoop;
          }

          while (batchesDone < MAX_BATCHES_PER_RUN) {
            const extracted = extractAnchors({
              projectId: pid,
              projectName,
              sessions,
              reminderLog,
              feedback,
              eventsBySession,
              watermarks: state,
              projectRoots: roots,
              maxAnchors: MAX_ANCHORS_PER_BATCH,
            });
            if (extracted.anchors.length === 0) break;

            const activeRules = ruleCompiler?.queryFor?.(pid)?.rules || [];
            const built = buildLearningPrompt({
              projectName,
              detectedMode,
              effectiveMode,
              toolchain,
              activeRules,
              anchors: extracted.anchors,
              feedback: [...extracted.feedbackMap.values()],
            });

            let promptText = built.prompt;
            if (memoryItems.length > 0) {
              const memBlock = [
                '',
                'Project memory notes (context-only, never auto-apply evidence):',
                ...memoryItems.map((m, idx) => `- [M${idx + 1}] (${m.origin}) ${m.text}`),
              ].join('\n');
              promptText = `${promptText}\n${memBlock}`;
            }

            const estInput = built.estimatedInputTokens + Math.ceil(memoryItems.length * 40);
            const hitsMonthly = monthUsed + runInputTokens + runOutputTokens + estInput > monthlyCap;
            const minBatchOut = Math.min(MIN_BATCH_OUTPUT_BUDGET, runOutputCap);
            const remainingOut = runOutputCap - runOutputTokens;
            const lowRemainingOut = batchesDone > 0 && remainingOut < minBatchOut;
            if (
              runInputTokens >= runInputCap ||
              runOutputTokens >= runOutputCap ||
              runInputTokens + estInput > runInputCap ||
              hitsMonthly ||
              lowRemainingOut
            ) {
              status = 'budget-cap';
              errorCode = hitsMonthly && runInputTokens < runInputCap && runOutputTokens < runOutputCap && runInputTokens + estInput <= runInputCap && !lowRemainingOut
                ? 'MONTHLY_CAP'
                : 'TOKEN_CAP';
              errorMsg = errorCode === 'MONTHLY_CAP' ? 'monthly-cap-reached' : 'token-cap-reached';
              break projectLoop;
            }

            const maxOut = Math.max(256, runOutputCap - runOutputTokens);
            let res;
            try {
              res = await completeLearningJson(services, {
                system: built.system,
                prompt: promptText,
                maxTokens: maxOut,
              });
            } catch (err) {
              const u = err?.usage || null;
              const inTok = totalInputTokens(u);
              const outTok = Number(u?.outputTokens) || 0;
              runInputTokens += inTok;
              runOutputTokens += outTok;
              status = 'error';
              errorCode = typeof err?.code === 'string' && err.code ? err.code : 'LLM_FAILED';
              errorMsg = err?.message || String(err);
              state = await learnStore.saveState((cur) => {
                const sameMonth = cur.usage?.month === curMonth;
                const prevIn = sameMonth ? (Number(cur.usage.inputTokens) || 0) : 0;
                const prevOut = sameMonth ? (Number(cur.usage.outputTokens) || 0) : 0;
                const prevTot = sameMonth ? (Number(cur.usage.totalTokens) || 0) : 0;
                return {
                  ...cur,
                  usage: {
                    month: curMonth,
                    inputTokens: prevIn + inTok,
                    outputTokens: prevOut + outTok,
                    totalTokens: prevTot + inTok + outTok,
                  },
                  backoff: {
                    consecutiveFailures: (Number(cur.backoff?.consecutiveFailures) || 0) + 1,
                    lastFailureAt: now(),
                  },
                };
              });
              break projectLoop;
            }

            batchesDone += 1;
            const batchIn = totalInputTokens(res.usage) || estInput;
            const batchOut = Number(res.usage?.outputTokens) || Math.ceil(String(res.rawText || '').length / 3);
            runInputTokens += batchIn;
            runOutputTokens += batchOut;

            const validated = validateModelOutput(res.json, {
              anchorEvents: extracted.anchorEvents,
              feedbackMap: extracted.feedbackMap,
            });

            const projectDoc = await rulesStore.readProject(pid);
            const userKeys = new Set([...globalUserKeys, ...collectUserRuleKeys(projectDoc.rules)]);
            const revokedKeys = await collectRevokedKeys(pid);
            const existingPending = await learnStore.readCandidates(pid);
            const existingEffectiveRules = [
              ...(globalDoc.rules || []).map((r) => ({ ...r, scope: 'global', projectId: null })),
              ...(projectDoc.rules || []).map((r) => ({ ...r, scope: 'project', projectId: pid })),
              ...existingPending
                .filter((c) => c && (c.status === 'suggestion' || c.status === 'watching'))
                .map((c) => ({ ...(c.rule || c), scope: c.scope === 'global' ? 'global' : 'project', projectId: c.projectId || pid })),
            ];
            const filteredCandidates = dedupeSubsumedCandidates(
              validated.candidates
                .filter((cand) => !isBuiltinRedundantCandidate(cand))
                .map((cand) => ({ ...cand, projectId: cand.scope === 'global' ? null : pid })),
              existingEffectiveRules,
            );

            let rulesChanged = false;
            for (const cand of filteredCandidates) {
              // Enforce both ruleDedupeKey and candidateDedupeKey lookup in evaluateCandidate.
              const ruleShape = buildRuleFromCandidate(cand, runId);
              const enriched = {
                ...cand,
                key: ruleDedupeKey(ruleShape),
                id: ruleShape.id,
              };
              const evaluation = evaluateCandidate({
                candidate: enriched,
                projectId: pid,
                reminderLog,
                feedback,
                revokedKeys,
                userKeys,
              });

              if (evaluation.verdict === 'auto-apply') {
                const checked = validateRule(ruleShape, { scope: 'project' });
                if (checked.ok) {
                  await rulesStore.writeRule('project', pid, checked.rule, {
                    by: 'learned',
                    runId,
                    replay: evaluation.replay,
                  });
                  rulesChanged = true;
                  totalApplied += 1;
                }
              } else if (evaluation.verdict === 'suggestion') {
                const saved = await upsertCandidate(pid, cand, 'suggestion', runId, evaluation.replay);
                if (saved) totalSuggestions += 1;
              } else if (evaluation.verdict === 'watch') {
                const saved = await upsertCandidate(pid, cand, 'watching', runId, evaluation.replay);
                if (saved) totalWatching += 1;
              }
            }

            if (rulesChanged && ruleCompiler?.compile) {
              await ruleCompiler.compile(pid, roots);
            }

            if (validated.bugReports.length > 0) {
              await learnStore.appendBugs(
                validated.bugReports.map((b) => ({
                  ...b,
                  projectId: pid,
                  runId,
                  at: now(),
                }))
              );
            }

            // Advance watermarks & monthly usage after each completed batch (AC-49 resumability).
            const maxRemAt = extracted.anchors.reduce(
              (mx, a) => Math.max(mx, Number(a.reminder?.at) || 0),
              Number(state.projects?.[pid]?.lastReminderAt) || 0
            );
            let lastFbId = state.projects?.[pid]?.lastFeedbackId || '';
            for (const a of extracted.anchors) {
              if (a.feedback && typeof a.feedback.id === 'string') {
                // Use original feedback entry ID from feedback list (not F1 alias).
                const origId = a.feedback.originalId || null;
                if (origId) lastFbId = origId;
              }
            }
            // Match actual stored feedback ids covered by this batch.
            for (const fb of feedback) {
              const matched = extracted.anchors.some(
                (a) => a.kind === 'feedback' && a.feedback?.causeId === fb.causeId && a.feedback?.at === fb.at
              );
              if (matched && fb.id) lastFbId = fb.id;
            }

            const sessionMaxSeq = new Map();
            for (const a of extracted.anchors) {
              if (!a.sessionId) continue;
              for (const ev of a.events || []) {
                if (typeof ev.rawIndex === 'number') {
                  sessionMaxSeq.set(a.sessionId, Math.max(sessionMaxSeq.get(a.sessionId) || 0, ev.rawIndex));
                }
              }
            }

            state = await learnStore.saveState((cur) => {
              const sameMonth = cur.usage?.month === curMonth;
              const prevIn = sameMonth ? (Number(cur.usage.inputTokens) || 0) : 0;
              const prevOut = sameMonth ? (Number(cur.usage.outputTokens) || 0) : 0;
              const prevTot = sameMonth ? (Number(cur.usage.totalTokens) || 0) : 0;
              const nextSessions = { ...(cur.sessions || {}) };
              for (const [sid, seq] of sessionMaxSeq) {
                const prev = nextSessions[sid] || {};
                nextSessions[sid] = {
                  logFp: prev.logFp || '',
                  seq: Math.max(Number(prev.seq) || 0, seq),
                  updatedAt: now(),
                };
              }
              return {
                ...cur,
                sessions: nextSessions,
                projects: {
                  ...(cur.projects || {}),
                  [pid]: {
                    ...(cur.projects?.[pid] || {}),
                    lastReminderAt: maxRemAt,
                    lastFeedbackId: lastFbId,
                    updatedAt: now(),
                  },
                },
                usage: {
                  month: curMonth,
                  inputTokens: prevIn + batchIn,
                  outputTokens: prevOut + batchOut,
                  totalTokens: prevTot + batchIn + batchOut,
                },
                backoff: { consecutiveFailures: 0, lastFailureAt: 0 },
              };
            });
            monthUsed = state.usage?.month === curMonth ? (Number(state.usage.totalTokens) || 0) : 0;

            if (extracted.anchors.length < MAX_ANCHORS_PER_BATCH) break;
          }
        }

        const durationMs = Math.max(0, now() - runStartedAt);
        const runSummary = {
          runId,
          at: now(),
          trigger,
          status,
          engine: fallbackUsed ? 'default' : activeEngine,
          durationMs,
          classifications,
          ...(fallbackUsed ? { fallbackUsed: true, fallbackReason } : {}),
          applied: totalApplied,
          suggestions: totalSuggestions,
          watching: totalWatching,
          inputTokens: runInputTokens,
          outputTokens: runOutputTokens,
          batchesDone,
          ...(errorCode ? { errorCode } : {}),
          ...(errorMsg ? { error: errorMsg } : {}),
        };
        await learnStore.appendRun(runSummary);
        await refreshCache();
        onChange();
        return runSummary;
      } finally {
        running = false;
        onChange();
      }
    });

    if (lockResult && lockResult.skipped === true && lockResult.reason === 'locked') {
      return {
        runId,
        status: 'locked',
        applied: 0,
        suggestions: 0,
        watching: 0,
        inputTokens: 0,
        outputTokens: 0,
        batchesDone: 0,
      };
    }
    return lockResult;
  }

  /**
   * Opportunistic idle scheduler hook (called after reconcile cycles).
   * Strictly no-op (0 LLM calls) when `learnEnabled !== true`.
   */
  async function maybeRunIdle() {
    const settings = getSettings?.() || {};
    if (settings.learnEnabled !== true) return { skipped: true, reason: 'disabled' };
    const freq = settings.learnFrequency || 'daily';
    if (freq === 'manual') return { skipped: true, reason: 'manual-only' };
    if (running) return { skipped: true, reason: 'running' };

    const t = now();
    let lastActivity = 0;
    for (const rec of index.values()) {
      if (rec.live && (rec.turnOpen || rec.state === 'running')) {
        return { skipped: true, reason: 'session-running' };
      }
      const act = Math.max(rec.lastEventAt || 0, rec.updatedAt || 0);
      if (act > lastActivity) lastActivity = act;
    }
    if (lastActivity > 0 && t - lastActivity < IDLE_MIN_MS) {
      return { skipped: true, reason: 'not-idle' };
    }

    const state = await learnStore.readState();
    if ((state.backoff?.consecutiveFailures || 0) > 0 && t - (state.backoff?.lastFailureAt || 0) < FAILURE_BACKOFF_MS) {
      return { skipped: true, reason: 'backoff' };
    }

    const intervalMs = FREQUENCY_INTERVAL_MS[freq] || FREQUENCY_INTERVAL_MS.daily;
    const runs = await learnStore.readRuns(1);
    const lastRunAt = runs.length ? (Number(runs[0].at) || 0) : 0;
    if (lastRunAt > 0 && t - lastRunAt < intervalMs) {
      return { skipped: true, reason: 'interval' };
    }

    return runNow({ trigger: 'idle', force: false });
  }

  return {
    runNow,
    maybeRunIdle,
    getSummary,
    getModelEnv,
    refreshModelEnv,
    listModelCatalog,
    testDecisionModel,
    refreshCache,
    suggestionsCountFor,
    hasLlm,
    currentModel,
  };
}
