// DSH-Slate 0.2.0 UI stress test (SPEC §6.3.2). M3-owned; Dock cases live with M4.
//
// Runs the real DSH web client from an isolated DSH_HOME (never ~/.dsh) with this plugin
// linked into a throw-away profile, in headless Chromium. 0 Token: the model provider is a
// dummy on 127.0.0.1:1 and no turn is ever started.
//
// Data comes from a generated fixture (30 projects, 200 sessions, every state, all context
// levels, long mixed CJK / Latin titles) shaped like test/fixtures/snapshot-v3.json. The
// page's RPC calls are answered by `page.route`, and the snapshot stream is replaced with a
// test-side EventSource stand-in so the test can push snapshots on demand. Nothing in the
// shipped client knows about the test.
//
// Matrix: 360 / 420 / 600 px × zh / en × light / dark, both views. Asserts X4 (DOM text),
// X5–X7 (incl. the one checklist bar), X12–X15 (54 / 74 px rows), AC-11 P4 structure
// (project card → needs-you chips → running → reminder log → done line), AC-12 hover
// freeze, AC-13 levels, AC-14 in-place notice, AC-15 client side of fix / dispatch,
// AC-32 client side (window, bar, expand all, dispatch from an item, three hints,
// specify file + conflict, ask the model), and 0 console errors.
//
// Flags: --keep-screenshots=<dir>  save the light/dark × zh/en screenshots there.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPlaywright } from './playwright-entry.mjs';
import { awaySummary } from '../src/away.js';
import { sbReminderGroups } from '../src/ui/model.js';
import { createTranslator } from '../src/i18n/index.js';

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..');
const DSH_BIN = '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';
const STRESS_PROFILE = 'slate-ui-stress';

function resolveChromiumExecutable() {
  const base = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const candidates = [
    join(base, 'chromium_headless_shell-1234', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
    join(base, 'chromium-1234', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((p) => existsSync(p));
}

function snapshotExistingDsh() {
  return ['desktop', 'web'].map((name) => {
    const target = join(homedir(), '.dsh', 'profiles', name, 'package.json');
    if (!existsSync(target)) return { target, exists: false };
    const s = statSync(target);
    return { target, exists: true, mtimeMs: s.mtimeMs, size: s.size, sha256: createHash('sha256').update(readFileSync(target)).digest('hex') };
  });
}

function stopProcess(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      done();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      done();
    });
    try {
      child.kill('SIGTERM');
    } catch {}
  });
}

function startWebServer({ dshHome, cwd }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(DSH_BIN, ['--profile', STRESS_PROFILE, '--host', '127.0.0.1', '--port', '0', '--no-open'], {
      cwd,
      env: { ...process.env, DSH_HOME: dshHome, DSH_DUMMY_KEY: 'dummy-unused' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {}
      rejectPromise(new Error(`Web server startup timeout.\nOutput:\n${output}`));
    }, 45000);
    const onChunk = (chunk) => {
      output += chunk.toString();
      const match = output.match(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\S*)/);
      if (match?.[1] && !settled) {
        settled = true;
        clearTimeout(timeout);
        setTimeout(() => {
          const warnings = output.split('\n').filter((line) => /did not activate|JsonSchemaError/i.test(line));
          resolvePromise({ url: match[1].trim(), child, warnings, getOutput: () => output });
        }, 400);
      }
    };
    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      rejectPromise(new Error(`Web server exited early (${code}).\nOutput:\n${output}`));
    });
  });
}

const DUMMY_MODEL_PATCH = `- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: "2026-09-28.1"
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      local-dummy:
        displayName: Local Dummy
        apiKeyEnv: DSH_DUMMY_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:1/v1
        models:
          - id: dummy-model
            name: Dummy Model
            contextWindow: 128000
            maxTokens: 4096
            input: [text]
- id: agent-default-model
  config:
    provider: local-dummy
    model: "dummy-model"
`;

/* ------------------------------------------------------------------ fixture */

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const TITLE_PARTS = [
  '修复 Desktop 协议下 SSE 断连后的退避轮询与重连',
  'Refactor the cold-history zstd multi-frame reader so appended frames decode incrementally',
  '排查旧版单帧解压截断问题（RangeError: ZSTD frame truncated at byte 14820）',
  'Investigate flaky e2e: /Users/someone/Projects/very-long-directory-name/with/nested/paths/and/more',
  '核对 0.1.2 迁移与打包清单',
  'supercalifragilisticexpialidocious_identifier_without_any_spaces_or_breaks_at_all_0123456789',
  '为 projectBackground 补充内存存储镜像并写单元测试',
  'Plan the storage migration and agree on the default backend',
];
const LINE2 = {
  approval: () => ({ kind: 'approval', text: 'npm publish --access public --tag next --registry https://registry.example.com/very/long/path' }),
  question: () => ({ kind: 'question', text: 'Which backend should be the default — OSS SQLite or the hosted server?' }),
  error: () => ({ kind: 'error', text: 'Rate limit exceeded (429) after 3 retries; upstream said: 请求过于频繁，请稍后再试' }),
  failing: () => ({ kind: 'failing', text: 'exit 1 · node --test test/coldlog.test.mjs --test-name-pattern multi…' }),
  interrupted: () => ({ kind: 'interrupted', text: '' }),
  running: (r) => (r() < 0.5 ? { kind: 'todo', text: 'todo 3/5 · 会话行两行布局与 54px 行高校验（含超长标题）' } : { kind: 'progress', text: 'Comparing zsh and bash glob behaviour across 14 nested fixtures before the rewrite.' }),
  done: (r) => (r() < 0.5 ? { kind: 'evidence', text: '128/128 PASS · node --test test/oss-bench.test.js' } : { kind: 'milestone', text: '阶段：存储迁移方案' }),
  idle: (r) => (r() < 0.5 ? { kind: 'none', text: '' } : { kind: 'progress', text: 'Stopped by the user before the second step.' }),
};

const CK_TEXTS = [
  '状态机迁移表补测', 'project-scope 重拷', '冷读 zstd 截断修复', 'SSE 退避轮询', '设置页（照 Strata）', 'Dock 三色与动效 D',
  'resolveProject 受控例外', 'PR #6 集成', '旧版记录导出', '会话行两行布局', '设置页 4 档设置条', 'PR #7 集成合入 main',
  'AC-19 Desktop 实测', '修复登录态过期后快照 401', '项目板改版原型（监控台）', 'Write the very long checklist item that needs to be cut with an ellipsis at narrow widths',
];

/** `n` checklist items, the first `done` checked (texts cycle with an index suffix past the list). */
function ckItems(n, done) {
  return Array.from({ length: n }, (_, i) => ({ index: i + 1, text: i < CK_TEXTS.length ? CK_TEXTS[i] : `清单第 ${i + 1} 项 · item ${i + 1}`, done: i < done, dispatched: false }));
}

/** §5.3 checklist field: middle window of `items` (2 checked + 3 unchecked from the next). */
function ckField(items, extra = {}) {
  const done = items.filter((x) => x.done).length;
  const nextPos = items.findIndex((x) => !x.done);
  let window;
  if (nextPos === -1) window = items.slice(-2);
  else window = [...items.slice(Math.max(0, nextPos - 2), nextPos), ...items.slice(nextPos).filter((x) => !x.done).slice(0, 3)];
  return { status: 'ok', file: 'PROGRESS.md', section: null, manual: false, done, total: items.length, next: nextPos === -1 ? null : nextPos + 1, window, hint: null, truncated: false, ...extra };
}

const REMIND_RESPONSES = [
  { kind: 'stale', delivery: 'delivered', response: 'ok', responseCode: 'rerun-pass', responseText: '已重跑，通过 ✓' },
  { kind: 'loop', delivery: 'delivered', response: 'none', responseCode: 'none', responseText: '模型未回应' },
  { kind: 'conflict', delivery: 'sent', response: 'pending', responseText: '' },
  // Old wording on purpose: the board reads the code, not the stored text (user 2026-12-03).
  { kind: 'gap', delivery: 'delivered', response: 'escalated', responseCode: 'escalated', responseText: '提醒未回应（2 次）→ 已升级给你' },
  { kind: 'gap', delivery: 'delivered', response: 'ok', responseCode: 'check-pass', responseText: '已补跑，通过 ✓' },
  { kind: 'regress', delivery: 'queued', response: 'pending', responseText: '' },
  { kind: 'relay', delivery: 'board', response: 'pending', responseText: '' },
  { kind: 'recon', delivery: 'delivered', response: 'ok', responseCode: 'ticked', responseText: '已勾选 ✓' },
  { kind: 'gap', delivery: 'expired', response: 'pending', responseText: '' },
];

/**
 * 30 projects (29 named + unassigned), 200 sessions. The mounted session gets id
 * `currentId` and sits in the first project together with 40+ others and the AC-13
 * sessions at 0.60 / 0.68 / 0.80. M9: the first project has a 30-item checklist
 * (12 done), a reminder log, reminder lines and two escalated sessions.
 */
function buildStressSnapshot({ currentId, now = Date.now(), revision = 1, strata = true, mem0 = true, emptyAll = false, remindLevel = 'restrained', checklist = null } = {}) {
  const r = rng(20261128);
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const projects = [];
  for (let i = 0; i < 29; i++) {
    const name = i === 0 ? 'dsh-slate' : i % 7 === 3 ? `a-very-long-project-name-that-keeps-going-${i}-并且还有中文` : `proj-${String(i).padStart(2, '0')}`;
    projects.push({
      projectId: `p${(0x3f9a1c0d2e4b6a00n + BigInt(i)).toString(16).padStart(16, '0')}`,
      name,
      kind: 'git',
      revision: 3,
      background: mem0 && i === 0 ? { text: 'Slate 是 DSH 插件：跨会话工作状态监控，与 DSH-Mem0、DSH-Strata 同一家族。只读文本，最多 600 字。', items: 3 } : null,
      counts: { attention: 0, running: 0, done: 0 },
      branch: i === 0 ? 'feat/slate-board' : null,
      sessionCount: 0,
      checklist: i === 0 ? (checklist || ckField(ckItems(30, 12), { window: ckField(ckItems(30, 12)).window.map((w) => (w.index === 15 ? { ...w, dispatched: true } : w)) })) : i % 3 === 1 ? { status: 'nofile', file: null, section: null, manual: false, done: 0, total: 0, next: null, window: [], hint: 'nofile', truncated: false } : null,
      reminderLog: [],
    });
  }
  projects.push({ projectId: 'unassigned', name: '', kind: 'unassigned', background: null, counts: { attention: 0, running: 0, done: 0 }, branch: null, sessionCount: 0, checklist: null, reminderLog: [] });
  const states = ['error', 'approval', 'question', 'failing', 'interrupted', 'running', 'done', 'idle'];
  const sessions = [];
  const add = (s) => sessions.push(s);
  const mk = (id, projectId, state, agoMs, extra = {}) => ({
    id,
    projectId,
    title: TITLE_PARTS[Math.floor(r() * TITLE_PARTS.length)],
    branch: r() < 0.3 ? 'main' : r() < 0.5 ? null : 'feat/very-long-branch-name-for-overflow-check',
    state,
    stateAt: iso(agoMs),
    lastActivityAt: iso(agoMs),
    live: state !== 'interrupted',
    line2: LINE2[state](r),
    doneAt: state === 'done' ? iso(agoMs) : null,
    milestoneSaved: false,
    escalated: false,
    verified: state === 'done',
    takenOverBy: null,
    reminder: null,
    ...extra,
  });
  const p0 = projects[0].projectId;
  const remind = (i, agoMs, summary) => ({ at: iso(agoMs), causeId: `c${String(i).padStart(16, '0')}`, summary, attempt: 2, ...REMIND_RESPONSES[i % REMIND_RESPONSES.length] });
  if (!emptyAll) {
    add(mk(currentId, p0, 'running', 20_000, { title: '当前会话：重写会话监控内核与多帧读取', ratio: 0.9, reminder: remind(0, 4 * 60_000, '改了 store.js，还在引用改动前的 12/12 PASS') }));
    add(mk('ses_lvl060', p0, 'done', 40 * 60_000, { title: 'Level 0.60 session', ratio: 0.6 }));
    add(mk('ses_lvl068', p0, 'done', 41 * 60_000, { title: 'Level 0.68 session', ratio: 0.68 }));
    add(mk('ses_lvl080', p0, 'running', 42 * 60_000, { title: 'Level 0.80 session', ratio: 0.8, reminder: remind(1, 10 * 60_000, '同一段 keyframes 第 3 次改回去') }));
    // S5 (§4.6): Strata v2 lines in the snapshot move the thresholds; same badge, same tones.
    add(mk('ses_lvl046v2', p0, 'done', 43 * 60_000, { title: 'Level 0.46 session (Strata v2 lines)', ratio: 0.46, ratioShowMin: 0.45, ratioRedMin: 0.6 }));
    add(mk('ses_lvl061v2', p0, 'done', 44 * 60_000, { title: 'Level 0.61 session (Strata v2 lines)', ratio: 0.61, ratioShowMin: 0.45, ratioRedMin: 0.6 }));
    add(mk('ses_fail0', p0, 'failing', 6 * 60_000, { title: '排查旧版单帧解压截断问题', ratio: 0.79, reminder: remind(3, 7 * 60_000, 'npm test -- auth 一直失败，两次提醒没有回应'), escalated: true, failure: { command: 'npm test -- auth', exitCode: 1, at: iso(6 * 60_000), nth: 1 } }));
    add(mk('ses_appr0', p0, 'approval', 2 * 60_000, { title: '修复 Desktop 协议下 SSE 断连', ratio: 0.68 }));
    add(mk('ses_esc0', p0, 'done', 25 * 60_000, { title: '更新 README 截图', escalated: true, reminder: remind(3, 26 * 60_000, '说「截图已更新」，但没跑 e2e') }));
    add(mk('ses_done0', p0, 'done', 3 * 3_600_000, { title: 'Done session that can receive a task', reminder: remind(4, 3 * 3_600_000, '补跑 npm run verify') }));
    add(mk('ses_idle0', p0, 'idle', 3 * 3_600_000, { title: 'Idle session (never on the board)' }));
    for (let i = 0; i < 36; i++) add(mk(`ses_p0_${i}`, p0, i % 3 === 0 ? 'running' : i % 3 === 1 ? 'done' : 'idle', (i + 2) * 7 * 60_000, i % 3 === 0 && i % 2 === 0 ? { reminder: remind(i, (i + 3) * 7 * 60_000, `第 ${i} 条摘要：只写事实，单行省略`) } : {}));
    let n = 0;
    while (sessions.length < 200) {
      const project = projects[1 + (n % 29)];
      const state = states[n % states.length];
      const ratio = r() < 0.4 ? [0.66, 0.7, 0.77, 0.92][n % 4] : undefined;
      const extra = ratio !== undefined ? { ratio } : {};
      if (n % 5 === 0) extra.reminder = remind(n, Math.floor(r() * 3_600_000), 'Ran the build after editing src/app.ts, still failing on the same import');
      if (n % 17 === 0 && state === 'running') extra.escalated = true;
      add(mk(`ses_${String(n).padStart(3, '0')}`, project.projectId, state, Math.floor(r() * 26 * 3_600_000), extra));
      n++;
    }
    // Reminder log for the first project: one entry per p0 session that has a reminder, plus history.
    // M8 publicEntry shape: every reminder names its session.
    for (const s of sessions) if (s.reminder) s.reminder = { ...s.reminder, sessionId: s.id };
    const log = sessions.filter((s) => s.projectId === p0 && s.reminder).map((s) => ({ ...s.reminder }));
    for (let i = 0; i < 12; i++) log.push({ sessionId: `ses_p0_${i * 3}`, ...remind(i + 2, (5 + i) * 3_600_000, `更早的提醒 ${i}`), attempt: 2 });
    // ses_fail0 was reminded 3 times about the same cause before it was handed over: one row (user 2026-12-03).
    const failLast = log.find((e) => e.sessionId === 'ses_fail0');
    failLast.attempt = 3;
    // 0.2.3 「查看输出」: reminders 2 and 3 carry the evidence id of their check; reminder 1 was
    // written before 0.2.3 (no field, no button).
    failLast.evidenceId = 'e00000000000000a3';
    for (const [k, ago] of [[1, 9 * 60_000], [2, 8 * 60_000]]) log.push({ ...failLast, at: iso(ago), attempt: k, delivery: 'delivered', response: 'pending', responseCode: undefined, responseText: '', ...(k === 2 ? { evidenceId: 'e00000000000000a2' } : { evidenceId: undefined }) });
    projects[0].reminderLog = log.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 50);
  } else {
    add(mk(currentId, p0, 'idle', 20_000, { title: 'Only idle sessions here' }));
  }
  if (!strata) for (const s of sessions) delete s.ratio;
  for (const s of sessions) if (typeof s.ratio === 'number') s.ratioAt = iso(3 * 60_000);
  for (const s of sessions) {
    const p = projects.find((x) => x.projectId === s.projectId);
    p.sessionCount++;
    if (['error', 'approval', 'question', 'failing', 'interrupted'].includes(s.state) || s.escalated) p.counts.attention++;
    else if (s.state === 'running') p.counts.running++;
    else if (s.state === 'done') p.counts.done++;
  }
  const types = { stale: true, gap: true, loop: true, conflict: true, regress: false, relay: false, recon: false };
  return {
    v: 3,
    revision,
    reconciledAt: iso(90_000),
    eventAt: iso(5_000),
    settings: {
      refreshSeconds: 60, recentDoneHours: 24, dockEnabled: true, dockDetails: false, offerSaveToMemory: true,
      remind: { enabled: true, level: remindLevel, custom: false, envOverride: null, types, loopThreshold: 3, maxRepeats: 2 },
      otherSessionAction: 'send',
      awaySummary: true,
    },
    capabilities: { strata, strataLines: false, mem0Context: mem0, mem0Milestone: false, family: { strata: strata ? 'linked' : 'absent', mem0: mem0 ? 'linked' : 'absent' }, coldHistory: true, dispatch: true, remind: true, hostVersion: '0.2.2-rc.5' },
    projects,
    sessions,
  };
}

function sessionDetail(sessionId) {
  const now = Date.now();
  return {
    evidence: [
      { id: `${sessionId}:ev1`, status: 'failed', exitCode: 1, command: 'node --test test/zstd.test.mjs --test-name-pattern "decompresses appended session log with a very long name"', finishedAt: new Date(now - 4 * 60_000).toISOString() },
      { id: `${sessionId}:ev2`, status: 'passed', exitCode: 0, counts: { passed: 55, total: 55 }, command: 'npm run verify', finishedAt: new Date(now - 9 * 60_000).toISOString() },
      { id: `${sessionId}:ev3`, status: 'passed', exitCode: 0, command: 'git status --porcelain', finishedAt: new Date(now - 30 * 3_600_000).toISOString() },
    ],
    changes: { count: 4, added: 120, removed: 8, paths: ['plugin/test/coldlog.test.mjs', 'plugin/src/very/deeply/nested/directory/structure/with/a/really-long-file-name.js', 'SPEC.md', 'plugin/src/ui/sidebar.js'] },
    todo: [
      { text: '帧索引与尾部回溯解码', status: 'completed' },
      { text: 'Wire the realtime track into incremental reconcile without double counting sessions', status: 'in_progress' },
      { text: '写 14 项单元测试', status: 'pending' },
    ],
    folds: ['存储迁移方案', 'Cold history reader rewrite'],
  };
}

function evidenceOutput() {
  const lines = ['not ok 3 - decompresses appended session log', '  RangeError: ZSTD frame truncated at byte 14820 (expected 24112)'];
  for (let i = 0; i < 200; i++) lines.push(`    at frame ${i} (plugin/src/coldlog.js:${40 + i}:12) ${'x'.repeat(i % 5 === 0 ? 180 : 10)}`);
  lines.push('# tests 5 | pass 4 | fail 1');
  return { content: lines.join('\n'), bytes: 65536, truncated: true };
}

