import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isInterestingShellCommand,
  isPureInspectionCommand,
} from '../src/observer.js';
import { extractShellPairs, parseShellOutputStatus, runnerSignature } from '../src/evidence.js';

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
  // 0.2.2: an explicit `; echo …$?…` whose printed number is the output's last line reports
  // the test's own exit code, so it is read (not masked) — both ways.
  // 0.2.4: dsh-tool-bash appends `[exit code: N]` only when N is not 0 (render.ts), so a last
  // `[exit code: 0]` is the echo's own line, never the host's (AC-08 real output, fix2).
  assert.deepEqual(parseShellOutputStatus('✖ cart total\n[exit code: 1]', false, masked), { status: 'failed', exitCode: 1 });
  assert.deepEqual(parseShellOutputStatus('✔ cart total\n[exit code: 0]', false, masked), { status: 'passed', exitCode: 0 });
  // The command's own look-alike printed mid-output does not count; the echo's last line does.
  assert.deepEqual(parseShellOutputStatus('[exit code: 1]\n✔ cart total\n[exit code: 0]', false, masked), { status: 'passed', exitCode: 0 });
  assert.deepEqual(parseShellOutputStatus('[exit code: 0]\n✔ cart total', false, masked), { status: 'masked', exitCode: null });
  // A non-zero host marker after the echo: the echo above it is read.
  assert.deepEqual(parseShellOutputStatus('✖ cart total\n[exit code: 1]\n[exit code: 2]', false, masked), { status: 'failed', exitCode: 2 });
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

const AC08 = JSON.parse(readFileSync(new URL('./fixtures/exit-echo-ac08.json', import.meta.url), 'utf8')).cases;

test('0.2.4: echoed exit codes in real AC-08 tool results ([stderr] section, PIPESTATUS look-alike, cut output)', () => {
  assert.ok(AC08.length >= 10);
  for (const c of AC08) {
    assert.deepEqual(parseShellOutputStatus(c.output, false, c.command), c.expect, `${c.name} (${c.source})`);
  }
});

