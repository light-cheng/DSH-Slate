import { applySessionReport, buildProjectView } from './domain.js';
import { extractShellExecutions, verifyReportedChecks } from './evidence.js';

const WORK_STATUS_RANK = {
  blocked: 0,
  in_progress: 1,
  planned: 2,
  done: 3,
};

const PRIORITY_RANK = {
  P0: 0,
  P1: 1,
  P2: 2,
};

const MAX_RENDER_TASKS = 25;
const MAX_RENDER_CHECKS = 15;
const MAX_RENDER_ISSUES = 15;

function oneLineSnippet(text, maxChars = 120) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 3)}...`;
}

function extractFollowUpState(view, { includeArchived = false } = {}) {
  const tasksById = new Map((view.tasks || []).map((task) => [task.id, task]));

  const failedChecks = (view.checks || [])
    .filter((check) => {
      if (check.state !== 'failed') return false;
      const owner = tasksById.get(check.taskId);
      if (owner?.verified) return false;
      if (!includeArchived && owner?.archived) return false;
      return true;
    })
    .map((check) => ({
      checkId: check.id,
      taskId: check.taskId,
      title: check.title,
      command: check.command || '',
      ...(typeof check.exitCode === 'number' ? { exitCode: check.exitCode } : {}),
      outputSummary: check.outputSummary || '',
    }));

  const todoChecks = (view.checks || [])
    .filter((check) => {
      if (check.state !== 'todo') return false;
      const owner = tasksById.get(check.taskId);
      if (!includeArchived && owner?.archived) return false;
      return true;
    })
    .map((check) => ({
      checkId: check.id,
      taskId: check.taskId,
      title: check.title,
      command: check.command || '',
      outputSummary: check.outputSummary || '',
    }));

  const openIssues = (view.issues || [])
    .filter((issue) => issue.status === 'open')
    .map((issue) => ({
      issueId: issue.id,
      ...(issue.taskId ? { taskId: issue.taskId } : {}),
      severity: issue.severity,
      title: issue.title,
      detail: issue.detail || '',
    }));

  return { failedChecks, todoChecks, openIssues };
}

function formatTaskSummaryLine(task) {
  const tags = [task.priority, task.workStatus, `${task.progressEstimate}%`];
  if (task.origin === 'manual') tags.push('manual');
  if (task.verified) {
    tags.push(task.verifiedBy === 'user' ? 'verified:user' : 'verified');
  } else if (task.hasFailedCheck) {
    tags.push('check failed');
  }
  if (task.archived) tags.push('archived');
  if (task.hasManualOverride) tags.push('manual edit');
  const nextPart = task.nextDeliverable ? ` | next: ${oneLineSnippet(task.nextDeliverable, 80)}` : '';
  return `  - [taskId: ${task.taskId}] ${task.title} (${tags.join(' · ')})${nextPart}`;
}

/**
 * Format the structured `project_progress_get` payload as compact, ID-preserving Markdown.
 * @param {object} value
 * @returns {string}
 */
export function formatProgressGetMarkdown(value) {
  const revision = Number.isFinite(Number(value?.revision)) ? Number(value.revision) : 0;
  const tasks = Array.isArray(value?.tasks) ? value.tasks : [];
  const failedChecks = Array.isArray(value?.failedChecks) ? value.failedChecks : [];
  const todoChecks = Array.isArray(value?.todoChecks) ? value.todoChecks : [];
  const openIssues = Array.isArray(value?.openIssues) ? value.openIssues : [];
  const acceptanceCriteria = Array.isArray(value?.acceptanceCriteria) ? value.acceptanceCriteria : [];
  const archivedTasksCount = Number(value?.archivedTasksCount || 0);
  const observedExecutionsCount = Number(value?.observedExecutionsCount || 0);
  const includeArchived = Boolean(value?.includeArchived);

  const lines = [`# Project Progress (r${revision})`];

  const isCompletelyEmpty =
    !value?.goal &&
    acceptanceCriteria.length === 0 &&
    tasks.length === 0 &&
    failedChecks.length === 0 &&
    todoChecks.length === 0 &&
    openIssues.length === 0 &&
    archivedTasksCount === 0;

  if (isCompletelyEmpty) {
    lines.push('- No project progress recorded for this workspace yet.');
    lines.push('- Initialize this workspace via `project_progress_report` before your final reply with a concise one-sentence `projectGoal`, 2-5 verifiable `acceptanceCriteria`, an initial planned/active task, and any concrete risks or issues found.');
    if (observedExecutionsCount > 0) {
      lines.push(`- Unattached recent command executions observed: ${observedExecutionsCount}`);
    }
    return lines.join('\n');
  }

  if (value?.goal) {
    const lockNote = value.hasGoalOverride ? ' (locked by manual edit — do not overwrite)' : '';
    lines.push(`- Goal: ${value.goal}${lockNote}`);
  }

  if (acceptanceCriteria.length > 0) {
    lines.push('- Acceptance Criteria (project-level; omit `acceptanceCriteria` on subtask reports):');
    for (const criterion of acceptanceCriteria.slice(0, 10)) {
      lines.push(`  - ${criterion}`);
    }
  }

  if (tasks.length > 0) {
    lines.push(includeArchived ? '- Tasks (including archived):' : '- Active Tasks:');
    for (const task of tasks.slice(0, MAX_RENDER_TASKS)) {
      lines.push(formatTaskSummaryLine(task));
    }
    if (tasks.length > MAX_RENDER_TASKS) {
      lines.push(`  - ... (+${tasks.length - MAX_RENDER_TASKS} more tasks)`);
    }
  } else if (archivedTasksCount > 0 && !includeArchived) {
    lines.push(`- Active Tasks: none (${archivedTasksCount} archived verified task(s) hidden; pass \`includeArchived: true\` to view)`);
  }

  if (failedChecks.length > 0) {
    lines.push('- Failed Checks (reuse matching `taskId` and `checkId` when fixed and verified):');
    for (const check of failedChecks.slice(0, MAX_RENDER_CHECKS)) {
      const cmdParts = [];
      if (check.command) cmdParts.push(`\`${oneLineSnippet(check.command, 60)}\``);
      if (check.exitCode !== null && check.exitCode !== undefined) cmdParts.push(`exit ${check.exitCode}`);
      const meta = cmdParts.length > 0 ? ` (${cmdParts.join(' · ')})` : '';
      lines.push(`  - [taskId: ${check.taskId}] [checkId: ${check.checkId}] ${check.title}${meta}`);
    }
    if (failedChecks.length > MAX_RENDER_CHECKS) {
      lines.push(`  - ... (+${failedChecks.length - MAX_RENDER_CHECKS} more failed checks)`);
    }
  }

  if (todoChecks.length > 0) {
    lines.push('- Pending Checks (`todo`):');
    for (const check of todoChecks.slice(0, MAX_RENDER_CHECKS)) {
      lines.push(`  - [taskId: ${check.taskId}] [checkId: ${check.checkId}] ${check.title}`);
    }
    if (todoChecks.length > MAX_RENDER_CHECKS) {
      lines.push(`  - ... (+${todoChecks.length - MAX_RENDER_CHECKS} more pending checks)`);
    }
  }

  if (openIssues.length > 0) {
    lines.push('- Open Issues (pass matching `id` with `status: "resolved"` once fixed):');
    for (const issue of openIssues.slice(0, MAX_RENDER_ISSUES)) {
      const taskPart = issue.taskId ? ` [taskId: ${issue.taskId}]` : '';
      const detailPart = issue.detail ? ` — ${oneLineSnippet(issue.detail, 100)}` : '';
      lines.push(`  - [issueId: ${issue.issueId}]${taskPart} ${issue.title} (${issue.severity})${detailPart}`);
    }
    if (openIssues.length > MAX_RENDER_ISSUES) {
      lines.push(`  - ... (+${openIssues.length - MAX_RENDER_ISSUES} more open issues)`);
    }
  }

  if (!includeArchived && archivedTasksCount > 0 && tasks.length > 0) {
    lines.push(`- Archived verified tasks omitted: ${archivedTasksCount} (pass \`includeArchived: true\` to inspect)`);
  }

  if (observedExecutionsCount > 0) {
    lines.push(`- Unattached observed command executions: ${observedExecutionsCount}`);
  }

  return lines.join('\n');
}