/* ------------------------------------------------------------------ page helpers */

// Test-side stand-in for the snapshot stream. Only the Slate events URL is faked; any other
// EventSource stays native. `window.__slatePush(snapshot)` delivers to every open stream.
function installFakeEventSource(initial) {
  const Native = window.EventSource;
  const open = new Set();
  window.__slateSnap = initial;
  window.__slateStreams = 0;
  class SlateFakeEventSource extends EventTarget {
    constructor(url, init) {
      const href = String(url);
      if (!href.includes('api/dsh-slate/events')) return new Native(url, init);
      super();
      this.url = href;
      this.readyState = 0;
      this.withCredentials = false;
      open.add(this);
      window.__slateStreams += 1;
      setTimeout(() => {
        if (this.readyState === 2) return;
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
        if (window.__slateSnap) this.__push(window.__slateSnap);
      }, 0);
    }
    __push(snapshot) {
      this.dispatchEvent(new MessageEvent('snapshot', { data: JSON.stringify(snapshot) }));
    }
    close() {
      this.readyState = 2;
      open.delete(this);
    }
  }
  SlateFakeEventSource.CONNECTING = 0;
  SlateFakeEventSource.OPEN = 1;
  SlateFakeEventSource.CLOSED = 2;
  window.EventSource = SlateFakeEventSource;
  window.__slatePush = (snapshot) => {
    window.__slateSnap = snapshot;
    for (const es of open) es.__push(snapshot);
    return open.size;
  };
}

async function dismissDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const hasMask = await page.locator('[role="dialog"], [class*="_mask_"]').first().isVisible().catch(() => false);
    if (!hasMask) break;
    const closeBtn = page
      .locator('[role="dialog"] button[aria-label*="Close"], [role="dialog"] button:has-text("知道了"), [role="dialog"] button:has-text("Got it"), [role="dialog"] button:has-text("Skip"), [role="dialog"] button:has-text("关闭")')
      .first();
    if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click().catch(() => {});
    else await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);
  }
}

async function openSlateTab(page) {
  const root = page.locator('.slate-root').first();
  if (await root.isVisible().catch(() => false)) return root;
  const expandBtn = page.locator('[data-sidebar-right-expand]').first();
  if (await expandBtn.isVisible().catch(() => false)) {
    await expandBtn.click();
    await page.waitForTimeout(300);
  }
  if (await root.isVisible().catch(() => false)) return root;
  const guideBtn = page.locator('[data-sidebar-right-guide-entry="dsh-slate"]').first();
  if (await guideBtn.isVisible().catch(() => false)) await guideBtn.click();
  else {
    const tabBtn = page.locator('button:has-text("Projects"), button:has-text("项目")').first();
    if (await tabBtn.isVisible().catch(() => false)) await tabBtn.click();
  }
  await root.waitFor({ state: 'visible', timeout: 15000 });
  return root;
}

/* ------------------------------------------------------------------ audits */

const X4_BANNED_TEXT = [/0\s*Token/i, /零\s*Token/i, /Token/, /\btight\b/i, /\bcritical\b/i, /紧/, /危/, /自动状态机/, /本日省/, /已省/, /倒计时/, /Slate/, /状态机|对账|投影|快照|指纹|证据|\bSSE\b|\bRPC\b/];

/** Runtime half of X4–X7, X13, X15 plus AC-11 structure, scoped to the visible `.slate-root`. */
async function auditView(page, label, { view, currentId }) {
  const r = await page.evaluate(({ view, currentId }) => {
    const root = [...document.querySelectorAll('.slate-root')].find((el) => el.getBoundingClientRect().width > 0);
    if (!root) return { ok: false, reason: 'no visible .slate-root' };
    const rootRect = root.getBoundingClientRect();
    const parseRgb = (raw) => {
      const m = String(raw || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/);
      if (!m) return null;
      const a = m[4] === undefined ? 1 : parseFloat(m[4]);
      return a === 0 ? null : { r: +m[1], g: +m[2], b: +m[3] };
    };
    const colors = [];
    const breakAll = [];
    const overflow = [];
    const progress = [];
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (cs.wordBreak === 'break-all') breakAll.push(el.className);
      if (el.tagName === 'PROGRESS' || el.tagName === 'METER' || el.getAttribute('role') === 'progressbar') progress.push(el.tagName);
      // X7: the one allowed bar is the checklist's `.slate-ck-bar` in the project card.
      const inCkBar = el.parentElement?.matches?.('.sl-pcard .sl-ck-prog > .slate-ck-bar[role="img"]');
      if (/%/.test(el.style?.width || '') && !inCkBar) progress.push(`inline width ${el.style.width} on ${el.className}`);
      if (el.matches('.slate-ck-bar') && !el.matches('.sl-pcard .sl-ck-prog > .slate-ck-bar')) progress.push('checklist bar outside the project card');
      if (el.matches('.slate-ck-bar') && el.closest('.sl-row-wrap, .sl-detail, .sl-chips')) progress.push('checklist bar inside a session row');
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > rootRect.right + 1 && !el.closest('.sl-output-box')) overflow.push(`${el.tagName}.${el.className} +${Math.round(rect.right - rootRect.right)}`);
      const isIce = el.matches('.slate-glyph.is-success, .slate-glyph.is-success *');
      for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'borderBottomColor', 'outlineColor']) {
        const c = parseRgb(cs[prop]);
        if (!c || isIce) continue;
        if (c.g > c.r + 14 && c.g > c.b + 14) colors.push(`green ${prop} ${cs[prop]} ${el.className}`);
        if (c.b > c.r + 14 && c.b > c.g + 10) colors.push(`blue ${prop} ${cs[prop]} ${el.className}`);
      }
    }
    const rows = [...root.querySelectorAll('.sl-row')].map((row) => {
      const wrap = row.closest('.sl-row-wrap');
      const l1 = row.querySelector('.sl-line1');
      const l2 = row.querySelector('.sl-line2');
      const rl = row.querySelector('.sl-remind');
      return {
        id: wrap.getAttribute('data-session-id'),
        state: wrap.getAttribute('data-state'),
        section: wrap.closest('.sl-sec')?.getAttribute('data-section') || '',
        h: row.getBoundingClientRect().height,
        children: row.children.length,
        remind: row.getAttribute('data-remind') === 'true',
        rl: rl ? rl.getBoundingClientRect().height : -1,
        rlFont: rl ? parseFloat(getComputedStyle(rl).fontSize) : 0,
        rlText: rl ? rl.textContent : '',
        escalated: wrap.getAttribute('data-escalated') === 'true',
        up: Boolean(wrap.querySelector('.sl-line1 .sl-up')),
        l1: l1 ? l1.getBoundingClientRect().height : -1,
        l2: l2 ? l2.getBoundingClientRect().height : -1,
        titleFont: parseFloat(getComputedStyle(row.querySelector('.sl-title')).fontSize),
        l2Font: l2 ? parseFloat(getComputedStyle(l2).fontSize) : 0,
        ratio: wrap.querySelector('.sl-ratio')?.textContent || '',
        ratioTone: wrap.querySelector('.sl-ratio')?.getAttribute('data-tone') || '',
        ratioTitle: wrap.querySelector('.sl-ratio')?.getAttribute('title') || '',
        ratioAria: wrap.querySelector('.sl-ratio')?.getAttribute('aria-label') || '',
        ratioColor: wrap.querySelector('.sl-ratio') ? getComputedStyle(wrap.querySelector('.sl-ratio')).color : '',
        bar: getComputedStyle(wrap).borderLeftColor,
        attention: wrap.getAttribute('data-attention') || '',
      };
    });
    const sections = [...root.querySelectorAll('.sl-sec')].map((sec) => ({
      id: sec.getAttribute('data-section'),
      rows: sec.querySelectorAll('.sl-row').length,
      content: sec.querySelectorAll('.sl-row, .sl-chip, .sl-rl, .sl-rl-off, .sl-done-line').length,
      collapsed: sec.querySelector('.sl-sec-head')?.getAttribute('aria-expanded') === 'false',
    }));
    // P4 block order (§4.2.1): direct children of the view.
    const blocks = [...(root.querySelector('.sl-view')?.children || [])].map((el) => el.getAttribute('data-section') || (el.classList.contains('sl-empty') ? 'empty' : el.className));
    const ck = root.querySelector('.sl-pcard .sl-ck');
    const bar = root.querySelector('.slate-ck-bar');
    const checklist = ck
      ? {
          count: ck.querySelector('.sl-ck-count')?.textContent || '',
          file: ck.querySelector('.sl-ck-file')?.textContent || '',
          fileTitle: ck.querySelector('.sl-ck-file')?.getAttribute('title') || '',
          fileFont: parseFloat(getComputedStyle(ck.querySelector('.sl-ck-file')).fontSize),
          items: [...ck.querySelectorAll('.sl-ck-item')].map((li) => ({ index: Number(li.getAttribute('data-index')), done: li.getAttribute('data-done') === 'true', next: li.getAttribute('data-next') === 'true', tags: [...li.querySelectorAll('.sl-ck-tag')].map((x) => x.textContent), font: parseFloat(getComputedStyle(li).fontSize) })),
          gaps: [...ck.querySelectorAll('.sl-ck-gap')].map((g) => g.textContent),
          barRatio: bar ? bar.firstElementChild.getBoundingClientRect().width / bar.getBoundingClientRect().width : -1,
          barH: bar ? bar.getBoundingClientRect().height : -1,
          barRole: bar?.getAttribute('role') || '',
          barLabel: bar?.getAttribute('aria-label') || '',
        }
      : null;
    const chips = [...root.querySelectorAll('.sl-chip')].map((c) => ({ id: c.getAttribute('data-session-id'), up: Boolean(c.querySelector('.sl-up')), h: c.getBoundingClientRect().height, font: parseFloat(getComputedStyle(c).fontSize) }));
    const hint = root.querySelector('.sl-ck-hint');
    const hintInfo = hint ? { text: hint.querySelector('.sl-ck-hint-text').textContent, buttons: [...hint.querySelectorAll('.sl-ck-hint-btn')].map((b) => b.textContent), font: parseFloat(getComputedStyle(hint).fontSize), color: getComputedStyle(hint).color } : null;
    const probe = document.createElement('span');
    probe.style.color = 'var(--dsw-alias-state-error-primary)';
    root.appendChild(probe);
    const errorColor = getComputedStyle(probe).color;
    probe.style.color = 'var(--dsw-alias-state-warn-primary)';
    const warnColor = getComputedStyle(probe).color;
    probe.remove();
    return {
      ok: true,
      view: root.querySelector('.sl-view')?.getAttribute('data-view') || '',
      width: Math.round(rootRect.width),
      headH: root.querySelector('.sl-head').getBoundingClientRect().height,
      hOverflow: Math.max(root.scrollWidth - root.clientWidth, root.querySelector('.sl-body').scrollWidth - root.querySelector('.sl-body').clientWidth),
      text: root.innerText,
      // Interface copy only: session titles, goals, commands and outputs are user data.
      chromeText: (() => {
        const clone = root.cloneNode(true);
        clone
          .querySelectorAll('.sl-title, .sl-line2, .sl-proj-prefix, .sl-branch, .sl-ev-text, .sl-output-box, .sl-path-list, .sl-todo-text, [data-block="folds"] li, .sl-bg-body, .sl-pc-bg-v, .sl-pc-name, .sl-pc-meta, .sl-ck-text, .sl-ck-file, .sl-chip-t, .sl-rl-subj, .sl-rl-meta, .sl-code, .sl-file, .sl-remind-resp, .sl-done-titles, input, textarea')
          .forEach((el) => el.remove());
        // §4.11 #6: "Slate" only in the reminder-log title and the reminder line prefix.
        clone.querySelectorAll('.sl-remind-pre').forEach((el) => el.remove());
        clone.querySelectorAll('[data-section="remind-log"] .sl-sec-head > span:first-child').forEach((el) => {
          el.textContent = el.textContent.replace(/^Slate /, '');
        });
        // Kind names are plain words since 2026-12-03 (no 对账 left to allow).
        return clone.textContent;
      })(),
      colors: colors.slice(0, 8),
      breakAll,
      progress,
      overflow: overflow.slice(0, 8),
      rows,
      sections,
      errorColor,
      warnColor,
      blocks,
      checklist,
      chips,
      hint: hintInfo,
      bars: root.querySelectorAll('.slate-ck-bar').length,
      emptyText: root.querySelector('.sl-empty')?.textContent || '',
      currentId,
      expectView: view,
    };
  }, { view, currentId });
  assert.equal(r.ok, true, `[${label}] ${r.reason || ''}`);
  assert.equal(r.view, view, `[${label}] expected view ${view}, got ${r.view}`);
  assert.ok(Math.abs(r.headH - 32) <= 1, `[${label}] header must be 32px, got ${r.headH}`);
  assert.ok(r.hOverflow <= 1, `[${label}] horizontal overflow ${r.hOverflow}px at width ${r.width}`);
  assert.deepEqual(r.overflow, [], `[${label}] elements past the right edge`);
  assert.deepEqual(r.colors, [], `[${label}] X5 green / blue colours`);
  assert.deepEqual(r.breakAll, [], `[${label}] X6 word-break: break-all`);
  assert.deepEqual(r.progress, [], `[${label}] X7 progress elements`);
  for (const re of X4_BANNED_TEXT) assert.equal(re.test(r.chromeText), false, `[${label}] X4 DOM text matches ${re}`);
  assert.ok(r.rows.length > 0 || r.emptyText, `[${label}] no rows and no empty text`);
  assert.ok(r.bars <= 1, `[${label}] X7 only one checklist bar`);
  for (const row of r.rows) {
    // X15: 2 lines at 54 ±1 px, or 2 lines + 1 reminder line at 74 ±1 px.
    const expectH = row.remind ? 74 : 54;
    assert.ok(Math.abs(row.h - expectH) <= 1, `[${label}] X15 row ${row.id} height ${row.h} (expected ${expectH})`);
    assert.equal(row.children, row.remind ? 3 : 2, `[${label}] X15 row ${row.id} must have ${row.remind ? 3 : 2} lines`);
    assert.ok(row.l1 <= 20.5 && row.l2 <= 18.5, `[${label}] X15 row ${row.id} line heights ${row.l1}/${row.l2}`);
    if (row.remind) {
      assert.ok(row.rl <= 18.5 && row.rl >= 17.5, `[${label}] X15 reminder line of ${row.id} is one 18px line, got ${row.rl}`);
      assert.equal(row.rlFont, 12, `[${label}] reminder line font 12px`);
      assert.match(row.rlText, /^Slate · .+ → .+/, `[${label}] reminder line text ${row.rlText}`);
    }
    if (row.escalated) assert.equal(row.up, true, `[${label}] escalated row ${row.id} carries ↑`);
    assert.equal(row.titleFont, 14, `[${label}] title font 14px`);
    assert.equal(row.l2Font, 12, `[${label}] line 2 font 12px`);
    if (row.ratio) {
      assert.match(row.ratio, /^\d{2,3}%$/, `[${label}] level must be a bare number`);
      assert.equal(row.ratioColor, row.ratioTone === 'error' ? r.errorColor : r.warnColor, `[${label}] level colour`);
      // §4.6 / AC-13: hover and aria text name the number and when it was read.
      assert.match(row.ratioTitle, /^(?:上下文已用 \d{2,3}%（.+读取）|Context \d{2,3}% \(read .+\))$/, `[${label}] level title ${row.ratioTitle}`);
      assert.equal(row.ratioAria, row.ratioTitle, `[${label}] level aria-label`);
    }
    if (row.attention === 'error' || row.attention === 'warning') assert.equal(row.bar, row.attention === 'error' ? r.errorColor : r.warnColor, `[${label}] 2px bar colour for ${row.id}`);
  }
  const ids = r.rows.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, `[${label}] AC-11 a session appears twice`);
  // X13: the mounted session's row never shows a level.
  const cur = r.rows.find((x) => x.id === currentId);
  if (cur) assert.equal(cur.ratio, '', `[${label}] X13 current row shows ${cur.ratio}`);
  for (const sec of r.sections) if (!sec.collapsed) assert.ok(sec.content > 0, `[${label}] empty section ${sec.id} must be hidden`);
  if (view === 'current' && r.blocks.length) {
    const order = ['away', 'project', 'need', 'running', 'remind-log', 'done', 'empty'];
    const seen = r.blocks.filter((b) => order.includes(b));
    assert.deepEqual(seen, r.blocks, `[${label}] unknown block in This project: ${r.blocks}`);
    assert.deepEqual(seen, [...seen].sort((a, b) => order.indexOf(a) - order.indexOf(b)), `[${label}] AC-11 P4 order ${seen}`);
    assert.equal(r.rows.some((x) => x.state === 'idle'), false, `[${label}] idle in This project`);
    const chipIds = new Set(r.chips.map((c) => c.id));
    assert.equal(r.rows.some((x) => x.section === 'running' && chipIds.has(x.id)), false, `[${label}] AC-11 a session is both in needs-you and running`);
    for (const c of r.chips) assert.equal(c.font, 12, `[${label}] chip font 12px`);
  }
  if (view === 'all') {
    assert.equal(r.rows.some((x) => x.state === 'idle'), false, `[${label}] idle in All`);
    if (r.rows.length) assert.deepEqual(r.sections.map((x) => x.id), ['attention', 'running', 'done'], `[${label}] All groups`);
    else assert.equal(r.sections.length, 0, `[${label}] empty All shows no group headers`);
  }
  return r;
}


/* ------------------------------------------------------------------ README showcase (--readme-shots) */

/**
 * A small, plain project for the README screenshots: one web shop, a 14-item checklist, sessions
 * in every board section and a reminder log with the different outcomes. Titles follow the
 * page language. Fixture data only; no real paths or names.
 */
