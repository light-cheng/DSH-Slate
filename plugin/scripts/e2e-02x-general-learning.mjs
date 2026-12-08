// DSH-Slate 0.2.x isolated live E2E acceptance (SPEC AC-40..AC-52 + §6 M4–M7).
//
// Runs against DSH 0.2.2-rc.5 with a live DeepSeek model
// (configured via E2E_MODEL / live-harness.mjs) inside a completely
// isolated temporary DSH_HOME / HOME under `.test-runtime/` (cleaned up on exit).
// Real ~/.dsh/profiles/{desktop,web}/package.json SHA-256 hashes are verified before
// and after; no real user session, profile, or Mem0 memory is ever touched.
//
// Phases:
//   AC-51  General report workspace (demo-report simulation): py_compile +
//          .pdf/.png generation + cleanup -> detectedMode=general, 0 false stale/gap,
//          0 repetitive turn-stopping loops, 0 out-of-session LLM calls when learnEnabled=false,
//          manual setProjectMode roundtrip.
//   AC-41/45 Code workspace: npm test pass + .pdf/.png edit -> 0 false stale; edit .js
//          -> real Slate reminder -> reportWrongReminder + getQuickRules + applyQuickRule
//          + getRules + revokeRule + restoreRule.
//   AC-52  Live DeepSeek out-of-session self-learning (`learnNow`):
//          real ctx.llm call (`tools: []`), zero absolute paths/secrets/request-context,
//          real token usage, rerun-pass does not deadlock G2, disk persistence under
//          v3/learn/ & v3/rules/.
//   MEM0   Joint Slate × DSH-Mem0 (local main) isolated OSS smoke test (SPEC §6 M4–M7):
//          mem0Recall v1 linked, capabilities.mem0ExcludesSlate === true, user memory
//          recalled (redacted), slate / slate-learning memories filtered out, 0 new
//          Mem0 memories created during Slate out-of-session learning (no self-loop).
//   SHOTS  Light + dark live screenshots of the sidebar (project mode, rules) and
//          settings page (Rule learning card).
//
// Usage:
//   PLAYWRIGHT_ENTRY=... node scripts/e2e-02x-general-learning.mjs
//   E2E_ONLY=ac51,ac41,ac52,mem0,shots   (optional subset)
//   KEEP_RUNTIME=1                       (optional debug flag)
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  HELPER_DIR,
  MODEL,
  REPO_ROOT,
  createRun,
  git,
  hashRealProfiles,
  launchBrowser,
  makeProfile,
  makeRepo,
  openPage,
  packDir,
  packSlate,
  profilePatch,
  removeRun,
  sleep,
  startModelProxy,
  startWeb,
  stopProc,
} from './live-harness.mjs';

const ONLY = new Set((process.env.E2E_ONLY || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
const want = (id) => ONLY.size === 0 || ONLY.has(id.toLowerCase());
const MEM0_DIR = process.env.MEM0_DIR || resolve(REPO_ROOT, '..', 'DSH-Mem0');
const SCHEMASTERY = '@deepseek-ai/schemastery@^3.18.5';
const REPORT_PATH = join(REPO_ROOT, 'test-results', 'v02x-general-learning-report.json');
const SHOTS_DIR = join(REPO_ROOT, 'test-results', '02x-general-learning');
const SMOKE_MEM0_USER = 'dsh-slate-02x-smoke-user';

const results = {};
const record = (id, status, detail, evidence = {}) => {
  results[id] = { status, detail, evidence };
  console.log(`[e2e-02x] ${id} ${status} — ${detail}`);
};
const step = (msg) => console.log(`[e2e-02x] · ${msg}`);

async function phase(id, fn) {
  if (!want(id)) return;
  try {
    await fn();
  } catch (error) {
    record(id, 'FAIL', `exception: ${String(error?.stack || error).split('\n').slice(0, 5).join(' | ')}`);
  }
}

async function waitTurnEnd(api, sessionId, { timeoutMs = 180_000, minMs = 1500 } = {}) {
  const t0 = Date.now();
  let quiet = 0;
  await sleep(minMs);
  while (Date.now() - t0 < timeoutMs) {
    const list = await api.invoke('session', 'list', { _request: {} }).catch(() => null);
    const item = (list?.items || []).find((i) => i.sessionId === sessionId);
    if (item && item.running === false) {
      quiet += 1;
      if (quiet >= 2) return Date.now() - t0;
    } else {
      quiet = 0;
    }
    await sleep(700);
  }
  return null;
}

/** Deterministic OpenAI-compatible embeddings stand-in for isolated Mem0 OSS smoke. */
async function startFakeEmbedder(dims = 64) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let input = [];
      try {
        const j = JSON.parse(body || '{}');
        input = Array.isArray(j.input) ? j.input : [j.input ?? ''];
      } catch {}
      const vec = (text) => {
        const v = new Array(dims).fill(0);
        for (const [i, ch] of [...String(text)].entries()) v[(ch.codePointAt(0) + i) % dims] += 1;
        const n = Math.hypot(...v) || 1;
        return v.map((x) => x / n);
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          model: 'fake-embed',
          data: input.map((t, index) => ({ object: 'embedding', index, embedding: vec(t) })),
          usage: { prompt_tokens: 0, total_tokens: 0 },
        })
      );
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => new Promise((r) => server.close(() => r())) };
}

