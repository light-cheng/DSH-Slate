// 0.2.2 failing-fix (SPEC §2.7.3 rules 2 and 8, AC-08): a model's deliberate or exploratory
// command failure must not read as `failing` / "反复重试", and a real test failure must not be
// missed. Started as the diagnosis repro (claude/failing-diag, 15 of 27 red).
// Tags: [P1] runner extraction, [P2] verification tiers and probes, [P3] ends done on its own,
// [D4] restored prefix-keyed reminders lapse, [GUARD] must stay green (no missed real failures).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyExecution,
  isInterestingShellCommand,
  isPrefixRunnerKey,
  isPureInspectionCommand,
  primaryCommandOf,
  runnerSigOf,
  shellCheckTier,
} from '../src/observer.js';
import { turnIsFailing } from '../src/state-machine.js';
import { remindHost } from './helpers/remind-host.mjs';

const sig = (c) => runnerSigOf(c);
const FAILED = { status: 'failed' };
const loops = (h) => h.log().filter((e) => e.kind === 'loop');

async function turn(h, s, actions = [], { user } = {}) {
  s.turnStart();
  if (user) s.user(user);
  await s.step();
  for (const act of actions) {
    await act();
    h.advance(1000);
    await s.step();
  }
  s.turnEnd();
}

// ---------------------------------------------------------------- [P1] runner extraction

test('[P1] cd "C:/…" && npm test → runner is `npm test`, not `cd`', () => {
  assert.equal(sig('cd "C:/Users/S/Documents/Coding/Detector" && npm test'), 'npm test');
});

test('[P1] pushd x && pytest → runner is `pytest`', () => {
  assert.equal(sig('pushd x && pytest'), 'pytest');
});

test('[P1][GUARD] FOO=1 npm test → runner is `npm test`', () => {
  assert.equal(sig('FOO=1 npm test'), 'npm test');
});

test('[P1] PowerShell $env:CI="1"; npm test → runner is `npm test`', () => {
  assert.equal(sig('$env:CI="1"; npm test'), 'npm test');
});

test('[P1] cmd set FOO=1 && npm test → runner is `npm test`', () => {
  assert.equal(sig('set FOO=1 && npm test'), 'npm test');
});

test('[P1] Set-Location "C:\\a b"; npm test → runner is `npm test`', () => {
  assert.equal(sig('Set-Location "C:\\a b"; npm test'), 'npm test');
});

test('[P1] a quoted Windows path ending in a backslash does not swallow the rest of the line', () => {
  // `\"` is read as an escaped quote, so `&& npm test` stays inside the "string": a real test
  // failure behind it is missed (missed report, the opposite direction).
  assert.equal(isInterestingShellCommand('cd "C:\\proj\\" && npm test'), true);
});

// ---------------------------------------------------------------- [P2] verification-only

test('[P2][GUARD] cd "C:\\a b" ; Move-Item … failing is not a check', () => {
  assert.notEqual(classifyExecution('cd "C:\\a b" ; Move-Item a b', FAILED)?.interesting, true);
});

for (const c of [
  'Move-Item -Path old -Destination new -ErrorAction Stop',
  'Rename-Item "C:\\Users\\S\\Detector" Detector2',
  'Remove-Item -Recurse -Force C:\\tmp\\x -ErrorAction Stop',
  'mv old new',
]) {
  test(`[P2][GUARD] failing \`${c}\` is not a check`, () => {
    assert.notEqual(classifyExecution(c, FAILED)?.interesting, true);
  });
}

test('[P2][GUARD] ls missing-dir (deliberate probe) leaves no evidence', () => {
  assert.equal(classifyExecution('ls missing-dir', FAILED), null);
});

for (const c of ['Test-Path "C:/Users/S/Detector"', 'Get-ChildItem C:\\nope', 'Get-Item C:\\nope', 'dir C:\\nope', 'stat nope', 'git rev-parse --show-toplevel']) {
  test(`[P2] path probe \`${c}\` is pure inspection (failure leaves no evidence)`, () => {
    assert.equal(isPureInspectionCommand(c), true);
  });
}

// ---------------------------------------------------------------- end to end (engine)