function formatReportFollowUpMarkdown(value) {
  const verifiedPart = value.verifiedChecks > 0 ? `; verified checks: ${value.verifiedChecks}` : '';
  const statusPart = value.taskVerified ? '; task verified' : '';
  const lines = [
    `Recorded progress for session ${value.sessionId} on [taskId: ${value.taskId}] (r${value.revision}${verifiedPart}${statusPart}).`,
  ];

  if (value.downgradedChecks > 0) {
    lines.push(
      `Warning: ${value.downgradedChecks} check(s) had no matching exit-0 command execution in this session and were downgraded (not counted as passed).`
    );
  }

  const remainingFailed = Array.isArray(value.remainingFailedChecks) ? value.remainingFailedChecks : [];
  const remainingIssues = Array.isArray(value.remainingOpenIssues) ? value.remainingOpenIssues : [];

  if (remainingFailed.length > 0 || remainingIssues.length > 0) {
    lines.push('Remaining follow-ups:');
    if (remainingFailed.length > 0) {
      lines.push('- Failed checks:');
      for (const check of remainingFailed.slice(0, MAX_RENDER_CHECKS)) {
        lines.push(`  - [taskId: ${check.taskId}] [checkId: ${check.checkId}] ${check.title}`);
      }
      if (remainingFailed.length > MAX_RENDER_CHECKS) {
        lines.push(`  - ... (+${remainingFailed.length - MAX_RENDER_CHECKS} more)`);
      }
    }
    if (remainingIssues.length > 0) {
      lines.push('- Open issues:');
      for (const issue of remainingIssues.slice(0, MAX_RENDER_ISSUES)) {
        const taskPart = issue.taskId ? ` [taskId: ${issue.taskId}]` : '';
        lines.push(`  - [issueId: ${issue.issueId}]${taskPart} ${issue.title} (${issue.severity})`);
      }
      if (remainingIssues.length > MAX_RENDER_ISSUES) {
        lines.push(`  - ... (+${remainingIssues.length - MAX_RENDER_ISSUES} more)`);
      }
    }
  }

  return lines.join('\n');
}

