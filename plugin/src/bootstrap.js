import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { linkTaskSession, sessionLabel } from './domain.js';
import { canonicalizeWorkspacePath } from './store.js';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 1500;
const GIT_MAX_BUFFER = 64 * 1024;
const OVERVIEW_CANDIDATES = [
  'README.md',
  'README',
  'SPEC.md',
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
  'go.mod',
];
const MAX_CANDIDATE_SESSIONS = 12;
const MAX_RECENT_SESSIONS = 5;
const SESSION_LIST_TIMEOUT_MS = 8000;
const QUICK_INIT_TIMEOUT_MS = 15000;
const MAX_FIX_OUTPUT_EXCERPT_CHARS = 2000;

function resolveBrowserPeer(ctx) {
  const peer = ctx.get?.('connection')?.browserPeer;
  return peer && typeof peer === 'object' ? peer : null;
}

function toIsoTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return '';
}

async function runGit(workspacePath, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd: workspacePath,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
  });
  return String(stdout || '').trim();
}

/**
 * Collect read-only Git facts for a workspace without invoking shell interpolation.
 * Returns `null` when the workspace is not a Git repository or Git is unavailable.
 * @param {string} workspacePath
 */
export async function collectGitSnapshot(workspacePath) {
  if (!workspacePath || !existsSync(workspacePath)) return null;

  let branch = '';
  try {
    branch = await runGit(workspacePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch {
    try {
      branch = await runGit(workspacePath, ['symbolic-ref', '--short', 'HEAD']);
    } catch {
      return null;
    }
  }

  const [statusRes, tagRes, logRes] = await Promise.allSettled([
    runGit(workspacePath, ['status', '--porcelain=v1']),
    runGit(workspacePath, ['describe', '--tags', '--abbrev=0']),
    runGit(workspacePath, ['log', '-n', '3', '--pretty=format:%h%x09%s']),
  ]);

  const dirtyCount =
    statusRes.status === 'fulfilled' && statusRes.value
      ? statusRes.value.split(/\r?\n/).filter(Boolean).length
      : 0;
  const latestTag = tagRes.status === 'fulfilled' ? tagRes.value : '';
  const recentCommits =
    logRes.status === 'fulfilled' && logRes.value
      ? logRes.value
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const tab = line.indexOf('\t');
            return {
              sha: tab >= 0 ? line.slice(0, tab) : line,
              subject: tab >= 0 ? line.slice(tab + 1).trim() : '',
            };
          })
      : [];

  return {
    branch: branch || 'HEAD',
    dirtyCount,
    latestTag,
    recentCommits,
  };
}

/**
 * Return up to 4 root overview filenames present in the workspace.
 * @param {string} workspacePath
 * @returns {string[]}
 */
export function detectOverviewFiles(workspacePath) {
  if (!workspacePath || !existsSync(workspacePath)) return [];
  return OVERVIEW_CANDIDATES.filter((name) => existsSync(join(workspacePath, name))).slice(0, 4);
}

