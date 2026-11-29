import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildQuickInitPrompt,
  collectGitSnapshot,
  collectWorkspaceContext,
  detectOverviewFiles,
} from '../src/bootstrap.js';
import {
  applySessionReport,
  archiveTask,
  createEmptyProject,
  createTask,
  dismissObservedExecution,
  recordObservedExecution,
  setIssueStatus,
  updateGoal,
  verifyTask,
} from '../src/domain.js';
import {
  formatSlatePromptSection,
  PROMPT_SECTION_NAME,
  registerPromptGuidance,
} from '../src/prompt.js';
import { createRpcDispatcher } from '../src/rpc.js';
import { createProjectStore } from '../src/store.js';
import {
  createProgressGetTool,
  createReportTool,
  registerProjectTools,
  registerReportTool,
} from '../src/tool.js';

function createServiceHostMock(servicesObj = {}, { supportsSystemPrompt = true } = {}) {
  const services = new Map(Object.entries(servicesObj));
  const registeredSections = [];
  const effects = [];

  const mockCtx = {
    get(key) {
      return services.get(key);
    },
    effect(fn) {
      const dispose = fn();
      effects.push(dispose);
      return dispose;
    },
    inject(deps, callback) {
      if (deps.includes('systemPrompt') && !supportsSystemPrompt) {
        return;
      }
      const sp = services.get('systemPrompt');
      if (deps.includes('systemPrompt') && sp) {
        const innerCtx = {
          systemPrompt: {
            getSectionOrder: sp.getSectionOrder,
            section(def) {
              registeredSections.push(def);
              return () => {};
            },
          },
          get: mockCtx.get,
          effect: mockCtx.effect,
        };
        callback(innerCtx);
      }
    },
    _registeredSections: registeredSections,
  };

  return mockCtx;
}

test('store.readSync handles empty, persisted, and corrupted state files', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-readsync-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });

    const empty = store.readSync(ws);
    assert.equal(empty.goal, '');
    assert.equal(empty.tasks.length, 0);

    await store.mutate(ws, (current, helpers) =>
      applySessionReport(
        current,
        {
          projectGoal: '快速校验读同步',
          task: '核心任务',
          workStatus: 'in_progress',
          progressEstimate: 45,
          nextDeliverable: '完成验证',
          summary: '正在实施',
        },
        { sessionId: 'session-sync-1', workspacePath: helpers.workspacePath, now: helpers.now }
      )
    );

    const persisted = store.readSync(ws);
    assert.equal(persisted.goal, '快速校验读同步');
    assert.equal(persisted.tasks.length, 1);

    // Corrupt file should gracefully return empty project rather than throw inside prompt hook
    const projDir = join(dshHome, 'storages', 'dsh-slate', 'projects');
    const { readdir } = await import('node:fs/promises');
    const jsonName = (await readdir(projDir)).find((f) => f.endsWith('.json'));
    await writeFile(join(projDir, jsonName), '{broken json', 'utf8');

    const recovered = store.readSync(ws);
    assert.equal(recovered.goal, '');
    assert.equal(recovered.tasks.length, 0);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

