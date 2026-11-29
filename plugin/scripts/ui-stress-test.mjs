import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applySessionReport, recordObservedExecution } from '../src/domain.js';
import { createProjectStore } from '../src/store.js';

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..');
const DSH_BIN = '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';
const PLAYWRIGHT_ENTRY = '/Users/light/.npm/_npx/41b79885fbdb2a18/node_modules/playwright/index.mjs';
const STRESS_PROFILE = 'slate-ui-stress';

function resolveChromiumExecutable() {
  const candidates = [
    join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium_headless_shell-1234', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium-1234', 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((p) => existsSync(p));
}

function snapshotExistingDsh() {
  const targets = [
    join(homedir(), '.dsh', 'profiles', 'desktop', 'package.json'),
    join(homedir(), '.dsh', 'profiles', 'web', 'package.json'),
  ];
  return targets.map((target) => {
    if (!existsSync(target)) return { target, exists: false };
    const s = statSync(target);
    const sha256 = createHash('sha256').update(readFileSync(target)).digest('hex');
    return { target, exists: true, mtimeMs: s.mtimeMs, size: s.size, sha256 };
  });
}

function stopProcess(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolvePromise();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
    try { child.kill('SIGTERM'); } catch {}
  });
}

function startWebServer({ dshHome, cwd }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      DSH_BIN,
      ['--profile', STRESS_PROFILE, '--host', '127.0.0.1', '--port', '0', '--no-open'],
      {
        cwd,
        env: {
          ...process.env,
          DSH_HOME: dshHome,
          DSH_DUMMY_KEY: 'dummy-unused',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    let output = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill('SIGTERM'); } catch {}
        rejectPromise(new Error(`Web server startup timeout.\nOutput:\n${output}`));
      }
    }, 45000);

    const onChunk = (chunk) => {
      output += chunk.toString();
      const match = output.match(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\S*)/);
      if (match?.[1] && !settled) {
        settled = true;
        clearTimeout(timeout);
        setTimeout(() => {
          const warnings = output
            .split('\n')
            .filter((line) => /did not activate|JsonSchemaError/i.test(line));
          resolvePromise({ url: match[1].trim(), child, warnings });
        }, 400);
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        rejectPromise(new Error(`Web server exited early (${code}).\nOutput:\n${output}`));
      }
    });
  });
}

async function ensureSlateTabOpen(page) {
  const slateRoot = page.locator('.sl-root').first();
  if (await slateRoot.isVisible().catch(() => false)) return slateRoot;

  const expandBtn = page.locator('[data-sidebar-right-expand]').first();
  if (await expandBtn.isVisible().catch(() => false)) {
    await expandBtn.click();
    await page.waitForTimeout(300);
  }
  if (await slateRoot.isVisible().catch(() => false)) return slateRoot;

  const guideBtn = page.locator('[data-sidebar-right-guide-entry="dsh-slate"]').first();
  if (await guideBtn.isVisible().catch(() => false)) {
    await guideBtn.click();
  } else {
    const tabBtn = page.locator('button:has-text("Project Progress"), button:has-text("项目进度")').first();
    if (await tabBtn.isVisible().catch(() => false)) {
      await tabBtn.click();
    }
  }
  await slateRoot.waitFor({ state: 'visible', timeout: 15000 });
  return slateRoot;
}

async function setSlateLocale(page, slate, targetLocale) {
  const current = await slate.getAttribute('data-slate-locale');
  if (current === targetLocale) return;
  await slate.locator('.sl-locale-btn').click();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if ((await slate.getAttribute('data-slate-locale')) === targetLocale) break;
    await page.waitForTimeout(80);
  }
  assert.equal(await slate.getAttribute('data-slate-locale'), targetLocale, `Failed to toggle locale to ${targetLocale}`);
  await page.waitForTimeout(150);
}