/**
 * Resolve the authoritative session id directly from DSH's execution context.
 * Never reads or trusts any user/model-supplied `sessionId` parameter.
 * @param {object | undefined} exec
 * @returns {string}
 */
export function resolveAuthoritativeSessionId(exec) {
  const id = exec?.agent?.id || exec?.agent?.session?.id || exec?.agent?.session?.header?.id;
  if (!id || typeof id !== 'string') {
    throw new Error('DSH execution context did not provide an authoritative session id');
  }
  return id;
}

/**
 * Resolve the authoritative workspace path from the active session header or workingDirectory service.
 * @param {object} ctx
 * @param {object | undefined} exec
 * @returns {Promise<string>}
 */
export async function resolveAuthoritativeWorkspacePath(ctx, exec) {
  const headerCwd = exec?.agent?.session?.header?.cwd;
  if (typeof headerCwd === 'string' && headerCwd.trim()) {
    return headerCwd.trim();
  }
  const wd = ctx.get?.('workingDirectory');
  if (wd && exec?.agent) {
    const ensured = await wd.ensure(exec.agent, exec.signal);
    if (typeof ensured === 'string' && ensured.trim()) {
      return ensured.trim();
    }
  }
  throw new Error('DSH execution context did not provide a workspace path');
}

export const progressGetToolParameters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    includeArchived: {
      type: 'boolean',
      description: 'Include archived verified tasks (default false).',
    },
  },
};

