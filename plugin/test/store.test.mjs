import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySessionReport, buildProjectView, updateGoal } from '../src/domain.js';
import {
  NO_WATCH_POLL_MS,
  WATCH_FALLBACK_POLL_MS,
  createProjectStore,
  workspaceKey,
} from '../src/store.js';

const PLUGIN_ROOT = resolve(import.meta.dirname, '..');

test('FR-01 & restart recovery: isolates distinct workspaces and canonicalizes symlinks', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-store-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const wsA = join(tempRoot, 'ws-alpha');
    const wsB = join(tempRoot, 'ws-beta');
    const wsALink = join(tempRoot, 'ws-alpha-link');
    await mkdir(wsA, { recursive: true });
    await mkdir(wsB, { recursive: true });
    await symlink(wsA, wsALink);

    const store1 = createProjectStore({ dshHome });
    await store1.mutate(wsA, (current, helpers) =>
      applySessionReport(
        current,
        {
          projectGoal: 'Alpha 目标',
          task: 'Alpha 任务',
          workStatus: 'in_progress',
          progressEstimate: 30,
          nextDeliverable: 'Alpha 下一步',
          summary: 'Alpha 启动',
        },
        { sessionId: 'session-alpha001', workspacePath: helpers.workspacePath, now: helpers.now }
      )
    );

    await store1.mutate(wsB, (current, helpers) =>
      applySessionReport(
        current,
        {
          projectGoal: 'Beta 目标',
          task: 'Beta 任务',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: 'Beta 交付',
          summary: 'Beta 完成',
        },
        { sessionId: 'session-beta0001', workspacePath: helpers.workspacePath, now: helpers.now }
      )
    );

    // Fresh store instance (simulates DSH restart) + symlinked path reads Alpha, never Beta
    const store2 = createProjectStore({ dshHome });
    const viewALink = buildProjectView(await store2.read(wsALink));
    const viewB = buildProjectView(await store2.read(wsB));

    assert.equal(viewALink.goal, 'Alpha 目标');
    assert.equal(viewALink.tasks.length, 1);
    assert.equal(viewALink.tasks[0].title, 'Alpha 任务');

    assert.equal(viewB.goal, 'Beta 目标');
    assert.equal(viewB.tasks.length, 1);
    assert.equal(viewB.tasks[0].title, 'Beta 任务');

    // Controlled output spill keeps artifact inside DSH_HOME/storages/dsh-slate/outputs
    const huge = 'line\n'.repeat(20000);
    const ref = await store2.writeOutputArtifact(wsA, '../evil/check:1', huge);
    assert.match(ref, /^outputs\/[0-9a-f]+\/evil_check_1\.txt$/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('AC-06: 6 concurrent child processes mutating the same workspace lose zero updates', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-conc-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'shared-ws');
    await mkdir(ws, { recursive: true });

    const workerScript = `
      import { createProjectStore } from ${JSON.stringify(pathToFileURL(join(PLUGIN_ROOT, 'src', 'store.js')).href)};
      import { applySessionReport } from ${JSON.stringify(pathToFileURL(join(PLUGIN_ROOT, 'src', 'domain.js')).href)};
      const [dshHome, ws, idx] = process.argv.slice(2);
      const store = createProjectStore({ dshHome });
      await store.mutate(ws, (current, helpers) =>
        applySessionReport(
          current,
          {
            projectGoal: '并发项目',
            task: '并发任务 ' + idx,
            workStatus: 'done',
            progressEstimate: 100,
            nextDeliverable: '产物 ' + idx,
            summary: '子进程 ' + idx + ' 完成',
            issues: [{ id: 'iss-' + idx, severity: 'P2', title: '问题 ' + idx, detail: '明细 ' + idx }],
          },
          { sessionId: 'session-worker-' + idx, workspacePath: helpers.workspacePath, now: helpers.now }
        )
      );
    `;

    const workerFile = join(tempRoot, 'worker.mjs');
    await writeFile(workerFile, workerScript, 'utf8');

    const workers = Array.from({ length: 6 }, (_, i) =>
      new Promise((resolvePromise, rejectPromise) => {
        const child = spawn(
          process.execPath,
          [workerFile, dshHome, ws, String(i + 1)],
          { stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let stderr = '';
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        child.on('exit', (code) => {
          if (code === 0) resolvePromise();
          else rejectPromise(new Error(`Worker ${i + 1} exited with ${code}: ${stderr}`));
        });
      })
    );

    await Promise.all(workers);

    const store = createProjectStore({ dshHome });
    const finalProject = await store.read(ws);
    assert.equal(finalProject.revision, 6);
    assert.equal(finalProject.tasks.length, 6);
    assert.equal(finalProject.issues.length, 6);
    assert.equal(finalProject.reportEvents.length, 6);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('store.mutate errors reject cleanly without unhandledRejection and keep queue healthy', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-reject-'));
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'ws-reject');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });

    await assert.rejects(
      () => store.mutate(ws, () => {
        throw new Error('simulated failure');
      }),
      /simulated failure/
    );

    await store.mutate(ws, (current, helpers) =>
      applySessionReport(
        current,
        {
          projectGoal: '错误恢复后仍可正常写入',
          task: '恢复写入任务',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: '已恢复',
          summary: '队列健康',
        },
        { sessionId: 'session-recover-1', workspacePath: helpers.workspacePath, now: helpers.now }
      )
    );

    await new Promise((done) => setTimeout(done, 20));
    assert.equal(unhandled.length, 0);
    const persisted = await store.read(ws);
    assert.equal(persisted.tasks.length, 1);
    assert.equal(persisted.tasks[0].title, '恢复写入任务');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-11 & AC-10: readOutputArtifact reads normal/truncated outputs and rejects traversal, cross-workspace, and symlink escapes', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-output-read-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const wsA = join(tempRoot, 'ws-alpha');
    const wsB = join(tempRoot, 'ws-beta');
    await mkdir(wsA, { recursive: true });
    await mkdir(wsB, { recursive: true });

    const store = createProjectStore({ dshHome });
    const canonicalA = store.canonicalizeWorkspacePath(wsA);
    const keyA = workspaceKey(canonicalA);

    // 1. Normal output read
    const normalRef = await store.writeOutputArtifact(wsA, 'chk-normal', 'PASS 12/12 tests\n');
    const normalRead = await store.readOutputArtifact(wsA, normalRef);
    assert.equal(normalRead.content, 'PASS 12/12 tests\n');
    assert.equal(normalRead.bytes, Buffer.byteLength('PASS 12/12 tests\n', 'utf8'));
    assert.equal(normalRead.truncated, false);
    assert.equal(normalRead.fileName, 'chk-normal.txt');

    // 2. >64KiB output triggers truncation marker & truncated: true
    const hugeBody = '0123456789abcdef\n'.repeat(6000);
    const hugeRef = await store.writeOutputArtifact(wsA, 'chk-huge', hugeBody);
    const hugeRead = await store.readOutputArtifact(wsA, hugeRef);
    assert.equal(hugeRead.truncated, true);
    assert.equal(hugeRead.fileName, 'chk-huge.txt');
    assert.ok(hugeRead.bytes > 64 * 1024);
    assert.match(hugeRead.content, /\.\.\.\[truncated at 64KiB\]/);

    // 3. Missing file inside valid workspace outputs dir -> slate/output-not-found
    await assert.rejects(
      () => store.readOutputArtifact(wsA, `outputs/${keyA}/does-not-exist.txt`),
      (err) => err?.code === 'slate/output-not-found'
    );

    // 4. Traversal, absolute paths, nested paths, and cross-workspace refs -> slate/invalid-output-ref
    const otherRef = await store.writeOutputArtifact(wsB, 'chk-beta', 'secret beta output');
    const forbiddenRefs = [
      '../secret.txt',
      `outputs/${keyA}/../secret.txt`,
      `outputs/${keyA}/sub/nested.txt`,
      '/etc/passwd',
      otherRef,
      `outputs/${keyA}/.hidden.txt`,
      '',
    ];
    for (const badRef of forbiddenRefs) {
      await assert.rejects(
        () => store.readOutputArtifact(wsA, badRef),
        (err) => err?.code === 'slate/invalid-output-ref',
        `Expected slate/invalid-output-ref for ref=${JSON.stringify(badRef)}`
      );
    }

    // 5. Symlink escape inside outputs/${keyA}/ pointing to outside file -> slate/invalid-output-ref
    const outsideSecret = join(tempRoot, 'outside-secret.txt');
    await writeFile(outsideSecret, 'TOP SECRET', 'utf8');
    const outputsDirA = join(dshHome, 'storages', 'dsh-slate', 'outputs', keyA);
    await symlink(outsideSecret, join(outputsDirA, 'escape.txt'));
    await assert.rejects(
      () => store.readOutputArtifact(wsA, `outputs/${keyA}/escape.txt`),
      (err) => err?.code === 'slate/invalid-output-ref'
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-11: pruneUnusedOutputs deletes orphaned output files while keeping check and observedExecution references', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-prune-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'ws-prune');
    await mkdir(ws, { recursive: true });

    const store = createProjectStore({ dshHome });
    const canonical = store.canonicalizeWorkspacePath(ws);
    const key = workspaceKey(canonical);

    // No outputs directory yet -> graceful empty removal
    const emptyRes = await store.pruneUnusedOutputs(ws, { checks: [], observedExecutions: [] });
    assert.deepEqual(emptyRes.removed, []);

    const keepCheckRef = await store.writeOutputArtifact(ws, 'chk-keep', 'keep check');
    const keepObsRef = await store.writeOutputArtifact(ws, 'obs-keep', 'keep obs');
    const orphan1 = await store.writeOutputArtifact(ws, 'orphan-1', 'stale 1');
    const orphan2 = await store.writeOutputArtifact(ws, 'orphan-2', 'stale 2');

    const outputsDir = join(dshHome, 'storages', 'dsh-slate', 'outputs', key);
    await writeFile(join(outputsDir, '.in-progress.tmp'), 'temp', 'utf8');

    const res = await store.pruneUnusedOutputs(ws, {
      checks: [{ id: 'c1', outputRef: keepCheckRef }],
      observedExecutions: [{ id: 'o1', outputRef: keepObsRef }],
    });

    assert.deepEqual(res.removed.sort(), [orphan1, orphan2].sort());
    const remaining = (await readdir(outputsDir)).sort();
    assert.deepEqual(remaining, ['.in-progress.tmp', 'chk-keep.txt', 'obs-keep.txt']);

    // Referenced files remain readable; orphans return slate/output-not-found
    assert.equal((await store.readOutputArtifact(ws, keepCheckRef)).content, 'keep check');
    assert.equal((await store.readOutputArtifact(ws, keepObsRef)).content, 'keep obs');
    await assert.rejects(
      () => store.readOutputArtifact(ws, orphan1),
      (err) => err?.code === 'slate/output-not-found'
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('Schema v1 persisted file reads losslessly and upgrades to v2 on mutation (while skipWrite avoids disk write)', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-v1-store-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'ws-v1');
    await mkdir(ws, { recursive: true });

    const store = createProjectStore({ dshHome });
    const canonical = store.canonicalizeWorkspacePath(ws);
    const key = workspaceKey(canonical);
    const projectsDir = join(dshHome, 'storages', 'dsh-slate', 'projects');
    await mkdir(projectsDir, { recursive: true });

    const v1Disk = {
      schemaVersion: 1,
      id: `proj-${key.slice(0, 16)}`,
      workspacePath: canonical,
      goal: 'v1 磁盘目标',
      acceptanceCriteria: [],
      manualOverrides: { goal: false, acceptanceCriteria: false },
      sessionGoal: 'v1 磁盘目标',
      sessionAcceptanceCriteria: [],
      tasks: [
        {
          id: 'task-v1-disk',
          projectId: `proj-${key.slice(0, 16)}`,
          title: 'v1 任务',
          priority: 'P1',
          workStatus: 'in_progress',
          progressEstimate: 20,
          nextDeliverable: '推进',
          sessionIds: ['session-1'],
          primarySessionId: 'session-1',
          userVerified: false,
          userVerifiedAt: null,
          manualOverrides: { priority: false, progressEstimate: false, nextDeliverable: false },
          sessionSnapshot: { priority: 'P1', progressEstimate: 20, nextDeliverable: '推进' },
          createdAt: '2026-11-20T00:00:00.000Z',
          updatedAt: '2026-11-20T00:00:00.000Z',
        },
      ],
      checks: [],
      issues: [],
      reportEvents: [],
      activity: [],
      revision: 1,
      createdAt: '2026-11-20T00:00:00.000Z',
      updatedAt: '2026-11-20T00:00:00.000Z',
    };
    await writeFile(join(projectsDir, `${key}.json`), JSON.stringify(v1Disk), 'utf8');

    const readAsync = await store.read(ws);
    const readSyncObj = store.readSync(ws);
    for (const loaded of [readAsync, readSyncObj]) {
      assert.equal(loaded.schemaVersion, 1);
      assert.deepEqual(loaded.observedExecutions, []);
      assert.equal(loaded.tasks[0].origin, 'session');
      assert.equal(loaded.tasks[0].archived, false);
      assert.equal(loaded.tasks[0].manualOverrides.title, false);
    }

    // skipWrite does not bump disk schemaVersion
    await store.mutate(ws, (current) => ({ project: current, result: 'skipped', skipWrite: true }));
    assert.equal((await store.read(ws)).schemaVersion, 1);

    // Real mutation upgrades persisted file to schemaVersion: 2
    await store.mutate(ws, (current, helpers) => updateGoal(current, { goal: '升级至 v2 目标' }, helpers.now));
    const upgraded = await store.read(ws);
    assert.equal(upgraded.schemaVersion, 2);
    assert.equal(upgraded.goal, '升级至 v2 目标');
    assert.equal(upgraded.tasks[0].origin, 'session');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-12: watchWorkspace uses 5000ms fallback poll when fs.watch attaches and 1500ms when watch fails or errors', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-watch-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'ws-watch');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });

    // Case 1: fs.watch succeeds -> 5000ms, then emits error -> switches to 1500ms
    const intervals1 = [];
    let errorHandler = null;
    let watcherClosed = false;
    const fakeWatchOk = () => ({
      on(ev, cb) {
        if (ev === 'error') errorHandler = cb;
      },
      close() {
        watcherClosed = true;
      },
    });
    const fakeSetInterval1 = (_fn, ms) => {
      intervals1.push(ms);
      return { id: intervals1.length, unref() {} };
    };
    const cleared1 = [];
    const fakeClearInterval1 = (handle) => cleared1.push(handle.id);

    const unwatch1 = store.watchWorkspace(ws, () => {}, {
      watchFn: fakeWatchOk,
      setIntervalFn: fakeSetInterval1,
      clearIntervalFn: fakeClearInterval1,
    });
    assert.deepEqual(intervals1, [WATCH_FALLBACK_POLL_MS]);
    assert.equal(WATCH_FALLBACK_POLL_MS, 5000);

    // Simulate runtime watcher error -> relaxes to 1500ms
    errorHandler(new Error('EMFILE'));
    assert.deepEqual(intervals1, [5000, NO_WATCH_POLL_MS]);
    assert.equal(NO_WATCH_POLL_MS, 1500);
    assert.deepEqual(cleared1, [1]);

    unwatch1();
    assert.equal(watcherClosed, true);
    assert.deepEqual(cleared1, [1, 2]);

    // Case 2: fs.watch throws -> immediate 1500ms fallback
    const intervals2 = [];
    const unwatch2 = store.watchWorkspace(ws, () => {}, {
      watchFn() {
        throw new Error('watch unsupported');
      },
      setIntervalFn(_fn, ms) {
        intervals2.push(ms);
        return { id: intervals2.length, unref() {} };
      },
      clearIntervalFn() {},
    });
    assert.deepEqual(intervals2, [1500]);
    unwatch2();
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