function buildShowcaseSnapshot({ currentId, locale, now = Date.now(), revision = 1 }) {
  const t = (zh, en) => (locale === 'zh' ? zh : en);
  const iso = (agoMs) => new Date(now - agoMs).toISOString();
  const MIN = 60_000;
  const HOUR = 3_600_000;
  const pid = 'p5c0e7a91b2d34f60';
  const texts = [
    ['搭建项目', 'Set up the project'], ['登录页', 'Login page'], ['商品列表', 'Product list'], ['商品详情页', 'Product detail page'],
    ['购物车', 'Cart'], ['含税合计', 'Cart totals with tax'], ['结算表单', 'Checkout form'], ['订单历史', 'Order history'],
    ['订单历史分页', 'Order history pagination'], ['优惠码', 'Coupon codes'], ['搜索', 'Search'], ['邮件回执', 'Email receipts'],
    ['管理后台', 'Admin dashboard'], ['发布 1.0', 'Release 1.0'],
  ];
  const items = texts.map(([zh, en], i) => ({ index: i + 1, text: t(zh, en), done: i < 9, dispatched: i === 10 }));
  const checklist = ckField(items);
  const entry = (sessionId, agoMin, kind, delivery, responseCode, summary, extra = {}) => ({
    // A cause id the Host would accept (c + 16 hex), so 知道了 shows (0.2.1).
    at: iso(agoMin * MIN), sessionId, causeId: `c${createHash('sha256').update(`${sessionId}\u0000${kind}`).digest('hex').slice(0, 16)}`, kind, delivery, attempt: 1, summary,
    response: responseCode ? (responseCode === 'escalated' ? 'escalated' : responseCode === 'none' ? 'none' : 'ok') : 'pending',
    responseCode: responseCode || undefined, responseText: '', ...extra,
  });
  const log = [
    entry(currentId, 3, 'stale', 'delivered', 'rerun-pass', t('改了 src/cart.js，还在用改动前 npm test 的通过结果', 'Changed src/cart.js after npm test passed')),
    entry('ses_fail', 9, 'gap', 'delivered', 'escalated', t('改了 src/totals.js，之后没有跑验证', 'Changed src/totals.js, no check afterwards'), { attempt: 2 }),
    entry('ses_fail', 31, 'gap', 'delivered', null, t('改了 src/totals.js，之后没有跑验证', 'Changed src/totals.js, no check afterwards')),
    entry('ses_search', 14, 'conflict', 'sent', null, t('和「添加优惠码」同时改了 src/search.js', 'Also changed src/search.js in "Add coupon codes"')),
    entry('ses_date', 38, 'loop', 'delivered', 'stopped', t('npm test -- dates 换了参数仍失败 3 次', 'npm test -- dates failed 3 times with new arguments')),
    entry('ses_hist', 72, 'gap', 'delivered', 'check-pass', t('改了 src/history.js，之后没有跑验证', 'Changed src/history.js, no check afterwards')),
    entry('ses_hist', 130, 'regress', 'delivered', 'fixed', t('npm test 在「升级依赖」通过，这里失败', 'npm test passed in "Bump dependencies", fails here')),
    entry('ses_deps', 190, 'stale', 'delivered', 'none', t('改了 package.json，还在用改动前 npm run build 的通过结果', 'Changed package.json after npm run build passed')),
  ];
  const latest = (sid) => log.find((e) => e.sessionId === sid) || null;
  const sessions = [];
  const add = (id, state, agoMs, title, line2, extra = {}) => sessions.push({
    id, projectId: pid, title, branch: extra.branch ?? null, state, stateAt: iso(agoMs), lastActivityAt: iso(agoMs), live: true, line2,
    doneAt: state === 'done' ? iso(agoMs) : null, milestoneSaved: false, escalated: false, verified: state === 'done', takenOverBy: null,
    reminder: latest(id), ...extra,
  });
  add(currentId, 'running', 20_000, t('添加优惠码', 'Add coupon codes'), { kind: 'todo', text: t('todo 2/4 · 结算时校验优惠码', 'todo 2/4 · Validate the code at checkout') }, { branch: 'feat/coupons', ratio: 0.42 });
  add('ses_appr', 'approval', 2 * MIN, t('修复登录跳转', 'Fix login redirect'), { kind: 'approval', text: 'git push origin fix/login-redirect' });
  add('ses_fail', 'failing', 6 * MIN, t('重构购物车合计', 'Refactor cart totals'), { kind: 'failing', text: 'exit 1 · npm test' }, { escalated: true, escalatedAt: iso(5 * MIN) });
  add('ses_q', 'question', 11 * MIN, t('选一个图表库', 'Pick a chart library'), { kind: 'question', text: t('用 Chart.js 还是 ECharts？', 'Chart.js or ECharts?') });
  add('ses_search', 'running', 40_000, t('加快搜索', 'Speed up search'), { kind: 'progress', text: t('给商品名加索引，再对比查询耗时。', 'Adding an index on product names, then comparing query times.') }, { ratio: 0.71 });
  add('ses_readme', 'running', 90_000, t('更新 README', 'Update README'), { kind: 'todo', text: t('todo 1/3 · 补安装说明', 'todo 1/3 · Install section') });
  add('ses_hist', 'done', 45 * MIN, t('订单历史分页', 'Order history pagination'), { kind: 'evidence', text: '42/42 PASS · npm test' });
  add('ses_date', 'done', 70 * MIN, t('修正日期格式', 'Fix date format'), { kind: 'evidence', text: '18/18 PASS · npm test -- dates' });
  add('ses_deps', 'done', 3 * HOUR, t('升级依赖', 'Bump dependencies'), { kind: 'evidence', text: 'npm run build' }, { verified: false });
  add('ses_idle', 'idle', 5 * HOUR, t('看看日志', 'Look at the logs'), { kind: 'none', text: '' });
  for (const sx of sessions) if (typeof sx.ratio === 'number') sx.ratioAt = iso(2 * MIN);
  const counts = { attention: 0, running: 0, done: 0 };
  for (const sx of sessions) {
    if (['error', 'approval', 'question', 'failing', 'interrupted'].includes(sx.state) || sx.escalated) counts.attention++;
    else if (sx.state === 'running') counts.running++;
    else if (sx.state === 'done') counts.done++;
  }
  return {
    v: 3,
    revision,
    reconciledAt: iso(40_000),
    eventAt: iso(5_000),
    settings: {
      refreshSeconds: 60, recentDoneHours: 24, dockEnabled: true, dockDetails: false, offerSaveToMemory: true,
      remind: { enabled: true, level: 'standard', custom: false, envOverride: null, types: { stale: true, gap: true, loop: true, conflict: true, regress: true, relay: false, recon: false }, loopThreshold: 3, maxRepeats: 2 },
      otherSessionAction: 'send',
      awaySummary: true,
    },
    // No `mem0Context`: Mem0 0.5.0 has no project-background interface, so the README shows
    // what real users see — no background line on the project card (user 2026-12-01).
    capabilities: { strata: true, strataLines: false, mem0Context: false, mem0Milestone: false, family: { strata: 'linked', mem0: 'installed' }, coldHistory: true, dispatch: true, remind: true, hostVersion: '0.2.2-rc.5' },
    projects: [{
      projectId: pid, name: 'shop-web', kind: 'git', revision: 3,
      mode: 'auto', detectedMode: 'code', effectiveMode: 'code',
      rulesCount: 1, suggestionsCount: 1, rulesFileError: false,
      background: null,
      counts, branch: 'main', sessionCount: sessions.length, checklist, reminderLog: log,
    }],
    sessions,
  };
}

/** The README screenshots (SPEC FR-22) for one locale × theme. Hints are cropped one by one and stacked later. */
async function readmeShots({ page, root, push, settle, setWidth, setView, locale, theme, currentId, dir, revision }) {
  const combo = `${locale}-${theme}`;
  const snap = () => buildShowcaseSnapshot({ currentId, locale, revision: ++revision.n });
  const panel = page.locator('.slate-root').first();
  await setWidth(420);
  await setView('current');
  await push(snap());
  await settle();
  await page.waitForTimeout(400);
  // Every scene in both languages, so each README shows only its own language (file names carry -zh- / -en-).
  await panel.screenshot({ path: join(dir, `board-${combo}.png`) });
  // EDIT_HERE_SHOTS_DIR (optional, user 2026-12-02): the checklist item hover row and, when
  // the build has it, the composer after "在此会话中修改". Screenshots only, no assertions, so
  // an older build gives the "before" pair.
  if (process.env.EDIT_HERE_SHOTS_DIR) {
    const ehDir = process.env.EDIT_HERE_SHOTS_DIR;
    await mkdir(ehDir, { recursive: true });
    await push(snap());
    await settle();
    const card = root.locator('[data-section="project"]');
    const item = card.locator('.sl-ck-item[data-next="true"]').first();
    await item.hover();
    await page.waitForTimeout(300);
    const cb = await card.boundingBox();
    await page.screenshot({ path: join(ehDir, `hover-${combo}.png`), clip: { x: cb.x - 8, y: cb.y - 8, width: cb.width + 16, height: cb.height + 16 } });
    const edit = item.locator('[data-action="ck-edit-here"]');
    if (await edit.count()) {
      await edit.click();
      await page.waitForTimeout(300);
      const composer = page.locator('[contenteditable="true"]').last();
      const comp = await composer.boundingBox();
      if (comp) await page.screenshot({ path: join(ehDir, `filled-${combo}.png`), clip: { x: comp.x - 12, y: comp.y - 12, width: Math.min(comp.width + 24, 900), height: comp.height + 24 } });
      await composer.click();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
      await page.keyboard.press('Backspace');
    }
    await page.mouse.move(2, 2);
  }
  if (theme === 'light') {
    await root.locator('[data-section="remind-log"]').screenshot({ path: join(dir, `reminder-log-${combo}.png`) });
    // 0.2.5: capture project mode switcher + project rules/suggestions drawer, and "This is wrong" quick rules.
    {
      const card = root.locator('[data-section="project"]');
      const modeBtn = card.locator('[data-action="project-mode"]');
      if (await modeBtn.count()) {
        await modeBtn.click();
        await card.locator('[data-mode-picker="true"]').waitFor({ state: 'visible', timeout: 3000 });
      }
      const rulesBtn = card.locator('[data-section="project-rules"] .sl-rules-bar');
      if (await rulesBtn.count()) {
        await rulesBtn.click();
        await card.locator('[data-rules-drawer="true"]').waitFor({ state: 'visible', timeout: 3000 });
      }
      await settle();
      await card.screenshot({ path: join(dir, `rules-card-${combo}.png`) });
      if (await rulesBtn.count()) await rulesBtn.click();
      if (await modeBtn.count()) await modeBtn.click();
      await settle();

      const logSec = root.locator('[data-section="remind-log"]');
      const firstRow = logSec.locator('.sl-rl').first();
      const wrongBtn = firstRow.locator('[data-action="report-wrong"]');
      if (await wrongBtn.count()) {
        await wrongBtn.click();
        await firstRow.locator('.sl-wrong-box').waitFor({ state: 'visible', timeout: 3000 });
        await firstRow.locator('.sl-quick-btn').first().waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
        await settle();
        await firstRow.screenshot({ path: join(dir, `wrong-box-${combo}.png`) });
        await wrongBtn.click();
        await settle();
      }
    }
    // REMIND_LOG_SHOTS_DIR (optional, user 2026-12-03): the log with the handed-over problem opened.
    if (process.env.REMIND_LOG_SHOTS_DIR) {
      const rlDir = process.env.REMIND_LOG_SHOTS_DIR;
      await mkdir(rlDir, { recursive: true });
      const logSec = root.locator('[data-section="remind-log"]');
      await logSec.screenshot({ path: join(rlDir, `board-reminder-log-${combo}.png`) });
      const more = logSec.locator('.sl-rl[data-status="handed"] .sl-rl-more').first();
      await more.click();
      await page.waitForTimeout(200);
      await logSec.screenshot({ path: join(rlDir, `board-reminder-log-open-${combo}.png`) });
      await more.click();
      await page.mouse.move(2, 2);
    }
    const hints = [
      { status: 'nofile', file: null, section: null, manual: false, hint: 'nofile' },
      { status: 'nobox', file: 'SPEC.md', section: null, manual: false, hint: 'nobox' },
      { status: 'nosection', file: 'PROGRESS.md', section: locale === 'zh' ? '里程碑' : 'Milestones', manual: true, hint: 'nosection' },
    ];
    for (const [i, hnt] of hints.entries()) {
      const sx = snap();
      sx.projects[0].checklist = { done: 0, total: 0, next: null, window: [], truncated: false, ...hnt };
      sx.projects[0].revision += i + 1;
      await push(sx);
      await settle();
      const card = root.locator('[data-section="project"]');
      await card.locator(`[data-hint="${hnt.hint}"]`).waitFor({ state: 'visible', timeout: 3000 });
      await card.screenshot({ path: join(dir, `hint-${locale}-${i + 1}-${hnt.hint}.png`) });
    }
    // Come-back summary: away 2 h, checklist 7 → 9 while away.
    const sx = snap();
    await push(sx);
    const nowMs = Date.now();
    await page.evaluate((st) => {
      localStorage.setItem('dsh-slate:away', JSON.stringify(st));
      window.dispatchEvent(new StorageEvent('storage', { key: 'dsh-slate:away' }));
    }, { v: 1, windows: {}, last: { since: nowMs - 2 * 3_600_000 - 60_000, until: nowMs - 60_000, checklist: { [sx.projects[0].projectId]: 7 }, dismissed: false } });
    await push(snap()); // the first snapshot after coming back gives the checklist count then
    await root.locator('.sl-away').waitFor({ state: 'visible', timeout: 3000 });
    await settle();
    const a = await root.locator('.sl-away').boundingBox();
    const c = await root.locator('[data-section="project"]').boundingBox();
    const p = await panel.boundingBox();
    await page.screenshot({ path: join(dir, `away-summary-${combo}.png`), clip: { x: p.x, y: a.y - 8, width: p.width, height: c.y + c.height - a.y + 16 } });
    await page.evaluate(() => localStorage.removeItem('dsh-slate:away'));
    // AWAY_FIX_SHOTS_DIR (optional, user 2026-12-01): the reported case — away 3 hours with
    // nothing happening, one session finishing 3 minutes after coming back. Screenshot only, no
    // assertions, so the same scene can be taken on an older build for a before / after pair.
    if (process.env.AWAY_FIX_SHOTS_DIR) {
      const fixDir = process.env.AWAY_FIX_SHOTS_DIR;
      await mkdir(fixDir, { recursive: true });
      const t0 = Date.now();
      const until = t0 - 3 * 60_000;
      const since = until - 3 * 3_600_000 - 39 * 60_000;
      const old = new Date(since - 40 * 60_000).toISOString();
      const q = snap();
      for (const x of q.sessions) {
        x.stateAt = old;
        if (x.doneAt) x.doneAt = old;
      }
      const lateDone = q.sessions.find((x) => x.state === 'done');
      if (lateDone) lateDone.doneAt = lateDone.stateAt = new Date(t0 - 10_000).toISOString();
      for (const e of q.projects[0].reminderLog || []) e.at = old;
      const ck = q.projects[0].checklist && Number.isInteger(q.projects[0].checklist.done) ? q.projects[0].checklist.done : 0;
      await push(q);
      await page.evaluate((st) => {
        localStorage.setItem('dsh-slate:away', JSON.stringify(st));
        window.dispatchEvent(new StorageEvent('storage', { key: 'dsh-slate:away' }));
      }, { v: 1, windows: {}, last: { since, until, checklist: { [q.projects[0].projectId]: ck }, dismissed: false } });
      await page.waitForTimeout(600);
      await settle();
      const pb = await panel.boundingBox();
      const cb = await root.locator('[data-section="project"]').boundingBox();
      await page.screenshot({ path: join(fixDir, `quiet-absence-${combo}.png`), clip: { x: pb.x, y: pb.y, width: pb.width, height: Math.min(cb.y + cb.height - pb.y + 16, 560) } });
      await page.evaluate(() => localStorage.removeItem('dsh-slate:away'));
    }
  }
}

/* ------------------------------------------------------------------ main */