test('[P1] user case: `cd "C:/…" && <ad-hoc check script>` fails twice → no loop reminder named `cd`', async () => {
  const h = await remindHost({ settings: { remindLoopThreshold: 2 } });
  try {
    const s = h.session('s-win');
    await turn(h, s, [
      () => s.bash('cd "C:/Users/S/Documents/Coding/Detector" && python check_backup.py old', 1),
      () => s.bash('cd "C:/Users/S/Documents/Coding/Detector" && python check_backup.py backup', 1),
    ], { user: '重命名项目目录并迁移会话' });
    // Today: summary "cd 换了参数仍失败 2 次", injected text "反复重试：`cd` 已经失败 2 次…" (= 7.png).
    const named = loops(h).filter((e) => /^cd\b/.test(e.summary || ''));
    assert.equal(named.length, 0, `loop entries: ${JSON.stringify(loops(h).map((e) => e.summary))}`);
  } finally {
    await h.close();
  }
});

test('[P1] cd-prefixed different commands are different runners: `cd X && npm test` fail + `cd X && npm run lint` pass → still failing', async () => {
  // Today both are runner `cd`, so the lint pass "covers" the test failure → done (missed report).
  const h = await remindHost();
  try {
    const s = h.session('s-a');
    await turn(h, s, [
      () => s.bash('cd "C:/p" && npm test', 1),
      () => s.bash('cd "C:/p" && npm run lint', 0),
    ], { user: 'x' });
    assert.equal(s.rec.state, 'failing');
  } finally {
    await h.close();
  }
});

test('[P1] cd-prefixed different commands are not one runner for loop: npm test ×1 + npm run lint ×1 failing → no loop', async () => {
  const h = await remindHost({ settings: { remindLoopThreshold: 2 } });
  try {
    const s = h.session('s-b');
    await turn(h, s, [
      () => s.bash('cd "C:/p" && npm test', 1),
      () => s.bash('cd "C:/p" && npm run lint', 1),
    ], { user: 'x' });
    assert.equal(loops(h).length, 0);
  } finally {
    await h.close();
  }
});

test('[P2][P3][GUARD] mv fails → retried with other args succeeds → turn ends normally → done, no loop', async () => {
  const h = await remindHost({ settings: { remindLoopThreshold: 2 } });
  try {
    const s = h.session('s-mv');
    await turn(h, s, [
      () => s.bash('cd "C:/Users/S/Coding" && Move-Item Detector Detector-v2 -ErrorAction Stop', 1),
      () => s.bash('cd "C:/Users/S/Coding" && Rename-Item Detector Detector-v2', 1),
      () => s.bash('cd "C:/Users/S/Coding" && mv Detector Detector-v2', 0),
    ], { user: 'rename' });
    assert.equal(s.rec.state, 'done');
    assert.equal(loops(h).length, 0);
  } finally {
    await h.close();
  }
});

test('[P2][P3] deliberate check that fails (expects "gone"), model goes on and ends normally → done', async () => {
  // Depends on decision D1 (are ad-hoc *check*/*verify* scripts "verification"?).
  const h = await remindHost();
  try {
    const s = h.session('s-probe');
    await turn(h, s, [
      () => s.bash('cd "C:/Users/S/Coding" && node scripts/verify-old-path-gone.js', 1, 'old path still exists'),
      () => s.bash('cd "C:/Users/S/Coding" && Remove-Item -Recurse Detector-old', 0),
    ], { user: 'migrate' });
    assert.equal(s.rec.state, 'done');
  } finally {
    await h.close();
  }
});

test('[GUARD] a real `npm test` failing twice with changed args → loop (`npm test`) and failing', async () => {
  const h = await remindHost({ settings: { remindLoopThreshold: 2 } });
  try {
    const s = h.session('s-real');
    await turn(h, s, [
      () => s.bash('npm test -- --grep a', 1),
      () => s.bash('npm test -- --grep b', 1),
    ], { user: 'fix' });
    assert.equal(s.rec.state, 'failing');
    const l = loops(h);
    assert.equal(l.length, 1);
    assert.match(JSON.stringify(l[0]), /npm test/);
  } finally {
    await h.close();
  }
});

