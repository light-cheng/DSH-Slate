import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_OBSERVED_EXECUTIONS,
  SCHEMA_VERSION,
  applySessionReport,
  archiveTask,
  attachObservedCheck,
  buildProjectView,
  completeTask,
  compactCommandTitle,
  createEmptyProject,
  createTask,
  deleteCheck,
  deleteIssue,
  deleteTask,
  dismissObservedExecution,
  linkTaskSession,
  normalizeProject,
  recordObservedExecution,
  restoreGoal,
  restoreTask,
  setIssueStatus,
  updateGoal,
  updateTask,
  verifyTask,
} from '../src/domain.js';
import { extractShellExecutions, verifyReportedChecks } from '../src/evidence.js';

function makeSession(events) {
  return {
    seq: events.length,
    eventAt: (i) => events[i],
  };
}

test('empty project has zero summary counts and hidden priority/latest blocks', () => {
  const empty = createEmptyProject('/tmp/proj-a', '2026-11-21T10:00:00.000Z');
  const view = buildProjectView(empty);
  assert.equal(view.summary.inProgressCount, 0);
  assert.equal(view.summary.awaitingAcceptanceCount, 0);
  assert.equal(view.summary.openIssuesCount, 0);
  assert.equal(view.summary.verifiedCount, 0);
  assert.equal(view.priorityItem, null);
  assert.equal(view.latestVerified, null);
  assert.equal(view.tasks.length, 0);
});

test('FR-04: manual goal and task edits resist session overwrites until explicitly restored', () => {
  let project = createEmptyProject('/tmp/proj-a', '2026-11-21T10:00:00.000Z');
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: '初始目标',
      acceptanceCriteria: ['标准 A'],
      task: '订单接口',
      priority: 'P1',
      workStatus: 'in_progress',
      progressEstimate: 40,
      nextDeliverable: '实现取消恢复库存',
      summary: '创建接口骨架',
    },
    { sessionId: 'session-11111111', workspacePath: '/tmp/proj-a', now: '2026-11-21T10:01:00.000Z' }
  ));

  const taskId = project.tasks[0].id;
  project = updateGoal(project, { goal: '用户锁定目标', acceptanceCriteria: '用户标准 1\n用户标准 2' }, '2026-11-21T10:02:00.000Z');
  project = updateTask(
    project,
    { taskId, priority: 'P0', progressEstimate: 65, nextDeliverable: '用户自定义交付' },
    '2026-11-21T10:02:10.000Z'
  );

  // Session reports new goal, criteria, priority, 100%, and deliverable
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: '会话新目标',
      acceptanceCriteria: ['会话新标准'],
      taskId,
      task: '订单接口',
      priority: 'P2',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '会话最终交付',
      summary: '已完成全部开发',
    },
    { sessionId: 'session-11111111', workspacePath: '/tmp/proj-a', now: '2026-11-21T10:03:00.000Z' }
  ));

  let view = buildProjectView(project);
  assert.equal(view.goal, '用户锁定目标');
  assert.deepEqual(view.acceptanceCriteria, ['用户标准 1', '用户标准 2']);
  assert.equal(view.hasGoalOverride, true);
  assert.equal(view.tasks[0].priority, 'P0');
  assert.equal(view.tasks[0].progressEstimate, 65);
  assert.equal(view.tasks[0].nextDeliverable, '用户自定义交付');
  assert.equal(view.tasks[0].workStatus, 'done');
  assert.equal(view.tasks[0].hasManualOverride, true);

  // Restore task & goal back to latest session-reported snapshot
  project = restoreTask(project, { taskId }, '2026-11-21T10:04:00.000Z');
  project = restoreGoal(project, '2026-11-21T10:04:05.000Z');
  view = buildProjectView(project);

  assert.equal(view.goal, '会话新目标');
  assert.deepEqual(view.acceptanceCriteria, ['会话新标准']);
  assert.equal(view.hasGoalOverride, false);
  assert.equal(view.tasks[0].priority, 'P2');
  assert.equal(view.tasks[0].progressEstimate, 100);
  assert.equal(view.tasks[0].nextDeliverable, '会话最终交付');
  assert.equal(view.tasks[0].hasManualOverride, false);
});

test('FR-05 & AC-04: evidence verification enforces real exitCode===0 and separates completion from acceptance', async () => {
  const session = makeSession([
    {
      type: 'tool/call',
      seq: 0,
      data: { callId: 'c1', name: 'bash', arguments: JSON.stringify({ command: 'node --test test/orders.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 1,
      data: {
        message: { toolCallId: 'c1', source: { kind: 'tool', callId: 'c1' }, isError: false, content: [{ type: 'text', text: '✔ 3 passed\nℹ pass 3\nℹ fail 0' }] },
        meta: { cwd: '/tmp/proj-a' },
      },
    },
    {
      type: 'tool/call',
      seq: 2,
      data: { callId: 'c2', name: 'bash', arguments: JSON.stringify({ command: 'node --test test/mobile.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 3,
      data: {
        message: { toolCallId: 'c2', source: { kind: 'tool', callId: 'c2' }, isError: false, content: [{ type: 'text', text: '✖ fail 1\n[exit code: 1]' }] },
        meta: { cwd: '/tmp/proj-a' },
      },
    },
  ]);

  const execs = extractShellExecutions(session);
  assert.equal(execs.length, 2);
  assert.equal(execs[0].status, 'passed');
  assert.equal(execs[0].exitCode, 0);
  assert.equal(execs[1].status, 'failed');
  assert.equal(execs[1].exitCode, 1);

  const verified = await verifyReportedChecks(
    [
      { title: '订单测试', state: 'passed', command: 'node --test test/orders.test.js', note: '3 项通过' },
      { title: '虚假测试', state: 'passed', command: 'node --test test/nonexistent.test.js', note: '模型自报通过' },
      { title: '移动端伪报通过', state: 'passed', command: 'node --test test/mobile.test.js', note: '声称通过' },
    ],
    execs,
    { now: '2026-11-21T10:05:00.000Z' }
  );

  assert.equal(verified.checks[0].state, 'passed');
  assert.equal(verified.checks[0].verifiedBy, 'evidence');
  assert.equal(verified.checks[1].state, 'todo'); // downgraded due to no execution
  assert.equal(verified.checks[2].state, 'failed'); // overridden due to real exit code 1
  assert.equal(verified.checks[2].exitCode, 1);
  assert.equal(verified.downgradedCount, 1);
  assert.equal(verified.mismatchedCount, 1);

  // AC-04: completing a task does NOT mark it verified
  let project = createEmptyProject('/tmp/proj-a');
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: '测试分离',
      task: '人工审查任务',
      workStatus: 'in_progress',
      progressEstimate: 80,
      nextDeliverable: '等待完成',
      summary: '开发中',
      checks: [verified.checks[2]],
    },
    { sessionId: 'session-22222222', workspacePath: '/tmp/proj-a' }
  ));

  const taskId = project.tasks[0].id;
  project = completeTask(project, { taskId });
  let view = buildProjectView(project);
  assert.equal(view.tasks[0].workStatus, 'done');
  assert.equal(view.tasks[0].verified, false);
  assert.equal(view.summary.awaitingAcceptanceCount, 1);
  assert.equal(view.summary.verifiedCount, 0);
  assert.equal(view.latestVerified, null);
  assert.equal(view.priorityItem?.kind, 'check');
  assert.equal(view.priorityItem?.severity, '失败');

  // Explicit user confirmation marks it verified and clears priority focus while keeping historical check honest
  project = verifyTask(project, { taskId });
  view = buildProjectView(project);
  assert.equal(view.tasks[0].verified, true);
  assert.equal(view.tasks[0].verifiedBy, 'user');
  assert.equal(view.summary.awaitingAcceptanceCount, 0);
  assert.equal(view.summary.verifiedCount, 1);
  assert.equal(view.latestVerified.taskId, taskId);
  assert.equal(view.priorityItem, null);
  assert.equal(project.checks[0].state, 'failed');

  // Masked exit codes (e.g. `|| true` or `; echo $?`) cannot forge `passed` or stamp `exitCode: 0` on `failed`
  const maskedSession = makeSession([
    {
      type: 'tool/call',
      seq: 0,
      data: { callId: 'cmask', name: 'bash', arguments: JSON.stringify({ command: 'node --test test/mobile.test.js || true' }) },
    },
    {
      type: 'tool/result',
      seq: 1,
      data: {
        message: { toolCallId: 'cmask', source: { kind: 'tool', callId: 'cmask' }, isError: false, content: [{ type: 'text', text: '✖ fail 1\n[exit code: 0]' }] },
      },
    },
  ]);
  const maskedExecs = extractShellExecutions(maskedSession);
  assert.equal(maskedExecs[0].status, 'masked');
  assert.equal(maskedExecs[0].exitCode, null);

  const maskedRes = await verifyReportedChecks(
    [
      { title: '掩码伪装通过', state: 'passed', command: 'node --test test/mobile.test.js || true', note: 'claimed' },
      { title: '掩码失败记录', state: 'failed', command: 'node --test test/mobile.test.js || true', note: 'failed' },
    ],
    maskedExecs
  );
  assert.equal(maskedRes.checks[0].state, 'todo');
  assert.equal(maskedRes.downgradedCount, 1);
  assert.equal(maskedRes.checks[1].state, 'failed');
  assert.equal(maskedRes.checks[1].exitCode, null);
});

test('FR-06 & FR-08: stable issue IDs deduplicate updates, rank priority focus, and support multi-session tasks', () => {
  let project = createEmptyProject('/tmp/proj-a');
  ({ project } = applySessionReport(
    project,
    {
      task: '移动端检查',
      priority: 'P1',
      workStatus: 'in_progress',
      progressEstimate: 50,
      nextDeliverable: '修复溢出',
      summary: '首次排查',
      issues: [
        { id: 'iss-overflow', severity: 'P1', title: '横向溢出', detail: '760px 固定宽' },
        { severity: 'P2', title: '弱测试', detail: '缺断言' },
      ],
    },
    { sessionId: 'session-aaaaaaaa', workspacePath: '/tmp/proj-a', now: '2026-11-21T10:00:00.000Z' }
  ));

  const taskId = project.tasks[0].id;

  // Second report by another session on same task updates iss-overflow & omits P2 issue -> resolves P2 without creating duplicates
  ({ project } = applySessionReport(
    project,
    {
      taskId,
      task: '移动端检查',
      priority: 'P1',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '等待验收',
      summary: '复核更新',
      issues: [
        { id: 'iss-overflow', severity: 'P0', title: '横向溢出（严重）', detail: '375px 下阻断下单' },
      ],
    },
    { sessionId: 'session-aaaaaaaa', workspacePath: '/tmp/proj-a', now: '2026-11-21T10:01:00.000Z' }
  ));

  // Different session collaborates on the same taskId
  ({ project } = applySessionReport(
    project,
    {
      taskId,
      task: '移动端检查',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '已联调',
      summary: '协同补充',
    },
    { sessionId: 'session-bbbbbbbb', workspacePath: '/tmp/proj-a', now: '2026-11-21T10:02:00.000Z' }
  ));

  let view = buildProjectView(project);
  assert.equal(view.tasks.length, 1);
  assert.deepEqual(view.tasks[0].sessionIds, ['session-aaaaaaaa', 'session-bbbbbbbb']);
  assert.equal(view.issues.length, 2);
  assert.equal(view.summary.openIssuesCount, 1);
  assert.equal(view.priorityItem.id, 'iss-overflow');
  assert.equal(view.priorityItem.severity, 'P0');

  project = setIssueStatus(project, { issueId: 'iss-overflow', status: 'resolved' });
  view = buildProjectView(project);
  assert.equal(view.summary.openIssuesCount, 0);
  assert.equal(view.priorityItem, null);
});

test('FR-06: cross-session executed checks replace stale todo placeholders while keeping real evidence checks', () => {
  let project = createEmptyProject('/tmp/proj-a');
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: '发布前维护',
      task: 'v0.4.0 发布后维护',
      workStatus: 'in_progress',
      progressEstimate: 40,
      nextDeliverable: '跑全量测试',
      summary: '初始化基线',
      checks: [
        { id: 'chk-lint', title: '语法检查', state: 'todo', note: '尚未执行' },
        { title: '测试套件', state: 'todo', note: '尚未执行' },
      ],
    },
    { sessionId: 'session-init-1111', workspacePath: '/tmp/proj-a', now: '2026-11-22T09:00:00.000Z' }
  ));

  const taskId = project.tasks[0].id;
  assert.equal(project.checks.length, 2);

  // Second session passes real checks on the same taskId (updating chk-lint explicitly + adding npm test)
  ({ project } = applySessionReport(
    project,
    {
      taskId,
      task: 'v0.4.0 发布后维护',
      workStatus: 'in_progress',
      progressEstimate: 85,
      nextDeliverable: '发布核对',
      summary: '语法与测试均通过',
      checks: [
        {
          id: 'chk-lint',
          title: 'npm run check 语法检查',
          state: 'passed',
          command: 'npm run check',
          exitCode: 0,
          verifiedBy: 'evidence',
          evidenceMatched: true,
          note: '73/73 ok',
        },
        {
          title: 'npm test 全量测试',
          state: 'passed',
          command: 'npm test',
          exitCode: 0,
          verifiedBy: 'evidence',
          evidenceMatched: true,
          note: '478 passed',
        },
      ],
    },
    { sessionId: 'session-test-2222', workspacePath: '/tmp/proj-a', now: '2026-11-22T09:10:00.000Z' }
  ));

  // Stale todo placeholders from session-init-1111 must be gone; only 2 executed passed checks remain
  assert.equal(project.checks.length, 2);
  assert.equal(project.checks.every((c) => c.state === 'passed'), true);

  // Third session adding a todo check must NOT wipe earlier real passed checks from session-test-2222
  ({ project } = applySessionReport(
    project,
    {
      taskId,
      task: 'v0.4.0 发布后维护',
      workStatus: 'in_progress',
      progressEstimate: 90,
      nextDeliverable: 'Windows 烟测',
      summary: '登记补充检查',
      checks: [
        { title: 'Windows 真机烟测', state: 'todo', note: '待在 Windows 执行' },
      ],
    },
    { sessionId: 'session-doc-3333', workspacePath: '/tmp/proj-a', now: '2026-11-22T09:20:00.000Z' }
  ));

  assert.equal(project.checks.length, 3);
  assert.equal(project.checks.filter((c) => c.state === 'passed').length, 2);
  assert.equal(project.checks.filter((c) => c.state === 'todo').length, 1);
});

