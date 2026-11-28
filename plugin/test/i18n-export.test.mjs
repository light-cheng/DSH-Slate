import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DICTIONARIES,
  createTranslator,
  detectLocale,
  en,
  normalizeLocale,
  zh,
} from '../src/i18n/index.js';
import { formatDeliveryMarkdown } from '../src/export.js';
import {
  applySessionReport,
  archiveTask,
  buildProjectView,
  createEmptyProject,
  setIssueStatus,
  verifyTask,
} from '../src/domain.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function extractPlaceholders(template) {
  return [...new Set(Array.from(String(template).matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]))].sort();
}

test('zh and en dictionaries have 100% key and placeholder parity with non-empty natural copy', () => {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();

  assert.ok(zhKeys.length >= 100, `expected comprehensive dictionary, got ${zhKeys.length} keys`);
  assert.deepEqual(zhKeys, enKeys);
  assert.equal(DICTIONARIES.zh, zh);
  assert.equal(DICTIONARIES.en, en);

  for (const key of zhKeys) {
    assert.equal(typeof zh[key], 'string');
    assert.equal(typeof en[key], 'string');
    assert.ok(zh[key].trim().length > 0, `zh['${key}'] must be non-empty`);
    assert.ok(en[key].trim().length > 0, `en['${key}'] must be non-empty`);
    assert.deepEqual(
      extractPlaceholders(zh[key]),
      extractPlaceholders(en[key]),
      `placeholder mismatch on key '${key}'`
    );

    // Guardrail: no AI jargon or project total completion percentage wording
    assert.equal(/Agent\s*估算|状态同步|总完成度/i.test(zh[key]), false, `forbidden wording in zh['${key}']`);
    assert.equal(/overall\s+(?:progress|completion)|agent\s+estimate/i.test(en[key]), false, `forbidden wording in en['${key}']`);
  }
});

test('normalizeLocale maps Chinese tags to zh, non-empty others to en, and empty/non-string to empty string', () => {
  for (const raw of ['zh', 'ZH', 'zh-CN', 'zh-TW', 'zh-HK', 'zh-Hans', 'zh-Hant', 'zh_CN', '  zh-SG  ']) {
    assert.equal(normalizeLocale(raw), 'zh', `expected '${raw}' -> 'zh'`);
  }
  for (const raw of ['en', 'EN', 'en-US', 'en-GB', 'ja', 'ja-JP', 'fr-FR', 'de']) {
    assert.equal(normalizeLocale(raw), 'en', `expected '${raw}' -> 'en'`);
  }
  for (const raw of ['', '   ', null, undefined, 42, {}]) {
    assert.equal(normalizeLocale(raw), '', `expected ${JSON.stringify(raw)} -> ''`);
  }
});

test('detectLocale strictly respects priority: storedLocale -> hostLocale -> docLang -> navLang -> zh', () => {
  assert.equal(
    detectLocale({ storedLocale: 'en', hostLocale: 'zh-CN', docLang: 'zh-CN', navLang: 'zh-CN' }),
    'en'
  );
  assert.equal(
    detectLocale({ storedLocale: 'zh-TW', hostLocale: 'en-US', docLang: 'en', navLang: 'en-US' }),
    'zh'
  );
  assert.equal(
    detectLocale({ storedLocale: '', hostLocale: 'en', docLang: 'zh-CN', navLang: 'zh-CN' }),
    'en'
  );
  assert.equal(
    detectLocale({ storedLocale: undefined, hostLocale: 'zh', docLang: 'en-US', navLang: 'en-US' }),
    'zh'
  );
  assert.equal(
    detectLocale({ storedLocale: '', hostLocale: '', docLang: 'en-US', navLang: 'zh-CN' }),
    'en'
  );
  assert.equal(
    detectLocale({ storedLocale: '', hostLocale: '', docLang: 'zh-CN', navLang: 'en-US' }),
    'zh'
  );
  assert.equal(
    detectLocale({ storedLocale: '', hostLocale: '', docLang: '', navLang: 'ja-JP' }),
    'en'
  );
  assert.equal(
    detectLocale({ storedLocale: '', hostLocale: '', docLang: '', navLang: 'zh-Hans' }),
    'zh'
  );
  assert.equal(detectLocale({}), 'zh');
  assert.equal(detectLocale(), 'zh');
});