/**
 * Hard DOM/CSS layout, typography, wrapping, and monochrome audit on the visible `.sl-root`.
 */
async function auditLayoutAndMonochrome(page, label) {
  const result = await page.evaluate(() => {
    const root = [...document.querySelectorAll('.sl-root')].find((el) => el.getBoundingClientRect().width > 0);
    if (!root) return { ok: false, reason: 'missing visible .sl-root' };

    const rootRect = root.getBoundingClientRect();
    const horizontalOverflow = Math.round(root.scrollWidth - root.clientWidth);
    const rootFontSize = parseFloat(getComputedStyle(root).fontSize);

    const parseRgb = (raw) => {
      if (!raw || raw === 'transparent' || raw === 'none' || raw === 'auto') return null;
      const m = raw.match(/rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/);
      if (!m) return null;
      const a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (a === 0) return null;
      return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]), a };
    };

    const colorViolations = [];
    const breakAllViolations = [];
    const childOverflowViolations = [];

    for (const el of [root, ...root.querySelectorAll('*')]) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;

      if (cs.wordBreak === 'break-all') {
        breakAllViolations.push({ tag: el.tagName, cls: String(el.className || '') });
      }

      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > rootRect.right + 2 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') {
        childOverflowViolations.push({
          tag: el.tagName,
          cls: String(el.className || ''),
          rightDelta: Math.round(rect.right - rootRect.right),
        });
      }

      for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'accentColor']) {
        const rgb = parseRgb(cs[prop]);
        if (!rgb) continue;
        if (rgb.g > rgb.r + 14 && rgb.g > rgb.b + 14) {
          colorViolations.push({ kind: 'green', prop, value: cs[prop], cls: String(el.className || '') });
        }
        if (rgb.b > rgb.r + 14 && rgb.b > rgb.g + 10) {
          colorViolations.push({ kind: 'blue', prop, value: cs[prop], cls: String(el.className || '') });
        }
      }
    }

    const maxHeights = (selector) =>
      [...root.querySelectorAll(selector)]
        .filter((el) => el.getBoundingClientRect().height > 0)
        .map((el) => ({
          height: Math.round(el.getBoundingClientRect().height),
          scrollHeight: Math.round(el.scrollHeight),
          clientHeight: Math.round(el.clientHeight),
          text: (el.textContent || '').slice(0, 60),
        }));

    return {
      ok: true,
      width: Math.round(rootRect.width),
      horizontalOverflow,
      rootFontSize,
      colorViolations: colorViolations.slice(0, 10),
      breakAllViolations: breakAllViolations.slice(0, 10),
      childOverflowViolations: childOverflowViolations.slice(0, 10),
      rowTitles: maxHeights('.sl-row-title'),
      focusTitles: maxHeights('.sl-focus-title'),
      codeLines: maxHeights('.sl-code-line'),
      observedCmds: maxHeights('.sl-observed-cmd'),
      detailSummaries: maxHeights('.sl-detail-summary'),
      activityItems: maxHeights('.sl-activity-item'),
    };
  });

  assert.equal(result.ok, true, `[${label}] audit failed: ${result.reason || ''}`);
  assert.ok(result.rootFontSize >= 14, `[${label}] root font size must be >= 14px, got ${result.rootFontSize}`);
  assert.ok(result.horizontalOverflow <= 1, `[${label}] horizontal overflow detected: ${result.horizontalOverflow}px (width=${result.width})`);
  assert.deepEqual(result.colorViolations, [], `[${label}] monochrome color violations: ${JSON.stringify(result.colorViolations)}`);
  assert.deepEqual(result.breakAllViolations, [], `[${label}] forbidden word-break:break-all found: ${JSON.stringify(result.breakAllViolations)}`);
  assert.deepEqual(result.childOverflowViolations, [], `[${label}] child elements clipped past right edge: ${JSON.stringify(result.childOverflowViolations)}`);

  for (const item of result.rowTitles) {
    assert.ok(item.height <= 52, `[${label}] .sl-row-title exceeded 2-line clamp (${item.height}px): ${item.text}`);
  }
  for (const item of result.focusTitles) {
    assert.ok(item.height <= 54, `[${label}] .sl-focus-title exceeded 2-line clamp (${item.height}px): ${item.text}`);
  }
  for (const item of result.codeLines) {
    assert.ok(item.height <= 102, `[${label}] .sl-code-line exceeded bounded max-height (${item.height}px): ${item.text}`);
  }
  for (const item of result.observedCmds) {
    assert.ok(item.height <= 92, `[${label}] .sl-observed-cmd exceeded bounded max-height (${item.height}px): ${item.text}`);
  }
  for (const item of result.detailSummaries) {
    assert.ok(item.height <= 126, `[${label}] .sl-detail-summary exceeded bounded max-height (${item.height}px): ${item.text}`);
  }
  for (const item of result.activityItems) {
    assert.ok(item.height <= 66, `[${label}] .sl-activity-item exceeded 3-line clamp (${item.height}px): ${item.text}`);
  }

  return result;
}