test('TDD red-to-green reuses unverified session task without taskId, clears superseded failed checks, and deduplicates activity', () => {
  let project = createEmptyProject('/tmp/proj-tdd');
  // 1. Same-session TDD red-to-green rename WITHOUT taskId
  ({ project } = applySessionReport(
    project,
    {
      task: '导出 CSV 测试（TDD 红）',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '实现 Ledger#exportCsv() 使 test/export.test.js 转绿',
      summary: '新增失败测试',
      checks: [
        { title: 'node --test 确认新导出测试失败', state: 'failed', command: 'node --test', exitCode: 1, note: '2 failed' },
      ],
    },
    { sessionId: 'session-tdd-1111', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:34:00.000Z' }
  ));
  assert.equal(project.tasks.length, 1);
  assert.equal(buildProjectView(project).priorityItem?.kind, 'check');

  // Same session fixes and renames task WITHOUT passing taskId
  ({ project } = applySessionReport(
    project,
    {
      task: '实现 Ledger#exportCsv（CSV 导出）',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '无，CSV 导出已完成',
      summary: '实现 exportCsv 并全部测试通过',
      checks: [
        { title: 'node --test 全部测试通过', state: 'passed', command: 'node --test', exitCode: 0, verifiedBy: 'evidence', evidenceMatched: true, note: '12 pass' },
      ],
    },
    { sessionId: 'session-tdd-1111', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:35:00.000Z' }
  ));

  let view = buildProjectView(project);
  assert.equal(view.tasks.length, 1);
  assert.equal(view.tasks[0].title, '实现 Ledger#exportCsv（CSV 导出）');
  assert.equal(view.tasks[0].verified, true);
  assert.equal(view.tasks[0].hasFailedCheck, false);
  assert.equal(view.priorityItem, null);
  assert.equal(project.checks.length, 1);
  assert.equal(project.checks[0].state, 'passed');

  // 2. Once task is verified, a subsequent unrelated report in the same session WITHOUT taskId starts a new task
  ({ project } = applySessionReport(
    project,
    {
      task: '补充文档',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '无',
      summary: '更新 README',
    },
    { sessionId: 'session-tdd-1111', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:36:00.000Z' }
  ));
  assert.equal(project.tasks.length, 2);

  // 3. Cross-session Red -> downgraded todo (must keep failed) -> Green on same taskId
  ({ project } = applySessionReport(
    project,
    {
      task: '修复筛选边界',
      workStatus: 'in_progress',
      progressEstimate: 30,
      nextDeliverable: '修复边界断言',
      summary: '复现失败',
      checks: [
        { title: '筛选测试', state: 'failed', command: 'node --test test/filter.test.js', exitCode: 1, note: '1 failed' },
      ],
    },
    { sessionId: 'session-b-2222', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:37:00.000Z' }
  ));
  const filterTaskId = project.tasks[2].id;

  // Session C reports a downgraded todo check -> must NOT clear Session B's failed check
  ({ project } = applySessionReport(
    project,
    {
      taskId: filterTaskId,
      task: '修复筛选边界',
      workStatus: 'done',
      progressEstimate: 90,
      nextDeliverable: '复跑筛选测试',
      summary: '口头汇报通过但未运行命令',
      checks: [
        { title: '筛选测试', state: 'todo', command: 'node --test test/filter.test.js', note: '未实际运行' },
      ],
    },
    { sessionId: 'session-c-3333', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:38:00.000Z' }
  ));
  view = buildProjectView(project);
  assert.equal(view.tasks[2].hasFailedCheck, true);
  assert.equal(view.tasks[2].verified, false);

  // Session D runs real passing check on filterTaskId -> supersedes failed check
  ({ project } = applySessionReport(
    project,
    {
      taskId: filterTaskId,
      task: '修复筛选边界',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '已完成',
      summary: '实测通过',
      checks: [
        { title: '全量测试', state: 'passed', command: 'node --test', exitCode: 0, verifiedBy: 'evidence', evidenceMatched: true, note: '14 pass' },
      ],
    },
    { sessionId: 'session-d-4444', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:39:00.000Z' }
  ));
  view = buildProjectView(project);
  assert.equal(view.tasks[2].verified, true);
  assert.equal(view.tasks[2].hasFailedCheck, false);
  assert.equal(view.priorityItem, null);

  // 4. Adjacent duplicate activity deduplication
  const countBefore = project.activity.length;
  ({ project } = applySessionReport(
    project,
    {
      taskId: filterTaskId,
      task: '修复筛选边界',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '已完成',
      summary: '实测通过',
    },
    { sessionId: 'session-d-4444', workspacePath: '/tmp/proj-tdd', now: '2026-11-22T11:40:00.000Z' }
  ));
  assert.equal(project.activity.length, countBefore);
});

test('deleteTask removes task and attached checks, detaches issues, recalculates view, and guards unknown taskId', () => {
  let project = createEmptyProject('/tmp/proj-del', '2026-11-23T01:00:00.000Z');

  // Task A: verified task with a failing check and a linked issue
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: '清理过期任务验证',
      task: '待删除任务 A',
      priority: 'P1',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '已归档任务输出',
      summary: 'A 上报完成',
      checks: [
        { id: 'chk-a-pass', title: 'A 通过测试', state: 'passed', command: 'npm test', exitCode: 0, verifiedBy: 'evidence', evidenceMatched: true },
        { id: 'chk-a-fail', title: 'A 失败检查', state: 'failed', command: 'npm run lint', exitCode: 1, note: 'exit 1' },
      ],
      issues: [
        { id: 'iss-a-open', severity: 'P2', title: 'A 关联遗留问题', detail: '需要后续跟进' },
      ],
    },
    { sessionId: 'session-deadbeef', workspacePath: '/tmp/proj-del', now: '2026-11-23T01:01:00.000Z' }
  ));

  // Task B: active task that must remain untouched
  ({ project } = applySessionReport(
    project,
    {
      task: '保留任务 B',
      priority: 'P0',
      workStatus: 'in_progress',
      progressEstimate: 50,
      nextDeliverable: '继续开发',
      summary: 'B 开发中',
      checks: [
        { id: 'chk-b-todo', title: 'B 待检查', state: 'todo', note: '待执行' },
      ],
    },
    { sessionId: 'session-livebeef', workspacePath: '/tmp/proj-del', now: '2026-11-23T01:02:00.000Z' }
  ));

  const taskA = project.tasks.find((t) => t.title === '待删除任务 A');
  const taskB = project.tasks.find((t) => t.title === '保留任务 B');
  assert.ok(taskA && taskB);

  let view = buildProjectView(project);
  assert.equal(view.tasks.length, 2);
  assert.equal(view.checks.length, 3);
  assert.equal(view.priorityItem?.id, 'chk-a-fail');

  assert.throws(() => deleteTask(project, { taskId: 'task-missing' }), /Unknown task: task-missing/);

  project = deleteTask(project, { taskId: taskA.id }, '2026-11-23T01:03:00.000Z');
  view = buildProjectView(project);

  assert.equal(view.tasks.length, 1);
  assert.equal(view.tasks[0].id, taskB.id);
  assert.deepEqual(view.checks.map((c) => c.id), ['chk-b-todo']);
  assert.equal(view.issues.length, 1);
  assert.equal(view.issues[0].id, 'iss-a-open');
  assert.equal(view.issues[0].taskId, null);
  assert.equal(view.issues[0].taskTitle, '');
  assert.equal(view.summary.totalTasks, 1);
  assert.equal(view.summary.inProgressCount, 1);
  assert.equal(view.summary.awaitingAcceptanceCount, 0);
  assert.equal(view.summary.openIssuesCount, 1);
  assert.equal(view.latestVerified, null);
  assert.equal(view.priorityItem?.id, 'iss-a-open');
  assert.match(view.activity[0], /#deadbeef：你删除了任务「待删除任务 A」/);
});

test('FR-05: ops_bash, script_path, dsh-ops failure markers, background promotion, and Windows command matching', async () => {
  const session = makeSession([
    // 1. Clean ops_bash build success with [cwd: ...] prefix and no [exit code: N] marker
    {
      type: 'tool/call',
      seq: 0,
      data: {
        callId: 'ops-1',
        name: 'ops_bash',
        arguments: JSON.stringify({ command: 'npm run dist', workdir: 'C:\\repo\\blackhole' }),
      },
    },
    {
      type: 'tool/result',
      seq: 1,
      data: {
        message: {
          toolCallId: 'ops-1',
          source: { kind: 'tool', callId: 'ops-1' },
          isError: false,
          content: [{ type: 'text', text: '[cwd: resolvedFrom="C:\\repo\\blackhole"; cwdSource="workdir"]\nintegrity labels are Medium under C:\\repo\\blackhole\\dist' }],
        },
      },
    },
    // 2. ops_bash Windows icacls with double quotes & single backslashes, output includes [exit code: 0]
    {
      type: 'tool/call',
      seq: 2,
      data: {
        callId: 'ops-2',
        name: 'ops_bash',
        arguments: JSON.stringify({ command: 'icacls "C:\\Program Files\\Black Hole\\Black Hole.exe"' }),
      },
    },
    {
      type: 'tool/result',
      seq: 3,
      data: {
        message: {
          toolCallId: 'ops-2',
          source: { kind: 'tool', callId: 'ops-2' },
          isError: false,
          content: [{ type: 'text', text: 'Mandatory Label\\Medium Mandatory Level\n[exit code: 0]' }],
        },
      },
    },
    // 3. ops_bash via script_path
    {
      type: 'tool/call',
      seq: 4,
      data: {
        callId: 'ops-3',
        name: 'ops_bash',
        arguments: JSON.stringify({ script_path: 'scripts/check.sh' }),
      },
    },
    {
      type: 'tool/result',
      seq: 5,
      data: {
        message: {
          toolCallId: 'ops-3',
          source: { kind: 'tool', callId: 'ops-3' },
          isError: false,
          content: [{ type: 'text', text: 'all checks ok' }],
        },
      },
    },
    // 4. dsh-ops non-zero exit with structured failure line
    {
      type: 'tool/call',
      seq: 6,
      data: { callId: 'ops-fail-exit', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run fail-exit' }) },
    },
    {
      type: 'tool/result',
      seq: 7,
      data: {
        message: {
          toolCallId: 'ops-fail-exit',
          isError: false,
          content: [{ type: 'text', text: '[EXIT_CODE; effects: unknown; retry: after-input-change] Fix command.\n[exit code: 1]' }],
        },
      },
    },
    // 5. ops_bash [cancelled]
    {
      type: 'tool/call',
      seq: 8,
      data: { callId: 'ops-cancel', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run cancel-cmd' }) },
    },
    {
      type: 'tool/result',
      seq: 9,
      data: {
        message: { toolCallId: 'ops-cancel', isError: false, content: [{ type: 'text', text: '[cancelled]' }] },
      },
    },
    // 6. ops_bash [error: spawn EPERM]
    {
      type: 'tool/call',
      seq: 10,
      data: { callId: 'ops-err', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run eperm-cmd' }) },
    },
    {
      type: 'tool/result',
      seq: 11,
      data: {
        message: { toolCallId: 'ops-err', isError: false, content: [{ type: 'text', text: '[error: spawn EPERM]' }] },
      },
    },
    // 7. ops_bash [signal: SIGTERM]
    {
      type: 'tool/call',
      seq: 12,
      data: { callId: 'ops-sig', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run sig-cmd' }) },
    },
    {
      type: 'tool/result',
      seq: 13,
      data: {
        message: { toolCallId: 'ops-sig', isError: false, content: [{ type: 'text', text: '[signal: SIGTERM]' }] },
      },
    },
    // 8. dsh-ops [POLICY_DENIED; effects: none; retry: never]
    {
      type: 'tool/call',
      seq: 14,
      data: { callId: 'ops-policy', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run policy-cmd' }) },
    },
    {
      type: 'tool/result',
      seq: 15,
      data: {
        message: {
          toolCallId: 'ops-policy',
          isError: false,
          content: [{ type: 'text', text: '[POLICY_DENIED; effects: none; retry: never] Ask user to switch permission.' }],
        },
      },
    },
    // 9. dsh-ops [sandbox: file access denied under workspace-write mode]
    {
      type: 'tool/call',
      seq: 16,
      data: { callId: 'ops-sbx', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run sbx-cmd' }) },
    },
    {
      type: 'tool/result',
      seq: 17,
      data: {
        message: {
          toolCallId: 'ops-sbx',
          isError: false,
          content: [{ type: 'text', text: '[sandbox: file access denied under workspace-write mode]' }],
        },
      },
    },
    // 10. dsh-ops promoted background job
    {
      type: 'tool/call',
      seq: 18,
      data: { callId: 'ops-bg', name: 'ops_bash', arguments: JSON.stringify({ command: 'npm run long-build' }) },
    },
    {
      type: 'tool/result',
      seq: 19,
      data: {
        message: {
          toolCallId: 'ops-bg',
          isError: false,
          content: [{ type: 'text', text: 'building...\n[still running after 120000ms; moved to background job j1 ("build")]' }],
        },
      },
    },
  ]);

  const execs = extractShellExecutions(session);
  assert.equal(execs.length, 10);
  assert.equal(execs[0].status, 'passed');
  assert.equal(execs[0].exitCode, 0);
  assert.equal(execs[0].cwd, 'C:\\repo\\blackhole');
  assert.equal(execs[1].status, 'passed');
  assert.equal(execs[2].command, 'bash scripts/check.sh');
  assert.equal(execs[2].status, 'passed');
  assert.equal(execs[3].status, 'failed');
  assert.equal(execs[3].exitCode, 1);
  assert.equal(execs[4].status, 'failed');
  assert.equal(execs[4].exitCode, null);
  assert.equal(execs[5].status, 'failed');
  assert.equal(execs[6].status, 'failed');
  assert.equal(execs[7].status, 'failed');
  assert.equal(execs[8].status, 'failed');
  assert.equal(execs[9].status, 'running');
  assert.equal(execs[9].exitCode, null);

  const verified = await verifyReportedChecks(
    [
      { title: '打包构建', state: 'passed', command: 'npm run dist', note: '生成安装包' },
      { title: 'exe 完整性级别', state: 'passed', command: "icacls 'C:/Program Files/Black Hole/Black Hole.exe'", note: 'Medium' },
      { title: '脚本检查', state: 'passed', command: 'scripts/check.sh', note: 'ok' },
      { title: '未运行命令', state: 'passed', command: 'npm run never-ran', note: '口头' },
      { title: '非零退出误报通过', state: 'passed', command: 'npm run fail-exit', note: 'claimed' },
      { title: '取消命令误报通过', state: 'passed', command: 'npm run cancel-cmd', note: 'claimed' },
      { title: 'spawn EPERM 误报通过', state: 'passed', command: 'npm run eperm-cmd', note: 'claimed' },
      { title: '策略拒绝误报通过', state: 'passed', command: 'npm run policy-cmd', note: 'claimed' },
      { title: '后台任务未完成误报通过', state: 'passed', command: 'npm run long-build', note: 'claimed' },
    ],
    execs,
    { now: '2026-11-23T03:00:00.000Z' }
  );

  assert.equal(verified.checks[0].state, 'passed');
  assert.equal(verified.checks[0].verifiedBy, 'evidence');
  assert.equal(verified.checks[1].state, 'passed');
  assert.equal(verified.checks[1].verifiedBy, 'evidence');
  assert.equal(verified.checks[2].state, 'passed');
  assert.equal(verified.checks[2].verifiedBy, 'evidence');
  assert.equal(verified.checks[3].state, 'todo');
  assert.equal(verified.checks[4].state, 'failed');
  assert.equal(verified.checks[4].exitCode, 1);
  assert.equal(verified.checks[5].state, 'failed');
  assert.equal(verified.checks[6].state, 'failed');
  assert.equal(verified.checks[7].state, 'failed');
  assert.equal(verified.checks[8].state, 'todo');
  assert.equal(verified.downgradedCount, 2);
  assert.equal(verified.mismatchedCount, 4);
});

test('FR-06: sanitizeIssueTitle strips duplicate severity prefixes without mutating P2P titles', () => {
  let project = createEmptyProject('/tmp/proj-issue-title', '2026-11-23T03:30:00.000Z');

  // Initial unprefixed report creates a stable issue ID
  ({ project } = applySessionReport(
    project,
    {
      task: '打包产物核查',
      workStatus: 'in_progress',
      progressEstimate: 50,
      nextDeliverable: '排查旧包问题',
      summary: '登记问题',
      issues: [
        { severity: 'P2', title: 'dist/ 打包产物仍是旧的 Ctrl+Q 行为', detail: '需要重新构建' },
        { severity: 'P1', title: 'P2P 同步连接超时', detail: '不应截断 P2P' },
      ],
    },
    { sessionId: 'session-issue-1', workspacePath: '/tmp/proj-issue-title', now: '2026-11-23T03:31:00.000Z' }
  ));

  const taskId = project.tasks[0].id;
  const originalIssueId = project.issues[0].id;

  // Second report repeats [P2] prefix -> hashes to same ID and strips redundant [P2]
  ({ project } = applySessionReport(
    project,
    {
      taskId,
      task: '打包产物核查',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '已验证',
      summary: '解决重名问题',
      issues: [
        { severity: 'P2', title: '[P2] dist/ 打包产物仍是旧的 Ctrl+Q 行为', detail: '已解决', status: 'resolved' },
        { severity: 'P0', title: '【P0】P1: P2P 同步连接超时', detail: '持续观察' },
      ],
    },
    { sessionId: 'session-issue-1', workspacePath: '/tmp/proj-issue-title', now: '2026-11-23T03:32:00.000Z' }
  ));

  // Simulate legacy persisted [P2] prefix directly in project.issues -> buildProjectView & selectPriorityFocus clean it too
  project.issues.push({
    id: 'iss-legacy',
    projectId: project.id,
    taskId,
    severity: 'P2',
    title: '[P2] 历史遗留重复前缀问题',
    detail: 'legacy',
    status: 'open',
    sourceSessionId: 'session-issue-1',
    createdAt: '2026-11-23T03:33:00.000Z',
    resolvedAt: null,
  });

  const view = buildProjectView(project);
  const first = view.issues.find((i) => i.id === originalIssueId);
  const second = view.issues.find((i) => i.id !== originalIssueId && i.id !== 'iss-legacy');
  const legacy = view.issues.find((i) => i.id === 'iss-legacy');

  assert.equal(view.issues.length, 3);
  assert.equal(first.title, 'dist/ 打包产物仍是旧的 Ctrl+Q 行为');
  assert.equal(first.status, 'resolved');
  assert.equal(second.title, 'P2P 同步连接超时');
  assert.equal(legacy.title, '历史遗留重复前缀问题');
  assert.equal(view.priorityItem.title, 'P2P 同步连接超时');
});

test('Schema v1 -> v2 lossless compatibility: normalizes missing fields on read and upgrades schemaVersion on write', () => {
  const legacyV1 = {
    schemaVersion: 1,
    id: 'proj-legacy001',
    workspacePath: '/tmp/legacy-v1',
    goal: 'v1 遗留项目',
    acceptanceCriteria: ['兼容读取'],
    manualOverrides: { goal: false, acceptanceCriteria: false },
    sessionGoal: 'v1 遗留项目',
    sessionAcceptanceCriteria: ['兼容读取'],
    tasks: [
      {
        id: 'task-v1-1',
        projectId: 'proj-legacy001',
        title: '旧任务标题',
        priority: 'P1',
        workStatus: 'in_progress',
        progressEstimate: 50,
        nextDeliverable: '升级存储',
        sessionIds: ['session-v1legacy'],
        primarySessionId: 'session-v1legacy',
        userVerified: false,
        userVerifiedAt: null,
        manualOverrides: { priority: false, progressEstimate: false, nextDeliverable: false },
        sessionSnapshot: { priority: 'P1', progressEstimate: 50, nextDeliverable: '升级存储' },
        createdAt: '2026-11-20T01:00:00.000Z',
        updatedAt: '2026-11-20T01:00:00.000Z',
      },
    ],
    checks: [],
    issues: [],
    reportEvents: [],
    activity: [],
    revision: 4,
    createdAt: '2026-11-20T01:00:00.000Z',
    updatedAt: '2026-11-20T01:00:00.000Z',
  };

  // Pure read via normalizeProject / buildProjectView must not mutate v1 input
  const normalized = normalizeProject(legacyV1);
  assert.equal(normalized.schemaVersion, 1);
  assert.deepEqual(normalized.observedExecutions, []);
  assert.equal(normalized.tasks[0].origin, 'session');
  assert.equal(normalized.tasks[0].archived, false);
  assert.equal(normalized.tasks[0].archivedAt, null);
  assert.equal(normalized.tasks[0].manualOverrides.title, false);
  assert.equal('observedExecutions' in legacyV1, false);

  const viewV1 = buildProjectView(legacyV1);
  assert.equal(viewV1.schemaVersion, 1);
  assert.deepEqual(viewV1.observedExecutions, []);
  assert.equal(viewV1.activeTasks.length, 1);
  assert.equal(viewV1.archivedTasks.length, 0);
  assert.equal(viewV1.tasks[0].origin, 'session');
  assert.equal(viewV1.tasks[0].archived, false);

  // Write operation upgrades schemaVersion to 2 and seeds sessionSnapshot.title for title restore
  let upgraded = updateTask(
    legacyV1,
    { taskId: 'task-v1-1', title: '用户改写标题' },
    '2026-11-27T01:00:00.000Z'
  );
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.equal(upgraded.tasks[0].title, '用户改写标题');
  assert.equal(upgraded.tasks[0].manualOverrides.title, true);
  assert.equal(buildProjectView(upgraded).tasks[0].hasManualOverride, true);

  upgraded = restoreTask(upgraded, { taskId: 'task-v1-1', fields: ['title'] }, '2026-11-27T01:01:00.000Z');
  assert.equal(upgraded.tasks[0].title, '旧任务标题');
  assert.equal(upgraded.tasks[0].manualOverrides.title, false);
  assert.equal(buildProjectView(upgraded).tasks[0].hasManualOverride, false);
});

test('FR-14: createTask creates manual task, real session claims it, and title manual override resists overwrite until restored', () => {
  let project = createEmptyProject('/tmp/proj-manual', '2026-11-27T02:00:00.000Z');
  assert.equal(project.schemaVersion, SCHEMA_VERSION);

  assert.throws(
    () => createTask(project, { title: '   ', priority: 'P0' }),
    (err) => err?.code === 'slate/invalid-task'
  );

  project = createTask(
    project,
    { title: '补齐暗色截图验收', priority: 'P0', nextDeliverable: '产出暗色双语截图' },
    '2026-11-27T02:01:00.000Z'
  );

  assert.equal(project.revision, 1);
  assert.equal(project.tasks.length, 1);
  const manualTask = project.tasks[0];
  assert.equal(manualTask.origin, 'manual');
  assert.equal(manualTask.workStatus, 'planned');
  assert.equal(manualTask.progressEstimate, 0);
  assert.deepEqual(manualTask.sessionIds, []);
  assert.equal(manualTask.primarySessionId, '');
  assert.equal(project.activity[0], '你新建了任务「补齐暗色截图验收」');

  let view = buildProjectView(project);
  assert.equal(view.tasks[0].primaryLabel, '');
  assert.equal(view.tasks[0].origin, 'manual');
  assert.equal(view.summary.inProgressCount, 1);

  // User locks task title before a session claims it
  project = updateTask(
    project,
    { taskId: manualTask.id, title: '用户锁定：暗色双语验收' },
    '2026-11-27T02:02:00.000Z'
  );
  assert.equal(project.tasks[0].manualOverrides.title, true);
  assert.equal(project.activity[0], '你手动调整了「用户锁定：暗色双语验收」');

  // Real session claims the manual task via taskId (omitting priority -> preserves P0)
  ({ project } = applySessionReport(
    project,
    {
      taskId: manualTask.id,
      task: '会话拟定的新标题',
      workStatus: 'in_progress',
      progressEstimate: 60,
      nextDeliverable: '正在校验双语对比',
      summary: '认领并推进暗色验收',
    },
    { sessionId: 'session-claim999', workspacePath: '/tmp/proj-manual', now: '2026-11-27T02:03:00.000Z' }
  ));

  view = buildProjectView(project);
  assert.equal(view.tasks.length, 1);
  assert.equal(view.tasks[0].origin, 'manual');
  assert.deepEqual(view.tasks[0].sessionIds, ['session-claim999']);
  assert.equal(view.tasks[0].primarySessionId, 'session-claim999');
  assert.equal(view.tasks[0].primaryLabel, '#claim999');
  assert.equal(view.tasks[0].priority, 'P0');
  assert.equal(view.tasks[0].workStatus, 'in_progress');
  assert.equal(view.tasks[0].progressEstimate, 60);
  assert.equal(view.tasks[0].title, '用户锁定：暗色双语验收'); // manual override resisted!
  assert.equal(view.tasks[0].hasManualOverride, true);

  // Restoring task title adopts the session snapshot title
  project = restoreTask(project, { taskId: manualTask.id }, '2026-11-27T02:04:00.000Z');
  view = buildProjectView(project);
  assert.equal(view.tasks[0].title, '会话拟定的新标题');
  assert.equal(view.tasks[0].hasManualOverride, false);
});

test('FR-14: archiveTask guards unverified tasks, excludes archived tasks from summary/priorityItem/latestVerified, and preserves history', () => {
  let project = createEmptyProject('/tmp/proj-arch', '2026-11-27T03:00:00.000Z');
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: '归档测试',
      task: '订单接口联调',
      priority: 'P0',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '验收',
      summary: '完成实现',
      checks: [
        { id: 'chk-order-pass', title: '订单单测', state: 'passed', command: 'npm test', exitCode: 0, verifiedBy: 'evidence', evidenceMatched: true, note: 'all green' },
      ],
      issues: [
        { id: 'iss-order-note', severity: 'P2', title: '补充日志采样', detail: '低优先级后续优化' },
      ],
    },
    { sessionId: 'session-arch1111', workspacePath: '/tmp/proj-arch', now: '2026-11-27T03:01:00.000Z' }
  ));

  ({ project } = applySessionReport(
    project,
    {
      task: '进行中任务',
      priority: 'P1',
      workStatus: 'in_progress',
      progressEstimate: 30,
      nextDeliverable: '补测试',
      summary: '开发中',
    },
    { sessionId: 'session-arch2222', workspacePath: '/tmp/proj-arch', now: '2026-11-27T03:02:00.000Z' }
  ));

  const verifiedTaskId = project.tasks[0].id;
  const activeTaskId = project.tasks[1].id;

  // Unverified task cannot be archived
  assert.throws(
    () => archiveTask(project, { taskId: activeTaskId, archived: true }),
    (err) => err?.code === 'slate/task-not-verified'
  );
  assert.throws(
    () => archiveTask(project, { taskId: 'task-nope', archived: true }),
    (err) => err?.code === 'slate/task-not-found'
  );

  // Archive verified task
  project = archiveTask(project, { taskId: verifiedTaskId, archived: true }, '2026-11-27T03:03:00.000Z');
  let view = buildProjectView(project);

  assert.equal(view.tasks.length, 2);
  assert.equal(view.activeTasks.length, 1);
  assert.equal(view.archivedTasks.length, 1);
  assert.equal(view.archivedTasks[0].id, verifiedTaskId);
  assert.equal(view.archivedTasks[0].archived, true);
  assert.equal(view.archivedTasks[0].archivedAt, '2026-11-27T03:03:00.000Z');

  // Summary, latestVerified, and priorityItem exclude archived task while preserving checks & issues traceability
  assert.equal(view.summary.totalTasks, 1);
  assert.equal(view.summary.inProgressCount, 1);
  assert.equal(view.summary.verifiedCount, 0);
  assert.equal(view.summary.archivedCount, 1);
  assert.equal(view.latestVerified, null);
  assert.equal(view.priorityItem, null); // issue on archived task excluded from priority focus
  assert.equal(view.checks.length, 1);
  assert.equal(view.checks[0].taskTitle, '订单接口联调');
  assert.equal(view.issues.length, 1);
  assert.equal(view.issues[0].taskTitle, '订单接口联调');

  // Unarchiving restores task into active view
  project = archiveTask(project, { taskId: verifiedTaskId, archived: false }, '2026-11-27T03:04:00.000Z');
  view = buildProjectView(project);
  assert.equal(view.activeTasks.length, 2);
  assert.equal(view.archivedTasks.length, 0);
  assert.equal(view.summary.verifiedCount, 1);
  assert.equal(view.latestVerified?.taskId, verifiedTaskId);
  assert.equal(view.priorityItem?.id, 'iss-order-note');
});

test('FR-13: recordObservedExecution deduplicates by callId, skips covered checks, caps at 10, and returns evicted outputRefs', () => {
  let project = createEmptyProject('/tmp/proj-obs', '2026-11-27T04:00:00.000Z');

  // Existing executed check for session-obs1 running `npm run build`
  ({ project } = applySessionReport(
    project,
    {
      task: '构建检查',
      workStatus: 'in_progress',
      progressEstimate: 50,
      nextDeliverable: '完成构建',
      summary: '已跑构建',
      checks: [
        { title: '构建', state: 'passed', command: 'npm run build', exitCode: 0, verifiedBy: 'evidence', evidenceMatched: true, outputRef: 'outputs/abc/shared.txt' },
        { title: '待执行单测', state: 'todo', command: 'npm test', note: '尚未跑' },
      ],
    },
    { sessionId: 'session-obs1', workspacePath: '/tmp/proj-obs', now: '2026-11-27T04:01:00.000Z' }
  ));

  const revBeforeSkip = project.revision;
  // Already covered by executed check in same session -> skipped
  const skippedCovered = recordObservedExecution(
    project,
    { callId: 'call-build', sessionId: 'session-obs1', toolName: 'bash', command: 'npm run build', status: 'passed', exitCode: 0, outputSummary: 'ok' },
    '2026-11-27T04:02:00.000Z'
  );
  assert.equal(skippedCovered.recorded, false);
  assert.equal(skippedCovered.project.revision, revBeforeSkip);

  // `todo` check does NOT block observing real execution of `npm test`
  const longSummary = 'x'.repeat(500);
  const first = recordObservedExecution(
    project,
    {
      callId: 'call-1',
      sessionId: 'session-obs1',
      toolName: 'bash',
      command: 'npm test',
      status: 'passed',
      exitCode: 0,
      outputSummary: longSummary,
      outputRef: 'outputs/abc/shared.txt', // also referenced by existing check!
      finishedAt: '2026-11-27T04:03:01.000Z',
    },
    '2026-11-27T04:03:01.000Z'
  );
  assert.equal(first.recorded, true);
  project = first.project;
  assert.ok(project.observedExecutions[0].outputSummary.length <= 360);

  // Duplicate callId is deduplicated
  const dup = recordObservedExecution(
    project,
    { callId: 'call-1', sessionId: 'session-obs1', toolName: 'bash', command: 'npm test', status: 'passed', exitCode: 0, outputSummary: 'ok' },
    '2026-11-27T04:03:02.000Z'
  );
  assert.equal(dup.recorded, false);
  assert.equal(dup.project.revision, project.revision);

  // Add 11 more unique executions -> total 12 attempted -> cap at 10, evicting #1 and #2
  const allEvicted = [];
  for (let i = 2; i <= 12; i++) {
    const res = recordObservedExecution(
      project,
      {
        callId: `call-${i}`,
        sessionId: 'session-obs2',
        toolName: 'bash',
        command: `node --test test/suite-${i}.test.js`,
        status: i % 2 === 0 ? 'failed' : 'passed',
        exitCode: i % 2 === 0 ? 1 : 0,
        outputSummary: `suite ${i}`,
        outputRef: `outputs/abc/obs-${i}.txt`,
        finishedAt: `2026-11-27T04:04:${String(i).padStart(2, '0')}.000Z`,
      },
      `2026-11-27T04:04:${String(i).padStart(2, '0')}.000Z`
    );
    assert.equal(res.recorded, true);
    project = res.project;
    allEvicted.push(...res.evictedOutputRefs);
  }

  assert.equal(project.observedExecutions.length, MAX_OBSERVED_EXECUTIONS);
  // Entry #1's outputRef (`outputs/abc/shared.txt`) is still referenced by a check, so ONLY entry #2's ref is evicted!
  assert.deepEqual(allEvicted, ['outputs/abc/obs-2.txt']);

  const view = buildProjectView(project);
  assert.equal(view.observedExecutions.length, MAX_OBSERVED_EXECUTIONS);
  // Sorted newest-first and includes sourceLabel
  assert.equal(view.observedExecutions[0].callId, 'call-12');
  assert.equal(view.observedExecutions[0].sourceLabel, '#obs2');
});

test('FR-13: attachObservedCheck writes verifiedBy=evidence & binds session, applySessionReport auto-absorbs, and dismissObservedExecution cleans up', () => {
  let project = createEmptyProject('/tmp/proj-attach', '2026-11-27T05:00:00.000Z');
  project = createTask(project, { title: '手动验收任务', priority: 'P1', nextDeliverable: '跑单测' }, '2026-11-27T05:01:00.000Z');
  const manualTaskId = project.tasks[0].id;

  // Record 3 observed executions across 2 sessions
  let rec = recordObservedExecution(
    project,
    {
      id: 'obs-pass-1',
      callId: 'c-pass-1',
      sessionId: 'session-run11111',
      toolName: 'bash',
      command: 'node --test test/orders.test.js',
      status: 'passed',
      exitCode: 0,
      outputSummary: '4 passed',
      outputRef: 'outputs/k/obs-pass-1.txt',
      finishedAt: '2026-11-27T05:02:00.000Z',
    },
    '2026-11-27T05:02:00.000Z'
  );
  project = rec.project;

  rec = recordObservedExecution(
    project,
    {
      id: 'obs-absorb-1',
      callId: 'c-absorb-1',
      sessionId: 'session-run22222',
      toolName: 'bash',
      command: 'npm test',
      status: 'passed',
      exitCode: 0,
      outputSummary: '10 passed',
      outputRef: 'outputs/k/obs-absorb-1.txt',
      finishedAt: '2026-11-27T05:02:30.000Z',
    },
    '2026-11-27T05:02:30.000Z'
  );
  project = rec.project;

  rec = recordObservedExecution(
    project,
    {
      id: 'obs-dismiss-1',
      callId: 'c-dismiss-1',
      sessionId: 'session-run33333',
      toolName: 'bash',
      command: 'npm test',
      status: 'failed',
      exitCode: 1,
      outputSummary: '1 failed',
      outputRef: 'outputs/k/obs-dismiss-1.txt',
      finishedAt: '2026-11-27T05:02:45.000Z',
    },
    '2026-11-27T05:02:45.000Z'
  );
  project = rec.project;

  // 1. Attach obs-pass-1 to the manual task -> creates evidence-backed check and binds real session
  const attached = attachObservedCheck(
    project,
    { observedId: 'obs-pass-1', taskId: manualTaskId, title: '订单测试' },
    '2026-11-27T05:03:00.000Z'
  );
  project = attached.project;

  const attachedCheck = project.checks.find((c) => c.id === attached.checkId);
  assert.ok(attachedCheck);
  assert.equal(attachedCheck.state, 'passed');
  assert.equal(attachedCheck.verifiedBy, 'evidence');
  assert.equal(attachedCheck.evidenceMatched, true);
  assert.equal(attachedCheck.outputRef, 'outputs/k/obs-pass-1.txt');
  assert.equal(attachedCheck.sourceSessionId, 'session-run11111');
  assert.equal(project.observedExecutions.some((o) => o.id === 'obs-pass-1'), false);

  let view = buildProjectView(project);
  assert.equal(view.tasks[0].verified, true);
  assert.equal(view.tasks[0].verifiedBy, 'evidence');
  assert.deepEqual(view.tasks[0].sessionIds, ['session-run11111']);
  assert.equal(view.tasks[0].primarySessionId, 'session-run11111');

  // 2. Session-run22222 reports matching `npm test` check -> auto-absorbs obs-absorb-1, but NOT session-run33333's obs-dismiss-1
  ({ project } = applySessionReport(
    project,
    {
      task: '全量单测任务',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: '完成',
      summary: '运行全量测试通过',
      checks: [
        { title: '全量单测', state: 'passed', command: 'npm test', exitCode: 0, verifiedBy: 'evidence', evidenceMatched: true, note: '10 passed' },
      ],
    },
    { sessionId: 'session-run22222', workspacePath: '/tmp/proj-attach', now: '2026-11-27T05:04:00.000Z' }
  ));

  assert.equal(project.observedExecutions.some((o) => o.id === 'obs-absorb-1'), false);
  assert.equal(project.observedExecutions.some((o) => o.id === 'obs-dismiss-1'), true);

  // 3. Dismiss obs-dismiss-1 -> removes entry and returns outputRef for pruning
  const dismissed = dismissObservedExecution(project, { observedId: 'obs-dismiss-1' }, '2026-11-27T05:05:00.000Z');
  project = dismissed.project;
  assert.equal(dismissed.dismissedId, 'obs-dismiss-1');
  assert.equal(dismissed.removedOutputRef, 'outputs/k/obs-dismiss-1.txt');
  assert.equal(project.observedExecutions.length, 0);

  assert.throws(
    () => dismissObservedExecution(project, { observedId: 'obs-missing' }),
    (err) => err?.code === 'slate/observed-not-found'
  );
  assert.throws(
    () => attachObservedCheck(project, { observedId: 'obs-missing', taskId: manualTaskId }),
    (err) => err?.code === 'slate/observed-not-found'
  );
});

test('FR-05 adversarial anti-spoofing: blocks omitted command, compound masking, pipe masking, negation, and unrelated runner/substring spoofing', async () => {
  const session = makeSession([
    // 1. Trivial `pwd` execution — must NEVER verify an omitted-command `passed` claim
    {
      type: 'tool/call',
      seq: 0,
      data: { callId: 'adv-pwd', name: 'bash', arguments: JSON.stringify({ command: 'pwd' }) },
    },
    {
      type: 'tool/result',
      seq: 1,
      data: { message: { toolCallId: 'adv-pwd', isError: false, content: [{ type: 'text', text: '/tmp/repo\n[exit code: 0]' }] } },
    },
    // 2. Compound `; printf 'done\n'` masking a failing test command
    {
      type: 'tool/call',
      seq: 2,
      data: { callId: 'adv-semi', name: 'bash', arguments: JSON.stringify({ command: "node --test missing.test.js; printf 'done\\n'" }) },
    },
    {
      type: 'tool/result',
      seq: 3,
      data: { message: { toolCallId: 'adv-semi', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 3. Newline-separated command masking a failing test without `set -e`
    {
      type: 'tool/call',
      seq: 4,
      data: { callId: 'adv-nl', name: 'bash', arguments: JSON.stringify({ command: 'node --test missing-nl.test.js\nprintf ok' }) },
    },
    {
      type: 'tool/result',
      seq: 5,
      data: { message: { toolCallId: 'adv-nl', isError: false, content: [{ type: 'text', text: 'ok\n[exit code: 0]' }] } },
    },
    // 4. `|| printf ok` fallback masking failure
    {
      type: 'tool/call',
      seq: 6,
      data: { callId: 'adv-or', name: 'bash', arguments: JSON.stringify({ command: "node --test missing-or.test.js || printf 'ok'" }) },
    },
    {
      type: 'tool/result',
      seq: 7,
      data: { message: { toolCallId: 'adv-or', isError: false, content: [{ type: 'text', text: 'ok\n[exit code: 0]' }] } },
    },
    // 5. Pipe without `pipefail` masking failure (`| cat`)
    {
      type: 'tool/call',
      seq: 8,
      data: { callId: 'adv-pipe', name: 'bash', arguments: JSON.stringify({ command: 'node --test missing-pipe.test.js | cat' }) },
    },
    {
      type: 'tool/result',
      seq: 9,
      data: { message: { toolCallId: 'adv-pipe', isError: false, content: [{ type: 'text', text: 'fail\n[exit code: 0]' }] } },
    },
    // 6. Negation `! node --test ...`
    {
      type: 'tool/call',
      seq: 10,
      data: { callId: 'adv-neg', name: 'bash', arguments: JSON.stringify({ command: '! node --test missing-neg.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 11,
      data: { message: { toolCallId: 'adv-neg', isError: false, content: [{ type: 'text', text: '[exit code: 0]' }] } },
    },
    // 7. Reading a test file via `cat` must NEVER verify `node --test` on that same test file
    {
      type: 'tool/call',
      seq: 12,
      data: { callId: 'adv-cat', name: 'bash', arguments: JSON.stringify({ command: 'cat test/spoofed.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 13,
      data: { message: { toolCallId: 'adv-cat', isError: false, content: [{ type: 'text', text: 'test(...)\n[exit code: 0]' }] } },
    },
    // 8. Short command `test` must NEVER verify `npm test` via reverse substring matching
    {
      type: 'tool/call',
      seq: 14,
      data: { callId: 'adv-short', name: 'bash', arguments: JSON.stringify({ command: 'test -d .' }) },
    },
    {
      type: 'tool/result',
      seq: 15,
      data: { message: { toolCallId: 'adv-short', isError: false, content: [{ type: 'text', text: '[exit code: 0]' }] } },
    },
    // 8b. `node -e` printing a test path must NEVER verify `node --test <path>`
    {
      type: 'tool/call',
      seq: 150,
      data: { callId: 'adv-node-eval', name: 'bash', arguments: JSON.stringify({ command: 'node -e "console.log(\'test/eval-spoof.test.js\')"' }) },
    },
    {
      type: 'tool/result',
      seq: 151,
      data: { message: { toolCallId: 'adv-node-eval', isError: false, content: [{ type: 'text', text: 'test/eval-spoof.test.js\n[exit code: 0]' }] } },
    },
    // 8c. Nested `bash -c "node --test ...; printf done"` must be classified as masked
    {
      type: 'tool/call',
      seq: 152,
      data: { callId: 'adv-bash-c', name: 'bash', arguments: JSON.stringify({ command: 'bash -c "node --test missing-sub.test.js; printf done"' }) },
    },
    {
      type: 'tool/result',
      seq: 153,
      data: { message: { toolCallId: 'adv-bash-c', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 8d. `set -e; set +e; node --test ...; printf done` (disabling errexit mid-script)
    {
      type: 'tool/call',
      seq: 154,
      data: { callId: 'adv-set-plus-e', name: 'bash', arguments: JSON.stringify({ command: 'set -e; set +e; node --test missing-pluse.test.js; printf done' }) },
    },
    {
      type: 'tool/result',
      seq: 155,
      data: { message: { toolCallId: 'adv-set-plus-e', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 8e. Subshell `(node --test ...; printf done)` hiding `;` inside parens
    {
      type: 'tool/call',
      seq: 156,
      data: { callId: 'adv-subshell', name: 'bash', arguments: JSON.stringify({ command: '(node --test missing-paren.test.js; printf done)' }) },
    },
    {
      type: 'tool/result',
      seq: 157,
      data: { message: { toolCallId: 'adv-subshell', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 8f. Brace group `{ node --test ...; printf done; }`
    {
      type: 'tool/call',
      seq: 158,
      data: { callId: 'adv-brace', name: 'bash', arguments: JSON.stringify({ command: '{ node --test missing-brace.test.js; printf done; }' }) },
    },
    {
      type: 'tool/result',
      seq: 159,
      data: { message: { toolCallId: 'adv-brace', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 8g. Shell comment smuggling + `--help` info-only flag
    {
      type: 'tool/call',
      seq: 160,
      data: { callId: 'adv-comment', name: 'bash', arguments: JSON.stringify({ command: 'node --test --help # test/comment-spoof.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 161,
      data: { message: { toolCallId: 'adv-comment', isError: false, content: [{ type: 'text', text: 'Usage: node [options]\n[exit code: 0]' }] } },
    },
    // 8h. Direct `--help` with test filename (no comment) must NEVER verify test run
    {
      type: 'tool/call',
      seq: 162,
      data: { callId: 'adv-help-arg', name: 'bash', arguments: JSON.stringify({ command: 'node --test --help test/help-arg.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 163,
      data: { message: { toolCallId: 'adv-help-arg', isError: false, content: [{ type: 'text', text: 'Usage: node [options]\n[exit code: 0]' }] } },
    },
    // 8i. Subshell with trailing redirection `(node --test ...; printf done) 2>&1`
    {
      type: 'tool/call',
      seq: 164,
      data: { callId: 'adv-sub-redir', name: 'bash', arguments: JSON.stringify({ command: '(node --test missing-redir.test.js; printf done) 2>&1' }) },
    },
    {
      type: 'tool/result',
      seq: 165,
      data: { message: { toolCallId: 'adv-sub-redir', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 8j. `set +e && node --test ...; printf done` (mixing set +e and test in one statement)
    {
      type: 'tool/call',
      seq: 166,
      data: { callId: 'adv-mix-pluse', name: 'bash', arguments: JSON.stringify({ command: 'set +e && node --test missing-mix.test.js; printf done' }) },
    },
    {
      type: 'tool/result',
      seq: 167,
      data: { message: { toolCallId: 'adv-mix-pluse', isError: false, content: [{ type: 'text', text: 'done\n[exit code: 0]' }] } },
    },
    // 8k. Legitimate `pytest -v test/app.test.py` (`-v` verbose must NOT be blocked!)
    {
      type: 'tool/call',
      seq: 168,
      data: { callId: 'legit-pytest-v', name: 'bash', arguments: JSON.stringify({ command: 'pytest -v test/app.test.py' }) },
    },
    {
      type: 'tool/result',
      seq: 169,
      data: { message: { toolCallId: 'legit-pytest-v', isError: false, content: [{ type: 'text', text: '1 passed\n[exit code: 0]' }] } },
    },
    // 9. Legitimate fail-fast `&&` chain + quoted regex `|` must STILL pass!
    {
      type: 'tool/call',
      seq: 16,
      data: {
        callId: 'legit-and',
        name: 'bash',
        arguments: JSON.stringify({ command: 'sleep 1 && node --test --test-name-pattern="foo|bar;baz" test/legit.test.js' }),
      },
    },
    {
      type: 'tool/result',
      seq: 17,
      data: { message: { toolCallId: 'legit-and', isError: false, content: [{ type: 'text', text: '✔ 2 passed\n[exit code: 0]' }] } },
    },
    // 10. Legitimate `cd dir; node --test` (pure setup before `;`) must STILL pass!
    {
      type: 'tool/call',
      seq: 18,
      data: { callId: 'legit-cd', name: 'bash', arguments: JSON.stringify({ command: 'cd subpkg; node --test test/sub.test.js' }) },
    },
    {
      type: 'tool/result',
      seq: 19,
      data: { message: { toolCallId: 'legit-cd', isError: false, content: [{ type: 'text', text: '✔ 1 passed\n[exit code: 0]' }] } },
    },
    // 11. Legitimate `set -e; npm run build; npm test` must STILL pass!
    {
      type: 'tool/call',
      seq: 20,
      data: { callId: 'legit-sete', name: 'bash', arguments: JSON.stringify({ command: 'set -e; npm run build; npm test' }) },
    },
    {
      type: 'tool/result',
      seq: 21,
      data: { message: { toolCallId: 'legit-sete', isError: false, content: [{ type: 'text', text: '✔ ok\n[exit code: 0]' }] } },
    },
  ]);

  const execs = extractShellExecutions(session);
  assert.equal(execs[1].status, 'masked');
  assert.equal(execs[2].status, 'masked');
  assert.equal(execs[3].status, 'masked');
  assert.equal(execs[4].status, 'masked');
  assert.equal(execs[5].status, 'masked');
  assert.equal(execs[9].status, 'masked'); // nested bash -c "; printf done"
  assert.equal(execs[10].status, 'masked'); // set -e; set +e; ...
  assert.equal(execs[11].status, 'masked'); // (node --test ...; printf done)
  assert.equal(execs[12].status, 'masked'); // { node --test ...; printf done; }
  assert.equal(execs[15].status, 'masked'); // (node --test ...; printf done) 2>&1
  assert.equal(execs[16].status, 'masked'); // set +e && node --test ...; printf done
  assert.equal(execs[17].status, 'passed'); // pytest -v
  assert.equal(execs[18].status, 'passed');
  assert.equal(execs[19].status, 'passed');
  assert.equal(execs[20].status, 'passed');

  const verified = await verifyReportedChecks(
    [
      // Spoof attempts -> ALL must downgrade to todo
      { title: '省略命令蹭 pwd', state: 'passed', note: 'claimed pass without command' },
      { title: '分号 printf 掩盖失败', state: 'passed', command: 'node --test missing.test.js', note: 'masked ; printf' },
      { title: '换行掩盖失败', state: 'passed', command: 'node --test missing-nl.test.js', note: 'masked newline' },
      { title: '逻辑或 printf 掩盖失败', state: 'passed', command: 'node --test missing-or.test.js', note: 'masked || printf' },
      { title: '管道 cat 掩盖失败', state: 'passed', command: 'node --test missing-pipe.test.js', note: 'masked pipe' },
      { title: '取反掩盖失败', state: 'passed', command: 'node --test missing-neg.test.js', note: 'masked negation' },
      { title: 'cat 文件冒充 node --test', state: 'passed', command: 'node --test test/spoofed.test.js', note: 'cat spoof' },
      { title: '短命令反向子串冒充', state: 'passed', command: 'npm run test -d .', note: 'reverse substr spoof' },
      { title: 'node -e 冒充 node --test', state: 'passed', command: 'node --test test/eval-spoof.test.js', note: 'eval spoof' },
      { title: 'bash -c 分号掩盖失败', state: 'passed', command: 'bash -c "node --test missing-sub.test.js; printf done"', note: 'bash -c spoof' },
      { title: 'set -e 后 set +e 关闭 errexit', state: 'passed', command: 'node --test missing-pluse.test.js', note: 'set +e spoof' },
      { title: '子 shell 括号掩盖失败', state: 'passed', command: 'node --test missing-paren.test.js', note: 'subshell spoof' },
      { title: '花括号分组掩盖失败', state: 'passed', command: 'node --test missing-brace.test.js', note: 'brace spoof' },
      { title: '注释偷渡测试文件名', state: 'passed', command: 'node --test test/comment-spoof.test.js', note: 'comment spoof' },
      { title: '--help 附带文件名冒充测试', state: 'passed', command: 'node --test test/help-arg.test.js', note: 'help arg spoof' },
      { title: '带重定向的子 shell 掩盖失败', state: 'passed', command: 'node --test missing-redir.test.js', note: 'subshell redir spoof' },
      { title: 'set +e && test 分号掩盖失败', state: 'passed', command: 'node --test missing-mix.test.js', note: 'mix set+e spoof' },
      // Legitimate checks -> ALL must verify as evidence
      { title: '合法 pytest -v 详细模式', state: 'passed', command: 'pytest test/app.test.py', note: '1 passed' },
      { title: '合法 && 与引号内管道分号', state: 'passed', command: 'node --test --test-name-pattern="foo|bar;baz" test/legit.test.js', note: '2 passed' },
      { title: '合法 cd 前置分号', state: 'passed', command: 'node --test test/sub.test.js', note: '1 passed' },
      { title: '合法 set -e 串行', state: 'passed', command: 'npm run build', note: 'built' },
    ],
    execs,
    { now: '2026-11-28T02:05:00.000Z' }
  );

  for (let i = 0; i < 17; i++) {
    assert.equal(verified.checks[i].state, 'todo', `Expected spoof #${i} (${verified.checks[i].title}) to downgrade to todo`);
    assert.equal(verified.checks[i].verifiedBy, undefined);
  }
  assert.equal(verified.downgradedCount, 17);

  for (let i = 17; i < 21; i++) {
    assert.equal(verified.checks[i].state, 'passed', `Expected legit #${i} (${verified.checks[i].title}) to pass`);
    assert.equal(verified.checks[i].verifiedBy, 'evidence');
  }
});

test('FR-15: activityEntries emit structured i18n kinds and parse legacy v1 Chinese strings losslessly', () => {
  let project = createEmptyProject('/tmp/proj-act', '2026-11-28T02:00:00.000Z');
  project = createTask(project, { title: 'Release notes checklist', priority: 'P2', nextDeliverable: 'Draft notes' }, '2026-11-28T02:01:00.000Z');
  project = updateGoal(project, { goal: 'Ship v0.2.0', acceptanceCriteria: ['Tests pass'] }, '2026-11-28T02:02:00.000Z');
  const taskId = project.tasks[0].id;
  project = verifyTask(project, { taskId }, '2026-11-28T02:03:00.000Z');
  project = archiveTask(project, { taskId, archived: true }, '2026-11-28T02:04:00.000Z');

  const view = buildProjectView(project);
  assert.equal(view.activityEntries[0].kind, 'task_archived');
  assert.equal(view.activityEntries[0].params.title, 'Release notes checklist');
  assert.equal(view.activityEntries[1].kind, 'task_verified');
  assert.equal(view.activityEntries[2].kind, 'goal_updated');
  assert.equal(view.activityEntries[3].kind, 'task_created');
  assert.equal(view.activityEntries[3].params.title, 'Release notes checklist');

  // Legacy v1 persisted project with ONLY Chinese string `activity` (no `activityEntries`)
  const legacyV1 = {
    schemaVersion: 1,
    id: 'proj-legacy',
    workspacePath: '/tmp/proj-legacy',
    goal: 'Old goal',
    acceptanceCriteria: [],
    tasks: [],
    checks: [],
    issues: [],
    activity: [
      '你新建了任务「Manual task」',
      '#12345678：你确认「Order API」验收通过',
      '你更新了项目目标与验收标准',
      '#12345678：Implemented order cancellation',
    ],
    revision: 3,
  };
  const legacyView = buildProjectView(legacyV1);
  assert.equal(legacyView.activityEntries.length, 4);
  assert.deepEqual(legacyView.activityEntries[0], { text: '你新建了任务「Manual task」', kind: 'task_created', params: { title: 'Manual task' } });
  assert.deepEqual(legacyView.activityEntries[1], { text: '#12345678：你确认「Order API」验收通过', kind: 'task_verified', params: { label: '#12345678', title: 'Order API' } });
  assert.deepEqual(legacyView.activityEntries[2], { text: '你更新了项目目标与验收标准', kind: 'goal_updated', params: {} });
  assert.deepEqual(legacyView.activityEntries[3], { text: '#12345678：Implemented order cancellation', kind: 'session_reported', params: { label: '#12345678', summary: 'Implemented order cancellation' } });
});

test('attachObservedCheck compacts long command titles and deleteCheck removes a single check cleanly', () => {
  let project = createEmptyProject('/tmp/proj-check-del', '2026-11-28T03:00:00.000Z');
  project = createTask(
    project,
    { title: '发布质量核验', priority: 'P1', nextDeliverable: '通过全部单测' },
    '2026-11-28T03:01:00.000Z'
  );
  const taskId = project.tasks[0].id;

  const longCmd = 'swift test --filter EasyRightTests --parallel --verbose --scratch-path /tmp/custom-build-dir --disable-sandbox';
  assert.equal(compactCommandTitle('npm test'), 'npm test');
  const compacted = compactCommandTitle(longCmd);
  assert.ok(compacted.length <= 72, `expected compacted title <= 72 chars, got ${compacted.length}`);
  assert.ok(compacted.endsWith('…'));

  // Seed two observed checks: one passed, one failed long command
  ({ project } = recordObservedExecution(
    project,
    {
      id: 'obs-pass-short',
      callId: 'call-pass',
      sessionId: 'session-chk11111',
      toolName: 'bash',
      command: 'npm test',
      status: 'passed',
      exitCode: 0,
      outputSummary: 'ok',
    },
    '2026-11-28T03:02:00.000Z'
  ));
  ({ project } = recordObservedExecution(
    project,
    {
      id: 'obs-fail-long',
      callId: 'call-fail',
      sessionId: 'session-chk11111',
      toolName: 'bash',
      command: longCmd,
      status: 'failed',
      exitCode: 1,
      outputSummary: 'exit 1',
    },
    '2026-11-28T03:03:00.000Z'
  ));

  let passCheckId;
  let failCheckId;
  ({ project, checkId: passCheckId } = attachObservedCheck(
    project,
    { observedId: 'obs-pass-short', taskId },
    '2026-11-28T03:04:00.000Z'
  ));
  ({ project, checkId: failCheckId } = attachObservedCheck(
    project,
    { observedId: 'obs-fail-long', taskId },
    '2026-11-28T03:05:00.000Z'
  ));

  const failCheck = project.checks.find((c) => c.id === failCheckId);
  assert.equal(failCheck.title, compacted);
  assert.equal(failCheck.command, longCmd); // Full raw command preserved!

  // Failed check blocks task verification and surfaces in priorityItem
  let view = buildProjectView(project);
  assert.equal(view.checks.length, 2);
  assert.equal(view.tasks[0].hasFailedCheck, true);
  assert.equal(view.tasks[0].verified, false);
  assert.equal(view.priorityItem?.id, failCheckId);

  // Unknown checkId throws slate/check-not-found
  assert.throws(
    () => deleteCheck(project, { checkId: 'chk-missing' }),
    (err) => err?.code === 'slate/check-not-found'
  );

  // Deleting the failed check restores task verification via remaining passed check
  project = deleteCheck(project, { checkId: failCheckId }, '2026-11-28T03:06:00.000Z');
  view = buildProjectView(project);
  assert.equal(view.checks.length, 1);
  assert.equal(view.checks[0].id, passCheckId);
  assert.equal(view.tasks[0].hasFailedCheck, false);
  assert.equal(view.tasks[0].verified, true);
  assert.equal(view.priorityItem, null);
  assert.equal(view.activityEntries[0].kind, 'check_deleted');
  assert.equal(view.activityEntries[0].params.label, '#chk11111');

  // Legacy Chinese parser also recognizes check_deleted
  const legacyCheckDel = buildProjectView({
    ...project,
    activityEntries: undefined,
  });
  assert.equal(legacyCheckDel.activityEntries[0].kind, 'check_deleted');
  assert.equal(legacyCheckDel.activityEntries[0].params.label, '#chk11111');
});

test('deleteIssue removes a single issue cleanly, recalculates openIssuesCount and priorityItem, and emits structured activity', () => {
  let project = createEmptyProject('/tmp/proj-issue-del', '2026-11-28T04:00:00.000Z');
  ({ project } = applySessionReport(
    project,
    {
      task: '发布核验',
      workStatus: 'in_progress',
      progressEstimate: 50,
      nextDeliverable: '核对哈希',
      summary: '上报两条问题',
      issues: [
        { id: 'iss-p0', severity: 'P0', title: 'SHA-256 不一致', detail: '需要更新 Cask' },
        { id: 'iss-p2', severity: 'P2', title: '文档示例路径过旧', detail: '可后续修正' },
      ],
    },
    { sessionId: 'session-iss22222', workspacePath: '/tmp/proj-issue-del', now: '2026-11-28T04:01:00.000Z' }
  ));

  let view = buildProjectView(project);
  assert.equal(view.summary.openIssuesCount, 2);
  assert.equal(view.priorityItem?.id, 'iss-p0');

  assert.throws(
    () => deleteIssue(project, { issueId: 'iss-nope' }),
    (err) => err?.code === 'slate/issue-not-found'
  );

  project = deleteIssue(project, { issueId: 'iss-p0' }, '2026-11-28T04:02:00.000Z');
  view = buildProjectView(project);
  assert.equal(view.issues.length, 1);
  assert.equal(view.issues[0].id, 'iss-p2');
  assert.equal(view.summary.openIssuesCount, 1);
  assert.equal(view.priorityItem?.id, 'iss-p2');
  assert.equal(view.activityEntries[0].kind, 'issue_deleted');
  assert.equal(view.activityEntries[0].params.label, '#iss22222');

  const legacyIssueDel = buildProjectView({ ...project, activityEntries: undefined });
  assert.equal(legacyIssueDel.activityEntries[0].kind, 'issue_deleted');
  assert.equal(legacyIssueDel.activityEntries[0].params.label, '#iss22222');
});

test('linkTaskSession binds dispatched session onto manual task, flips planned -> in_progress, and emits task_dispatched activity', () => {
  let project = createEmptyProject('/tmp/proj-dispatch', '2026-11-28T05:00:00.000Z');
  project = createTask(
    project,
    { title: '交付一个项目 icon', priority: 'P1', nextDeliverable: '生成浅色与深色 PNG 图标' },
    '2026-11-28T05:01:00.000Z'
  );
  const taskId = project.tasks[0].id;
  assert.equal(project.tasks[0].workStatus, 'planned');
  assert.deepEqual(project.tasks[0].sessionIds, []);

  assert.throws(
    () => linkTaskSession(project, { taskId: 'task-nope', sessionId: 'session-disp1111' }),
    (err) => err?.code === 'slate/task-not-found'
  );
  assert.throws(
    () => linkTaskSession(project, { taskId, sessionId: '   ' }),
    (err) => err?.code === 'slate/invalid-params'
  );

  project = linkTaskSession(project, { taskId, sessionId: 'session-disp1111' }, '2026-11-28T05:02:00.000Z');
  const view = buildProjectView(project);
  assert.equal(view.tasks[0].workStatus, 'in_progress');
  assert.equal(view.tasks[0].primarySessionId, 'session-disp1111');
  assert.deepEqual(view.tasks[0].sessionIds, ['session-disp1111']);
  assert.equal(view.activityEntries[0].kind, 'task_dispatched');
  assert.equal(view.activityEntries[0].params.label, '#disp1111');
  assert.equal(view.activityEntries[0].params.title, '交付一个项目 icon');

  const legacyDisp = buildProjectView({ ...project, activityEntries: undefined });
  assert.equal(legacyDisp.activityEntries[0].kind, 'task_dispatched');
  assert.equal(legacyDisp.activityEntries[0].params.label, '#disp1111');
});
