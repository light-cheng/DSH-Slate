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

// ---------------------------------------------------------------------------
// M2: counts recognition and the synchronous live-track pairer (SPEC §2.8)
// ---------------------------------------------------------------------------
import { parseTestCounts } from '../src/evidence.js';
import { classifyExecution, createShellPairer, isAbortedToolResult, runnerSigOf } from '../src/observer.js';

test('parseTestCounts recognises common runner tallies, else null', () => {
  const cases = [
    ['55/55 passed', { passed: 55, total: 55 }],
    ['12 / 14 tests passed', { passed: 12, total: 14 }],
    ['Tests:       1 failed, 54 passed, 55 total', { passed: 54, total: 55 }],
    ['Tests: 9 passed, 9 total', { passed: 9, total: 9 }],
    [' Tests  2 failed | 40 passed (42)', { passed: 40, total: 42 }],
    ['ℹ tests 56\nℹ pass 55\nℹ fail 1', { passed: 55, total: 56 }],
    ['# tests 3\n# pass 3\n# fail 0', { passed: 3, total: 3 }],
    ['  14 passing (2s)\n  2 failing', { passed: 14, total: 16 }],
    ['==== 2 failed, 30 passed in 1.2s ====', { passed: 30, total: 32 }],
    ['======= 7 passed in 0.5s =======', { passed: 7, total: 7 }],
  ];
  for (const [text, expected] of cases) assert.deepEqual(parseTestCounts(text), expected, text);
  for (const text of ['', 'build ok', 'passed the salt', '[exit code: 0]']) assert.equal(parseTestCounts(text), null, text);
});

test('createShellPairer: M0 result shapes, LRU 200, session cleanup, evidence verdicts', () => {
  const pairer = createShellPairer();
  const call = (id, command) => ({ callId: id, name: 'bash', arguments: JSON.stringify({ command }) });
  const result = (id, text, isError = false) => ({ message: { toolCallId: id, source: { kind: 'tool', callId: id }, content: [{ type: 'text', text }], isError } });

  assert.equal(pairer.onCall('s', call('a', 'npm test')), true);
  const failed = pairer.onResult('s', result('a', '[stderr]\nnpm ERR! Test failed\n[exit code: 1]'));
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.evidence, true);
  assert.equal(failed.interesting, true);
  assert.equal(pairer.onResult('s', result('a', 'again')), null, 'one result per call');

  pairer.onCall('s', call('b', 'npm test'));
  const aborted = pairer.onResult('s', result('b', 'Error: tool call aborted', true));
  assert.equal(aborted.evidence, false);
  assert.equal(isAbortedToolResult('Error: tool call aborted', true), true);
  assert.equal(isAbortedToolResult('Error: tool call aborted', false), false);

  assert.equal(pairer.onCall('s', { callId: 'x', name: 'read', arguments: '{}' }), false, 'non-shell tools are not tracked');
  for (let i = 0; i < 250; i += 1) pairer.onCall('s', call(`c${i}`, 'npm test'));
  assert.equal(pairer.size(), 200);
  pairer.onCall('t', call('z', 'npm test'));
  pairer.dropSession('s');
  assert.equal(pairer.size(), 1);

  assert.equal(classifyExecution('npm test', { status: 'masked' }), null);
  assert.equal(classifyExecution('npm test', { status: 'running' }), null);
  assert.equal(classifyExecution('ls nope', { status: 'failed' }), null);
  assert.equal(classifyExecution('ls', { status: 'passed' }), null);
  assert.deepEqual(classifyExecution('npm publish', { status: 'failed' }), { interesting: false });
});

test('M5: the host marker is the last [exit code: N]; an echoed look-alike cannot fake a failure', () => {
  const masked = 'npm test 2>&1; echo "[exit code: $?]"';
  // The command prints its own marker first; dsh-tool-bash appends the real one last.
  // 0.2.2: an explicit `; echo …$?…` whose printed number is the output's last line reports
  // the test's own exit code, so it is read (not masked) — both ways.
  assert.deepEqual(parseShellOutputStatus('✖ cart total\n[exit code: 1]\n[exit code: 0]', false, masked), { status: 'failed', exitCode: 1 });
  assert.deepEqual(parseShellOutputStatus('✔ cart total\n[exit code: 0]\n[exit code: 0]', false, masked), { status: 'passed', exitCode: 0 });
  // A look-alike that is not the echo's line (printed mid-output) does not count.
  assert.deepEqual(parseShellOutputStatus('[exit code: 1]\n✔ cart total\n[exit code: 0]', false, masked), { status: 'masked', exitCode: null });
  // Plain commands are unchanged.
  assert.deepEqual(parseShellOutputStatus('✖ cart total\n[exit code: 1]', false, 'npm test'), { status: 'failed', exitCode: 1 });
  assert.deepEqual(parseShellOutputStatus('✔ ok\n[exit code: 0]', false, 'npm test'), { status: 'passed', exitCode: 0 });
  // A real non-zero exit still counts even if an earlier line printed a zero marker.
  assert.deepEqual(parseShellOutputStatus('note: [exit code: 0] seen in a log\n✖ fail\n[exit code: 2]', false, 'npm test'), { status: 'failed', exitCode: 2 });
});