function pathsEqual(a, b) {
  const ca = canonicalizeWorkspacePath(a);
  const cb = canonicalizeWorkspacePath(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  if (process.platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(ca) || /^[a-zA-Z]:[\\/]/.test(cb)) {
    return ca.toLowerCase() === cb.toLowerCase();
  }
  return false;
}

/**
 * Collect matching workspaceId and up to 5 recent session headers (newest first).
 * @param {object} ctx
 * @param {string} canonicalWorkspacePath
 * @param {string} [excludeSessionId]
 */
export async function collectWorkspaceSessions(ctx, rawWorkspacePath, excludeSessionId = '') {
  const targetPath = canonicalizeWorkspacePath(rawWorkspacePath);
  const registry = ctx.get?.('workspaceRegistry');
  const workspaces = registry?.list?.();
  const matched = Array.isArray(workspaces)
    ? (
        (excludeSessionId && workspaces.find((ws) => Array.isArray(ws?.sessionIds) && ws.sessionIds.includes(excludeSessionId))) ||
        workspaces.find((ws) => pathsEqual(ws?.path, targetPath))
      )
    : null;
  const archivedRaw = registry?.archivedSessionIds;
  const archivedSet = new Set(
    archivedRaw && typeof archivedRaw[Symbol.iterator] === 'function' ? [...archivedRaw] : []
  );

  const gateway = ctx.get?.('typertGateway');
  const peer = resolveBrowserPeer(ctx);
  const listMap = new Map();
  if (gateway && typeof gateway.invoke === 'function') {
    try {
      const listed = await gateway.invoke({
        namespace: 'session',
        method: 'list',
        args: { _request: {} },
        signal: AbortSignal.timeout(SESSION_LIST_TIMEOUT_MS),
        ...(peer ? { peer } : {}),
      });
      const items = Array.isArray(listed)
        ? listed
        : (Array.isArray(listed?.items) ? listed.items : []);
      for (const item of items) {
        const sid = item?.sessionId || item?.id;
        if (typeof sid === 'string' && sid) {
          listMap.set(sid, item);
        }
      }
    } catch {
      // Fallback cleanly to local header/label metadata when session/list is unavailable.
    }
  }

  const hasLiveList = listMap.size > 0;
  const workspaceId = typeof matched?.id === 'string' ? matched.id : '';
  const rawIds = Array.isArray(matched?.sessionIds) ? matched.sessionIds : [];
  const seen = new Set();
  const filteredIds = [];
  for (const id of rawIds) {
    if (typeof id !== 'string' || !id || id === excludeSessionId || seen.has(id)) continue;
    if (archivedSet.has(id)) continue;
    const summary = listMap.get(id);
    if (hasLiveList && !summary) continue;
    if (summary?.blank === true) continue;
    if (summary?.origin === 'subagent') continue;
    seen.add(id);
    filteredIds.push(id);
  }

  let candidateIds;
  if (hasLiveList) {
    candidateIds = [...filteredIds]
      .sort((a, b) => {
        const sa = listMap.get(a);
        const sb = listMap.get(b);
        const ta = toIsoTimestamp(sa?.updatedAt ?? sa?.lastActiveAt ?? sa?.createdAt);
        const tb = toIsoTimestamp(sb?.updatedAt ?? sb?.lastActiveAt ?? sb?.createdAt);
        return String(tb || '').localeCompare(String(ta || ''));
      })
      .slice(0, MAX_CANDIDATE_SESSIONS);
  } else if (filteredIds.length <= MAX_CANDIDATE_SESSIONS) {
    candidateIds = [...filteredIds];
  } else {
    const headCount = Math.ceil(MAX_CANDIDATE_SESSIONS / 2);
    const tailCount = Math.floor(MAX_CANDIDATE_SESSIONS / 2);
    candidateIds = [...new Set([...filteredIds.slice(0, headCount), ...filteredIds.slice(-tailCount)])];
  }

  const sessions = ctx.get?.('sessions');
  const persistence = ctx.get?.('sessionPersistence');

  const resolved = await Promise.all(
    candidateIds.map(async (id) => {
      let header = sessions?.get?.(id)?.header || null;
      if (!header && typeof persistence?.readHeader === 'function') {
        try {
          header = await persistence.readHeader(id);
        } catch {
          header = null;
        }
      }
      const summary = listMap.get(id);
      const title =
        String(summary?.displayTitle || '').trim() ||
        String(summary?.projections?.values?.title || '').trim() ||
        String(summary?.title || '').trim() ||
        String(header?.title || header?.name || '').trim() ||
        `会话 ${sessionLabel(id)}`;
      const updatedAt =
        toIsoTimestamp(summary?.updatedAt ?? summary?.lastActiveAt ?? summary?.createdAt) ||
        toIsoTimestamp(header?.updatedAt ?? header?.createdAt);
      return {
        id,
        label: sessionLabel(id),
        title,
        updatedAt,
      };
    })
  );

  resolved.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  return {
    workspaceId,
    totalSessions: filteredIds.length,
    recentSessions: resolved.slice(0, MAX_CANDIDATE_SESSIONS),
  };
}

/**
 * Gather zero-token workspace context (Git snapshot, root overview files, recent sessions,
 * and whether quick-init via `typertGateway` is available).
 * @param {object} ctx
 * @param {string} canonicalWorkspacePath
 * @param {string} [currentSessionId]
 */
export async function collectWorkspaceContext(ctx, rawWorkspacePath, currentSessionId = '') {
  const canonical = canonicalizeWorkspacePath(rawWorkspacePath);
  const [git, sessionInfo] = await Promise.all([
    collectGitSnapshot(canonical),
    collectWorkspaceSessions(ctx, canonical, currentSessionId),
  ]);

  return {
    workspacePath: canonical,
    git,
    overviewFiles: detectOverviewFiles(canonical),
    workspaceId: sessionInfo.workspaceId,
    totalSessions: sessionInfo.totalSessions,
    recentSessions: sessionInfo.recentSessions,
    canQuickInit: Boolean(ctx.get?.('typertGateway')),
  };
}

/**
 * Build a strictly bounded quick-init prompt embedding already-collected Git and doc facts
 * so cold-start initialization finishes in seconds instead of rescanning the repository.
 * @param {string} canonicalWorkspacePath
 * @param {object} wsContext
 * @returns {string}
 */
export function buildQuickInitPrompt(canonicalWorkspacePath, wsContext) {
  const lines = [
    `请为当前工作区（${canonicalWorkspacePath}）完成一次性、轻量级的「项目进度（DSH-Slate）」初始化，不要展开慢速全库排查。`,
    '',
    '## 已收集的工作区事实（无需重复执行 git 探测）',
  ];

  if (wsContext?.git) {
    const { branch, dirtyCount, latestTag, recentCommits } = wsContext.git;
    const parts = [`分支：${branch}`];
    if (latestTag) parts.push(`最新标签：${latestTag}`);
    parts.push(`未提交改动：${dirtyCount} 处`);
    lines.push(`- Git：${parts.join(' · ')}`);
    if (recentCommits?.length > 0) {
      lines.push(
        `- 最近提交：${recentCommits.map((c) => `${c.sha} ${c.subject}`).join('；')}`
      );
    }
  } else {
    lines.push('- Git：当前目录不是 Git 仓库或尚无提交');
  }

  if (wsContext?.overviewFiles?.length > 0) {
    lines.push(`- 根目录概览文件：${wsContext.overviewFiles.join('、')}`);
  } else {
    lines.push('- 根目录概览文件：未发现常见 README / manifest');
  }

  if (wsContext?.recentSessions?.length > 0) {
    const promptSessions = wsContext.recentSessions.slice(0, MAX_RECENT_SESSIONS);
    lines.push(
      `- 历史会话标题参考：${promptSessions.map((s) => `${s.label}「${s.title}」`).join('；')}`
    );
  }

  lines.push(
    '',
    '## 严格约束',
    '1. 禁止全库扫描源码、禁止修改任何代码或配置、禁止运行耗时构建或完整测试套件。',
    '2. 如需了解项目定位，最多只读取上述根目录概览文件中的 **1–2 个文件（每个只看前 150 行）**。',
    '3. 立即调用 **一次** `project_progress_report` 完成初始化：',
    '   - `projectGoal`：一句话简短概括（建议 25 字以内），只写核心目的，不堆砌功能清单；',
    '   - `acceptanceCriteria`：2–4 条简短可验证标准；',
    '   - 1 条当前阶段任务（合理给出 `workStatus`、`progressEstimate`、`nextDeliverable`、`summary`）；',
    '   - 如有需记录的检查项，**务必全部标为 `todo`**（绝对不要将本会话未实际运行且退出码为 0 的检查标为 `passed`）。',
    '4. 调用完成后，仅用 2–3 句话简要向用户说明已初始化的目标与当前阶段任务。'
  );

  return lines.join('\n');
}

/**
 * Create a clean session inside the target workspace and launch one bounded quick-init turn
 * via DSH's `typertGateway`.
 * @param {object} ctx
 * @param {object} _store
 * @param {{ workspacePath: string, sessionId?: string }} input
 */
export async function triggerQuickInit(ctx, _store, { workspacePath, sessionId = '' }) {
  const gateway = ctx.get?.('typertGateway');
  if (!gateway || typeof gateway.invoke !== 'function') {
    const error = new Error('当前宿主环境未启用快速初始化网关，请手动填写目标或直接在会话中让助手汇报。');
    error.code = 'slate/quick-init-unavailable';
    throw error;
  }

  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) {
    const error = new Error('未识别当前工作区路径，无法启动快速初始化');
    error.code = 'slate/invalid-workspace';
    throw error;
  }

  const wsContext = await collectWorkspaceContext(ctx, canonical, sessionId);
  const promptText = buildQuickInitPrompt(canonical, wsContext);

  const peer = resolveBrowserPeer(ctx);

  const createRequest = wsContext.workspaceId
    ? { workspaceId: wsContext.workspaceId }
    : { cwd: canonical };

  const created = await gateway.invoke({
    namespace: 'session',
    method: 'create',
    args: { request: createRequest },
    signal: AbortSignal.timeout(QUICK_INIT_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });

  const createdSessionId =
    (typeof created?.sessionId === 'string' && created.sessionId) ||
    (typeof created?.id === 'string' && created.id) ||
    '';

  if (!createdSessionId) {
    throw new Error('新建初始化会话失败：宿主未返回 sessionId');
  }

  await gateway.invoke({
    namespace: 'session',
    method: 'prompt',
    args: {
      request: {
        sessionId: createdSessionId,
        content: [{ type: 'text', text: promptText }],
        mode: 'queue',
        requestId: `slate-init-${randomUUID()}`,
      },
    },
    signal: AbortSignal.timeout(QUICK_INIT_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });

  return {
    sessionId: createdSessionId,
    workspacePath: canonical,
  };
}

function resolveWorkspaceId(ctx, canonicalWorkspacePath, currentSessionId = '') {
  const registry = ctx.get?.('workspaceRegistry');
  const workspaces = registry?.list?.();
  if (!Array.isArray(workspaces)) return '';
  const matched =
    (currentSessionId &&
      workspaces.find(
        (ws) => Array.isArray(ws?.sessionIds) && ws.sessionIds.includes(currentSessionId)
      )) ||
    workspaces.find((ws) => pathsEqual(ws?.path, canonicalWorkspacePath)) ||
    null;
  return typeof matched?.id === 'string' ? matched.id : '';
}

function formatOutputExcerpt(text, maxChars = MAX_FIX_OUTPUT_EXCERPT_CHARS) {
  const clean = String(text || '').trim().replace(/\r\n/g, '\n');
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const separator = '\n...[output excerpt truncated]...\n';
  const budget = Math.max(200, maxChars - separator.length);
  const headLen = Math.floor(budget * 0.4);
  const tailLen = budget - headLen;
  return `${clean.slice(0, headLen).trimEnd()}${separator}${clean.slice(-tailLen).trimStart()}`;
}

/**
 * Build a compact, bounded fix prompt for one failed verification check or open issue.
 * Keeps context scoped to the exact failure and instructs the session to re-run the real
 * verification command until exit code 0 and converge status with `project_progress_report`.
 *
 * @param {{
 *   workspacePath?: string,
 *   project?: object | null,
 *   issue?: object | null,
 *   check?: object | null,
 *   task?: object | null,
 *   outputExcerpt?: string
 * }} params
 * @returns {string}
 */
export function buildFixSessionPrompt({
  workspacePath = '',
  project = null,
  issue = null,
  check = null,
  task = null,
  outputExcerpt = '',
} = {}) {
  const targetTitle = issue
    ? `待修问题「${issue.title || issue.id}」`
    : (check ? `失败验收记录「${check.title || check.id}」` : '指定项目问题');

  const lines = [
    workspacePath
      ? `请在当前工作区（${workspacePath}）定位并修复${targetTitle}，修复后真实重跑验证命令并更新项目进度。`
      : `请在当前工作区定位并修复${targetTitle}，修复后真实重跑验证命令并更新项目进度。`,
    '',
    '## 修复目标与现场上下文',
  ];

  if (project?.goal) {
    lines.push(`- 项目目标：${project.goal}`);
  }
  if (task?.id) {
    const prio = task.priority ? `（${task.priority}）` : '';
    lines.push(`- 关联任务：[taskId: ${task.id}] ${task.title || ''}${prio}`.trim());
  }

  if (issue) {
    const sev = issue.severity ? `（${issue.severity}）` : '';
    lines.push(`- 目标问题：[issueId: ${issue.id}] ${issue.title || ''}${sev}`.trim());
    if (issue.detail) {
      lines.push(`- 问题详情：${String(issue.detail).trim()}`);
    }
  }

  if (check) {
    const checkLabel = issue ? '关联失败检查' : '目标失败检查';
    lines.push(`- ${checkLabel}：[checkId: ${check.id}] ${check.title || ''}`.trim());
    if (check.command) {
      lines.push(`- 失败命令：\`${check.command}\``);
    }
    if (check.exitCode !== undefined && check.exitCode !== null) {
      lines.push(`- 退出码：${check.exitCode}`);
    }
    if (check.outputSummary) {
      lines.push(`- 错误摘要：${String(check.outputSummary).trim()}`);
    }
  }

  const boundedExcerpt = formatOutputExcerpt(outputExcerpt, MAX_FIX_OUTPUT_EXCERPT_CHARS);
  if (boundedExcerpt) {
    lines.push('', '## 失败输出节选', '```', boundedExcerpt, '```');
  }

  const verifyStep = check?.command
    ? `真实重新运行验证命令 \`${check.command}\`（以及必要的关联测试），直到实际退出码为 \`0\`。`
    : '真实运行对应的测试或验证命令，直到实际退出码为 `0`。';

  const reportHints = [];
  if (task?.id) {
    reportHints.push(`务必传入 \`taskId: "${task.id}"\` 更新原任务，不要新建重复任务`);
  }
  if (check?.id) {
    reportHints.push(`在 \`checks\` 中以 \`id: "${check.id}"\`、\`state: "passed"\` 和实际执行的命令回报通过结果`);
  } else {
    reportHints.push('在 `checks` 中附上本会话真实运行且退出码为 `0` 的验证命令与 `state: "passed"`');
  }
  if (issue?.id) {
    reportHints.push(`在 \`issues\` 中传入 \`{ id: "${issue.id}", status: "resolved", title: "${String(issue.title || '').replace(/"/g, '\\"')}" }\` 将该问题标为已解决`);
  }
  reportHints.push('如项目目标与验收标准已存在，请省略 `projectGoal` 与 `acceptanceCriteria`');

  lines.push(
    '',
    '## 执行要求',
    '1. 聚焦本次故障根因进行定位与修复，不要做无关全库重构或无边界扫描。',
    `2. ${verifyStep}`,
    '3. 修复并实测通过后，在回复用户前调用 **一次** `project_progress_report` 收敛状态：',
    ...reportHints.map((hint) => `   - ${hint}；`),
    '4. 简要汇报根因、修复改动以及真实重跑后的验证结果。'
  );

  return lines.join('\n');
}

/**
 * Create a new DSH session scoped to the active workspace and dispatch a focused fix turn
 * for an open issue or failed verification check via `typertGateway`.
 *
 * @param {object} ctx
 * @param {ReturnType<import('./store.js').createProjectStore>} store
 * @param {{ workspacePath: string, sessionId?: string, issueId?: string, checkId?: string }} input
 */
export async function triggerFixSession(
  ctx,
  store,
  { workspacePath, sessionId = '', issueId = '', checkId = '' } = {}
) {
  const gateway = ctx.get?.('typertGateway');
  if (!gateway || typeof gateway.invoke !== 'function') {
    const error = new Error('当前宿主环境未启用会话创建网关，请手动新建会话修复。');
    error.code = 'slate/fix-dispatch-unavailable';
    throw error;
  }

  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) {
    const error = new Error('未识别当前工作区路径，无法创建修复会话');
    error.code = 'slate/invalid-workspace';
    throw error;
  }

  const cleanIssueId = typeof issueId === 'string' ? issueId.trim() : '';
  const cleanCheckId = typeof checkId === 'string' ? checkId.trim() : '';
  if (!cleanIssueId && !cleanCheckId) {
    const error = new Error('请指定需要修复的 issueId 或 checkId');
    error.code = 'slate/invalid-params';
    throw error;
  }

  const project = await store.read(canonical);
  let issue = null;
  let check = null;

  if (cleanIssueId) {
    issue = project.issues.find((item) => item.id === cleanIssueId) || null;
    if (!issue) {
      const error = new Error(`Unknown issue: ${cleanIssueId}`);
      error.code = 'slate/target-not-found';
      throw error;
    }
  }

  if (cleanCheckId) {
    check = project.checks.find((item) => item.id === cleanCheckId) || null;
    if (!check) {
      const error = new Error(`Unknown check: ${cleanCheckId}`);
      error.code = 'slate/target-not-found';
      throw error;
    }
  }

  const targetType = issue ? 'issue' : 'check';
  const targetId = issue ? issue.id : check.id;
  const relatedTaskId = issue?.taskId || check?.taskId || '';
  const task = relatedTaskId
    ? (project.tasks.find((item) => item.id === relatedTaskId) || null)
    : null;

  if (issue && !check && relatedTaskId) {
    const relatedFailedChecks = project.checks.filter(
      (item) => item.taskId === relatedTaskId && item.state === 'failed'
    );
    if (relatedFailedChecks.length > 0) {
      check = relatedFailedChecks.at(-1);
    }
  }

  let outputExcerpt = '';
  if (check?.outputRef && typeof store?.readOutputArtifact === 'function') {
    try {
      const artifact = await store.readOutputArtifact(canonical, check.outputRef);
      if (artifact?.content) {
        outputExcerpt = formatOutputExcerpt(artifact.content, MAX_FIX_OUTPUT_EXCERPT_CHARS);
      }
    } catch {
      // Ignore missing or unreadable output artifact so fix dispatch still proceeds.
    }
  }

  const promptText = buildFixSessionPrompt({
    workspacePath: canonical,
    project,
    issue,
    check,
    task,
    outputExcerpt,
  });

  const peer = resolveBrowserPeer(ctx);
  const workspaceId = resolveWorkspaceId(ctx, canonical, sessionId);
  const createRequest = workspaceId ? { workspaceId } : { cwd: canonical };

  const created = await gateway.invoke({
    namespace: 'session',
    method: 'create',
    args: { request: createRequest },
    signal: AbortSignal.timeout(QUICK_INIT_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });

  const createdSessionId =
    (typeof created?.sessionId === 'string' && created.sessionId) ||
    (typeof created?.id === 'string' && created.id) ||
    '';

  if (!createdSessionId) {
    const error = new Error('新建修复会话失败：宿主未返回 sessionId');
    error.code = 'slate/fix-dispatch-failed';
    throw error;
  }

  await gateway.invoke({
    namespace: 'session',
    method: 'prompt',
    args: {
      request: {
        sessionId: createdSessionId,
        content: [{ type: 'text', text: promptText }],
        mode: 'queue',
        requestId: `slate-fix-${randomUUID()}`,
      },
    },
    signal: AbortSignal.timeout(QUICK_INIT_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });

  return {
    sessionId: createdSessionId,
    workspacePath: canonical,
    targetType,
    targetId,
  };
}

/**
 * Build a concise, bounded execution prompt for dispatching a task (manual or active)
 * to a newly created DSH session.
 *
 * @param {{
 *   workspacePath?: string,
 *   project?: object | null,
 *   task?: object | null,
 *   relatedChecks?: Array<object>,
 *   relatedIssues?: Array<object>
 * }} params
 * @returns {string}
 */
export function buildTaskSessionPrompt({
  workspacePath = '',
  project = null,
  task = null,
  relatedChecks = [],
  relatedIssues = [],
} = {}) {
  const title = String(task?.title || task?.id || '当前任务').trim();
  const lines = [
    workspacePath
      ? `请在当前工作区（${workspacePath}）推进并完成任务「${title}」，完成后运行必要验证并更新项目进度。`
      : `请在当前工作区推进并完成任务「${title}」，完成后运行必要验证并更新项目进度。`,
    '',
    '## 任务上下文',
  ];

  if (project?.goal) {
    lines.push(`- 项目目标：${project.goal}`);
  }
  if (Array.isArray(project?.acceptanceCriteria) && project.acceptanceCriteria.length > 0) {
    lines.push(`- 项目验收标准：${project.acceptanceCriteria.join('；')}`);
  }
  if (task?.id) {
    const prio = task.priority ? `（${task.priority}）` : '';
    lines.push(`- 目标任务：[taskId: ${task.id}] ${title}${prio}`.trim());
  }
  if (task?.nextDeliverable && String(task.nextDeliverable).trim()) {
    lines.push(`- 期望交付物：${String(task.nextDeliverable).trim()}`);
  }

  const failedChecks = (relatedChecks || []).filter((c) => c?.state === 'failed');
  if (failedChecks.length > 0) {
    lines.push(
      `- 关联未通过检查：${failedChecks
        .slice(0, 3)
        .map((c) => `[checkId: ${c.id}] ${c.title || c.command || c.id}`)
        .join('；')}`
    );
  }
  const openIssues = (relatedIssues || []).filter((i) => i?.status === 'open');
  if (openIssues.length > 0) {
    lines.push(
      `- 关联未解决问题：${openIssues
        .slice(0, 3)
        .map((i) => `[issueId: ${i.id}] ${i.severity || 'P1'} ${i.title || i.id}`)
        .join('；')}`
    );
  }

  const reportHints = [];
  if (task?.id) {
    reportHints.push(`务必传入 \`taskId: "${task.id}"\` 更新当前任务，不要新建重复任务`);
  }
  reportHints.push('如有相关验证/测试命令，请真实执行并仅在退出码为 `0` 时将检查标为 `passed`');
  reportHints.push('如项目目标与验收标准已存在，请省略 `projectGoal` 与 `acceptanceCriteria`');

  lines.push(
    '',
    '## 执行要求',
    '1. 先阅读完成该任务所需的最小范围文件，明确实现或交付方案后直接落地。',
    '2. 完成后执行对应检查或验证，确认产物可用且未破坏既有功能。',
    '3. 在最终回复用户前调用 **一次** `project_progress_report` 更新任务进展：',
    ...reportHints.map((hint) => `   - ${hint}；`),
    '4. 简要汇报本次交付内容与验证结果。'
  );

  return lines.join('\n');
}

/**
 * Validate that an existing `targetSessionId` is not archived and belongs to `canonical`
 * workspace (rejecting cross-workspace session injection).
 *
 * @param {object} ctx
 * @param {string} canonical
 * @param {string} targetSessionId
 * @param {string} currentSessionId
 */
async function assertExistingSessionBelongsToWorkspace(ctx, canonical, targetSessionId, currentSessionId) {
  const registry = ctx.get?.('workspaceRegistry');
  const archivedRaw = registry?.archivedSessionIds;
  const archivedSet = new Set(
    archivedRaw && typeof archivedRaw[Symbol.iterator] === 'function' ? [...archivedRaw] : []
  );
  if (archivedSet.has(targetSessionId)) {
    const error = new Error('目标会话已归档，请选择其他会话或新建会话');
    error.code = 'slate/session-unavailable';
    throw error;
  }

  const workspaces = registry?.list?.();
  if (Array.isArray(workspaces) && workspaces.length > 0) {
    const ownerWs = workspaces.find(
      (ws) => Array.isArray(ws?.sessionIds) && ws.sessionIds.includes(targetSessionId)
    );
    if (ownerWs) {
      if (!pathsEqual(ownerWs.path, canonical)) {
        const error = new Error('目标会话不属于当前工作区，无法派发');
        error.code = 'slate/session-workspace-mismatch';
        throw error;
      }
      return;
    }
  }

  const sessions = ctx.get?.('sessions');
  const live = sessions?.get?.(targetSessionId);
  if (live?.header?.cwd) {
    if (!pathsEqual(live.header.cwd, canonical)) {
      const error = new Error('目标会话不属于当前工作区，无法派发');
      error.code = 'slate/session-workspace-mismatch';
      throw error;
    }
    return;
  }

  const persistence = ctx.get?.('sessionPersistence');
  if (typeof persistence?.readHeader === 'function') {
    try {
      const header = await persistence.readHeader(targetSessionId);
      if (header?.cwd) {
        if (!pathsEqual(header.cwd, canonical)) {
          const error = new Error('目标会话不属于当前工作区，无法派发');
          error.code = 'slate/session-workspace-mismatch';
          throw error;
        }
        return;
      }
    } catch {
      // Ignore missing persisted header when checking blank live sessions below.
    }
  }

  if (currentSessionId && targetSessionId === currentSessionId) {
    return;
  }

  if (Array.isArray(workspaces) && workspaces.length > 0) {
    const error = new Error(`找不到目标会话：${targetSessionId}`);
    error.code = 'slate/session-unavailable';
    throw error;
  }
}

/**
 * Create a new DSH session (or reuse a validated existing workspace session), dispatch an
 * execution turn for `taskId`, and immediately bind the session ID onto the task so it
 * reflects live running state.
 *
 * @param {object} ctx
 * @param {ReturnType<import('./store.js').createProjectStore>} store
 * @param {{ workspacePath: string, sessionId?: string, taskId: string, targetSessionId?: string }} input
 */
export async function triggerTaskSession(
  ctx,
  store,
  { workspacePath, sessionId = '', taskId = '', targetSessionId = '' } = {}
) {
  const gateway = ctx.get?.('typertGateway');
  if (!gateway || typeof gateway.invoke !== 'function') {
    const error = new Error('当前宿主环境未启用会话创建网关，请手动新建会话执行。');
    error.code = 'slate/task-dispatch-unavailable';
    throw error;
  }

  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) {
    const error = new Error('未识别当前工作区路径，无法派发任务会话');
    error.code = 'slate/invalid-workspace';
    throw error;
  }

  const cleanTaskId = typeof taskId === 'string' ? taskId.trim() : '';
  if (!cleanTaskId) {
    const error = new Error('请指定需要派发的 taskId');
    error.code = 'slate/invalid-params';
    throw error;
  }

  const cleanTargetId = typeof targetSessionId === 'string' ? targetSessionId.trim() : '';
  const reuseExisting = Boolean(cleanTargetId && cleanTargetId !== '__new__');

  const project = await store.read(canonical);
  const task = project.tasks.find((item) => item.id === cleanTaskId) || null;
  if (!task) {
    const error = new Error(`Unknown task: ${cleanTaskId}`);
    error.code = 'slate/task-not-found';
    throw error;
  }
  if (task.archived) {
    const error = new Error('已归档任务无法直接派发，请先取消归档');
    error.code = 'slate/task-archived';
    throw error;
  }

  if (reuseExisting) {
    await assertExistingSessionBelongsToWorkspace(ctx, canonical, cleanTargetId, sessionId);
  }

  const relatedChecks = project.checks.filter((c) => c.taskId === task.id);
  const relatedIssues = project.issues.filter((i) => i.taskId === task.id);
  const promptText = buildTaskSessionPrompt({
    workspacePath: canonical,
    project,
    task,
    relatedChecks,
    relatedIssues,
  });

  const peer = resolveBrowserPeer(ctx);
  let resolvedSessionId = cleanTargetId;

  if (!reuseExisting) {
    const workspaceId = resolveWorkspaceId(ctx, canonical, sessionId);
    const createRequest = workspaceId ? { workspaceId } : { cwd: canonical };

    const created = await gateway.invoke({
      namespace: 'session',
      method: 'create',
      args: { request: createRequest },
      signal: AbortSignal.timeout(QUICK_INIT_TIMEOUT_MS),
      ...(peer ? { peer } : {}),
    });

    resolvedSessionId =
      (typeof created?.sessionId === 'string' && created.sessionId) ||
      (typeof created?.id === 'string' && created.id) ||
      '';

    if (!resolvedSessionId) {
      const error = new Error('新建任务执行会话失败：宿主未返回 sessionId');
      error.code = 'slate/task-dispatch-failed';
      throw error;
    }
  }

  await gateway.invoke({
    namespace: 'session',
    method: 'prompt',
    args: {
      request: {
        sessionId: resolvedSessionId,
        content: [{ type: 'text', text: promptText }],
        mode: 'queue',
        requestId: `slate-task-${randomUUID()}`,
      },
    },
    signal: AbortSignal.timeout(QUICK_INIT_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });

  const { project: updatedProject } = await store.mutate(canonical, (current, helpers) =>
    linkTaskSession(
      current,
      { taskId: task.id, sessionId: resolvedSessionId, reused: reuseExisting },
      helpers.now
    )
  );

  return {
    sessionId: resolvedSessionId,
    workspacePath: canonical,
    taskId: task.id,
    reused: reuseExisting,
    project: updatedProject,
  };
}