test('FR-10 / AC-09: formatSlatePromptSection & registerPromptGuidance are 100% static across state mutations and obey tool gating', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-prompt-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'my-unique-workspace-name');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });

    // Spy on readSync to prove prompt rendering never reads workspace files on disk.
    let readSyncCalls = 0;
    const guardedStore = {
      ...store,
      readSync() {
        readSyncCalls += 1;
        throw new Error('store.readSync must not be called inside static prompt section');
      },
    };

    // 1. Missing systemPrompt service is a graceful no-op (e.g., minimal Headless)
    const noSpHost = createServiceHostMock({}, { supportsSystemPrompt: false });
    registerPromptGuidance(noSpHost, guardedStore);
    assert.equal(noSpHost._registeredSections.length, 0);

    // 2. Active systemPrompt + tool visibility guard
    let toolEnabled = true;
    const host = createServiceHostMock({
      systemPrompt: {
        getSectionOrder: (id) => (id === 'TOOL_BASH' ? 500 : 400),
      },
      tools: {
        get: (toolName) => (toolName === 'project_progress_report' && toolEnabled ? { name: toolName } : null),
      },
    });
    registerPromptGuidance(host, guardedStore);
    assert.equal(host._registeredSections.length, 1);
    const section = host._registeredSections[0];
    assert.equal(section.name, PROMPT_SECTION_NAME);
    assert.equal(section.order, 520);
    assert.equal(section.interpolate, false);

    const turnCtx = (id) => ({ agent: { id, session: { header: { id, cwd: ws } } } });

    // State 1: Empty project
    const state1Project = await store.read(ws);
    const sectionText1 = section.text(turnCtx('s1'));
    const formatText1 = formatSlatePromptSection(state1Project);

    // Verify required static collaboration rules and compact length (~150-250 words)
    const words = sectionText1.trim().split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 120 && words <= 260, `Expected compact static prompt (120-260 words), got ${words}`);
    assert.match(sectionText1, /project_progress_get/);
    assert.match(sectionText1, /project_progress_report/);
    assert.match(sectionText1, /taskId/);
    assert.match(sectionText1, /checkId/);
    assert.match(sectionText1, /issueId/);
    assert.match(sectionText1, /acceptanceCriteria/);
    assert.match(sectionText1, /Auto-initialize/i);
    assert.match(sectionText1, /Do NOT call/i);
    assert.match(sectionText1, /passed/i);
    assert.match(sectionText1, /todo/i);
    assert.match(sectionText1, /conversation language/i);

    // State 2: Task added with goal, manual lock, and todo check
    await store.mutate(ws, (current, helpers) => {
      const step1 = applySessionReport(
        current,
        {
          projectGoal: '自动化桌面托盘工具',
          task: '构建发布流水线',
          priority: 'P0',
          workStatus: 'in_progress',
          progressEstimate: 60,
          nextDeliverable: '补齐签名脚本',
          summary: '完成基础打包',
          checks: [
            { id: 'chk-smoke', title: 'Windows 真机冒烟', state: 'todo', note: '待在 Windows 执行' },
          ],
        },
        { sessionId: 'session-work-1', workspacePath: helpers.workspacePath, now: helpers.now }
      ).project;
      return updateGoal(step1, { goal: '桌面托盘发布工具', acceptanceCriteria: ['双模式图标正常', '单测全通过'] }, helpers.now);
    });
    const state2Project = await store.read(ws);
    const sectionText2 = section.text(turnCtx('s2'));
    const formatText2 = formatSlatePromptSection(state2Project);

    // State 3: Check failed + open issue added
    await store.mutate(ws, (current, helpers) =>
      applySessionReport(
        current,
        {
          taskId: current.tasks[0].id,
          task: '构建发布流水线',
          workStatus: 'blocked',
          progressEstimate: 65,
          nextDeliverable: '修复校验失败',
          summary: 'Cask 校验失败',
          checks: [
            { id: 'chk-fail', title: 'Cask URL 校验', state: 'failed', command: 'bash scripts/validate.sh', exitCode: 1, note: '404' },
          ],
          issues: [
            { id: 'iss-cert', severity: 'P1', title: '签名证书缺失', detail: '需要补充环境变量' },
          ],
        },
        { sessionId: 'session-work-2', workspacePath: helpers.workspacePath, now: helpers.now }
      ).project
    );
    const state3Project = await store.read(ws);
    const sectionText3 = section.text(turnCtx('s3'));
    const formatText3 = formatSlatePromptSection(state3Project);

    // State 4: Issue resolved + task verified
    await store.mutate(ws, (current, helpers) => {
      const resolved = setIssueStatus(current, { issueId: 'iss-cert', status: 'resolved' }, helpers.now);
      return verifyTask(resolved, { taskId: resolved.tasks[0].id }, helpers.now);
    });
    const state4Project = await store.read(ws);
    const sectionText4 = section.text(turnCtx('s4'));
    const formatText4 = formatSlatePromptSection(state4Project);

    // Assert byte-for-byte SHA-256 identity across all 4 states and both entrypoints
    const expectedHash = sha256(sectionText1);
    assert.equal(sha256(sectionText2), expectedHash);
    assert.equal(sha256(sectionText3), expectedHash);
    assert.equal(sha256(sectionText4), expectedHash);
    assert.equal(sha256(formatText1), expectedHash);
    assert.equal(sha256(formatText2), expectedHash);
    assert.equal(sha256(formatText3), expectedHash);
    assert.equal(sha256(formatText4), expectedHash);
    assert.equal(sha256(formatSlatePromptSection(null)), expectedHash);
    assert.equal(sha256(formatSlatePromptSection(createEmptyProject(ws))), expectedHash);

    // Assert zero dynamic workspace/project data leaks into the static prompt
    assert.equal(sectionText3.includes('my-unique-workspace-name'), false);
    assert.equal(sectionText3.includes('桌面托盘发布工具'), false);
    assert.equal(sectionText3.includes('构建发布流水线'), false);
    assert.equal(sectionText3.includes('chk-fail'), false);
    assert.equal(sectionText3.includes('iss-cert'), false);
    assert.equal(readSyncCalls, 0);

    // Tool disabled in agent preset -> returns empty string
    toolEnabled = false;
    assert.equal(section.text(turnCtx('s5')), '');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-10 / AC-09: project_progress_get enforces schema/authority, filters archived tasks, and returns accurate IDs', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-progress-get-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'workspace-a');
    const otherWs = join(tempRoot, 'workspace-b');
    await mkdir(ws, { recursive: true });
    await mkdir(otherWs, { recursive: true });
    const store = createProjectStore({ dshHome });

    let ensuredForAgent = null;
    const ctx = createServiceHostMock({
      workingDirectory: {
        async ensure(agent) {
          ensuredForAgent = agent.id;
          return ws;
        },
      },
    });
    const getTool = createProgressGetTool(ctx, store);

    // Schema assertions: strict additionalProperties: false, no sessionId or workspacePath
    assert.equal(getTool.name, 'project_progress_get');
    assert.equal(getTool.parameters.type, 'object');
    assert.equal(getTool.parameters.additionalProperties, false);
    assert.deepEqual(Object.keys(getTool.parameters.properties), ['includeArchived']);
    assert.equal(getTool.parameters.properties.includeArchived.type, 'boolean');
    assert.equal('sessionId' in getTool.parameters.properties, false);
    assert.equal('workspacePath' in getTool.parameters.properties, false);

    // Rejects missing agent / workspace context
    await assert.rejects(() => getTool.execute({}, {}), /workspace path/i);
    await assert.rejects(() => getTool.execute({}, undefined), /workspace path/i);

    // Empty workspace via workingDirectory fallback; spoofed args are ignored
    const emptyRes = await getTool.execute(
      { workspacePath: otherWs, sessionId: 'spoofed-session' },
      { agent: { id: 'session-fallback-1' } }
    );
    assert.equal(ensuredForAgent, 'session-fallback-1');
    assert.equal(emptyRes.workspacePath, store.canonicalizeWorkspacePath(ws));
    assert.equal(emptyRes.revision, 0);
    assert.equal(emptyRes.goal, '');
    assert.equal(emptyRes.hasGoalOverride, false);
    assert.deepEqual(emptyRes.acceptanceCriteria, []);
    assert.deepEqual(emptyRes.tasks, []);
    assert.deepEqual(emptyRes.failedChecks, []);
    assert.deepEqual(emptyRes.todoChecks, []);
    assert.deepEqual(emptyRes.openIssues, []);
    assert.equal(emptyRes.observedExecutionsCount, 0);

    const emptyRendered = getTool.output.render({}, emptyRes)[0].text;
    assert.match(emptyRendered, /No project progress recorded/i);
    assert.match(emptyRendered, /project_progress_report/);

    // Populate workspace with active task (failed + todo checks, open + resolved issues),
    // a manual planned task, a verified & archived task, and observed executions (1 active + 1 dismissed).
    let activeTaskId = '';
    let archivedTaskId = '';
    let manualTaskId = '';
    await store.mutate(ws, (current, helpers) => {
      const r1 = applySessionReport(
        current,
        {
          projectGoal: 'Order service baseline',
          acceptanceCriteria: ['API tests pass', 'CLI checks pass'],
          task: 'Order API & checkout',
          priority: 'P0',
          workStatus: 'in_progress',
          progressEstimate: 60,
          nextDeliverable: 'Fix tax calculation edge case',
          summary: 'Implemented core order handler',
          checks: [
            {
              id: 'chk-order-fail',
              title: 'Tax unit tests',
              state: 'failed',
              command: 'npm test -- tax.test.mjs',
              exitCode: 1,
              note: 'rounding mismatch',
            },
            {
              id: 'chk-order-todo',
              title: 'Load smoke test',
              state: 'todo',
              note: 'pending staging',
            },
          ],
          issues: [
            { id: 'iss-tax-open', severity: 'P0', title: 'Tax rounding off by 1 cent', detail: 'Fails on 19.99', status: 'open' },
            { id: 'iss-old-fixed', severity: 'P2', title: 'Typo in header', detail: 'Fixed', status: 'resolved' },
          ],
        },
        { sessionId: 'session-order-1', workspacePath: helpers.workspacePath, now: helpers.now }
      );
      activeTaskId = r1.taskId;

      const withGoal = updateGoal(
        r1.project,
        { goal: 'Locked order service goal', acceptanceCriteria: ['API tests pass', 'Zero P0 issues'] },
        helpers.now
      );

      const withManual = createTask(
        withGoal,
        { title: 'Add health check endpoint', priority: 'P1', nextDeliverable: 'GET /healthz returns 200' },
        helpers.now
      );
      manualTaskId = withManual.tasks.find((t) => t.origin === 'manual').id;

      const r2 = applySessionReport(
        withManual,
        {
          task: 'Legacy bootstrap migration',
          priority: 'P2',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: 'Done',
          summary: 'Migration completed',
          checks: [
            {
              id: 'chk-arch-pass',
              title: 'Migration check',
              state: 'passed',
              command: 'npm run migrate:check',
              exitCode: 0,
              verifiedBy: 'evidence',
              evidenceMatched: true,
              note: 'ok',
            },
          ],
        },
        { sessionId: 'session-mig-1', workspacePath: helpers.workspacePath, now: helpers.now }
      );
      archivedTaskId = r2.taskId;
      const withArchived = archiveTask(r2.project, { taskId: archivedTaskId, archived: true }, helpers.now);

      const obs1 = recordObservedExecution(
        withArchived,
        {
          id: 'obs-live-1',
          sessionId: 'session-order-1',
          command: 'npm run lint',
          status: 'passed',
          exitCode: 0,
          outputSummary: '0 warnings',
        },
        helpers.now
      ).project;
      const obs2 = recordObservedExecution(
        obs1,
        {
          id: 'obs-dismiss-1',
          sessionId: 'session-order-1',
          command: 'npm run old-check',
          status: 'failed',
          exitCode: 1,
          outputSummary: 'ignored',
        },
        helpers.now
      ).project;
      return dismissObservedExecution(obs2, { observedId: 'obs-dismiss-1' }, helpers.now).project;
    });

    const execCtx = { agent: { id: 'session-reader-1', session: { header: { id: 'session-reader-1', cwd: ws } } } };

    // Default call: excludes archived task
    const defaultRes = await getTool.execute({}, execCtx);
    assert.equal(defaultRes.workspacePath, store.canonicalizeWorkspacePath(ws));
    assert.equal(defaultRes.goal, 'Locked order service goal');
    assert.equal(defaultRes.hasGoalOverride, true);
    assert.deepEqual(defaultRes.acceptanceCriteria, ['API tests pass', 'Zero P0 issues']);
    assert.equal(defaultRes.tasks.length, 2);
    assert.equal(defaultRes.tasks.some((t) => t.taskId === activeTaskId), true);
    assert.equal(defaultRes.tasks.some((t) => t.taskId === manualTaskId && t.origin === 'manual'), true);
    assert.equal(defaultRes.tasks.some((t) => t.taskId === archivedTaskId), false);
    assert.equal(defaultRes.archivedTasksCount, 1);
    assert.equal(defaultRes.observedExecutionsCount, 1);

    assert.equal(defaultRes.failedChecks.length, 1);
    assert.equal(defaultRes.failedChecks[0].checkId, 'chk-order-fail');
    assert.equal(defaultRes.failedChecks[0].taskId, activeTaskId);
    assert.equal(defaultRes.failedChecks[0].exitCode, 1);

    assert.equal(defaultRes.todoChecks.length, 1);
    assert.equal(defaultRes.todoChecks[0].checkId, 'chk-order-todo');
    assert.equal(defaultRes.todoChecks[0].taskId, activeTaskId);

    assert.equal(defaultRes.openIssues.length, 1);
    assert.equal(defaultRes.openIssues[0].issueId, 'iss-tax-open');
    assert.equal(defaultRes.openIssues[0].taskId, activeTaskId);
    assert.equal(defaultRes.openIssues[0].severity, 'P0');

    const defaultRendered = getTool.output.render({}, defaultRes)[0].text;
    assert.match(defaultRendered, /Locked order service goal.*locked by manual edit/i);
    assert.match(defaultRendered, new RegExp(`\\[taskId: ${activeTaskId}\\] Order API & checkout`));
    assert.match(defaultRendered, new RegExp(`\\[taskId: ${manualTaskId}\\] Add health check endpoint.*manual`));
    assert.equal(defaultRendered.includes(archivedTaskId), false);
    assert.match(defaultRendered, new RegExp(`\\[taskId: ${activeTaskId}\\] \\[checkId: chk-order-fail\\] Tax unit tests`));
    assert.match(defaultRendered, new RegExp(`\\[taskId: ${activeTaskId}\\] \\[checkId: chk-order-todo\\] Load smoke test`));
    assert.match(defaultRendered, new RegExp(`\\[issueId: iss-tax-open\\] \\[taskId: ${activeTaskId}\\] Tax rounding off by 1 cent \\(P0\\)`));
    assert.match(defaultRendered, /Archived verified tasks omitted: 1/);
    assert.match(defaultRendered, /Unattached observed command executions: 1/);

    // includeArchived: true returns archived task as well
    const archivedRes = await getTool.execute({ includeArchived: true }, execCtx);
    assert.equal(archivedRes.tasks.length, 3);
    const archivedEntry = archivedRes.tasks.find((t) => t.taskId === archivedTaskId);
    assert.ok(archivedEntry);
    assert.equal(archivedEntry.archived, true);
    assert.equal(archivedEntry.verified, true);
    assert.equal(archivedRes.tasks[2].taskId, archivedTaskId);

    const archivedRendered = getTool.output.render({ includeArchived: true }, archivedRes)[0].text;
    assert.match(archivedRendered, new RegExp(`\\[taskId: ${archivedTaskId}\\] Legacy bootstrap migration.*archived`));
    assert.equal(archivedRendered.includes('Archived verified tasks omitted'), false);

    // Verifying activeTaskId suppresses its historical failed check from failedChecks
    await store.mutate(ws, (current, helpers) => verifyTask(current, { taskId: activeTaskId }, helpers.now));
    const verifiedRes = await getTool.execute({}, execCtx);
    assert.deepEqual(verifiedRes.failedChecks, []);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-10: project_progress_report rendered output includes remaining failed checks and open issues index', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-report-index-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const reportTool = createReportTool(createServiceHostMock(), store);

    // Seed workspace with an unrelated failing task + open issue
    let taskAId = '';
    await store.mutate(ws, (current, helpers) => {
      const r = applySessionReport(
        current,
        {
          projectGoal: 'Storefront checkout',
          task: 'Mobile checkout layout',
          priority: 'P1',
          workStatus: 'blocked',
          progressEstimate: 50,
          nextDeliverable: 'Fix narrow viewport button wrap',
          summary: 'Found layout regression',
          checks: [
            { id: 'chk-mobile-fail', title: 'Mobile viewport test', state: 'failed', command: 'npm run test:mobile', exitCode: 1, note: 'overflow' },
          ],
          issues: [
            { id: 'iss-mobile-wrap', severity: 'P1', title: 'Checkout button overflows at 375px', detail: 'Needs flex-wrap', status: 'open' },
          ],
        },
        { sessionId: 'session-mobile-1', workspacePath: helpers.workspacePath, now: helpers.now }
      );
      taskAId = r.taskId;
      return r.project;
    });

    // Session 2 reports Task B with 1 evidence-backed pass + 1 unexecuted pass (downgraded)
    const execSession2 = {
      agent: {
        id: 'session-api-2',
        session: {
          id: 'session-api-2',
          header: { id: 'session-api-2', cwd: ws },
          seq: 2,
          eventAt(i) {
            return [
              { type: 'tool/call', seq: 0, data: { callId: 'c1', name: 'bash', arguments: JSON.stringify({ command: 'npm run test:api' }) } },
              { type: 'tool/result', seq: 1, data: { message: { toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'all api tests passed' }] } } },
            ][i];
          },
        },
      },
    };

    const reportOut = await reportTool.execute(
      {
        task: 'Order API endpoints',
        priority: 'P0',
        workStatus: 'done',
        progressEstimate: 100,
        nextDeliverable: 'Monitor staging',
        summary: 'Order API implemented and tested',
        checks: [
          { title: 'API test suite', state: 'passed', command: 'npm run test:api', note: 'all api tests passed' },
          { title: 'Unrun E2E suite', state: 'passed', command: 'npm run test:e2e', note: 'claimed passed' },
        ],
      },
      execSession2
    );

    assert.equal(reportOut.ok, true);
    assert.equal(reportOut.verifiedChecks, 1);
    assert.equal(reportOut.downgradedChecks, 1);
    assert.equal(reportOut.taskVerified, true);
    assert.deepEqual(reportOut.remainingFailedChecks, [
      { checkId: 'chk-mobile-fail', taskId: taskAId, title: 'Mobile viewport test' },
    ]);
    assert.deepEqual(reportOut.remainingOpenIssues, [
      { issueId: 'iss-mobile-wrap', taskId: taskAId, severity: 'P1', title: 'Checkout button overflows at 375px' },
    ]);

    const rendered = reportTool.output.render({}, reportOut)[0].text;
    assert.match(rendered, new RegExp(`\\[taskId: ${reportOut.taskId}\\]`));
    assert.match(rendered, /Warning: 1 check\(s\)/);
    assert.match(rendered, /Remaining follow-ups:/);
    assert.match(rendered, new RegExp(`\\[taskId: ${taskAId}\\] \\[checkId: chk-mobile-fail\\] Mobile viewport test`));
    assert.match(rendered, new RegExp(`\\[issueId: iss-mobile-wrap\\] \\[taskId: ${taskAId}\\] Checkout button overflows at 375px \\(P1\\)`));

    // Resolve the remaining failure and issue on Task A -> follow-up section disappears
    const execFix = {
      agent: {
        id: 'session-mobile-fix',
        session: {
          id: 'session-mobile-fix',
          header: { id: 'session-mobile-fix', cwd: ws },
          seq: 2,
          eventAt(i) {
            return [
              { type: 'tool/call', seq: 0, data: { callId: 'c2', name: 'bash', arguments: JSON.stringify({ command: 'npm run test:mobile' }) } },
              { type: 'tool/result', seq: 1, data: { message: { toolCallId: 'c2', isError: false, content: [{ type: 'text', text: 'mobile passed' }] } } },
            ][i];
          },
        },
      },
    };
    const cleanOut = await reportTool.execute(
      {
        taskId: taskAId,
        task: 'Mobile checkout layout',
        workStatus: 'done',
        progressEstimate: 100,
        nextDeliverable: 'Ready for release',
        summary: 'Fixed mobile viewport overflow',
        checks: [
          { id: 'chk-mobile-fail', title: 'Mobile viewport test', state: 'passed', command: 'npm run test:mobile', note: 'mobile passed' },
        ],
        issues: [
          { id: 'iss-mobile-wrap', severity: 'P1', title: 'Checkout button overflows at 375px', detail: 'Fixed with flex-wrap', status: 'resolved' },
        ],
      },
      execFix
    );
    assert.deepEqual(cleanOut.remainingFailedChecks, []);
    assert.deepEqual(cleanOut.remainingOpenIssues, []);
    const cleanRendered = reportTool.output.render({}, cleanOut)[0].text;
    assert.equal(cleanRendered.includes('Remaining follow-ups:'), false);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('registerProjectTools & registerReportTool register and dispose both tools cleanly', () => {
  const store = createProjectStore();
  const registered = [];
  const disposed = [];

  const mockCtx = {
    tools: {
      register(def) {
        registered.push(def.name);
        return () => disposed.push(def.name);
      },
    },
  };

  // Backward-compatible registerReportTool registers BOTH tools
  const disposeViaAlias = registerReportTool(mockCtx, store);
  assert.deepEqual(registered, ['project_progress_report', 'project_progress_get']);
  disposeViaAlias();
  assert.deepEqual(disposed, ['project_progress_get', 'project_progress_report']);
  // Disposer is idempotent
  disposeViaAlias();
  assert.equal(disposed.length, 2);

  // registerProjectTools cleans up first tool if second registration throws
  const partialDisposed = [];
  const failingCtx = {
    tools: {
      register(def) {
        if (def.name === 'project_progress_get') {
          throw new Error('duplicate registration');
        }
        return () => partialDisposed.push(def.name);
      },
    },
  };
  assert.throws(() => registerProjectTools(failingCtx, store), /duplicate registration/);
  assert.deepEqual(partialDisposed, ['project_progress_report']);
});