test('0.2.2: `; echo …$?…` forms report the previous command\'s exit code', () => {
  const p = (out, cmd) => parseShellOutputStatus(`${out}\n[exit code: 0]`, false, cmd);
  assert.deepEqual(p('✖ cart\n[exit: 1]', 'npm test; echo "[exit: $?]"'), { status: 'failed', exitCode: 1 });
  assert.deepEqual(p('✔ cart\n[exit: 0]', 'npm test; echo "[exit: $?]"'), { status: 'passed', exitCode: 0 });
  assert.deepEqual(p('FAIL\nexit=2', 'pytest -q 2>&1; echo exit=$?'), { status: 'failed', exitCode: 2 });
  assert.deepEqual(p('ok\nEXIT: 0', 'cargo test; echo "EXIT: $?"'), { status: 'passed', exitCode: 0 });
  assert.deepEqual(p('ok\nEXIT: 0', 'cargo test;echo "EXIT:" $?;'), { status: 'passed', exitCode: 0 }, 'unquoted words, trailing ;');
  assert.deepEqual(p('x\n1', 'npm test\necho $?'), { status: 'failed', exitCode: 1 }, 'bare $? on its own line');
  // Without the host marker (older output) the same reading applies.
  assert.deepEqual(parseShellOutputStatus('✖\n[exit: 1]', false, 'npm test; echo "[exit: $?]"'), { status: 'failed', exitCode: 1 });
  // Still masked: last line is not what the echo printed, the echo is not the last statement,
  // the rest of the command masks its own code, single quotes, other expansions, `&&` chains.
  assert.deepEqual(p('[exit: 1]\nmore', 'npm test; echo "[exit: $?]"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('[exit: 1]', 'npm test; echo "[exit: $?]"; echo done'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('[exit: 0]', 'npm test; npm run lint; echo "[exit: $?]"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('[exit: 0]', 'npm test | tail -5; echo "[exit: $?]"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('[exit: $?]', "npm test; echo '[exit: $?]'"), { status: 'masked', exitCode: null });
  assert.deepEqual(p('ab 1', 'npm test; echo "$X $?"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('', 'npm test; echo "[exit: $?]"'), { status: 'masked', exitCode: null });
  // A plain command keeps its usual reading; a non-zero host marker still wins.
  assert.deepEqual(parseShellOutputStatus('[exit: 0]\n[exit code: 3]', false, 'npm test; echo "[exit: $?]"'), { status: 'failed', exitCode: 3 });
});

test('0.2.4: an echoed exit code is read when npm stderr lines follow it (AC-08)', () => {
  const p = parseShellOutputStatus;
  // Shape of the AC-08 live output: stdout, the echo, then npm's stderr notices.
  const run = (body, code) => `\n> demo@1.0.0 test\n> node --test\n\n${body}\n${code}\nnpm notice run test\nnpm notice run node --test`;
  for (const [cmd, echo] of [
    ['npm test; echo "EXIT: $?"', (n) => `EXIT: ${n}`],
    ['npm test; echo "[exit: $?]"', (n) => `[exit: ${n}]`],
    ['npm test 2>&1; echo "[exit: $?]"', (n) => `[exit: ${n}]`],
    ['npm test; echo exit=$?', (n) => `exit=${n}`],
  ]) {
    assert.deepEqual(p(run('ℹ pass 1\nℹ fail 0', echo(0)), false, cmd), { status: 'passed', exitCode: 0 }, cmd);
    assert.deepEqual(p(`${run('ℹ pass 1\nℹ fail 0', echo(0))}\n[exit code: 0]`, false, cmd), { status: 'passed', exitCode: 0 }, `${cmd} + host marker`);
    assert.deepEqual(p(`${run('✖ cart total\nℹ fail 1', echo(1))}\n[exit code: 0]`, false, cmd), { status: 'failed', exitCode: 1 }, `${cmd} failing`);
  }
  // Guard: a real failure with npm's error lines after the echo stays failed.
  const npmFail = '✖ cart total\n[exit: 1]\nnpm error Lifecycle script `test` failed with error:\nnpm error code 1\nnpm ERR! Test failed.\n[exit code: 0]';
  assert.deepEqual(p(npmFail, false, 'npm test; echo "[exit: $?]"'), { status: 'failed', exitCode: 1 });
  // An echoed 0 followed by `npm error` lines is contradictory: not a pass.
  assert.deepEqual(p('ok\n[exit: 0]\nnpm error code 1\n[exit code: 0]', false, 'npm test; echo "[exit: $?]"'), { status: 'masked', exitCode: null });
  // npm warnings and the npm 7+ / npm 6 update notices are skipped too.
  const update7 = 'npm warn deprecated foo@1\nnpm notice\nnpm notice New major version of npm available! 10.8.2 -> 11.0.0\nnpm notice Changelog: https://github.com/npm/cli/releases/tag/v11.0.0\nnpm notice To update run: npm install -g npm@11.0.0\nnpm notice';
  assert.deepEqual(p(`ok\nEXIT: 0\n${update7}\n[exit code: 0]`, false, 'npm test; echo "EXIT: $?"'), { status: 'passed', exitCode: 0 });
  const update6 = '╭────────────────────────────────╮\n│                                │\n│ Update available 6.14.4 → 6.14.18 │\n│ Run npm i -g npm to update     │\n│                                │\n╰────────────────────────────────╯';
  assert.deepEqual(p(`ok\nEXIT: 0\n${update6}`, false, 'npm test; echo "EXIT: $?"'), { status: 'passed', exitCode: 0 });
  // Pipeline echoes get the same treatment; the M5 "last host marker" reading is unchanged.
  assert.deepEqual(
    p('ok\nEXIT_CODE=0\nnpm notice run test\n[exit code: 0]', false, 'npm test | tail -20; echo "EXIT_CODE=${PIPESTATUS[0]}"'),
    { status: 'passed', exitCode: 0, reportedCommand: 'npm test' }
  );
});

test('0.2.4: a look-alike echo in the command\'s own log never reads as a pass', () => {
  const p = parseShellOutputStatus;
  const cmd = 'npm test; echo "EXIT: $?"';
  // Output cut short before the real echo: the log's own `EXIT: 0` is not the last line.
  assert.deepEqual(p('step EXIT: 0\nEXIT: 0\n✖ cart total\n[exit code: 0]', false, cmd), { status: 'masked', exitCode: null });
  assert.deepEqual(p('EXIT: 0\nrunning suite 2…\nnpm notice run test\n[exit code: 0]', false, cmd), { status: 'masked', exitCode: null });
  // A non-npm line after the echo (anything not npm's stderr) blocks the reading.
  assert.deepEqual(p('EXIT: 0\nnpm noticed nothing\n[exit code: 0]', false, cmd), { status: 'masked', exitCode: null });
  assert.deepEqual(p('EXIT: 0\n│ some table │\n[exit code: 0]', false, cmd), { status: 'masked', exitCode: null });
  assert.deepEqual(p('EXIT: 0\nnpm notice run test', false, cmd), { status: 'passed', exitCode: 0 });
  // Only npm lines left: no echo to read.
  assert.deepEqual(p('npm notice run test\n[exit code: 0]', false, cmd), { status: 'masked', exitCode: null });
  // `|| true` and a masking pipeline stay masked even with npm lines after the echo.
  assert.deepEqual(p('EXIT: 0\nnpm notice run test', false, 'npm test || true; echo "EXIT: $?"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('[exit: 0]\nnpm notice run test', false, 'npm test | tail -5; echo "[exit: $?]"'), { status: 'masked', exitCode: null });
  // Echoes that reference anything other than `$?` / PIPESTATUS are not read.
  assert.deepEqual(p('EXIT: 0 x\nnpm notice run test', false, 'npm test; echo "EXIT: $? $X"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p('EXIT: 0\nnpm notice run test', false, 'npm test; rc=$?; echo "EXIT: $rc"'), { status: 'masked', exitCode: null });
});

test('a trailing echo recovers the indexed Bash or Zsh pipeline exit code', () => {
  const cases = [
    ['npm test 2>&1 | tail -60; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=1\n[exit code: 0]', 1, 'npm test 2>&1'],
    ['npm test 2>&1 | tail -60; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=0\n[exit code: 0]', 0, 'npm test 2>&1'],
    ['npm test 2>&1 | tail -60; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=1', 1, 'npm test 2>&1'],
    ['npm test | tail; echo EXIT_CODE=${PIPESTATUS[0]}', 'earlier [exit code: 2]\nEXIT_CODE=0', 0, 'npm test'],
    ['npm test | tail; echo "[exit code: ${PIPESTATUS[0]}]"', '[exit code: 1]\n[exit code: 0]', 1, 'npm test'],
    ['npm test | tail; echo EXIT_CODE=${PIPESTATUS[1]}', 'EXIT_CODE=0', 0, 'tail'],
    ['npm test |& tail\necho EXIT_CODE=$pipestatus[1]', 'EXIT_CODE=1', 1, 'npm test'],
    ['npm test | tail | cat; echo "EXIT_CODE=${pipestatus[2]}"', 'EXIT_CODE=0', 0, 'tail'],
    ['npm run lint; npm test | tail; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=1', 1, 'npm test'],
    ['npm test | (tail || true); echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=1', 1, 'npm test'],
    ['set -e -o pipefail; npm test | tail; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=0', 0, 'npm test'],
  ];
  for (const [command, output, exitCode, reportedCommand] of cases) {
    assert.deepEqual(parseShellOutputStatus(`log\n${output}`, false, command), {
      status: exitCode === 0 ? 'passed' : 'failed',
      exitCode,
      reportedCommand,
    }, command);
  }
});

test('a pipeline status echo must report one unmasked segment of the preceding pipeline', () => {
  const commands = [
    'npm test || true | tail; echo EXIT_CODE=${PIPESTATUS[0]}',
    '(npm test || true) | tail; echo EXIT_CODE=${PIPESTATUS[0]}',
    'npm test | tail; echo EXIT_CODE=${PIPESTATUS[2]}',
    'npm test | tail; echo EXIT_CODE=$pipestatus[0]',
    "npm test | tail; echo 'EXIT_CODE=${PIPESTATUS[0]}'",
    'npm test | tail; echo "EXIT_CODE=${PIPESTATUS[0]} $EXTRA"',
    'npm test | tail; echo "EXIT_CODE=${PIPESTATUS[0]} $?"',
    'npm test | tail; echo "EXIT_CODE=\\${PIPESTATUS[0]}"',
    'npm test | tail; echo EXIT_CODE=${PIPESTATUS[0]}; echo done',
    'npm test | tail; cd .; echo EXIT_CODE=${PIPESTATUS[0]}',
    'npm test | tail; echo done && echo EXIT_CODE=${PIPESTATUS[0]}',
    'npm test | tail; (echo ok; echo EXIT_CODE=${PIPESTATUS[0]})',
  ];
  for (const command of commands) {
    assert.deepEqual(parseShellOutputStatus('EXIT_CODE=1\n[exit code: 0]', false, command), {
      status: 'masked', exitCode: null,
    }, command);
  }
  const command = 'npm test | tail; echo EXIT_CODE=${PIPESTATUS[0]}';
  assert.deepEqual(parseShellOutputStatus('EXIT_CODE=1\nmore\n[exit code: 0]', false, command), {
    status: 'masked', exitCode: null,
  });
  assert.deepEqual(parseShellOutputStatus('EXIT_CODE=0\n[exit code: 3]', false, command), {
    status: 'failed', exitCode: 3,
  });
});

test('pipeline evidence and runner signatures use the segment reported by the echo', () => {
  const pairer = createShellPairer();
  const run = (index, code) => {
    const command = `npm run lint; npm test 2>&1 | tail -60; echo "EXIT_CODE=\${PIPESTATUS[${index}]}"`;
    const call = { callId: 'a', name: 'bash', arguments: JSON.stringify({ command }) };
    const result = { message: { toolCallId: 'a', content: `EXIT_CODE=${code}\n[exit code: 0]` } };
    pairer.onCall('s', call);
    const execution = pairer.onResult('s', result);
    const [replayed] = extractShellPairs([{ type: 'tool/call', data: call }, { type: 'tool/result', data: result }]);
    assert.equal(replayed.command, execution.command);
    assert.equal(replayed.status, execution.status);
    return execution;
  };

  const failed = run(0, 1);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.evidence, true);
  assert.equal(failed.tier, 'A');
  assert.equal(failed.command, 'npm test 2>&1');
  assert.equal(runnerSigOf(failed.command), 'npm test');

  const passed = run(0, 0);
  assert.equal(passed.status, 'passed');
  assert.equal(passed.evidence, true);
  assert.equal(runnerSigOf(passed.command), 'npm test');

  const tail = run(1, 0);
  assert.equal(tail.command, 'tail -60');
  assert.equal(tail.evidence, false);
});

test('PIPESTATUS echo missing from cut-short output keeps the pipefail result', async () => {
  const { parseShellOutputStatus } = await import('../src/evidence.js');
  const cmd = 'set -e -o pipefail; npm test | tail; echo "EXIT_CODE=${PIPESTATUS[0]}"';
  assert.deepEqual(parseShellOutputStatus('ok\n[exit code: 0]', false, cmd), { status: 'passed', exitCode: 0 });
  assert.deepEqual(parseShellOutputStatus('ok\n[exit code: 0]', false, 'npm test | tail; echo "EXIT_CODE=${PIPESTATUS[0]}"'), { status: 'masked', exitCode: null });
});