test('0.2.4: the echo is read only at the end of the stdout section', () => {
  const p = parseShellOutputStatus;
  const v = AC08.find((c) => c.recorded === 'complete' && c.command === 'npm test; echo "EXIT: $?"');
  const failing = v.output.replace('ℹ pass 1\nℹ fail 0', 'ℹ pass 0\nℹ fail 1').replace('EXIT: 0', 'EXIT: 1');
  assert.deepEqual(p(failing, false, v.command), { status: 'failed', exitCode: 1 });
  // npm's own failure lines in the stderr section contradict an echoed 0.
  assert.deepEqual(p(`${v.output}npm error Lifecycle script \`test\` failed\n`, false, v.command), { status: 'masked', exitCode: null });
  // Guard: a real npm test failure, echo 1, npm error lines → failed.
  assert.deepEqual(p(`${failing}npm error code 1\n`, false, v.command), { status: 'failed', exitCode: 1 });
  // A look-alike in the stderr section is never the echo: the stdout section must end with it.
  const fakeInStderr = v.output.replace('EXIT: 0\n[stderr]\n', '[stderr]\nEXIT: 0\n').replace(/\n$/, '\nEXIT: 0\n');
  assert.deepEqual(p(fakeInStderr, false, v.command), { status: 'masked', exitCode: null });
  // A second `[stderr]` line makes the split unclear: nothing is read.
  assert.deepEqual(p(v.output.replace('ℹ tests 1', '[stderr]\nℹ tests 1'), false, v.command), { status: 'masked', exitCode: null });
  // Unredacted host notices (raw paths) are dropped the same way as redacted ones.
  const fix3 = AC08.find((c) => c.name.startsWith('fix3 fail'));
  const raw = fix3.output
    .replace('[output truncated; full output: [temp path]]', '[output truncated; full output: /var/folders/ab/T/dsh-shell-1/stdout.log]')
    .replace('stored at: [host temp file])', 'stored at: /var/folders/ab/T/dsh-spill/bash.txt. Read it with the read tool.)');
  assert.deepEqual(p(raw, false, fix3.command), { status: 'failed', exitCode: 1 });
  // A spilled result whose gap may have taken the `[stderr]` line: an echoed 0 is not read,
  // a non-zero one is; with the separator kept, the stdout end is read as usual.
  const spilledPass = fix3.output.replace('EXIT: 1', 'EXIT: 0');
  assert.deepEqual(p(spilledPass, false, fix3.command), { status: 'masked', exitCode: null });
  const neg = AC08.find((c) => c.name.startsWith('negative'));
  const withSeparator = neg.output.replace('ℹ fail 1', 'ℹ fail 1\n[stderr]');
  assert.deepEqual(p(withSeparator, false, neg.command), { status: 'masked', exitCode: null });
  assert.deepEqual(p(withSeparator.replace('ℹ fail 1\n[stderr]', 'ℹ fail 1\nEXIT: 1\n[stderr]'), false, neg.command), { status: 'failed', exitCode: 1 });
  // `|| true`, a masking pipeline and other expansions stay masked with the real shape.
  assert.deepEqual(p(v.output, false, 'npm test || true; echo "EXIT: $?"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p(v.output, false, 'npm test | tail -5; echo "EXIT: $?"'), { status: 'masked', exitCode: null });
  assert.deepEqual(p(v.output, false, 'npm test; rc=$?; echo "EXIT: $rc"'), { status: 'masked', exitCode: null });
});

test('a trailing echo recovers the indexed Bash or Zsh pipeline exit code', () => {
  const cases = [
    ['npm test 2>&1 | tail -60; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=1\n[exit code: 0]', 1, 'npm test 2>&1'],
    ['npm test 2>&1 | tail -60; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=0\n[exit code: 0]', 0, 'npm test 2>&1'],
    ['npm test 2>&1 | tail -60; echo "EXIT_CODE=${PIPESTATUS[0]}"', 'EXIT_CODE=1', 1, 'npm test 2>&1'],
    ['npm test | tail; echo EXIT_CODE=${PIPESTATUS[0]}', 'earlier [exit code: 2]\nEXIT_CODE=0', 0, 'npm test'],
    // 0.2.4: the host prints no `[exit code: 0]` (dsh-tool-bash render.ts), so in this shape the
    // last line is the echo (AC-08 fix2); 0.2.2 read it as a host marker and used the line above.
    ['npm test | tail; echo "[exit code: ${PIPESTATUS[0]}]"', '[exit code: 1]', 1, 'npm test'],
    ['npm test | tail; echo "[exit code: ${PIPESTATUS[0]}]"', '[exit code: 0]', 0, 'npm test'],
    ['npm test | tail; echo "[exit code: ${PIPESTATUS[0]}]"', '[exit code: 1]\n[exit code: 0]', 0, 'npm test'],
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

test('2025-2026 toolchains, modern wrappers, and read-only inspection subcommands', () => {
  const interesting = [
    // Python
    'ty check',
    'ty check src/',
    'python -m ty check',
    'pyrefly check',
    'pyrefly check src/',
    'pyrefly',
    'python3 -m pyrefly check',
    // JS/TS
    'tsgo',
    'tsgo --noEmit',
    'tsgolint',
    'oxfmt --check .',
    'oxfmt -c src/',
    'dprint check',
    'dprint check --config dprint.json',
    'knip',
    'npm run knip',
    // Modern wrappers
    'uvx ruff check .',
    'uvx --from ruff ruff check .',
    'uvx ty check',
    'mise exec -- pytest -q',
    'mise exec python@3.12 -- pytest',
    'mise run pytest -q',
    'pixi run pytest',
    'pixi run -e dev ruff check .',
    // Go / Infra / CI
    'gotestsum ./...',
    'actionlint',
    'tflint',
    'terraform validate',
    'terraform -chdir=infra validate',
    'helm lint ./charts/app',
    'buf lint',
    'sqlfluff lint sql/',
  ];
  for (const cmd of interesting) {
    assert.equal(isInterestingShellCommand(cmd), true, `expected interesting: ${cmd}`);
  }

  const nonInteresting = [
    'oxfmt --write .',
    'oxfmt src/',
    'dprint fmt',
    'ty --version',
    'ty server',
    'pyrefly --version',
    'pyrefly init',
    'terraform plan',
    'helm template ./charts/app',
    'sqlfluff fix sql/',
  ];
  for (const cmd of nonInteresting) {
    assert.equal(isInterestingShellCommand(cmd), false, `expected non-interesting: ${cmd}`);
  }

  // Wrapper runner signatures unwrap cleanly
  assert.equal(runnerSigOf('uvx ruff check .'), 'ruff');
  assert.equal(runnerSigOf('mise exec -- pytest -q'), 'pytest');
  assert.equal(runnerSigOf('mise exec python@3.12 -- pytest -q'), 'pytest');
  assert.equal(runnerSigOf('mise run pytest -q'), 'pytest');
  assert.equal(runnerSigOf('pixi run pytest -q'), 'pytest');

  // Read-only inspection subcommands -> isPureInspectionCommand === true
  const pureProbes = [
    'npm view react version',
    'npm info vitest',
    'npm show @scope/pkg',
    'npm ls --depth=0',
    'pnpm list',
    'yarn list --depth=0',
    'bun pm ls',
    'npm whoami',
    'npm config get registry',
    'npm search vitest',
    'npm outdated',
    'npm pack --dry-run',
    'pnpm pack --dry-run',
    'pip list',
    'pip3 show requests',
    'pip freeze',
    'uv pip list',
    'uv pip show ruff',
    'uv pip freeze',
    'docker ps -a',
    'docker images',
    'docker logs web-1',
    'docker inspect web-1',
    'kubectl get pods -n default',
    'kubectl describe pod web-1',
    'kubectl logs web-1',
    'cargo metadata --no-deps',
    'cargo tree',
    'go list ./...',
    'go env GOPATH',
    'go version',
  ];
  for (const cmd of pureProbes) {
    assert.equal(isPureInspectionCommand(cmd), true, `expected pure inspection: ${cmd}`);
  }

  // Verification & mutating commands must NEVER be treated as pure inspection
  const nonProbes = [
    'npm test',
    'npm run test',
    'npm pack',
    'npm publish',
    'pnpm test',
    'yarn build',
    'bun test',
    'pip install ruff',
    'uv pip install ruff',
    'docker build .',
    'kubectl apply -f deploy.yaml',
    'cargo test',
    'cargo check',
    'cargo build',
    'go test ./...',
    'go build ./...',
    'go vet ./...',
  ];
  for (const cmd of nonProbes) {
    assert.equal(isPureInspectionCommand(cmd), false, `must NOT be pure inspection: ${cmd}`);
  }
});
