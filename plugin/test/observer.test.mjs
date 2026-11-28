import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applySessionReport, MAX_OBSERVED_EXECUTIONS } from '../src/domain.js';
import {
  createPassiveObserver,
  isInterestingShellCommand,
  isPureInspectionCommand,
  MAX_PENDING_CALLS,
  registerPassiveObserver,
} from '../src/observer.js';
import { createProjectStore, workspaceKey } from '../src/store.js';

function createMockCtx(servicesObj = {}) {
  const services = new Map(Object.entries(servicesObj));
  return {
    get(key) {
      return services.get(key);
    },
  };
}

test('isInterestingShellCommand matches test/build/lint/check commands and rejects plain inspection', () => {
  const interesting = [
    'npm test',
    'pnpm test',
    'yarn test',
    'bun test',
    'npm run build',
    'pnpm build',
    'yarn build',
    'npm run verify',
    'npm run test:unit',
    'npm run check',
    'pnpm check',
    'npx vitest run',
    'vitest',
    'jest --runInBand',
    'pytest -q',
    'python3 -m pytest tests/',
    'python -m unittest discover',
    'cargo test --workspace',
    'cargo clippy --all-targets',
    'cargo check',
    'go test ./...',
    'go vet ./...',
    'tsc --noEmit',
    'eslint src/',
    'ruff check .',
    'flake8 src',
    'mypy src',
    'pyright',
    'biome check .',
    'make test',
    'dotnet test',
    'mvn test',
    'gradle test',
    './gradlew test',
    'node --test test/observer.test.mjs',
    'node scripts/verify.mjs',
    'cd plugin && NODE_ENV=test npm run verify',
    'bash scripts/validate.sh',
    'bash -c "npm test"',
    'npm test 2>&1 | tail -n 20',
    'swift test --filter EasyRightTests',
    'swift build',
    'xcodebuild test -scheme EasyRight',
  ];
  for (const cmd of interesting) {
    assert.equal(isInterestingShellCommand(cmd), true, `expected interesting: ${cmd}`);
  }

  const ordinary = [
    '',
    '   ',
    null,
    undefined,
    'ls',
    'ls -la test/',
    'cat test/observer.test.mjs',
    'pwd',
    'git status',
    'git diff test/observer.test.mjs',
    'git log -n 5',
    'echo "test passed"',
    'echo "a; npm test"',
    'head -n 20 package.json',
    'tail -n 30 logs/test.log',
    'find . -name "*.test.mjs"',
    'rg vitest plugin/',
    'node -e "console.log(\'test\')"',
    'npm --version',
    'bash -c "ls -la"',
  ];
  for (const cmd of ordinary) {
    assert.equal(isInterestingShellCommand(cmd), false, `expected ordinary: ${String(cmd)}`);
  }
});