async function seedMessyWorkspace(store, wsMessy) {
  const longProbeCmd =
    'ls /Library/Developer/Toolchains 2>/dev/null; ls ~/.swiftly 2>/dev/null; ls /opt/swift* /usr/local/swift* 2>/dev/null; ls -d /Applications/Xcode*.app 2>/dev/null; mdfind -name "XCTest.framework" 2>/dev/null | head -5; echo "=== homebrew? ==="; which brew; ls /opt/homebrew/opt 2>/dev/null | grep -i swift';
  const longObservedCmd =
    'swift test --filter EasyRightTests --parallel --verbose --scratch-path /tmp/easyright-very-long-scratch-path-directory --disable-sandbox 2>&1 | tail -n 50';
  const longOutputText = Array.from(
    { length: 28 },
    (_, i) => `[line ${String(i + 1).padStart(2, '0')}] /Library/Developer/CommandLineTools/usr/bin/swift-test: checking EasyRightTests.CaskVerificationCase::testSha256Match`
  ).join('\n');

  await store.mutate(wsMessy, async (current, helpers) => {
    let project = applySessionReport(
      current,
      {
        projectGoal: '为 macOS Finder 提供原生右键菜单增强工具与自动化发布校验流水线',
        acceptanceCriteria: [
          '30 个内置动作可在 Finder 右键菜单中正常显示并按配置执行',
          '发布包校验一致：https://github.com/light-cheng/EasyRight/releases/download/v0.1.1/EasyRight-v0.1.1-universal-2-checksum-verification.dmg',
          'swift test 与结构测试全部通过，且保持零第三方依赖',
        ],
        task: 'v0.1.1 发布质量核验与 Cask/DMG/Homebrew 自动化校验',
        priority: 'P1',
        workStatus: 'in_progress',
        progressEstimate: 80,
        nextDeliverable: '更新 Scripts/validate_cask.sh 与 Casks/easyright.rb 的 SHA-256 校验并在完整 Xcode 环境复跑 swift test',
        summary: '完成结构测试与发布产物比对，发现 Cask 哈希与 Release DMG 不一致',
        checks: [
          {
            id: 'chk-swift-fail',
            title: 'swift test 单元与集成测试',
            state: 'failed',
            command: 'swift test --parallel',
            exitCode: 1,
            note: [
              'error: no XCTest.framework found under /Library/Developer/CommandLineTools',
              'trace line 2: xcode-select -p -> /Library/Developer/CommandLineTools',
              'trace line 3: expected full Xcode.app developer directory',
              'trace line 4: /Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/Library/Frameworks',
              'trace line 5: SwiftPM test runner aborted with exit code 1',
              'trace line 6: retry on macos-latest runner or install Xcode 16+',
            ].join('\n'),
          },
          {
            id: 'chk-cask-pass',
            title: 'Cask 与发布工作流结构测试',
            state: 'passed',
            command: 'bash Tests/CaskStructureTests.sh',
            exitCode: 0,
            verifiedBy: 'evidence',
            evidenceMatched: true,
            note: 'All 12 structure assertions passed',
          },
          {
            id: 'chk-dmg-fail',
            title: 'v0.1.1 发布产物与 Cask 校验',
            state: 'failed',
            command: 'CASK_VERIFY_DOWNLOAD=1 bash Scripts/validate_cask.sh',
            exitCode: 1,
            note: 'SHA-256 mismatch: expected e9d072c0... actual 4f81ab92...',
          },
        ],
        issues: [
          {
            id: 'iss-sha-p0',
            severity: 'P0',
            title: 'Cask 的 v0.1.1 SHA-256 与 GitHub Release 实际 DMG 不一致',
            detail:
              '下载地址 https://github.com/light-cheng/EasyRight/releases/download/v0.1.1/EasyRight-v0.1.1-universal-2-checksum-verification.dmg 返回的包哈希与 Casks/easyright.rb 硬编码值不匹配。\n需要同步更新 Cask 及 Tests/CaskStructureTests.sh，并在 CI 启用远程下载比对。',
          },
          {
            id: 'iss-duplicate-p1',
            severity: 'P1',
            title: '误报重复问题（测试删除问题功能）',
            detail: '这是一条用于验证侧栏单条问题删除功能的临时问题记录。',
          },
          {
            id: 'iss-resolved-p2',
            severity: 'P2',
            title: '历史已解决的 README 链接问题',
            detail: '已修正相对路径链接。',
            status: 'resolved',
          },
        ],
      },
      { sessionId: 'session-fef49ad01234', workspacePath: helpers.workspacePath, now: '2026-11-28T01:00:00.000Z' }
    ).project;

    // Inject a legacy historical check whose title WAS stored as the raw 260-char probe command
    // (exact reproduction of the user's screenshot!) plus a real >360 char output artifact.
    const legacyOutRef = await helpers.writeOutput('chk-legacy-probe', longOutputText);
    project.checks.push({
      id: 'chk-legacy-probe',
      projectId: project.id,
      taskId: project.tasks[0].id,
      title: longProbeCmd,
      state: 'failed',
      command: longProbeCmd,
      exitCode: 1,
      outputSummary: '=== homebrew? === /opt/homebrew/bin/brew [exit code: 1]',
      outputRef: legacyOutRef,
      sourceSessionId: 'session-fef49ad01234',
      evidenceMatched: true,
      startedAt: '2026-11-28T01:10:00.000Z',
      finishedAt: '2026-11-28T01:10:00.000Z',
    });

    // Inject a legacy 260-char Chinese activity string to verify 3-line clamping in Recent Activity
    project.activity.unshift(`#fef49ad0：将实测「${longProbeCmd}」关联到「v0.1.1 发布质量核验与 Cask/DMG/Homebrew 自动化校验」`);
    project.activityEntries.unshift({
      text: `#fef49ad0：将实测「${longProbeCmd}」关联到「v0.1.1 发布质量核验与 Cask/DMG/Homebrew 自动化校验」`,
      kind: 'observed_attached',
      params: {
        label: '#fef49ad0',
        checkTitle: longProbeCmd,
        taskTitle: 'v0.1.1 发布质量核验与 Cask/DMG/Homebrew 自动化校验',
      },
    });

    // Seed two observed executions (including one 220-char command with output artifact)
    const obsOutRef = await helpers.writeOutput('obs-long-swift', longOutputText);
    ({ project } = recordObservedExecution(
      project,
      {
        id: 'obs-long-swift',
        callId: 'call-obs-long',
        sessionId: 'session-fef49ad01234',
        toolName: 'bash',
        command: longObservedCmd,
        status: 'failed',
        exitCode: 1,
        outputSummary: 'SwiftPM sandbox test run failed with 2 failing assertions in CaskVerificationCase',
        outputRef: obsOutRef,
      },
      '2026-11-28T01:15:00.000Z'
    ));
    ({ project } = recordObservedExecution(
      project,
      {
        id: 'obs-verify-pass',
        callId: 'call-obs-pass',
        sessionId: 'session-fef49ad01234',
        toolName: 'bash',
        command: 'npm run verify',
        status: 'passed',
        exitCode: 0,
        outputSummary: 'All verification suites passed',
      },
      '2026-11-28T01:16:00.000Z'
    ));

    return project;
  });
}

