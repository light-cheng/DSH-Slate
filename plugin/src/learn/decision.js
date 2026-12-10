/**
 * Deterministic pre-clustering, 3 closed-set classifiers, and calibrated probability
 * routing for DSH-Slate Phase 2 rule learning.
 *
 * Pipeline:
 *   1. Deterministic pre-clustering (0 model calls): collapses reminder/feedback/anchor
 *      paths and commands into compact, deduplicated clusters while filtering out
 *      built-in common sense and already-covered rules.
 *   2. 3 closed-set classifiers via `completeDecisionChoice`:
 *      - `projectMode`: ['code', 'general']
 *      - `command`:     ['verify', 'probe', 'other']
 *      - `path`:        ['code', 'doc', 'ignore']
 *   3. Calibrated probability routing strictly layered over G1–G6 (`evaluateCandidate`)
 *      and the 30-day user revocation blacklist:
 *      - confidence > 0.90 && !highImpact && passes G1–G6 -> 'auto-apply'
 *      - 0.60 <= confidence <= 0.90 (or highImpact >= 0.60) -> 'suggestion'
 *      - confidence < 0.60 -> 'watch'
 */

import { classifyPath, cleanRel } from '../files.js';
import { isPureInspectionCommand, shellCheckTier } from '../observer.js';
import { redactSecrets } from '../redact.js';
import { completeDecisionChoice, totalInputTokens } from './llm.js';
import {
  candidateDedupeKey,
  evaluateCandidate,
  isBuiltinRedundantCandidate,
} from './replay.js';

export const DECISION_OPTIONS = Object.freeze({
  projectMode: Object.freeze(['code', 'general']),
  command: Object.freeze(['verify', 'probe', 'other']),
  path: Object.freeze(['code', 'doc', 'ignore']),
});

export const DECISION_AUTO_APPLY_THRESHOLD = 0.90;
export const DECISION_SUGGESTION_THRESHOLD = 0.60;
export const MAX_DECISION_CLUSTERS_PER_PROJECT = 12;

// Standard source directories that must never be collapsed into a blanket dir/** ignore cluster.
const PROTECTED_CODE_DIRS = new Set([
  'src', 'lib', 'app', 'pkg', 'cmd', 'internal', 'packages', 'modules',
  'components', 'pages', 'server', 'client', 'api', 'core', 'test', 'tests',
]);

const DECISION_SYSTEM_PROMPT = [
  'You are a strict closed-set classifier for software development workflow rules.',
  'Choose EXACTLY ONE option from the provided Options list.',
  'Reply ONLY with a compact JSON object:',
  '{"choice":"<option>","confidence":<0.0..1.0>,"reason":"<brief plain reason>"}',
  'Do not include markdown fences or extra commentary.',
].join('\n');

function extractCommandTokens(rawCmd) {
  const clean = redactSecrets(String(rawCmd || '')).trim();
  if (!clean) return null;
  // Take first segment before pipe / && / ; so we cluster the primary executable cleanly.
  const primary = clean.split(/(?:&&|\|\||[|;])/)[0].trim();
  if (!primary) return null;
  const parts = primary.split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  // Skip leading env assignments (KEY=val)
  let idx = 0;
  while (idx < parts.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(parts[idx])) idx += 1;
  if (idx >= parts.length) return null;
  const rawExe = parts[idx];
  const exe = rawExe.split('/').pop() || rawExe;
  if (!exe || !/^[A-Za-z0-9._-]+$/.test(exe)) return null;

  const rest = parts.slice(idx + 1);
  // Capture up to 2 meaningful subcommand / flag tokens (excluding paths with secrets/temp).
  const args = [];
  for (const tok of rest) {
    if (args.length >= 2) break;
    if (/^[A-Za-z0-9._:-]+$/.test(tok) && tok.length <= 40) {
      args.push(tok);
    } else {
      break;
    }
  }
  return {
    exe,
    args,
    key: args.length ? `${exe} ${args.join(' ')}` : exe,
    sample: primary.slice(0, 140),
  };
}