test('[P1][GUARD] a real `cd "C:/…" && npm test` failing twice with changed args → loop names `npm test` and failing', async () => {
  const h = await remindHost({ settings: { remindLoopThreshold: 2 } });
  try {
    const s = h.session('s-real-cd');
    await turn(h, s, [
      () => s.bash('cd "C:/p" && npm test -- --grep a', 1),
      () => s.bash('cd "C:/p" && npm test -- --grep b', 1),
    ], { user: 'fix' });
    assert.equal(s.rec.state, 'failing');
    const l = loops(h);
    assert.equal(l.length, 1);
    assert.doesNotMatch(JSON.stringify(l[0]), /`cd`/);
    assert.match(JSON.stringify(l[0]), /npm test/);
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- unit: primary command, tiers

test('[P1] primaryCommandOf skips setup segments and picks the first check', () => {
  assert.equal(primaryCommandOf('cd a && FOO=1 npm test'), 'FOO=1 npm test');
  assert.equal(primaryCommandOf('export CI=1; pnpm lint'), 'pnpm lint');
  assert.equal(primaryCommandOf('$env:CI = "1"; npm test'), 'npm test');
  assert.equal(primaryCommandOf('source .venv/bin/activate && pytest -q'), 'pytest -q');
  assert.equal(primaryCommandOf('cd a && npm install && npm test'), 'npm test');
  assert.equal(primaryCommandOf('cd a && npm install'), 'npm install');
  assert.equal(primaryCommandOf('cd a'), 'cd a');
  assert.equal(primaryCommandOf('bash -lc "cd x && cargo test"'), 'cargo test');
  assert.equal(sig('cmd /c "cd x && npm run lint"'), 'npm run lint');
  assert.equal(sig('popd; chdir y; sl z; go test ./...'), 'go test');
});

test('[P1][GUARD] npm test piped into tail keeps runner `npm test`', () => {
  assert.equal(sig('npm test 2>&1 | tail -20'), 'npm test');
  assert.equal(sig('cd "C:/p" && npm test || true'), 'npm test');
});

test('[P1][GUARD] an escaped quote inside a string still works', () => {
  assert.equal(isInterestingShellCommand('echo "a \\"b\\" c" && npm test'), true);
  assert.equal(isInterestingShellCommand('echo "a \\" && npm test"'), false);
});

test('[P2] tiers: A for known checks and test files, B for file-name guesses', () => {
  for (const c of ['npm test', 'cd x && npm run lint', 'pytest', 'python -m pytest', 'node --test', 'python tests/x.py', 'node test/a.test.mjs', 'python test_backup.py', 'make check', 'cargo build']) {
    assert.equal(shellCheckTier(c), 'A', c);
  }
  for (const c of ['python check_backup.py old', 'node scripts/verify-old-path-gone.js', './scripts/check.sh', 'bash scripts/build.sh', 'node scripts/verify.mjs']) {
    assert.equal(shellCheckTier(c), 'B', c);
  }
  assert.equal(shellCheckTier('ls'), '');
});

test('[P2] a B-tier failure is kept as non-check evidence; a B-tier pass is a check', () => {
  assert.deepEqual(classifyExecution('python check_backup.py', { status: 'failed' }), { interesting: false, tier: 'B' });
  assert.deepEqual(classifyExecution('python check_backup.py', { status: 'passed' }), { interesting: true, tier: 'B' });
  assert.deepEqual(classifyExecution('npm test', { status: 'failed' }), { interesting: true, tier: 'A' });
});

test('[P2] turnIsFailing ignores B-tier failures and counts B-tier passes', () => {
  assert.equal(turnIsFailing([{ sig: 'python', status: 'failed', interesting: true, tier: 'B' }]), false);
  assert.equal(turnIsFailing([{ sig: 'node', status: 'failed', interesting: true, tier: 'A' }, { sig: 'node', status: 'passed', interesting: true, tier: 'B' }]), false);
  // written before 0.2.2: no tier → A
  assert.equal(turnIsFailing([{ sig: 'npm test', status: 'failed', interesting: true }]), true);
});

for (const c of ['Get-Content x.txt', 'Resolve-Path ..\\x', 'Select-String -Path a -Pattern b', 'where python', 'type a.txt', 'Get-ChildItem x | Select-Object -First 5', 'Copy-Item a b', 'del a.txt', 'robocopy a b /E']) {
  test(`[P2] \`${c}\` failing leaves no evidence`, () => {
    assert.equal(classifyExecution(c, FAILED), null);
  });
}

test('[P2][P3] B-tier check script fails twice in one turn → no loop, ends done', async () => {
  const h = await remindHost({ settings: { remindLoopThreshold: 2 } });
  try {
    const s = h.session('s-b2');
    await turn(h, s, [
      () => s.bash('cd "C:/p" && python check_backup.py old', 1),
      () => s.bash('cd "C:/p" && python check_backup.py backup', 1),
    ], { user: 'x' });
    assert.equal(s.rec.state, 'done');
    assert.equal(loops(h).length, 0);
  } finally {
    await h.close();
  }
});

test('[P2][GUARD] a B-tier pass still counts as verification (no gap after an edit)', async () => {
  const h = await remindHost();
  try {
    const s = h.session('s-bpass');
    await turn(h, s, [
      () => s.edit('src/a.js'),
      () => s.bash('node scripts/verify.mjs', 0),
    ], { user: 'x' });
    assert.equal(h.log().filter((e) => e.kind === 'gap').length, 0);
  } finally {
    await h.close();
  }
});

test('[P1][GUARD] `cd X && npm test` fails then passes → done (same runner answers)', async () => {
  const h = await remindHost();
  try {
    const s = h.session('s-fix');
    await turn(h, s, [
      () => s.bash('cd "C:/p" && npm test', 1),
      () => s.bash('cd C:/p; npm test', 0),
    ], { user: 'x' });
    assert.equal(s.rec.state, 'done');
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- [D4] restored prefix-keyed causes

test('[D4] isPrefixRunnerKey names old setup-prefix keys only', () => {
  for (const k of ['cd', 'pushd', 'popd', 'set', 'set-location', 'sl', '$env:ci=1;', 'export', 'chdir']) assert.equal(isPrefixRunnerKey(k), true, k);
  for (const k of ['npm test', 'python', 'node --test', 'pytest', '']) assert.equal(isPrefixRunnerKey(k), false, k);
});

/**
 * One stale reminder written by a 0.2.1 host whose runner key was `cd`, then a restart:
 * the log rows are rewritten to the old key (and `patch`), as 0.2.1 would have left them.
 */
async function prefixKeyedThenRestart(patch = {}) {
  const { readFile, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const a = await remindHost({ settings: { remindLevel: 'standard' } });
  const s1 = a.session('s-old');
  await turn(a, s1, [() => s1.bash('npm test', 0)], { user: '打包' });
  await turn(a, s1, [() => s1.edit('src/start.js'), () => s1.bash('npm run lint', 0)], { user: '再改' });
  assert.equal(a.log().filter((e) => e.kind === 'stale').length, 1);
  await a.close({ keep: true });
  const file = join(a.dir, 'dsh-home', 'storages', 'dsh-slate', 'v3', 'state', 'remind', 'log', 'p0123456789abcdef.jsonl');
  const rows = (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  const old = rows.map((e) => (e.kind === 'stale' ? { ...e, causeKey: 'cd', params: { ...e.params, cmd: 'cd C:/p && npm test' }, ...patch } : e));
  await writeFile(file, `${old.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const h = await remindHost({ settings: { remindLevel: 'standard' }, dir: a.dir, startAt: a.now + 30 * 60 * 1000 });
  await h.reminders.load();
  return h;
}

test('[D4] a waiting stale reminder keyed `cd` read back after a restart lapses at once', async () => {
  const h = await prefixKeyedThenRestart();
  try {
    const e = h.log().find((x) => x.kind === 'stale');
    assert.equal(e.response, 'ok');
    assert.equal(e.responseCode, 'lapsed');
    assert.match(String(e.responseText), /已失效|No longer applies/);
    // Not restored: the next turn end does not remind it again.
    const s = h.session('s-old');
    await turn(h, s, [], { user: '继续' });
    assert.equal(h.log().filter((x) => x.kind === 'stale').length, 1);
  } finally {
    await h.close();
  }
});

test('[D4] an escalated (转给你了) reminder keyed `cd` lapses too and drops the escalation mark', async () => {
  const h = await prefixKeyedThenRestart({ response: 'escalated', responseCode: 'escalated', escalatedAt: undefined });
  try {
    const s = h.session('s-old');
    assert.equal(h.reminders.escalated(s.rec), false);
    const e = h.log().find((x) => x.kind === 'stale');
    assert.equal(e.responseCode, 'lapsed');
  } finally {
    await h.close();
  }
});