export const reportToolParameters = {
  type: 'object',
  additionalProperties: false,
  required: ['task', 'workStatus', 'progressEstimate', 'nextDeliverable', 'summary'],
  properties: {
    taskId: {
      type: 'string',
      description:
        'Stable ID of an existing task (from project_progress_get). Always pass this when continuing, renaming, or turning a failing task green to avoid duplicate tasks; omit only when creating a new task.',
    },
    projectGoal: {
      type: 'string',
      description:
        'One concise sentence summarizing the overall project goal. Omit during subtask reports if the project already has a goal and overall scope has not changed.',
    },
    acceptanceCriteria: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Project-level verifiable acceptance criteria (2-5 concise items). Omit during subtask reports if already set and overall project scope has not changed.',
    },
    task: {
      type: 'string',
      description: 'Concise, clear task title in the user\'s conversation language.',
    },
    priority: {
      type: 'string',
      enum: ['P0', 'P1', 'P2'],
      description: 'Task priority (P0 highest, P1 normal, P2 low).',
    },
    workStatus: {
      type: 'string',
      enum: ['planned', 'in_progress', 'blocked', 'done'],
      description: 'Current work status, tracked separately from test/acceptance verification.',
    },
    progressEstimate: {
      type: 'number',
      minimum: 0,
      maximum: 100,
      description: 'Per-task completion estimate (0-100) for this task only.',
    },
    nextDeliverable: {
      type: 'string',
      description: 'Next concrete, verifiable deliverable for this task.',
    },
    summary: {
      type: 'string',
      description: 'Concise factual summary of completed work for the recent activity log.',
    },
    checks: {
      type: 'array',
      description:
        'Verification checks executed or tracked in this session. Checks marked passed are verified by the host against real exit-0 shell command executions in this session.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'state', 'note'],
        properties: {
          id: {
            type: 'string',
            description: 'Stable check ID (from project_progress_get) when updating an existing check.',
          },
          title: {
            type: 'string',
            description: 'Short check name.',
          },
          state: {
            type: 'string',
            enum: ['todo', 'running', 'passed', 'failed'],
            description: 'Mark passed only if this session ran the command with exit code 0; use todo if not yet run.',
          },
          command: {
            type: 'string',
            description:
              'Exact test or check command executed in this session. Required when state is passed; omitting command cannot verify passed.',
          },
          note: {
            type: 'string',
            description: 'Concise factual result summary.',
          },
        },
      },
    },
    issues: {
      type: 'array',
      description:
        'Concrete issues discovered or updated for this task. Passing an array reconciles open issues from the same session and task (omitted ones are marked resolved).',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'title', 'detail'],
        properties: {
          id: {
            type: 'string',
            description: 'Stable issue ID (from project_progress_get) when updating or resolving an existing issue.',
          },
          severity: {
            type: 'string',
            enum: ['P0', 'P1', 'P2'],
            description: 'Issue severity (P0 blocker/critical, P1 major, P2 minor).',
          },
          title: {
            type: 'string',
            description: 'Concise issue title without repeating a [P0]/[P1]/[P2] prefix.',
          },
          detail: {
            type: 'string',
            description: 'Factual details, reproduction context, or resolution note.',
          },
          status: {
            type: 'string',
            enum: ['open', 'resolved'],
            description: 'Issue status: open or resolved.',
          },
        },
      },
    },
  },
};

/**
 * Create the read-only `project_progress_get` tool bound to `ctx` and `store`.
 * Resolves the authoritative workspace directly from `exec.agent` and never accepts
 * `sessionId` or `workspacePath` arguments.
 *
 * @param {object} ctx
 * @param {ReturnType<import('./store.js').createProjectStore>} store
 */