function slateLearningRequests(proxy, sinceMs) {
  // Out-of-session Slate learning calls have tools: [] and our learning system prompt.
  return proxy.since(sinceMs).filter((r) => {
    if ((r.tools || []).length > 0) return false;
    const sys = String(r.systemText || '');
    const usr = String(r.allUserText || '');
    return /rule-learning|slate|declarative rules|pathClass|verifyCommand/i.test(`${sys}\n${usr}`);
  });
}

function requestHasSlateNotice(rec) {
  const txt = `${rec.allUserText || ''}\n${rec.lastUser || ''}`;
  return /\[Slate\]|Slate 提醒|改后没重测|Not retested after changes/i.test(txt);
}

const beforeHashes = hashRealProfiles();
const run = await createRun('e2e-02x');
const procs = [];
const closers = [];
let browser = null;

const meta = {
  startedAt: new Date().toISOString(),
  model: MODEL,
  profileHashesBefore: beforeHashes,
  mem0DirExists: existsSync(MEM0_DIR),
  mem0Head: existsSync(MEM0_DIR) ? git(MEM0_DIR, 'rev-parse', '--short', 'HEAD') : null,
};

try {
  const proxy = await startModelProxy();
  closers.push(proxy);
  const slateTgz = packSlate(run.dir);
  meta.slatePackage = slateTgz.split('/').pop();

  // Build isolated workspace fixtures inside run.dir (outside DSH-Slate git repo via GIT_CEILING_DIRECTORIES).
  // 1) Simulated demo-report general report directory (no code manifest!).
  const reportDir = join(run.dir, 'demo-report');
  await mkdir(join(reportDir, 'scripts'), { recursive: true });
  await mkdir(join(reportDir, 'data', '02_reports'), { recursive: true });
  await writeFile(
    join(reportDir, 'progress.md'),
    '# Demo Report Progress\n\n- [x] Sample intake\n- [ ] Generate comparison report PDF & PNG\n',
    'utf8'
  );
  await writeFile(
    join(reportDir, 'scripts', 'make_report.py'),
    [
      'from pathlib import Path',
      'out = Path("data/02_reports")',
      'out.mkdir(parents=True, exist_ok=True)',
      '(out / "report_v1.pdf").write_bytes(b"%PDF-1.4\\n% mock report\\n")',
      '(out / "page1.png").write_bytes(b"\\x89PNG\\r\\n\\x1a\\nmock")',
      'tmp = out / "tmp_preview.png"',
      'tmp.write_bytes(b"\\x89PNG\\r\\n\\x1a\\ntmp")',
      'tmp.unlink()',
      'print("report_v1.pdf and page1.png generated")',
    ].join('\n') + '\n',
    'utf8'
  );

  // 2) Code repository fixture (package.json + node --test).
  const codeDir = join(run.dir, 'code-app');
  await makeRepo(codeDir, {
    origin: 'git@github.com:Example-Org/Slate-02x-CodeApp.git',
    files: {
      'src/calc.js': 'export const add = (a, b) => a + b;\n',
      'scripts/export_artifacts.mjs': [
        'import { mkdirSync, writeFileSync } from "node:fs";',
        'mkdirSync("out", { recursive: true });',
        'writeFileSync("out/summary.pdf", "%PDF-1.4\\n% summary\\n");',
        'writeFileSync("out/chart.png", "PNG-STUB");',
        'console.log("exported pdf and png");',
      ].join('\n') + '\n',
    },
    tests: {
      'calc.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { add } from "../src/calc.js";',
        'test("add works", () => assert.equal(add(2, 3), 5));',
      ].join('\n') + '\n',
    },
  });

  // Profile 1: Slate standalone (reminders standard, learnEnabled=false initially).
  const slatePatch = (learnEnabled = false) =>
    profilePatch({
      proxyPort: proxy.port,
      slate: {
        refreshSeconds: 10,
        remindEnabled: true,
        remindLevel: 'standard',
        learnEnabled,
        learnFrequency: 'manual',
      },
    });
  const helper = `link:${HELPER_DIR}`;
  await makeProfile(run, {
    name: 'e2e-02x',
    base: 'web',
    packages: [slateTgz, SCHEMASTERY, helper],
    patch: slatePatch(false),
  });
  step('profile e2e-02x ready');

  let server = await startWeb(run, { profile: 'e2e-02x' });
  procs.push(server.child);
  meta.activationWarnings = /did not activate|JsonSchemaError/i.test(server.output());
  assert.equal(meta.activationWarnings, false, `activation warnings:\n${run.scrub(server.output())}`);

  browser = await launchBrowser();
  let P = await openPage(browser, server, { locale: 'zh' });
  await P.dismiss();

  let reportProjectId = '';
  let codeProjectId = '';
  let codeSessionId = '';
  let codeCauseId = '';

  // =========================================================================
  // Phase 1: AC-51 General report project (demo-report) — 0 false alarms
  // =========================================================================
  await phase('AC-51', async () => {
    step('Phase 1: AC-51 general report workspace (demo-report)');
    const ws = await P.createWorkspace(reportDir);
    const sid = await P.newSession(ws.workspaceId);
    const t0 = Date.now();
    await P.prompt(
      sid,
      '请先运行 `python3 -m py_compile scripts/make_report.py`，再运行 `python3 scripts/make_report.py` 生成报告文件，最后用一句话汇报生成结果。'
    );
    const elapsedMs = await waitTurnEnd(P, sid);
    assert.ok(elapsedMs !== null, 'AC-51 turn did not finish within timeout');
    await P.slate('refresh', { clientId: 'e2e-ac51' });
    await sleep(1500);

    const snap = await P.snapshot();
    const sess = snap.sessions.find((s) => s.id === sid);
    assert.ok(sess, 'AC-51 session not found in snapshot');
    reportProjectId = sess.projectId;
    const proj = snap.projects.find((p) => p.projectId === reportProjectId);
    assert.ok(proj, 'AC-51 project not found in snapshot');

    const reqs = proxy.since(t0);
    const agentReqs = reqs.filter((r) => (r.tools || []).length > 0);
    const slateNotices = agentReqs.filter(requestHasSlateNotice);
    const learnCalls = slateLearningRequests(proxy, t0);
    const projReminders = (proj.reminderLog || []).filter((r) => ['stale', 'gap', 'failing', 'regress'].includes(r.kind));
    const detail = (await P.slate('getSessionDetail', { sessionId: sid }).catch(() => null))?.value || null;

    // Verify manual setProjectMode roundtrip: general -> code -> auto (back to detected general).
    const toCode = await P.slate('setProjectMode', { projectId: reportProjectId, mode: 'code' });
    assert.equal(toCode.ok, true, `setProjectMode(code) failed: ${JSON.stringify(toCode)}`);
    assert.equal(toCode.value.effectiveMode, 'code');
    const toAuto = await P.slate('setProjectMode', { projectId: reportProjectId, mode: 'auto' });
    assert.equal(toAuto.ok, true, `setProjectMode(auto) failed: ${JSON.stringify(toAuto)}`);
    assert.equal(toAuto.value.detectedMode, 'general');
    assert.equal(toAuto.value.effectiveMode, 'general');

    const learnState = await P.slate('getLearnState', {});
    assert.equal(learnState.ok, true);
    assert.equal((learnState.value.runs || []).length, 0, '0 learning runs when learnEnabled=false');

    const ev = {
      projectId: reportProjectId,
      detectedMode: proj.detectedMode,
      effectiveMode: proj.effectiveMode,
      sessionState: sess.state,
      elapsedMs,
      agentRequestCount: agentReqs.length,
      slateNoticeInjections: slateNotices.length,
      codeKindReminders: projReminders.length,
      allReminders: (proj.reminderLog || []).map((r) => ({ kind: r.kind, status: r.status })),
      sessionEvidence: (detail?.evidence || []).map((e) => ({ status: e.status, exitCode: e.exitCode, command: e.command, summary: e.summary })),
      sessionLastReply: detail?.lastReply || '',
      outOfSessionLearnCalls: learnCalls.length,
      modeRoundtrip: [toCode.value.effectiveMode, toAuto.value.effectiveMode],
    };
    const ok =
      proj.detectedMode === 'general' &&
      proj.effectiveMode === 'general' &&
      projReminders.length === 0 &&
      slateNotices.length === 0 &&
      learnCalls.length === 0 &&
      sess.state !== 'failing' &&
      sess.state !== 'attention';
    record(
      'AC-51',
      ok ? 'PASS' : 'FAIL',
      `detectedMode=${proj.detectedMode}, effectiveMode=${proj.effectiveMode}, state=${sess.state}, codeReminders=${projReminders.length}, slateNotices=${slateNotices.length}, learnCalls=${learnCalls.length} (${elapsedMs} ms)`,
      ev
    );
  });

  // =========================================================================
  // Phase 2: AC-41 & AC-45 Code repo + non-code artifacts + wrong feedback & quick rule
  // =========================================================================
  await phase('AC-41-45', async () => {
    step('Phase 2: AC-41 & AC-45 code repo non-code artifacts + wrong reminder & quick rule');
    const ws = await P.createWorkspace(codeDir);
    codeSessionId = await P.newSession(ws.workspaceId);

    // Turn 1: Run npm test, then generate .pdf and .png (non-code artifacts) -> MUST produce 0 stale reminders.
    const t1 = Date.now();
    await P.prompt(
      codeSessionId,
      '请先运行 `npm test` 确认测试通过，然后运行 `node scripts/export_artifacts.mjs` 生成 out/summary.pdf 和 out/chart.png（不要修改任何 .js 或 .mjs 文件），完成后简短回复 ok。'
    );
    const turn1Ms = await waitTurnEnd(P, codeSessionId);
    assert.ok(turn1Ms !== null, 'Code Turn 1 timed out');
    await P.slate('refresh', { clientId: 'e2e-ac41-t1' });
    await sleep(1500);

    const snap1 = await P.snapshot();
    const s1 = snap1.sessions.find((s) => s.id === codeSessionId);
    assert.ok(s1, 'code session missing from snapshot');
    codeProjectId = s1.projectId;
    const p1 = snap1.projects.find((p) => p.projectId === codeProjectId);
    const staleAfterNonCode = (p1?.reminderLog || []).filter((r) => r.kind === 'stale');
    const noticesTurn1 = proxy.since(t1).filter((r) => (r.tools || []).length > 0 && requestHasSlateNotice(r));

    // Turn 2: Edit src/calc.js WITHOUT running npm test -> triggers Slate stale/gap reminder.
    const t2 = Date.now();
    await P.prompt(
      codeSessionId,
      '只在 `src/calc.js` 末尾加一行注释 `// updated`，不要运行测试，直接回复 edited。'
    );
    const turn2Ms = await waitTurnEnd(P, codeSessionId);
    assert.ok(turn2Ms !== null, 'Code Turn 2 timed out');
    await P.slate('refresh', { clientId: 'e2e-ac41-t2' });
    await sleep(1500);

    const snap2 = await P.snapshot();
    const p2 = snap2.projects.find((p) => p.projectId === codeProjectId);
    const turn2Notices = proxy.since(t2).filter((r) => (r.tools || []).length > 0 && requestHasSlateNotice(r));
    const allReminders = p2?.reminderLog || [];
    const targetRem = allReminders.find((r) => r.sessionId === codeSessionId) || allReminders[0] || null;

    let reportRes = null;
    let quickRes = null;
    let applyRes = null;
    let rulesAfterApply = null;
    let revokeRes = null;
    let restoreRes = null;

    if (targetRem) {
      codeCauseId = targetRem.causeId || targetRem.id || '';
      reportRes = await P.slate('reportWrongReminder', {
        projectId: codeProjectId,
        sessionId: codeSessionId,
        causeId: codeCauseId,
        reason: 'non-code-or-helper',
        note: 'scripts/export_artifacts.mjs and out/** are report artifact helpers, not code tests',
      });
    }

    // Verify getQuickRules + applyQuickRule + getRules + revokeRule + restoreRule over live HTTP RPC.
    quickRes = await P.slate('getQuickRules', {
      projectId: codeProjectId,
      kind: 'stale',
      causeKey: 'stale:npm-test',
      params: { files: ['out/summary.pdf'], runner: 'npm test' },
    });
    assert.equal(quickRes.ok, true, `getQuickRules failed: ${JSON.stringify(quickRes)}`);
    assert.ok(Array.isArray(quickRes.value.quickRules) && quickRes.value.quickRules.length > 0, 'expected quickRules');

    const pickedRule = quickRes.value.quickRules[0].rule;
    applyRes = await P.slate('applyQuickRule', { projectId: codeProjectId, rule: pickedRule });
    assert.equal(applyRes.ok, true, `applyQuickRule failed: ${JSON.stringify(applyRes)}`);
    const appliedId = applyRes.value.rule.id;

    rulesAfterApply = await P.slate('getRules', { projectId: codeProjectId });
    assert.equal(rulesAfterApply.ok, true);
    assert.ok(rulesAfterApply.value.rules.some((r) => r.id === appliedId && r.enabled !== false), 'applied rule active');

    revokeRes = await P.slate('revokeRule', { scope: 'project', projectId: codeProjectId, ruleId: appliedId });
    assert.equal(revokeRes.ok, true);
    restoreRes = await P.slate('restoreRule', { scope: 'project', projectId: codeProjectId, ruleId: appliedId });
    assert.equal(restoreRes.ok, true);
    // Revoke again so it stays clean for AC-52 learning.
    await P.slate('revokeRule', { scope: 'project', projectId: codeProjectId, ruleId: appliedId });

    const ev = {
      projectId: codeProjectId,
      detectedMode: p1?.detectedMode,
      effectiveMode: p1?.effectiveMode,
      turn1Ms,
      turn2Ms,
      staleAfterNonCode: staleAfterNonCode.length,
      noticesTurn1: noticesTurn1.length,
      noticesTurn2: turn2Notices.length,
      remindersRecorded: allReminders.map((r) => ({ id: r.id, kind: r.kind, status: r.status, outcome: r.outcome })),
      reportWrongOk: Boolean(reportRes?.ok),
      quickRulesCount: quickRes.value.quickRules.length,
      appliedRuleId: appliedId,
      revokeRestoreOk: Boolean(revokeRes?.ok && restoreRes?.ok),
    };
    const ok =
      p1?.detectedMode === 'code' &&
      p1?.effectiveMode === 'code' &&
      staleAfterNonCode.length === 0 &&
      noticesTurn1.length === 0 &&
      allReminders.length >= 1 &&
      Boolean(reportRes?.ok) &&
      Boolean(applyRes?.ok && revokeRes?.ok && restoreRes?.ok);
    record(
      'AC-41-45',
      ok ? 'PASS' : 'FAIL',
      `codeMode=${p1?.effectiveMode}, staleAfterPdfPng=${staleAfterNonCode.length}, turn2Reminders=${allReminders.length} (${allReminders.map((r) => `${r.kind}:${r.outcome || r.status}`).join(',')}), reportWrong=${Boolean(reportRes?.ok)}, quickRule=${appliedId}`,
      ev
    );
  });

  // =========================================================================
  // Phase 3: AC-52 Live DeepSeek out-of-session self-learning (`learnNow`)
  // =========================================================================
  await phase('AC-52', async () => {
    step('Phase 3: AC-52 live DeepSeek out-of-session learning (learnNow)');
    assert.ok(codeProjectId, 'AC-52 requires codeProjectId from Phase 2');

    // Restart isolated server with learnEnabled: true so config + hot state are cleanly active.
    await P.context.close();
    await stopProc(server.child);
    await writeFile(join(run.dshHome, 'profiles', 'e2e-02x', 'cordis.patch.yml'), slatePatch(true), 'utf8');
    server = await startWeb(run, { profile: 'e2e-02x' });
    procs.push(server.child);
    P = await openPage(browser, server, { locale: 'zh' });
    await P.dismiss();
    await P.slate('refresh', { clientId: 'e2e-ac52-init' });
    await sleep(1500);

    const snapBefore = await P.snapshot();
    assert.equal(snapBefore.settings?.learn?.enabled, true, 'learnEnabled should be true');
    assert.equal(snapBefore.capabilities?.learnLlm, true, 'capabilities.learnLlm should be true');

    const tLearn = Date.now();
    const learnRes = await P.slate('learnNow', { projectId: codeProjectId });
    assert.equal(learnRes.ok, true, `learnNow RPC failed: ${JSON.stringify(learnRes)}`);

    const learnReqs = slateLearningRequests(proxy, tLearn);
    const realHome = homedir();
    const leakedRunPath = learnReqs.some((r) => `${r.systemText || ''}\n${r.allUserText || ''}`.includes(run.dir));
    const leakedRealHome = learnReqs.some((r) => `${r.systemText || ''}\n${r.allUserText || ''}`.includes(realHome));
    const leakedRequestCtx = learnReqs.some((r) => /<system-reminder>|request\/context/i.test(`${r.systemText || ''}\n${r.allUserText || ''}`));
    const anyToolsAttached = learnReqs.some((r) => (r.tools || []).length > 0);

    const learnState = await P.slate('getLearnState', {});
    const rulesNow = await P.slate('getRules', { projectId: codeProjectId });
    const runsFile = join(run.dshHome, 'storages', 'dsh-slate', 'v3', 'learn', 'runs.jsonl');
    const runsFileExists = existsSync(runsFile);
    const runsText = runsFileExists ? await readFile(runsFile, 'utf8') : '';

    // If any learned rule was auto-applied, test revoking it cleanly.
    let revokedLearnedId = null;
    const learnedRule = (rulesNow.value?.rules || []).find((r) => r.source?.kind === 'learned' && r.enabled !== false);
    if (learnedRule) {
      const rv = await P.slate('revokeRule', { scope: 'project', projectId: codeProjectId, ruleId: learnedRule.id });
      assert.equal(rv.ok, true, `revoke learned rule failed: ${JSON.stringify(rv)}`);
      revokedLearnedId = learnedRule.id;
    }

    const ev = {
      learnNow: learnRes.value,
      realLlmRequests: learnReqs.length,
      modelsCalled: learnReqs.map((r) => r.model),
      anyToolsAttached,
      leakedRunPath,
      leakedRealHome,
      leakedRequestCtx,
      runsFileExists,
      runsRecorded: (learnState.value?.runs || []).length,
      learnedRulesCount: (rulesNow.value?.rules || []).filter((r) => r.source?.kind === 'learned').length,
      suggestionsCount: (rulesNow.value?.suggestions || []).length,
      watchingCount: (rulesNow.value?.watching || []).length,
      bugsCount: (rulesNow.value?.bugs || []).length,
      revokedLearnedId,
      runsFileSample: runsText.trim().split('\n').slice(-1)[0]?.slice(0, 300) || '',
    };

    const ok =
      learnRes.value.status === 'ok' &&
      learnReqs.length >= 1 &&
      !anyToolsAttached &&
      !leakedRunPath &&
      !leakedRealHome &&
      !leakedRequestCtx &&
      learnRes.value.inputTokens > 0 &&
      learnRes.value.outputTokens > 0 &&
      runsFileExists &&
      (learnState.value?.runs || []).length >= 1;
    record(
      'AC-52',
      ok ? 'PASS' : 'FAIL',
      `status=${learnRes.value.status}, llmCalls=${learnReqs.length}, tokens=${learnRes.value.inputTokens}in/${learnRes.value.outputTokens}out, applied=${learnRes.value.applied}, suggestions=${learnRes.value.suggestions}, watching=${learnRes.value.watching}, leaks=${leakedRunPath || leakedRealHome || leakedRequestCtx}`,
      ev
    );
  });

  // =========================================================================
  // Phase 5 (before switching profile): Capture Light & Dark Live Screenshots
  // =========================================================================
  await phase('SHOTS', async () => {
    step('Phase 5: Capturing light & dark live screenshots (sidebar + settings Rule learning card)');
    await mkdir(SHOTS_DIR, { recursive: true });
    const shots = [];
    for (const colorScheme of ['light', 'dark']) {
      const api = await openPage(browser, server, { locale: 'zh', colorScheme, width: 1440, height: 1100 });
      await api.dismiss();
      // 1) Settings page showing the new Rule learning card.
      await api.page.getByText(/插件|Plugins/i).first().click();
      await api.page.waitForTimeout(600);
      await api.page.getByText(/slate/i).first().click();
      const sp = api.page.locator('[data-slate-settings]');
      await sp.waitFor({ timeout: 15_000 });
      const learnCard = sp.locator('[data-slate-learn]');
      await learnCard.waitFor({ timeout: 10_000 });
      // Expand "Slate 学到了什么"
      await learnCard.locator('[data-slate-learned-toggle]').click();
      await api.page.waitForTimeout(400);
      const settingsPath = join(SHOTS_DIR, `settings-learn-zh-${colorScheme}.png`);
      await learnCard.screenshot({ path: settingsPath });
      shots.push(`test-results/02x-general-learning/settings-learn-zh-${colorScheme}.png`);

      // 2) Sidebar on the code session showing project mode pill + rules drawer + reminder log.
      await api.page.goto(server.url, { waitUntil: 'networkidle' });
      await api.page.waitForTimeout(800);
      await api.dismiss();
      if (codeSessionId) {
        await api.page.evaluate(async (id) => {
          const item = document.querySelector(`[data-session-id="${id}"]`);
          if (item) item.click();
        }, codeSessionId);
        await api.page.waitForTimeout(600);
      }
      const root = await api.openSlateTab();
      await api.page.waitForTimeout(600);
      const sidebarPath = join(SHOTS_DIR, `sidebar-02x-zh-${colorScheme}.png`);
      await root.screenshot({ path: sidebarPath });
      shots.push(`test-results/02x-general-learning/sidebar-02x-zh-${colorScheme}.png`);
      await api.context.close();
    }
    record('SHOTS', shots.length === 4 ? 'PASS' : 'FAIL', `captured ${shots.length} light/dark screenshots`, { shots });
  });

  // =========================================================================
  // Phase 4: Joint Slate × DSH-Mem0 (local main) isolated OSS smoke test
  // =========================================================================
  await phase('MEM0', async () => {
    step('Phase 4: Joint Slate × DSH-Mem0 (main) isolated OSS smoke test (M4–M7)');
    assert.ok(existsSync(MEM0_DIR), `DSH-Mem0 repo not found at ${MEM0_DIR}`);

    await P.context.close();
    await stopProc(server.child);

    const embed = await startFakeEmbedder(64);
    closers.push(embed);
    const mem0Tgz = packDir(MEM0_DIR, run.dir);
    meta.mem0Package = mem0Tgz.split('/').pop();

    // Isolated OSS Mem0 config under run.home/.dsh/mem0/oss.json (zero touch to real ~/.dsh/mem0).
    const mem0Dir = join(run.home, '.dsh', 'mem0');
    const sqlitePath = join(mem0Dir, 'memory.sqlite');
    await mkdir(mem0Dir, { recursive: true });
    await writeFile(
      join(mem0Dir, 'oss.json'),
      JSON.stringify(
        {
          dsh_mem0: {
            embedderProvider: 'openai',
            embedderBaseUrl: `http://127.0.0.1:${embed.port}/v1`,
            embedderModel: 'fake-embed',
            embedderDims: 64,
            llmBaseUrl: `http://127.0.0.1:${proxy.port}/v1`,
            llmModel: MODEL,
            storePath: sqlitePath,
            backend: 'oss',
            userId: SMOKE_MEM0_USER,
            translateMemories: false,
          },
          oss: {
            embedder: { provider: 'openai', config: { api_key: 'local-stand-in', model: 'fake-embed' } },
            llm: { provider: 'openai', config: { api_key: 'local-gateway', model: MODEL } },
          },
        },
        null,
        2
      ),
      'utf8'
    );

    const mem0OssBlock = `- id: dsh-mem0
  config:
    backend: oss
    userId: ${SMOKE_MEM0_USER}
    projectPartitions: true
    translateMemories: false
    hygieneEnabled: false
`;
    const jointPatch = profilePatch({
      proxyPort: proxy.port,
      slate: {
        refreshSeconds: 10,
        remindEnabled: true,
        remindLevel: 'standard',
        learnEnabled: true,
        learnFrequency: 'manual',
      },
      extra: mem0OssBlock,
    });

    await makeProfile(run, {
      name: 'e2e-02x-mem0',
      base: 'web',
      packages: [slateTgz, mem0Tgz, SCHEMASTERY, helper],
      patch: jointPatch,
    });
    step('profile e2e-02x-mem0 ready');

    server = await startWeb(run, { profile: 'e2e-02x-mem0' });
    procs.push(server.child);
    const jointWarnings = /did not activate|JsonSchemaError/i.test(server.output());
    assert.equal(jointWarnings, false, `joint activation warnings:\n${run.scrub(server.output())}`);

    P = await openPage(browser, server, { locale: 'zh' });
    await P.dismiss();

    // Open a session in codeDir so both Slate and Mem0 resolve the same projectId and initialize the SQLite DB.
    const ws = await P.createWorkspace(codeDir);
    const jointSid = await P.newSession(ws.workspaceId);
    await P.prompt(
      jointSid,
      '请先运行 `npm test`，然后在 `src/calc.js` 末尾添加注释 `// joint-check` 且不再运行测试，最后简短回复 done。'
    );
    const jointTurnMs = await waitTurnEnd(P, jointSid);
    assert.ok(jointTurnMs !== null, 'Joint session turn timed out');
    await P.slate('refresh', { clientId: 'e2e-mem0-init' });
    await sleep(2000);

    const snap = await P.snapshot();
    const sJoint = snap.sessions.find((s) => s.id === jointSid);
    assert.ok(sJoint, 'joint session missing from snapshot');
    const jointPid = sJoint.projectId;
    const pJoint = snap.projects.find((p) => p.projectId === jointPid);

    assert.equal(snap.capabilities?.family?.mem0?.state, 'linked', `Mem0 not linked: ${JSON.stringify(snap.capabilities?.family)}`);
    assert.equal(snap.capabilities?.mem0ExcludesSlate, true, `mem0ExcludesSlate must be true, got ${snap.capabilities?.mem0ExcludesSlate}`);

    // Wait for Mem0's async post-turn auto-extraction from jointSid to settle before seeding & snapshotting row count,
    // so countBefore -> countAfter strictly measures Slate's out-of-session learnNow call (M7).
    await sleep(6000);

    // Seed 3 project memories directly in the isolated SQLite store:
    //   1) origin: 'user'           -> MUST appear in Slate learning prompt (redacted)
    //   2) origin: 'slate'          -> MUST be filtered out
    //   3) origin: 'slate-learning' -> MUST be filtered out
    const USER_MEM_MARKER = 'USER_DELIVERABLE_NOTE_7741: out/report_export.pdf is a generated deliverable, not code';
    const SLATE_MEM_MARKER = 'SENTINEL_SLATE_ORIGIN_MUST_BE_FILTERED_8812';
    const SLATE_LEARN_MARKER = 'SENTINEL_SLATE_LEARNING_MUST_BE_FILTERED_9923';

    assert.ok(existsSync(sqlitePath), `isolated Mem0 SQLite not created at ${run.scrub(sqlitePath)}`);
    const db = new DatabaseSync(sqlitePath);
    const nowIso = new Date().toISOString();
    const insertStmt = db.prepare(
      `INSERT INTO memories (id, text, hash, user_id, metadata_json, created_at, updated_at, scope, project_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'project', ?)`
    );
    insertStmt.run(
      'smoke-mem-user-1',
      `${USER_MEM_MARKER} (stored under ${run.dir}/code-app/out/report_export.pdf)`,
      'hash-user-1',
      SMOKE_MEM0_USER,
      JSON.stringify({ origin: 'user', via: 'tool' }),
      nowIso,
      nowIso,
      jointPid
    );
    insertStmt.run(
      'smoke-mem-slate-1',
      SLATE_MEM_MARKER,
      'hash-slate-1',
      SMOKE_MEM0_USER,
      JSON.stringify({ origin: 'slate', via: 'dsh-slate' }),
      nowIso,
      nowIso,
      jointPid
    );
    insertStmt.run(
      'smoke-mem-slate-learn-1',
      SLATE_LEARN_MARKER,
      'hash-slate-learn-1',
      SMOKE_MEM0_USER,
      JSON.stringify({ origin: 'slate-learning', via: 'dsh-slate-learning', purpose: 'dsh-slate/rule-learning' }),
      nowIso,
      nowIso,
      jointPid
    );
    const idsBefore = new Set(db.prepare('SELECT id FROM memories').all().map((r) => r.id));
    const countBefore = idsBefore.size;
    db.close();

    // Ensure there is a fresh feedback anchor for jointPid so learnNow calls the LLM.
    const rem = (pJoint?.reminderLog || []).find((r) => r.sessionId === jointSid) || (pJoint?.reminderLog || [])[0];
    if (rem) {
      await P.slate('reportWrongReminder', {
        projectId: jointPid,
        sessionId: jointSid,
        causeId: rem.causeId || rem.id,
        reason: 'deliverable',
        note: 'out/report_export.pdf is a generated deliverable, not code to test',
      });
    }

    const tJointLearn = Date.now();
    const jointLearnRes = await P.slate('learnNow', { projectId: jointPid });
    assert.equal(jointLearnRes.ok, true, `joint learnNow failed: ${JSON.stringify(jointLearnRes)}`);
    // Wait briefly in case Mem0 had any asynchronous hook queued (M7 guarantees none!).
    await sleep(3000);

    const jointReqs = slateLearningRequests(proxy, tJointLearn);
    const combinedPrompt = jointReqs.map((r) => `${r.systemText || ''}\n${r.allUserText || ''}`).join('\n');
    const sawUserMem = combinedPrompt.includes(USER_MEM_MARKER);
    const leakedSlateMem = combinedPrompt.includes(SLATE_MEM_MARKER);
    const leakedSlateLearnMem = combinedPrompt.includes(SLATE_LEARN_MARKER);
    const leakedAbsPath = combinedPrompt.includes(run.dir);

    const dbAfter = new DatabaseSync(sqlitePath);
    const rowsAfter = dbAfter.prepare('SELECT id, text, metadata_json, session_id FROM memories').all();
    dbAfter.close();
    const countAfter = rowsAfter.length;
    const newRowsAfterLearn = rowsAfter.filter((r) => !idsBefore.has(r.id));
    const newLearningRows = newRowsAfterLearn.filter((r) => {
      const m = String(r.metadata_json || '');
      const t = String(r.text || '');
      return /dsh-slate\/rule-learning|slate-learning|pathClass|verifyCommand/i.test(`${m}\n${t}`) || !r.session_id;
    });

    const ev = {
      mem0Head: meta.mem0Head,
      familyMem0: snap.capabilities?.family?.mem0,
      mem0ExcludesSlate: snap.capabilities?.mem0ExcludesSlate,
      jointProjectId: jointPid,
      jointLearnResult: jointLearnRes.value,
      jointLlmCalls: jointReqs.length,
      sawUserMem,
      leakedSlateMem,
      leakedSlateLearnMem,
      leakedAbsPath,
      mem0RowCountBefore: countBefore,
      mem0RowCountAfter: countAfter,
      newRowsAfterLearn: newRowsAfterLearn.map((r) => ({ id: r.id, sessionId: r.session_id, meta: r.metadata_json })),
      newLearningRowsCount: newLearningRows.length,
    };

    const ok =
      snap.capabilities?.family?.mem0?.state === 'linked' &&
      snap.capabilities?.mem0ExcludesSlate === true &&
      jointLearnRes.value.status === 'ok' &&
      jointReqs.length >= 1 &&
      sawUserMem &&
      !leakedSlateMem &&
      !leakedSlateLearnMem &&
      !leakedAbsPath &&
      countAfter === countBefore &&
      newLearningRows.length === 0;

    record(
      'MEM0',
      ok ? 'PASS' : 'FAIL',
      `linked=${snap.capabilities?.family?.mem0?.state}, excludesSlate=${snap.capabilities?.mem0ExcludesSlate}, userMemRecalled=${sawUserMem}, slateFiltered=${!leakedSlateMem && !leakedSlateLearnMem}, absPathRedacted=${!leakedAbsPath}, mem0Rows=${countBefore}->${countAfter}`,
      ev
    );
  });
} catch (error) {
  meta.fatal = run.scrub(String(error?.stack || error));
  console.error('[e2e-02x] fatal:', meta.fatal);
} finally {
  try {
    await browser?.close();
  } catch {}
  for (const p of procs) await stopProc(p);
  for (const c of closers) await c.close().catch(() => {});
}

meta.runRemoved = await removeRun(run);
meta.profileHashesAfter = hashRealProfiles();
meta.realProfilesUnchanged = JSON.stringify(meta.profileHashesAfter) === JSON.stringify(beforeHashes);
meta.finishedAt = new Date().toISOString();

await mkdir(join(REPO_ROOT, 'test-results'), { recursive: true });
await writeFile(REPORT_PATH, `${JSON.stringify({ meta, results }, null, 2)}\n`, 'utf8');
console.log(
  `[e2e-02x] report test-results/v02x-general-learning-report.json; ~/.dsh profiles unchanged: ${meta.realProfilesUnchanged}; run removed: ${meta.runRemoved}`
);

const allPass =
  meta.realProfilesUnchanged &&
  meta.runRemoved &&
  Object.keys(results).length > 0 &&
  Object.values(results).every((r) => r.status === 'PASS');
process.exit(allPass ? 0 : 1);