function extractEntryPaths(entry) {
  const out = [];
  if (Array.isArray(entry?.params?.files)) {
    for (const f of entry.params.files) {
      const rel = cleanRel(f);
      if (rel) out.push(rel);
    }
  }
  if (typeof entry?.params?.file === 'string') {
    const rel = cleanRel(entry.params.file);
    if (rel && !out.includes(rel)) out.push(rel);
  }
  return out;
}

function extOfPath(rel) {
  const base = rel.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  const ext = base.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(ext) ? ext : '';
}

function topDirOfPath(rel) {
  const parts = rel.split('/').filter(Boolean);
  return parts.length >= 2 ? parts[0] : '';
}

/**
 * Deterministic pre-clustering (0 model calls).
 * Groups unknown paths, unknown commands, and potential project-mode mismatches into
 * compact, deduplicated clusters while skipping built-in covered common sense.
 *
 * @param {{
 *   projectId?: string,
 *   projectName?: string,
 *   detectedMode?: 'code' | 'general',
 *   effectiveMode?: 'code' | 'general',
 *   reminderLog?: object[],
 *   feedback?: object[],
 *   anchors?: object[],
 *   existingRules?: object[],
 *   maxClusters?: number,
 * }} input
 */
export function clusterLearningCandidates({
  projectId = '',
  projectName = '',
  detectedMode = 'code',
  effectiveMode = 'code',
  reminderLog = [],
  feedback = [],
  anchors = [],
  existingRules = [],
  maxClusters = MAX_DECISION_CLUSTERS_PER_PROJECT,
} = {}) {
  const clusters = [];
  const existingKeys = new Set();
  let hasProjectModeRule = false;
  for (const r of Array.isArray(existingRules) ? existingRules : []) {
    if (!r || r.enabled === false) continue;
    if (r.type === 'projectMode') hasProjectModeRule = true;
    const ck = candidateDedupeKey(r);
    if (ck) existingKeys.add(ck);
  }

  const feedbackByCause = new Map();
  const wrongModeFeedback = [];
  for (const fb of Array.isArray(feedback) ? feedback : []) {
    if (!fb || typeof fb !== 'object') continue;
    if (projectId && fb.projectId && fb.projectId !== projectId) continue;
    if (fb.causeId) feedbackByCause.set(fb.causeId, fb);
    if (fb.reason === 'wrong-mode') wrongModeFeedback.push(fb);
  }

  const scopedLog = (Array.isArray(reminderLog) ? reminderLog : []).filter((e) => {
    if (!e || typeof e !== 'object') return false;
    if (projectId && e.projectId && e.projectId !== projectId) return false;
    return true;
  });

  // ---- 1. Project mode cluster ----
  const codeFalseAlarms = scopedLog.filter(
    (e) => ['gap', 'stale', 'failing', 'regress'].includes(e.kind) && (e.wrong === true || feedbackByCause.has(e.causeId)),
  );
  if (!hasProjectModeRule && (wrongModeFeedback.length > 0 || (effectiveMode === 'code' && codeFalseAlarms.length >= 2))) {
    const sampleFiles = new Set();
    const evidence = [];
    for (const fb of wrongModeFeedback.slice(0, 3)) {
      evidence.push({ kind: 'feedback', quote: String(fb.note || 'wrong-mode feedback').slice(0, 120) });
    }
    for (const e of codeFalseAlarms.slice(0, 5)) {
      for (const f of extractEntryPaths(e)) sampleFiles.add(f);
      if (evidence.length < 4) {
        evidence.push({ kind: 'reminder', quote: `${e.kind}: ${String(e.key || e.causeKey || '').slice(0, 100)}` });
      }
    }
    clusters.push({
      id: 'cluster:projectMode',
      kind: 'projectMode',
      priority: wrongModeFeedback.length > 0 ? 100 : 70,
      hasFeedback: wrongModeFeedback.length > 0 || codeFalseAlarms.length > 0,
      count: Math.max(wrongModeFeedback.length, codeFalseAlarms.length),
      projectName: projectName || projectId || 'project',
      detectedMode,
      effectiveMode,
      sampleFiles: [...sampleFiles].slice(0, 10),
      wrongModeCount: wrongModeFeedback.length,
      codeFalseAlarmCount: codeFalseAlarms.length,
      evidence,
    });
  }

  // ---- 2. Unknown command clusters ----
  const cmdMap = new Map();
  const recordCommand = (rawCmd, { fromFeedback = false, feedbackReason = '', exitCode = null, evidenceItem = null } = {}) => {
    const parsed = extractCommandTokens(rawCmd);
    if (!parsed) return;

    const builtinTier = shellCheckTier(parsed.sample);
    const builtinProbe = isPureInspectionCommand(parsed.sample);
    // Skip commands already covered by built-in rules unless user feedback explicitly challenges them.
    if ((builtinTier || builtinProbe) && !fromFeedback) return;

    const existingVerifyKey = candidateDedupeKey({
      type: 'verifyCommand',
      match: { exe: parsed.exe, ...(parsed.args.length ? { args: parsed.args } : {}) },
    });
    const existingProbeKey = candidateDedupeKey({
      type: 'probeCommand',
      match: { exe: parsed.exe },
    });
    if (existingKeys.has(existingVerifyKey) || existingKeys.has(existingProbeKey)) return;

    const cur = cmdMap.get(parsed.key) || {
      ...parsed,
      count: 0,
      feedbackCount: 0,
      feedbackReasons: new Set(),
      exitCodes: new Set(),
      evidence: [],
    };
    cur.count += 1;
    if (fromFeedback) {
      cur.feedbackCount += 1;
      if (feedbackReason) cur.feedbackReasons.add(feedbackReason);
    }
    if (Number.isInteger(exitCode)) cur.exitCodes.add(exitCode);
    if (evidenceItem && cur.evidence.length < 4) cur.evidence.push(evidenceItem);
    cmdMap.set(parsed.key, cur);
  };

  for (const entry of scopedLog) {
    const fb = feedbackByCause.get(entry.causeId);
    const rawCmd = entry.params?.cmd || entry.params?.runner || '';
    if (!rawCmd) continue;
    recordCommand(rawCmd, {
      fromFeedback: Boolean(fb || entry.wrong === true),
      feedbackReason: fb?.reason || '',
      exitCode: Number.isInteger(entry.params?.exitCode) ? entry.params.exitCode : null,
      evidenceItem: {
        kind: fb ? 'feedback' : 'reminder',
        quote: `${entry.kind}: ${redactSecrets(String(rawCmd)).slice(0, 120)}`,
      },
    });
  }

  for (const anchor of Array.isArray(anchors) ? anchors : []) {
    const fbReason = anchor?.feedback?.reason || '';
    const isFbAnchor = anchor?.kind === 'feedback';
    for (const ev of Array.isArray(anchor?.events) ? anchor.events : []) {
      if (ev?.type === 'tool/call' && ev?.command) {
        recordCommand(ev.command, {
          fromFeedback: isFbAnchor,
          feedbackReason: fbReason,
          evidenceItem: { kind: 'tool/call', quote: redactSecrets(String(ev.command)).slice(0, 120) },
        });
      }
    }
  }

  for (const item of cmdMap.values()) {
    clusters.push({
      id: `cluster:cmd:${item.key}`,
      kind: 'command',
      priority: (item.feedbackCount > 0 ? 90 : 40) + Math.min(20, item.count * 2),
      hasFeedback: item.feedbackCount > 0,
      count: item.count,
      exe: item.exe,
      args: item.args,
      commandKey: item.key,
      sampleCommand: item.sample,
      feedbackCount: item.feedbackCount,
      feedbackReasons: [...item.feedbackReasons],
      exitCodes: [...item.exitCodes],
      evidence: item.evidence,
    });
  }

  // ---- 3. Unknown path clusters ----
  const pathObservations = [];
  const seenPathRef = new Set();
  const addPathObs = (rawPath, { fromFeedback = false, feedbackReason = '', evidenceItem = null } = {}) => {
    const rel = cleanRel(rawPath);
    if (!rel || rel.startsWith('../')) return;
    // Filter out built-in non-code / ignored paths unless explicitly challenged by feedback.
    const builtinCls = classifyPath(rel);
    if ((builtinCls === 'doc' || builtinCls === 'ignore') && !fromFeedback) return;
    const dedupe = `${rel}::${fromFeedback ? '1' : '0'}`;
    if (seenPathRef.has(dedupe)) return;
    seenPathRef.add(dedupe);
    pathObservations.push({ rel, fromFeedback, feedbackReason, evidenceItem });
  };

  for (const entry of scopedLog) {
    if (entry.kind !== 'gap' && entry.kind !== 'stale') continue;
    const fb = feedbackByCause.get(entry.causeId);
    for (const rel of extractEntryPaths(entry)) {
      addPathObs(rel, {
        fromFeedback: Boolean(fb || entry.wrong === true),
        feedbackReason: fb?.reason || '',
        evidenceItem: { kind: fb ? 'feedback' : 'reminder', quote: `${entry.kind}: ${rel}` },
      });
    }
  }

  for (const anchor of Array.isArray(anchors) ? anchors : []) {
    const isFbAnchor = anchor?.kind === 'feedback';
    const fbReason = anchor?.feedback?.reason || '';
    for (const ev of Array.isArray(anchor?.events) ? anchor.events : []) {
      if (ev?.type === 'tool/call' && ev?.path) {
        addPathObs(ev.path, {
          fromFeedback: isFbAnchor,
          feedbackReason: fbReason,
          evidenceItem: { kind: 'tool/call', quote: String(ev.path).slice(0, 120) },
        });
      }
    }
  }

  // Group paths by directory prefix (for non-protected dirs) or extension.
  const globGroups = new Map();
  for (const obs of pathObservations) {
    const dir = topDirOfPath(obs.rel);
    const ext = extOfPath(obs.rel);
    let glob = '';
    if (dir && !PROTECTED_CODE_DIRS.has(dir.toLowerCase())) {
      glob = `${dir}/**`;
    } else if (ext) {
      glob = `**/*.${ext}`;
    } else {
      glob = obs.rel;
    }

    const probeCand = { type: 'pathClass', match: { glob: [glob] }, effect: { class: 'ignore' } };
    if (isBuiltinRedundantCandidate(probeCand) && !obs.fromFeedback) continue;
    if (existingKeys.has(candidateDedupeKey(probeCand))) continue;

    const grp = globGroups.get(glob) || {
      glob,
      files: new Set(),
      count: 0,
      feedbackCount: 0,
      feedbackReasons: new Set(),
      evidence: [],
    };
    grp.files.add(obs.rel);
    grp.count += 1;
    if (obs.fromFeedback) {
      grp.feedbackCount += 1;
      if (obs.feedbackReason) grp.feedbackReasons.add(obs.feedbackReason);
    }
    if (obs.evidenceItem && grp.evidence.length < 4) grp.evidence.push(obs.evidenceItem);
    globGroups.set(glob, grp);
  }

  for (const grp of globGroups.values()) {
    clusters.push({
      id: `cluster:path:${grp.glob}`,
      kind: 'path',
      priority: (grp.feedbackCount > 0 ? 85 : 35) + Math.min(20, grp.count * 2),
      hasFeedback: grp.feedbackCount > 0,
      count: grp.count,
      glob: grp.glob,
      sampleFiles: [...grp.files].slice(0, 8),
      feedbackCount: grp.feedbackCount,
      feedbackReasons: [...grp.feedbackReasons],
      evidence: grp.evidence,
    });
  }

  return clusters
    .sort((a, b) => (b.priority - a.priority) || (b.count - a.count) || a.id.localeCompare(b.id))
    .slice(0, Math.max(1, Number(maxClusters) || MAX_DECISION_CLUSTERS_PER_PROJECT));
}

