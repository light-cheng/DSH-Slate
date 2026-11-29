import { createHash } from 'node:crypto';

export const SCHEMA_VERSION = 2;
export const MAX_OBSERVED_EXECUTIONS = 10;

const VALID_PRIORITIES = new Set(['P0', 'P1', 'P2']);
const VALID_WORK_STATUS = new Set(['planned', 'in_progress', 'blocked', 'done']);
const VALID_CHECK_STATE = new Set(['todo', 'running', 'passed', 'failed']);
const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2 };
const MAX_ACTIVITY_ENTRIES = 20;
const MAX_REPORT_EVENTS = 100;
const MAX_OBSERVED_SUMMARY_CHARS = 360;

function createDomainError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Derive a stable short SHA-256 hex prefix.
 * @param {string} input
 * @param {number} [len]
 * @returns {string}
 */
export function shortHash(input, len = 12) {
  return createHash('sha256').update(String(input)).digest('hex').slice(0, len);
}

/**
 * Format a DSH session id into a compact `#xxxxxxxx` display label.
 * Returns `''` when no session id is bound (e.g. a newly created manual task).
 * @param {string} sessionId
 * @returns {string}
 */
export function sessionLabel(sessionId) {
  const clean = String(sessionId || '').replace(/^session-/, '').trim();
  return clean ? `#${clean.slice(0, 8)}` : '';
}

