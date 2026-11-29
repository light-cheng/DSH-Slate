import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFixSessionPrompt } from '../src/bootstrap.js';
import { createRpcDispatcher } from '../src/rpc.js';
import { createProjectStore, workspaceKey } from '../src/store.js';
import { createReportTool } from '../src/tool.js';
import { applySessionReport, recordObservedExecution } from '../src/domain.js';

function createMockCtx(extra = {}) {
  const services = new Map(Object.entries(extra));
  return {
    get(key) {
      return services.get(key);
    },
  };
}

test('FR-02: project_progress_report rejects missing agent context and ignores spoofed params', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-tool-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const tool = createReportTool(createMockCtx(), store);

    // Schema must NOT expose sessionId parameter
    assert.equal('sessionId' in tool.parameters.properties, false);

    await assert.rejects(
      () => tool.execute({ task: 'test', workStatus: 'in_progress', progressEstimate: 10, nextDeliverable: 'x', summary: 'y' }, {}),
      /authoritative session id/i
    );

    const exec = {
      agent: {
        id: 'session-real-head-1234',
        session: {
          id: 'session-real-head-1234',
          header: { id: 'session-real-head-1234', cwd: ws },
          seq: 2,
          eventAt(i) {
            return [
              { type: 'tool/call', seq: 0, data: { callId: 'call-1', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) } },
              { type: 'tool/result', seq: 1, data: { message: { toolCallId: 'call-1', source: { kind: 'tool', callId: 'call-1' }, isError: false, content: [{ type: 'text', text: '3 passed' }] } } },
            ][i];
          },
        },
      },
    };

    const output = await tool.execute(
      {
        projectGoal: '权威身份项目',
        task: '库存服务',
        priority: 'P0',
        workStatus: 'done',
        progressEstimate: 100,
        nextDeliverable: '发布',
        summary: '完成且测试通过',
        checks: [
          { title: '单元测试', state: 'passed', command: 'npm test', note: '3 项通过' },
          { title: '未运行检查', state: 'passed', command: 'npm run missing-test', note: '口头宣称通过' },
        ],
      },
      exec
    );

    assert.equal(output.ok, true);
    assert.equal(output.sessionId, 'session-real-head-1234');
    assert.equal(output.verifiedChecks, 1);
    assert.equal(output.downgradedChecks, 1);

    const persisted = await store.read(ws);
    assert.equal(persisted.tasks[0].primarySessionId, 'session-real-head-1234');
    assert.equal(persisted.checks[0].state, 'passed');
    assert.equal(persisted.checks[1].state, 'todo');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('RPC dispatcher handles getState, mutations, restore, and error responses cleanly', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const ctx = createMockCtx({
      workspaceRegistry: {
        list: () => [{ path: ws, sessionIds: ['session-web-1'] }],
      },
    });
    const dispatch = createRpcDispatcher(ctx, store);

    // Unknown workspace returns null for getState, error for mutations
    const emptyNoWs = await dispatch('getState', {});
    assert.equal(emptyNoWs.ok, true);
    assert.equal(emptyNoWs.value, null);

    const mutNoWs = await dispatch('updateGoal', { goal: 'x' });
    assert.equal(mutNoWs.ok, false);
    assert.equal(mutNoWs.error.code, 'slate/invalid-workspace');

    // Bound session resolves workspace via workspaceRegistry
    const goalRes = await dispatch('updateGoal', {
      sessionId: 'session-web-1',
      goal: 'RPC 设置的目标',
      acceptanceCriteria: ['规则 1', '规则 2'],
    });
    assert.equal(goalRes.ok, true);
    assert.equal(goalRes.value.goal, 'RPC 设置的目标');
    assert.equal(goalRes.value.hasGoalOverride, true);

    const badEndpoint = await dispatch('nope', { sessionId: 'session-web-1' });
    assert.equal(badEndpoint.ok, false);
    assert.equal(badEndpoint.error.code, 'slate/unknown-endpoint');

    // deleteTask removes task & checks, detaches issues, and persists
    await store.mutate(ws, (current, helpers) =>
      applySessionReport(
        current,
        {
          task: '待移除初始化任务',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: '无',
          summary: '测试插入',
          checks: [{ id: 'chk-rpc-del', title: '检查项', state: 'todo' }],
          issues: [{ id: 'iss-rpc-keep', severity: 'P1', title: '独立问题' }],
        },
        { sessionId: 'session-old-9999', workspacePath: ws, now: helpers.now }
      ).project
    );

    const beforeDel = await dispatch('getState', { sessionId: 'session-web-1' });
    assert.equal(beforeDel.value.tasks.length, 1);
    const delId = beforeDel.value.tasks[0].id;

    const delMissing = await dispatch('deleteTask', { sessionId: 'session-web-1', taskId: 'task-not-found' });
    assert.equal(delMissing.ok, false);
    assert.match(delMissing.error.message, /Unknown task/);

    const delRes = await dispatch('deleteTask', { sessionId: 'session-web-1', taskId: delId });
    assert.equal(delRes.ok, true);
    assert.equal(delRes.value.tasks.length, 0);
    assert.equal(delRes.value.checks.length, 0);
    assert.equal(delRes.value.issues.length, 1);
    assert.equal(delRes.value.issues[0].taskId, null);

    const afterReload = await store.read(ws);
    assert.equal(afterReload.tasks.length, 0);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-11 / AC-10: getCheckOutput returns check & observed artifacts and rejects cross-workspace, missing, or injected paths', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-out-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const wsA = join(tempRoot, 'repo-a');
    const wsB = join(tempRoot, 'repo-b');
    await mkdir(wsA, { recursive: true });
    await mkdir(wsB, { recursive: true });
    const store = createProjectStore({ dshHome });
    const ctx = createMockCtx({
      workspaceRegistry: {
        list: () => [
          { id: 'ws-a', path: wsA, sessionIds: ['ses-a'] },
          { id: 'ws-b', path: wsB, sessionIds: ['ses-b'] },
        ],
      },
    });
    const dispatch = createRpcDispatcher(ctx, store);

    const longContent = 'LINE-A '.repeat(80);
    const hugeContent = 'H'.repeat(70 * 1024);

    // Populate workspace A with one check with outputRef, one check without outputRef, and one observed execution with >64KiB output
    let obsHugeId = '';
    await store.mutate(wsA, async (current, helpers) => {
      const refCheck = await helpers.writeOutput('chk-a-with-out', longContent);
      const step1 = applySessionReport(
        current,
        {
          task: '构建验证',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: '发布',
          summary: '完成检查',
          checks: [
            {
              id: 'chk-a-with-out',
              title: '带输出检查',
              state: 'failed',
              command: 'npm test',
              exitCode: 1,
              outputSummary: 'failed',
              outputRef: refCheck,
            },
            {
              id: 'chk-a-no-out',
              title: '无输出检查',
              state: 'todo',
            },
          ],
        },
        { sessionId: 'ses-a', workspacePath: helpers.workspacePath, now: helpers.now }
      ).project;

      const refHuge = await helpers.writeOutput('obs-huge-1', hugeContent);
      const obsRes = recordObservedExecution(
        step1,
        {
          id: 'obs-huge-1',
          callId: 'call-huge',
          sessionId: 'ses-a',
          toolName: 'bash',
          command: 'npm run verify',
          status: 'failed',
          exitCode: 2,
          outputSummary: 'huge fail',
          outputRef: refHuge,
        },
        helpers.now
      );
      obsHugeId = obsRes.observedId;
      return obsRes.project;
    });

    // Populate workspace B with its own check + artifact
    await store.mutate(wsB, async (current, helpers) => {
      const refB = await helpers.writeOutput('chk-b-secret', 'TOP-SECRET-WS-B');
      return applySessionReport(
        current,
        {
          task: '另一个仓库任务',
          workStatus: 'in_progress',
          progressEstimate: 50,
          nextDeliverable: '测试',
          summary: '进行中',
          checks: [
            {
              id: 'chk-b-secret',
              title: 'B 仓库检查',
              state: 'failed',
              command: 'pytest',
              exitCode: 1,
              outputRef: refB,
            },
          ],
        },
        { sessionId: 'ses-b', workspacePath: helpers.workspacePath, now: helpers.now }
      ).project;
    });

    // 1. Valid checkId read (ignoring injected path/outputRef fields in payload!)
    const okCheck = await dispatch('getCheckOutput', {
      sessionId: 'ses-a',
      checkId: 'chk-a-with-out',
      outputRef: '../../../etc/passwd',
      path: '/etc/passwd',
      fileName: '../../secret.txt',
    });
    assert.equal(okCheck.ok, true);
    assert.equal(okCheck.value.content, longContent);
    assert.equal(okCheck.value.truncated, false);
    assert.equal(okCheck.value.fileName, 'chk-a-with-out.txt');
    assert.equal(okCheck.value.bytes, Buffer.byteLength(longContent, 'utf8'));

    // 2. Valid observedId read with >64KiB truncation marker
    const okObs = await dispatch('getCheckOutput', {
      sessionId: 'ses-a',
      observedId: obsHugeId,
    });
    assert.equal(okObs.ok, true);
    assert.equal(okObs.value.truncated, true);
    assert.match(okObs.value.content, /\.\.\.\[truncated at 64KiB\]/);

    // 3. Reject missing checkId & observedId
    const missingParams = await dispatch('getCheckOutput', { sessionId: 'ses-a' });
    assert.equal(missingParams.ok, false);
    assert.equal(missingParams.error.code, 'slate/invalid-params');

    // 4. Reject check without outputRef
    const noRef = await dispatch('getCheckOutput', {
      sessionId: 'ses-a',
      checkId: 'chk-a-no-out',
      outputRef: `outputs/${workspaceKey(store.canonicalizeWorkspacePath(wsA))}/chk-a-with-out.txt`,
    });
    assert.equal(noRef.ok, false);
    assert.equal(noRef.error.code, 'slate/output-not-found');

    // 5. Reject cross-workspace checkId
    const crossWs = await dispatch('getCheckOutput', {
      sessionId: 'ses-a',
      checkId: 'chk-b-secret',
    });
    assert.equal(crossWs.ok, false);
    assert.equal(crossWs.error.code, 'slate/output-not-found');

    // 6. Reject traversal outputRef if record on disk was corrupted/tampered
    await store.mutate(wsA, (current) => {
      const next = structuredClone(current);
      next.checks.push({
        id: 'chk-tampered',
        projectId: next.id,
        taskId: next.tasks[0].id,
        title: 'tampered',
        state: 'failed',
        outputRef: '../../../etc/passwd',
        sourceSessionId: 'ses-a',
      });
      return next;
    });
    const tampered = await dispatch('getCheckOutput', {
      sessionId: 'ses-a',
      checkId: 'chk-tampered',
    });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.error.code, 'slate/invalid-output-ref');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-13 / FR-14: createTask, updateTask(title), archiveTask, attachObservedCheck, dismissObservedCheck & deleteTask prune outputs', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-actions-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const ctx = createMockCtx({
      workspaceRegistry: {
        list: () => [{ id: 'ws-act', path: ws, sessionIds: ['ses-act-1'] }],
      },
    });
    const dispatch = createRpcDispatcher(ctx, store);

    // 1. createTask rejects blank title and creates manual task on valid input
    const badCreate = await dispatch('createTask', { sessionId: 'ses-act-1', title: '   ' });
    assert.equal(badCreate.ok, false);
    assert.equal(badCreate.error.code, 'slate/invalid-task');

    const createdRes = await dispatch('createTask', {
      sessionId: 'ses-act-1',
      title: '订单超时重试',
      priority: 'P0',
      nextDeliverable: '补齐单测',
    });
    assert.equal(createdRes.ok, true);
    assert.equal(createdRes.value.tasks.length, 1);
    const manualTask = createdRes.value.tasks[0];
    assert.equal(manualTask.origin, 'manual');
    assert.equal(manualTask.workStatus, 'planned');
    assert.deepEqual(manualTask.sessionIds, []);
    assert.equal(manualTask.priority, 'P0');
    assert.equal(manualTask.nextDeliverable, '补齐单测');

    // 2. updateTask passes optional title and locks manualOverrides.title
    const editedRes = await dispatch('updateTask', {
      sessionId: 'ses-act-1',
      taskId: manualTask.id,
      title: '订单超时重试机制',
      priority: 'P1',
    });
    assert.equal(editedRes.ok, true);
    assert.equal(editedRes.value.tasks[0].title, '订单超时重试机制');
    assert.equal(editedRes.value.tasks[0].manualOverrides.title, true);
    assert.equal(editedRes.value.tasks[0].priority, 'P1');

    // 3. archiveTask rejects unverified task
    const unverifiedArchive = await dispatch('archiveTask', {
      sessionId: 'ses-act-1',
      taskId: manualTask.id,
      archived: true,
    });
    assert.equal(unverifiedArchive.ok, false);
    assert.equal(unverifiedArchive.error.code, 'slate/task-not-verified');

    // 4. Seed two observed executions with output artifacts on disk
    await store.mutate(ws, async (current, helpers) => {
      const refAttach = await helpers.writeOutput('obs-attach-1', 'PASS '.repeat(100));
      const refDismiss = await helpers.writeOutput('obs-dismiss-1', 'FAIL '.repeat(100));
      let proj = recordObservedExecution(
        current,
        {
          id: 'obs-attach-1',
          callId: 'c-attach',
          sessionId: 'ses-worker-7',
          toolName: 'bash',
          command: 'npm test',
          status: 'passed',
          exitCode: 0,
          outputSummary: 'all passed',
          outputRef: refAttach,
        },
        helpers.now
      ).project;
      proj = recordObservedExecution(
        proj,
        {
          id: 'obs-dismiss-1',
          callId: 'c-dismiss',
          sessionId: 'ses-worker-7',
          toolName: 'bash',
          command: 'npm run lint',
          status: 'failed',
          exitCode: 1,
          outputSummary: 'lint fail',
          outputRef: refDismiss,
        },
        helpers.now
      ).project;
      return proj;
    });

    const canonical = store.canonicalizeWorkspacePath(ws);
    const outputsDir = join(dshHome, 'storages', 'dsh-slate', 'outputs', workspaceKey(canonical));
    assert.deepEqual((await readdir(outputsDir)).sort(), ['obs-attach-1.txt', 'obs-dismiss-1.txt']);

    // 5. attachObservedCheck promotes to evidence-backed VerificationCheck and binds sessionId to manual task
    const attachedRes = await dispatch('attachObservedCheck', {
      sessionId: 'ses-act-1',
      observedId: 'obs-attach-1',
      taskId: manualTask.id,
      title: '订单单测通过',
    });
    assert.equal(attachedRes.ok, true);
    assert.equal(attachedRes.value.observedExecutions.length, 1);
    assert.equal(attachedRes.value.checks.length, 1);
    assert.equal(attachedRes.value.checks[0].title, '订单单测通过');
    assert.equal(attachedRes.value.checks[0].verifiedBy, 'evidence');
    assert.equal(attachedRes.value.checks[0].state, 'passed');
    assert.equal(attachedRes.value.tasks[0].verified, true);
    assert.deepEqual(attachedRes.value.tasks[0].sessionIds, ['ses-worker-7']);

    // 6. Now verified task can be archived and unarchived
    const archivedRes = await dispatch('archiveTask', {
      sessionId: 'ses-act-1',
      taskId: manualTask.id,
      archived: true,
    });
    assert.equal(archivedRes.ok, true);
    assert.equal(archivedRes.value.activeTasks.length, 0);
    assert.equal(archivedRes.value.archivedTasks.length, 1);
    assert.equal(archivedRes.value.checks.length, 1);

    const unarchivedRes = await dispatch('archiveTask', {
      sessionId: 'ses-act-1',
      taskId: manualTask.id,
      archived: false,
    });
    assert.equal(unarchivedRes.ok, true);
    assert.equal(unarchivedRes.value.activeTasks.length, 1);
    assert.equal(unarchivedRes.value.archivedTasks.length, 0);

    // 7. dismissObservedCheck removes entry AND prunes its orphan output artifact
    const dismissedRes = await dispatch('dismissObservedCheck', {
      sessionId: 'ses-act-1',
      observedId: 'obs-dismiss-1',
    });
    assert.equal(dismissedRes.ok, true);
    assert.equal(dismissedRes.value.observedExecutions.length, 0);
    assert.deepEqual(await readdir(outputsDir), ['obs-attach-1.txt']);

    // 7b. deleteCheck removes a single check AND prunes its orphan output artifact while keeping the task
    const attachedCheckId = attachedRes.value.checks[0].id;
    const missingCheckDel = await dispatch('deleteCheck', {
      sessionId: 'ses-act-1',
      checkId: 'chk-does-not-exist',
    });
    assert.equal(missingCheckDel.ok, false);
    assert.equal(missingCheckDel.error.code, 'slate/check-not-found');

    const delCheckRes = await dispatch('deleteCheck', {
      sessionId: 'ses-act-1',
      checkId: attachedCheckId,
    });
    assert.equal(delCheckRes.ok, true);
    assert.equal(delCheckRes.value.checks.length, 0);
    assert.equal(delCheckRes.value.tasks.length, 1);
    assert.equal(delCheckRes.value.tasks[0].verified, false);
    assert.deepEqual(await readdir(outputsDir), []);

    // 8. deleteTask removes remaining task cleanly
    const deletedRes = await dispatch('deleteTask', {
      sessionId: 'ses-act-1',
      taskId: manualTask.id,
    });
    assert.equal(deletedRes.ok, true);
    assert.equal(deletedRes.value.tasks.length, 0);
    assert.equal(deletedRes.value.checks.length, 0);

    // 9. deleteIssue removes a single issue cleanly and guards unknown IDs
    await store.mutate(ws, (current, helpers) =>
      applySessionReport(
        current,
        {
          task: '问题清理任务',
          workStatus: 'in_progress',
          progressEstimate: 20,
          nextDeliverable: '修问题',
          summary: '上报问题',
          issues: [{ id: 'iss-rpc-1', severity: 'P1', title: '临时重复问题', detail: '误报' }],
        },
        { sessionId: 'ses-act-1', workspacePath: helpers.workspacePath, now: helpers.now }
      ).project
    );
    const badIssueDel = await dispatch('deleteIssue', { sessionId: 'ses-act-1', issueId: 'iss-missing' });
    assert.equal(badIssueDel.ok, false);
    assert.equal(badIssueDel.error.code, 'slate/issue-not-found');
    const okIssueDel = await dispatch('deleteIssue', { sessionId: 'ses-act-1', issueId: 'iss-rpc-1' });
    assert.equal(okIssueDel.ok, true);
    assert.equal(okIssueDel.value.issues.length, 0);
    assert.equal(okIssueDel.value.summary.openIssuesCount, 0);
    assert.deepEqual(await readdir(outputsDir), []);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-14 / AC-13: dispatchFixSession enforces gateway availability, target lookup, mutually-exclusive create wire, and bounded fix prompt', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-fix-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const canonical = store.canonicalizeWorkspacePath(ws);

    const hugeFailureLog = `FAIL test/mobile.test.mjs\n${'stack frame detail line\n'.repeat(180)}AssertionError: expected 200 to equal 500`;
    let taskId = '';
    await store.mutate(ws, async (current, helpers) => {
      const refFail = await helpers.writeOutput('chk-mob-fail', hugeFailureLog);
      const rep = applySessionReport(
        current,
        {
          projectGoal: '移动端结账稳定性',
          task: '移动端布局检查',
          priority: 'P0',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: '修复移动端溢出',
          summary: '移动端测试失败',
          checks: [
            {
              id: 'chk-mob-fail',
              title: '移动端断点测试',
              state: 'failed',
              command: 'npm run test:mobile',
              exitCode: 1,
              outputSummary: 'AssertionError: expected 200 to equal 500',
              outputRef: refFail,
            },
            {
              id: 'chk-missing-artifact',
              title: '缺失日志检查',
              state: 'failed',
              command: 'npm run test:smoke',
              exitCode: 2,
              outputSummary: 'smoke failed',
              outputRef: `outputs/${workspaceKey(canonical)}/does-not-exist.txt`,
            },
          ],
          issues: [
            {
              id: 'iss-mob-p0',
              severity: 'P0',
              title: '窄屏结账按钮溢出',
              detail: '375px 视口下按钮超出容器右侧 24px',
            },
          ],
        },
        { sessionId: 'ses-prev-1', workspacePath: helpers.workspacePath, now: helpers.now }
      );
      taskId = rep.taskId;
      return rep.project;
    });

    // 1. Gateway absent -> slate/fix-dispatch-unavailable
    const noGwDispatch = createRpcDispatcher(
      createMockCtx({
        workspaceRegistry: { list: () => [{ id: 'ws-fix-1', path: ws, sessionIds: ['ses-ui-1'] }] },
      }),
      store
    );
    const noGwRes = await noGwDispatch('dispatchFixSession', {
      sessionId: 'ses-ui-1',
      issueId: 'iss-mob-p0',
    });
    assert.equal(noGwRes.ok, false);
    assert.equal(noGwRes.error.code, 'slate/fix-dispatch-unavailable');

    // 2. Gateway + browserPeer + workspaceId present -> issue dispatch uses workspaceId ONLY (no cwd)
    const calls = [];
    const peerMarker = { kind: 'browser-owner', id: 'peer-fix-1' };
    const gwDispatch = createRpcDispatcher(
      createMockCtx({
        workspaceRegistry: { list: () => [{ id: 'ws-fix-1', path: ws, sessionIds: ['ses-ui-1'] }] },
        connection: { browserPeer: peerMarker },
        typertGateway: {
          async invoke(req) {
            calls.push(req);
            if (req.namespace === 'session' && req.method === 'create') {
              return { sessionId: `ses-fix-new-${calls.length}` };
            }
            return { accepted: true };
          },
        },
      }),
      store
    );

    // Missing both issueId & checkId -> invalid-params
    const missingId = await gwDispatch('dispatchFixSession', { sessionId: 'ses-ui-1' });
    assert.equal(missingId.ok, false);
    assert.equal(missingId.error.code, 'slate/invalid-params');

    // Unknown issueId -> target-not-found
    const unknownIssue = await gwDispatch('dispatchFixSession', {
      sessionId: 'ses-ui-1',
      issueId: 'iss-does-not-exist',
    });
    assert.equal(unknownIssue.ok, false);
    assert.equal(unknownIssue.error.code, 'slate/target-not-found');

    // Dispatch fix for issueId -> embeds taskId, issueId, related failed check + bounded excerpt
    const fixIssueRes = await gwDispatch('dispatchFixSession', {
      sessionId: 'ses-ui-1',
      issueId: 'iss-mob-p0',
    });
    assert.equal(fixIssueRes.ok, true);
    assert.equal(fixIssueRes.value.sessionId, 'ses-fix-new-1');
    assert.equal(fixIssueRes.value.workspacePath, canonical);
    assert.equal(fixIssueRes.value.targetType, 'issue');
    assert.equal(fixIssueRes.value.targetId, 'iss-mob-p0');

    assert.equal(calls.length, 2);
    const [createCall, promptCall] = calls;
    assert.equal(createCall.namespace, 'session');
    assert.equal(createCall.method, 'create');
    assert.equal(createCall.peer, peerMarker);
    assert.deepEqual(createCall.args, { request: { workspaceId: 'ws-fix-1' } });
    assert.equal('cwd' in createCall.args.request, false);

    assert.equal(promptCall.namespace, 'session');
    assert.equal(promptCall.method, 'prompt');
    assert.equal(promptCall.peer, peerMarker);
    assert.equal(promptCall.args.request.sessionId, 'ses-fix-new-1');
    assert.equal(promptCall.args.request.mode, 'queue');
    assert.match(promptCall.args.request.requestId, /^slate-fix-/);
    const promptText = promptCall.args.request.content[0].text;
    assert.match(promptText, new RegExp(taskId));
    assert.match(promptText, /iss-mob-p0/);
    assert.match(promptText, /窄屏结账按钮溢出/);
    assert.match(promptText, /project_progress_report/);
    assert.match(promptText, /resolved/);

    // 3. Dispatch for checkId WITHOUT workspaceId in registry -> uses cwd ONLY (no workspaceId) and survives missing artifact file
    const cwdCalls = [];
    const cwdDispatch = createRpcDispatcher(
      createMockCtx({
        typertGateway: {
          async invoke(req) {
            cwdCalls.push(req);
            if (req.namespace === 'session' && req.method === 'create') {
              return { id: 'ses-fix-cwd-2' };
            }
            return { accepted: true };
          },
        },
      }),
      store
    );
    const fixCheckRes = await cwdDispatch('dispatchFixSession', {
      workspacePath: ws,
      checkId: 'chk-missing-artifact',
    });
    assert.equal(fixCheckRes.ok, true);
    assert.equal(fixCheckRes.value.sessionId, 'ses-fix-cwd-2');
    assert.equal(fixCheckRes.value.targetType, 'check');
    assert.equal(fixCheckRes.value.targetId, 'chk-missing-artifact');
    assert.deepEqual(cwdCalls[0].args, { request: { cwd: canonical } });
    assert.equal('workspaceId' in cwdCalls[0].args.request, false);
    assert.match(cwdCalls[1].args.request.content[0].text, /npm run test:smoke/);
    assert.match(cwdCalls[1].args.request.content[0].text, /退出码：2/);

    // 4. buildFixSessionPrompt bounds huge output excerpt (~<=2KB)
    const bounded = buildFixSessionPrompt({
      workspacePath: canonical,
      project: { goal: '测试有界输出' },
      check: { id: 'chk-mob-fail', title: '移动端断点测试', command: 'npm run test:mobile', exitCode: 1 },
      task: { id: taskId, title: '移动端布局检查', priority: 'P0' },
      outputExcerpt: hugeFailureLog,
    });
    assert.ok(bounded.length < 3200, `expected bounded prompt (<3200 chars), got ${bounded.length}`);
    assert.match(bounded, /output excerpt truncated/);
    assert.match(bounded, /AssertionError: expected 200 to equal 500/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('dispatchTaskSession creates a new workspace session, prompts with taskId, links session onto task, and guards archived/missing tasks', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-rpc-task-dispatch-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const peerMarker = { kind: 'browser-peer-task' };

    const calls = [];
    const ctx = createMockCtx({
      workspaceRegistry: {
        list: () => [
          { id: 'ws-task-1', path: ws, sessionIds: ['ses-orig-1', 'ses-existing-2', 'ses-archived-3'] },
          { id: 'ws-other-2', path: join(tempRoot, 'other-repo'), sessionIds: ['ses-other-ws'] },
        ],
        archivedSessionIds: new Set(['ses-archived-3']),
      },
      connection: { browserPeer: peerMarker },
      typertGateway: {
        async invoke(req) {
          calls.push(req);
          if (req.namespace === 'session' && req.method === 'create') {
            return { sessionId: 'session-exec9999' };
          }
          if (req.namespace === 'session' && req.method === 'prompt') {
            return { accepted: true };
          }
          throw new Error(`Unexpected call: ${req.namespace}/${req.method}`);
        },
      },
    });
    const dispatch = createRpcDispatcher(ctx, store);

    // 1. Create a manual task
    const created = await dispatch('createTask', {
      sessionId: 'ses-orig-1',
      title: '交付一个项目 icon',
      priority: 'P1',
      nextDeliverable: '产出 icon.png 并通过图标检查',
    });
    assert.equal(created.ok, true);
    const taskId = created.value.tasks[0].id;

    // 2. Reject missing taskId and unknown taskId
    const badMissing = await dispatch('dispatchTaskSession', { sessionId: 'ses-orig-1' });
    assert.equal(badMissing.ok, false);
    assert.equal(badMissing.error.code, 'slate/invalid-params');

    const badUnknown = await dispatch('dispatchTaskSession', { sessionId: 'ses-orig-1', taskId: 'task-nope' });
    assert.equal(badUnknown.ok, false);
    assert.equal(badUnknown.error.code, 'slate/task-not-found');

    // 3. Dispatch task to new session
    const dispatched = await dispatch('dispatchTaskSession', {
      sessionId: 'ses-orig-1',
      taskId,
    });
    assert.equal(dispatched.ok, true);
    assert.equal(dispatched.value.sessionId, 'session-exec9999');
    assert.equal(dispatched.value.reused, false);
    assert.equal(dispatched.value.taskId, taskId);
    assert.equal(dispatched.value.view.tasks[0].workStatus, 'in_progress');
    assert.equal(dispatched.value.view.tasks[0].primarySessionId, 'session-exec9999');
    assert.deepEqual(dispatched.value.view.tasks[0].sessionIds, ['session-exec9999']);
    assert.equal(dispatched.value.view.activityEntries[0].kind, 'task_dispatched');

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].args, { request: { workspaceId: 'ws-task-1' } });
    assert.equal(calls[0].peer, peerMarker);
    assert.equal(calls[1].args.request.sessionId, 'session-exec9999');
    assert.match(calls[1].args.request.requestId, /^slate-task-/);
    const promptText = calls[1].args.request.content[0].text;
    assert.match(promptText, new RegExp(taskId));
    assert.match(promptText, /交付一个项目 icon/);
    assert.match(promptText, /产出 icon\.png/);
    assert.match(promptText, /project_progress_report/);

    // 3b. Dispatch to an EXISTING workspace session skips session/create and queues prompt directly
    calls.length = 0;
    const reusedRes = await dispatch('dispatchTaskSession', {
      sessionId: 'ses-orig-1',
      taskId,
      targetSessionId: 'ses-existing-2',
    });
    assert.equal(reusedRes.ok, true);
    assert.equal(reusedRes.value.sessionId, 'ses-existing-2');
    assert.equal(reusedRes.value.reused, true);
    assert.equal(calls.length, 1, 'Reusing existing session must NOT call session/create');
    assert.equal(calls[0].namespace, 'session');
    assert.equal(calls[0].method, 'prompt');
    assert.equal(calls[0].args.request.sessionId, 'ses-existing-2');
    assert.equal(calls[0].args.request.mode, 'queue');
    assert.deepEqual(reusedRes.value.view.tasks[0].sessionIds, ['session-exec9999', 'ses-existing-2']);
    assert.equal(reusedRes.value.view.activityEntries[0].kind, 'task_dispatched_existing');

    // 3c. Reject archived targetSessionId and cross-workspace targetSessionId
    const archivedTarget = await dispatch('dispatchTaskSession', {
      sessionId: 'ses-orig-1',
      taskId,
      targetSessionId: 'ses-archived-3',
    });
    assert.equal(archivedTarget.ok, false);
    assert.equal(archivedTarget.error.code, 'slate/session-unavailable');

    const crossWsTarget = await dispatch('dispatchTaskSession', {
      sessionId: 'ses-orig-1',
      taskId,
      targetSessionId: 'ses-other-ws',
    });
    assert.equal(crossWsTarget.ok, false);
    assert.equal(crossWsTarget.error.code, 'slate/session-workspace-mismatch');

    // 4. Verified + archived task cannot be dispatched
    await dispatch('verifyTask', { sessionId: 'ses-orig-1', taskId });
    await dispatch('archiveTask', { sessionId: 'ses-orig-1', taskId, archived: true });
    const archivedRes = await dispatch('dispatchTaskSession', { sessionId: 'ses-orig-1', taskId });
    assert.equal(archivedRes.ok, false);
    assert.equal(archivedRes.error.code, 'slate/task-archived');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
