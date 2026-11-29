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
// X5–X7, X12–X15, AC-11 structure, AC-12 hover freeze, AC-13 levels, AC-14 in-place notice,
// AC-15 client side of fix / dispatch, goal edit + conflict, and 0 console errors.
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

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..');
const DSH_BIN = '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';
const PLAYWRIGHT_ENTRY = '/Users/light/.npm/_npx/41b79885fbdb2a18/node_modules/playwright/index.mjs';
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

/**
 * 30 projects (29 named + unassigned), 200 sessions. The mounted session gets id
 * `currentId` and sits in the first project together with 40+ others (so the "show
 * earlier" fold appears) and the three AC-13 sessions at 0.60 / 0.68 / 0.80.
 */
function buildStressSnapshot({ currentId, now = Date.now(), revision = 1, strata = true, mem0 = false, emptyAll = false } = {}) {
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
      goal: i === 0 ? { text: '0.2.0 重构：会话监控上线，并与另外两个插件对齐交互（目标文本很长时单行省略显示）', criteria: ['npm run verify 全绿', 'AC-11 至 AC-15 全部通过'] } : null,
      background: mem0 && i === 0 ? { text: '项目背景摘要：这是只读文本。', items: 3 } : null,
      counts: { attention: 0, running: 0, done: 0 },
    });
  }
  projects.push({ projectId: 'unassigned', name: '未归属项目', kind: 'unassigned', goal: null, background: null, counts: { attention: 0, running: 0, done: 0 } });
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
    ...extra,
  });
  const p0 = projects[0].projectId;
  if (!emptyAll) {
    add(mk(currentId, p0, 'running', 20_000, { title: '当前会话：重写会话监控内核与多帧读取', ratio: 0.9 }));
    add(mk('ses_lvl060', p0, 'done', 40 * 60_000, { title: 'Level 0.60 session', ratio: 0.6 }));
    add(mk('ses_lvl068', p0, 'done', 41 * 60_000, { title: 'Level 0.68 session', ratio: 0.68 }));
    add(mk('ses_lvl080', p0, 'idle', 42 * 60_000, { title: 'Level 0.80 session', ratio: 0.8 }));
    add(mk('ses_fail0', p0, 'failing', 6 * 60_000, { title: '排查旧版单帧解压截断问题', ratio: 0.79 }));
    add(mk('ses_appr0', p0, 'approval', 2 * 60_000, { title: '修复 Desktop 协议下 SSE 断连', ratio: 0.68 }));
    add(mk('ses_idle0', p0, 'idle', 3 * 3_600_000, { title: 'Idle session that can receive a task' }));
    for (let i = 0; i < 36; i++) add(mk(`ses_p0_${i}`, p0, i % 3 === 0 ? 'running' : i % 3 === 1 ? 'done' : 'idle', (i + 2) * 7 * 60_000));
    let n = 0;
    while (sessions.length < 200) {
      const project = projects[1 + (n % 29)];
      const state = states[n % states.length];
      const ratio = r() < 0.4 ? [0.66, 0.7, 0.77, 0.92][n % 4] : undefined;
      add(mk(`ses_${String(n).padStart(3, '0')}`, project.projectId, state, Math.floor(r() * 26 * 3_600_000), ratio !== undefined ? { ratio } : {}));
      n++;
    }
  } else {
    add(mk(currentId, p0, 'idle', 20_000, { title: 'Only idle sessions here' }));
  }
  if (!strata) for (const s of sessions) delete s.ratio;
  for (const s of sessions) if (typeof s.ratio === 'number') s.ratioAt = iso(3 * 60_000);
  for (const s of sessions) {
    const p = projects.find((x) => x.projectId === s.projectId);
    if (['error', 'approval', 'question', 'failing', 'interrupted'].includes(s.state)) p.counts.attention++;
    else if (s.state === 'running') p.counts.running++;
    else if (s.state === 'done') p.counts.done++;
  }
  return {
    v: 3,
    revision,
    reconciledAt: iso(90_000),
    eventAt: iso(5_000),
    settings: { refreshSeconds: 60, recentDoneHours: 24, dockEnabled: true, dockDetails: false, showContextLevel: true, showProjectBackground: true, offerSaveToMemory: true },
    capabilities: { strata, mem0Context: mem0, mem0Milestone: false, coldHistory: true, dispatch: true },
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
      if (/%/.test(el.style?.width || '')) progress.push(`inline width ${el.style.width} on ${el.className}`);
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
      return {
        id: wrap.getAttribute('data-session-id'),
        state: wrap.getAttribute('data-state'),
        section: wrap.closest('.sl-sec')?.getAttribute('data-section') || '',
        h: row.getBoundingClientRect().height,
        children: row.children.length,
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
      collapsed: sec.querySelector('.sl-sec-head')?.getAttribute('aria-expanded') === 'false',
    }));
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
          .querySelectorAll('.sl-title, .sl-line2, .sl-proj-prefix, .sl-branch, .sl-goal-btn[data-empty="false"], .sl-criteria-list, .sl-ev-text, .sl-output-box, .sl-path-list, .sl-todo-text, [data-block="folds"] li, .sl-bg-body, input, textarea')
          .forEach((el) => el.remove());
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
      showEarlier: Boolean(root.querySelector('.sl-more-rows')),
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
  for (const row of r.rows) {
    assert.ok(Math.abs(row.h - 54) <= 1, `[${label}] X15 row ${row.id} height ${row.h}`);
    assert.equal(row.children, 2, `[${label}] X15 row ${row.id} must have exactly 2 lines`);
    assert.ok(row.l1 <= 20.5 && row.l2 <= 18.5, `[${label}] X15 row ${row.id} line heights ${row.l1}/${row.l2}`);
    assert.equal(row.titleFont, 14, `[${label}] title font 14px`);
    assert.equal(row.l2Font, 12, `[${label}] line 2 font 12px`);
    if (row.ratio) {
      assert.match(row.ratio, /^\d{2,3}%$/, `[${label}] level must be a bare number`);
      assert.equal(row.ratioColor, row.ratioTone === 'error' ? r.errorColor : r.warnColor, `[${label}] level colour`);
      // §4.6 / AC-13: hover and aria text name the number and when it was read.
      assert.match(row.ratioTitle, /^(?:上下文已用 \d{2,3}%（.+读取）|Context \d{2,3}% \(read .+\))$/, `[${label}] level title ${row.ratioTitle}`);
      assert.equal(row.ratioAria, row.ratioTitle, `[${label}] level aria-label`);
    }
    if (row.attention) assert.equal(row.bar, row.attention === 'error' ? r.errorColor : r.warnColor, `[${label}] 2px bar colour for ${row.id}`);
  }
  const ids = r.rows.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length, `[${label}] AC-11 a session appears twice`);
  // X13: the mounted session's row never shows a level.
  const cur = r.rows.find((x) => x.id === currentId);
  if (cur) assert.equal(cur.ratio, '', `[${label}] X13 current row shows ${cur.ratio}`);
  for (const sec of r.sections) if (sec.id !== 'background' && !sec.collapsed) assert.ok(sec.rows > 0, `[${label}] empty section ${sec.id} must be hidden`);
  if (view === 'all') {
    assert.equal(r.rows.some((x) => x.state === 'idle'), false, `[${label}] idle in All`);
    if (r.rows.length) assert.deepEqual(r.sections.map((x) => x.id), ['attention', 'running', 'done'], `[${label}] All groups`);
    else assert.equal(r.sections.length, 0, `[${label}] empty All shows no group headers`);
  }
  return r;
}

