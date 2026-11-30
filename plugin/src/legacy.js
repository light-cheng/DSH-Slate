/**
 * Legacy (0.1.2 `schemaVersion: 1` and unreleased local `schemaVersion: 2`) records:
 * read-only normalization, goal migration into v3 state (SPEC §2.9.3) and the
 * read-only "旧版记录" listing / Markdown export (§2.9.4).
 *
 * Legacy files are never modified, deleted or moved.
 */

import { createHash } from 'node:crypto';
import { formatDeliveryMarkdown, formatGoalMarkdown, safeWorkspaceName } from './export.js';
import { projectIdentity } from './vendor/project-scope.js';
import {
  canonicalizeWorkspacePath,
  createEmptyProjectState,
  createStoreError,
  GOAL_CRITERIA_MAX,
  GOAL_CRITERION_MAX,
  GOAL_TEXT_MAX,
  isLegacyKey,
  isProjectId,
  workspaceKey,
} from './store.js';

/** Highest legacy schema the normalizer understands (local unreleased 0.2.0). */
export const SCHEMA_VERSION = 2;
const MAX_OBSERVED_SUMMARY_CHARS = 360;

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

// ---------------------------------------------------------------------------
// Migration (SPEC §2.9.3)
// ---------------------------------------------------------------------------

function clampLine(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) : text;
}

/**
 * Parse one legacy file's JSON into a normalized record, or null when it is not a
 * readable v1/v2 project (missing `workspacePath`, wrong shape, normalizer throws).
 * @param {unknown} raw
 * @returns {object | null}
 */
export function readLegacyRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.workspacePath !== 'string' || !raw.workspacePath.trim()) return null;
  try {
    return normalizeProject(raw, { upgradeSchema: false });
  } catch {
    return null;
  }
}

/**
 * Pick the legacy goal to migrate (pure).
 * 1. Files with `manualOverrides.goal === true` and a non-empty goal, newest `updatedAt` first;
 * 2. otherwise the newest file with a non-empty goal.
 * `acceptanceCriteria` follow the chosen file.
 * @param {Array<{ key: string, project: object }>} records
 * @returns {{ key: string, schemaVersion: number, text: string, criteria: string[] } | null}
 */
export function selectLegacyGoal(records) {
  const withGoal = (Array.isArray(records) ? records : []).filter(
    (r) => r && r.project && typeof r.project.goal === 'string' && r.project.goal.trim()
  );
  if (withGoal.length === 0) return null;
  const manual = withGoal.filter((r) => r.project.manualOverrides?.goal === true);
  const pool = manual.length > 0 ? manual : withGoal;
  const newest = [...pool].sort((a, b) => {
    const diff = String(b.project.updatedAt || '').localeCompare(String(a.project.updatedAt || ''));
    return diff !== 0 ? diff : String(a.key).localeCompare(String(b.key));
  })[0];
  const criteria = normalizeAcceptanceCriteria(newest.project.acceptanceCriteria)
    .map((item) => clampLine(item, GOAL_CRITERION_MAX))
    .filter(Boolean)
    .slice(0, GOAL_CRITERIA_MAX);
  return {
    key: newest.key,
    schemaVersion: Number(newest.project.schemaVersion) || 1,
    text: clampLine(newest.project.goal, GOAL_TEXT_MAX),
    criteria,
  };
}

/**
 * Build the first v3 state for a project from its legacy records (pure).
 * @param {{
 *   projectId: string,
 *   records: Array<{ key: string, project: object }>,
 *   meta?: { name?: string, kind?: string, aliases?: string[] },
 *   now?: string,
 * }} input
 * @returns {object} v3 state body (revision / timestamps are filled by the store)
 */
export function planProjectMigration({ projectId, records, meta = {}, now = new Date().toISOString() }) {
  const state = createEmptyProjectState(projectId, meta);
  const chosen = selectLegacyGoal(records);
  if (chosen && chosen.text) {
    state.goal = { text: chosen.text, criteria: chosen.criteria, source: 'legacy', updatedAt: now };
    state.migratedFrom = [{ legacyKey: chosen.key, schemaVersion: chosen.schemaVersion, at: now }];
  }
  return state;
}

/**
 * Read the legacy records belonging to a list of workspace paths
 * (`workspaceKey(canonicalizeWorkspacePath(p))` → `projects/<key>.json`).
 * Unreadable files are skipped with one debug line.
 * @param {ReturnType<import('./store.js').createSlateStore>} store
 * @param {string[]} workspacePaths
 * @param {{ logger?: { debug?: Function } }} [options]
 * @returns {Promise<Array<{ key: string, project: object }>>}
 */