test('createTranslator interpolates variables (including 0) and falls back safely', () => {
  const tZh = createTranslator('zh-CN');
  const tEn = createTranslator('en-US');

  assert.equal(tZh('app.title'), '项目进度');
  assert.equal(tEn('app.title'), 'Project Progress');
  assert.equal(tZh('tasks.verifiedGroup', { count: 3 }), '已验收任务 (3)');
  assert.equal(tEn('tasks.verifiedGroup', { count: 3 }), 'Verified tasks (3)');
  assert.equal(tEn('observed.exitCode', { code: 0 }), 'exit 0');
  assert.equal(tZh('checks.exitCode', { code: 0 }), '退出码：0');
  assert.equal(tEn('export.evidence.verifiedWithCmd', { command: 'npm test', exitCode: 0 }), 'Verified [npm test · exit 0]');

  // Missing variable leaves placeholder intact instead of turning into 'undefined'
  assert.equal(tEn('header.updatedAt', {}), 'Updated {time}');

  // Missing key falls back to key name itself and ignores Object.prototype keys
  assert.equal(tEn('nonexistent.key'), 'nonexistent.key');
  assert.equal(tZh('toString'), 'toString');
  assert.equal(tEn('constructor'), 'constructor');
});

function buildRichProjectView(workspacePath) {
  let project = createEmptyProject(workspacePath, '2026-11-27T10:00:00.000Z');

  // 1. Evidence-verified task (active)
  ({ project } = applySessionReport(
    project,
    {
      projectGoal: 'Deliver bookstore checkout & pickup flow',
      acceptanceCriteria: [
        'Orders deduct inventory accurately',
        'Mobile cart drawer fits 375px viewport',
      ],
      task: 'Order & inventory | API',
      priority: 'P0',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: 'Ready for release',
      checks: [
        {
          title: 'Order integration suite',
          state: 'passed',
          command: 'node --test /Users/alice/projects/bookstore/tests/order.test.mjs',
          exitCode: 0,
          outputSummary: '12 passed, 0 failed',
          verifiedBy: 'evidence',
          evidenceMatched: true,
        },
      ],
    },
    { sessionId: 'session-order1111', workspacePath, now: '2026-11-27T10:10:00.000Z' }
  ));

  // 2. Manually confirmed task (active)
  let manualTaskId;
  ({ project, taskId: manualTaskId } = applySessionReport(
    project,
    {
      task: 'Store pickup receipt copy',
      priority: 'P1',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: 'Confirmed with operations',
    },
    { sessionId: 'session-pickup222', workspacePath, now: '2026-11-27T10:20:00.000Z' }
  ));
  project = verifyTask(project, { taskId: manualTaskId }, '2026-11-27T10:21:00.000Z');

  // 3. Failed check task with open issue and resolved issue
  ({ project } = applySessionReport(
    project,
    {
      task: 'Mobile cart viewport check',
      priority: 'P0',
      workStatus: 'done',
      progressEstimate: 85,
      nextDeliverable: 'Fix 375px horizontal overflow',
      checks: [
        {
          title: 'Mobile layout check',
          state: 'failed',
          command: 'npm run test:mobile',
          exitCode: 1,
          outputSummary: 'Overflow detected at C:\\Users\\alice\\projects\\bookstore\\cart.css',
        },
      ],
      issues: [
        {
          id: 'iss-mobile-overflow',
          severity: 'P0',
          title: 'Cart drawer overflows on 375px screens',
          detail: 'See /Users/alice/projects/bookstore/src/cart.css line 42',
          status: 'open',
        },
        {
          id: 'iss-old-padding',
          severity: 'P2',
          title: 'Button spacing tweak',
          detail: 'Fixed in header stylesheet',
          status: 'open',
        },
      ],
    },
    { sessionId: 'session-mobile333', workspacePath, now: '2026-11-27T10:30:00.000Z' }
  ));
  project = setIssueStatus(project, { issueId: 'iss-old-padding', status: 'resolved' }, '2026-11-27T10:32:00.000Z');

  // 4. Awaiting acceptance task (work done, no verification yet)
  ({ project } = applySessionReport(
    project,
    {
      task: 'Invoice PDF export',
      priority: 'P2',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: 'Await QA sign-off',
    },
    { sessionId: 'session-invoice44', workspacePath, now: '2026-11-27T10:35:00.000Z' }
  ));

  // 5. Archived evidence-verified task
  let archivedTaskId;
  ({ project, taskId: archivedTaskId } = applySessionReport(
    project,
    {
      task: 'Bootstrap database schema',
      priority: 'P1',
      workStatus: 'done',
      progressEstimate: 100,
      nextDeliverable: 'Completed',
      checks: [
        {
          title: 'Schema migration check',
          state: 'passed',
          command: 'npm run test:schema',
          exitCode: 0,
          verifiedBy: 'evidence',
          evidenceMatched: true,
        },
      ],
    },
    { sessionId: 'session-schema555', workspacePath, now: '2026-11-27T10:40:00.000Z' }
  ));
  project = archiveTask(project, { taskId: archivedTaskId, archived: true }, '2026-11-27T10:45:00.000Z');

  return buildProjectView(project);
}