/**
 * Build the compact, redacted classification prompt for one cluster.
 * @param {object} cluster
 * @returns {{ system: string, prompt: string, options: readonly string[] }}
 */
export function buildDecisionPrompt(cluster) {
  if (cluster.kind === 'projectMode') {
    const options = DECISION_OPTIONS.projectMode;
    const lines = [
      'Task: Classify whether this project should be treated as a software code project (requiring test reminders) or a general non-code workspace.',
      `Options: ${JSON.stringify(options)}`,
      `Project: ${cluster.projectName}`,
      `Current detected mode: ${cluster.detectedMode} (effective: ${cluster.effectiveMode})`,
      `User "wrong-mode" feedback count: ${cluster.wrongModeCount}`,
      `Code-reminder false alarms: ${cluster.codeFalseAlarmCount}`,
      ...(cluster.sampleFiles?.length ? [`Sample paths: ${cluster.sampleFiles.join(', ')}`] : []),
    ];
    return { system: DECISION_SYSTEM_PROMPT, prompt: lines.join('\n'), options };
  }

  if (cluster.kind === 'command') {
    const options = DECISION_OPTIONS.command;
    const lines = [
      'Task: Classify this shell command for test-reminder tracking:',
      '- "verify": runs tests, lint, typecheck, or build verification',
      '- "probe": read-only inspection/search/status command whose non-zero exit is not a code failure',
      '- "other": neither a verification check nor a read-only probe',
      `Options: ${JSON.stringify(options)}`,
      `Command prefix: ${cluster.commandKey}`,
      `Sample command: ${cluster.sampleCommand}`,
      `Observed count: ${cluster.count} (user wrong-reminder feedback: ${cluster.feedbackCount})`,
      ...(cluster.feedbackReasons?.length ? [`User feedback reasons: ${cluster.feedbackReasons.join(', ')}`] : []),
      ...(cluster.exitCodes?.length ? [`Observed exit codes: ${cluster.exitCodes.join(', ')}`] : []),
    ];
    return { system: DECISION_SYSTEM_PROMPT, prompt: lines.join('\n'), options };
  }

  const options = DECISION_OPTIONS.path;
  const lines = [
    'Task: Classify these project file paths for test-reminder tracking:',
    '- "code": executable/source code whose edits require running tests',
    '- "doc": documentation, notes, or content files (no test reminders)',
    '- "ignore": generated, temporary, scratch, or asset files (no test reminders)',
    `Options: ${JSON.stringify(options)}`,
    `Path glob: ${cluster.glob}`,
    `Sample files: ${(cluster.sampleFiles || []).join(', ')}`,
    `Observed count: ${cluster.count} (user wrong-reminder feedback: ${cluster.feedbackCount})`,
    ...(cluster.feedbackReasons?.length ? [`User feedback reasons: ${cluster.feedbackReasons.join(', ')}`] : []),
  ];
  return { system: DECISION_SYSTEM_PROMPT, prompt: lines.join('\n'), options };
}