function formatTaskActivity(task, message) {
  const label = sessionLabel(task?.primarySessionId);
  return label ? `${label}：${message}` : message;
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeCommandKey(cmd) {
  return String(cmd || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeCommandLoose(cmd) {
  return String(cmd || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\\+/g, '/')
    .replace(/['"`]/g, '')
    .toLowerCase();
}

function extractTestPathTokens(cmd) {
  const matches = String(cmd || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\\+/g, '/')
    .toLowerCase()
    .match(/[a-z0-9_./-]+\.(?:test|spec)\.[a-z0-9]+/g);
  return matches ? [...new Set(matches)] : [];
}

/**
 * Determine whether two shell commands refer to the same execution,
 * matching the normalization rules used in `evidence.js`.
 * @param {string} cmdA
 * @param {string} cmdB
 * @returns {boolean}
 */
export function commandsMatch(cmdA, cmdB) {
  const keyA = normalizeCommandKey(cmdA);
  const keyB = normalizeCommandKey(cmdB);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const looseA = normalizeCommandLoose(cmdA);
  const looseB = normalizeCommandLoose(cmdB);
  if (looseA === looseB) return true;
  if (looseA.length >= 4 && looseB.length >= 4 && (looseA.includes(looseB) || looseB.includes(looseA))) {
    return true;
  }

  const tokensA = extractTestPathTokens(cmdA);
  const tokensB = extractTestPathTokens(cmdB);
  if (tokensA.length > 0 && tokensB.length > 0) {
    if (tokensA.every((tok) => looseB.includes(tok)) || tokensB.every((tok) => looseA.includes(tok))) {
      return true;
    }
  }

  return false;
}

function normalizePriority(value, fallback = 'P1') {
  return VALID_PRIORITIES.has(value) ? value : fallback;
}

function normalizeWorkStatus(value, fallback = 'in_progress') {
  return VALID_WORK_STATUS.has(value) ? value : fallback;
}

function clampProgress(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function clampSummary(value, maxChars = MAX_OBSERVED_SUMMARY_CHARS) {
  const text = String(value || '').trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 3)}...`;
}

/**
 * Normalize acceptance criteria from either string or string[].
 * @param {unknown} raw
 * @returns {Array<string>}
 */
export function normalizeAcceptanceCriteria(raw) {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n|；|;/)
      .map((item) => item.replace(/^[-*•\d.]+\s*/, '').trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Clone a project state safely before mutation.
 * @param {object} project
 * @returns {object}
 */
export function cloneProject(project) {
  return structuredClone(project);
}

/**
 * Create an empty project state scoped to one canonical workspace path.
 * @param {string} workspacePath
 * @param {string} [now]
 */
export function createEmptyProject(workspacePath, now = new Date().toISOString()) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `proj-${shortHash(workspacePath, 16)}`,
    workspacePath,
    goal: '',
    acceptanceCriteria: [],
    manualOverrides: {
      goal: false,
      acceptanceCriteria: false,
    },
    sessionGoal: '',
    sessionAcceptanceCriteria: [],
    tasks: [],
    checks: [],
    issues: [],
    observedExecutions: [],
    reportEvents: [],
    activity: [],
    activityEntries: [],
    revision: 0,
    createdAt: now,
    updatedAt: null,
  };
}

function normalizeTaskRecord(task) {
  const sessionIds = Array.isArray(task?.sessionIds)
    ? [...new Set(task.sessionIds.map((id) => String(id || '').trim()).filter(Boolean))]
    : [];
  const primarySessionId = typeof task?.primarySessionId === 'string' && task.primarySessionId.trim()
    ? task.primarySessionId.trim()
    : (sessionIds[0] || '');
  const origin = task?.origin === 'manual' ? 'manual' : 'session';
  const archived = Boolean(task?.archived);
  const archivedAt = archived ? (task?.archivedAt || null) : null;
  const rawOverrides = task?.manualOverrides && typeof task.manualOverrides === 'object'
    ? task.manualOverrides
    : {};
  const rawSnapshot = task?.sessionSnapshot && typeof task.sessionSnapshot === 'object'
    ? { ...task.sessionSnapshot }
    : {};

  return {
    ...task,
    sessionIds,
    primarySessionId,
    origin,
    archived,
    archivedAt,
    userVerified: Boolean(task?.userVerified),
    userVerifiedAt: task?.userVerified ? (task?.userVerifiedAt || null) : null,
    manualOverrides: {
      title: Boolean(rawOverrides.title),
      priority: Boolean(rawOverrides.priority),
      progressEstimate: Boolean(rawOverrides.progressEstimate),
      nextDeliverable: Boolean(rawOverrides.nextDeliverable),
    },
    sessionSnapshot: rawSnapshot,
  };
}

function normalizeObservedRecord(entry) {
  const status = entry?.status === 'failed' ? 'failed' : 'passed';
  const exitCode = typeof entry?.exitCode === 'number' && Number.isFinite(entry.exitCode)
    ? entry.exitCode
    : (status === 'passed' ? 0 : null);
  return {
    id: String(entry?.id || ''),
    ...(entry?.callId ? { callId: String(entry.callId) } : {}),
    sessionId: String(entry?.sessionId || ''),
    toolName: String(entry?.toolName || 'bash'),
    command: String(entry?.command || ''),
    status,
    exitCode,
    outputSummary: clampSummary(entry?.outputSummary || ''),
    ...(entry?.outputRef ? { outputRef: String(entry.outputRef) } : {}),
    finishedAt: entry?.finishedAt || null,
    dismissed: Boolean(entry?.dismissed),
  };
}

/**
 * Losslessly normalize a v1 or v2 persisted project object without mutating the input.
 * When `upgradeSchema` is true (used by all write operations), bumps `schemaVersion` to 2.
 * @param {object} raw
 * @param {{ upgradeSchema?: boolean }} [options]
 * @returns {object}
 */
export function normalizeProject(raw, options = {}) {
  const upgradeSchema = Boolean(options.upgradeSchema);
  if (!raw || typeof raw !== 'object') {
    return createEmptyProject('');
  }
  const cloned = cloneProject(raw);
  const parsedVersion = Number(cloned.schemaVersion);
  const schemaVersion = upgradeSchema
    ? SCHEMA_VERSION
    : (Number.isInteger(parsedVersion) && parsedVersion >= 1 ? parsedVersion : 1);

  return {
    ...cloned,
    schemaVersion,
    id: cloned.id || `proj-${shortHash(cloned.workspacePath || '', 16)}`,
    workspacePath: String(cloned.workspacePath || ''),
    goal: typeof cloned.goal === 'string' ? cloned.goal : '',
    acceptanceCriteria: Array.isArray(cloned.acceptanceCriteria) ? cloned.acceptanceCriteria : [],
    manualOverrides: {
      goal: Boolean(cloned.manualOverrides?.goal),
      acceptanceCriteria: Boolean(cloned.manualOverrides?.acceptanceCriteria),
    },
    sessionGoal: typeof cloned.sessionGoal === 'string' ? cloned.sessionGoal : '',
    sessionAcceptanceCriteria: Array.isArray(cloned.sessionAcceptanceCriteria)
      ? cloned.sessionAcceptanceCriteria
      : [],
    tasks: Array.isArray(cloned.tasks) ? cloned.tasks.map(normalizeTaskRecord) : [],
    checks: Array.isArray(cloned.checks) ? cloned.checks : [],
    issues: Array.isArray(cloned.issues) ? cloned.issues : [],
    observedExecutions: Array.isArray(cloned.observedExecutions)
      ? cloned.observedExecutions.map(normalizeObservedRecord)
      : [],
    reportEvents: Array.isArray(cloned.reportEvents) ? cloned.reportEvents : [],
    activity: Array.isArray(cloned.activity) ? cloned.activity : [],
    activityEntries: Array.isArray(cloned.activityEntries)
      ? cloned.activityEntries.map(normalizeActivityEntry).filter(Boolean)
      : (Array.isArray(cloned.activity) ? cloned.activity.map(parseLegacyActivityEntry).filter(Boolean) : []),
    revision: Number.isFinite(Number(cloned.revision)) ? Number(cloned.revision) : 0,
    createdAt: cloned.createdAt || null,
    updatedAt: cloned.updatedAt ?? null,
  };
}

function normalizeActivityEntry(entry) {
  if (typeof entry === 'string') {
    return parseLegacyActivityEntry(entry);
  }
  if (!entry || typeof entry !== 'object') return null;
  const text = String(entry.text || '').trim();
  const kind = typeof entry.kind === 'string' && entry.kind.trim() ? entry.kind.trim() : '';
  const params = entry.params && typeof entry.params === 'object' ? { ...entry.params } : undefined;
  if (!text && !kind) return null;
  return {
    text,
    ...(kind ? { kind } : {}),
    ...(params ? { params } : {}),
  };
}

function parseLegacyActivityEntry(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (text === '你更新了项目目标与验收标准') {
    return { text, kind: 'goal_updated', params: {} };
  }
  if (text === '已恢复项目目标与验收标准的会话汇报值') {
    return { text, kind: 'goal_restored', params: {} };
  }
  let m;
  if ((m = text.match(/^你新建了任务「(.+)」$/))) {
    return { text, kind: 'task_created', params: { title: m[1] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你手动调整了「(.+)」$/))) {
    return { text, kind: 'task_updated', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?已恢复「(.+)」的会话汇报$/))) {
    return { text, kind: 'task_restored', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你标记「(.+)」已完成工作$/))) {
    return { text, kind: 'task_completed', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你确认「(.+)」验收通过$/))) {
    return { text, kind: 'task_verified', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你归档了已验收任务「(.+)」$/))) {
    return { text, kind: 'task_archived', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你取消归档了任务「(.+)」$/))) {
    return { text, kind: 'task_unarchived', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你删除了任务「(.+)」$/))) {
    return { text, kind: 'task_deleted', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?已将任务「(.+)」派发至新会话$/))) {
    return { text, kind: 'task_dispatched', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?已将任务「(.+)」派发至已有会话$/))) {
    return { text, kind: 'task_dispatched_existing', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你删除了验收记录「(.+)」$/))) {
    return { text, kind: 'check_deleted', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?问题「(.+)」已标记为已解决$/))) {
    return { text, kind: 'issue_resolved', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?问题「(.+)」已标记为待修$/))) {
    return { text, kind: 'issue_reopened', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?你删除了问题「(.+)」$/))) {
    return { text, kind: 'issue_deleted', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?将实测「(.+)」关联到「(.+)」$/))) {
    return { text, kind: 'observed_attached', params: { label: m[1] || '', checkTitle: m[2], taskTitle: m[3] } };
  }
  if ((m = text.match(/^(?:(#\S+)：)?更新「(.+)」$/))) {
    return { text, kind: 'session_reported_default', params: { label: m[1] || '', title: m[2] } };
  }
  if ((m = text.match(/^(#\S+)：(.+)$/))) {
    return { text, kind: 'session_reported', params: { label: m[1], summary: m[2] } };
  }
  return { text };
}

function isOutputRefReferenced(project, outputRef) {
  if (!outputRef) return false;
  if (project.checks.some((check) => check?.outputRef === outputRef)) return true;
  if (project.observedExecutions.some((obs) => obs?.outputRef === outputRef)) return true;
  return false;
}

function prependActivity(project, entry, meta = null) {
  if (project.activity[0] === entry) return;
  project.activity.unshift(entry);
  if (project.activity.length > MAX_ACTIVITY_ENTRIES) {
    project.activity.length = MAX_ACTIVITY_ENTRIES;
  }
  if (!Array.isArray(project.activityEntries)) {
    project.activityEntries = [];
  }
  const structured = meta && meta.kind
    ? { text: entry, kind: meta.kind, params: meta.params || {} }
    : parseLegacyActivityEntry(entry) || { text: entry };
  project.activityEntries.unshift(structured);
  if (project.activityEntries.length > MAX_ACTIVITY_ENTRIES) {
    project.activityEntries.length = MAX_ACTIVITY_ENTRIES;
  }
}

function resolveTaskId(project, input, sessionId) {
  const requestedId = typeof input.taskId === 'string' ? input.taskId.trim() : '';
  if (requestedId) {
    const byId = project.tasks.find((task) => task.id === requestedId);
    if (byId) return byId.id;
    return requestedId;
  }
  const titleKey = normalizeText(input.task);
  if (titleKey) {
    const byTitle = project.tasks.find(
      (task) => !task.archived && normalizeText(task.title) === titleKey
    );
    if (byTitle) return byTitle.id;
  }
  const ownUnverified = project.tasks.filter(
    (task) =>
      !task.archived &&
      task.primarySessionId === sessionId &&
      !evaluateTaskVerification(project, task).verified
  );
  if (ownUnverified.length === 1) {
    return ownUnverified[0].id;
  }
  const seed = `${sessionId}::${titleKey || `task-${project.tasks.length + 1}`}`;
  return `task-${shortHash(seed, 10)}`;
}

function stableCheckId(taskId, sessionId, rawCheck, index) {
  if (typeof rawCheck.id === 'string' && rawCheck.id.trim()) {
    return rawCheck.id.trim();
  }
  return `chk-${shortHash(`${taskId}::${sessionId}::${normalizeText(rawCheck.title)}::${index}`, 10)}`;
}

function sanitizeIssueTitle(rawTitle) {
  return String(rawTitle || '')
    .trim()
    .replace(/^(?:(?:\[\s*P[0-2]\s*\]|【\s*P[0-2]\s*】|P[0-2]\s*[:：\-·])\s*)+/i, '')
    .trim();
}

function stableIssueId(taskId, sessionId, rawIssue, index) {
  if (typeof rawIssue.id === 'string' && rawIssue.id.trim()) {
    return rawIssue.id.trim();
  }
  const titleKey = normalizeText(sanitizeIssueTitle(rawIssue.title)) || `issue-${index + 1}`;
  return `iss-${shortHash(`${taskId}::${sessionId}::${titleKey}`, 10)}`;
}

/**
 * Determine whether a task is verified based on FR-05 rules:
 * either explicit user confirmation OR at least one evidence-backed passed check
 * with zero failing checks for that task.
 * @param {object} project
 * @param {object} task
 * @returns {{ verified: boolean, verifiedBy: 'evidence' | 'user' | null, hasFailedCheck: boolean }}
 */
export function evaluateTaskVerification(project, task) {
  const taskChecks = project.checks.filter((check) => check.taskId === task.id);
  const hasFailedCheck = taskChecks.some((check) => check.state === 'failed');
  const hasEvidencePass = taskChecks.some(
    (check) => check.state === 'passed' && check.verifiedBy === 'evidence'
  );

  if (task.userVerified) {
    return { verified: true, verifiedBy: 'user', hasFailedCheck };
  }
  if (hasEvidencePass && !hasFailedCheck) {
    return { verified: true, verifiedBy: 'evidence', hasFailedCheck: false };
  }
  return { verified: false, verifiedBy: null, hasFailedCheck };
}

/**
 * Apply an authoritative session progress report to a project without overriding
 * any fields locked by user manual edits. Automatically absorbs matching passive
 * observed executions from the reporting session and binds real sessions to manual tasks.
 *
 * @param {object} current
 * @param {object} input
 * @param {{ sessionId: string, workspacePath: string, now?: string }} context
 */
export function applySessionReport(current, input, context) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const now = context.now || new Date().toISOString();
  const sessionId = String(context.sessionId);
  const label = sessionLabel(sessionId);
  const changedFields = [];

  if (typeof input.projectGoal === 'string' && input.projectGoal.trim()) {
    const incomingGoal = input.projectGoal.trim();
    project.sessionGoal = incomingGoal;
    if (!project.manualOverrides.goal && project.goal !== incomingGoal) {
      project.goal = incomingGoal;
      changedFields.push('goal');
    }
  }

  if (input.acceptanceCriteria !== undefined) {
    const incomingCriteria = normalizeAcceptanceCriteria(input.acceptanceCriteria);
    if (incomingCriteria.length > 0) {
      project.sessionAcceptanceCriteria = incomingCriteria;
      if (!project.manualOverrides.acceptanceCriteria) {
        project.acceptanceCriteria = incomingCriteria;
        changedFields.push('acceptanceCriteria');
      }
    }
  }

  const taskId = resolveTaskId(project, input, sessionId);
  const existingTask = project.tasks.find((task) => task.id === taskId);
  const incomingTitle = String(input.task || existingTask?.title || '未命名任务').trim();
  const incomingPriority = normalizePriority(
    input.priority,
    existingTask?.sessionSnapshot?.priority || existingTask?.priority || 'P1'
  );
  const incomingProgress = clampProgress(
    input.progressEstimate,
    existingTask?.sessionSnapshot?.progressEstimate ?? existingTask?.progressEstimate ?? 0
  );
  const incomingNext = typeof input.nextDeliverable === 'string' && input.nextDeliverable.trim()
    ? input.nextDeliverable.trim()
    : (existingTask?.sessionSnapshot?.nextDeliverable || existingTask?.nextDeliverable || '待定');
  const incomingWorkStatus = normalizeWorkStatus(
    input.workStatus,
    incomingProgress >= 100 ? 'done' : 'in_progress'
  );

  let task;
  if (existingTask) {
    task = existingTask;
    if (!task.sessionIds.includes(sessionId)) {
      task.sessionIds.push(sessionId);
      changedFields.push('sessionIds');
    }
    task.primarySessionId = sessionId;
    task.workStatus = incomingWorkStatus;
    task.sessionSnapshot = {
      title: incomingTitle,
      priority: incomingPriority,
      progressEstimate: incomingProgress,
      nextDeliverable: incomingNext,
    };
    if (!task.manualOverrides.title) {
      task.title = incomingTitle;
    }
    if (!task.manualOverrides.priority) {
      task.priority = incomingPriority;
    }
    if (!task.manualOverrides.progressEstimate) {
      task.progressEstimate = incomingProgress;
    }
    if (!task.manualOverrides.nextDeliverable) {
      task.nextDeliverable = incomingNext;
    }
    task.updatedAt = now;
    changedFields.push('task');
  } else {
    task = {
      id: taskId,
      projectId: project.id,
      title: incomingTitle,
      priority: incomingPriority,
      workStatus: incomingWorkStatus,
      progressEstimate: incomingProgress,
      nextDeliverable: incomingNext,
      sessionIds: [sessionId],
      primarySessionId: sessionId,
      origin: 'session',
      archived: false,
      archivedAt: null,
      userVerified: false,
      userVerifiedAt: null,
      manualOverrides: {
        title: false,
        priority: false,
        progressEstimate: false,
        nextDeliverable: false,
      },
      sessionSnapshot: {
        title: incomingTitle,
        priority: incomingPriority,
        progressEstimate: incomingProgress,
        nextDeliverable: incomingNext,
      },
      createdAt: now,
      updatedAt: now,
    };
    project.tasks.push(task);
    changedFields.push('taskCreated');
  }

  if (Array.isArray(input.checks)) {
    const incomingCheckIds = new Set(
      input.checks.map((c) => (typeof c?.id === 'string' ? c.id.trim() : '')).filter(Boolean)
    );
    const incomingExecutedRawCommands = input.checks
      .filter((c) => (c?.state === 'passed' || c?.state === 'failed') && c?.command)
      .map((c) => String(c.command))
      .filter(Boolean);
    const incomingExecutedCommands = new Set(
      incomingExecutedRawCommands.map((cmd) => normalizeCommandKey(cmd)).filter(Boolean)
    );
    const incomingExecutedTitles = new Set(
      input.checks
        .filter((c) => (c?.state === 'passed' || c?.state === 'failed') && c?.title)
        .map((c) => normalizeText(c.title))
        .filter(Boolean)
    );
    const hasExecutedCheck = input.checks.some(
      (c) => c?.state === 'passed' || c?.state === 'failed'
    );
    const hasEvidencePass = input.checks.some(
      (c) => c?.state === 'passed' && c?.verifiedBy === 'evidence'
    );
    const hasIncomingFailure = input.checks.some((c) => c?.state === 'failed');
    project.checks = project.checks.filter((check) => {
      if (check.taskId === taskId && check.sourceSessionId === sessionId) return false;
      if (check.taskId === taskId && incomingCheckIds.has(check.id)) return false;
      if (
        hasExecutedCheck &&
        check.taskId === taskId &&
        check.state === 'todo' &&
        !check.evidenceMatched
      ) {
        return false;
      }
      if (check.taskId === taskId && check.state === 'failed') {
        const cmdKey = normalizeCommandKey(check.command);
        const titleKey = normalizeText(check.title);
        if (
          (cmdKey && incomingExecutedCommands.has(cmdKey)) ||
          (titleKey && incomingExecutedTitles.has(titleKey)) ||
          (hasEvidencePass && !hasIncomingFailure && incomingWorkStatus === 'done')
        ) {
          return false;
        }
      }
      return true;
    });
    input.checks.forEach((rawCheck, index) => {
      const checkId = stableCheckId(taskId, sessionId, rawCheck, index);
      const state = VALID_CHECK_STATE.has(rawCheck.state) ? rawCheck.state : 'todo';
      project.checks.push({
        id: checkId,
        projectId: project.id,
        taskId,
        title: String(rawCheck.title || `检查 ${index + 1}`).trim(),
        state,
        ...(rawCheck.command ? { command: String(rawCheck.command) } : {}),
        ...(rawCheck.exitCode !== undefined ? { exitCode: rawCheck.exitCode } : {}),
        outputSummary: String(rawCheck.outputSummary || rawCheck.note || '').trim(),
        ...(rawCheck.outputRef ? { outputRef: String(rawCheck.outputRef) } : {}),
        sourceSessionId: sessionId,
        ...(rawCheck.verifiedBy ? { verifiedBy: rawCheck.verifiedBy } : {}),
        evidenceMatched: Boolean(rawCheck.evidenceMatched),
        startedAt: rawCheck.startedAt || now,
        finishedAt: rawCheck.finishedAt ?? (state === 'passed' || state === 'failed' ? now : null),
      });
    });

    // Auto-absorb passive observed executions from this session that match reported executed checks.
    if (incomingExecutedRawCommands.length > 0 && project.observedExecutions.length > 0) {
      project.observedExecutions = project.observedExecutions.filter((obs) => {
        if (obs.sessionId !== sessionId) return true;
        return !incomingExecutedRawCommands.some((cmd) => commandsMatch(obs.command, cmd));
      });
    }

    changedFields.push('checks');
  }

  if (Array.isArray(input.issues)) {
    const incomingIds = new Set();
    input.issues.forEach((rawIssue, index) => {
      const issueId = stableIssueId(taskId, sessionId, rawIssue, index);
      incomingIds.add(issueId);
      const status = rawIssue.status === 'resolved' ? 'resolved' : 'open';
      const cleanTitle = sanitizeIssueTitle(rawIssue.title);
      const existingIssue = project.issues.find((item) => item.id === issueId);
      if (existingIssue) {
        existingIssue.taskId = taskId;
        existingIssue.severity = normalizePriority(rawIssue.severity, existingIssue.severity);
        existingIssue.title = cleanTitle || existingIssue.title;
        existingIssue.detail = String(rawIssue.detail ?? existingIssue.detail).trim();
        existingIssue.status = status;
        existingIssue.sourceSessionId = sessionId;
        existingIssue.resolvedAt = status === 'resolved' ? (existingIssue.resolvedAt || now) : null;
      } else {
        project.issues.push({
          id: issueId,
          projectId: project.id,
          taskId,
          severity: normalizePriority(rawIssue.severity, 'P1'),
          title: cleanTitle || '未命名问题',
          detail: String(rawIssue.detail || '').trim(),
          status,
          sourceSessionId: sessionId,
          createdAt: now,
          resolvedAt: status === 'resolved' ? now : null,
        });
      }
    });

    // Mark previously open issues from this same (taskId, sessionId) omitted in the new snapshot as resolved.
    for (const issue of project.issues) {
      if (
        issue.taskId === taskId &&
        issue.sourceSessionId === sessionId &&
        issue.status === 'open' &&
        !incomingIds.has(issue.id)
      ) {
        issue.status = 'resolved';
        issue.resolvedAt = now;
      }
    }
    changedFields.push('issues');
  }

  const customSummary = typeof input.summary === 'string' ? input.summary.trim() : '';
  const summary = customSummary || `更新「${task.title}」`;

  project.reportEvents.push({
    id: `evt-${shortHash(`${sessionId}::${now}::${project.revision + 1}`, 10)}`,
    sessionId,
    taskId,
    changedFields,
    timestamp: now,
  });
  if (project.reportEvents.length > MAX_REPORT_EVENTS) {
    project.reportEvents.splice(0, project.reportEvents.length - MAX_REPORT_EVENTS);
  }

  prependActivity(
    project,
    `${label}：${summary}`,
    customSummary
      ? { kind: 'session_reported', params: { label, summary: customSummary } }
      : { kind: 'session_reported_default', params: { label, title: task.title } }
  );
  project.revision += 1;
  project.updatedAt = now;

  return { project, taskId };
}

/**
 * Edit project goal and acceptance criteria manually and lock them against silent overwrite.
 */
export function updateGoal(current, { goal, acceptanceCriteria }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  if (typeof goal === 'string') {
    project.goal = goal.trim();
    project.manualOverrides.goal = true;
  }
  if (acceptanceCriteria !== undefined) {
    project.acceptanceCriteria = normalizeAcceptanceCriteria(acceptanceCriteria);
    project.manualOverrides.acceptanceCriteria = true;
  }
  prependActivity(project, '你更新了项目目标与验收标准', { kind: 'goal_updated', params: {} });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Clear manual overrides on project goal and acceptance criteria and restore session values if present.
 */
export function restoreGoal(current, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  project.manualOverrides.goal = false;
  project.manualOverrides.acceptanceCriteria = false;
  if (project.sessionGoal) {
    project.goal = project.sessionGoal;
  }
  if (project.sessionAcceptanceCriteria.length > 0) {
    project.acceptanceCriteria = [...project.sessionAcceptanceCriteria];
  }
  prependActivity(project, '已恢复项目目标与验收标准的会话汇报值', { kind: 'goal_restored', params: {} });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Manually create a planned task from the sidebar (`origin: 'manual'`, `sessionIds: []`).
 * Later session reports targeting this `taskId` automatically bind real `sessionId`s.
 */
export function createTask(current, { title, priority, nextDeliverable }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    throw createDomainError('slate/invalid-task', 'Task title is required');
  }
  const normalizedPriority = normalizePriority(priority, 'P1');
  const cleanNext = String(nextDeliverable || '').trim();

  let seq = 0;
  let taskId = '';
  do {
    const seed = `manual::${now}::${project.revision + 1}::${project.tasks.length + 1}::${seq}::${cleanTitle}`;
    taskId = `task-${shortHash(seed, 10)}`;
    seq += 1;
  } while (project.tasks.some((item) => item.id === taskId));

  project.tasks.push({
    id: taskId,
    projectId: project.id,
    title: cleanTitle,
    priority: normalizedPriority,
    workStatus: 'planned',
    progressEstimate: 0,
    nextDeliverable: cleanNext,
    sessionIds: [],
    primarySessionId: '',
    origin: 'manual',
    archived: false,
    archivedAt: null,
    userVerified: false,
    userVerifiedAt: null,
    manualOverrides: {
      title: false,
      priority: false,
      progressEstimate: false,
      nextDeliverable: false,
    },
    sessionSnapshot: {},
    createdAt: now,
    updatedAt: now,
  });

  prependActivity(project, `你新建了任务「${cleanTitle}」`, { kind: 'task_created', params: { title: cleanTitle } });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Manually adjust task title, priority, progressEstimate, and/or nextDeliverable.
 */
export function updateTask(
  current,
  { taskId, title, priority, progressEstimate, nextDeliverable },
  now = new Date().toISOString()
) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);

  if (title !== undefined) {
    const cleanTitle = String(title).trim();
    if (cleanTitle) {
      if (task.origin !== 'manual' && !task.manualOverrides.title && task.sessionSnapshot.title === undefined) {
        task.sessionSnapshot.title = task.title;
      }
      task.title = cleanTitle;
      task.manualOverrides.title = true;
    }
  }
  if (priority !== undefined && VALID_PRIORITIES.has(priority)) {
    task.priority = priority;
    task.manualOverrides.priority = true;
  }
  if (progressEstimate !== undefined) {
    task.progressEstimate = clampProgress(progressEstimate, task.progressEstimate);
    task.manualOverrides.progressEstimate = true;
  }
  if (nextDeliverable !== undefined) {
    task.nextDeliverable = String(nextDeliverable).trim() || task.nextDeliverable;
    task.manualOverrides.nextDeliverable = true;
  }

  task.updatedAt = now;
  prependActivity(project, formatTaskActivity(task, `你手动调整了「${task.title}」`), {
    kind: 'task_updated',
    params: { label: sessionLabel(task.primarySessionId), title: task.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Revert manual overrides for a task back to the latest session-reported snapshot.
 */
export function restoreTask(current, { taskId, fields }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);

  const targets = Array.isArray(fields) && fields.length > 0
    ? fields
    : ['title', 'priority', 'progressEstimate', 'nextDeliverable'];

  for (const field of targets) {
    if (field in task.manualOverrides) {
      task.manualOverrides[field] = false;
      if (task.sessionSnapshot && task.sessionSnapshot[field] !== undefined) {
        task[field] = task.sessionSnapshot[field];
      }
    }
  }

  task.updatedAt = now;
  prependActivity(project, formatTaskActivity(task, `已恢复「${task.title}」的会话汇报`), {
    kind: 'task_restored',
    params: { label: sessionLabel(task.primarySessionId), title: task.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Mark a task as work-completed (`workStatus = 'done'`).
 * Per FR-05 and AC-04, completion NEVER automatically verifies the task.
 */
export function completeTask(current, { taskId }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);

  task.workStatus = 'done';
  task.updatedAt = now;
  prependActivity(project, formatTaskActivity(task, `你标记「${task.title}」已完成工作`), {
    kind: 'task_completed',
    params: { label: sessionLabel(task.primarySessionId), title: task.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Explicitly record user acceptance confirmation for a task.
 */
export function verifyTask(current, { taskId }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);

  task.userVerified = true;
  task.userVerifiedAt = now;
  task.updatedAt = now;
  prependActivity(project, formatTaskActivity(task, `你确认「${task.title}」验收通过`), {
    kind: 'task_verified',
    params: { label: sessionLabel(task.primarySessionId), title: task.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Archive a verified task or unarchive an archived task while keeping all
 * historical verification checks and issues intact for traceability.
 */
export function archiveTask(current, { taskId, archived = true }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);

  const shouldArchive = archived !== false;
  if (shouldArchive) {
    const verification = evaluateTaskVerification(project, task);
    if (!verification.verified) {
      throw createDomainError('slate/task-not-verified', `Only verified tasks can be archived: ${taskId}`);
    }
    task.archived = true;
    task.archivedAt = task.archivedAt || now;
    prependActivity(project, formatTaskActivity(task, `你归档了已验收任务「${task.title}」`), {
      kind: 'task_archived',
      params: { label: sessionLabel(task.primarySessionId), title: task.title },
    });
  } else {
    task.archived = false;
    task.archivedAt = null;
    prependActivity(project, formatTaskActivity(task, `你取消归档了任务「${task.title}」`), {
      kind: 'task_unarchived',
      params: { label: sessionLabel(task.primarySessionId), title: task.title },
    });
  }

  task.updatedAt = now;
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Bind a newly dispatched execution session onto an existing task so the task
 * immediately reflects its live session ID, switches `planned` -> `in_progress`,
 * and shows live running state in the sidebar.
 *
 * @param {object} current
 * @param {{ taskId: string, sessionId: string }} input
 * @param {string} [now]
 * @returns {object}
 */
export function linkTaskSession(current, { taskId, sessionId, reused = false }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);
  const cleanSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!cleanSessionId) {
    throw createDomainError('slate/invalid-params', 'Session ID is required');
  }

  if (!task.sessionIds.includes(cleanSessionId)) {
    task.sessionIds.push(cleanSessionId);
  }
  if (!task.primarySessionId) {
    task.primarySessionId = cleanSessionId;
  }
  if (task.workStatus === 'planned') {
    task.workStatus = 'in_progress';
  }
  task.updatedAt = now;

  const label = sessionLabel(cleanSessionId);
  const msg = reused
    ? `已将任务「${task.title}」派发至已有会话`
    : `已将任务「${task.title}」派发至新会话`;
  prependActivity(project, label ? `${label}：${msg}` : msg, {
    kind: reused ? 'task_dispatched_existing' : 'task_dispatched',
    params: { label, title: task.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Compact a multi-line or chained shell command into a concise single-line title
 * suitable for check rows and activity logs without altering the stored raw command.
 *
 * @param {string} command
 * @param {number} [maxLen=72]
 * @returns {string}
 */
export function compactCommandTitle(command, maxLen = 72) {
  const singleLine = String(command || '').replace(/\s+/g, ' ').trim();
  if (!singleLine || singleLine.length <= maxLen) return singleLine;
  const slice = singleLine.slice(0, Math.max(1, maxLen - 1));
  const cut = slice.lastIndexOf(' ');
  const prefix = cut >= Math.floor(maxLen * 0.5) ? slice.slice(0, cut) : slice;
  return `${prefix.replace(/[;|&,\s]+$/, '')}…`;
}

/**
 * Delete a task and remove its attached verification checks while preserving
 * workspace issues (detaching any matching `issue.taskId` back to `null`).
 */
export function deleteTask(current, { taskId }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const index = project.tasks.findIndex((item) => item.id === taskId);
  if (index < 0) throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);

  const [removed] = project.tasks.splice(index, 1);
  project.checks = project.checks.filter((check) => check.taskId !== taskId);
  for (const issue of project.issues) {
    if (issue.taskId === taskId) {
      issue.taskId = null;
    }
  }
  prependActivity(project, formatTaskActivity(removed, `你删除了任务「${removed.title}」`), {
    kind: 'task_deleted',
    params: { label: sessionLabel(removed.primarySessionId), title: removed.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Delete a single verification check record while keeping the parent task,
 * other checks, and issues intact. Derived task verification and priority focus
 * recalculate automatically from remaining checks.
 *
 * @param {object} current
 * @param {{ checkId: string }} input
 * @param {string} [now]
 * @returns {object}
 */
export function deleteCheck(current, { checkId }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const index = project.checks.findIndex((item) => item.id === checkId);
  if (index < 0) throw createDomainError('slate/check-not-found', `Unknown check: ${checkId}`);

  const [removed] = project.checks.splice(index, 1);
  const label = sessionLabel(removed.sourceSessionId);
  const displayTitle = compactCommandTitle(removed.title || removed.command || removed.id, 60);
  const msg = `你删除了验收记录「${displayTitle}」`;
  prependActivity(project, label ? `${label}：${msg}` : msg, {
    kind: 'check_deleted',
    params: { label, title: displayTitle },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Toggle issue resolution status (`open` or `resolved`).
 */
export function setIssueStatus(current, { issueId, status }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const issue = project.issues.find((item) => item.id === issueId);
  if (!issue) throw createDomainError('slate/issue-not-found', `Unknown issue: ${issueId}`);

  const nextStatus = status === 'resolved' ? 'resolved' : 'open';
  issue.status = nextStatus;
  issue.resolvedAt = nextStatus === 'resolved' ? now : null;
  const label = sessionLabel(issue.sourceSessionId);
  const msg = `问题「${issue.title}」已标记为${nextStatus === 'resolved' ? '已解决' : '待修'}`;
  prependActivity(project, label ? `${label}：${msg}` : msg, {
    kind: nextStatus === 'resolved' ? 'issue_resolved' : 'issue_reopened',
    params: { label, title: issue.title },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Delete a single issue record while preserving tasks, checks, and other issues.
 *
 * @param {object} current
 * @param {{ issueId: string }} input
 * @param {string} [now]
 * @returns {object}
 */
export function deleteIssue(current, { issueId }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const index = project.issues.findIndex((item) => item.id === issueId);
  if (index < 0) throw createDomainError('slate/issue-not-found', `Unknown issue: ${issueId}`);

  const [removed] = project.issues.splice(index, 1);
  const label = sessionLabel(removed.sourceSessionId);
  const displayTitle = compactCommandTitle(removed.title || removed.id, 60);
  const msg = `你删除了问题「${displayTitle}」`;
  prependActivity(project, label ? `${label}：${msg}` : msg, {
    kind: 'issue_deleted',
    params: { label, title: displayTitle },
  });
  project.revision += 1;
  project.updatedAt = now;
  return project;
}

/**
 * Record one passively observed shell execution into the bounded sliding window
 * (max `MAX_OBSERVED_EXECUTIONS` = 10). Deduplicates by `callId`/`id` and skips
 * executions already covered by an executed check for the same session.
 *
 * @param {object} current
 * @param {object} execution
 * @param {string} [now]
 * @returns {{ project: object, recorded: boolean, observedId: string | null, evictedOutputRefs: Array<string> }}
 */
export function recordObservedExecution(current, execution, now = new Date().toISOString()) {
  const sessionId = String(execution?.sessionId || '').trim();
  const command = String(execution?.command || '').trim();
  const status = execution?.status === 'passed' || execution?.status === 'failed'
    ? execution.status
    : null;

  if (!sessionId || !command || !status) {
    return {
      project: normalizeProject(current),
      recorded: false,
      observedId: null,
      evictedOutputRefs: [],
    };
  }

  const project = normalizeProject(current, { upgradeSchema: true });
  const callId = typeof execution?.callId === 'string' && execution.callId.trim()
    ? execution.callId.trim()
    : '';
  const finishedAt = execution?.finishedAt || now;
  const observedId = typeof execution?.id === 'string' && execution.id.trim()
    ? execution.id.trim()
    : (callId
      ? `obs-${shortHash(`${sessionId}::${callId}`, 12)}`
      : `obs-${shortHash(`${sessionId}::${command}::${finishedAt}::${project.observedExecutions.length}`, 12)}`);

  const duplicate = project.observedExecutions.find(
    (item) => item.id === observedId || (callId && item.callId === callId && item.sessionId === sessionId)
  );
  if (duplicate) {
    return {
      project: normalizeProject(current),
      recorded: false,
      observedId: duplicate.id,
      evictedOutputRefs: [],
    };
  }

  const alreadyCovered = project.checks.some(
    (check) =>
      check.sourceSessionId === sessionId &&
      (check.state === 'passed' || check.state === 'failed') &&
      check.command &&
      commandsMatch(check.command, command)
  );
  if (alreadyCovered) {
    return {
      project: normalizeProject(current),
      recorded: false,
      observedId: null,
      evictedOutputRefs: [],
    };
  }

  const exitCode = typeof execution?.exitCode === 'number' && Number.isFinite(execution.exitCode)
    ? execution.exitCode
    : (status === 'passed' ? 0 : null);

  project.observedExecutions.push({
    id: observedId,
    ...(callId ? { callId } : {}),
    sessionId,
    toolName: String(execution?.toolName || 'bash').trim() || 'bash',
    command,
    status,
    exitCode,
    outputSummary: clampSummary(execution?.outputSummary || ''),
    ...(execution?.outputRef ? { outputRef: String(execution.outputRef) } : {}),
    finishedAt,
    dismissed: false,
  });

  const evicted = [];
  if (project.observedExecutions.length > MAX_OBSERVED_EXECUTIONS) {
    const overflow = project.observedExecutions.length - MAX_OBSERVED_EXECUTIONS;
    evicted.push(...project.observedExecutions.splice(0, overflow));
  }

  const evictedOutputRefs = [];
  for (const item of evicted) {
    if (item.outputRef && !isOutputRefReferenced(project, item.outputRef)) {
      evictedOutputRefs.push(item.outputRef);
    }
  }

  project.revision += 1;
  project.updatedAt = now;
  return {
    project,
    recorded: true,
    observedId,
    evictedOutputRefs,
  };
}

/**
 * Promote an observed shell execution into an evidence-backed VerificationCheck
 * bound to `taskId`, associate its real `sessionId` with the task, and remove it
 * from `observedExecutions`.
 *
 * @param {object} current
 * @param {{ observedId: string, taskId: string, title?: string }} input
 * @param {string} [now]
 * @returns {{ project: object, checkId: string }}
 */
export function attachObservedCheck(current, { observedId, taskId, title }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const obsIndex = project.observedExecutions.findIndex(
    (item) => item.id === observedId && !item.dismissed
  );
  if (obsIndex < 0) {
    throw createDomainError('slate/observed-not-found', `Unknown observed execution: ${observedId}`);
  }
  const task = project.tasks.find((item) => item.id === taskId);
  if (!task) {
    throw createDomainError('slate/task-not-found', `Unknown task: ${taskId}`);
  }

  const [observed] = project.observedExecutions.splice(obsIndex, 1);

  if (observed.sessionId) {
    if (!task.sessionIds.includes(observed.sessionId)) {
      task.sessionIds.push(observed.sessionId);
    }
    if (!task.primarySessionId) {
      task.primarySessionId = observed.sessionId;
    }
  }

  // Clean up unexecuted todo placeholders and superseded matching-command failures on this task (FR-06).
  project.checks = project.checks.filter((check) => {
    if (check.taskId !== taskId) return true;
    if (check.state === 'todo' && !check.evidenceMatched) return false;
    if (
      observed.status === 'passed' &&
      check.state === 'failed' &&
      check.command &&
      commandsMatch(check.command, observed.command)
    ) {
      return false;
    }
    return true;
  });

  const checkTitle = typeof title === 'string' && title.trim()
    ? title.trim()
    : compactCommandTitle(observed.command);
  let seq = 0;
  let checkId = '';
  do {
    const seed = `${taskId}::${observed.sessionId}::${observed.id}::${seq}`;
    checkId = `chk-${shortHash(seed, 10)}`;
    seq += 1;
  } while (project.checks.some((check) => check.id === checkId));

  project.checks.push({
    id: checkId,
    projectId: project.id,
    taskId,
    title: checkTitle,
    state: observed.status,
    command: observed.command,
    exitCode: observed.exitCode,
    outputSummary: observed.outputSummary,
    ...(observed.outputRef ? { outputRef: observed.outputRef } : {}),
    sourceSessionId: observed.sessionId,
    ...(observed.status === 'passed' ? { verifiedBy: 'evidence' } : {}),
    evidenceMatched: true,
    startedAt: observed.finishedAt || now,
    finishedAt: observed.finishedAt || now,
  });

  task.updatedAt = now;
  const label = sessionLabel(observed.sessionId);
  const msg = `将实测「${checkTitle}」关联到「${task.title}」`;
  prependActivity(project, label ? `${label}：${msg}` : msg, {
    kind: 'observed_attached',
    params: { label, checkTitle, taskTitle: task.title },
  });
  project.revision += 1;
  project.updatedAt = now;

  return { project, checkId };
}

/**
 * Dismiss and remove one observed execution entry and return its now-unreferenced
 * `outputRef` (or `null`) so callers can prune the orphan output file.
 *
 * @param {object} current
 * @param {{ observedId: string }} input
 * @param {string} [now]
 * @returns {{ project: object, dismissedId: string, removedOutputRef: string | null }}
 */
export function dismissObservedExecution(current, { observedId }, now = new Date().toISOString()) {
  const project = normalizeProject(current, { upgradeSchema: true });
  const obsIndex = project.observedExecutions.findIndex((item) => item.id === observedId);
  if (obsIndex < 0) {
    throw createDomainError('slate/observed-not-found', `Unknown observed execution: ${observedId}`);
  }

  const [removed] = project.observedExecutions.splice(obsIndex, 1);
  const removedOutputRef = removed.outputRef && !isOutputRefReferenced(project, removed.outputRef)
    ? removed.outputRef
    : null;

  project.revision += 1;
  project.updatedAt = now;
  return {
    project,
    dismissedId: observedId,
    removedOutputRef,
  };
}

function selectPriorityFocus(project, tasksById) {
  const candidates = [];

  for (const issue of project.issues) {
    if (issue.status !== 'open') continue;
    const ownerTask = issue.taskId ? tasksById.get(issue.taskId) : null;
    if (ownerTask?.archived) continue;
    const rank = issue.severity === 'P0' ? 0 : issue.severity === 'P1' ? 2 : 3;
    candidates.push({
      rank,
      kind: 'issue',
      id: issue.id,
      severity: issue.severity,
      title: sanitizeIssueTitle(issue.title) || issue.title,
      detail: issue.detail,
      taskId: issue.taskId || null,
      taskTitle: ownerTask?.title || '',
      sourceSessionId: issue.sourceSessionId,
      sourceLabel: sessionLabel(issue.sourceSessionId),
      timestamp: issue.createdAt || '',
    });
  }

  for (const check of project.checks) {
    if (check.state !== 'failed') continue;
    const ownerTask = check.taskId ? tasksById.get(check.taskId) : null;
    if (ownerTask?.verified || ownerTask?.archived) continue;
    candidates.push({
      rank: 1,
      kind: 'check',
      id: check.id,
      severity: '失败',
      title: check.title,
      detail: check.outputSummary || '',
      taskId: check.taskId || null,
      taskTitle: ownerTask?.title || '',
      sourceSessionId: check.sourceSessionId,
      sourceLabel: sessionLabel(check.sourceSessionId),
      timestamp: check.finishedAt || check.startedAt || '',
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.rank - b.rank || b.timestamp.localeCompare(a.timestamp));
  const top = candidates[0];
  return {
    kind: top.kind,
    id: top.id,
    severity: top.severity,
    title: top.title,
    detail: top.detail,
    taskId: top.taskId,
    taskTitle: top.taskTitle,
    sourceSessionId: top.sourceSessionId,
    sourceLabel: top.sourceLabel,
  };
}

/**
 * Project the persisted domain record into the UI-ready view object consumed by the sidebar.
 * Accepts both v1 and v2 persisted project records without mutating input.
 * @param {object} rawProject
 */
export function buildProjectView(rawProject) {
  const project = normalizeProject(rawProject);
  const tasksById = new Map();
  const enrichedTasks = project.tasks.map((task) => {
    const verification = evaluateTaskVerification(project, task);
    const hasManualOverride = Boolean(
      task.manualOverrides?.title ||
      task.manualOverrides?.priority ||
      task.manualOverrides?.progressEstimate ||
      task.manualOverrides?.nextDeliverable
    );
    const enriched = {
      ...task,
      origin: task.origin,
      archived: task.archived,
      archivedAt: task.archivedAt,
      primaryLabel: sessionLabel(task.primarySessionId),
      sessionLabels: (task.sessionIds || []).map((id) => ({ id, label: sessionLabel(id) })),
      verified: verification.verified,
      verifiedBy: verification.verifiedBy,
      hasFailedCheck: verification.hasFailedCheck,
      hasManualOverride,
    };
    tasksById.set(task.id, enriched);
    return enriched;
  });

  enrichedTasks.sort((a, b) => {
    const pDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
    if (pDiff !== 0) return pDiff;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });

  const activeTasks = enrichedTasks.filter((t) => !t.archived);
  const archivedTasks = enrichedTasks.filter((t) => t.archived);

  const enrichedChecks = project.checks.map((check) => ({
    ...check,
    sourceLabel: sessionLabel(check.sourceSessionId),
    taskTitle: tasksById.get(check.taskId)?.title || '',
  }));

  const enrichedIssues = project.issues.map((issue) => ({
    ...issue,
    title: sanitizeIssueTitle(issue.title) || issue.title,
    sourceLabel: sessionLabel(issue.sourceSessionId),
    taskTitle: issue.taskId ? (tasksById.get(issue.taskId)?.title || '') : '',
  }));
  enrichedIssues.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
    const pDiff = (PRIORITY_RANK[a.severity] ?? 9) - (PRIORITY_RANK[b.severity] ?? 9);
    if (pDiff !== 0) return pDiff;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  const enrichedObserved = project.observedExecutions
    .filter((item) => !item.dismissed)
    .map((item, idx) => ({
      ...item,
      sourceLabel: sessionLabel(item.sessionId),
      _order: idx,
    }))
    .sort((a, b) => String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')) || b._order - a._order)
    .map(({ _order, ...rest }) => rest);

  const inProgressCount = activeTasks.filter((t) => t.workStatus !== 'done').length;
  const awaitingAcceptanceCount = activeTasks.filter((t) => t.workStatus === 'done' && !t.verified).length;
  const openIssuesCount = enrichedIssues.filter((i) => i.status === 'open').length;
  const verifiedCount = activeTasks.filter((t) => t.verified).length;

  const verifiedActiveTasks = activeTasks.filter((t) => t.verified);
  let latestVerified = null;
  if (verifiedActiveTasks.length > 0) {
    const scored = verifiedActiveTasks.map((task) => {
      const passedChecks = enrichedChecks.filter((c) => c.taskId === task.id && c.state === 'passed');
      const latestCheck = passedChecks.at(-1);
      const stamp = task.userVerifiedAt || latestCheck?.finishedAt || task.updatedAt || '';
      return { task, latestCheck, stamp };
    });
    scored.sort((a, b) => String(b.stamp).localeCompare(String(a.stamp)));
    const winner = scored[0];
    latestVerified = {
      taskId: winner.task.id,
      title: winner.task.title,
      sessionId: winner.task.primarySessionId,
      sessionLabel: winner.task.primaryLabel,
      evidence: winner.latestCheck?.outputSummary || (winner.task.verifiedBy === 'user' ? '已由用户确认验收通过' : '已有通过证据'),
    };
  }

  return {
    schemaVersion: project.schemaVersion,
    id: project.id,
    workspacePath: project.workspacePath,
    goal: project.goal,
    acceptanceCriteria: project.acceptanceCriteria,
    manualOverrides: project.manualOverrides,
    hasGoalOverride: Boolean(project.manualOverrides?.goal || project.manualOverrides?.acceptanceCriteria),
    tasks: enrichedTasks,
    activeTasks,
    archivedTasks,
    checks: enrichedChecks,
    issues: enrichedIssues,
    observedExecutions: enrichedObserved,
    activity: project.activity,
    activityEntries: project.activityEntries,
    summary: {
      inProgressCount,
      awaitingAcceptanceCount,
      openIssuesCount,
      verifiedCount,
      archivedCount: archivedTasks.length,
      totalTasks: activeTasks.length,
    },
    priorityItem: selectPriorityFocus(project, tasksById),
    latestVerified,
    revision: project.revision,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}