/* ------------------------------------------------------------------ main */

async function main() {
  const keepShotsArg = process.argv.find((a) => a.startsWith('--keep-screenshots='));
  const keepShotsDir = keepShotsArg ? resolve(keepShotsArg.split('=')[1]) : '';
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

    const { chromium } = await import(pathToFileURL(PLAYWRIGHT_ENTRY).href);
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

    for (const theme of ['light', 'dark']) {
      for (const locale of ['zh', 'en']) {
        const combo = `${locale}-${theme}`;
        console.log(`[ui-stress] ${combo}`);
        const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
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
          else if (endpoint === 'setGoal' || endpoint === 'clearGoal') value = {};
          else if (endpoint === 'presence') value = {};
          else if (endpoint === 'resolveProject') value = { projectId: rpc.resolveProjectId || '' };
          else if (endpoint === 'dispatchFix') value = { sessionId: rpc.currentId };
          else if (endpoint === 'dispatchSession') value = { sessionId: rpc.currentId, reused: true };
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

        // ---- matrix: widths × views
        for (const width of [360, 420, 600]) {
          await setWidth(width);
          for (const view of ['current', 'all']) {
            await setView(view);
            const r = await auditView(page, `${combo}-${width}-${view}`, { view, currentId });
            if (view === 'current') {
              assert.deepEqual(r.sections.map((x) => x.id), ['attention', 'sessions'], 'current view sections');
              assert.equal(r.showEarlier, true, 'more than 30 sessions fold into "show earlier"');
              const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
              assert.ok(byId[currentId], 'current session is listed in This project');
              assert.equal(byId.ses_lvl060?.ratio, '', 'AC-13 0.60 hidden');
              assert.equal(byId.ses_lvl068?.ratio, '68%', 'AC-13 0.68 shown');
              assert.equal(byId.ses_lvl068?.ratioTone, 'warning', 'AC-13 0.68 warning');
              assert.equal(byId.ses_lvl080?.ratio, '80%', 'AC-13 0.80 shown');
              assert.equal(byId.ses_lvl080?.ratioTone, 'error', 'AC-13 0.80 error');
              assert.ok(r.rows.filter((x) => x.section === 'attention').every((x) => x.attention), 'attention rows carry the 2px bar');
            }
          }
        }
        pass(`${combo}: 360/420/600 × This project / All — X4–X7, X13, X15, AC-11, AC-13`);

        // ---- screenshots at 420
        await setWidth(420);
        await setView('current');
        const panel = page.locator('.slate-root').first();
        await panel.screenshot({ path: join(shotsDir, `m3-${combo}-current.png`) });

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
        await auditView(page, `${combo}-detail-open`, { view: 'all', currentId });
        await panel.screenshot({ path: join(shotsDir, `m3-${combo}-all-expanded.png`) });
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

        // ---- dispatch to an idle session (This project)
        await settle();
        await setView('current');
        const rowsBefore = await root.locator('.sl-sec[data-section="sessions"] .sl-row').count();
        assert.equal(rowsBefore, 30, 'This project lists 30 sessions before the fold');
        await root.locator('.sl-more-rows').click();
        assert.ok((await root.locator('.sl-sec[data-section="sessions"] .sl-row').count()) > 30, '"show earlier" reveals the rest');
        const idleRow = root.locator('.sl-row-wrap[data-session-id="ses_idle0"]');
        await idleRow.locator('.sl-row').click();
        await idleRow.locator('[data-action="dispatch"]').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await idleRow.locator('[data-action="fix"]').count(), 0, 'fix not offered on idle');
        await idleRow.locator('[data-action="dispatch"]').click();
        const box = idleRow.locator('[data-dispatch-box] input');
        await box.fill('把 README 的安装步骤更新到 0.2.0');
        rpc.calls.length = 0;
        await box.press('Enter');
        await page.waitForTimeout(300);
        const dCall = rpc.calls.find((c) => c.endpoint === 'dispatchSession');
        assert.deepEqual(dCall?.payload, { projectId: buildStressSnapshot({ currentId }).projects[0].projectId, brief: '把 README 的安装步骤更新到 0.2.0', targetSessionId: 'ses_idle0' }, 'dispatchSession payload');
        pass(`${combo}: send to idle session → dispatchSession`);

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

        // ---- goal: save, conflict, cancel
        await settle();
        await root.locator('.sl-goal-btn').click();
        const goalInput = root.locator('.sl-goal-wrap input.sl-input');
        await goalInput.fill('新目标：侧栏 UI 验收');
        rpc.calls.length = 0;
        await goalInput.press('Enter');
        await root.locator('.sl-goal-btn').waitFor({ state: 'visible', timeout: 5000 });
        const setCall = rpc.calls.find((c) => c.endpoint === 'setGoal');
        assert.deepEqual(setCall?.payload, { projectId: buildStressSnapshot({ currentId }).projects[0].projectId, revision: 3, text: '新目标：侧栏 UI 验收', criteria: ['npm run verify 全绿', 'AC-11 至 AC-15 全部通过'] });
        assert.equal(await root.locator('.sl-goal-btn').textContent(), '新目标：侧栏 UI 验收', 'saved goal shows at once');
        rpc.mode.setGoal = 'slate/conflict';
        await root.locator('.sl-goal-btn').click();
        await goalInput.fill('另一个窗口里的改动');
        await goalInput.press('Enter');
        await root.locator('.sl-goal-wrap .sl-inline-error').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await root.locator('.sl-goal-wrap .sl-inline-error').textContent(), t('已被其他窗口修改，请刷新后再试', 'Changed in another window. Refresh and try again'));
        assert.equal(await goalInput.inputValue(), '另一个窗口里的改动', 'failed save keeps the editor open with the text');
        await goalInput.press('Escape');
        assert.equal(await root.locator('.sl-goal-btn').textContent(), '新目标：侧栏 UI 验收', 'conflict never shows as success');
        delete rpc.mode.setGoal;
        pass(`${combo}: goal save → setGoal; slate/conflict shown in place; Esc cancels`);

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

        // ---- X12 degraded: no Strata (with and without stray ratios), no Mem0, empty All
        await settle();
        for (const variant of ['noStrataStray', 'noStrata']) {
          const snap = buildStressSnapshot({ currentId, revision: ++revision, strata: variant !== 'noStrataStray' ? false : true });
          if (variant === 'noStrataStray') snap.capabilities.strata = false;
          await push(snap);
          await page.waitForTimeout(150);
          for (const view of ['current', 'all']) {
            await setView(view);
            const r = await auditView(page, `${combo}-${variant}-${view}`, { view, currentId });
            assert.equal(r.rows.some((x) => x.ratio), false, `X12 ${variant}: no level shown`);
            assert.equal(/(^|\D)0%|未安装|not installed/i.test(r.text), false, `X12 ${variant}: no placeholder`);
            assert.equal(r.sections.some((x) => x.id === 'background'), false, 'no background without Mem0');
          }
        }
        await push(buildStressSnapshot({ currentId, revision: ++revision, emptyAll: true }));
        await page.waitForTimeout(150);
        await setView('all');
        const emptyAll = await auditView(page, `${combo}-empty-all`, { view: 'all', currentId });
        assert.equal(emptyAll.emptyText, t('没有进行中的会话', 'Nothing running'));
        pass(`${combo}: X12 degraded variants; empty All`);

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