/**
 * Map a closed-set classification result back to a declarative DSH-Slate rule candidate.
 * Returns null when the classification implies no rule should be created.
 * @param {object} cluster
 * @param {{ choice: string, confidence: number, reason?: string, probabilities?: Record<string, number> }} decision
 */
export function decisionToCandidate(cluster, decision) {
  if (!cluster || !decision || typeof decision.choice !== 'string') return null;
  const choice = decision.choice;
  const confidence = Number.isFinite(Number(decision.confidence)) ? Number(decision.confidence) : 0;
  const baseEvidence = Array.isArray(cluster.evidence) && cluster.evidence.length
    ? cluster.evidence
    : [{ kind: 'decision', quote: `${cluster.kind}: ${cluster.commandKey || cluster.glob || cluster.projectName}` }];
  const reason = decision.reason || `${cluster.kind} classified as ${choice}`;

  if (cluster.kind === 'projectMode') {
    if (choice !== 'code' && choice !== 'general') return null;
    if (choice === cluster.effectiveMode) return null;
    return {
      scope: 'project',
      type: 'projectMode',
      match: { project: true },
      effect: { mode: choice },
      reason,
      confidence,
      probabilities: decision.probabilities || null,
      evidence: baseEvidence,
      hasFeedbackEvidence: Boolean(cluster.hasFeedback),
      contextOnlyEvidence: false,
      dedupeKey: 'projectMode:project',
    };
  }

  if (cluster.kind === 'command') {
    if (choice === 'verify') {
      const match = { exe: cluster.exe, ...(cluster.args?.length ? { args: cluster.args } : {}) };
      const cand = {
        scope: 'project',
        type: 'verifyCommand',
        match,
        effect: { tier: 'B' },
        reason,
        confidence,
        probabilities: decision.probabilities || null,
        evidence: baseEvidence,
        hasFeedbackEvidence: Boolean(cluster.hasFeedback),
        contextOnlyEvidence: false,
      };
      return { ...cand, dedupeKey: candidateDedupeKey(cand) };
    }
    if (choice === 'probe') {
      const cand = {
        scope: 'project',
        type: 'probeCommand',
        match: { exe: cluster.exe },
        effect: { probe: true },
        reason,
        confidence,
        probabilities: decision.probabilities || null,
        evidence: baseEvidence,
        hasFeedbackEvidence: Boolean(cluster.hasFeedback),
        contextOnlyEvidence: false,
      };
      return { ...cand, dedupeKey: candidateDedupeKey(cand) };
    }
    if (choice === 'other' && cluster.hasFeedback) {
      const match = { exe: cluster.exe, ...(cluster.args?.length ? { args: cluster.args } : {}) };
      const cand = {
        scope: 'project',
        type: 'verifyCommand',
        match,
        effect: { tier: 'none' },
        reason,
        confidence,
        probabilities: decision.probabilities || null,
        evidence: baseEvidence,
        hasFeedbackEvidence: true,
        contextOnlyEvidence: false,
      };
      return { ...cand, dedupeKey: candidateDedupeKey(cand) };
    }
    return null;
  }

  if (cluster.kind === 'path') {
    if (choice !== 'code' && choice !== 'doc' && choice !== 'ignore') return null;
    const cand = {
      scope: 'project',
      type: 'pathClass',
      match: { glob: [cluster.glob] },
      effect: { class: choice },
      reason,
      confidence,
      probabilities: decision.probabilities || null,
      evidence: baseEvidence,
      hasFeedbackEvidence: Boolean(cluster.hasFeedback),
      contextOnlyEvidence: false,
    };
    if (isBuiltinRedundantCandidate(cand)) return null;
    return { ...cand, dedupeKey: candidateDedupeKey(cand) };
  }

  return null;
}