test('FR-13: observer ignores non-tool / streaming events with 0 writes and never clones session history', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-obs-stream-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const baseStore = createProjectStore({ dshHome });
    let mutateCalls = 0;
    const spyingStore = {
      ...baseStore,
      mutate(...args) {
        mutateCalls += 1;
        return baseStore.mutate(...args);
      },
    };

    const observer = createPassiveObserver(createMockCtx(), spyingStore);

    // Session object that explodes if anything tries to read `.events` or `.snapshotEvents`
    const guardedSession = {
      id: 'session-stream-1',
      header: { id: 'session-stream-1', cwd: ws },
      get events() {
        throw new Error('Observer must NEVER access session.events');
      },
      snapshotEvents() {
        throw new Error('Observer must NEVER call session.snapshotEvents()');
      },
    };

    const noisyTypes = [
      'assistant/delta',
      'reasoning/delta',
      'assistant/message',
      'user/message',
      'turn/start',
      'turn/end',
      'step/start',
      'step/end',
      'request/start',
      'session/title',
    ];
    for (let i = 0; i < 120; i++) {
      observer.handleEvent(guardedSession, {
        type: noisyTypes[i % noisyTypes.length],
        seq: i,
        time: Date.now(),
        data: { text: 'streaming chunk...' },
      });
    }
    observer.handleEvent(guardedSession, null);
    observer.handleEvent(guardedSession, {});

    // Non-shell tool calls are also ignored
    observer.handleEvent(guardedSession, {
      type: 'tool/call',
      seq: 121,
      data: { callId: 'read-1', name: 'read_file', arguments: JSON.stringify({ path: 'README.md' }) },
    });
    observer.handleEvent(guardedSession, {
      type: 'tool/result',
      seq: 122,
      data: { message: { toolCallId: 'read-1', isError: false, content: 'hello' } },
    });

    await observer.flush();
    assert.equal(mutateCalls, 0);
    assert.equal(observer.getPendingCount(), 0);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-13: observer records passing test commands (>360 chars -> outputRef), failed commands, and skips plain/masked/running', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-obs-record-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    let mutateCalls = 0;
    const spyingStore = {
      ...store,
      mutate(...args) {
        mutateCalls += 1;
        return store.mutate(...args);
      },
    };

    const observer = createPassiveObserver(createMockCtx(), spyingStore);
    const session = { id: 'session-obs-1', header: { id: 'session-obs-1', cwd: ws } };

    // 1. Plain passing ls / cat / git status -> 0 writes
    for (const [idx, cmd] of ['ls -la', 'cat README.md', 'git status'].entries()) {
      const callId = `plain-${idx}`;
      observer.handleEvent(session, {
        type: 'tool/call',
        seq: idx * 2,
        data: { callId, name: 'bash', arguments: JSON.stringify({ command: cmd }) },
      });
      observer.handleEvent(session, {
        type: 'tool/result',
        seq: idx * 2 + 1,
        data: { message: { toolCallId: callId, isError: false, content: 'ok\n[exit code: 0]' } },
      });
    }

    // 2. Masked exit code `|| true` and background running -> 0 writes
    observer.handleEvent(session, {
      type: 'tool/call',
      seq: 10,
      data: { callId: 'masked-1', name: 'bash', arguments: JSON.stringify({ command: 'npm test || true' }) },
    });
    observer.handleEvent(session, {
      type: 'tool/result',
      seq: 11,
      data: { message: { toolCallId: 'masked-1', isError: false, content: 'fail\n[exit code: 0]' } },
    });

    observer.handleEvent(session, {
      type: 'tool/call',
      seq: 12,
      data: { callId: 'bg-1', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) },
    });
    observer.handleEvent(session, {
      type: 'tool/result',
      seq: 13,
      data: { message: { toolCallId: 'bg-1', isError: false, content: 'started background job 42' } },
    });

    await observer.flush();
    assert.equal(mutateCalls, 0);

    // 3. Passing interesting test command with >360 chars output -> recorded with outputRef
    const longOutput = Array.from({ length: 30 }, (_, i) => `ok ${i + 1} - unit spec passes`).join('\n');
    assert.ok(longOutput.length > 360);
    observer.handleEvent(session, {
      type: 'tool/call',
      seq: 20,
      data: { callId: 'pass-1', name: 'bash', arguments: JSON.stringify({ command: 'node --test test/unit.test.mjs' }) },
    });
    observer.handleEvent(session, {
      type: 'tool/result',
      seq: 21,
      time: 1795400000000,
      data: {
        message: {
          source: { kind: 'tool', callId: 'pass-1' },
          isError: false,
          content: [{ type: 'text', text: longOutput }],
        },
      },
    });

    // 4a. Failed pure exploration/probe commands (real-world macOS/Linux agent probe corpus) -> 0 writes
    const probeFailures = [
      'ls /Library/Developer/Toolchains 2>/dev/null; mdfind -name "XCTest.framework" 2>/dev/null | head -5; echo "=== homebrew? ==="; which brew; ls /opt/homebrew/opt 2>/dev/null | grep -i swift',
      'rg nonexistent_symbol src/',
      'cat missing.txt',
      'if [ -d /Applications/Xcode.app ]; then echo yes; else exit 1; fi',
      'for p in /opt/* /usr/local/*; do ls "$p" 2>/dev/null | grep -i swift; done',
      '(ls /nonexistent 2>/dev/null) | grep foo',
      'xcodebuild -version',
      'swift --version',
      'go version',
      'node -e "JSON.parse(\'bad\')"',
      'python3 -c "import sys; sys.exit(1)"',
      'shasum -a 256 missing.dmg',
      'codesign -dv --verbose=4 /Applications/Missing.app',
      'bash -c "ls /tmp/no-such-dir | grep abc"',
    ];
    for (const [idx, cmd] of probeFailures.entries()) {
      assert.equal(isPureInspectionCommand(cmd), true, `expected pure inspection probe: ${cmd}`);
      const callId = `probe-fail-${idx}`;
      observer.handleEvent(session, {
        type: 'tool/call',
        seq: 200 + idx * 2,
        data: { callId, name: 'bash', arguments: JSON.stringify({ command: cmd }) },
      });
      observer.handleEvent(session, {
        type: 'tool/result',
        seq: 200 + idx * 2 + 1,
        data: { message: { toolCallId: callId, isError: false, content: '[exit code: 1]' } },
      });
    }
    assert.equal(isPureInspectionCommand('node scripts/migrate.js'), false);
    assert.equal(isPureInspectionCommand('swift test --filter EasyRightTests'), false);
    assert.equal(isPureInspectionCommand('xcodebuild test -scheme EasyRight'), false);

    // 4b. Failed non-inspection execution command -> recorded as failed even though not a standard test runner
    observer.handleEvent(session, {
      type: 'tool/call',
      seq: 22,
      data: { callId: 'fail-1', name: 'ops_bash', arguments: JSON.stringify({ command: 'node scripts/migrate.js' }) },
    });
    observer.handleEvent(session, {
      type: 'tool/result',
      seq: 23,
      time: 1795400005000,
      data: {
        message: {
          toolCallId: 'fail-1',
          isError: false,
          content: 'Error: migration failed\n[exit code: 1]',
        },
      },
    });

    // 5. Passing script_path invocation -> recorded via `bash ${script_path}`
    observer.handleEvent(session, {
      type: 'tool/call',
      seq: 24,
      data: { callId: 'script-1', name: 'bash', arguments: JSON.stringify({ script_path: 'scripts/verify.sh' }) },
    });
    observer.handleEvent(session, {
      type: 'tool/result',
      seq: 25,
      time: 1795400010000,
      data: {
        message: {
          toolCallId: 'script-1',
          isError: false,
          content: 'All checks passed',
        },
      },
    });

    await observer.flush();
    assert.equal(mutateCalls, 3);

    const project = await store.read(ws);
    assert.equal(project.observedExecutions.length, 3);

    const [obsPass, obsFail, obsScript] = project.observedExecutions;
    assert.equal(obsPass.status, 'passed');
    assert.equal(obsPass.exitCode, 0);
    assert.equal(obsPass.command, 'node --test test/unit.test.mjs');
    assert.ok(obsPass.outputSummary.length <= 360);
    assert.ok(obsPass.outputRef, 'expected outputRef for >360 char output');
    const artifact = await store.readOutputArtifact(ws, obsPass.outputRef);
    assert.equal(artifact.content, longOutput);

    assert.equal(obsFail.status, 'failed');
    assert.equal(obsFail.exitCode, 1);
    assert.equal(obsFail.toolName, 'ops_bash');
    assert.equal(obsFail.outputRef, undefined);

    assert.equal(obsScript.status, 'passed');
    assert.equal(obsScript.command, 'bash scripts/verify.sh');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-13: duplicate callId and already-covered reported checks skip disk write and leave no orphan outputs', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-obs-dedup-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const observer = createPassiveObserver(createMockCtx(), store);
    const session = { id: 'session-dedup-1', header: { id: 'session-dedup-1', cwd: ws } };

    // Pre-report a passing check for `npm test` on this session
    await store.mutate(ws, (current, helpers) =>
      applySessionReport(
        current,
        {
          task: '单元测试',
          workStatus: 'done',
          progressEstimate: 100,
          nextDeliverable: '无',
          summary: '已运行 npm test',
          checks: [
            {
              title: '单测',
              state: 'passed',
              command: 'npm test',
              exitCode: 0,
              verifiedBy: 'evidence',
              evidenceMatched: true,
            },
          ],
        },
        { sessionId: 'session-dedup-1', workspacePath: helpers.workspacePath, now: helpers.now }
      ).project
    );
    const before = await store.read(ws);
    const initialRev = before.revision;

    const longOut = 'X'.repeat(500);
    observer.handleEvent(session, {
      type: 'tool/call',
      seq: 1,
      data: { callId: 'dup-covered', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) },
    });
    observer.handleEvent(session, {
      type: 'tool/result',
      seq: 2,
      data: { message: { toolCallId: 'dup-covered', isError: false, content: longOut } },
    });
    await observer.flush();

    const afterCovered = await store.read(ws);
    assert.equal(afterCovered.revision, initialRev, 'already-covered command must skip write');
    assert.equal(afterCovered.observedExecutions.length, 0);

    // Verify no orphan output files were created
    const canonical = store.canonicalizeWorkspacePath(ws);
    const outputsDir = join(dshHome, 'storages', 'dsh-slate', 'outputs', workspaceKey(canonical));
    const files = await readdir(outputsDir).catch(() => []);
    assert.equal(files.length, 0);

    // Record one distinct command, then replay same callId -> second replay must skip write
    for (let attempt = 0; attempt < 2; attempt++) {
      observer.handleEvent(session, {
        type: 'tool/call',
        seq: 10 + attempt * 2,
        data: { callId: 'same-call-id', name: 'bash', arguments: JSON.stringify({ command: 'npm run build' }) },
      });
      observer.handleEvent(session, {
        type: 'tool/result',
        seq: 11 + attempt * 2,
        data: { message: { toolCallId: 'same-call-id', isError: false, content: longOut } },
      });
      await observer.flush();
    }

    const afterReplay = await store.read(ws);
    assert.equal(afterReplay.observedExecutions.length, 1);
    assert.equal(afterReplay.revision, initialRev + 1);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-13: sliding window evicts oldest observed executions and prunes evicted output files', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-obs-window-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });
    const observer = createPassiveObserver(createMockCtx(), store);
    const session = { id: 'session-win-1', header: { id: 'session-win-1', cwd: ws } };

    for (let i = 0; i < MAX_OBSERVED_EXECUTIONS + 2; i++) {
      const callId = `win-call-${i}`;
      observer.handleEvent(session, {
        type: 'tool/call',
        seq: i * 2,
        data: { callId, name: 'bash', arguments: JSON.stringify({ command: `npm run test:${i}` }) },
      });
      observer.handleEvent(session, {
        type: 'tool/result',
        seq: i * 2 + 1,
        time: 1795400000000 + i * 1000,
        data: {
          message: {
            toolCallId: callId,
            isError: false,
            content: `run-${i} ` + 'Z'.repeat(420),
          },
        },
      });
      await observer.flush();
    }

    const project = await store.read(ws);
    assert.equal(project.observedExecutions.length, MAX_OBSERVED_EXECUTIONS);
    assert.equal(project.observedExecutions[0].callId, 'win-call-2');
    assert.equal(project.observedExecutions.at(-1).callId, `win-call-${MAX_OBSERVED_EXECUTIONS + 1}`);

    const canonical = store.canonicalizeWorkspacePath(ws);
    const outputsDir = join(dshHome, 'storages', 'dsh-slate', 'outputs', workspaceKey(canonical));
    const files = (await readdir(outputsDir)).filter((f) => f.endsWith('.txt'));
    assert.equal(files.length, MAX_OBSERVED_EXECUTIONS, 'evicted output files must be pruned');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-13: pendingCalls is bounded at 200, cleaned on session/disposed, and supports workspace fallbacks', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-obs-bounds-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const wsReg = join(tempRoot, 'ws-registry');
    const wsMeta = join(tempRoot, 'ws-meta');
    await mkdir(wsReg, { recursive: true });
    await mkdir(wsMeta, { recursive: true });
    const store = createProjectStore({ dshHome });
    const ctx = createMockCtx({
      workspaceRegistry: {
        list: () => [{ id: 'w1', path: wsReg, sessionIds: ['ses-reg'] }],
      },
    });
    const observer = createPassiveObserver(ctx, store);

    // Fill past MAX_PENDING_CALLS
    const sesA = { id: 'ses-A', header: { id: 'ses-A', cwd: wsReg } };
    const sesB = { id: 'ses-B', header: { id: 'ses-B', cwd: wsReg } };
    for (let i = 0; i < MAX_PENDING_CALLS + 15; i++) {
      observer.handleEvent(i % 2 === 0 ? sesA : sesB, {
        type: 'tool/call',
        seq: i,
        data: { callId: `c-${i}`, name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) },
      });
    }
    assert.equal(observer.getPendingCount(), MAX_PENDING_CALLS);

    // Disposing sesA removes only sesA's pending entries
    observer.handleSessionDisposed(sesA);
    assert.equal(observer.getPendingCount(), MAX_PENDING_CALLS / 2);

    // Fallback 1: workspaceRegistry when session.header.cwd is absent
    const sesReg = { id: 'ses-reg', header: { id: 'ses-reg' } };
    observer.handleEvent(sesReg, {
      type: 'tool/call',
      seq: 1,
      data: { callId: 'reg-1', name: 'bash', arguments: JSON.stringify({ command: 'pytest' }) },
    });
    observer.handleEvent(sesReg, {
      type: 'tool/result',
      seq: 2,
      data: { message: { toolCallId: 'reg-1', isError: false, content: '1 passed' } },
    });

    // Fallback 2: event.data.meta.cwd / args.workdir
    const sesMeta = { id: 'ses-meta', header: { id: 'ses-meta' } };
    observer.handleEvent(sesMeta, {
      type: 'tool/call',
      seq: 1,
      data: { callId: 'meta-1', name: 'bash', arguments: JSON.stringify({ command: 'cargo test', workdir: wsMeta }) },
    });
    observer.handleEvent(sesMeta, {
      type: 'tool/result',
      seq: 2,
      data: { message: { toolCallId: 'meta-1', isError: false, content: 'test result: ok.' } },
    });

    await observer.flush();

    const pReg = await store.read(wsReg);
    assert.equal(pReg.observedExecutions.length, 1);
    assert.equal(pReg.observedExecutions[0].command, 'pytest');

    const pMeta = await store.read(wsMeta);
    assert.equal(pMeta.observedExecutions.length, 1);
    assert.equal(pMeta.observedExecutions[0].command, 'cargo test');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('FR-13: registerPassiveObserver subscribes with { global: true }, handles errors silently, and degrades safely', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-slate-obs-reg-'));
  try {
    const dshHome = join(tempRoot, 'dsh-home');
    const ws = join(tempRoot, 'repo');
    await mkdir(ws, { recursive: true });
    const store = createProjectStore({ dshHome });

    // 1. Degrades safely when ctx.inject or sessionCtx.on is missing
    assert.doesNotThrow(() => registerPassiveObserver(null, store));
    assert.doesNotThrow(() => registerPassiveObserver({}, store));
    assert.doesNotThrow(() =>
      registerPassiveObserver(
        {
          inject(deps, cb) {
            cb({}); // missing `.on`
          },
        },
        store
      )
    );

    // 2. Subscribes using verified 2-arg `(session, event)` signature and `{ global: true }`
    const listeners = new Map();
    const optionsRecorded = new Map();
    let disposedCount = 0;
    const effects = [];

    const mockHost = {
      inject(deps, cb) {
        assert.deepEqual(deps, ['sessions']);
        const sessionCtx = {
          get: () => undefined,
          on(eventName, handler, opts) {
            listeners.set(eventName, handler);
            optionsRecorded.set(eventName, opts);
            return () => {
              disposedCount += 1;
              listeners.delete(eventName);
            };
          },
          effect(fn) {
            const dispose = fn();
            effects.push(dispose);
            return dispose;
          },
        };
        cb(sessionCtx);
      },
    };

    registerPassiveObserver(mockHost, store);
    assert.ok(listeners.has('session/event'));
    assert.deepEqual(optionsRecorded.get('session/event'), { global: true });
    assert.ok(listeners.has('session/disposed'));
    assert.deepEqual(optionsRecorded.get('session/disposed'), { global: true });

    // Emit real 2-arg `(session, event)` call + result through subscribed handler
    const emitEvent = listeners.get('session/event');
    const session = { id: 'ses-live-1', header: { id: 'ses-live-1', cwd: ws } };
    emitEvent(session, {
      type: 'tool/call',
      seq: 0,
      data: { callId: 'live-1', name: 'bash', arguments: JSON.stringify({ command: 'go test ./...' }) },
    });
    emitEvent(session, {
      type: 'tool/result',
      seq: 1,
      data: { message: { toolCallId: 'live-1', isError: false, content: 'PASS' } },
    });

    // Wait briefly for async persist inside registered observer
    for (let i = 0; i < 40; i++) {
      const p = await store.read(ws);
      if (p.observedExecutions.length > 0) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const persisted = await store.read(ws);
    assert.equal(persisted.observedExecutions.length, 1);
    assert.equal(persisted.observedExecutions[0].command, 'go test ./...');

    // Clean disposal via effect
    for (const dispose of effects) dispose();
    assert.equal(disposedCount, 2);

    // 3. Failing store.mutate never throws or causes unhandled rejection
    const failingStore = {
      async mutate() {
        throw new Error('simulated disk full');
      },
    };
    const resilientObserver = createPassiveObserver(createMockCtx(), failingStore);
    assert.doesNotThrow(() => {
      resilientObserver.handleEvent(session, {
        type: 'tool/call',
        seq: 0,
        data: { callId: 'boom-1', name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) },
      });
      resilientObserver.handleEvent(session, {
        type: 'tool/result',
        seq: 1,
        data: { message: { toolCallId: 'boom-1', isError: true, content: 'failed\n[exit code: 1]' } },
      });
    });
    await resilientObserver.flush();
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