export function createProgressGetTool(ctx, store) {
  return {
    name: 'project_progress_get',
    description:
      'Read the current workspace project goal, acceptance criteria, active tasks, failed/pending checks, and open issues with their stable IDs (taskId, checkId, issueId). Workspace scope is bound automatically by the host. Call once when reviewing workspace files/docs, planning, starting work, fixing failures, or before your first progress report.',
    parameters: progressGetToolParameters,
    output: {
      schema: {
        type: 'object',
        required: [
          'workspacePath',
          'revision',
          'goal',
          'hasGoalOverride',
          'acceptanceCriteria',
          'tasks',
          'failedChecks',
          'todoChecks',
          'openIssues',
          'observedExecutionsCount',
        ],
        properties: {
          workspacePath: { type: 'string' },
          revision: { type: 'number' },
          goal: { type: 'string' },
          hasGoalOverride: { type: 'boolean' },
          acceptanceCriteria: {
            type: 'array',
            items: { type: 'string' },
          },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              required: [
                'taskId',
                'title',
                'priority',
                'workStatus',
                'progressEstimate',
                'nextDeliverable',
                'origin',
                'verified',
                'hasFailedCheck',
                'archived',
                'hasManualOverride',
              ],
              properties: {
                taskId: { type: 'string' },
                title: { type: 'string' },
                priority: { type: 'string' },
                workStatus: { type: 'string' },
                progressEstimate: { type: 'number' },
                nextDeliverable: { type: 'string' },
                origin: { type: 'string' },
                verified: { type: 'boolean' },
                verifiedBy: { type: 'string' },
                hasFailedCheck: { type: 'boolean' },
                archived: { type: 'boolean' },
                hasManualOverride: { type: 'boolean' },
              },
            },
          },
          archivedTasksCount: { type: 'number' },
          includeArchived: { type: 'boolean' },
          failedChecks: {
            type: 'array',
            items: {
              type: 'object',
              required: ['checkId', 'taskId', 'title'],
              properties: {
                checkId: { type: 'string' },
                taskId: { type: 'string' },
                title: { type: 'string' },
                command: { type: 'string' },
                exitCode: { type: 'number' },
                outputSummary: { type: 'string' },
              },
            },
          },
          todoChecks: {
            type: 'array',
            items: {
              type: 'object',
              required: ['checkId', 'taskId', 'title'],
              properties: {
                checkId: { type: 'string' },
                taskId: { type: 'string' },
                title: { type: 'string' },
                command: { type: 'string' },
                outputSummary: { type: 'string' },
              },
            },
          },
          openIssues: {
            type: 'array',
            items: {
              type: 'object',
              required: ['issueId', 'severity', 'title'],
              properties: {
                issueId: { type: 'string' },
                taskId: { type: 'string' },
                severity: { type: 'string' },
                title: { type: 'string' },
                detail: { type: 'string' },
              },
            },
          },
          observedExecutionsCount: { type: 'number' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: formatProgressGetMarkdown(value),
        },
      ],
    },
    async execute(args, exec) {
      const includeArchived = args?.includeArchived === true;
      const rawWorkspacePath = await resolveAuthoritativeWorkspacePath(ctx, exec);
      const project = await store.read(rawWorkspacePath);
      const view = buildProjectView(project);

      const sourceTasks = includeArchived ? view.tasks : view.activeTasks;
      const orderedTasks = [...sourceTasks].sort((a, b) => {
        if (Boolean(a.archived) !== Boolean(b.archived)) {
          return a.archived ? 1 : -1;
        }
        if (Boolean(a.verified) !== Boolean(b.verified)) {
          return a.verified ? 1 : -1;
        }
        const statusDiff = (WORK_STATUS_RANK[a.workStatus] ?? 4) - (WORK_STATUS_RANK[b.workStatus] ?? 4);
        if (statusDiff !== 0) return statusDiff;
        return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
      });

      const tasks = orderedTasks.map((task) => ({
        taskId: task.id,
        title: task.title,
        priority: task.priority,
        workStatus: task.workStatus,
        progressEstimate: task.progressEstimate,
        nextDeliverable: task.nextDeliverable,
        origin: task.origin,
        verified: Boolean(task.verified),
        ...(task.verifiedBy ? { verifiedBy: task.verifiedBy } : {}),
        hasFailedCheck: Boolean(task.hasFailedCheck),
        archived: Boolean(task.archived),
        hasManualOverride: Boolean(task.hasManualOverride),
      }));

      const { failedChecks, todoChecks, openIssues } = extractFollowUpState(view, { includeArchived });

      return {
        workspacePath: view.workspacePath,
        revision: view.revision,
        goal: view.goal,
        hasGoalOverride: view.hasGoalOverride,
        acceptanceCriteria: view.acceptanceCriteria,
        tasks,
        archivedTasksCount: view.archivedTasks.length,
        includeArchived,
        failedChecks,
        todoChecks,
        openIssues,
        observedExecutionsCount: view.observedExecutions.length,
      };
    },
  };
}

/**
 * Create the `project_progress_report` tool handler bound to `ctx` and `store`.
 * @param {object} ctx
 * @param {ReturnType<import('./store.js').createProjectStore>} store
 */
