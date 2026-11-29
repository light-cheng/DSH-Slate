import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPassiveObserver,
  isInterestingShellCommand,
  isPureInspectionCommand,
  MAX_PENDING_CALLS,
  registerPassiveObserver,
} from '../src/observer.js';
import { extractShellPairs, parseShellOutputStatus, runnerSignature } from '../src/evidence.js';

function createMockCtx(servicesObj = {}) {
  const services = new Map(Object.entries(servicesObj));
  return {
    get(key) {
      return services.get(key);
    },
  };
}

function collector() {
  const executions = [];
  return { executions, sink: { onExecution: (e) => { executions.push(e); } } };
}

function pair(observer, session, callId, command, content, extra = {}) {
  observer.handleEvent(session, {
    type: 'tool/call',
    seq: 0,
    data: { callId, name: extra.name || 'bash', arguments: JSON.stringify(extra.args || { command }) },
  });
  observer.handleEvent(session, {
    type: 'tool/result',
    seq: 1,
    ...(extra.time ? { time: extra.time } : {}),
    data: { message: { toolCallId: callId, isError: Boolean(extra.isError), content } },
  });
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

test('observer ignores non-tool / streaming events, never clones session history, never writes', async () => {
  const { executions, sink } = collector();
  const observer = createPassiveObserver(createMockCtx(), sink);
  const guardedSession = {
    id: 'session-stream-1',
    header: { id: 'session-stream-1', cwd: '/tmp/repo' },
    get events() {
      throw new Error('Observer must NEVER access session.events');
    },
    snapshotEvents() {
      throw new Error('Observer must NEVER call session.snapshotEvents()');
    },
  };
  const noisyTypes = ['assistant/delta', 'reasoning/delta', 'assistant/message', 'user/message', 'turn/start', 'turn/end', 'step/start', 'step/end', 'request/start', 'session/title'];
  for (let i = 0; i < 120; i++) {
    observer.handleEvent(guardedSession, { type: noisyTypes[i % noisyTypes.length], seq: i, time: Date.now(), data: { text: 'chunk' } });
  }
  observer.handleEvent(guardedSession, null);
  observer.handleEvent(guardedSession, {});
  observer.handleEvent(guardedSession, { type: 'tool/call', seq: 121, data: { callId: 'read-1', name: 'read_file', arguments: '{"path":"README.md"}' } });
  observer.handleEvent(guardedSession, { type: 'tool/result', seq: 122, data: { message: { toolCallId: 'read-1', isError: false, content: 'hello' } } });
  await observer.flush();
  assert.equal(executions.length, 0);
  assert.equal(observer.getPendingCount(), 0);
});

test('observer emits passing test commands and failed executions, skips plain / masked / running / probes', async () => {
  const { executions, sink } = collector();
  const observer = createPassiveObserver(createMockCtx(), sink);
  const session = { id: 'session-obs-1', header: { id: 'session-obs-1', cwd: '/tmp/repo' } };

  for (const [idx, cmd] of ['ls -la', 'cat README.md', 'git status'].entries()) {
    pair(observer, session, `plain-${idx}`, cmd, 'ok\n[exit code: 0]');
  }
  pair(observer, session, 'masked-1', 'npm test || true', 'fail\n[exit code: 0]');
  pair(observer, session, 'bg-1', 'npm test', 'started background job 42');
  await observer.flush();
  assert.equal(executions.length, 0);

  const longOutput = Array.from({ length: 30 }, (_, i) => `ok ${i + 1} - unit spec passes`).join('\n');
  observer.handleEvent(session, { type: 'tool/call', seq: 20, data: { callId: 'pass-1', name: 'bash', arguments: JSON.stringify({ command: 'node --test test/unit.test.mjs' }) } });
  observer.handleEvent(session, {
    type: 'tool/result',
    seq: 21,
    time: 1795400000000,
    data: { message: { source: { kind: 'tool', callId: 'pass-1' }, isError: false, content: [{ type: 'text', text: longOutput }] } },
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

  // M0 probe P-shape: failing npm test reports isError false with a trailing [exit code: 1]
  pair(observer, session, 'fail-1', 'node scripts/migrate.js', '[stderr]\nError: migration failed\n[exit code: 1]', { name: 'ops_bash', time: 1795400005000 });
  pair(observer, session, 'script-1', '', 'All checks passed', { args: { script_path: 'scripts/verify.sh' } });
  await observer.flush();

  assert.equal(executions.length, 3);
  const [pass, fail, script] = executions;
  assert.equal(pass.status, 'passed');
  assert.equal(pass.exitCode, 0);
  assert.equal(pass.command, 'node --test test/unit.test.mjs');
  assert.equal(pass.workspacePath, '/tmp/repo');
  assert.equal(pass.outputText, longOutput, 'full output goes to the sink, not to disk');
  assert.ok(pass.outputSummary.length <= 360);
  assert.equal(pass.finishedAt, new Date(1795400000000).toISOString());
  assert.equal('outputRef' in pass, false);
  assert.equal(fail.status, 'failed');
  assert.equal(fail.exitCode, 1);
  assert.equal(fail.toolName, 'ops_bash');
  assert.equal(script.command, 'bash scripts/verify.sh');
});

test('pendingCalls is bounded at 200, cleaned on session/disposed, and workspace fallbacks resolve', async () => {
  const { executions, sink } = collector();
  const ctx = createMockCtx({ workspaceRegistry: { list: () => [{ id: 'w1', path: '/tmp/ws-registry', sessionIds: ['ses-reg'] }] } });
  const observer = createPassiveObserver(ctx, sink);
  const sesA = { id: 'ses-A', header: { id: 'ses-A', cwd: '/tmp/a' } };
  const sesB = { id: 'ses-B', header: { id: 'ses-B', cwd: '/tmp/b' } };
  for (let i = 0; i < MAX_PENDING_CALLS + 15; i++) {
    observer.handleEvent(i % 2 === 0 ? sesA : sesB, { type: 'tool/call', seq: i, data: { callId: `c-${i}`, name: 'bash', arguments: '{"command":"npm test"}' } });
  }
  assert.equal(observer.getPendingCount(), MAX_PENDING_CALLS);
  observer.handleSessionDisposed(sesA);
  assert.equal(observer.getPendingCount(), MAX_PENDING_CALLS / 2);

  pair(observer, { id: 'ses-reg', header: { id: 'ses-reg' } }, 'reg-1', 'pytest', '1 passed');
  pair(observer, { id: 'ses-meta', header: { id: 'ses-meta' } }, 'meta-1', '', 'test result: ok.', { args: { command: 'cargo test', workdir: '/tmp/ws-meta' } });
  await observer.flush();
  assert.deepEqual(executions.map((e) => [e.command, e.workspacePath]), [['pytest', '/tmp/ws-registry'], ['cargo test', '/tmp/ws-meta']]);
});

test('registerPassiveObserver subscribes with { global: true }, isolates sink errors, and degrades safely', async () => {
  assert.doesNotThrow(() => registerPassiveObserver(null));
  assert.doesNotThrow(() => registerPassiveObserver({}));
  assert.doesNotThrow(() => registerPassiveObserver({ inject(_deps, cb) { cb({}); } }));

  const listeners = new Map();
  const optionsRecorded = new Map();
  let disposedCount = 0;
  const effects = [];
  const { executions, sink } = collector();
  registerPassiveObserver({
    inject(deps, cb) {
      assert.deepEqual(deps, ['sessions']);
      cb({
        get: () => undefined,
        on(eventName, handler, opts) {
          listeners.set(eventName, handler);
          optionsRecorded.set(eventName, opts);
          return () => { disposedCount += 1; listeners.delete(eventName); };
        },
        effect(fn) { const d = fn(); effects.push(d); return d; },
      });
    },
  }, sink);
  assert.deepEqual(optionsRecorded.get('session/event'), { global: true });
  assert.deepEqual(optionsRecorded.get('session/disposed'), { global: true });
  const emit = listeners.get('session/event');
  const session = { id: 'ses-live-1', header: { id: 'ses-live-1', cwd: '/tmp/live' } };
  emit(session, { type: 'tool/call', seq: 0, data: { callId: 'live-1', name: 'bash', arguments: '{"command":"go test ./..."}' } });
  emit(session, { type: 'tool/result', seq: 1, data: { message: { toolCallId: 'live-1', isError: false, content: 'PASS' } } });
  for (let i = 0; i < 20 && executions.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(executions[0]?.command, 'go test ./...');
  for (const dispose of effects) dispose();
  assert.equal(disposedCount, 2);

  const failing = createPassiveObserver(createMockCtx(), { onExecution() { throw new Error('sink boom'); } });
  assert.doesNotThrow(() => pair(failing, session, 'boom-1', 'npm test', 'failed\n[exit code: 1]', { isError: true }));
  await failing.flush();
});

test('evidence: exit-code protocol (M0 [exit code: N]), abort, masking and pure pairing', () => {
  assert.deepEqual(parseShellOutputStatus('[stderr]\nnpm ERR!\n[exit code: 1]', false, 'npm test'), { status: 'failed', exitCode: 1 });
  assert.deepEqual(parseShellOutputStatus('Error: tool call aborted', true, 'npm test'), { status: 'failed', exitCode: null });
  assert.equal(parseShellOutputStatus('ok\n[exit code: 0]', false, 'npm test || true').status, 'masked');
  assert.equal(parseShellOutputStatus('ok\n[exit code: 0]', false, 'npm test; echo done').status, 'masked');
  assert.equal(parseShellOutputStatus('ok\n[exit code: 0]', false, 'set -o pipefail; npm test | tee out.log').status, 'passed');
  assert.equal(runnerSignature('npm run test -- --watch=false'), 'npm run test');
  assert.equal(runnerSignature('node --test test/a.test.mjs'), 'node --test');

  const events = [
    { type: 'tool/call', seq: 1, data: { callId: 'a', name: 'bash', arguments: '{"command":"npm test"}' } },
    { type: 'assistant/delta', seq: 2, data: {} },
    { type: 'tool/result', seq: 3, data: { message: { toolCallId: 'a', isError: false, content: 'x\n[exit code: 2]' } } },
    { type: 'tool/result', seq: 4, data: { message: { toolCallId: 'orphan', isError: false, content: '' } } },
  ];
  const pairs = extractShellPairs(events);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].status, 'failed');
  assert.equal(pairs[0].exitCode, 2);
  assert.deepEqual(extractShellPairs(undefined), []);
});