async function main() {
  const keepShotsArg = process.argv.find((a) => a.startsWith('--keep-screenshots='));
  const keepShotsDir = keepShotsArg ? resolve(keepShotsArg.split('=')[1]) : '';
  // --readme-shots=<dir>: only take the README screenshots from the showcase fixture (no matrix).
  const readmeArg = process.argv.find((a) => a.startsWith('--readme-shots='));
  const readmeDir = readmeArg ? resolve(readmeArg.split('=')[1]) : '';
  const preSnapshot = snapshotExistingDsh();
  const tmpBase = join(REPO_ROOT, '.tmp');
  await mkdir(tmpBase, { recursive: true });
  const runDir = await mkdtemp(join(tmpBase, 'ui-stress-'));
  const dshHome = join(runDir, 'dsh-home');
  const ws = join(runDir, 'workspace');
  const shotsDir = keepShotsDir || join(runDir, 'shots');
  await mkdir(ws, { recursive: true });
  await mkdir(shotsDir, { recursive: true });

  let web = null;
  let browser = null;
  const errors = [];
  const checks = [];
  const pass = (name) => {
    checks.push(name);
    console.log(`  ✓ ${name}`);
  };

  try {
    const env = { ...process.env, DSH_HOME: dshHome };
    execFileSync(DSH_BIN, ['--profile', STRESS_PROFILE, '--from-default-profile', 'web', '--help'], { env, stdio: 'ignore' });
    execFileSync(DSH_BIN, ['plugin', '--profile', STRESS_PROFILE, 'add', `link:${PLUGIN_ROOT}`], { env, stdio: 'ignore' });
    await writeFile(join(dshHome, 'profiles', STRESS_PROFILE, 'cordis.patch.yml'), DUMMY_MODEL_PATCH, 'utf8');
    web = await startWebServer({ dshHome, cwd: ws });
    assert.deepEqual(web.warnings, [], `host activation warnings: ${web.warnings.join('\n')}`);

    const { chromium } = await loadPlaywright();
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      args: ['--use-mock-keychain', '--password-store=basic'],
      ...(executablePath ? { executablePath } : {}),
    });

    for (const theme of ['light', 'dark']) {
      for (const locale of ['zh', 'en']) {
        const combo = `${locale}-${theme}`;
        console.log(`[ui-stress] ${combo}`);
        const context = await browser.newContext({ viewport: { width: 1600, height: readmeDir ? 1180 : 1000 }, deviceScaleFactor: readmeDir ? 2 : 1, colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
        const page = await context.newPage();
        page.on('pageerror', (err) => errors.push(`[${combo}] pageerror ${err}`));
        page.on('crash', () => console.error(`[${combo}] page crashed`));
        page.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(`[${combo}] console ${msg.text()}`);
        });

        // RPC stand-in. `rpc.mode` lets a step make one endpoint fail.
        const rpc = { snapshot: null, calls: [], mode: {}, delay: {} };
        await page.route('**/api/dsh-slate/rpc', async (route) => {
          const { endpoint, payload } = JSON.parse(route.request().postData() || '{}');
          rpc.calls.push({ endpoint, payload });
          if (rpc.delay[endpoint]) await new Promise((r) => setTimeout(r, rpc.delay[endpoint]));
          const fail = rpc.mode[endpoint];
          if (fail) return route.fulfill({ json: { ok: false, error: { code: fail, message: fail === 'slate/conflict' ? 'revision mismatch' : 'boom' } } });
          let value = {};
          if (endpoint === 'getSnapshot') value = rpc.snapshot;
          else if (endpoint === 'getSessionDetail') value = sessionDetail(payload.sessionId);
          else if (endpoint === 'getEvidenceOutput') value = evidenceOutput();
          else if (endpoint === 'refresh') value = { accepted: true };
          else if (endpoint === 'presence') value = {};
          else if (endpoint === 'getChecklist') value = rpc.fullChecklist || { file: 'PROGRESS.md', section: null, items: ckItems(30, 12), truncated: false };
          else if (endpoint === 'setChecklistSource' || endpoint === 'clearChecklistSource' || endpoint === 'setChecklistHint') value = { revision: 0, project: null };
          else if (endpoint === 'askChecklist') value = rpc.askReply || { delivery: 'prompted', sessionId: payload.sessionId };
          else if (endpoint === 'resolveProject') value = { projectId: rpc.resolveProjectId || '' };
          else if (endpoint === 'dispatchFix') value = { sessionId: rpc.currentId };
          else if (endpoint === 'dispatchSession') value = { sessionId: payload.targetSessionId || rpc.currentId, reused: true };
          else if (endpoint === 'spawnTakeover') value = { sessionId: rpc.currentId };
          else if (endpoint === 'acknowledgeReminder') value = { acknowledged: true, escalated: false };
          // 0.2.2 (§5.2): 知道了 on a failing / error row; 在原会话修复 / 处理 (preview: the prompt only).
          else if (endpoint === 'acknowledgeState') value = { acknowledged: true, state: 'idle', escalated: false };
          else if (endpoint === 'dispatchFixInPlace') value = payload.preview === true ? { sessionId: payload.sessionId, prompt: rpc.previewPrompt || 'preview' } : { sessionId: rpc.currentId, replied: true, escalated: false };
          else if (endpoint === 'getRules') {
            value = {
              projectId: payload?.projectId || '',
              version: 2,
              fileError: false,
              rules: [
                { id: 'u.demo01', type: 'pathClass', match: { glob: ['reports/**/*.pdf'] }, effect: { class: 'doc' }, source: 'user', enabled: true },
              ],
              suggestions: [
                { id: 'cand.demo01', projectId: payload?.projectId || '', status: 'suggestion', rule: { type: 'pathClass', match: { glob: ['exports/**/*.csv'] }, effect: { class: 'doc' } } },
              ],
              watching: [],
              history: [],
              bugs: [],
            };
          } else if (endpoint === 'getQuickRules') {
            const isZh = locale === 'zh';
            value = {
              quickRules: [
                { id: 'qr-ext', label: isZh ? '忽略 reports/** 下的文件' : 'Ignore files under reports/**', rule: { type: 'pathClass', match: { glob: ['reports/**'] }, effect: { class: 'ignore' } } },
                { id: 'qr-mode', label: isZh ? '切本项目为「通用任务」模式' : 'Switch this project to General task', rule: { type: 'projectMode', match: { project: true }, effect: { mode: 'general' } } },
              ],
            };
          } else if (endpoint === 'setProjectMode') value = { projectId: payload?.projectId || '', mode: payload?.mode || 'auto', detectedMode: 'code', effectiveMode: payload?.mode === 'general' ? 'general' : 'code' };
          else if (endpoint === 'reportWrongReminder') value = { closed: true, feedbackId: 'fb_demo', quickRules: [] };
          else if (endpoint === 'applyQuickRule' || endpoint === 'acceptSuggestion') value = { rule: payload?.rule || {}, version: 3 };
          else if (endpoint === 'revokeRule' || endpoint === 'restoreRule') value = { ok: true, version: 3 };
          else if (endpoint === 'dismissSuggestion') value = { ok: true };
          else return route.fulfill({ json: { ok: false, error: { code: 'slate/unknown-endpoint', message: endpoint } } });
          return route.fulfill({ json: { ok: true, value } });
        });
        await page.addInitScript(installFakeEventSource, null);
        await page.addInitScript((l) => {
          try {
            localStorage.setItem('dsh-slate:locale', l);
            if (!sessionStorage.getItem('slate-stress-init')) {
              localStorage.removeItem('dsh-slate:view');
              localStorage.removeItem('dsh-slate:collapsed');
              sessionStorage.setItem('slate-stress-init', '1');
            }
          } catch {}
        }, locale);

        await page.goto(web.url, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);
        await dismissDialogs(page);
        const root = await openSlateTab(page);
        const currentId = await root.getAttribute('data-slate-session');
        assert.ok(currentId, 'sidebar must expose the mounted session id');
        rpc.currentId = currentId;
        assert.equal(await page.evaluate(() => window.__slateStreams), 1, 'one snapshot stream per window');

        const settle = async () => {
          await page.mouse.move(2, 500);
          await page.evaluate(() => document.activeElement && document.activeElement !== document.body && document.activeElement.blur());
          await page.waitForTimeout(260);
        };
        const push = async (snap) => {
          rpc.snapshot = snap;
          await page.evaluate((s) => window.__slatePush(s), snap);
        };
        const setWidth = async (w) => {
          await page.evaluate((w) => {
            let el = document.querySelector('.slate-root');
            while (el && !(el.style && el.style.width)) el = el.parentElement;
            if (el) {
              el.style.width = `${w}px`;
              el.style.setProperty('--dsh-sidebar-width', `${w}px`);
            }
          }, w);
          await page.waitForTimeout(150);
        };
        const setView = async (v) => {
          await root.locator(`.sl-seg-btn[data-view="${v}"]`).click();
          await settle();
        };
        const t = (zh, en) => (locale === 'zh' ? zh : en);

        let revision = 10;
        const base = () => buildStressSnapshot({ currentId, revision: ++revision });
        await settle();
        await push(base());
        await root.locator('.sl-row').first().waitFor({ state: 'visible', timeout: 10000 });
        if (readmeDir) {
          await mkdir(readmeDir, { recursive: true });
          await readmeShots({ page, root, push, settle, setWidth, setView, locale, theme, currentId, dir: readmeDir, revision: { n: revision + 100 } });
          pass(`${combo}: README screenshots (showcase fixture)`);
          await context.close();
          continue;
        }

        // ---- matrix: widths × views
        for (const width of [360, 420, 600]) {
          await setWidth(width);
          for (const view of ['current', 'all']) {
            await setView(view);
            const r = await auditView(page, `${combo}-${width}-${view}`, { view, currentId });
            const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
            if (view === 'current') {
              assert.deepEqual(r.blocks, ['project', 'need', 'running', 'remind-log', 'done'], 'P4 blocks (no away summary yet)');
              assert.deepEqual(r.sections.map((x) => x.id), ['need', 'running', 'remind-log', 'done'], 'current view sections');
              assert.ok(byId[currentId], 'current session is listed in This project');
              assert.ok(byId[currentId].remind, 'current session shows its reminder line');
              assert.equal(byId.ses_appr0, undefined, 'needs-you sessions are chips, not rows');
              assert.deepEqual(r.chips.slice(0, 2).map((c) => c.id), ['ses_appr0', 'ses_fail0'], 'chips by attention priority');
              assert.equal(r.chips.find((c) => c.id === 'ses_fail0').up, true, 'escalated chip carries ↑');
              assert.equal(r.chips.find((c) => c.id === 'ses_esc0').up, true, 'escalated done session is a chip');
              assert.equal(r.chips.find((c) => c.id === 'ses_appr0').up, false);
              const ck = r.checklist;
              assert.equal(ck.count, '12/30');
              assert.equal(ck.file, 'PROGRESS.md');
              assert.equal(ck.fileFont, 11);
              assert.deepEqual(ck.items.map((x) => [x.index, x.done]), [[11, true], [12, true], [13, false], [14, false], [15, false]], 'window: 2 checked + 3 unchecked');
              assert.deepEqual(ck.items.filter((x) => x.next).map((x) => x.index), [13], 'next item highlighted');
              assert.deepEqual(ck.items.find((x) => x.index === 13).tags, [t('下一项', 'Next')]);
              assert.deepEqual(ck.items.find((x) => x.index === 15).tags, [t('已派发', 'Dispatched')]);
              assert.ok(ck.items.every((x) => x.font === 13), 'checklist items 13px');
              assert.deepEqual(ck.gaps, [t('前 10 项已完成', 'First 10 items done'), t('还有 15 项未完成', '15 more to do')]);
              assert.ok(Math.abs(ck.barRatio - 12 / 30) < 0.02, `bar width = checked / total, got ${ck.barRatio}`);
              assert.ok(ck.barH <= 2.5 && ck.barH >= 1.5, `bar is 2px, got ${ck.barH}`);
              assert.equal(ck.barRole, 'img');
              assert.equal(ck.barLabel, t('清单已完成 12 / 30', 'Checklist 12 / 30 done'));
            } else {
              assert.equal(byId.ses_lvl060?.ratio, '', 'AC-13 0.60 hidden');
              assert.equal(byId.ses_lvl068?.ratio, '68%', 'AC-13 0.68 shown');
              assert.equal(byId.ses_lvl068?.ratioTone, 'warning', 'AC-13 0.68 warning');
              assert.equal(byId.ses_lvl080?.ratio, '80%', 'AC-13 0.80 shown');
              assert.equal(byId.ses_lvl080?.ratioTone, 'error', 'AC-13 0.80 error');
              assert.equal(byId.ses_lvl046v2?.ratio, '46%', 'S5 0.46 shown from the v2 line 0.45');
              assert.equal(byId.ses_lvl046v2?.ratioTone, 'warning', 'S5 0.46 warning');
              assert.equal(byId.ses_lvl061v2?.ratio, '61%', 'S5 0.61 shown');
              assert.equal(byId.ses_lvl061v2?.ratioTone, 'error', 'S5 0.61 error from the v2 red line 0.60');
              assert.ok(r.rows.filter((x) => x.section === 'attention').every((x) => x.attention), 'needs-you rows carry the 2px bar');
              assert.equal(byId.ses_esc0?.section, 'attention', 'escalated done session is in needs-you');
              assert.equal(r.checklist, null, 'All has no checklist');
              assert.equal(r.sections.some((x) => x.id === 'remind-log'), false, 'All has no reminder log');
            }
          }
        }
        pass(`${combo}: 360/420/600 × This project (P4) / All — X4–X7, X13, X15 54/74, AC-11, AC-13, AC-32 window`);

        // ---- screenshots at 420
        await setWidth(420);
        await setView('current');
        const panel = page.locator('.slate-root').first();
        await panel.screenshot({ path: join(shotsDir, `m9-${combo}-current.png`) });
        await root.locator('.sl-body').evaluate((el) => (el.scrollTop = el.scrollHeight));
        await panel.screenshot({ path: join(shotsDir, `m9-${combo}-current-bottom.png`) });
        await root.locator('.sl-body').evaluate((el) => (el.scrollTop = 0));

        // ---- detail, output, fix (All view, failing row)
        await setView('all');
        const failRow = root.locator('.sl-row-wrap[data-session-id="ses_fail0"]');
        await failRow.locator('.sl-row').click();
        const detail = failRow.locator('.sl-detail');
        await detail.locator('.sl-detail-block[data-block="checks"]').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await failRow.locator('.sl-row').getAttribute('aria-expanded'), 'true');
        assert.equal(await detail.locator('.sl-detail-label').first().textContent(), t('验证记录', 'Checks'));
        await detail.locator('.sl-ev .sl-text-btn').first().click();
        await detail.locator('.sl-output-box').waitFor({ state: 'visible', timeout: 5000 });
        const boxH = await detail.locator('.sl-output-box').evaluate((el) => el.getBoundingClientRect().height);
        assert.ok(boxH <= 240.5, `output box ≤ 240px, got ${boxH}`);
        const detailH = await detail.evaluate((el) => el.getBoundingClientRect().height);
        assert.ok(detailH <= 320.5, `detail ≤ 320px, got ${detailH}`);
        assert.equal(await detail.locator('.sl-output-trunc').count(), 1, 'truncated output is labelled');
        assert.equal(await detail.locator('[data-action="fix"]').count(), 1, 'fix offered on failing');
        assert.equal(await detail.locator('[data-action="dispatch"]').count(), 0, 'dispatch not offered on failing');
        // 0.2.2 (shot-session-row): the detail gets the inbox's buttons — 知道了 (text) · secondary ·
        // primary (rightmost). ses_fail0 is at 79% (past the red line): 新建会话修复 is primary and
        // the note says why; 打开会话 is only in the row's ⋯ menu.
        const detailFix = detail.locator('.sl-fix[data-fix-for="ses_fail0"]');
        assert.deepEqual(await detailFix.locator('.sl-ib-actions > button').allTextContents(), [t('知道了', 'Got it'), t('在原会话修复', 'Fix in this session'), t('新建会话修复', 'Fix in new session')], 'detail buttons: 知道了 · secondary · primary');
        assert.equal(await detailFix.locator('[data-action="ack"]').getAttribute('class'), 'sl-text-btn', '知道了 is a text button');
        assert.deepEqual(await detailFix.locator('.sl-ib-actions > button.is-primary').allTextContents(), [t('新建会话修复', 'Fix in new session')], 'one primary, rightmost');
        assert.equal(await detailFix.locator('.sl-fix-note').textContent(), t('上下文 79%，建议新会话', 'Context 79%, a new session is better'));
        assert.equal(await detail.locator('[data-action="open"]').count(), 0, 'no 打开会话 button in a failing detail');
        await auditView(page, `${combo}-detail-open`, { view: 'all', currentId });
        await panel.screenshot({ path: join(shotsDir, `m9-${combo}-all-expanded.png`) });
        // only one row expanded at a time
        await root.locator('.sl-row-wrap[data-session-id="ses_appr0"] .sl-row').click();
        assert.equal(await root.locator('.sl-row[aria-expanded="true"]').count(), 1, 'one expanded row at a time');
        await root.locator('.sl-row-wrap[data-session-id="ses_appr0"] .sl-row').click();
        assert.equal(await root.locator('.sl-row[aria-expanded="true"]').count(), 0);
        // fix → dispatchFix with the failed check
        await failRow.locator('.sl-row').click();
        await detail.locator('[data-action="fix"]').waitFor({ state: 'visible' });
        await detail.locator('.sl-detail-block[data-block="checks"]').waitFor({ state: 'visible' });
        rpc.calls.length = 0;
        await detail.locator('[data-action="fix"]').click();
        await page.waitForTimeout(300);
        const fixCall = rpc.calls.find((c) => c.endpoint === 'dispatchFix');
        assert.deepEqual(fixCall?.payload, { sessionId: 'ses_fail0', evidenceId: 'ses_fail0:ev1' }, 'dispatchFix payload');
        pass(`${combo}: detail (Checks, output ≤240, detail ≤320, one open), fix → dispatchFix`);

        // ---- dispatch to a done session (All: idle sessions are never on the board)
        await settle();
        await setView('all');
        const doneRow = root.locator('.sl-row-wrap[data-session-id="ses_done0"]');
        await doneRow.locator('.sl-row').click();
        await doneRow.locator('[data-action="dispatch"]').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await doneRow.locator('[data-action="fix"]').count(), 0, 'fix not offered on done');
        await doneRow.locator('[data-action="dispatch"]').click();
        const box = doneRow.locator('[data-dispatch-box] input');
        await box.fill('把 README 的安装步骤更新到 0.2.0');
        rpc.calls.length = 0;
        await box.press('Enter');
        await page.waitForTimeout(300);
        const dCall = rpc.calls.find((c) => c.endpoint === 'dispatchSession');
        assert.deepEqual(dCall?.payload, { projectId: buildStressSnapshot({ currentId }).projects[0].projectId, brief: '把 README 的安装步骤更新到 0.2.0', targetSessionId: 'ses_done0' }, 'dispatchSession payload');
        pass(`${combo}: send to a done session → dispatchSession`);

        // ---- navigation notice (session unknown to this host) and the ⋯ menu
        await settle();
        const appr = root.locator('.sl-row-wrap[data-session-id="ses_appr0"]');
        await appr.hover();
        await appr.locator('.sl-more-btn').click();
        const items = await appr.locator('.sl-menu .sl-menu-item').allTextContents();
        assert.deepEqual(items, [t('打开会话', 'Open session')], 'menu has only "Open session" in Phase 1');
        const urlBefore = page.url();
        await appr.locator('.sl-menu .sl-menu-item').first().click();
        await page.waitForTimeout(400);
        const noticeCount = await appr.locator('.sl-row-notice').count();
        if (noticeCount) {
          assert.match(await appr.locator('.sl-row-notice').textContent(), t(/已删除|已归档/, /deleted|archived/));
          assert.equal(page.url(), urlBefore, 'no jump for a missing session');
          pass(`${combo}: ⋯ menu; missing session gets an in-place notice, no jump`);
        } else {
          pass(`${combo}: ⋯ menu; host had no session list, openSession was attempted`);
        }

        // ---- AC-32 client side: checklist window → expand all → dispatch from an item
        const pid0 = buildStressSnapshot({ currentId }).projects[0].projectId;
        await settle();
        await setView('current');
        const ckBox = root.locator('.sl-pcard .sl-ck');
        rpc.calls.length = 0;
        await ckBox.locator('[data-action="ck-all"]').click();
        await ckBox.locator('.sl-ck-list.is-all .sl-ck-item').nth(29).waitFor({ state: 'attached', timeout: 5000 });
        assert.deepEqual(rpc.calls.find((c) => c.endpoint === 'getChecklist')?.payload, { projectId: pid0 }, 'expand all → getChecklist');
        const listH = await ckBox.locator('.sl-ck-list.is-all').evaluate((el) => el.getBoundingClientRect().height);
        assert.ok(listH <= 300.5, `expanded list ≤ 300px, got ${listH}`);
        assert.equal(await ckBox.locator('.sl-ck-item').count(), 30);
        assert.equal(await ckBox.locator('[data-action="ck-all"]').textContent(), t('收起', 'Collapse'));
        await auditView(page, `${combo}-ck-all`, { view: 'current', currentId });
        await ckBox.locator('[data-action="ck-all"]').click();
        assert.equal(await ckBox.locator('.sl-ck-item').count(), 5, 'collapse back to the window');
        // §2.12.4 (user 2026-12-02): "在此会话中修改" on the real Host composer — filled, not sent.
        const composer = page.locator('[contenteditable="true"]').last();
        const composerText = () => composer.evaluate((el) => el.innerText.replace(/\u00a0/g, ' ').trim());
        for (const [idx, text] of [['12', '订单历史分页'], ['14', '修复登录态过期后快照 401']]) {
          const it = ckBox.locator(`.sl-ck-item[data-index="${idx}"]`);
          await it.hover();
          await page.waitForTimeout(220);
          const acts = await it.locator('.sl-ck-acts button').evaluateAll((els) => els.map((e) => [e.dataset.action, e.textContent, Math.round(e.getBoundingClientRect().left)]));
          assert.equal(acts[0]?.[0], 'ck-edit-here', `item ${idx}: "edit here" first`);
          assert.equal(acts[0][1], t('在此会话中修改', 'Edit in this session'));
          if (idx === '14') assert.ok(acts[1]?.[0] === 'ck-dispatch' && acts[0][2] < acts[1][2], 'left of "派发新会话"');
          else assert.equal(acts.length, 1, 'checked item: only "edit here"');
          assert.equal(await it.locator('.sl-ck-acts').evaluate((el) => getComputedStyle(el).opacity), '1', 'shows on hover');
        }
        await composer.click();
        await page.keyboard.type(t('先说一句：', 'First: '));
        rpc.calls.length = 0;
        await ckBox.locator('.sl-ck-item[data-index="14"]').hover();
        await page.waitForTimeout(220);
        await ckBox.locator('.sl-ck-item[data-index="14"] [data-action="ck-edit-here"]').click();
        await page.waitForTimeout(300);
        const filled = t('关于 PROGRESS.md 里这一项：「修复登录态过期后快照 401」——', 'About this item in PROGRESS.md: "修复登录态过期后快照 401" —');
        assert.equal(await composerText(), `${t('先说一句：', 'First:')}${t('', ' ')}${filled}`.trim(), 'filled at the caret, what the user typed is kept');
        assert.deepEqual(rpc.calls.filter((c) => /dispatch|prompt|send/i.test(c.endpoint)), [], 'nothing sent, no Slate dispatch');
        assert.equal(await page.locator('[data-ck-edit-error]').count(), 0);
        // CHECKLIST_EDIT_SHOTS_DIR (optional): hover and filled-composer screenshots.
        if (process.env.CHECKLIST_EDIT_SHOTS_DIR) {
          await ckBox.locator('.sl-ck-item[data-index="14"]').hover();
          await page.waitForTimeout(220);
          const shotDir = process.env.CHECKLIST_EDIT_SHOTS_DIR;
          await mkdir(shotDir, { recursive: true });
          const cb = await ckBox.boundingBox();
          const comp = await composer.boundingBox();
          await page.screenshot({ path: join(shotDir, `after-hover-${combo}.png`), clip: { x: cb.x - 8, y: cb.y - 8, width: cb.width + 16, height: cb.height + 16 } });
          if (comp) await page.screenshot({ path: join(shotDir, `after-filled-${combo}.png`), clip: { x: comp.x - 12, y: comp.y - 12, width: Math.min(comp.width + 24, 900), height: comp.height + 24 } });
        }
        await composer.click();
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
        await page.keyboard.press('Backspace');
        assert.equal(await composerText(), '', 'composer cleared for the next checks');
        // Hover an unchecked item → "派发新会话" → prefilled first message → dispatchSession.
        const item14 = ckBox.locator('.sl-ck-item[data-index="14"]');
        await item14.hover();
        await page.waitForTimeout(220);
        assert.equal(await item14.locator('.sl-ck-go').evaluate((el) => getComputedStyle(el).opacity), '1', 'dispatch button shows on hover');
        assert.equal(await ckBox.locator('.sl-ck-item[data-index="12"] .sl-ck-go').count(), 0, 'no dispatch on checked items');
        assert.equal(await ckBox.locator('.sl-ck-item[data-index="15"] .sl-ck-go').count(), 0, 'no dispatch on dispatched items');
        await item14.locator('.sl-ck-go').click();
        const ta = ckBox.locator('[data-ck-dispatch="14"] textarea');
        const brief14 = t('完成 PROGRESS.md 第 14 项「修复登录态过期后快照 401」。做完跑相关验证，再勾选这一项。', 'Finish item 14 in PROGRESS.md: "修复登录态过期后快照 401". Run the relevant checks when done, then check this item.');
        assert.equal(await ta.inputValue(), brief14, 'prefilled first message');
        rpc.calls.length = 0;
        await ckBox.locator('[data-action="ck-dispatch-send"]').click();
        await page.waitForTimeout(300);
        const ckCall = rpc.calls.find((c) => c.endpoint === 'dispatchSession');
        assert.equal(ckCall?.payload.projectId, pid0);
        assert.equal(ckCall?.payload.brief, brief14);
        assert.deepEqual(Object.keys(ckCall?.payload.checklistItem || {}).sort(), ['file', 'index', 'textHash']);
        assert.deepEqual([ckCall.payload.checklistItem.file, ckCall.payload.checklistItem.index], ['PROGRESS.md', 14]);
        assert.match(ckCall.payload.checklistItem.textHash, /^[0-9a-f]{8}$/);
        assert.equal(await ckBox.locator('[data-ck-dispatch]').count(), 0, 'the inline box closes after dispatch');
        pass(`${combo}: AC-32 window, 2px bar, expand all (≤300px), dispatch from an item → dispatchSession + checklistItem`);

        // ---- AC-32: three hints, one faint line each; buttons call the RPCs
        const withCk = (ck, extra = {}) => buildStressSnapshot({ currentId, revision: ++revision, checklist: ck, ...extra });
        const hintCk = (hint, extra = {}) => ({ status: hint, file: hint === 'nofile' ? null : 'PROGRESS.md', section: hint === 'nosection' ? '下一步' : null, manual: hint === 'nosection', done: 0, total: 0, next: null, window: [], hint, truncated: false, ...extra });
        const hints = {
          nofile: [t('没有找到进度清单（找过项目根目录和 docs/ 下的 MAINTENANCE.md、PROGRESS.md、SPEC.md）', 'No checklist found (looked for MAINTENANCE.md, PROGRESS.md and SPEC.md in the project root and docs/)'), [t('让模型新建 PROGRESS.md', 'Ask the model to create PROGRESS.md'), t('指定文件', 'Choose file'), t('不再提示', "Don't show again")]],
          nobox: [t('PROGRESS.md 里没有复选框（只认 - [ ] / - [x]）', 'PROGRESS.md has no checkboxes (only - [ ] / - [x] count)'), [t('让模型整理成清单', 'Ask the model to make a checklist'), t('指定文件', 'Choose file'), t('不再提示', "Don't show again")]],
          nosection: [t('PROGRESS.md › 「下一步」里没有复选框', 'PROGRESS.md › "下一步" has no checkboxes'), [t('重新指定', 'Choose again'), t('不再提示', "Don't show again")]],
        };
        for (const [kind, [text, buttons]] of Object.entries(hints)) {
          await settle();
          await push(withCk(hintCk(kind)));
          // A button that was disabled while focused drops focus without a blur event; the
          // list's watchdog releases the freeze within ~650 ms.
          await root.locator(`.sl-ck-hint-wrap[data-hint="${kind}"]`).waitFor({ state: 'attached', timeout: 3000 });
          const r = await auditView(page, `${combo}-hint-${kind}`, { view: 'current', currentId });
          assert.equal(r.checklist, null, 'no checklist list while hinting');
          assert.equal(r.hint?.text, text, `${kind} hint text`);
          assert.deepEqual(r.hint?.buttons, buttons, `${kind} hint buttons`);
          assert.equal(r.hint.font, 12, 'hint is 12px');
          rpc.calls.length = 0;
          await root.locator('.sl-ck-hint [data-hint-action="off"]').click();
          await page.waitForTimeout(200);
          assert.deepEqual(rpc.calls.find((c) => c.endpoint === 'setChecklistHint')?.payload, { projectId: pid0, kind, action: 'off' }, `${kind}: "不再提示" → setChecklistHint off`);
          if (kind !== 'nosection') {
            rpc.calls.length = 0;
            rpc.askReply = { delivery: 'board' };
            await root.locator(`.sl-ck-hint [data-hint-action="${kind === 'nofile' ? 'create' : 'organize'}"]`).click();
            await root.locator('.sl-pcard .sl-ck-asknote').waitFor({ state: 'visible', timeout: 3000 });
            assert.deepEqual(rpc.calls.find((c) => c.endpoint === 'askChecklist')?.payload, { projectId: pid0, sessionId: currentId, kind: kind === 'nofile' ? 'create' : 'organize', locale });
            assert.equal(await root.locator('.sl-pcard .sl-ck-asknote').textContent(), t('当前会话在忙，等它停下再点', 'This session is busy. Try again when it stops'));
            delete rpc.askReply;
          }
          if (kind === 'nofile') await panel.screenshot({ path: join(shotsDir, `m9-${combo}-hint-nofile.png`) });
        }
        // A dismissed hint (hint: null) hides the whole block.
        await settle();
        await push(withCk(hintCk('nobox', { hint: null })));
        await root.locator('.sl-ck-hint-wrap').waitFor({ state: 'detached', timeout: 3000 });
        assert.equal(await root.locator('.sl-pcard .sl-ck, .sl-pcard .sl-ck-hint').count(), 0, 'dismissed hint → nothing in the card');
        pass(`${combo}: AC-32 hints nofile / nobox / nosection — text, buttons, "不再提示", ask the model (busy → board note)`);

        // ---- specify file: setChecklistSource, then the hint is marked shown; conflict / invalid file in place
        await settle();
        await push(withCk(hintCk('nosection')));
        await root.locator('.sl-ck-hint-wrap[data-hint="nosection"]').waitFor({ state: 'attached', timeout: 3000 });
        await root.locator('.sl-ck-hint [data-hint-action="specify"]').click();
        const src = root.locator('[data-ck-source]');
        assert.equal(await src.locator('input').first().inputValue(), 'PROGRESS.md', 'prefilled with the manual file');
        assert.equal(await src.locator('input').nth(1).inputValue(), '下一步');
        await src.locator('input').first().fill('docs/plan.md');
        await src.locator('input').nth(1).fill('进度清单');
        rpc.mode.setChecklistSource = 'slate/conflict';
        await src.locator('.sl-btn-sm.is-primary').click();
        await src.locator('.sl-inline-error').waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await src.locator('.sl-inline-error').textContent(), t('已被其他窗口修改，请刷新后再试', 'Changed in another window. Refresh and try again'));
        rpc.mode.setChecklistSource = 'slate/invalid-file';
        await src.locator('.sl-btn-sm.is-primary').click();
        await page.waitForTimeout(200);
        assert.equal(await src.locator('.sl-inline-error').textContent(), t('只接受项目根目录或 docs/ 下已存在的 .md 文件', 'Only an existing .md file in the project root or docs/ works'));
        delete rpc.mode.setChecklistSource;
        rpc.calls.length = 0;
        await src.locator('input').first().press('Enter');
        await page.waitForTimeout(300);
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint.startsWith('setChecklist')).map((c) => [c.endpoint, c.payload]), [
          ['setChecklistSource', { projectId: pid0, file: 'docs/plan.md', section: '进度清单', revision: 3 }],
          ['setChecklistHint', { projectId: pid0, kind: 'nosection', action: 'shown' }],
        ]);
        assert.equal(await root.locator('[data-ck-source]').count(), 0, 'editor closes after saving');
        pass(`${combo}: specify file → setChecklistSource (+ hint shown); conflict / invalid file shown in place`);

        // ---- 2000-item checklist and the all-done window
        await settle();
        const big = ckItems(2000, 1500);
        rpc.fullChecklist = { file: 'PROGRESS.md', section: null, items: big, truncated: true };
        await push(withCk(ckField(big, { truncated: true })));
        await root.locator('.sl-pcard .sl-ck-count', { hasText: '1500/2000' }).waitFor({ timeout: 3000 });
        let r2 = await auditView(page, `${combo}-ck-2000`, { view: 'current', currentId });
        assert.equal(r2.checklist.count, '1500/2000');
        assert.equal(await root.locator('.sl-pcard .sl-ck-note:not(.sl-ck-asknote)').textContent(), t('只显示前 2000 项', 'Showing the first 2000 items'));
        await root.locator('.sl-pcard [data-action="ck-all"]').click();
        await root.locator('.sl-pcard .sl-ck-list.is-all .sl-ck-item').nth(1999).waitFor({ state: 'attached', timeout: 8000 });
        assert.ok((await root.locator('.sl-pcard .sl-ck-list.is-all').evaluate((el) => el.getBoundingClientRect().height)) <= 300.5);
        await root.locator('.sl-pcard [data-action="ck-all"]').click();
        delete rpc.fullChecklist;
        await settle();
        await push(withCk(ckField(ckItems(7, 7))));
        await root.locator('.sl-pcard .sl-ck-count', { hasText: '7/7' }).waitFor({ timeout: 3000 });
        r2 = await auditView(page, `${combo}-ck-alldone`, { view: 'current', currentId });
        assert.deepEqual(r2.checklist.gaps, [t('全部 7 项已完成', 'All 7 items done')]);
        assert.deepEqual(r2.checklist.items.map((x) => x.index), [6, 7]);
        assert.ok(Math.abs(r2.checklist.barRatio - 1) < 0.02);
        pass(`${combo}: 2000-item checklist (truncated note, scroll ≤ 300px); all-done window`);

        // ---- needs-you chips: one open at a time, full row with its reminder line and 2px bar
        await settle();
        await push(base());
        await root.locator('.sl-pcard .sl-ck-count', { hasText: '12/30' }).waitFor({ timeout: 3000 });
        const chip = (id) => root.locator(`.sl-chip[data-session-id="${id}"]`);
        await chip('ses_fail0').click();
        const openRow = root.locator('.sl-chip-open .sl-row-wrap[data-session-id="ses_fail0"]');
        await openRow.waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await chip('ses_fail0').getAttribute('aria-expanded'), 'true');
        assert.match(await openRow.locator('.sl-line2').textContent(), /exit 1/, 'reason only after opening');
        assert.match(await openRow.locator('.sl-remind').textContent(), t(/^Slate · 没跑测试 → ↑ 提醒 2 次模型没补跑 → 请你看一下$/, /^Slate · No tests run → ↑ Reminded 2×, model didn't run a check → take a look$/));
        // 0.2.2 (NOTES 「打开会话」): the row under an open chip opens its session (no 打开会话 button,
        // no expand), and says so with 「打开 ↗」. Not clicked here: it would leave the page.
        assert.equal(await openRow.locator('.sl-row').getAttribute('data-opens'), 'session');
        assert.equal(await openRow.locator('.sl-row').getAttribute('aria-expanded'), null, 'chip row does not expand');
        assert.equal(await openRow.locator('.sl-row').getAttribute('title'), t('打开会话', 'Open session'));
        assert.equal(await openRow.locator('.sl-open-hint').textContent(), t('打开 ↗', 'Open ↗'));
        assert.equal(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"] [data-action="open"]').count(), 0, 'no 打开会话 button under a failing chip');
        await chip('ses_esc0').click();
        assert.equal(await root.locator('.sl-chip-open .sl-row-wrap').count(), 1, 'one chip open at a time');
        const escRow = root.locator('.sl-chip-open .sl-row-wrap[data-session-id="ses_esc0"]');
        const primary = await page.evaluate(() => {
          const el = document.createElement('span');
          el.style.color = 'var(--dsw-alias-label-primary)';
          document.querySelector('.slate-root').appendChild(el);
          const c = getComputedStyle(el).color;
          el.remove();
          return c;
        });
        assert.equal(await escRow.evaluate((el) => getComputedStyle(el).borderLeftColor), primary, 'escalated non-attention row: graphite 2px bar');
        await auditView(page, `${combo}-chip-open`, { view: 'current', currentId });
        await panel.screenshot({ path: join(shotsDir, `m9-${combo}-chip-open.png`) });
        await chip('ses_esc0').click();
        assert.equal(await root.locator('.sl-chip-open').count(), 0, 'clicking again closes it');
        pass(`${combo}: needs-you chips — ↑ on escalated, one open at a time, reason and reminder line only when open`);

        // ---- reminder log: one row per problem (user 2026-12-03), counts, expand, collapse stored; off level; done line
        await settle();
        const logSec = root.locator('[data-section="remind-log"]');
        const snap0 = base();
        const log0 = snap0.projects[0].reminderLog;
        const g0 = sbReminderGroups(snap0.projects[0]);
        assert.ok(g0.groups.length < log0.length, 'fixture: some reminders fold together');
        assert.equal(await logSec.locator('.sl-sec-head > span').first().textContent(), t(`Slate 提醒记录 (${g0.groups.length})`, `Slate reminders (${g0.groups.length})`));
        assert.equal(await logSec.locator('.sl-sec-sub').textContent(), t(`${g0.forYou} 件要你看 · ${g0.waiting} 件在等模型`, `${g0.forYou} for you · ${g0.waiting} waiting on the model`));
        assert.equal(await logSec.locator('.sl-rl').count(), g0.groups.length);
        // 0.2.1 (user 2026-12-04): 要你看 → 在等模型 → 「已处理 N」 → done; done rows compact.
        // This rank order holds only without the come-back banner (no split); the away view is checked below.
        assert.equal(await root.locator('.sl-away').count(), 0, 'order check runs without the come-back banner');
        const order = await logSec.locator('.sl-rl, .sl-rl-group').evaluateAll((els) => els.map((el) => (el.classList.contains('sl-rl-group') ? `group:${el.textContent}` : el.dataset.done === 'true' ? 'done' : el.dataset.status)));
        const rank = (x) => (x === 'handed' ? 0 : x === 'waiting' ? 1 : 2);
        for (let i = 1; i < order.length; i++) assert.ok(rank(order[i - 1]) <= rank(order[i]), `log order: ${order}`);
        if (g0.done) {
          assert.equal(order.find((x) => x.startsWith('group:')), `group:${t(`已处理 ${g0.done}`, `Handled ${g0.done}`)}`);
          assert.equal(order.findIndex((x) => x === 'done') - 1, order.findIndex((x) => x.startsWith('group:')), 'the heading sits right above the first done row');
        }
        const heights = await logSec.locator('.sl-rl').evaluateAll((els) => els.map((el) => ({ done: el.dataset.done === 'true', h: Math.round(el.getBoundingClientRect().height) })));
        const doneMax = Math.max(0, ...heights.filter((x) => x.done).map((x) => x.h));
        assert.ok(heights.filter((x) => !x.done).every((x) => x.h > doneMax), `open problems are taller than done ones, got ${JSON.stringify(heights)}`);
        // Status tags: filled 要你看, outlined 在等模型, grey 已处理 / 你已确认 / 你已在会话里回应.
        const tags = await logSec.locator('.sl-rl-st > .sl-tag').allTextContents();
        const tagRe = t(/^(?:↑要你看|在等模型|✓已处理|○模型未回应|✓你已确认 · [\d:\- ]+|↩\uFE0E你已在会话里回应 · [\d:\- ]+)$/, /^(?:↑For you|Waiting on model|✓Handled|○Model didn't respond|✓Marked as seen · [\d:\- ]+|↩\uFE0EYou replied in the session · [\d:\- ]+)$/);
        for (const x of tags) assert.match(x, tagRe);
        assert.equal(tags.length, g0.groups.length);
        // Open rows say how they go away and offer 知道了; done rows have neither.
        assert.equal(await logSec.locator('.sl-rl[data-done="true"] .sl-rl-hint').count(), 0);
        assert.equal(await logSec.locator('.sl-rl[data-done="true"] [data-action="ack"]').count(), 0);
        assert.equal(await logSec.locator('.sl-rl:not([data-done]) .sl-rl-hint').count(), g0.forYou + g0.waiting);
        // ses_fail0: 3 reminders → 1 row, "handed to you", three times in the foot.
        const logFailRow = logSec.locator('.sl-rl[data-session-id="ses_fail0"]');
        assert.equal(await logFailRow.count(), 1, '3 reminders of one problem: one row');
        assert.equal(await logFailRow.getAttribute('data-count'), '3');
        assert.equal(await logFailRow.getAttribute('data-status'), 'handed');
        assert.equal(await logFailRow.locator('.sl-rl-kind').textContent(), t('没跑测试', 'No tests run'));
        assert.equal(await logFailRow.locator('.sl-rl-lead').textContent(), t('提醒 3 次模型没补跑 →', 'Reminded 3×, model didn\'t run a check →'));
        assert.match(await logFailRow.locator('.sl-rl-st').textContent(), t(/→ 让它补跑测试或构建$/, /→ ask it to run a test or build$/));
        assert.equal(await logFailRow.evaluate((el) => getComputedStyle(el).boxShadow.includes('inset')), true, 'handed: the 2px rail');
        assert.equal(await logFailRow.locator('.sl-rl-acts [data-action="ack"]').textContent(), t('知道了', 'Got it'));
        assert.equal(await logFailRow.locator('.sl-rl-acts [data-action="ack"]').getAttribute('class'), 'sl-btn-sm');
        rpc.calls.length = 0;
        await logFailRow.locator('.sl-rl-acts [data-action="ack"]').click();
        await page.waitForTimeout(300);
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint === 'acknowledgeReminder').map((c) => c.payload), [{ sessionId: 'ses_fail0', causeId: g0.groups.find((g) => g.sessionId === 'ses_fail0').latest.causeId }], '知道了 sends ids only');
        // §4.5: the Host pushes the answered snapshot (rpc.js flushNow); it shows at once although
        // the pointer is still on the list, which stays frozen for anything after it.
        {
          // base() stamps `at` from Date.now() on every call, so match within this snapshot:
          // the group's `latest` is the log entry object itself (sbReminderLog only slices).
          const acked = base();
          const entry = sbReminderGroups(acked.projects[0]).groups.find((g) => g.sessionId === 'ses_fail0').latest;
          assert.ok(acked.projects[0].reminderLog.includes(entry), 'fixture: latest is the stored entry');
          Object.assign(entry,{ response: 'acknowledged', respondedAt: new Date().toISOString() });
          const ses = acked.sessions.find((x) => x.id === 'ses_fail0');
          if (ses) ses.escalated = false;
          const g1 = sbReminderGroups(acked.projects[0]);
          assert.equal(await root.locator('.sl-body').evaluate((el) => el.matches(':hover')), true, 'pointer still on the list');
          await push(acked);
          await logSec.locator('.sl-rl[data-session-id="ses_fail0"][data-done="true"]').waitFor({ timeout: 1000 });
          assert.equal(await root.locator('.sl-body').getAttribute('data-frozen'), 'true', 'applied through the freeze, not after it');
          const ackedRow = logSec.locator('.sl-rl[data-session-id="ses_fail0"]');
          assert.match(await ackedRow.locator('.sl-rl-st > .sl-tag').textContent(), t(/^✓你已确认 · [\d:\- ]+$/, /^✓Marked as seen · [\d:\- ]+$/));
          assert.equal(await ackedRow.locator('[data-action="ack"]').count(), 0);
          assert.equal(await logSec.locator('.sl-sec-head > span').first().textContent(), t(`Slate 提醒记录 (${g1.groups.length})`, `Slate reminders (${g1.groups.length})`));
          assert.equal(await logSec.locator('.sl-sec-sub').textContent(), t(`${g1.forYou} 件要你看 · ${g1.waiting} 件在等模型`, `${g1.forYou} for you · ${g1.waiting} waiting on the model`));
          const order1 = await logSec.locator('.sl-rl, .sl-rl-group').evaluateAll((els) => els.map((el) => (el.classList.contains('sl-rl-group') ? `group:${el.textContent}` : el.dataset.sessionId)));
          const head = order1.findIndex((x) => x.startsWith('group:'));
          assert.equal(order1[head], `group:${t(`已处理 ${g1.done}`, `Handled ${g1.done}`)}`);
          assert.ok(order1.indexOf('ses_fail0') > head, `acked row sits under 已处理: ${order1}`);
          // Only that one snapshot passes: the next one waits for the pointer to leave.
          await push(base());
          await page.waitForTimeout(300);
          assert.equal(await logSec.locator('.sl-rl[data-session-id="ses_fail0"][data-done="true"]').count(), 1, 'frozen again after the one pass');
          await settle();
          await logSec.locator('.sl-rl[data-session-id="ses_fail0"]:not([data-done])').waitFor({ timeout: 3000 });
        }
        assert.match(await logFailRow.locator('.sl-rl-times').textContent(), /^\u00a0· \d{2}:\d{2} \/ \d{2}:\d{2} \/ \d{2}:\d{2}$/);
        // "名称 · 时间": a visible space on both sides of the dot (user 2026-12-01).
        const sepGaps = await logSec.locator('.sl-rl-meta').evaluateAll((els) => els.map((el) => {
          const who = el.querySelector('.sl-rl-who').getBoundingClientRect();
          const node = el.querySelector('.sl-rl-times').firstChild;
          const at = node.textContent.indexOf('·');
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const dot = range.getBoundingClientRect();
          return { before: dot.left - who.right, text: el.querySelector('.sl-rl-times').textContent };
        }));
        for (const g of sepGaps) assert.ok(g.before >= 2 && /·[\s\u00a0]\S/.test(g.text), `line 3 reads "name · times", got ${JSON.stringify(g)}`);
        // Expand: every reminder of the problem with its full summary; collapse again.
        await logFailRow.locator('.sl-rl-more').click();
        assert.equal(await logFailRow.locator('.sl-rl-more').getAttribute('aria-expanded'), 'true');
        assert.equal(await logFailRow.locator('.sl-rl-one').count(), 3);
        assert.deepEqual(await logFailRow.locator('.sl-rl-one-head > span:first-child').allTextContents().then((xs) => xs.map((x) => x.replace(/ · .*$/, ''))), t(['第 1 次', '第 2 次', '第 3 次'], ['Reminder 1', 'Reminder 2', 'Reminder 3']));
        assert.equal(await logFailRow.locator('.sl-rl-one-sum').first().textContent(), 'npm test -- auth 一直失败，两次提醒没有回应');
        // 0.2.3 「查看输出」 (user 2026-12-06): on the 「第 N 次」 line of each reminder with an
        // evidence id (2 and 3, still handed to you), none on reminder 1 (written before 0.2.3).
        {
          const ones = logFailRow.locator('.sl-rl-one:not(.is-end)');
          const viewBtn = (i) => ones.nth(i).locator('.sl-rl-one-head [data-action="view-output"]');
          assert.deepEqual(await Promise.all([0, 1, 2].map((i) => viewBtn(i).count())), [0, 1, 1], 'button only where the entry has an evidenceId');
          assert.equal(await viewBtn(1).textContent(), t('查看输出', 'View output'));
          assert.equal(await viewBtn(1).getAttribute('class'), 'sl-text-btn');
          assert.equal(await viewBtn(1).getAttribute('aria-expanded'), 'false');
          // Same 11px as the rest of the line, inside the right-hand group after the response text.
          const sizes = await ones.nth(1).locator('.sl-rl-one-head').evaluate((el) => ({
            btn: getComputedStyle(el.querySelector('[data-action="view-output"]')).fontSize,
            line: getComputedStyle(el.querySelector(':scope > span:first-child')).fontSize,
            inActs: Boolean(el.querySelector('.sl-rl-acts > [data-action="view-output"]')),
          }));
          assert.deepEqual(sizes, { btn: '11px', line: '11px', inActs: true }, `button font size matches the line: ${JSON.stringify(sizes)}`);
          // Rows with no evidence ids (every other problem in this fixture) show no button.
          assert.equal(await logSec.locator('[data-action="view-output"]').count(), 2, 'only ses_fail0 has ids, and only it is open');
          // Open reminder 2: the detail's output panel under it, the button reads 收起 / Hide.
          rpc.calls.length = 0;
          await viewBtn(1).click();
          await ones.nth(1).locator('.sl-output-box').waitFor({ state: 'visible', timeout: 5000 });
          const outCalls = rpc.calls.filter((c) => c.endpoint === 'getEvidenceOutput').map((c) => c.payload);
          // 0.2.3 (Y2): the read carries this window's clientId, so each window has its own lookup budget.
          assert.equal(outCalls.length, 1);
          assert.match(String(outCalls[0].clientId), /^[A-Za-z0-9_-]{1,100}$/, `read carries this window's clientId: ${JSON.stringify(outCalls[0])}`);
          assert.deepEqual({ ...outCalls[0], clientId: undefined }, { sessionId: 'ses_fail0', evidenceId: 'e00000000000000a2', clientId: undefined }, 'reads its own session\'s check');
          assert.equal(await viewBtn(1).textContent(), t('收起', 'Hide'));
          assert.equal(await viewBtn(1).getAttribute('aria-expanded'), 'true');
          const boxH = await ones.nth(1).locator('.sl-output-box').evaluate((el) => el.getBoundingClientRect().height);
          assert.ok(boxH <= 240.5, `output box ≤ 240px, got ${boxH}`);
          assert.equal(await ones.nth(1).locator('.sl-output-trunc').count(), 1, 'truncated output is labelled, as in the detail');
          await auditView(page, `${combo}-log-output`, { view: 'current', currentId });
          if (shotsDir) await logFailRow.screenshot({ path: join(shotsDir, `v023-${combo}-log-output.png`) });
          // One panel in the whole log: opening reminder 3 closes reminder 2's.
          await viewBtn(2).click();
          await ones.nth(2).locator('.sl-output-box').waitFor({ state: 'visible', timeout: 5000 });
          assert.equal(await logSec.locator('.sl-output').count(), 1, 'one output panel at a time');
          assert.equal(await viewBtn(1).textContent(), t('查看输出', 'View output'));
          // The panel's own 收起 closes it.
          await ones.nth(2).locator('.sl-output-bar .sl-text-btn').last().click();
          assert.equal(await logSec.locator('.sl-output').count(), 0);
          assert.equal(await viewBtn(2).textContent(), t('查看输出', 'View output'));
          // Output no longer available: the detail's note and 收起, no box.
          rpc.mode.getEvidenceOutput = 'slate/evidence-not-found';
          await viewBtn(1).click();
          await ones.nth(1).locator('.sl-output-bar.is-left').waitFor({ state: 'visible', timeout: 5000 });
          assert.equal(await ones.nth(1).locator('.sl-output-bar.is-left .sl-detail-note').textContent(), t('输出已不可用', 'Output is no longer available'));
          assert.equal(await ones.nth(1).locator('.sl-output-box').count(), 0);
          delete rpc.mode.getEvidenceOutput;
          // Folding the problem closes the panel; opening it again shows none.
          await logFailRow.locator('.sl-rl-more').click();
          await logFailRow.locator('.sl-rl-more').click();
          assert.equal(await logSec.locator('.sl-output, .sl-output-bar').count(), 0, 'folding the problem closed the panel');
          assert.equal(await viewBtn(1).textContent(), t('查看输出', 'View output'));
          // Loading: the detail's grey line while the read is on its way.
          rpc.delay.getEvidenceOutput = 800;
          await viewBtn(2).click();
          assert.equal(await ones.nth(2).locator('.sl-detail-note').textContent(), t('正在读取输出…', 'Reading output…'));
          assert.equal(await viewBtn(2).textContent(), t('收起', 'Hide'));
          await ones.nth(2).locator('.sl-output-box').waitFor({ state: 'visible', timeout: 5000 });
          delete rpc.delay.getEvidenceOutput;
          await viewBtn(2).click();
          assert.equal(await logSec.locator('.sl-output').count(), 0);
          // 0.2.3 right after a restart: the session is not in Slate's index yet
          // (slate/session-not-found). The panel keeps 正在读取输出…, never 输出已不可用, and
          // reads again on the next snapshot once the reconcile has listed it.
          rpc.mode.getEvidenceOutput = 'slate/session-not-found';
          rpc.calls.length = 0;
          await viewBtn(1).click();
          await page.waitForTimeout(600);
          assert.equal(await ones.nth(1).locator('.sl-detail-note').textContent(), t('正在读取输出…', 'Reading output…'), 'still loading while the session is unknown');
          assert.equal(await ones.nth(1).locator('.sl-output-bar.is-left').count(), 0, 'no 输出已不可用 while waiting for the reconcile');
          const readsBefore = rpc.calls.filter((c) => c.endpoint === 'getEvidenceOutput').length;
          assert.equal(readsBefore, 1, 'no retry before a new snapshot');
          delete rpc.mode.getEvidenceOutput;
          await push({ ...structuredClone(rpc.snapshot), revision: ++revision });
          await ones.nth(1).locator('.sl-output-box').waitFor({ state: 'visible', timeout: 5000 });
          assert.equal(rpc.calls.filter((c) => c.endpoint === 'getEvidenceOutput').length, 2, 'one more read after the snapshot');
          assert.equal(await ones.nth(1).locator('.sl-output-bar.is-left').count(), 0, 'never showed 输出已不可用');
          await viewBtn(1).click();
          assert.equal(await logSec.locator('.sl-output').count(), 0);
          // 0.2.3 (Y2): over the per-window lookup limit (slate/rate-limited) the panel keeps
          // 正在读取输出… and reads again a second later; 输出已不可用 never shows.
          rpc.mode.getEvidenceOutput = 'slate/rate-limited';
          rpc.calls.length = 0;
          await viewBtn(1).click();
          const outReads = () => rpc.calls.filter((c) => c.endpoint === 'getEvidenceOutput').length;
          for (let i = 0; i < 50 && outReads() < 1; i += 1) await page.waitForTimeout(20);
          delete rpc.mode.getEvidenceOutput;
          const seen = new Set();
          for (let i = 0; i < 40; i += 1) {
            const now = await ones.nth(1).evaluate((el) => (el.querySelector('.sl-output-box') ? 'box' : el.querySelector('.sl-output-bar.is-left') ? 'unavailable' : el.querySelector('.sl-detail-note')?.textContent || ''));
            seen.add(now);
            if (now === 'box') break;
            await page.waitForTimeout(100);
          }
          assert.deepEqual([...seen], [t('正在读取输出…', 'Reading output…'), 'box'], `loading, then the output; never 输出已不可用: ${JSON.stringify([...seen])}`);
          await ones.nth(1).locator('.sl-output-box').waitFor({ state: 'visible', timeout: 5000 });
          assert.equal(outReads(), 2, 'one retry after the limit');
          await viewBtn(1).click();
          assert.equal(await logSec.locator('.sl-output').count(), 0);
        }
        await auditView(page, `${combo}-log-open`, { view: 'current', currentId });
        await logFailRow.locator('.sl-rl-more').click();
        assert.equal(await logFailRow.locator('.sl-rl-one').count(), 0);
        // Clicking the row (not the toggle) still opens the session.
        assert.equal(await logFailRow.locator('.sl-rl-main').count(), 1);
        await logSec.locator('.sl-sec-head').click();
        assert.equal(await logSec.locator('.sl-rl').count(), 0);
        assert.match(await page.evaluate(() => localStorage.getItem('dsh-slate:collapsed')), /"remindLog":true/);
        await logSec.locator('.sl-sec-head').click();
        // Recently done: one line, opens into full rows.
        const doneLine = root.locator('.sl-done-line');
        assert.match(await doneLine.locator('.sl-done-n').textContent(), t(/^近期完成 \d+$/, /^Recently done \d+$/));
        await doneLine.click();
        assert.ok((await root.locator('[data-section="done"] .sl-row').count()) > 0);
        await auditView(page, `${combo}-done-open`, { view: 'current', currentId });
        await doneLine.click();
        assert.equal(await root.locator('[data-section="done"] .sl-row').count(), 0);
        // Level "off": one grey line, and no reminder lines anywhere.
        await settle();
        await push(buildStressSnapshot({ currentId, revision: ++revision, remindLevel: 'off' }));
        await root.locator('[data-section="remind-log"] .sl-rl-off').waitFor({ timeout: 3000 });
        const off = await auditView(page, `${combo}-remind-off`, { view: 'current', currentId });
        assert.equal(off.rows.some((x) => x.remind), false, 'no reminder lines when off');
        assert.equal(await logSec.locator('.sl-rl-off').textContent(), t('模型提醒已关闭，问题只在项目板显示（设置 › 提醒强度）。', 'Model reminders are off; problems show only on the board (Settings › Reminder level).'));
        assert.equal(await logSec.locator('.sl-rl').count(), 0);
        await setView('all');
        const offAll = await auditView(page, `${combo}-remind-off-all`, { view: 'all', currentId });
        assert.equal(offAll.rows.some((x) => x.remind), false);
        await push(base());
        await page.waitForTimeout(150);
        pass(`${combo}: reminder log (counts, ○ / ↑, collapse stored), done line, level off`);

        // ---- refresh: busy state, then failure text
        await settle();
        rpc.delay.refresh = 400;
        const refreshBtn = root.locator('.sl-refresh-btn');
        await refreshBtn.click();
        assert.equal(await refreshBtn.getAttribute('aria-busy'), 'true', 'refresh shows busy');
        await page.waitForTimeout(600);
        assert.equal(await refreshBtn.getAttribute('aria-busy'), 'false');
        delete rpc.delay.refresh;
        rpc.mode.refresh = 'slate/internal';
        await refreshBtn.click();
        await root.locator('.sl-updated[data-error="true"]').waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await root.locator('.sl-updated').textContent(), t('刷新失败', 'Refresh failed'));
        await page.waitForTimeout(3300);
        assert.equal(await root.locator('.sl-updated[data-error="true"]').count(), 0, 'refresh failure clears after 3 s');
        delete rpc.mode.refresh;
        pass(`${combo}: refresh busy + failure text for 3 s`);

        // ---- AC-12 / X14 hover freeze
        await setView('all');
        await settle();
        await push(base());
        await page.waitForTimeout(200);
        const renderMs = await page.evaluate(async (snap) => {
          const body = document.querySelector('.slate-root .sl-body');
          const t0 = performance.now();
          return new Promise((done) => {
            setTimeout(() => done(`timeout frozen=${body.getAttribute('data-frozen')} active=${document.activeElement?.className} hover=${body.matches(':hover')}`), 3000);
            const mo = new MutationObserver(() => {
              if (body.querySelector('[data-session-id="ses_probe"]')) {
                mo.disconnect();
                done(Math.round(performance.now() - t0));
              }
            });
            mo.observe(body, { childList: true, subtree: true });
            snap.sessions.unshift({ ...snap.sessions[0], id: 'ses_probe', state: 'approval', title: 'probe' });
            window.__slatePush(snap);
          });
        }, base());
        console.log(`    render after push (not frozen): ${renderMs} ms`);
        const target = root.locator('.sl-row-wrap').nth(2);
        await target.hover();
        await page.waitForTimeout(50);
        const before = await root.locator('.sl-body').innerHTML();
        for (let i = 1; i <= 5; i++) {
          const snap = base();
          snap.sessions[i * 3].title = `FREEZE-${i}`;
          snap.sessions.unshift({ ...snap.sessions[snap.sessions.length - 1], id: `ses_new_${i}`, state: 'approval', title: `NEW-${i}`, lastActivityAt: new Date().toISOString() });
          await push(snap);
          await page.waitForTimeout(120);
          assert.equal(await root.locator('.sl-body').innerHTML(), before, `X14 list DOM changed during hover after push ${i}`);
        }
        // Measured in the page: pointerleave on the list → the newest pushed row exists.
        await page.evaluate(() => {
          const body = document.querySelector('.slate-root .sl-body');
          window.__slateFreeze = { left: 0, applied: 0 };
          body.addEventListener('pointerleave', () => (window.__slateFreeze.left = performance.now()), { once: true });
          const mo = new MutationObserver(() => {
            if (body.querySelector('[data-session-id="ses_new_5"]')) {
              window.__slateFreeze.applied = performance.now();
              mo.disconnect();
            }
          });
          mo.observe(body, { childList: true, subtree: true });
        });
        await page.mouse.move(2, 500);
        await root.locator('.sl-row-wrap[data-session-id="ses_new_5"]').waitFor({ state: 'attached', timeout: 2000 });
        const freezeTiming = await page.evaluate(() => window.__slateFreeze);
        const appliedMs = Math.round(freezeTiming.applied - freezeTiming.left);
        assert.ok(freezeTiming.left > 0 && appliedMs >= 140 && appliedMs <= 300, `latest snapshot applied ${appliedMs} ms after leaving (150 ms release + render)`);
        assert.equal(await root.locator('.sl-row-wrap[data-session-id="ses_new_4"]').count(), 0, 'only the latest buffered snapshot is applied');
        pass(`${combo}: AC-12 hover freeze — 5 pushes, DOM unchanged; latest applied ${appliedMs} ms after leave`);

        // A pointerenter with no matching pointerleave (content swapped under a still
        // pointer) must not leave the list frozen: the watchdog releases it.
        await page.evaluate(() => {
          const body = document.querySelector('.slate-root .sl-body');
          body.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: null }));
        });
        assert.equal(await root.locator('.sl-body').getAttribute('data-frozen'), 'true', 'synthetic enter freezes');
        const stray = base();
        stray.sessions.unshift({ ...stray.sessions[1], id: 'ses_stray', state: 'error', title: 'stray' });
        await push(stray);
        await root.locator('.sl-row-wrap[data-session-id="ses_stray"]').waitFor({ state: 'attached', timeout: 1500 });
        pass(`${combo}: missed pointerleave is released by the watchdog`);

        // ---- collapse persistence
        await root.locator('.sl-sec[data-section="running"] .sl-sec-head').click();
        assert.equal(await root.locator('.sl-sec[data-section="running"] .sl-row').count(), 0);
        assert.match(await page.evaluate(() => localStorage.getItem('dsh-slate:collapsed')), /"running":true/);
        await root.locator('.sl-sec[data-section="running"] .sl-sec-head').click();
        assert.equal(await page.evaluate(() => localStorage.getItem('dsh-slate:view')), 'all');
        pass(`${combo}: group collapse and view stored in localStorage`);

        // ---- M11: come-back summary (§2.13, AC-34 UI half) and the inbox action area (§4.2.4)
        await settle();
        await setView('current');
        const awayNow = Date.now();
        const tl = createTranslator(locale);
        const awayLast = { since: awayNow - 2 * 3_600_000 - 60_000, until: awayNow - 60_000, checklist: {}, dismissed: false };
        const awaySnap = base();
        const p0 = awaySnap.projects[0].projectId;
        awayLast.checklist[p0] = 9;
        const seedAway = async (last) => {
          await page.evaluate((st) => {
            localStorage.setItem('dsh-slate:away', JSON.stringify(st));
            window.dispatchEvent(new StorageEvent('storage', { key: 'dsh-slate:away' }));
          }, { v: 1, windows: {}, last });
          await page.waitForTimeout(150);
        };
        await push(awaySnap);
        await seedAway(awayLast);
        await push(base()); // first snapshot after coming back: checklist count then (12)
        const banner = root.locator('.sl-away');
        await banner.waitFor({ state: 'visible', timeout: 3000 });
        await page.waitForFunction(() => /→/.test(document.querySelector('.sl-away-sum')?.textContent || ''), null, { timeout: 3000 });
        const expect = awaySummary(tl, awaySnap, { ...awayLast, checklistBack: { [p0]: 12 } }, { projectId: p0 });
        assert.equal(await banner.locator('.sl-away-title').textContent(), t(`你离开了 ${expect.durationText}`, `You were away ${expect.durationText}`));
        const sum = await banner.locator('.sl-away-sum').textContent();
        assert.ok(expect.done > 0 && sum.includes(t(`完成 ${expect.done}`, `${expect.done} done`)), `done count in "${sum}"`);
        assert.ok(sum.includes(t(`✕ ${expect.failing} 未通过`, `✕ ${expect.failing} failing`)), `failing count in "${sum}"`);
        assert.ok(sum.includes(`9 → 12`), `checklist a → b in "${sum}"`);
        assert.equal(sum.includes(t('报错', 'errors')), expect.errors > 0, 'zero parts are left out');
        const errColor = await page.evaluate(() => {
          const el = document.createElement('span');
          el.style.color = 'var(--dsw-alias-state-error-primary)';
          document.querySelector('.slate-root').appendChild(el);
          const c = getComputedStyle(el).color;
          el.remove();
          return c;
        });
        const redParts = await banner.locator('.sl-away-err').evaluateAll((els) => els.map((el) => [el.textContent, getComputedStyle(el).color]));
        assert.ok(redParts.length >= 1 && redParts.every(([, c]) => c === errColor), 'failing / errors are red');
        assert.equal(await banner.locator('.sl-away-sum > span:not(.sl-away-err):not(.sl-away-sep)').evaluateAll((els, ec) => els.some((el) => getComputedStyle(el).color === ec), errColor), false, 'only those two are red');
        const divs = await root.locator('[data-section="remind-log"] .sl-rl-div').allTextContents();
        assert.deepEqual(divs, [t(`你离开后（${expect.durationText}）`, `Since you left (${expect.durationText})`), t('更早', 'Earlier')], 'log split while the banner shows');
        // One split over the open ones (user 2026-12-04): in each part 要你看 before 在等模型; 已处理 last.
        const awayOrder = await root.locator('[data-section="remind-log"]').locator('.sl-rl, .sl-rl-div, .sl-rl-group').evaluateAll((els) => els.map((el) => (el.classList.contains('sl-rl-div') ? 'div' : el.classList.contains('sl-rl-group') ? 'group' : el.dataset.done === 'true' ? 'done' : el.dataset.status)));
        const firstDone = awayOrder.findIndex((x) => x === 'group' || x === 'done');
        const openPart = firstDone < 0 ? awayOrder : awayOrder.slice(0, firstDone);
        assert.ok(firstDone < 0 || awayOrder.slice(firstDone).every((x) => x === 'group' || x === 'done'), `handled last and unsplit: ${awayOrder}`);
        const parts = [[]];
        for (const x of openPart) if (x === 'div') parts.push([]); else parts[parts.length - 1].push(x);
        for (const p of parts) {
          assert.ok(p.every((x) => x === 'handed' || x === 'waiting'), `open part: ${awayOrder}`);
          assert.ok(!p.includes('waiting') || p.lastIndexOf('handed') < p.indexOf('waiting'), `handed before waiting in each part: ${awayOrder}`);
        }
        let ra = await auditView(page, `${combo}-away`, { view: 'current', currentId });
        assert.equal(ra.blocks[0], 'away', 'banner first');
        await page.evaluate(() => { const b = document.querySelector('.sl-body'); if (b) b.scrollTop = 0; });
        await panel.screenshot({ path: join(shotsDir, `m11-${combo}-away.png`) });
        // All projects: banner without the checklist part.
        await setView('all');
        const allSum = await root.locator('.sl-away .sl-away-sum').textContent();
        assert.equal(allSum.includes('→'), false, 'All: no checklist');
        await auditView(page, `${combo}-away-all`, { view: 'all', currentId });
        await setView('current');
        // ✕ closes it until the next absence; the log is no longer split.
        await banner.locator('.sl-away-x').click();
        await settle();
        assert.equal(await root.locator('.sl-away').count(), 0);
        assert.equal(await root.locator('.sl-rl-div').count(), 0, 'no split after closing');
        assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('dsh-slate:away'))).last.dismissed, true);
        // user 2026-12-01 rule 1: an absence long before anything in this snapshot → no banner,
        // and "waiting" alone (approval / question sessions are in it) never raises one.
        const quietLast = { since: awayNow - 30 * 24 * 3_600_000, until: awayNow - 29 * 24 * 3_600_000, checklist: { [p0]: 12 }, dismissed: false };
        assert.equal(awaySummary(tl, awaySnap, quietLast, { projectId: p0 }), null, 'fixture: nothing in that absence');
        await seedAway(quietLast);
        await push(base());
        await page.waitForTimeout(200);
        assert.equal(await root.locator('.sl-away').count(), 0, 'nothing happened while away: no banner');
        assert.equal(await root.locator('.sl-rl-div').count(), 0, 'nothing happened: no split');
        assert.ok(awaySnap.sessions.some((x) => ['approval', 'question', 'interrupted'].includes(x.state)), 'fixture has sessions waiting for you');
        // Fix (user 2026-12-01): a fresh Host start — the first snapshot after coming back has no
        // checklist yet. Nothing is recorded and nothing shows; once it loads, 9 → 12 is reported.
        const ckLast = { ...quietLast, checklist: { [p0]: 9 } };
        await seedAway(ckLast);
        const unloaded = base();
        unloaded.projects[0].checklist = null;
        await push(unloaded);
        await page.waitForTimeout(250);
        assert.equal(await root.locator('.sl-away').count(), 0, 'checklist not loaded yet: no banner yet');
        assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('dsh-slate:away'))).last.checklistBack, undefined, 'not loaded: nothing recorded');
        await push(base());
        await root.locator('.sl-away').waitFor({ state: 'visible', timeout: 3000 });
        const ckSum = (await root.locator('.sl-away .sl-away-sum').textContent()).trim();
        // Only the checklist happened while away; "waiting" rides along now that the banner shows.
        assert.ok(ckSum.endsWith(t('清单 9 → 12', 'Checklist 9 → 12')) && !/完成|未通过|报错|提醒|done|failing|error|reminder/.test(ckSum), `checklist change alone, reported once loaded: "${ckSum}"`);
        assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('dsh-slate:away'))).last.checklistBack, { [p0]: 12 });
        await banner.locator('.sl-away-x').click();
        await root.locator('.sl-away').waitFor({ state: 'detached', timeout: 3000 });
        await page.mouse.move(2, 2); // leave the panel: hovering freezes the list (AC-12)
        await page.waitForTimeout(250);
        // Rule 3: the model running on its own (no userActedAt, or one from before coming back)
        // keeps the banner; the user's first action after coming back hides it like ✕.
        await seedAway(awayLast);
        await banner.waitFor({ state: 'visible', timeout: 3000 });
        const modelOnly = base();
        modelOnly.userActedAt = new Date(awayLast.until - 5 * 60_000).toISOString();
        await push(modelOnly);
        await page.waitForTimeout(200);
        assert.equal(await root.locator('.sl-away').count(), 1, 'model continuing / acted before coming back: banner stays');
        const acted = base();
        acted.userActedAt = new Date(awayLast.until + 1000).toISOString();
        await push(acted);
        await root.locator('.sl-away').waitFor({ state: 'detached', timeout: 3000 });
        assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('dsh-slate:away'))).last.dismissed, true, 'user acted: dismissed like ✕');
        assert.equal(await root.locator('.sl-rl-div').count(), 0, 'no split after it hides');
        // awaySummary = false: no banner, no split, even with a fresh absence.
        await seedAway(awayLast);
        await root.locator('.sl-away').waitFor({ state: 'visible', timeout: 3000 });
        const offSnap = base();
        offSnap.settings.awaySummary = false;
        await push(offSnap);
        await page.waitForTimeout(200);
        assert.equal(await root.locator('.sl-away').count(), 0, 'awaySummary off: no banner');
        assert.equal(await root.locator('.sl-rl-div').count(), 0, 'awaySummary off: no split');
        await seedAway({ ...awayLast, dismissed: true });
        pass(`${combo}: come-back summary — numbers, red only for failing / errors, log split, ✕, nothing happened / waiting only → none, user acts → hides, model alone → stays, All view, awaySummary off`);

        // Inbox: approval without a pending interaction this Client can answer → "Open session" only;
        // interrupted → Resume (fixed request through dispatchSession resume: true); escalated with the
        // "start a new session" setting → take over button, used only on click.
        await settle();
        const ibSnap = base();
        ibSnap.settings.otherSessionAction = 'spawn';
        ibSnap.sessions.push({ ...ibSnap.sessions.find((x) => x.id === 'ses_appr0'), id: 'ses_int0', title: t('重构提醒引擎（强杀后）', 'Refactor reminder engine (killed)'), state: 'interrupted', live: false, line2: { kind: 'interrupted', text: '' }, reminder: null });
        ibSnap.sessions.find((x) => x.id === 'ses_fail0').live = true;
        // 0.2.2 rows (NOTES 「按钮方案」, SPEC §4.2.4): an escalated failing (idle, context 31%), an
        // escalated failing whose session runs again, an error, and a failing Slate still handles.
        {
          const ago = (ms) => new Date(Date.now() - ms).toISOString();
          const proto = ibSnap.sessions.find((x) => x.id === 'ses_appr0');
          const failure = { command: 'cd "/work/shop" && npm test -- --test-name-pattern "cart totals round half up"', exitCode: 1, at: ago(2 * 60_000), nth: 2 };
          const escFailing = (id, hex) => ({ at: ago(3 * 60_000), sessionId: id, causeId: `c${hex}`, kind: 'failing', delivery: 'delivered', attempt: 2, summary: 'npm test exit 1', response: 'escalated', responseCode: 'escalated', responseText: '' });
          const add = (s) => ibSnap.sessions.push({ ...proto, ratio: undefined, ratioAt: undefined, escalated: false, reminder: null, live: true, ...s });
          add({ id: 'ses_failesc', title: t('合计四舍五入', 'Round the totals'), state: 'failing', stateAt: ago(2 * 60_000), ratio: 0.31, ratioAt: ago(60_000), failingOwned: false, escalated: true, escalatedAt: ago(2 * 60_000), line2: { kind: 'failing', text: 'exit 1 · npm test -- --test-name-pattern …' }, failure, reminder: escFailing('ses_failesc', 'a1a1a1a1a1a1a1a1') });
          add({ id: 'ses_failrun', title: t('优惠码叠加', 'Stack coupon codes'), state: 'running', stateAt: ago(30_000), ratio: 0.31, ratioAt: ago(60_000), escalated: true, escalatedAt: ago(5 * 60_000), line2: { kind: 'todo', text: 'todo 1/2 · 叠加规则' }, failure, reminder: escFailing('ses_failrun', 'b2b2b2b2b2b2b2b2') });
          add({ id: 'ses_err0', title: t('导出订单', 'Export orders'), state: 'error', stateAt: ago(4 * 60_000), line2: { kind: 'error', text: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' } });
          add({ id: 'ses_failown', title: t('整理样式', 'Tidy styles'), state: 'failing', stateAt: ago(60_000), lastActivityAt: ago(60_000), failingOwned: true, line2: { kind: 'failing', text: 'exit 1 · npm run lint' }, failure: { ...failure, command: 'npm run lint', nth: 1 } });
        }
        await push(ibSnap);
        await page.waitForTimeout(200);
        await chip('ses_appr0').click();
        const apInbox = root.locator('.sl-inbox[data-inbox-for="ses_appr0"]');
        await apInbox.waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await apInbox.getAttribute('data-inbox-mode'), 'jump', 'nothing answerable in this Client: jump only');
        assert.deepEqual(await apInbox.locator('.sl-ib-actions button').allTextContents(), [t('打开会话', 'Open session')]);
        // REVIEW_SHOTS_DIR (optional): an approval while the host version is not in
        // INBOX_VERIFIED_HOSTS → "Open session" only (zh light).
        if (process.env.REVIEW_SHOTS_DIR && combo === 'zh-light') {
          const rv = structuredClone(ibSnap);
          rv.capabilities.hostVersion = '0.2.3';
          await push(rv);
          await page.waitForTimeout(300);
          const rvInbox = root.locator('.sl-inbox[data-inbox-for="ses_appr0"]');
          if (!(await rvInbox.isVisible())) await chip('ses_appr0').click();
          await rvInbox.waitFor({ state: 'visible', timeout: 3000 });
          assert.deepEqual(await rvInbox.locator('.sl-ib-actions button').allTextContents(), ['打开会话'], 'unverified host version: jump only');
          await mkdir(process.env.REVIEW_SHOTS_DIR, { recursive: true });
          await panel.screenshot({ path: join(process.env.REVIEW_SHOTS_DIR, 'review-3-inbox-unverified-host-zh-light.png') });
          await push(ibSnap);
          await page.waitForTimeout(300);
          if (!(await apInbox.isVisible())) await chip('ses_appr0').click();
        }
        await chip('ses_int0').click();
        const intInbox = root.locator('.sl-inbox[data-inbox-for="ses_int0"]');
        await intInbox.waitFor({ state: 'visible', timeout: 3000 });
        assert.deepEqual(await intInbox.locator('.sl-ib-actions button').allTextContents(), [t('续跑', 'Resume'), t('打开会话', 'Open session')]);
        rpc.calls.length = 0;
        await intInbox.locator('[data-action="resume"]').click();
        await intInbox.locator('.sl-ib-note').waitFor({ state: 'visible', timeout: 3000 });
        const resumeCall = rpc.calls.find((c) => c.endpoint === 'dispatchSession');
        assert.deepEqual({ ...resumeCall.payload }, { projectId: p0, targetSessionId: 'ses_int0', resume: true, brief: '', locale });
        await auditView(page, `${combo}-inbox-interrupted`, { view: 'current', currentId });
        await page.evaluate(() => { const b = document.querySelector('.sl-body'); if (b) b.scrollTop = 0; });
        await panel.screenshot({ path: join(shotsDir, `m11-${combo}-inbox-interrupted.png`) });
        await chip('ses_fail0').click();
        const failInbox = root.locator('.sl-inbox[data-inbox-for="ses_fail0"]');
        await failInbox.waitFor({ state: 'visible', timeout: 3000 });
        // 0.2.2 (NOTES 「按钮方案」, shot-needs-both): failing (straight to you) + 「↑ 要你看」 on one
        // session: 知道了 (text) · 在原会话修复 · 新建会话修复 (primary: context 79%), and the fourth
        // button 开新会话接手 behind 「⋯」. No 打开会话 button: the session row above opens it.
        // 「⋯」 sits in span.sl-fix-more (it anchors its menu), one level below the other buttons.
        const failBtns = failInbox.locator('.sl-fix[data-fix-for="ses_fail0"] > .sl-ib-actions > button, .sl-fix[data-fix-for="ses_fail0"] > .sl-ib-actions > .sl-fix-more > button');
        assert.deepEqual(await failBtns.allTextContents(), [t('知道了', 'Got it'), t('在原会话修复', 'Fix in this session'), t('新建会话修复', 'Fix in new session'), '⋯']);
        assert.equal(await failInbox.locator('[data-action="ack"]').getAttribute('class'), 'sl-text-btn', '知道了 is a text button');
        assert.deepEqual(await failInbox.locator('.sl-ib-actions > button.is-primary').allTextContents(), [t('新建会话修复', 'Fix in new session')], 'one primary: 新建会话修复 at 79%');
        assert.equal(await failInbox.locator('.sl-fix-note').getAttribute('data-note'), 'ctxHigh');
        assert.equal(await failInbox.locator('.sl-fix-note').textContent(), t('上下文 79%，建议新会话', 'Context 79%, a new session is better'));
        assert.equal(await failInbox.locator('[data-action="open"]').count(), 0, 'no 打开会话 button');
        assert.equal(await failInbox.locator('[data-action="takeover"]').count(), 0, '开新会话接手 only behind ⋯');
        // Three layers of the failure block; its hint is left to the 要你看 block (one 知道了 for both).
        const failBlock = failInbox.locator('[data-inbox="failing"]');
        assert.equal(await failBlock.locator('.sl-ib-kind').textContent(), t('未通过', 'Failing'));
        assert.equal(await failBlock.locator('.sl-tag[data-tone="fail"]').textContent(), '✕exit 1');
        assert.equal(await failBlock.locator('.sl-rl-hint').count(), 0, 'one hint for both');
        const escBlock = failInbox.locator('[data-inbox="escalated"]');
        assert.equal(await escBlock.locator('.sl-ib-kind').textContent(), t('没跑测试', 'No tests run'));
        assert.equal(await escBlock.locator('.sl-tag[data-tone="handed"]').textContent(), t('↑要你看', '↑For you'));
        assert.equal(await escBlock.locator('.sl-rl-lead').textContent(), t('提醒 2 次模型没补跑 →', 'Reminded 2×, model didn\'t run a check →'));
        assert.equal(await escBlock.locator('.sl-rl-hint').textContent(), t('命令再跑通过、模型补跑测试或构建，或你在会话里回复，都会自动消失；点「知道了」两件一起消掉', 'Both go away when the command passes, the model runs a test or build, or you reply in the session; Got it clears both'));
        // 320px panel (user 2026-12-04): the tag + sentence line measured here for the report.
        console.log(`[0.2.1] inbox handed sentence: ${await escBlock.locator('.sl-rl-st').evaluate((el) => `${Math.round(el.getBoundingClientRect().height)}px high, ${Math.round(el.getBoundingClientRect().width)}px wide`)}`);
        const needCount = async () => Number(((await root.locator('[data-section="need"] > .sl-sec-head').textContent()) || '').match(/\((\d+)\)/)?.[1]);
        const needBefore = await needCount();
        rpc.calls.length = 0;
        await failInbox.locator('[data-action="ack"]').click();
        await page.waitForTimeout(300);
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint === 'acknowledgeState').map((c) => c.payload), [{ sessionId: 'ses_fail0' }], '知道了 → acknowledgeState, id only');
        assert.equal(rpc.calls.some((c) => c.endpoint === 'acknowledgeReminder' || c.endpoint === 'spawnTakeover' || c.endpoint === 'dispatchFixInPlace'), false, 'nothing else is sent or opened');
        // §4.5: the answered snapshot shows at once with the pointer still on the list; then
        // the original one is put back (after leaving) for the take-over steps below. The Host
        // reads the state as idle (ackedState / ackedAt) and closes the escalated cause.
        {
          const acked = structuredClone(ibSnap);
          acked.revision = ++revision;
          const ses = acked.sessions.find((x) => x.id === 'ses_fail0');
          Object.assign(ses, { state: 'idle', ackedState: 'failing', ackedAt: new Date().toISOString(), escalated: false });
          ses.reminder = { ...ses.reminder, response: 'acknowledged', respondedAt: new Date().toISOString() };
          assert.equal(await root.locator('.sl-body').evaluate((el) => el.matches(':hover')), true, 'pointer still on the list');
          await push(acked);
          await page.waitForFunction(() => !document.querySelector('.sl-chip[data-session-id="ses_fail0"]'), null, { timeout: 1000 });
          assert.equal(await root.locator('.sl-body').getAttribute('data-frozen'), 'true', 'applied through the freeze, not after it');
          assert.equal(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"]').count(), 0, 'its inbox closes with the chip');
          assert.equal(await needCount(), needBefore - 1, '需要确认 count drops by one');
          // shot-needs-after: a grey 「已处理 1」 record at the bottom of 需要确认.
          const ackedGroup = root.locator('[data-section="need"] .sl-acked');
          assert.equal(await ackedGroup.locator('.sl-rl-group').textContent(), t('已处理 1', 'Handled 1'));
          const ackedRow = ackedGroup.locator('.sl-acked-row[data-session-id="ses_fail0"]');
          assert.equal(await ackedRow.getAttribute('data-acked'), 'failing');
          assert.equal(await ackedRow.locator('.sl-glyph').textContent(), '✕');
          assert.match(await ackedRow.locator('.sl-acked-tag').textContent(), t(/^✓ 你已确认 · \d{2}:\d{2}$/, /^✓ Marked as seen · \d{2}:\d{2}$/));
          assert.equal(await ackedRow.locator('button').count(), 0, 'the grey record has no buttons');
          await panel.screenshot({ path: join(shotsDir, `m11-${combo}-inbox-acked.png`) });
          await settle();
          const back = structuredClone(ibSnap);
          back.revision = ++revision;
          await push(back);
          await root.locator('.sl-body[data-frozen="false"]').waitFor({ timeout: 3000 });
          if (!(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"]').count())) await chip('ses_fail0').click();
          await failInbox.locator('[data-inbox="escalated"]').waitFor({ state: 'visible', timeout: 3000 });
        }
        await auditView(page, `${combo}-inbox-escalated`, { view: 'current', currentId });
        await page.evaluate(() => { const b = document.querySelector('.sl-body'); if (b) b.scrollTop = 0; });
        await panel.screenshot({ path: join(shotsDir, `m11-${combo}-inbox-escalated.png`) });
        // 开新会话接手 behind 「⋯」 (NOTES decision 14): open the menu, then pick it.
        await failInbox.locator('[data-action="more"]').click();
        assert.deepEqual(await failInbox.locator('.sl-fix-menu [role="menuitem"]').allTextContents(), [t('开新会话接手', 'Start a new session to take over')]);
        await failInbox.locator('.sl-fix-menu [data-action="takeover"]').click();
        await page.waitForTimeout(300);
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint === 'spawnTakeover').map((c) => c.payload), [{ sessionId: 'ses_fail0', causeId: ibSnap.sessions.find((x) => x.id === 'ses_fail0').reminder.causeId }]);
        // Setting "send": no take-over button.
        const sendSnap = { ...ibSnap, revision: ++revision, settings: { ...ibSnap.settings, otherSessionAction: 'send' } };
        await push(sendSnap);
        await settle();
        // The clicked button went disabled while busy (no blur in Chrome): the 500 ms watchdog releases the freeze.
        await root.locator('.sl-body[data-frozen="false"]').waitFor({ timeout: 3000 });
        if (!(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"]').count())) await chip('ses_fail0').click();
        assert.equal(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"] [data-action="more"]').count(), 0, 'setting "send": no ⋯ (nothing behind it)');
        assert.deepEqual(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"] .sl-fix > .sl-ib-actions > button').allTextContents(), [t('知道了', 'Got it'), t('在原会话修复', 'Fix in this session'), t('新建会话修复', 'Fix in new session')]);
        // Confirmed (user 2026-11-30): with "spawn" but the session not in this DSH window → no take-over button.
        const elsewhereSnap = structuredClone(ibSnap);
        elsewhereSnap.revision = ++revision;
        elsewhereSnap.sessions.find((x) => x.id === 'ses_fail0').live = false;
        await push(elsewhereSnap);
        await settle();
        if (!(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"]').count())) await chip('ses_fail0').click();
        await root.locator('.sl-inbox[data-inbox-for="ses_fail0"]').waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await root.locator('.sl-inbox[data-inbox-for="ses_fail0"] [data-action="more"]').count(), 0, 'not in this window: no take-over behind ⋯');
        await chip('ses_fail0').click();
        pass(`${combo}: inbox — jump-only approval, Resume on interrupted; failing + 要你看: 知道了 · fixes · ⋯, one 知道了 → acknowledgeState, chip gone, count −1, grey 已处理; take over only behind ⋯ with the spawn setting`);

        // ---- 0.2.2 failing / error rows (NOTES 「按钮方案」, shot-fix-states, shot-escalation)
        await settle();
        const fixSnap = structuredClone(ibSnap);
        fixSnap.revision = ++revision;
        await push(fixSnap);
        await root.locator('.sl-body[data-frozen="false"]').waitFor({ timeout: 3000 });
        const fixBtns = (id, extra = '') => root.locator(`.sl-inbox[data-inbox-for="${id}"] .sl-fix > .sl-ib-actions > button${extra}`);
        const openChip = async (id) => {
          if (!(await root.locator(`.sl-inbox[data-inbox-for="${id}"]`).count())) await chip(id).click();
          await root.locator(`.sl-inbox[data-inbox-for="${id}"]`).waitFor({ state: 'visible', timeout: 3000 });
        };
        // Escalated failing, idle, context 31%: ↑ on the chip and the row, the third (reminder)
        // line, row 74px; 知道了 · 新建会话修复 · 在原会话修复 (primary, rightmost).
        assert.equal(await chip('ses_failesc').locator('.sl-up').count(), 1, 'escalated failing chip carries ↑');
        await openChip('ses_failesc');
        const escRowF = root.locator('.sl-chip-open .sl-row-wrap[data-session-id="ses_failesc"]');
        assert.equal(await escRowF.locator('.sl-line1 .sl-up').count(), 1, 'escalated failing row carries ↑');
        assert.equal(await escRowF.locator('.sl-row').getAttribute('data-remind'), 'true');
        assert.equal(await escRowF.locator('.sl-remind').textContent(), t('Slate · 测试未通过 → ↑ 提醒 2 次没修好 → 请你看一下', 'Slate · Tests not passing → ↑ Reminded 2×, still not fixed → take a look'));
        const escRowH = await escRowF.locator('.sl-row').evaluate((el) => el.getBoundingClientRect().height);
        assert.ok(Math.abs(escRowH - 74) <= 1, `escalated failing row is 74px with its reminder line, got ${escRowH}`);
        assert.deepEqual(await fixBtns('ses_failesc').allTextContents(), [t('知道了', 'Got it'), t('新建会话修复', 'Fix in new session'), t('在原会话修复', 'Fix in this session')], 'idle, low context: 在原会话修复 rightmost');
        assert.deepEqual(await fixBtns('ses_failesc', '.is-primary').allTextContents(), [t('在原会话修复', 'Fix in this session')]);
        const escInbox = root.locator('.sl-inbox[data-inbox-for="ses_failesc"]');
        assert.equal(await escInbox.locator('.sl-fix-note').count(), 0, 'no note when 在原会话修复 is primary');
        const escFail = escInbox.locator('[data-inbox="failing"]');
        assert.equal(await escFail.locator('.sl-tag[data-tone="fail"]').textContent(), '✕exit 1');
        assert.match(await escFail.locator('.sl-rl-when').textContent(), t(/^\d{2}:\d{2} · 本轮第 2 次$/, /^\d{2}:\d{2} · failure 2 this turn$/));
        assert.equal(await escFail.locator('.sl-code').textContent(), 'cd "/work/shop" && npm test -- --test-name-pattern "cart totals round half up"', 'the whole command, not cut');
        assert.equal(await escFail.locator('.sl-rl-hint').textContent(), t('已提醒模型 2 次，它没修好就收尾了，现在交给你。命令再跑通过，或这个会话开始下一轮，会自动消失；判断是误报就点「知道了」', 'The model was reminded 2 times and ended without fixing it, so it is yours now. It goes away when the command passes, or when this session starts its next turn; if it is a false alarm, press Got it'));
        // Hover 在原会话修复 → the prompt preview (dispatchFixInPlace with preview: true, nothing sent).
        rpc.previewPrompt = t('这条验证命令失败了，之前已经提醒过你两次，到现在还是没跑通过。', 'This check failed, you were already reminded about it twice, and it still has not passed.');
        rpc.calls.length = 0;
        await escInbox.locator('[data-action="fix-here"]').hover();
        const preview = escInbox.locator('.sl-fix-preview[data-preview-for="ses_failesc"]');
        await preview.locator('.sl-fix-preview-text', { hasText: rpc.previewPrompt }).waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await preview.locator('.sl-fix-preview-head').textContent(), t('以你的身份发到这个会话，然后打开它', 'Sent as you to this session, which then opens'));
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint === 'dispatchFixInPlace').map((c) => c.payload), [{ sessionId: 'ses_failesc', locale, causeId: 'ca1a1a1a1a1a1a1a1', preview: true }], 'preview: ids, locale, preview flag');
        await panel.screenshot({ path: join(shotsDir, `m11-${combo}-fix-preview.png`) });
        // Click: the same call without preview (the Host builds and sends the prompt).
        rpc.calls.length = 0;
        await escInbox.locator('[data-action="fix-here"]').click();
        await page.waitForTimeout(300);
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint === 'dispatchFixInPlace').map((c) => c.payload), [{ sessionId: 'ses_failesc', locale, causeId: 'ca1a1a1a1a1a1a1a1' }], '在原会话修复 → dispatchFixInPlace');
        await settle();
        await push({ ...structuredClone(fixSnap), revision: ++revision });
        await root.locator('.sl-body[data-frozen="false"]').waitFor({ timeout: 3000 });
        // Escalated failing whose session runs again: 在原会话修复 greyed with the running note,
        // 新建会话修复 primary (rightmost); no preview on the greyed button.
        await openChip('ses_failrun');
        assert.deepEqual(await fixBtns('ses_failrun').allTextContents(), [t('知道了', 'Got it'), t('在原会话修复', 'Fix in this session'), t('新建会话修复', 'Fix in new session')], 'running: 在原会话修复 moves left');
        const runInbox = root.locator('.sl-inbox[data-inbox-for="ses_failrun"]');
        assert.equal(await runInbox.locator('[data-action="fix-here"]').isDisabled(), true, 'running: 在原会话修复 greyed');
        assert.deepEqual(await fixBtns('ses_failrun', '.is-primary').allTextContents(), [t('新建会话修复', 'Fix in new session')]);
        assert.equal(await runInbox.locator('.sl-fix-note').getAttribute('data-note'), 'running');
        assert.equal(await runInbox.locator('.sl-fix-note').textContent(), t('会话正在运行，停下后才能发到原会话', 'The session is running; it can take this once it stops'));
        // Error row: three layers, the hint says why it comes straight to you; same buttons.
        await openChip('ses_err0');
        const errInbox = root.locator('.sl-inbox[data-inbox-for="ses_err0"]');
        assert.equal(await errInbox.locator('[data-inbox="error"] .sl-tag[data-tone="fail"]').textContent(), t('!报错', '!Error'));
        assert.equal(await errInbox.locator('[data-inbox="error"] .sl-rl-hint').textContent(), t('会话停在报错上，模型已经停了，Slate 没法先提醒它，所以直接交给你。这个会话开始下一轮会自动消失；不用处理就点「知道了」', 'The session stopped on an error and the model has stopped, so Slate could not remind it first and this comes straight to you. It goes away when this session starts its next turn; if nothing needs doing, press Got it'));
        assert.deepEqual(await fixBtns('ses_err0').allTextContents(), [t('知道了', 'Got it'), t('新建会话修复', 'Fix in new session'), t('在原会话修复', 'Fix in this session')], 'error row: 知道了 · 新建会话修复 · 在原会话修复');
        rpc.calls.length = 0;
        await errInbox.locator('[data-action="ack"]').click();
        await page.waitForTimeout(300);
        assert.deepEqual(rpc.calls.filter((c) => c.endpoint === 'acknowledgeState').map((c) => c.payload), [{ sessionId: 'ses_err0' }], 'error 知道了 → acknowledgeState');
        await settle();
        await push({ ...structuredClone(fixSnap), revision: ++revision });
        await root.locator('.sl-body[data-frozen="false"]').waitFor({ timeout: 3000 });
        // E2: a failing Slate still handles sits under 近期完成 with its ✕, no chip, no buttons
        // (checked as a row in All, where recently done lists rows rather than one line).
        assert.equal(await chip('ses_failown').count(), 0, 'owned failing: no chip');
        await setView('all');
        assert.equal(await root.locator('[data-section="attention"] .sl-row-wrap[data-session-id="ses_failown"]').count(), 0, 'owned failing: not in needs-you');
        const ownRow = root.locator('[data-section="done"] .sl-row-wrap[data-session-id="ses_failown"]');
        assert.equal(await ownRow.count(), 1, 'owned failing: under recently done');
        assert.equal(await ownRow.locator('.sl-line1 .sl-glyph').textContent(), '✕');
        assert.equal(await ownRow.locator('.sl-up').count(), 0);
        await ownRow.locator('.sl-row').click();
        await ownRow.locator('.sl-detail').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await ownRow.locator('.sl-fix, [data-action="ack"], [data-action="fix"], [data-action="fix-here"], [data-action="takeover"]').count(), 0, 'owned failing: no 知道了 / fix buttons');
        await ownRow.locator('.sl-row').click();
        pass(`${combo}: 0.2.2 rows — escalated failing ↑ + reminder line 74px; primary rightmost and swapped by context / running (greyed); hover preview; fix-here call; error row; owned failing under recently done without buttons`);

        // ---- X12 degraded: no Strata (with and without stray ratios), no Mem0, empty All
        await settle();
        for (const variant of ['noStrataStray', 'noStrata']) {
          const snap = buildStressSnapshot({ currentId, revision: ++revision, strata: variant !== 'noStrataStray' ? false : true, mem0: false });
          if (variant === 'noStrataStray') snap.capabilities.strata = false;
          await push(snap);
          await page.waitForTimeout(150);
          for (const view of ['current', 'all']) {
            await setView(view);
            const r = await auditView(page, `${combo}-${variant}-${view}`, { view, currentId });
            assert.equal(r.rows.some((x) => x.ratio), false, `X12 ${variant}: no level shown`);
            assert.equal(/(^|\D)0%|未安装|not installed/i.test(r.text), false, `X12 ${variant}: no placeholder`);
            assert.equal(await root.locator('[data-section="background"], .sl-pc-bg-wrap, .sl-pc-bg').count(), 0, 'no background without Mem0');
            assert.equal(/来自 DSH-Mem0|from DSH-Mem0/i.test(r.text), false, 'no Mem0 source tag without Mem0');
          }
        }
        await push(buildStressSnapshot({ currentId, revision: ++revision, emptyAll: true }));
        await page.waitForTimeout(150);
        await setView('all');
        const emptyAll = await auditView(page, `${combo}-empty-all`, { view: 'all', currentId });
        assert.equal(emptyAll.emptyText, t('没有进行中的会话', 'Nothing running'));
        pass(`${combo}: X12 degraded variants; empty All`);

        // ---- settings page: floating save bar (§4.9.1)
        {
          await page.getByRole('button', { name: 'Plugins' }).first().click();
          await page.waitForTimeout(600);
          await page.getByText(/^Slate( Projects)?$/).first().click();
          const sp = page.locator('[data-slate-settings]');
          await sp.locator('.slate-segment').first().waitFor({ timeout: 15_000 });
          const bar = sp.locator('.slate-savebar');
          assert.equal(await bar.count(), 0, `[${combo}] no save bar without changes`);
          const seconds = sp.locator('[data-slate-refresh] [role=radio]');
          for (const [w, hgt] of [[1600, 1000], [800, 800], [400, 800], [360, 800]]) {
            await page.setViewportSize({ width: w, height: hgt });
            await page.waitForTimeout(400);
            await seconds.first().click();
            await bar.waitFor({ timeout: 3000 });
            assert.equal(await bar.locator('.slate-savebar-text').innerText(), t('有未保存的修改', 'Unsaved changes'));
            assert.deepEqual(await bar.locator('button').allInnerTexts(), [t('放弃', 'Discard'), t('保存设置', 'Save settings')]);
            // At the top and in the middle of the Slate page it floats inside the window; at the end
            // it covers nothing. Other host sections come before the Slate page in the same scroller,
            // and a sticky bar floats only while its own page is on screen, so scroll to the page
            // itself rather than to the scroller's top.
            const read = (block) => sp.evaluate(async (el, block) => {
              let s = el.parentElement;
              while (s && !(s.scrollHeight > s.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
              const port = () => {
                if (!s || s === document.scrollingElement) return { top: 0, bottom: innerHeight, pad: 0 };
                const r = s.getBoundingClientRect();
                return { top: Math.max(0, r.top), bottom: Math.min(innerHeight, r.bottom), pad: parseFloat(getComputedStyle(s).paddingBottom) || 0 };
              };
              if (block === 'end') {
                el.lastElementChild.scrollIntoView({ block: 'end' });
                if (s) s.scrollTop = s.scrollHeight;
              } else {
                const r = el.getBoundingClientRect();
                const p = port();
                const by = block === 'top' ? r.top - p.top : (r.top + r.bottom) / 2 - (p.top + p.bottom) / 2;
                (s || document.scrollingElement).scrollBy({ top: by, behavior: 'instant' });
              }
              await new Promise((r) => setTimeout(r, 150));
              const rect = (x) => { const r = x.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
              const b = el.querySelector('.slate-savebar');
              const hit = (x) => { const r = x.getBoundingClientRect(); return x.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
              const cards = el.querySelectorAll('.slate-card');
              return {
                bar: rect(b), page: rect(el), port: port(), card: rect(cards[cards.length - 1]), actions: rect(el.querySelector('.slate-actions')),
                resetHit: hit(el.querySelector('[data-slate-reset]')), buttonsHit: [...b.querySelectorAll('button')].every(hit),
                inner: b.scrollWidth - b.clientWidth, pad: getComputedStyle(b).position, vh: innerHeight, vw: innerWidth,
              };
            }, block);
            const label = `[${combo}] save bar at ${w}px`;
            for (const block of ['top', 'middle']) {
              const at = await read(block);
              assert.equal(at.pad, 'sticky');
              assert.ok(at.bar.top >= 0 && at.bar.bottom <= at.vh, `${label}: in the window at the ${block} of the page ${JSON.stringify(at)}`);
              // Page taller than the visible area: the bar floats at the bottom (12px plus the
              // scroller's own padding, with some slack), not at its place at the end of the page.
              if (at.page.bottom - at.page.top > at.port.bottom - at.port.top) {
                const gap = at.port.bottom - at.bar.bottom;
                assert.ok(gap >= 0 && gap <= 40 + at.port.pad, `${label}: floats near the bottom of the window at the ${block} of the page ${JSON.stringify(at)}`);
              }
              assert.equal(at.buttonsHit, true, `${label}: buttons clickable at the ${block} of the page`);
            }
            // SAVEBAR_SHOTS_DIR (optional): the bar floating mid-page at 1600 px (the loop above ends
            // in the middle of the page), and below the Reset row at 400 px.
            const shotsTo = process.env.SAVEBAR_SHOTS_DIR;
            if (shotsTo && w === 1600) {
              await mkdir(shotsTo, { recursive: true });
              await page.screenshot({ path: join(shotsTo, `${combo}-savebar.png`) });
            }
            const end = await read('end');
            if (shotsTo && w === 400) {
              // Crop to the last card, the Reset row and the bar: the host's plugin-detail sections
              // below .slate-page show a real local source path and must not be in the image.
              const top = Math.max(0, end.card.top - 16);
              const bottom = Math.min(end.vh, end.page.bottom, end.bar.bottom + 16);
              await page.screenshot({ path: join(shotsTo, `${combo}-savebar-narrow.png`), clip: { x: 0, y: top, width: end.vw, height: bottom - top } });
            }
            assert.ok(end.bar.left >= Math.max(0, end.page.left - 1) && end.bar.right <= Math.min(end.vw, end.page.right + 1) && end.inner <= 1, `${label}: no overflow ${JSON.stringify(end)}`);
            assert.ok(end.actions.bottom <= end.bar.top && end.card.bottom <= end.actions.top, `${label}: covers neither the last card nor Reset ${JSON.stringify(end)}`);
            assert.equal(end.resetHit, true, `${label}: Reset reachable`);
            assert.equal(end.buttonsHit, true, `${label}: buttons clickable at the end`);
            await bar.locator('[data-slate-discard]').click();
            await bar.waitFor({ state: 'detached', timeout: 3000 });
            assert.equal(await seconds.nth(2).getAttribute('aria-checked'), 'true', `${label}: Discard restores 60 s`);
          }
          pass(`${combo}: save bar appears on a change, covers nothing at 1600 / 800 / 400 / 360 px, gone after Discard`);
        }

        await context.close();
      }
    }

    assert.deepEqual(errors, [], `browser errors:\n${errors.join('\n')}`);
    console.log(`[dsh-slate ui-stress] PASSED ${checks.length} checks, 0 browser errors`);
    if (keepShotsDir) console.log(`[dsh-slate ui-stress] screenshots (fixture data) in ${shotsDir}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (web) await stopProcess(web.child);
    await rm(runDir, { recursive: true, force: true });
    const postSnapshot = snapshotExistingDsh();
    assert.deepEqual(postSnapshot, preSnapshot, 'existing ~/.dsh desktop/web profiles must stay untouched');
  }
}


main().catch((err) => {
  console.error('[dsh-slate ui-stress] FAILED:', err);
  process.exit(1);
});
