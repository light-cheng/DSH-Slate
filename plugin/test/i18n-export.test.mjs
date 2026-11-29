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
import { formatDeliveryMarkdown, sanitizeLocalPaths } from '../src/export.js';
import { normalizeProject } from '../src/legacy.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function extractPlaceholders(template) {
  return [...new Set(Array.from(String(template).matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]))].sort();
}

// SPEC §4.12 X4 (dictionary part) and §4.11 term rules
const X4_BANNED = [/0\s*Token/i, /零\s*Token/i, /Token/i, /\btight\b/i, /\bcritical\b/i, /紧/, /危/, /自动状态机/, /本日省/, /已省/, /倒计时/];
const TOOL_NAMES = /project_progress_(?:report|get)/;

test('zh and en dictionaries have 100% key and placeholder parity, natural copy and no banned words', () => {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.ok(zhKeys.length > 0);
  assert.deepEqual(zhKeys, enKeys);
  assert.equal(DICTIONARIES.zh, zh);
  assert.equal(DICTIONARIES.en, en);
  for (const key of zhKeys) {
    for (const [lang, dict] of [['zh', zh], ['en', en]]) {
      assert.equal(typeof dict[key], 'string');
      assert.ok(dict[key].trim().length > 0, `${lang}['${key}'] must be non-empty`);
      for (const re of X4_BANNED) {
        // SPEC §4.9.2: the settings page refresh note is the one place allowed to mention Token (M4).
        if (key === 'settings.refreshHint' && String(re) === '/Token/i') continue;
        assert.equal(re.test(dict[key]), false, `X4: ${lang}['${key}'] matches ${re}`);
      }
      assert.equal(TOOL_NAMES.test(dict[key]), false);
    }
    assert.deepEqual(extractPlaceholders(zh[key]), extractPlaceholders(en[key]), `placeholder mismatch on '${key}'`);
    assert.equal(/Agent\s*估算|状态同步|总完成度|证据/i.test(zh[key]), false, `forbidden wording in zh['${key}']`);
    assert.equal(/overall\s+(?:progress|completion)|agent\s+estimate|evidence/i.test(en[key]), false, `forbidden wording in en['${key}']`);
  }
  assert.equal(zh['app.title'], '项目');
  assert.equal(en['app.title'], 'Projects');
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
  assert.equal(tZh('app.title'), '项目');
  assert.equal(tEn('app.title'), 'Projects');
  assert.equal(tEn('export.evidence.verifiedWithCmd', { command: 'npm test', exitCode: 0 }), 'Verified [npm test · exit 0]');
  assert.equal(tZh('error.requestFailedHttp', { endpoint: 'getSnapshot', status: 401 }), '请求失败 (getSnapshot): HTTP 401');
  assert.equal(tEn('error.requestFailedHttp', { endpoint: 'x' }), 'Request failed (x): HTTP {status}');
  assert.equal(tEn('nonexistent.key'), 'nonexistent.key');
  assert.equal(tZh('toString'), 'toString');
  assert.equal(tEn('constructor'), 'constructor');
});

function legacyRecord(workspacePath) {
  return normalizeProject({
    schemaVersion: 1,
    workspacePath,
    goal: 'Deliver bookstore checkout & pickup flow',
    acceptanceCriteria: ['Orders deduct inventory accurately', 'Mobile cart drawer fits 375px viewport'],
    tasks: [
      { id: 't1', title: 'Order & inventory | API', priority: 'P0', workStatus: 'done' },
      { id: 't2', title: 'Store pickup receipt copy', priority: 'P1', workStatus: 'done', userVerified: true },
      { id: 't3', title: 'Mobile cart viewport check', priority: 'P0', workStatus: 'done' },
      { id: 't4', title: 'Invoice PDF export', priority: 'P2', workStatus: 'done' },
      { id: 't5', title: 'Bootstrap database schema', priority: 'P1', workStatus: 'done', archived: true },
    ],
    checks: [
      { id: 'c1', taskId: 't1', state: 'passed', verifiedBy: 'evidence', command: `node --test ${workspacePath}/tests/order.test.mjs`, exitCode: 0 },
      { id: 'c3', taskId: 't3', state: 'failed', command: 'npm run test:mobile', exitCode: 1 },
      { id: 'c5', taskId: 't5', state: 'passed', verifiedBy: 'evidence', command: 'npm run test:schema', exitCode: 0 },
    ],
    issues: [
      { id: 'i1', severity: 'P0', title: 'Cart drawer overflows on 375px screens', detail: `See ${workspacePath}/src/cart.css line 42`, status: 'open' },
      { id: 'i2', severity: 'P2', title: 'Button spacing tweak', detail: 'Fixed in header stylesheet', status: 'resolved' },
    ],
    updatedAt: '2026-11-27T10:45:00.000Z',
  });
}