export async function collectLegacyRecords(store, workspacePaths, options = {}) {
  const keys = new Set();
  for (const p of Array.isArray(workspacePaths) ? workspacePaths : []) {
    const canonical = canonicalizeWorkspacePath(p);
    if (canonical) keys.add(workspaceKey(canonical));
  }
  const records = [];
  for (const key of [...keys].sort()) {
    let raw;
    try {
      raw = await store.readLegacyRaw(key);
    } catch {
      raw = undefined;
    }
    if (raw === null) continue;
    const project = raw === undefined ? null : readLegacyRecord(raw);
    if (!project) {
      try {
        options.logger?.debug?.(`dsh-slate: skipped unreadable legacy project file ${key}`);
      } catch {
        // Logging is best-effort.
      }
      continue;
    }
    records.push({ key, project });
  }
  return records;
}

/**
 * Ensure a v3 state exists for `projectId`, migrating the legacy goal on first creation.
 * Runs once per project: when a state already exists it is returned untouched.
 * `workspacePaths` come from M2's identity (registry workspaces + indexed session cwds).
 * @param {ReturnType<import('./store.js').createSlateStore>} store
 * @param {{ projectId: string, workspacePaths: string[], name?: string, kind?: string, aliases?: string[] }} input
 * @param {{ logger?: { debug?: Function } }} [options]
 * @returns {Promise<{ project: object, created: boolean, migrated: boolean }>}
 */
export async function ensureProjectState(store, input, options = {}) {
  const { projectId, workspacePaths = [], name, kind, aliases } = input || {};
  const existing = await store.readProject(projectId);
  if (existing) return { project: existing, created: false, migrated: false };

  const records = await collectLegacyRecords(store, workspacePaths, options);
  const { project, written } = await store.mutateProject(projectId, (current, { now }) => {
    if (current) return undefined;
    return planProjectMigration({ projectId, records, meta: { name, kind, aliases }, now });
  });
  return {
    project,
    created: written,
    migrated: Boolean(written && project?.goal?.source === 'legacy'),
  };
}

/**
 * Batch form of `ensureProjectState` for a `projectId → workspacePaths[]` map.
 * @param {ReturnType<import('./store.js').createSlateStore>} store
 * @param {Map<string, string[]> | Record<string, string[]>} mapping
 * @param {{ meta?: Record<string, { name?: string, kind?: string, aliases?: string[] }>, logger?: object }} [options]
 */