test('formatDeliveryMarkdown in zh distinguishes evidence vs manual vs failed vs awaiting, separates issues, and enforces hard red lines', () => {
  const view = buildRichProjectView('/Users/alice/projects/bookstore');
  const md = formatDeliveryMarkdown(view, 'zh');

  assert.ok(md.includes('# 项目交付摘要 · bookstore'));
  assert.ok(md.includes('- **工作区**: bookstore'));
  assert.ok(md.includes('- **更新时间**: 2026-11-27 10:45 UTC'));
  assert.ok(md.includes('## 项目目标'));
  assert.ok(md.includes('Deliver bookstore checkout & pickup flow'));
  assert.ok(md.includes('## 验收标准'));
  assert.ok(md.includes('- Orders deduct inventory accurately'));
  assert.ok(md.includes('- Mobile cart drawer fits 375px viewport'));

  // Markdown table escaping and verification evidence distinction
  assert.ok(md.includes('| 任务 | 优先级 | 状态 | 验证依据 |'));
  assert.ok(md.includes('Order & inventory \\| API'));
  assert.ok(md.includes('实测通过 [node --test ~/projects/bookstore/tests/order.test.mjs · exit 0]'));
  assert.ok(md.includes('| Store pickup receipt copy | P1 | 已验收 | 人工确认 |'));
  assert.ok(md.includes('| Mobile cart viewport check | P0 | 验收未通过 | 未通过 [npm run test:mobile · exit 1] |'));
  assert.ok(md.includes('| Invoice PDF export | P2 | 待验收 | 待验收 |'));
  assert.ok(md.includes('| Bootstrap database schema (已归档) | P1 | 已验收 | 实测通过 [npm run test:schema · exit 0] |'));

  // Open vs Resolved issues
  assert.ok(md.includes('### 未解决 (1)'));
  assert.ok(md.includes('- [P0] Cart drawer overflows on 375px screens — See ~/projects/bookstore/src/cart.css line 42'));
  assert.ok(md.includes('### 已解决 (1)'));
  assert.ok(md.includes('- [P2] Button spacing tweak — Fixed in header stylesheet'));

  // Hard red lines (AC-15): no local absolute user home paths, no project total completion percentage
  assert.equal(/\/Users\/|\/home\/|[A-Za-z]:\\Users\\|[A-Za-z]:\/Users\//i.test(md), false, 'must not leak local user home directory paths');
  assert.equal(md.includes('alice'), false, 'must not leak local OS username');
  assert.equal(/%|总完成度|完成率/.test(md), false, 'must not output project total completion percentage');

  // Verify file:// and Windows/Linux home-dir URLs inside issue details are sanitized too
  const urlView = {
    workspacePath: '/home/devuser/repos/demo',
    goal: 'Check file:///Users/devuser/repos/demo/spec.md and C:\\Users\\devuser\\repos\\demo',
    acceptanceCriteria: [],
    tasks: [],
    checks: [],
    issues: [],
    updatedAt: '2026-11-27T11:00:00.000Z',
  };
  const urlMd = formatDeliveryMarkdown(urlView, 'en');
  assert.ok(urlMd.includes('# Project Delivery Summary · demo'));
  assert.equal(urlMd.includes('devuser'), false);
  assert.equal(/\/Users\/|\/home\/|[A-Za-z]:\\Users\\/i.test(urlMd), false);
});

test('formatDeliveryMarkdown in en renders localized sections and handles Windows workspace paths safely', () => {
  const view = buildRichProjectView('C:\\Users\\alice\\work\\bookstore\\');
  const md = formatDeliveryMarkdown(view, 'en-US');

  assert.ok(md.includes('# Project Delivery Summary · bookstore'));
  assert.ok(md.includes('- **Workspace**: bookstore'));
  assert.ok(md.includes('- **Updated**: 2026-11-27 10:45 UTC'));
  assert.ok(md.includes('## Project Goal'));
  assert.ok(md.includes('## Acceptance Criteria'));
  assert.ok(md.includes('## Tasks & Verification'));
  assert.ok(md.includes('| Task | Priority | Status | Verification Evidence |'));
  assert.ok(md.includes('Verified [node --test ~/projects/bookstore/tests/order.test.mjs · exit 0]'));
  assert.ok(md.includes('| Store pickup receipt copy | P1 | Verified | Manually confirmed |'));
  assert.ok(md.includes('| Mobile cart viewport check | P0 | Verification failed | Failed [npm run test:mobile · exit 1] |'));
  assert.ok(md.includes('| Invoice PDF export | P2 | Awaiting acceptance | Awaiting acceptance |'));
  assert.ok(md.includes('| Bootstrap database schema (Archived) | P1 | Verified | Verified [npm run test:schema · exit 0] |'));
  assert.ok(md.includes('### Open (1)'));
  assert.ok(md.includes('### Resolved (1)'));

  // Hard red lines (AC-15)
  assert.equal(/\/Users\/|\/home\/|[A-Za-z]:\\Users\\|[A-Za-z]:\/Users\//i.test(md), false, 'must not leak local user home directory paths');
  assert.equal(md.includes('alice'), false, 'must not leak local OS username');
  assert.equal(/%|overall progress|completion rate/i.test(md), false, 'must not output project total completion percentage');
});

test('formatDeliveryMarkdown handles empty project and bare home-directory workspacePath without fake data or path leaks', () => {
  const emptyView = buildProjectView(createEmptyProject('/Users/secretuser'));
  const mdZh = formatDeliveryMarkdown(emptyView, 'zh');
  const mdEn = formatDeliveryMarkdown(emptyView, 'en');

  assert.equal(mdZh.includes('secretuser'), false);
  assert.equal(mdEn.includes('secretuser'), false);
  assert.ok(mdZh.includes('尚未更新'));
  assert.ok(mdZh.includes('暂无任务记录'));
  assert.ok(mdZh.includes('暂无问题记录'));
  assert.ok(mdEn.includes('Not yet updated'));
  assert.ok(mdEn.includes('No tasks recorded.'));
  assert.ok(mdEn.includes('No issues recorded.'));
});

test('built lib/client.js injects working SLATE_I18N and SLATE_EXPORT with zero runtime errors', async () => {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { stdio: 'pipe' });
  const builtClient = await readFile(join(root, 'lib', 'client.js'), 'utf8');

  assert.ok(builtClient.includes('const SLATE_I18N ='));
  assert.ok(builtClient.includes('const SLATE_EXPORT ='));

  let loadedModule = null;
  const fakeWindow = {
    __ModuleLoader__: {
      load(def) {
        loadedModule = def;
      },
    },
  };

  new Function('window', builtClient)(fakeWindow);
  assert.ok(loadedModule && typeof loadedModule.factory === 'function');

  const reactStub = {
    createElement: () => null,
    useCallback: (fn) => fn,
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    useState: (v) => [v, () => {}],
  };
  const exported = loadedModule.factory((mod) => {
    if (mod === 'react') return reactStub;
    throw new Error(`Unexpected require: ${mod}`);
  });

  assert.equal(exported.name, 'dsh-slate');
  assert.equal(typeof exported.apply, 'function');
  assert.ok(Array.isArray(exported.inject));

  // Regression test: DeepSeek Harness Desktop uses Electron custom scheme `dsh-app://app/`.
  // `isLiveHttp` MUST be true for `dsh-app:`, `http:`, and `https:` (enabling SSE & Fix-in-new-session),
  // and `resolveApiUrl` MUST route `dsh-app://app/session/<id>` -> `dsh-app://app/api/dsh-slate/rpc`.
  const runOriginProbe = async (originHref, protocol) => {
    const prevLocation = globalThis.location;
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevFetch = globalThis.fetch;
    const capturedUrls = [];
    let injectedTabProps = null;

    globalThis.location = { protocol, href: originHref };
    globalThis.window = { location: globalThis.location };
    globalThis.document = {
      head: { appendChild: () => {} },
      createElement: () => ({ dataset: {}, textContent: '', remove: () => {} }),
      querySelector: () => null,
      baseURI: originHref,
      documentElement: { lang: 'zh-CN' },
    };
    globalThis.fetch = async (url) => {
      capturedUrls.push(String(url));
      return { ok: true, json: async () => ({ ok: true, value: { revision: 1 } }) };
    };

    try {
      const mockCtx = {
        effect: (fn) => {
          try { fn(); } catch {}
        },
        get: () => null,
        sidebarRightTabs: { register: () => {} },
        sidebarRight: {},
        uiWorkspace: { openSession: () => {} },
        layout: {},
        slots: {
          inject: (_name, cb) => cb(),
          register: (def) => {
            if (def.name === 'sidebar.right.pane.tab' && typeof def.inject === 'function') {
              injectedTabProps = def.inject();
            }
          },
        },
      };
      exported.apply(mockCtx);
      assert.ok(injectedTabProps, `Expected tab props for ${originHref}`);
      await injectedTabProps.callRpc('getState', { workspacePath: '/tmp/ws' });
      return { isLiveHttp: injectedTabProps.isLiveHttp, fetchedUrl: capturedUrls[0] || '' };
    } finally {
      globalThis.location = prevLocation;
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
      globalThis.fetch = prevFetch;
    }
  };

  const desktopRes = await runOriginProbe('dsh-app://app/session/ses-desktop-1', 'dsh-app:');
  assert.equal(desktopRes.isLiveHttp, true, 'Desktop dsh-app://app/ must enable live SSE & Fix in new session');
  assert.equal(desktopRes.fetchedUrl, 'dsh-app://app/api/dsh-slate/rpc');

  const webRes = await runOriginProbe('https://proxy.example/dsh/session/ses-web-1', 'https:');
  assert.equal(webRes.isLiveHttp, true, 'HTTPS subpath web deployment must enable live transport');
  assert.equal(webRes.fetchedUrl, 'https://proxy.example/dsh/api/dsh-slate/rpc');

  const fileRes = await runOriginProbe('file:///tmp/offline-preview.html', 'file:');
  assert.equal(fileRes.isLiveHttp, false, 'Offline file:// preview must keep live transport disabled');
});