test('legacy formatDeliveryMarkdown (zh) keeps exit-code vs manual vs failed vs awaiting and leaks no paths', () => {
  const md = formatDeliveryMarkdown(legacyRecord('/Users/alice/projects/bookstore'), 'zh');
  assert.ok(md.includes('# 项目交付摘要 · bookstore'));
  assert.ok(md.includes('- **工作区**: bookstore'));
  assert.ok(md.includes('- **更新时间**: 2026-11-27 10:45 UTC'));
  assert.ok(md.includes('| 任务 | 优先级 | 状态 | 验证记录 |'));
  assert.ok(md.includes('Order & inventory \\| API'));
  assert.ok(md.includes('实测通过 [node --test ~/projects/bookstore/tests/order.test.mjs · exit 0]'));
  assert.ok(md.includes('| Store pickup receipt copy | P1 | 已验收 | 人工确认 |'));
  assert.ok(md.includes('| Mobile cart viewport check | P0 | 验收未通过 | 未通过 [npm run test:mobile · exit 1] |'));
  assert.ok(md.includes('| Invoice PDF export | P2 | 待验收 | 待验收 |'));
  assert.ok(md.includes('| Bootstrap database schema (已归档) | P1 | 已验收 | 实测通过 [npm run test:schema · exit 0] |'));
  assert.ok(md.includes('### 未解决 (1)'));
  assert.ok(md.includes('- [P0] Cart drawer overflows on 375px screens — See ~/projects/bookstore/src/cart.css line 42'));
  assert.ok(md.includes('### 已解决 (1)'));
  assert.equal(/\/Users\/|\/home\/|[A-Za-z]:\\Users\\/i.test(md), false);
  assert.equal(md.includes('alice'), false);
  assert.equal(/%|总完成度|完成率/.test(md), false);
});

test('legacy formatDeliveryMarkdown (en) scrubs non-home absolute workspace paths, file:// and Windows paths', () => {
  const md = formatDeliveryMarkdown(legacyRecord('/private/var/tmp/work/bookstore'), 'en-US');
  assert.ok(md.includes('# Project Delivery Summary · bookstore'));
  assert.ok(md.includes('| Task | Priority | Status | Checks |'));
  assert.ok(md.includes('Verified [node --test bookstore/tests/order.test.mjs · exit 0]'));
  assert.equal(md.includes('/private/var/tmp'), false, 'workspace path replaced by its folder name');
  assert.equal(/%|overall progress|completion rate/i.test(md), false);

  const urlMd = formatDeliveryMarkdown({
    workspacePath: '/home/devuser/repos/demo',
    goal: 'Check file:///Users/devuser/repos/demo/spec.md and C:\\Users\\devuser\\repos\\demo',
    updatedAt: '2026-11-27T11:00:00.000Z',
  }, 'en');
  assert.ok(urlMd.includes('# Project Delivery Summary · demo'));
  assert.equal(urlMd.includes('devuser'), false);

  const extra = formatDeliveryMarkdown({ workspacePath: '/tmp/a', goal: 'see /private/tmp/a/x' }, 'en', { extraPaths: ['/private/tmp/a'] });
  assert.equal(extra.includes('/private/tmp/a'), false);
  assert.equal(sanitizeLocalPaths('/Users/bob/x and C:\\Users\\bob\\y'), '~/x and ~\\y');
});

test('formatDeliveryMarkdown handles an empty record and a bare home-directory workspacePath', () => {
  const view = normalizeProject({ schemaVersion: 1, workspacePath: '/Users/secretuser' });
  for (const locale of ['zh', 'en']) {
    const md = formatDeliveryMarkdown(view, locale);
    assert.equal(md.includes('secretuser'), false);
  }
  assert.ok(formatDeliveryMarkdown(view, 'zh').includes('暂无任务记录'));
  assert.ok(formatDeliveryMarkdown(view, 'en').includes('No issues recorded.'));
});

test('built lib/client.js loads the shell, keeps dsh-app:/https subpath routing and one shared snapshot feed', async () => {
  execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { stdio: 'pipe' });
  const builtClient = await readFile(join(root, 'lib', 'client.js'), 'utf8');

  assert.ok(builtClient.includes('const SLATE_I18N ='));
  assert.equal(builtClient.includes('SLATE_EXPORT'), false, 'legacy export runs on the Host only');
  assert.equal(TOOL_NAMES.test(builtClient), false);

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
      await injectedTabProps.callRpc('getSnapshot', {});
      assert.equal(typeof injectedTabProps.feed?.subscribe, 'function');
      assert.equal(typeof injectedTabProps.feed?.getState, 'function');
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