export function createReportTool(ctx, store) {
  return {
    name: 'project_progress_report',
    description:
      'Report real task progress, verification check results, and concrete issues for the current workspace project. Session identity and workspace path are bound automatically by the host. Marking a check as passed requires a matching exit-0 shell command execution in this session; otherwise it is downgraded. Write titles, deliverables, summaries, and issues in the user\'s conversation language.',
    parameters: reportToolParameters,
    output: {
      schema: {
        type: 'object',
        required: ['ok', 'sessionId', 'workspacePath', 'taskId', 'revision', 'verifiedChecks', 'downgradedChecks'],
        properties: {
          ok: { type: 'boolean' },
          sessionId: { type: 'string' },
          workspacePath: { type: 'string' },
          taskId: { type: 'string' },
          revision: { type: 'number' },
          verifiedChecks: { type: 'number' },
          downgradedChecks: { type: 'number' },
          taskVerified: { type: 'boolean' },
          remainingFailedChecks: {
            type: 'array',
            items: {
              type: 'object',
              required: ['checkId', 'taskId', 'title'],
              properties: {
                checkId: { type: 'string' },
                taskId: { type: 'string' },
                title: { type: 'string' },
              },
            },
          },
          remainingOpenIssues: {
            type: 'array',
            items: {
              type: 'object',
              required: ['issueId', 'severity', 'title'],
              properties: {
                issueId: { type: 'string' },
                taskId: { type: 'string' },
                severity: { type: 'string' },
                title: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: formatReportFollowUpMarkdown(value),
        },
      ],
    },
    async execute(args, exec) {
      const sessionId = resolveAuthoritativeSessionId(exec);
      const rawWorkspacePath = await resolveAuthoritativeWorkspacePath(ctx, exec);
      const executions = extractShellExecutions(exec?.agent?.session);

      const { project, result } = await store.mutate(rawWorkspacePath, async (current, helpers) => {
        let verifiedChecks = 0;
        let downgradedChecks = 0;
        let nextChecks = args.checks;

        if (Array.isArray(args.checks)) {
          const verified = await verifyReportedChecks(args.checks, executions, {
            now: helpers.now,
            sessionId,
            taskId: args.taskId || args.task,
            writeOutput: helpers.writeOutput,
          });
          nextChecks = verified.checks;
          downgradedChecks = verified.downgradedCount + verified.mismatchedCount;
          verifiedChecks = verified.checks.filter((c) => c.state === 'passed' && c.verifiedBy === 'evidence').length;
        }

        const applied = applySessionReport(
          current,
          { ...args, ...(nextChecks !== undefined ? { checks: nextChecks } : {}) },
          { sessionId, workspacePath: helpers.workspacePath, now: helpers.now }
        );

        const view = buildProjectView(applied.project);
        const reportedTask = view.tasks.find((task) => task.id === applied.taskId);
        const followUps = extractFollowUpState(view, { includeArchived: false });

        return {
          project: applied.project,
          result: {
            taskId: applied.taskId,
            revision: view.revision,
            verifiedChecks,
            downgradedChecks,
            taskVerified: Boolean(reportedTask?.verified),
            workspacePath: helpers.workspacePath,
            remainingFailedChecks: followUps.failedChecks.map((check) => ({
              checkId: check.checkId,
              taskId: check.taskId,
              title: check.title,
            })),
            remainingOpenIssues: followUps.openIssues.map((issue) => ({
              issueId: issue.issueId,
              ...(issue.taskId ? { taskId: issue.taskId } : {}),
              severity: issue.severity,
              title: issue.title,
            })),
          },
        };
      });

      return {
        ok: true,
        sessionId,
        workspacePath: result.workspacePath,
        taskId: result.taskId,
        revision: project.revision,
        verifiedChecks: result.verifiedChecks,
        downgradedChecks: result.downgradedChecks,
        taskVerified: result.taskVerified,
        remainingFailedChecks: result.remainingFailedChecks,
        remainingOpenIssues: result.remainingOpenIssues,
      };
    },
  };
}

/**
 * Register both `project_progress_report` and `project_progress_get` on `ctx.tools`
 * and return a combined disposer that unregisters both cleanly.
 *
 * @param {object} ctx
 * @param {ReturnType<import('./store.js').createProjectStore>} store
 * @returns {() => void}
 */
export function registerProjectTools(ctx, store) {
  const disposeReport = ctx.tools.register(createReportTool(ctx, store));
  let disposeGet;
  try {
    disposeGet = ctx.tools.register(createProgressGetTool(ctx, store));
  } catch (error) {
    if (typeof disposeReport === 'function') disposeReport();
    throw error;
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (typeof disposeGet === 'function') disposeGet();
    if (typeof disposeReport === 'function') disposeReport();
  };
}

/**
 * Backward-compatible alias registering both `project_progress_report` and
 * `project_progress_get` on `ctx.tools`.
 *
 * @param {object} ctx
 * @param {ReturnType<import('./store.js').createProjectStore>} store
 * @returns {() => void}
 */
export function registerReportTool(ctx, store) {
  return registerProjectTools(ctx, store);
}