export async function migrateProjects(store, mapping, options = {}) {
  const entries = mapping instanceof Map ? [...mapping.entries()] : Object.entries(mapping || {});
  const results = {};
  for (const [projectId, workspacePaths] of entries) {
    try {
      const meta = options.meta?.[projectId] || {};
      results[projectId] = await ensureProjectState(store, { projectId, workspacePaths, ...meta }, options);
    } catch (error) {
      results[projectId] = { error: error?.code || 'slate/migration-failed' };
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// Read-only listing and export (SPEC §2.9.4, §2.9.6; reworked 2026-11-30)
// ---------------------------------------------------------------------------
//
// The settings card lists one row per project, not per file: every legacy file
// and every v3 project that still has a `goal` is grouped
//   1. by v3 project identity: a file joins the project whose id (or a recorded
//      alias) is its folder's `cwd` / `root` hash, and a goal project joins the
//      files its goal was migrated from (`migratedFrom`);
//   2. when a file has no known identity, by folder name, case-insensitively.
// Groups with no tasks, no issues and no goal are left out.

export const GOAL_KEY_PREFIX = 'goal:';
export const GROUP_KEY_PREFIX = 'group:';

/**
 * Summarize one normalized legacy record (counts of every task / issue it holds).
 * @param {string} key
 * @param {object} project
 * @returns {{ key: string, folder: string, tasks: number, issues: number }}
 */
export function summarizeLegacyRecord(key, project) {
  const tasks = project.tasks.filter(Boolean).length;
  const issues = project.issues.filter(Boolean).length;
  return { key, folder: safeWorkspaceName(project.workspacePath, key.slice(0, 8)), tasks, issues };
}

/** `cwd:` and `root:` project ids a folder would have (no git call). */
function folderIds(workspacePath) {
  const ids = new Set();
  for (const p of new Set([workspacePath, canonicalizeWorkspacePath(workspacePath)])) {
    if (!p) continue;
    const asCwd = projectIdentity({ cwd: p });
    const asRoot = projectIdentity({ cwd: p, root: p, commonDir: `${p.replace(/[\\/]+$/, '')}/.git` });
    if (asCwd) ids.add(asCwd.projectId);
    if (asRoot) ids.add(asRoot.projectId);
  }
  return [...ids];
}

/**
 * Read every legacy file and every v3 goal and group them by project (no paths
 * leave this function except inside `files[].project`, which callers never return).
 * @param {ReturnType<import('./store.js').createSlateStore>} store
 */
async function collectLegacyGroups(store) {
  const files = [];
  for (const key of await store.listLegacyKeys().catch(() => [])) {
    const project = readLegacyRecord(await store.readLegacyRaw(key).catch(() => null));
    if (project) files.push({ key, project });
  }
  const known = (typeof store.readKnownProjects === 'function' ? (await store.readKnownProjects().catch(() => null))?.projects : null) || {};
  const goals = [];
  if (typeof store.listProjectIds === 'function') {
    for (const projectId of await store.listProjectIds().catch(() => [])) {
      const state = await store.readProject(projectId).catch(() => null);
      if (!state?.goal?.text) continue;
      goals.push({ projectId, state, name: state.name || known[projectId]?.name || '' });
    }
  }

  // Union-find over node ids: `f:<legacyKey>`, `p:<projectId>`, `n:<lower folder name>`.
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(x) !== root) {
      const next = parent.get(x);
      parent.set(x, root);
      x = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };

  // Folder id → v3 project id (the project itself, or one listing it as an alias).
  const owner = new Map();
  for (const [pid, info] of Object.entries(known)) {
    owner.set(pid, pid);
    for (const alias of Array.isArray(info?.aliases) ? info.aliases : []) if (!owner.has(alias)) owner.set(alias, pid);
  }
  for (const g of goals) {
    owner.set(g.projectId, g.projectId);
    for (const alias of Array.isArray(g.state.aliases) ? g.state.aliases : []) if (!owner.has(alias)) owner.set(alias, g.projectId);
  }

  for (const f of files) {
    const node = `f:${f.key}`;
    find(node);
    const pid = folderIds(f.project.workspacePath).map((id) => owner.get(id)).find(Boolean);
    if (pid) union(node, `p:${pid}`);
    else union(node, `n:${safeWorkspaceName(f.project.workspacePath, f.key).toLowerCase()}`);
  }
  const fileKeys = new Set(files.map((f) => f.key));
  for (const g of goals) {
    const node = `p:${g.projectId}`;
    find(node);
    for (const m of Array.isArray(g.state.migratedFrom) ? g.state.migratedFrom : []) {
      if (fileKeys.has(m?.legacyKey)) union(node, `f:${m.legacyKey}`);
    }
  }

  const groups = new Map();
  const groupOf = (node) => {
    const root = find(node);
    let group = groups.get(root);
    if (!group) {
      group = { files: [], goals: [] };
      groups.set(root, group);
    }
    return group;
  };
  for (const f of files) groupOf(`f:${f.key}`).files.push(f);
  for (const g of goals) groupOf(`p:${g.projectId}`).goals.push(g);

  const out = [];
  for (const group of groups.values()) {
    group.files.sort((a, b) => String(b.project.updatedAt || '').localeCompare(String(a.project.updatedAt || '')) || a.key.localeCompare(b.key));
    group.goals.sort((a, b) => String(b.state.updatedAt || '').localeCompare(String(a.state.updatedAt || '')) || a.projectId.localeCompare(b.projectId));
    const ids = [...group.files.map((f) => `f${f.key}`), ...group.goals.map((g) => g.projectId)].sort();
    const name = group.files.length
      ? safeWorkspaceName(group.files[0].project.workspacePath, group.files[0].key.slice(0, 8))
      : group.goals.find((g) => g.name)?.name || group.goals[0]?.projectId || '';
    const tasks = group.files.reduce((n, f) => n + f.project.tasks.filter(Boolean).length, 0);
    const issues = group.files.reduce((n, f) => n + f.project.issues.filter(Boolean).length, 0);
    const goal = group.goals.length > 0 || group.files.some((f) => f.project.goal.trim());
    out.push({ key: `${GROUP_KEY_PREFIX}${shortHash(ids.join('|'), 16)}`, name, tasks, issues, goal, files: group.files, goals: group.goals });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key));
  return out;
}

/**
 * One row per project with old records (`listLegacy` RPC):
 * `{ key: 'group:<hash>', name, tasks, issues, goal }`. Projects with nothing in
 * them (no task, no issue, no goal) are skipped. No absolute paths are returned.
 * @param {ReturnType<import('./store.js').createSlateStore>} store
 */
export async function listLegacy(store) {
  return (await collectLegacyGroups(store))
    .filter((g) => g.tasks > 0 || g.issues > 0 || g.goal)
    .map(({ key, name, tasks, issues, goal }) => ({ key, name, tasks, issues, goal }));
}

/** v3 goals not already present, word for word, as a legacy file's goal and criteria. */
function extraGoals(group) {
  const seen = new Set(
    group.files
      .filter((f) => f.project.goal.trim())
      .map((f) => JSON.stringify([clampLine(f.project.goal, GOAL_TEXT_MAX), normalizeAcceptanceCriteria(f.project.acceptanceCriteria).map((c) => clampLine(c, GOAL_CRITERION_MAX))]))
  );
  const out = [];
  for (const g of group.goals) {
    const sig = JSON.stringify([clampLine(g.state.goal.text, GOAL_TEXT_MAX), (g.state.goal.criteria || []).map((c) => clampLine(c, GOAL_CRITERION_MAX))]);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(g);
  }
  return out;
}

/**
 * Markdown for one project row: its goals and acceptance criteria (those the
 * delivery summaries do not already carry), then one delivery summary per legacy
 * file, newest first. No absolute local paths.
 */
function formatGroupMarkdown(group, locale) {
  const paths = [];
  for (const f of group.files) {
    paths.push(f.project.workspacePath);
    const canonical = canonicalizeWorkspacePath(f.project.workspacePath);
    if (canonical) paths.push(canonical);
  }
  const parts = [];
  for (const g of extraGoals(group)) parts.push(formatGoalMarkdown({ name: group.name, goal: g.state.goal }, locale, { extraPaths: paths }).trimEnd());
  for (const f of group.files) parts.push(formatDeliveryMarkdown(f.project, locale, { extraPaths: paths }).trimEnd());
  return `${parts.join('\n\n---\n\n')}\n`;
}

async function exportGoal(store, key, locale) {
  const projectId = key.slice(GOAL_KEY_PREFIX.length);
  if (!isProjectId(projectId)) throw createStoreError('slate/invalid-params', 'Invalid legacy key');
  const state = await store.readProject(projectId).catch(() => null);
  if (!state?.goal?.text) throw createStoreError('slate/legacy-not-found', 'Legacy record not found');
  return { markdown: formatGoalMarkdown({ name: state.name, goal: state.goal }, locale) };
}

/**
 * Export one row as Markdown (`exportLegacy` RPC). `key` must be one `listLegacy`
 * returns (`group:<hash>`); the single-file key and `goal:<projectId>` of earlier
 * builds are still accepted. The output carries no absolute local paths.
 * @param {ReturnType<import('./store.js').createSlateStore>} store
 * @param {string} key
 * @param {string} [locale]
 * @returns {Promise<{ markdown: string }>}
 */
export async function exportLegacy(store, key, locale = 'zh') {
  if (typeof key === 'string' && key.startsWith(GROUP_KEY_PREFIX)) {
    if (!/^group:[0-9a-f]{16}$/.test(key)) throw createStoreError('slate/invalid-params', 'Invalid legacy key');
    const group = (await collectLegacyGroups(store)).find((g) => g.key === key && (g.tasks > 0 || g.issues > 0 || g.goal));
    if (!group) throw createStoreError('slate/legacy-not-found', 'Legacy record not found');
    return { markdown: formatGroupMarkdown(group, locale) };
  }
  if (typeof key === 'string' && key.startsWith(GOAL_KEY_PREFIX)) return exportGoal(store, key, locale);
  if (!isLegacyKey(key)) throw createStoreError('slate/invalid-params', 'Invalid legacy key');
  const keys = await store.listLegacyKeys();
  if (!keys.includes(key)) throw createStoreError('slate/legacy-not-found', 'Legacy record not found');
  const project = readLegacyRecord(await store.readLegacyRaw(key).catch(() => null));
  if (!project) throw createStoreError('slate/legacy-not-found', 'Legacy record not found');
  const canonical = canonicalizeWorkspacePath(project.workspacePath);
  return {
    markdown: formatDeliveryMarkdown(project, locale, { extraPaths: canonical ? [canonical] : [] }),
  };
}