test('collectGitSnapshot, collectWorkspaceContext & buildQuickInitPrompt on git and non-git workspaces', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-bootstrap-'));
  try {
    const gitRepo = join(tempRoot, 'git-proj');
    const plainDir = join(tempRoot, 'plain-proj');
    await mkdir(gitRepo, { recursive: true });
    await mkdir(plainDir, { recursive: true });

    await writeFile(join(gitRepo, 'README.md'), '# Demo App\nLightweight sample.\n', 'utf8');
    await writeFile(join(gitRepo, 'package.json'), '{"name":"demo-app"}\n', 'utf8');
    execFileSync('git', ['init', '-b', 'main'], { cwd: gitRepo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitRepo });
    execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: gitRepo });
    execFileSync('git', ['add', 'README.md', 'package.json'], { cwd: gitRepo });
    execFileSync('git', ['commit', '-m', 'chore: initial baseline'], { cwd: gitRepo });
    execFileSync('git', ['tag', 'v0.1.0'], { cwd: gitRepo });
    await writeFile(join(gitRepo, 'NOTES.md'), 'untracked change\n', 'utf8');

    const gitSnap = await collectGitSnapshot(gitRepo);
    assert.equal(gitSnap.branch, 'main');
    assert.equal(gitSnap.latestTag, 'v0.1.0');
    assert.equal(gitSnap.dirtyCount, 1);
    assert.equal(gitSnap.recentCommits[0].subject, 'chore: initial baseline');

    assert.equal(await collectGitSnapshot(plainDir), null);
    assert.deepEqual(detectOverviewFiles(gitRepo), ['README.md', 'package.json']);

    const mockCtx = createServiceHostMock({
      workspaceRegistry: {
        list: () => [
          {
            id: 'ws-git-1',
            path: gitRepo,
            sessionIds: ['ses-blank', 'ses-old-1', 'ses-old-2', 'ses-cur'],
          },
        ],
      },
      sessionPersistence: {
        async readHeader(id) {
          return {
            id,
            title: id === 'ses-old-1' ? '初始搭建' : '',
            updatedAt: '2026-11-21T01:00:00Z',
          };
        },
      },
      typertGateway: {
        async invoke(req) {
          if (req.namespace === 'session' && req.method === 'list') {
            return {
              items: [
                { sessionId: 'ses-blank', blank: true, lastActiveAt: 1795309999000, projections: { values: { title: '' } } },
                { sessionId: 'ses-old-1', blank: false, lastActiveAt: 1795300000000 },
                {
                  sessionId: 'ses-old-2',
                  blank: false,
                  lastActiveAt: 1795305000000,
                  projections: { values: { title: '发布检查与标签' } },
                },
              ],
            };
          }
          return {};
        },
      },
    });

    const wsCtx = await collectWorkspaceContext(mockCtx, gitRepo, 'ses-cur');
    assert.equal(wsCtx.workspaceId, 'ws-git-1');
    assert.equal(wsCtx.totalSessions, 2);
    assert.equal(wsCtx.canQuickInit, true);
    assert.equal(wsCtx.recentSessions[0].id, 'ses-old-2');
    assert.equal(wsCtx.recentSessions[0].title, '发布检查与标签');
    assert.equal(wsCtx.recentSessions[1].title, '初始搭建');
    assert.equal(wsCtx.recentSessions.some((s) => s.id === 'ses-blank'), false);

    const prompt = buildQuickInitPrompt(gitRepo, wsCtx);
    assert.match(prompt, /v0\.1\.0/);
    assert.match(prompt, /chore: initial baseline/);
    assert.match(prompt, /README\.md、package\.json/);
    assert.match(prompt, /禁止全库扫描源码/);
    assert.match(prompt, /建议 25 字以内/);
    assert.match(prompt, /务必全部标为 `todo`/);

    // Verify archived (Set & Array), missing-from-live-list ghost IDs, subagents, and >12 newest-first sessionIds
    const manyActiveIds = Array.from({ length: 14 }, (_, i) => `ses-active-${i + 1}`);
    const listItemsMany = manyActiveIds.map((id, idx) => ({
      sessionId: id,
      blank: false,
      updatedAt: 1795300000000 + (14 - idx) * 1000,
      displayTitle: `Active Session ${idx + 1}`,
    }));
    const listWithSpecials = [
      ...listItemsMany,
      { sessionId: 'ses-archived-1', blank: false, updatedAt: 1795399999000, displayTitle: '已归档会话' },
      { sessionId: 'ses-sub-1', blank: false, origin: 'subagent', updatedAt: 1795399998000, displayTitle: '子代理会话' },
    ];
    for (const archivedContainer of [new Set(['ses-archived-1']), ['ses-archived-1']]) {
      const ctxFiltered = createServiceHostMock({
        workspaceRegistry: {
          archivedSessionIds: archivedContainer,
          list: () => [
            {
              id: 'ws-filtered',
              path: gitRepo,
              // Newest-first order (> 12 entries), plus archived, ghost, subagent, blank, and current
              sessionIds: [
                'ses-cur',
                'ses-archived-1',
                'ses-ghost-missing',
                'ses-sub-1',
                ...manyActiveIds,
              ],
            },
          ],
        },
        typertGateway: {
          async invoke(req) {
            if (req.namespace === 'session' && req.method === 'list') {
              return { items: listWithSpecials };
            }
            return {};
          },
        },
      });
      const resFiltered = await collectWorkspaceContext(ctxFiltered, gitRepo, 'ses-cur');
      assert.equal(resFiltered.totalSessions, 14);
      assert.equal(resFiltered.recentSessions.length, 12);
      assert.equal(resFiltered.recentSessions[0].id, 'ses-active-1');
      assert.equal(resFiltered.recentSessions[0].title, 'Active Session 1');
      assert.equal(resFiltered.recentSessions.some((s) => s.id === 'ses-archived-1'), false);
      assert.equal(resFiltered.recentSessions.some((s) => s.id === 'ses-ghost-missing'), false);
      assert.equal(resFiltered.recentSessions.some((s) => s.id === 'ses-sub-1'), false);

      const boundedPrompt = buildQuickInitPrompt(gitRepo, resFiltered);
      assert.match(boundedPrompt, /Active Session 1/);
      assert.match(boundedPrompt, /Active Session 5/);
      assert.equal(boundedPrompt.includes('Active Session 6'), false);
    }

    // Verify collectWorkspaceSessions matches via currentSessionId even when workspace path differs
    const ctxBySessionId = createServiceHostMock({
      workspaceRegistry: {
        list: () => [
          {
            id: 'ws-session-match',
            path: '/some/different/case/Path',
            sessionIds: ['ses-cur-diff-case', 'ses-peer-1'],
          },
        ],
      },
      typertGateway: {
        async invoke(req) {
          if (req.namespace === 'session' && req.method === 'list') {
            return {
              items: [
                { sessionId: 'ses-peer-1', blank: false, updatedAt: 1795300000000, displayTitle: '跨路径匹配会话' },
              ],
            };
          }
          return {};
        },
      },
    });
    const sessionMatchRes = await collectWorkspaceContext(ctxBySessionId, gitRepo, 'ses-cur-diff-case');
    assert.equal(sessionMatchRes.workspaceId, 'ws-session-match');
    assert.equal(sessionMatchRes.totalSessions, 1);
    assert.equal(sessionMatchRes.recentSessions[0].title, '跨路径匹配会话');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('RPC getWorkspaceContext and quickInit enforce DSH wire contracts and fallback cleanly', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-qinit-rpc-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    await writeFile(join(ws, 'README.md'), '# Repo\n', 'utf8');
    const store = createProjectStore({ dshHome });

    // Case 1: gateway absent -> canQuickInit: false, quickInit returns slate/quick-init-unavailable
    const noGwDispatch = createRpcDispatcher(
      createServiceHostMock({
        workspaceRegistry: { list: () => [{ id: 'ws-1', path: ws, sessionIds: ['s1'] }] },
      }),
      store
    );
    const ctxNoGw = await noGwDispatch('getWorkspaceContext', { sessionId: 's1' });
    assert.equal(ctxNoGw.ok, true);
    assert.equal(ctxNoGw.value.canQuickInit, false);

    const errNoGw = await noGwDispatch('quickInit', { sessionId: 's1' });
    assert.equal(errNoGw.ok, false);
    assert.equal(errNoGw.error.code, 'slate/quick-init-unavailable');

    // Case 2: gateway + browserPeer present -> verifies exact session.create (workspaceId ONLY) and session.prompt wires
    const calls = [];
    const peerMarker = { kind: 'browser-owner', id: 'peer-1' };
    const gwDispatch = createRpcDispatcher(
      createServiceHostMock({
        workspaceRegistry: { list: () => [{ id: 'ws-1', path: ws, sessionIds: ['s1'] }] },
        connection: { browserPeer: peerMarker },
        typertGateway: {
          async invoke(req) {
            calls.push(req);
            if (req.namespace === 'session' && req.method === 'create') {
              return { sessionId: 'ses-init-created-99' };
            }
            return { accepted: true };
          },
        },
      }),
      store
    );

    const okRes = await gwDispatch('quickInit', { sessionId: 's1' });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.value.sessionId, 'ses-init-created-99');
    assert.equal(calls.length, 3);

    const [listCall, createCall, promptCall] = calls;
    assert.equal(listCall.namespace, 'session');
    assert.equal(listCall.method, 'list');
    assert.equal(listCall.peer, peerMarker);
    assert.deepEqual(listCall.args, { _request: {} });

    assert.equal(createCall.namespace, 'session');
    assert.equal(createCall.method, 'create');
    assert.equal(createCall.peer, peerMarker);
    assert.deepEqual(createCall.args, { request: { workspaceId: 'ws-1' } });
    assert.equal('cwd' in createCall.args.request, false);

    assert.equal(promptCall.namespace, 'session');
    assert.equal(promptCall.method, 'prompt');
    assert.equal(promptCall.peer, peerMarker);
    assert.equal(promptCall.args.request.sessionId, 'ses-init-created-99');
    assert.equal(promptCall.args.request.mode, 'queue');
    assert.match(promptCall.args.request.requestId, /^slate-init-/);
    assert.equal(promptCall.args.request.content[0].type, 'text');
    assert.match(promptCall.args.request.content[0].text, /README\.md/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('DSH 0.2.2-rc.5 schema guardrail: tool parameters and output schemas never use array type unions', () => {
  const ctx = createServiceHostMock({});
  const store = createProjectStore({ dshHome: join(tmpdir(), 'dsh-slate-schema-guard-unused') });
  const tools = [createProgressGetTool(ctx, store), createReportTool(ctx, store)];

  function assertSingleTypeSchema(node, path) {
    if (!node || typeof node !== 'object') return;
    if ('type' in node) {
      assert.equal(
        typeof node.type,
        'string',
        `Expected single string JSON Schema type at ${path}, got ${JSON.stringify(node.type)}`
      );
    }
    if (node.properties && typeof node.properties === 'object') {
      for (const [key, child] of Object.entries(node.properties)) {
        assertSingleTypeSchema(child, `${path}.properties.${key}`);
      }
    }
    if (node.items) {
      assertSingleTypeSchema(node.items, `${path}.items`);
    }
  }

  for (const tool of tools) {
    assertSingleTypeSchema(tool.parameters, `${tool.name}.parameters`);
    assertSingleTypeSchema(tool.output?.schema, `${tool.name}.output.schema`);
  }
});