function isHighImpactDecisionCandidate(candidate) {
  const scope = candidate?.scope || 'project';
  if (scope === 'global') return true;
  if (candidate?.type === 'projectMode') return true;
  if (candidate?.type === 'fileDependency') return true;
  if (candidate?.type === 'pathClass' && candidate?.effect?.class === 'code') return true;
  return false;
}

/**
 * Calibrated probability routing strictly layered on top of G1–G6 safety gates
 * and the 30-day user revocation blacklist (`evaluateCandidate`).
 *
 * - Any G1–G6 / revocation / user-conflict rejection ALWAYS rejects.
 * - confidence > 0.90 && !highImpact && passes G1–G6 -> 'auto-apply'
 * - 0.60 <= confidence <= 0.90 (or highImpact with confidence >= 0.60) -> 'suggestion'
 * - confidence < 0.60 -> 'watch'
 *
 * @param {{
 *   candidate: object,
 *   confidence: number,
 *   projectId?: string,
 *   reminderLog?: object[],
 *   feedback?: object[],
 *   revokedKeys?: Set<string> | string[],
 *   userKeys?: Set<string> | string[],
 *   goldenCheck?: Function,
 * }} params
 */
export function routeDecisionCandidate({
  candidate,
  confidence,
  projectId = '',
  reminderLog = [],
  feedback = [],
  revokedKeys = new Set(),
  userKeys = new Set(),
  goldenCheck,
} = {}) {
  const evaluation = evaluateCandidate({
    candidate,
    projectId,
    reminderLog,
    feedback,
    revokedKeys,
    userKeys,
    goldenCheck,
  });

  const conf = Number.isFinite(Number(confidence))
    ? Math.max(0, Math.min(1, Number(confidence)))
    : 0;

  // Hard safety gates (G1–G6, user-rule conflict, 30-day revocation cooldown) always win.
  if (evaluation.verdict === 'reject') {
    return {
      verdict: 'reject',
      reason: evaluation.reason,
      confidence: conf,
      replay: evaluation.replay,
    };
  }

  const highImpact = isHighImpactDecisionCandidate(candidate);

  if (conf < DECISION_SUGGESTION_THRESHOLD) {
    return {
      verdict: 'watch',
      reason: 'decision-low-confidence-watch',
      confidence: conf,
      replay: evaluation.replay,
    };
  }

  if (highImpact) {
    return {
      verdict: 'suggestion',
      reason: 'decision-high-impact-needs-approval',
      confidence: conf,
      replay: evaluation.replay,
    };
  }

  if (conf > DECISION_AUTO_APPLY_THRESHOLD) {
    return {
      verdict: 'auto-apply',
      reason: 'decision-high-confidence-auto-apply',
      confidence: conf,
      replay: evaluation.replay,
    };
  }

  return {
    verdict: 'suggestion',
    reason: 'decision-medium-confidence-suggestion',
    confidence: conf,
    replay: evaluation.replay,
  };
}