async function main() {
  const keepShotsArg = process.argv.find((a) => a.startsWith('--keep-screenshots='));
  const keepShotsDir = keepShotsArg ? resolve(keepShotsArg.split('=')[1]) : '';

  const preSnapshot = snapshotExistingDsh();
  const tmpBase = join(REPO_ROOT, '.tmp');
  await mkdir(tmpBase, { recursive: true });
  const runDir = await mkdtemp(join(tmpBase, 'ui-stress-'));
  const dshHome = join(runDir, 'dsh-home');
  const wsMessy = join(runDir, 'EasyRight-stress');
  const shotsDir = keepShotsDir || join(runDir, 'shots');
  await mkdir(wsMessy, { recursive: true });
  await mkdir(shotsDir, { recursive: true });

  let webServer = null;
  let browser = null;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    await writeFile(join(wsMessy, 'README.md'), '# EasyRight Stress Fixture\n', 'utf8');
    execFileSync('git', ['init', '-q'], { cwd: wsMessy });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: wsMessy });
    execFileSync('git', ['config', 'user.name', 'Stress Test'], { cwd: wsMessy });
    execFileSync('git', ['add', 'README.md'], { cwd: wsMessy });
    execFileSync('git', ['commit', '-q', '-m', 'chore: init fixture'], { cwd: wsMessy });

    execFileSync(DSH_BIN, ['--profile', STRESS_PROFILE, '--from-default-profile', 'web', '--help'], {
      env: { ...process.env, DSH_HOME: dshHome },
      stdio: 'ignore',
    });
    execFileSync(DSH_BIN, ['plugin', '--profile', STRESS_PROFILE, 'add', `link:${PLUGIN_ROOT}`], {
      env: { ...process.env, DSH_HOME: dshHome },
      stdio: 'ignore',
    });
    await writeFile(
      join(dshHome, 'profiles', STRESS_PROFILE, 'cordis.patch.yml'),
      `- id: ui-settings-general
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
`,
      'utf8'
    );

    const store = createProjectStore({ dshHome });
    await seedMessyWorkspace(store, wsMessy);

    webServer = await startWebServer({ dshHome, cwd: wsMessy });
    assert.deepEqual(webServer.warnings, [], `Unexpected host activation warnings: ${webServer.warnings.join('\n')}`);

    const { chromium } = await import(pathToFileURL(PLAYWRIGHT_ENTRY).href);
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: 'light' });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(webServer.url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    // Dismiss any first-run dialog/mask if present (e.g. welcome or workspace notice)
    for (let i = 0; i < 3; i++) {
      const hasMask = await page.locator('[role="dialog"], [class*="_mask_"]').first().isVisible().catch(() => false);
      if (!hasMask) break;
      const closeBtn = page.locator('[role="dialog"] button[aria-label*="Close"], [role="dialog"] button:has-text("知道了"), [role="dialog"] button:has-text("Got it"), [role="dialog"] button:has-text("Skip"), [role="dialog"] button:has-text("关闭")').first();
      if (await closeBtn.isVisible().catch(() => false)) {
        await closeBtn.click().catch(() => {});
      } else {
        await page.keyboard.press('Escape').catch(() => {});
      }
      await page.waitForTimeout(250);
    }
    const slate = await ensureSlateTabOpen(page);
    const activeWs = await slate.getAttribute('data-slate-workspace');
    const rowKeys = await page.locator('[data-row-key]').evaluateAll((els) => els.map((e) => e.getAttribute('data-row-key')));
    console.log('[ui-stress] opened slate workspace:', JSON.stringify(activeWs), 'expected:', JSON.stringify(wsMessy), 'rows:', JSON.stringify(rowKeys));
    if (activeWs && activeWs !== wsMessy) {
      await seedMessyWorkspace(store, activeWs);
      await slate.locator('.sl-refresh').click();
    }
    await slate.locator('[data-check-id="chk-legacy-probe"]').waitFor({ state: 'visible', timeout: 15000 });

    // 1. ZH Light baseline layout audit on brutal messy data
    await setSlateLocale(page, slate, 'zh');
    await auditLayoutAndMonochrome(page, 'zh-light-collapsed');
    assert.ok((await slate.locator('[data-dispatch-task]').count()) >= 1, 'Active unverified task must expose 派发任务 action');
    // Verify inline dispatch target picker offers both 新建会话 and 当前会话 with zero overflow
    await slate.locator('[data-dispatch-task]').first().click();
    const picker = slate.locator('[data-dispatch-picker]').first();
    await picker.waitFor({ state: 'visible', timeout: 5000 });
    const dispatchOptions = await picker.locator('select option').allTextContents();
    assert.ok(dispatchOptions.some((o) => o.includes('新建会话')), `Expected 新建会话 option: ${JSON.stringify(dispatchOptions)}`);
    assert.ok(dispatchOptions.some((o) => o.includes('当前会话')), `Expected 当前会话 option: ${JSON.stringify(dispatchOptions)}`);
    await auditLayoutAndMonochrome(page, 'zh-light-dispatch-picker-open');
    await picker.locator('button', { hasText: '取消' }).click();
    // Verify "+ 新建任务" form exposes both 创建任务 and 创建并派发 with zero overflow
    await slate.locator('.sl-new-task-btn').click();
    await slate.locator('[data-create-and-dispatch="true"]').waitFor({ state: 'visible', timeout: 5000 });
    await auditLayoutAndMonochrome(page, 'zh-light-create-task-form');
    await slate.locator('.sl-create-task-editor button', { hasText: '取消' }).click();

    // 2. Refresh button UX feedback test!
    const refreshBtn = slate.locator('.sl-refresh');
    await refreshBtn.click();
    await slate.locator('.sl-notice.is-confirm').waitFor({ state: 'visible', timeout: 5000 });
    const refreshNotice = await slate.locator('.sl-notice.is-confirm').textContent();
    assert.match(refreshNotice || '', /已刷新（\d{2}:\d{2}:\d{2}）/, `Expected refresh confirmation toast, got: ${refreshNotice}`);
    const refreshBtnLabel = await refreshBtn.textContent();
    assert.equal(refreshBtnLabel, '已刷新', `Expected refresh button to show 已刷新, got: ${refreshBtnLabel}`);

    // 3. Expand the EXACT 260-char historical check from the user's screenshot!
    const legacyRow = slate.locator('[data-check-id="chk-legacy-probe"]');
    await legacyRow.locator('.sl-row-trigger').click();
    await legacyRow.locator('.sl-detail-panel').waitFor({ state: 'visible', timeout: 5000 });
    const expandedAudit = await auditLayoutAndMonochrome(page, 'zh-light-legacy-check-expanded');
    const codeBoxInfo = expandedAudit.codeLines.find((c) => c.text.includes('/Library/Developer/Toolchains'));
    assert.ok(codeBoxInfo, 'Expected expanded legacy check .sl-code-line');
    assert.ok(codeBoxInfo.scrollHeight > codeBoxInfo.clientHeight, 'Long .sl-code-line should scroll inside its max-height box');

    // Also expand the long-URL P0 issue to verify issue detail wrapping + scroll
    const p0IssueRow = slate.locator('[data-issue-id="iss-sha-p0"]');
    await p0IssueRow.locator('.sl-row-trigger').click();
    await p0IssueRow.locator('.sl-detail-panel').waitFor({ state: 'visible', timeout: 5000 });
    await auditLayoutAndMonochrome(page, 'zh-light-check-and-issue-expanded');

    // Scroll to the expanded legacy check & capture ZH Light screenshot
    await legacyRow.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await slate.screenshot({ path: join(shotsDir, 'stress-01-zh-light-checks.png') });

    // Scroll to top & capture ZH Light top (observed + task)
    await slate.evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(150);
    await slate.screenshot({ path: join(shotsDir, 'stress-02-zh-light-top.png') });

    // 4. Test full output viewer inside expanded legacy check
    await legacyRow.scrollIntoViewIfNeeded();
    await legacyRow.locator('.sl-output-wrap button').first().click();
    await legacyRow.locator('.sl-output-viewer').waitFor({ state: 'visible', timeout: 5000 });
    const viewerText = await legacyRow.locator('.sl-output-viewer').textContent();
    assert.match(viewerText || '', /line 28/, 'Full output viewer must load full artifact text');
    await auditLayoutAndMonochrome(page, 'zh-light-output-viewer-open');
    await legacyRow.locator('.sl-output-wrap button').first().click();

    // 5. Test two-step single-check delete: Cancel preserves, Confirm removes!
    await legacyRow.locator('[data-delete-check="chk-legacy-probe"]').click();
    await legacyRow.locator('[data-delete-check-confirm="chk-legacy-probe"]').waitFor({ state: 'visible', timeout: 3000 });
    await legacyRow.locator('.sl-delete-confirm button', { hasText: '取消' }).click();
    assert.equal(await slate.locator('[data-check-id]').count(), 4, 'Canceling check delete must keep all 4 checks');

    await legacyRow.locator('[data-delete-check="chk-legacy-probe"]').click();
    await legacyRow.locator('[data-delete-check-confirm="chk-legacy-probe"]').click();
    await legacyRow.waitFor({ state: 'detached', timeout: 8000 });
    assert.equal(await slate.locator('[data-check-id]').count(), 3, 'Confirming check delete must reduce checks to 3');

    // 6. Test two-step single-issue delete!
    const dupIssueRow = slate.locator('[data-issue-id="iss-duplicate-p1"]');
    await dupIssueRow.locator('.sl-row-trigger').click();
    await dupIssueRow.locator('[data-delete-issue="iss-duplicate-p1"]').click();
    await dupIssueRow.locator('[data-delete-issue-confirm="iss-duplicate-p1"]').click();
    await dupIssueRow.waitFor({ state: 'detached', timeout: 8000 });
    assert.equal(await slate.locator('[data-issue-id]').count(), 2, 'Confirming issue delete must reduce issues to 2');

    // 7. Test linking the 220-char observed execution -> verify newly created check title is compacted (<= 72 chars)!
    const longObsCard = slate.locator('[data-observed-id="obs-long-swift"]');
    await longObsCard.scrollIntoViewIfNeeded();
    await longObsCard.getByRole('button', { name: '关联到任务' }).click();
    await longObsCard.getByRole('button', { name: '确认关联' }).click();
    await longObsCard.waitFor({ state: 'detached', timeout: 8000 });
    assert.equal(await slate.locator('[data-check-id]').count(), 4, 'Linking observed check should add 1 check');
    const allCheckTitles = await slate.locator('[data-check-id] .sl-row-title').allTextContents();
    const linkedTitle = allCheckTitles.find((t) => t.startsWith('swift test --filter'));
    assert.ok(linkedTitle, `Expected linked swift test check in ${JSON.stringify(allCheckTitles)}`);
    assert.ok(linkedTitle.length <= 72 && linkedTitle.endsWith('…'), `Linked check title must be compacted <= 72 chars, got (${linkedTitle.length}): ${linkedTitle}`);

    // 8. Switch to English & verify ZERO Chinese chrome leak + ZERO overflow at narrow 360px rightbar!
    await setSlateLocale(page, slate, 'en');
    await auditLayoutAndMonochrome(page, 'en-light-420');
    const activityTextsEn = await slate.locator('.sl-activity-item').allTextContents();
    assert.ok(activityTextsEn.some((t) => t.includes('Linked observed check')), `Expected EN activity for observed_attached: ${JSON.stringify(activityTextsEn)}`);
    assert.ok(activityTextsEn.some((t) => t.includes('Deleted issue')), `Expected EN activity for issue_deleted: ${JSON.stringify(activityTextsEn)}`);
    assert.ok(activityTextsEn.some((t) => t.includes('Deleted check')), `Expected EN activity for check_deleted: ${JSON.stringify(activityTextsEn)}`);

    // Stress narrow 360px sidebar width in EN
    await page.evaluate(() => {
      const col = document.querySelector('[data-rightbar-col]');
      if (col) col.style.width = '360px';
    });
    await page.waitForTimeout(150);
    await auditLayoutAndMonochrome(page, 'en-light-360-narrow');
    await slate.evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(100);
    await slate.screenshot({ path: join(shotsDir, 'stress-03-en-light-360.png') });

    // Restore 420px & test Dark Mode in ZH
    await page.evaluate(() => {
      const col = document.querySelector('[data-rightbar-col]');
      if (col) col.style.width = '';
    });
    await setSlateLocale(page, slate, 'zh');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.body.hasAttribute('data-ds-dark-theme'), null, { timeout: 8000 });
    await page.waitForTimeout(200);
    // Expand the linked swift check in dark mode so we visually verify dark theme check detail box too
    const linkedSwiftRow = slate.locator('[data-check-id]', { hasText: 'swift test --filter' }).first();
    await linkedSwiftRow.locator('.sl-row-trigger').click();
    await linkedSwiftRow.locator('.sl-detail-panel').waitFor({ state: 'visible', timeout: 5000 });
    await auditLayoutAndMonochrome(page, 'zh-dark-420-expanded');
    await linkedSwiftRow.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await slate.screenshot({ path: join(shotsDir, 'stress-04-zh-dark-checks.png') });

    // 9. Reload persistence check!
    await page.reload({ waitUntil: 'networkidle' });
    const reloadedSlate = await ensureSlateTabOpen(page);
    await reloadedSlate.locator('[data-check-id]').first().waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await reloadedSlate.locator('[data-check-id="chk-legacy-probe"]').count(), 0, 'Deleted check must stay deleted after reload');
    assert.equal(await reloadedSlate.locator('[data-issue-id="iss-duplicate-p1"]').count(), 0, 'Deleted issue must stay deleted after reload');
    assert.equal(await reloadedSlate.locator('[data-check-id]').count(), 4, '4 checks must persist after reload');

    assert.deepEqual(pageErrors, [], `Page errors detected: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Console errors detected: ${consoleErrors.join('; ')}`);

    console.log('[dsh-slate ui-stress] ALL layout, wrapping, monochrome, interaction & persistence assertions PASSED');
    if (keepShotsDir) {
      console.log(`[dsh-slate ui-stress] screenshots saved in ${shotsDir}`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (webServer) await stopProcess(webServer.child);
    await rm(runDir, { recursive: true, force: true });

    const postSnapshot = snapshotExistingDsh();
    assert.deepEqual(postSnapshot, preSnapshot, 'Existing ~/.dsh desktop/web profiles must remain untouched');
  }
}

main().catch((err) => {
  console.error('[dsh-slate ui-stress] FAILED:', err);
  process.exit(1);
});