/**
 * Classify a single pre-clustered item with the configured decision model.
 */
export async function classifyClusterWithDecisionModel(services, target, cluster, opts = {}) {
  const { system, prompt, options } = buildDecisionPrompt(cluster);
  const res = await completeDecisionChoice(services, {
    target,
    system,
    prompt,
    options,
    maxTokens: opts.maxTokens ?? 160,
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
    env: opts.env,
    fetchImpl: opts.fetchImpl,
  });
  const candidate = decisionToCandidate(cluster, res);
  return {
    cluster,
    decision: res,
    candidate,
    inputTokens: totalInputTokens(res.usage),
    outputTokens: Number(res.usage?.outputTokens) || 0,
    latencyMs: Number(res.latencyMs) || 0,
  };
}

/**
 * Run deterministic pre-clustering + 3 closed-set classifiers for one project.
 */
export async function classifyProjectWithDecisionModel({
  services,
  target,
  projectId,
  projectName,
  detectedMode,
  effectiveMode,
  reminderLog,
  feedback,
  anchors,
  existingRules,
  maxClusters = MAX_DECISION_CLUSTERS_PER_PROJECT,
  timeoutMs,
  signal,
  env,
  fetchImpl,
}) {
  const clusters = clusterLearningCandidates({
    projectId,
    projectName,
    detectedMode,
    effectiveMode,
    reminderLog,
    feedback,
    anchors,
    existingRules,
    maxClusters,
  });

  const candidates = [];
  const results = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let totalLatencyMs = 0;

  for (const cluster of clusters) {
    const item = await classifyClusterWithDecisionModel(services, target, cluster, {
      timeoutMs,
      signal,
      env,
      fetchImpl,
    });
    inputTokens += item.inputTokens;
    outputTokens += item.outputTokens;
    totalLatencyMs += item.latencyMs;
    results.push(item);
    if (item.candidate) candidates.push(item.candidate);
  }

  return {
    clusters,
    results,
    candidates,
    classifications: results.length,
    inputTokens,
    outputTokens,
    totalLatencyMs,
  };
}
