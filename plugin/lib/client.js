window.__ModuleLoader__.load({
  id: "@lightcheng/dsh-slate",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const STYLE_CSS = "/* DSH-Slate 0.2.0 — M1 shell. Graphite only; DSH native tokens, fonts and sizes.\n   Long text wraps with overflow-wrap: break-word (gate X6). M3 rewrites this sheet. */\n\n.slate-root {\n  box-sizing: border-box;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  min-height: 100%;\n  padding: 12px;\n  background: var(--dsw-alias-bg-base, #ffffff);\n  color: var(--dsw-alias-label-primary, #1f2328);\n  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, \"PingFang SC\", sans-serif);\n  font-size: max(14px, var(--dsh-content-font-size, 14px));\n  line-height: 1.5;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.slate-empty {\n  margin: 24px 0 0;\n  color: var(--dsw-alias-label-secondary, #656d76);\n  font-size: 12px;\n  text-align: center;\n}\n\n.sl-tab-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  line-height: 1;\n}\n\n.sl-tab-icon {\n  width: 16px;\n  height: 16px;\n  flex: none;\n  display: block;\n  object-fit: contain;\n}\n\n.sl-tab-icon-dark {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-light {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-dark {\n  display: block;\n}\n";
    const ICON_DARK_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAACdElEQVR4nOyYO2/TUBTHz7Fj8sAJcRQVOy1DKhClW6WiMrAwMPAYGfgIbMx8A0Y+AisjLIydQBVYYkACFSEBgobWJTiJ82pt34MtwdBHrtM8fBvk32LL95x7z98+554rSzDjSDDjJAJEkwgQTSJANIkA0aSiDL4TZam5V1F8NwMx4spK37fTW9Uq9nl2XAGmaSqpZu8O832ZQbzIvguKxlZMoueriO4gO24KVRYXjTB4EES4dsW2DZ5NZAqJxmcZnzfO/QKGptUYSg4IgiFrXSjntng2CENgWZbaYtkcxIh6Xu3oiJ0ou6EEnGaSRiaa/78TxwURSdt291Zwc4UB+y3LyrpezH6J8oss4lqrVUaP1ghkDcYAwbezUuF1sYj24bFGg7SO77xEwLV/z4hgTwJ8YJTVp/x5OdSIclh3nhGiAhMAiVz0uvd1XT+wPdbqzpPg8vAYF1c6Awt6Pm8NmpNbA9hoX51U8CHhXJQ+u3rkOdC1AS4KebAMHGKvAcbIPYk9MeSegrlfgHrO2+D1/IJJgbTzqZR/c3QhNAd4MDkN74A3JUSwTpRaarSvE+ECjAX7uqnlN24geodHthu9KvO8jSCauQMDhI8rZfURb9ZTc5QIttH0jt29GVyXwm0UFHg1XyhsRvklZyHRJAJEM1QfsJr9iz5zx9yFjkeWlB9z5zKfYUS4RWwRqW7dMRHxMkyXD0ZJXQnW2YcTwk0h127fjSH4kOWfdec2jMDM1wA3hXZ3Kb8vtT8GRvMwVeibUcpfQs4PrEFENrKgMyo1u3MvuJlKKgUBvA/y/8Uowf/1n22SRiaaRIBoEgGiSQSIZuYF/AEAAP//4OwUfAAAAAZJREFUAwC8O9jNZcxhJwAAAABJRU5ErkJggg==";
    const ICON_LIGHT_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAACaklEQVR4nOyYz28SQRTH38zuUIpKQmJN3GxBAQW5mWjqwasHfxw9+Cd48+x/4NE/watHTRqPnjSNNvFg0gBxKWwpCcZIrCXCwu5z1oMaCrNbfuyUZj4JyWbem+F9Yd68t0NhyaGw5CgBslECZKMEyEYJkI0e5GCa5iohcYOsxOIQIdh3epo23K/X6z2RX5AARtmZ+5RSDRAhUmIMPE+7zp9e8c9gkptwCxnZ7MU/wUvC/24/BpFP4BaSDXV0V2gXGVu1WgvR/QmSQHAPms3qvsiHQAjW1kpnabKfgCg5POy22+1ukFsoAScZVchkc/orcYTQTPbKXUDtmkfwO3XhbaNR2Q2aFJjEhnH1PIvjBiJNwQwQ4nVw2H9v23Zn1JZOp1NET7zh0Wz8G8W+B+TxnlV+IVxXZDQMI6HHky+5F4N5gDDodzuPRo/HdLbwnBDyZMyMQQ8GZtuyvk5aUpgDNJa8ObfgffhabDV14+gwuTVhBmMuK4GAyHPAw8mN2XhQ2AUL/wHPOfjIu9BvMC88aLca5Q9jLNvj3BHRc4jzCQSEqcS6eal4mxI0YRYI1u1adYs/DUdNmUzhMmiwxTP9wv/jvIN/ZtfKT4XLwkkhn19Je/odglD0j1EX4V1rt1IJmqZ6IdkoAbIJVQfMXC4PLpvtFJqENmg2LesLTIkwif03scQ5d5sfbwVYIPy+Y8e2KL+B2HHgmAi3UDw5fLDo4H34r1hazw3vwRSc7iT+9YNsIqDwVmAuIDT2rOomTEGYQsbWs8WH3HEhW4mv+7lRK78GOG6T93f+cqMKmWyUANkoAbJRAmSz9AJ+AwAA//9pCEz8AAAABklEQVQDAPstshb1t1YQAAAAAElFTkSuQmCC";
    const SLATE_I18N = (() => {
      const zh = {"app.title":"项目","app.description":"本机各工作区的会话状态，按项目归并","workspace.fallbackName":"当前项目","common.tbd":"待定","shell.loading":"正在加载…","shell.empty":"暂时没有会话","shell.unavailable":"状态不可用","error.requestFailedHttp":"请求失败 ({endpoint}): HTTP {status}","error.requestFailed":"请求失败 ({endpoint})","task.status.verified":"已验收","task.status.failed":"验收未通过","task.status.awaitingAcceptance":"待验收","task.status.blocked":"阻塞中","task.status.planned":"待开始","task.status.inProgress":"进行中","export.title":"项目交付摘要","export.workspaceLabel":"工作区","export.updatedAtLabel":"更新时间","export.notUpdated":"尚未更新","export.section.goal":"项目目标","export.goalEmpty":"未设置","export.section.criteria":"验收标准","export.criteriaEmpty":"暂无验收标准","export.section.tasks":"任务与验收结果","export.tasksEmpty":"暂无任务记录","export.col.task":"任务","export.col.priority":"优先级","export.col.status":"状态","export.col.evidence":"验证记录","export.archivedTag":"已归档","export.evidence.verifiedWithCmd":"实测通过 [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"实测通过","export.evidence.manualConfirmed":"人工确认","export.evidence.failedWithCmd":"未通过 [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"未通过","export.evidence.awaiting":"待验收","export.evidence.running":"验收中","export.section.issues":"待修问题","export.issuesEmpty":"暂无问题记录","export.issuesOpenHeading":"未解决","export.issuesResolvedHeading":"已解决","export.issuesNoneOpen":"无未解决问题","export.issuesNoneResolved":"无已解决问题","dock.short.error.one":"{n} 报错","dock.short.error.other":"{n} 报错","dock.short.approval":"{n} 待审批","dock.short.question":"{n} 待回答","dock.short.failing":"{n} 未通过","dock.short.interrupted":"{n} 中断","dock.short.running":"{n} 运行","dock.short.ready":"待命","dock.short.unavailable":"状态不可用","dock.full.error":"Slate · {title} 报错了","dock.full.approval":"Slate · {title} 等你审批","dock.full.question":"Slate · {title} 等你回答","dock.full.failing":"Slate · {title} 测试未通过","dock.full.interrupted":"Slate · {title} 中断了","dock.full.done":"Slate · {title} 已完成","dock.full.multi":"Slate · {n} 个会话需要你","dock.full.running.one":"Slate · {n} 个会话运行中","dock.full.running.other":"Slate · {n} 个会话运行中","dock.full.ready":"Slate · 没有需要你处理的会话","dock.full.unavailable":"Slate · 状态不可用","dock.unavailableHint":"暂时读不到会话状态，稍后会自动重试。","dock.state.error":"报错","dock.state.approval":"待审批","dock.state.question":"待回答","dock.state.failing":"未通过","dock.state.interrupted":"中断","dock.card.title":"Slate · 会话","dock.card.summary":"运行中 {running} · 近期完成 {done}","dock.card.openPanel":"打开面板","dock.card.settings":"设置","settings.title":"Slate","settings.subtitle":"监控本机各工作区的会话状态与验证记录，按项目归并。","settings.card.refresh":"刷新","settings.refreshSeconds":"刷新频率","settings.refresh.10":"10 秒","settings.refresh.30":"30 秒","settings.refresh.60":"60 秒","settings.refresh.300":"5 分钟","settings.refresh.0":"手动","settings.refreshHint":"审批、报错、轮次结束会立即更新；这里只决定多久核对一次全部会话。窗口不在前台时暂停。不调用模型，不占对话 Token。","settings.recentDoneHours":"近期完成保留","settings.recent.2":"2 小时","settings.recent.24":"24 小时","settings.recent.72":"3 天","settings.card.dock":"底部栏","settings.dockEnabled":"在底部栏显示","settings.dockDetails":"底部栏显示详情","settings.dockDetailsHint":"打开后底部栏一直显示完整详情；关闭时只显示简短状态，新提示会先停留 8 秒，再收进悬停时的浮窗。只影响显示。立即生效。","settings.card.interop":"联动","settings.showContextLevel":"显示上下文用量（DSH-Strata）","settings.showProjectBackground":"显示项目背景（DSH-Mem0）","settings.offerSaveToMemory":"允许把完成的会话存入记忆","settings.noStrata":"未检测到 DSH-Strata","settings.noMem0":"未检测到 DSH-Mem0 的项目背景服务","settings.card.legacy":"旧版记录","settings.legacyRow":"{folder} · {tasks} 项任务 · {issues} 个问题","settings.legacyCopy":"复制为 Markdown","settings.legacyCopied":"已复制","settings.legacyFailed":"复制失败","settings.save":"保存","settings.saving":"保存中…","settings.saved":"已保存","settings.reset":"恢复默认","settings.resetConfirm":"确定恢复全部默认设置？","settings.resetDone":"已恢复默认","settings.saveFailed":"保存失败，请刷新页面后重试","settings.restartHint":"重启 DSH 后生效","settings.readOnly":"这个配置在这里是只读的。","settings.loading":"正在加载…"};
      const en = {"app.title":"Projects","app.description":"Session status across your workspaces, grouped by project","workspace.fallbackName":"Current project","common.tbd":"TBD","shell.loading":"Loading…","shell.empty":"No sessions yet","shell.unavailable":"Status unavailable","error.requestFailedHttp":"Request failed ({endpoint}): HTTP {status}","error.requestFailed":"Request failed ({endpoint})","task.status.verified":"Verified","task.status.failed":"Verification failed","task.status.awaitingAcceptance":"Awaiting acceptance","task.status.blocked":"Blocked","task.status.planned":"Planned","task.status.inProgress":"In progress","export.title":"Project Delivery Summary","export.workspaceLabel":"Workspace","export.updatedAtLabel":"Updated","export.notUpdated":"Not yet updated","export.section.goal":"Project Goal","export.goalEmpty":"Not set","export.section.criteria":"Acceptance Criteria","export.criteriaEmpty":"No acceptance criteria recorded.","export.section.tasks":"Tasks & Checks","export.tasksEmpty":"No tasks recorded.","export.col.task":"Task","export.col.priority":"Priority","export.col.status":"Status","export.col.evidence":"Checks","export.archivedTag":"Archived","export.evidence.verifiedWithCmd":"Verified [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"Verified","export.evidence.manualConfirmed":"Manually confirmed","export.evidence.failedWithCmd":"Failed [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"Failed","export.evidence.awaiting":"Awaiting acceptance","export.evidence.running":"Running check","export.section.issues":"Issues","export.issuesEmpty":"No issues recorded.","export.issuesOpenHeading":"Open","export.issuesResolvedHeading":"Resolved","export.issuesNoneOpen":"No open issues.","export.issuesNoneResolved":"No resolved issues.","dock.short.error.one":"{n} error","dock.short.error.other":"{n} errors","dock.short.approval":"{n} to approve","dock.short.question":"{n} to answer","dock.short.failing":"{n} failing","dock.short.interrupted":"{n} stopped","dock.short.running":"{n} running","dock.short.ready":"Ready","dock.short.unavailable":"Unavailable","dock.full.error":"Slate · {title} hit an error","dock.full.approval":"Slate · {title} needs approval","dock.full.question":"Slate · {title} needs an answer","dock.full.failing":"Slate · {title} is failing","dock.full.interrupted":"Slate · {title} stopped","dock.full.done":"Slate · {title} is done","dock.full.multi":"Slate · {n} sessions need you","dock.full.running.one":"Slate · {n} session running","dock.full.running.other":"Slate · {n} sessions running","dock.full.ready":"Slate · Nothing needs you","dock.full.unavailable":"Slate · Status unavailable","dock.unavailableHint":"Session status could not be read just now; it retries on its own.","dock.state.error":"Error","dock.state.approval":"Needs approval","dock.state.question":"Needs answer","dock.state.failing":"Failing","dock.state.interrupted":"Stopped","dock.card.title":"Slate · Sessions","dock.card.summary":"Running {running} · Recently done {done}","dock.card.openPanel":"Open panel","dock.card.settings":"Settings","settings.title":"Slate","settings.subtitle":"Watches session status and checks across your workspaces, grouped by project.","settings.card.refresh":"Refresh","settings.refreshSeconds":"Refresh","settings.refresh.10":"10 s","settings.refresh.30":"30 s","settings.refresh.60":"60 s","settings.refresh.300":"5 min","settings.refresh.0":"Manual","settings.refreshHint":"Approvals, errors and turn ends update right away; this only sets how often all sessions are checked. Paused while the window is in the background. No model calls, no conversation tokens.","settings.recentDoneHours":"Keep done for","settings.recent.2":"2 hours","settings.recent.24":"24 hours","settings.recent.72":"3 days","settings.card.dock":"Status bar","settings.dockEnabled":"Show in status bar","settings.dockDetails":"Show details in the status bar","settings.dockDetailsHint":"On: the status bar always shows the full details. Off: it shows a short status, and a new notice stays for 8 seconds before moving into the hover card. Display only. Applies immediately.","settings.card.interop":"Works with","settings.showContextLevel":"Show context usage (DSH-Strata)","settings.showProjectBackground":"Show project background (DSH-Mem0)","settings.offerSaveToMemory":"Offer to save finished sessions to memory","settings.noStrata":"DSH-Strata not detected","settings.noMem0":"DSH-Mem0 project background service not detected","settings.card.legacy":"Earlier records","settings.legacyRow":"{folder} · {tasks} tasks · {issues} issues","settings.legacyCopy":"Copy as Markdown","settings.legacyCopied":"Copied","settings.legacyFailed":"Could not copy","settings.save":"Save","settings.saving":"Saving…","settings.saved":"Saved","settings.reset":"Restore defaults","settings.resetConfirm":"Restore all defaults?","settings.resetDone":"Defaults restored","settings.saveFailed":"Could not save; reload the page and try again","settings.restartHint":"Takes effect after restarting DSH","settings.readOnly":"This configuration is read-only here.","settings.loading":"Loading…"};
      const DICTIONARIES = { zh, en };

      /**
       * Normalize a BCP-47 / POSIX locale tag to `'zh'`, `'en'`, or `''` (when empty/missing).
       * Maps `zh`, `zh-CN`, `zh-TW`, `zh-Hans`, `zh-Hant`, `zh_CN`, etc. to `'zh'`,
       * and any other non-empty locale string to `'en'`.
       *
       * @param {unknown} raw
       * @returns {'zh' | 'en' | ''}
       */
      function normalizeLocale(raw) {
        if (typeof raw !== 'string') return '';
        const clean = raw.trim();
        if (!clean) return '';
        if (/^zh(?:[-_]|$)/i.test(clean)) return 'zh';
        return 'en';
      }

      /**
       * Resolve active UI locale strictly following priority:
       * `storedLocale -> hostLocale -> docLang -> navLang -> 'zh'`.
       *
       * @param {{ storedLocale?: string, hostLocale?: string, docLang?: string, navLang?: string }} [sources]
       * @returns {'zh' | 'en'}
       */
      function detectLocale(sources = {}) {
        const input = sources && typeof sources === 'object' ? sources : {};
        return (
          normalizeLocale(input.storedLocale) ||
          normalizeLocale(input.hostLocale) ||
          normalizeLocale(input.docLang) ||
          normalizeLocale(input.navLang) ||
          'zh'
        );
      }

      /**
       * Create a translator function `t(key, vars)` for the given locale.
       * Supports `{name}` placeholder interpolation and falls back from target locale -> `'en'` -> `key`.
       *
       * @param {string} [locale]
       * @returns {(key: string, vars?: Record<string, unknown>) => string}
       */
      function createTranslator(locale = 'zh') {
        const lang = normalizeLocale(locale) || 'zh';
        const primary = DICTIONARIES[lang] || en;

        return function t(key, vars) {
          const keyStr = String(key);
          const template = Object.prototype.hasOwnProperty.call(primary, keyStr)
            ? primary[keyStr]
            : Object.prototype.hasOwnProperty.call(en, keyStr)
              ? en[keyStr]
              : keyStr;

          if (!vars || typeof vars !== 'object') {
            return template;
          }

          return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
            if (!Object.prototype.hasOwnProperty.call(vars, name)) return match;
            const value = vars[name];
            return value === undefined || value === null ? '' : String(value);
          });
        };
      }
      return { zh, en, DICTIONARIES, normalizeLocale, detectLocale, createTranslator };
    })();
const React = require('react');
const h = React.createElement;
const { useEffect, useMemo, useState } = React;

const name = 'dsh-slate';
const inject = [
  'sidebarRightTabs',
  'sidebarRight',
  'slots',
  'layout',
  'uiWorkspace',
  'connection',
];

const TYPE_ID = 'dsh-slate';
const RPC_RELATIVE_PATH = 'api/dsh-slate/rpc';
const SSE_RELATIVE_PATH = 'api/dsh-slate/events';
const LOCALE_STORAGE_KEY = 'dsh-slate:locale';
const POLL_BACKOFF_STEPS = [3000, 6000, 12000];
const INITIAL_RIGHTBAR_WIDTH = 420;

let initialWidthApplied = false;

/**
 * Resolve a document-relative Slate API path (e.g. `api/dsh-slate/rpc`) against the
 * active deployment prefix so both root (`/`) and reverse-proxy subpaths (`/dsh/`,
 * `/dsh`, `/dsh/index.html`, `/dsh/session/abc`) resolve without losing the prefix.
 *
 * Resolution rules:
 * 1. If an explicit `<base href>` tag is present, resolve against `document.baseURI`
 *    (normalizing extensionless directory paths to end with `/`).
 * 2. Otherwise derive from `window.location.href` (falling back to `document.baseURI`):
 *    - Strip known DSH SPA session subroutes (`/session/<id>`, `/sessions/<id>`) while
 *      preserving any prefix before them (`/dsh/session/abc` -> `/dsh/`).
 *    - Strip trailing HTML/file names (`/dsh/index.html` -> `/dsh/`).
 *    - Treat extensionless paths without a trailing slash (`/dsh`) as a directory (`/dsh/`).
 *
 * @param {string} relativePath
 * @param {{ baseUrl?: string, hasBaseTag?: boolean }} [env]
 * @returns {string}
 */
function resolveApiUrl(relativePath, env) {
  const cleanRel = String(relativePath || '').replace(/^\/+/, '');
  const hasExplicitBase =
    typeof env?.hasBaseTag === 'boolean'
      ? env.hasBaseTag
      : Boolean(
          typeof document !== 'undefined' &&
            typeof document.querySelector === 'function' &&
            document.querySelector('base[href]')
        );

  const rawBase =
    (typeof env?.baseUrl === 'string' && env.baseUrl) ||
    (hasExplicitBase && typeof document !== 'undefined' && document.baseURI) ||
    (typeof window !== 'undefined' && window.location && window.location.href) ||
    (typeof location !== 'undefined' && location.href) ||
    (typeof document !== 'undefined' && document.baseURI) ||
    '';

  if (!rawBase) {
    return `/${cleanRel}`;
  }

  let base;
  try {
    base = new URL(rawBase);
  } catch {
    return `/${cleanRel}`;
  }

  base.search = '';
  base.hash = '';

  if (hasExplicitBase) {
    if (!base.pathname.endsWith('/')) {
      const lastSeg = base.pathname.split('/').pop() || '';
      if (!lastSeg.includes('.')) {
        base.pathname = `${base.pathname}/`;
      }
    }
    return new URL(cleanRel, base).toString();
  }

  let pathname = base.pathname || '/';
  const spaSessionRoute = /\/(?:session|sessions)\/.+$/i;
  if (spaSessionRoute.test(pathname)) {
    pathname = pathname.replace(spaSessionRoute, '/');
  } else if (!pathname.endsWith('/')) {
    const lastSeg = pathname.split('/').pop() || '';
    if (/\.[^./]+$/.test(lastSeg)) {
      pathname = pathname.slice(0, pathname.lastIndexOf('/') + 1) || '/';
    } else {
      pathname = `${pathname}/`;
    }
  }

  base.pathname = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return new URL(cleanRel, base).toString();
}

function isLiveHostOrigin(loc) {
  const proto = typeof loc?.protocol === 'string' ? loc.protocol.toLowerCase() : '';
  return proto === 'http:' || proto === 'https:' || proto === 'dsh-app:';
}

function readStoredLocale() {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      return localStorage.getItem(LOCALE_STORAGE_KEY) || '';
    }
  } catch {
    // Ignore storage access restrictions.
  }
  return '';
}


function randomClientId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall through.
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Module-level snapshot feed (SPEC §5.1): one SSE connection per Client window,
 * shared by the sidebar tab and (M4) the Composer Dock. While SSE is healthy the
 * Client never polls; on disconnect it polls `getSnapshot` with 3s → 6s → 12s
 * backoff and pauses while the page is hidden.
 *
 * State: `{ snapshot: object | null, status: 'idle' | 'connecting' | 'live' | 'degraded', failures: number }`.
 * `failures` counts consecutive failed snapshot fetches (M4: 2 → "status unavailable").
 *
 * @param {{ callRpc: (endpoint: string, payload?: object) => Promise<any>, isLiveHttp: boolean }} deps
 */
function createSnapshotFeed({ callRpc, isLiveHttp }) {
  const clientId = randomClientId();
  const listeners = new Set();
  let state = { snapshot: null, status: 'idle', failures: 0 };
  let source = null;
  let sseHealthy = false;
  let pollTimer = null;
  let backoffIndex = 0;
  let inFlight = false;
  let started = false;

  const canUseSse = () => Boolean(isLiveHttp && typeof EventSource !== 'undefined');
  const isHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);

  const emit = (patch) => {
    state = { ...state, ...patch };
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch {
        // Isolate subscriber errors.
      }
    }
  };

  const acceptSnapshot = (next) => {
    if (!next || typeof next !== 'object') return;
    const prev = state.snapshot;
    if (prev && prev.revision === next.revision && prev.reconciledAt === next.reconciledAt) {
      if (state.failures !== 0) emit({ failures: 0 });
      return;
    }
    emit({ snapshot: next, failures: 0 });
  };

  const clearPollTimer = () => {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const pollOnce = async () => {
    if (inFlight) return false;
    inFlight = true;
    try {
      acceptSnapshot(await callRpc('getSnapshot', {}));
      return true;
    } catch {
      emit({ failures: state.failures + 1 });
      return false;
    } finally {
      inFlight = false;
    }
  };

  const closeSource = () => {
    if (!source) return;
    try {
      source.close();
    } catch {
      // Ignore close errors.
    }
    source = null;
  };

  const schedulePoll = () => {
    clearPollTimer();
    if (!started || sseHealthy || isHidden()) return;
    const delay = POLL_BACKOFF_STEPS[Math.min(backoffIndex, POLL_BACKOFF_STEPS.length - 1)];
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (!started || sseHealthy || isHidden()) return;
      const ok = await pollOnce();
      if (!started || sseHealthy) return;
      if (ok && canUseSse() && (!source || source.readyState === 2)) openSource();
      backoffIndex = Math.min(backoffIndex + 1, POLL_BACKOFF_STEPS.length - 1);
      schedulePoll();
    }, delay);
  };

  const enterDegraded = () => {
    sseHealthy = false;
    if (state.status !== 'degraded') {
      backoffIndex = 0;
      emit({ status: 'degraded' });
    }
    if (pollTimer === null) schedulePoll();
  };

  function openSource() {
    if (!started || !canUseSse()) return;
    closeSource();
    const qs = new URLSearchParams({ clientId });
    const es = new EventSource(`${resolveApiUrl(SSE_RELATIVE_PATH)}?${qs.toString()}`);
    source = es;
    if (state.status !== 'live') emit({ status: 'connecting' });
    const markHealthy = () => {
      if (source !== es) return;
      sseHealthy = true;
      backoffIndex = 0;
      clearPollTimer();
      if (state.status !== 'live') emit({ status: 'live' });
    };
    es.addEventListener('open', markHealthy);
    es.addEventListener('snapshot', (event) => {
      if (source !== es) return;
      markHealthy();
      try {
        acceptSnapshot(JSON.parse(event.data));
      } catch {
        // Ignore malformed payloads.
      }
    });
    es.addEventListener('error', () => {
      if (source !== es) return;
      if (es.readyState === 1) return;
      enterDegraded();
    });
  }

  const onVisibility = () => {
    if (!started) return;
    if (isHidden()) {
      clearPollTimer();
      return;
    }
    if (!sseHealthy) {
      void pollOnce().then((ok) => {
        if (!started || sseHealthy) return;
        if (ok && canUseSse() && (!source || source.readyState === 2)) openSource();
        schedulePoll();
      });
    }
  };

  const start = () => {
    if (started) return;
    started = true;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    if (canUseSse()) {
      openSource();
    } else if (isLiveHttp) {
      void pollOnce();
      enterDegraded();
    }
  };

  const stop = () => {
    if (!started) return;
    started = false;
    sseHealthy = false;
    clearPollTimer();
    closeSource();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    emit({ status: 'idle' });
  };

  return {
    clientId,
    getState: () => state,
    /** Subscribe to state changes; the first subscriber opens the stream, the last closes it. */
    subscribe(listener) {
      listeners.add(listener);
      start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    /** One-off fetch (e.g. refresh button) without touching SSE. */
    refreshNow: () => pollOnce(),
  };
}

function useFeedState(feed) {
  const [state, setState] = useState(() => feed.getState());
  useEffect(() => {
    const sync = () => setState(feed.getState());
    const unsubscribe = feed.subscribe(sync);
    sync();
    return unsubscribe;
  }, [feed]);
  return state;
}

/**
 * Empty "Projects" tab shell (M1). M3 replaces the body; the props contract
 * (`feed`, `callRpc`, `openSession`, `requestWidth`, `getLocale`, `subscribeLocale`)
 * stays as the mount point.
 */
function App(props) {
  const { useTabInfo, feed, requestWidth, getLocale, subscribeLocale } = props;
  const { sidebar, panel, tab } = useTabInfo();
  const [locale, setLocaleState] = useState(() => (getLocale ? getLocale() : 'zh'));

  useEffect(() => {
    if (!subscribeLocale || !getLocale) return undefined;
    setLocaleState(getLocale());
    return subscribeLocale((next) => setLocaleState(next));
  }, [getLocale, subscribeLocale]);

  const t = useMemo(() => SLATE_I18N.createTranslator(locale), [locale]);
  const feedState = useFeedState(feed);

  useEffect(() => {
    if (
      !tab.visible ||
      !sidebar.expanded ||
      sidebar.fullscreen ||
      panel.isFloating ||
      panel.isSoleDockedPane === false
    ) {
      return undefined;
    }
    return requestWidth(INITIAL_RIGHTBAR_WIDTH);
  }, [tab.visible, sidebar.expanded, sidebar.fullscreen, panel.isFloating, panel.isSoleDockedPane, requestWidth]);

  const sessions = Array.isArray(feedState.snapshot?.sessions) ? feedState.snapshot.sessions : [];
  let message;
  if (feedState.failures >= 2) message = t('shell.unavailable');
  else if (!feedState.snapshot) message = t('shell.loading');
  else if (sessions.length === 0) message = t('shell.empty');
  else message = '';

  return h(
    'div',
    { className: 'slate-root', 'data-slate-shell': 'projects', lang: locale },
    message ? h('p', { className: 'slate-empty' }, message) : null
  );
}

function TabTitle({ getLocale, subscribeLocale }) {
  const [locale, setLocaleState] = useState(() => (getLocale ? getLocale() : 'zh'));
  useEffect(() => {
    if (!subscribeLocale || !getLocale) return undefined;
    setLocaleState(getLocale());
    return subscribeLocale((next) => setLocaleState(next));
  }, [getLocale, subscribeLocale]);

  const title = useMemo(() => SLATE_I18N.createTranslator(locale)('app.title'), [locale]);
  const icons = [
    ['light', typeof ICON_LIGHT_DATA_URL === 'string' ? ICON_LIGHT_DATA_URL : ''],
    ['dark', typeof ICON_DARK_DATA_URL === 'string' ? ICON_DARK_DATA_URL : ''],
  ];

  // M4: the 18px monochrome S1 glyph (SPEC §4.10); the PNG data URLs remain as a fallback.
  const glyph = typeof SLATE_M4 === 'object' && SLATE_M4?.SlateGlyph ? h(SLATE_M4.SlateGlyph, { className: 'slate-tab-glyph' }) : null;
  return h(
    'span',
    { className: 'sl-tab-title' },
    glyph ||
      icons.map(([variant, src]) =>
        src
          ? h('img', {
              key: variant,
              className: `sl-tab-icon sl-tab-icon-${variant}`,
              src,
              alt: '',
              'aria-hidden': 'true',
              width: 16,
              height: 16,
            })
          : null
      ),
    h('span', null, title)
  );
}


function apply(ctx) {
  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.dshSlateStyles = 'true';
    style.textContent = typeof STYLE_CSS === 'string' ? STYLE_CSS : '';
    document.head.appendChild(style);
    return () => style.remove();
  }, 'dsh-slate: sidebar styles');

  // Locale: localStorage -> host ctx.locale -> <html lang> -> navigator.language -> 'zh'
  let hostLocale = ctx.get?.('locale')?.getSnapshot?.()?.active || '';
  const storedLocale = readStoredLocale();

  const computeEffectiveLocale = () =>
    SLATE_I18N.detectLocale({
      storedLocale,
      hostLocale,
      docLang: typeof document !== 'undefined' ? document.documentElement?.lang || '' : '',
      navLang: typeof navigator !== 'undefined' ? navigator.language || '' : '',
    });

  let currentLocale = computeEffectiveLocale();
  const localeListeners = new Set();

  const notifyLocaleChange = () => {
    const next = computeEffectiveLocale();
    if (next === currentLocale) return;
    currentLocale = next;
    for (const fn of [...localeListeners]) {
      try {
        fn(currentLocale);
      } catch {
        // Isolate subscriber errors.
      }
    }
  };

  const getLocale = () => currentLocale;
  const subscribeLocale = (listener) => {
    localeListeners.add(listener);
    return () => {
      localeListeners.delete(listener);
    };
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['locale'], (locCtx) => {
      const syncHostLocale = () => {
        const nextHost = locCtx.locale?.getSnapshot?.()?.active || '';
        if (nextHost === hostLocale) return;
        hostLocale = nextHost;
        notifyLocaleChange();
      };
      syncHostLocale();
      if (typeof locCtx.effect === 'function' && typeof locCtx.locale?.subscribe === 'function') {
        locCtx.effect(() => locCtx.locale.subscribe(syncHostLocale), 'dsh-slate: locale sync');
      }
    });
  }

  // Cross-session navigation that keeps the Slate tab open in the target session (FR-12).
  let pendingNav = null;
  let retryTimer = null;

  const stopRetryTimer = () => {
    if (retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  };

  const reconcileNavigation = () => {
    if (!pendingNav) return;
    if (Date.now() > pendingNav.deadline) {
      pendingNav = null;
      stopRetryTimer();
      return;
    }
    const targetId = pendingNav.sessionId;
    const mountedId = ctx.sidebarRight?.mounted?.getSnapshot?.();
    if (mountedId !== targetId) return;

    const tabs = ctx.sidebarRight?.tabsIn?.(targetId) || [];
    const hasSlateTab = tabs.some((t) => t.kind === TYPE_ID);
    if (!pendingNav.calledOnMounted) {
      pendingNav.calledOnMounted = true;
      ctx.sidebarRight?.openTabIn?.(targetId, TYPE_ID);
      return;
    }
    if (!hasSlateTab) {
      ctx.sidebarRight?.openTabIn?.(targetId, TYPE_ID);
      return;
    }
    if (!pendingNav.confirmedWithTabs) {
      pendingNav.confirmedWithTabs = true;
      ctx.sidebarRight?.openTabIn?.(targetId, TYPE_ID);
      return;
    }
    pendingNav = null;
    stopRetryTimer();
  };

  ctx.effect(() => {
    const unsubMounted = ctx.sidebarRight?.mounted?.subscribe?.(reconcileNavigation);
    const unsubTabs = ctx.sidebarRight?.openTabs?.subscribe?.(reconcileNavigation);
    return () => {
      pendingNav = null;
      stopRetryTimer();
      unsubMounted?.();
      unsubTabs?.();
    };
  }, 'dsh-slate: cross-session sidebar persistence');

  const isLiveHttp = isLiveHostOrigin(typeof location !== 'undefined' ? location : null);

  const callRpc = async (endpoint, payload) => {
    const t = SLATE_I18N.createTranslator(getLocale());
    const response = await fetch(resolveApiUrl(RPC_RELATIVE_PATH), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload }),
    });
    if (!response.ok) {
      const err = new Error(t('error.requestFailedHttp', { endpoint, status: response.status }));
      err.httpStatus = response.status;
      throw err;
    }
    const res = await response.json();
    if (!res || !res.ok) {
      const err = new Error(res?.error?.message || t('error.requestFailed', { endpoint }));
      if (res?.error?.code) err.code = res.error.code;
      throw err;
    }
    return res.value;
  };

  const openSession = (targetSessionId) => {
    if (!targetSessionId) return;
    pendingNav = {
      sessionId: targetSessionId,
      deadline: Date.now() + 8000,
      calledOnMounted: false,
      confirmedWithTabs: false,
    };
    try {
      ctx.uiWorkspace.openSession(targetSessionId);
    } catch {
      pendingNav = null;
      stopRetryTimer();
      return;
    }
    reconcileNavigation();
    stopRetryTimer();
    retryTimer = setInterval(reconcileNavigation, 60);
  };

  // First-open width request only; never overrides a width the user dragged.
  const requestWidth = (width) => {
    if (typeof ctx.layout?.requestRightbarWidth === 'function') {
      const handle = ctx.layout.requestRightbarWidth(width);
      return () => handle?.dispose?.();
    }
    if (!initialWidthApplied) {
      initialWidthApplied = true;
      ctx.layout?.panels?.setRightbar?.(width);
    }
    return undefined;
  };

  const feed = createSnapshotFeed({ callRpc, isLiveHttp });

  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: TYPE_ID,
        kind: TYPE_ID,
        title: () => SLATE_I18N.createTranslator(getLocale())('app.title'),
        keepMounted: true,
        guide: [
          {
            id: 'overview',
            order: 10,
            title: () => SLATE_I18N.createTranslator(getLocale())('app.title'),
            description: () => SLATE_I18N.createTranslator(getLocale())('app.description'),
          },
        ],
      }),
    'dsh-slate: sidebarRightTab registration'
  );

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: TYPE_ID,
            inject: () => ({
              feed,
              callRpc,
              openSession,
              requestWidth,
              isLiveHttp,
              getLocale,
              subscribeLocale,
            }),
          },
          App
        )
      ),
    'dsh-slate: sidebar right pane tab body'
  );

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab.title', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab.title',
            key: TYPE_ID,
            inject: () => ({
              getLocale,
              subscribeLocale,
            }),
          },
          TabTitle
        )
      ),
    'dsh-slate: sidebar right pane tab title'
  );

  // ---- M4: Composer Dock (conversation.composer.dock, order 0) and settings page
  // (plugins.bundle.config). Both reuse the module-level `feed`: no second SSE.
  SLATE_M4.mountSlateDock(ctx, { feed, openSession, getLocale, subscribeLocale });
  SLATE_M4.mountSlateSettings(ctx, { feed, callRpc, getLocale, subscribeLocale });
}

module.exports = { name, inject, apply };
    const SLATE_M4 = (() => {
      const DOCK_CSS = "/* DSH-Slate Composer Dock (SPEC §4.8), S1 glyph (§4.10) and settings page (§4.9).\n   Host tokens only. The two ice-blue values appear only in `.slate-glyph.is-success`\n   (gate X5 / X10). Theme selector follows DSH-Mem0: body[data-ds-dark-theme]. */\n\n.slate-dock-wrap { position: relative; display: inline-flex; max-width: 100%; }\n.slate-dock { display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11px; line-height: 1.5; padding: 0 2px; cursor: pointer; white-space: nowrap; max-width: 100%; }\n.slate-dock:hover { color: var(--dsw-alias-label-secondary); }\n.slate-dock:focus-visible { outline: 1px solid var(--dsw-alias-border-l3); outline-offset: 1px; border-radius: 4px; }\n.slate-glyph { width: 18px; height: 18px; flex: none; color: currentColor; overflow: visible; transition: color .25s ease, filter .25s ease; }\nbody[data-ds-dark-theme] .slate-glyph.is-success { color: #7dd3fc; filter: drop-shadow(0 0 2px color-mix(in srgb, #7dd3fc 65%, transparent)); }\nbody:not([data-ds-dark-theme]) .slate-glyph.is-success { color: #38bdf8; }\n.slate-glyph.is-success { animation: slate-flash 1.2s ease-out 1; }\n.slate-glyph.is-running .slate-pulse { animation: slate-pulse 2.4s ease-in-out infinite; }\n.slate-glyph.is-unavailable { color: var(--dsw-alias-label-quaternary); }\n.slate-dock-text { overflow: hidden; text-overflow: ellipsis; animation: slate-fade .25s ease; }\n@keyframes slate-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }\n@keyframes slate-flash { 0% { opacity: .35; } 35% { opacity: 1; } 60% { opacity: .55; } 100% { opacity: 1; } }\n@keyframes slate-fade { from { opacity: .25; } to { opacity: 1; } }\n@media (prefers-reduced-motion: reduce) {\n  .slate-dock-text, .slate-glyph, .slate-glyph .slate-pulse, .slate-glyph.is-success, .slate-glyph.is-running .slate-pulse { animation: none; transition: none; }\n}\n.slate-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }\n\n/* Hover card: same box as .strata-dock-card, opens upwards, 8px transparent bridge. */\n.slate-dock-card { position: absolute; left: 0; bottom: calc(100% + 6px); z-index: 60; box-sizing: border-box; width: max-content; min-width: 240px; max-width: min(380px, 90vw); border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); box-shadow: 0 6px 20px rgba(0, 0, 0, .14); padding: 8px 10px; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); white-space: normal; text-align: left; display: none; flex-direction: column; gap: 2px; }\n.slate-dock-card::after { content: ''; position: absolute; left: 0; right: 0; top: 100%; height: 8px; }\n.slate-dock-wrap:hover .slate-dock-card, .slate-dock-wrap:focus-within .slate-dock-card { display: flex; }\n.slate-dock-card-title { font-weight: 600; color: var(--dsw-alias-label-primary); }\n.slate-dock-card-lead { color: var(--dsw-alias-label-primary); margin-bottom: 2px; overflow-wrap: anywhere; }\n.slate-dock-card-line { color: var(--dsw-alias-label-secondary); }\n.slate-dock-card-recent { display: flex; flex-direction: column; gap: 1px; padding: 3px 0; margin: 2px 0; border-top: 1px solid var(--dsw-alias-border-l1); border-bottom: 1px solid var(--dsw-alias-border-l1); }\n.slate-dock-card-attention { display: flex; flex-direction: column; gap: 1px; }\n.slate-dock-card-item { display: block; max-width: 100%; border: 0; background: transparent; padding: 0; font: inherit; color: var(--dsw-alias-label-secondary); text-align: left; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.slate-dock-card-item:hover { color: var(--dsw-alias-label-primary); text-decoration: underline; }\n.slate-dock-card-foot { display: flex; align-items: center; gap: 10px; margin-top: 4px; color: var(--dsw-alias-label-tertiary); font-size: 11px; }\n.slate-dock-link { border: 0; background: transparent; padding: 0; font: inherit; color: var(--dsw-alias-label-secondary); cursor: pointer; text-decoration: underline; }\n.slate-dock-link:hover { color: var(--dsw-alias-label-primary); }\n\n/* Tab title glyph (18px, monochrome). */\n.slate-tab-glyph { width: 18px; height: 18px; flex: none; display: block; color: currentColor; }\n\n/* ---- Settings page (§4.9.1): same layout as the Strata page, graphite only. ---- */\n.slate-page { display: flex; flex-direction: column; gap: 14px; max-width: 820px; padding: 2px 0 18px; color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family, inherit); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }\n.slate-title { font-size: 16px; font-weight: 600; margin: 0 0 4px; }\n.slate-sub { color: var(--dsw-alias-label-tertiary); margin: 0; font-size: 12px; }\n.slate-card { border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }\n.slate-card-title { font-size: 13px; font-weight: 600; margin: 0; }\n.slate-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }\n.slate-label { font-size: 12px; color: var(--dsw-alias-label-secondary); font-weight: 500; }\n.slate-segments { display: grid; grid-template-columns: repeat(var(--slate-segments, 3), minmax(0, 1fr)); gap: 8px; }\n.slate-segment { border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px; background: transparent; color: var(--dsw-alias-label-secondary); padding: 7px 8px; font: inherit; font-size: 12px; cursor: pointer; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.slate-segment:hover { background: var(--dsw-alias-bg-layer-2); }\n.slate-segment[data-active=\"true\"] { border-color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font-weight: 600; }\n.slate-segment:disabled { opacity: .5; cursor: default; }\n.slate-hint { font-size: 11px; color: var(--dsw-alias-label-tertiary); margin: 0; }\n.slate-toggle-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }\n.slate-toggle-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }\n.slate-toggle-label { font-size: 12px; font-weight: 500; }\n.slate-toggle { position: relative; flex: 0 0 auto; width: 34px; height: 20px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l3); background: var(--dsw-alias-bg-layer-3); padding: 0; cursor: pointer; }\n.slate-toggle span { position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); transition: left .12s; }\n.slate-toggle[data-on=\"true\"] { background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary); }\n.slate-toggle[data-on=\"true\"] span { left: 16px; background: var(--dsw-alias-bg-layer-1); }\n.slate-toggle:disabled { opacity: .5; cursor: default; }\n@media (prefers-reduced-motion: reduce) { .slate-toggle span { transition: none; } }\n.slate-legacy-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 12px; color: var(--dsw-alias-label-secondary); }\n.slate-legacy-row > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.slate-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n.slate-primary, .slate-secondary { border-radius: 8px; padding: 7px 14px; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; border: 1px solid transparent; white-space: nowrap; }\n.slate-primary { background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-1); }\n.slate-secondary { background: transparent; color: var(--dsw-alias-label-secondary); border-color: var(--dsw-alias-border-l2); }\n.slate-primary:disabled, .slate-secondary:disabled { opacity: .5; cursor: default; }\n.slate-ok { color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.slate-error { color: var(--dsw-alias-state-error); font-size: 12px; margin: 0; }\n";
      /**
       * Settings defaults and resolution (SPEC §4.9.2 / §4.9.3).
       * Zero dependencies so the Host works even when `lib/config.js` (schemastery) fails to load.
       * M4 builds the settings page on top of this.
       */
      const REFRESH_SECONDS_CHOICES = Object.freeze([10, 30, 60, 300, 0]);
      const RECENT_DONE_HOURS_CHOICES = Object.freeze([2, 24, 72]);

      /** Must stay identical to the `config` block in `cordis.patch.yml`. */
      const DEFAULT_SETTINGS = Object.freeze({
        refreshSeconds: 60,
        recentDoneHours: 24,
        dockEnabled: true,
        dockDetails: false,
        showContextLevel: true,
        showProjectBackground: true,
        offerSaveToMemory: true,
      });

      /**
       * Unwrap a schemastery volatile reference, leaving plain objects as they are
       * (same contract as DSH-Strata `lib/settings.js`).
       * @param {unknown} raw
       * @returns {Record<string, unknown>}
       */
      function unwrapConfig(raw) {
        let value = raw;
        try {
          value = raw && typeof raw.get === 'function' ? raw.get() : raw;
        } catch {
          value = null;
        }
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      }

      /**
       * Resolve the effective settings: unknown or out-of-range values fall back to defaults.
       * @param {unknown} raw plugin `config` (plain object or volatile reference)
       * @returns {typeof DEFAULT_SETTINGS}
       */
      function resolveSettings(raw) {
        const input = unwrapConfig(raw);
        const pickChoice = (key, choices) => (choices.includes(input[key]) ? input[key] : DEFAULT_SETTINGS[key]);
        const pickBool = (key) => (typeof input[key] === 'boolean' ? input[key] : DEFAULT_SETTINGS[key]);
        return {
          refreshSeconds: pickChoice('refreshSeconds', REFRESH_SECONDS_CHOICES),
          recentDoneHours: pickChoice('recentDoneHours', RECENT_DONE_HOURS_CHOICES),
          dockEnabled: pickBool('dockEnabled'),
          dockDetails: pickBool('dockDetails'),
          showContextLevel: pickBool('showContextLevel'),
          showProjectBackground: pickBool('showProjectBackground'),
          offerSaveToMemory: pickBool('offerSaveToMemory'),
        };
      }

      /** Keys the settings page edits, in page order (SPEC §4.9.2). */
      const SETTINGS_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS));

      /**
       * Config-form ops that turn `initial` into `draft` (same semantics as DSH-Strata's
       * page): unchanged keys are skipped; a value equal to its default is `unset` so a
       * later default applies; anything else is `set`.
       * @returns {{ op: 'set' | 'unset', path: string[], value?: unknown }[]}
       */
      function settingsSaveOps(draft, initial) {
        const ops = [];
        for (const key of SETTINGS_KEYS) {
          if (draft[key] === initial[key]) continue;
          ops.push(draft[key] === DEFAULT_SETTINGS[key] ? { op: 'unset', path: [key] } : { op: 'set', path: [key], value: draft[key] });
        }
        return ops;
      }

      /** "Restore defaults": every key unset. */
      function settingsResetOps() {
        return SETTINGS_KEYS.map((key) => ({ op: 'unset', path: [key] }));
      }
      /**
       * Composer Dock model (SPEC §4.8): pure functions, no React, no DOM.
       *
       * Shared by the Client bundle (scripts/build.mjs concatenates this file with its
       * ESM syntax stripped) and by `test/dock.test.mjs`. Every function that produces
       * copy takes the translator `t` from `src/i18n/index.js` as an argument.
       *
       * Dwell semantics are copied from DSH-Strata `client.js` (`startDwell`,
       * `pauseDwell`, `resumeDwell`, `pushRecent`, `RECENT_MAX = 5`).
       */

      /** How long a new notice stays on the dock (and the ice-blue success colour). */
      const DOCK_SHOW_MS = 8000;
      /** An event first seen later than this after it happened is shown silently (§2.7.3 rule 5). */
      const DOCK_FRESH_MS = 15000;
      /** Notices kept for the hover card, window-wide, in Client memory only. */
      const DOCK_RECENT_MAX = 5;
      /** Consecutive failed snapshot fetches before the dock says the status is unavailable. */
      const DOCK_UNAVAILABLE_AFTER = 2;
      /** Titles inside full sentences are cut to this many characters. */
      const DOCK_TITLE_MAX = 16;
      /** Rows in the hover card's "needs you" block. */
      const DOCK_ATTENTION_ROWS = 5;
      /** Short-line limits (§4.8): CJK count and mixed width ≤ 12 for zh, ≤ 16 characters for en. */
      const DOCK_SHORT_MAX_ZH = 12;
      const DOCK_SHORT_MAX_EN = 16;
      const DOCK_ATTENTION_STATES = Object.freeze(['error', 'approval', 'question', 'failing', 'interrupted']);
      /** Short-line priority (§4.8 table). */
      const DOCK_SHORT_ORDER = Object.freeze([...DOCK_ATTENTION_STATES, 'running']);
      /** State priority (§2.7.1); lower is more important. */
      const DOCK_RANK = Object.freeze({ error: 1, approval: 2, question: 3, failing: 4, interrupted: 5, running: 6, done: 7, idle: 8 });

      const PREFIX_RE = /^Slate\s·\s/;
      const CJK_RE = /[　-鿿＀-￯]/;

      /** Strata's `cjk()` counter: characters in [　-鿿＀-￯]. */
      function dockCjkCount(text) {
        return [...String(text ?? '')].filter((ch) => CJK_RE.test(ch)).length;
      }

      /** Mixed width: a CJK character counts 1, anything else 0.5. */
      function dockTextWidth(text) {
        return [...String(text ?? '')].reduce((sum, ch) => sum + (CJK_RE.test(ch) ? 1 : 0.5), 0);
      }

      /** True when a short line obeys §4.8 for its locale (and never names the product). */
      function dockShortFits(text, locale) {
        const value = String(text ?? '');
        if (/slate/i.test(value)) return false;
        if (locale === 'en') return [...value].length <= DOCK_SHORT_MAX_EN;
        return dockCjkCount(value) <= DOCK_SHORT_MAX_ZH && dockTextWidth(value) <= DOCK_SHORT_MAX_ZH;
      }

      /** Cut a session title to DOCK_TITLE_MAX characters (code points), adding an ellipsis. */
      function dockTruncateTitle(title, max = DOCK_TITLE_MAX) {
        const chars = [...String(title ?? '').replace(/\s+/g, ' ').trim()];
        if (chars.length <= max) return chars.join('');
        return `${chars.slice(0, max).join('').trimEnd()}…`;
      }

      /** `HH:mm` in local time. */
      function dockClock(at) {
        const date = new Date(at);
        if (Number.isNaN(date.getTime())) return '--:--';
        return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
      }

      function toTime(value) {
        const n = typeof value === 'number' ? value : Date.parse(value);
        return Number.isFinite(n) ? n : 0;
      }

      /** When a session entered its current state (done uses `doneAt`). */
      function dockStateTime(session) {
        if (session?.state === 'done' && session.doneAt) return toTime(session.doneAt);
        return toTime(session?.stateAt ?? session?.lastActivityAt);
      }

      /**
       * Sessions the dock counts: every session except the one the dock sits in
       * (§2.7.3 rule 6). Ids are counted once.
       */
      function dockOthers(snapshot, currentSessionId) {
        const list = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
        const seen = new Set();
        const out = [];
        for (const session of list) {
          if (!session || typeof session.id !== 'string' || seen.has(session.id)) continue;
          seen.add(session.id);
          if (currentSessionId && session.id === currentSessionId) continue;
          out.push(session);
        }
        return out;
      }
      function dockCounts(sessions) {
        const counts = { error: 0, approval: 0, question: 0, failing: 0, interrupted: 0, running: 0, done: 0, idle: 0 };
        for (const session of sessions || []) {
          if (Object.prototype.hasOwnProperty.call(counts, session?.state)) counts[session.state] += 1;
        }
        return counts;
      }
      function dockAttentionTotal(counts) {
        return DOCK_ATTENTION_STATES.reduce((sum, state) => sum + (counts?.[state] || 0), 0);
      }

      /**
       * The short line: the highest-priority category only, number first (§4.8, §4.11).
       * @returns {{ kind: string, text: string }}
       */
      function dockShort(t, { counts, unavailable = false } = {}) {
        if (unavailable) return { kind: 'unavailable', text: t('dock.short.unavailable') };
        for (const state of DOCK_SHORT_ORDER) {
          const n = counts?.[state] || 0;
          if (n > 0) {
            const key = state === 'error' ? (n === 1 ? 'dock.short.error.one' : 'dock.short.error.other') : `dock.short.${state}`;
            return { kind: state, text: t(key, { n }) };
          }
        }
        return { kind: 'ready', text: t('dock.short.ready') };
      }

      /** One session's full sentence (`Slate · <title> …`). */
      function dockSessionSentence(t, session) {
        return t(`dock.full.${session.state}`, { title: dockTruncateTitle(session.title) });
      }

      /** Drop the `Slate · ` prefix (hover-card "recent" entries). */
      function dockStripPrefix(text) {
        return String(text ?? '').replace(PREFIX_RE, '');
      }

      /**
       * The full description of the current short line (dockDetails on, or the hover
       * card lead when nothing is on show).
       */
      function dockSummaryFull(t, { others, counts, unavailable = false }) {
        if (unavailable) return t('dock.full.unavailable');
        const attention = dockAttentionTotal(counts);
        if (attention >= 2) return t('dock.full.multi', { n: attention });
        if (attention === 1) {
          const session = others.find((item) => DOCK_ATTENTION_STATES.includes(item.state));
          if (session) return dockSessionSentence(t, session);
        }
        const running = counts?.running || 0;
        if (running > 0) return t(running === 1 ? 'dock.full.running.one' : 'dock.full.running.other', { n: running });
        return t('dock.full.ready');
      }

      /**
       * Compare a snapshot with what the dock saw before (§4.8 triggers).
       *
       * - A dwell fires when an attention category's count goes up (which covers a
       *   higher-priority category appearing) or a non-current session goes
       *   `running → done`.
       * - Counts going down or states clearing update the short line silently.
       * - The first snapshot only records where we are. An event first seen more than
       *   DOCK_FRESH_MS after it happened (reconnect / reload) is recorded silently.
       * - The ice-blue flash needs a live `running → done` that is fresh.
       *
       * @returns {{ memo: object, notices: object[], trigger: object | null, flash: boolean }}
       */
      function dockObserve(memo, snapshot, { t, currentSessionId = null, now = Date.now() } = {}) {
        const others = dockOthers(snapshot, currentSessionId);
        const counts = dockCounts(others);
        const states = new Map(others.map((session) => [session.id, session.state]));
        const next = { states, counts };
        if (!memo) return { memo: next, notices: [], trigger: null, flash: false };

        const notices = [];
        let flash = false;
        for (const session of others) {
          const before = memo.states.get(session.id);
          if (before === session.state) continue;
          const at = dockStateTime(session) || now;
          const fresh = now - at <= DOCK_FRESH_MS;
          if (!fresh) continue;
          if (DOCK_ATTENTION_STATES.includes(session.state)) {
            if ((counts[session.state] || 0) <= (memo.counts[session.state] || 0)) continue;
          } else if (session.state === 'done') {
            if (before !== 'running') continue;
            if (session.live === true) flash = true;
          } else {
            continue;
          }
          const text = dockSessionSentence(t, session);
          notices.push({ kind: session.state, rank: DOCK_RANK[session.state], at, sessionId: session.id, text, entry: dockStripPrefix(text) });
        }
        notices.sort((a, b) => a.rank - b.rank || b.at - a.at);
        return { memo: next, notices, trigger: dockTrigger(t, notices), flash };
      }

      /**
       * One dwell per observation: the top notice, or "{n} sessions need you" when
       * several sessions newly need attention at once.
       */
      function dockTrigger(t, notices) {
        if (!notices?.length) return null;
        const attention = notices.filter((notice) => DOCK_ATTENTION_STATES.includes(notice.kind));
        if (attention.length >= 2) {
          const text = t('dock.full.multi', { n: attention.length });
          return {
            kind: 'multi',
            rank: attention[0].rank,
            at: Math.max(...attention.map((notice) => notice.at)),
            sessionId: null,
            members: attention.map((notice) => ({ sessionId: notice.sessionId, kind: notice.kind })),
            text,
            entry: dockStripPrefix(text),
          };
        }
        const top = notices[0];
        return { ...top, members: [{ sessionId: top.sessionId, kind: top.kind }] };
      }

      /** A trigger still describes the world while every member session keeps its state. */
      function dockTriggerValid(trigger, others) {
        if (!trigger) return false;
        const byId = new Map((others || []).map((session) => [session.id, session.state]));
        return (trigger.members || []).every((member) => byId.get(member.sessionId) === member.kind);
      }

      /** Newest first, at most DOCK_RECENT_MAX; a replaced notice stays in the list (Strata `pushRecent`). */
      function dockPushRecent(list, trigger) {
        if (!trigger) return list || [];
        const entry = { at: trigger.at, text: `${dockClock(trigger.at)} ${trigger.entry}`, sessionId: trigger.sessionId ?? null, kind: trigger.kind };
        return [entry, ...(list || [])].slice(0, DOCK_RECENT_MAX);
      }

      // ---- the 8 s notice on the dock (details off). Paused while hovered or focused (Strata semantics).
      function dockStartDwell(notice, now, paused = false) {
        return paused ? { notice, until: 0, left: DOCK_SHOW_MS } : { notice, until: now + DOCK_SHOW_MS, left: null };
      }
      function dockPauseDwell(dwell, now) {
        if (!dwell || dwell.left != null) return dwell;
        if (now >= dwell.until) return null;
        return { ...dwell, left: dwell.until - now };
      }
      function dockResumeDwell(dwell, now) {
        if (!dwell || dwell.left == null) return dwell;
        return { ...dwell, until: now + dwell.left, left: null };
      }
      function dockDwellActive(dwell, now) {
        return !!dwell && (dwell.left != null || now < dwell.until);
      }

      /**
       * A new trigger while a notice is on show: keep the more important of the two
       * (ties go to the new one) and start the 8 s again.
       */
      function dockNextDwell(current, trigger, now, paused = false) {
        if (!trigger) return current;
        const keep = dockDwellActive(current, now) && current.notice.rank < trigger.rank ? current.notice : trigger;
        return dockStartDwell(keep, now, paused);
      }

      /**
       * What the dock shows.
       * @param {Function} t translator
       * @param {{ snapshot: object | null, currentSessionId?: string | null, failures?: number, now?: number,
       *           dwell?: object | null, lastTrigger?: object | null, flashUntil?: number }} input
       */
      function dockView(t, { snapshot, currentSessionId = null, failures = 0, now = Date.now(), dwell = null, lastTrigger = null, flashUntil = 0 } = {}) {
        const settings = snapshot?.settings || {};
        const hidden = settings.dockEnabled === false;
        const details = settings.dockDetails === true;
        const unavailable = failures >= DOCK_UNAVAILABLE_AFTER;
        const others = dockOthers(snapshot, currentSessionId);
        const counts = dockCounts(others);
        const short = dockShort(t, { counts, unavailable });
        const summary = dockSummaryFull(t, { others, counts, unavailable });
        const liveDwell = !unavailable && dockDwellActive(dwell, now) && dockTriggerValid(dwell.notice, others) ? dwell : null;
        const liveTrigger = !unavailable && dockTriggerValid(lastTrigger, others) ? lastTrigger : null;
        const full = details ? liveTrigger?.text || summary : liveDwell?.notice.text || summary;
        const label = details ? full : liveDwell ? liveDwell.notice.text : short.text;
        const attention = others
          .filter((session) => DOCK_ATTENTION_STATES.includes(session.state))
          .sort((a, b) => DOCK_RANK[a.state] - DOCK_RANK[b.state] || dockStateTime(b) - dockStateTime(a));
        const projects = new Map((Array.isArray(snapshot?.projects) ? snapshot.projects : []).map((project) => [project.projectId, project.name]));
        return {
          hidden,
          details,
          state: unavailable ? 'unavailable' : short.kind,
          short: short.text,
          label,
          full,
          dwelling: !details && Boolean(liveDwell),
          success: !unavailable && now < flashUntil,
          running: !unavailable && counts.running > 0,
          counts,
          attentionRows: attention.slice(0, DOCK_ATTENTION_ROWS).map((session) => ({
            sessionId: session.id,
            state: session.state,
            text: [t(`dock.state.${session.state}`), projects.get(session.projectId) || '', String(session.title || '')].filter(Boolean).join(' · '),
          })),
          summaryLine: t('dock.card.summary', { running: counts.running, done: counts.done }),
        };
      }
      /* Composer Dock UI (SPEC §4.8) and the S1 glyph (§4.10).
       *
       * Client-only script fragment. scripts/build.mjs places it, together with
       * src/dock-model.js and src/settings-page.js, inside one closure after
       * src/client.js, so `React`, `h` and `SLATE_I18N` come from the bundle scope and
       * the dock-model functions are in scope. It is never imported by Node.
       *
       * Data: the module-level snapshot feed from client.js (one SSE per window),
       * passed in as `feed`. The dock never opens its own stream.
       */

      const DOCK_TYPE_ID = 'dsh-slate';
      const DOCK_PKG = '@lightcheng/dsh-slate';
      const DOCK_SLOT_ID = 'dsh-slate-status';
      const DOCK_LOCALE_NS = 'dsh-slate.dock';

      /**
       * Window-wide "recent" list for the hover card (§4.8): newest first, ≤ 5,
       * Client memory only, so a reload or a DSH restart clears it.
       */
      const dockRecentMemory = { list: [], keys: new Set(), listeners: new Set() };

      function dockRememberTrigger(trigger) {
        const key = `${trigger.kind}|${trigger.sessionId || (trigger.members || []).map((m) => m.sessionId).join(',')}|${trigger.at}`;
        // Two docks (two composers) seeing the same change write it once.
        if (dockRecentMemory.keys.has(key)) return;
        dockRecentMemory.keys.add(key);
        if (dockRecentMemory.keys.size > 200) dockRecentMemory.keys = new Set([...dockRecentMemory.keys].slice(-50));
        dockRecentMemory.list = dockPushRecent(dockRecentMemory.list, trigger);
        for (const fn of [...dockRecentMemory.listeners]) {
          try {
            fn();
          } catch {
            // Isolate subscriber errors.
          }
        }
      }

      /** The 18px S1 glyph: three tracks and a pulse node, `fill="currentColor"`. */
      function SlateGlyph({ className = 'slate-glyph', success = false, running = false, state } = {}) {
        const cls = [className, success ? 'is-success' : '', running ? 'is-running' : '', state === 'unavailable' ? 'is-unavailable' : '']
          .filter(Boolean)
          .join(' ');
        return h(
          'svg',
          { className: cls, viewBox: '0 0 32 32', width: 18, height: 18, fill: 'currentColor', 'aria-hidden': 'true', focusable: 'false' },
          h('rect', { x: 5, y: 7, width: 22, height: 3.2, rx: 1.6, opacity: 0.34 }),
          h('rect', { x: 5, y: 14.4, width: 14, height: 3.2, rx: 1.6, opacity: 0.72 }),
          h('circle', { className: 'slate-pulse', cx: 24.5, cy: 16, r: 2.4 }),
          h('rect', { x: 5, y: 21.8, width: 18, height: 3.2, rx: 1.6 })
        );
      }

      function useDockLocale(getLocale, subscribeLocale) {
        const [locale, setLocale] = React.useState(() => (getLocale ? getLocale() : 'zh'));
        React.useEffect(() => {
          if (!getLocale || !subscribeLocale) return undefined;
          setLocale(getLocale());
          return subscribeLocale((next) => setLocale(next));
        }, [getLocale, subscribeLocale]);
        return locale;
      }

      function SlateDock({ ctx, feed, openSession, getLocale, subscribeLocale, sessionId }) {
        const locale = useDockLocale(getLocale, subscribeLocale);
        const t = React.useMemo(() => SLATE_I18N.createTranslator(locale), [locale]);
        const tRef = React.useRef(t);
        tRef.current = t;
        const [feedState, setFeedState] = React.useState(() => feed.getState());
        const [dwell, setDwell] = React.useState(null);
        const [lastTrigger, setLastTrigger] = React.useState(null);
        const [flashUntil, setFlashUntil] = React.useState(0);
        const [announce, setAnnounce] = React.useState('');
        const [recent, setRecent] = React.useState(() => dockRecentMemory.list);
        const [frozen, setFrozen] = React.useState(null);
        const [, setTick] = React.useState(0);
        const hovered = React.useRef(false);
        const memo = React.useRef(null);
        const seenSnapshot = React.useRef(null);

        React.useEffect(() => {
          const sync = () => setFeedState(feed.getState());
          const unsubscribe = feed.subscribe(sync);
          sync();
          return unsubscribe;
        }, [feed]);

        React.useEffect(() => {
          const sync = () => setRecent(dockRecentMemory.list);
          dockRecentMemory.listeners.add(sync);
          return () => {
            dockRecentMemory.listeners.delete(sync);
          };
        }, []);

        // Another session in this composer: start over silently.
        React.useEffect(() => {
          memo.current = null;
          seenSnapshot.current = null;
          setDwell(null);
          setLastTrigger(null);
          setFlashUntil(0);
        }, [sessionId]);

        // Observe each new snapshot once (§4.8 triggers; the first one only records).
        React.useEffect(() => {
          const snapshot = feedState.snapshot;
          if (!snapshot || snapshot === seenSnapshot.current) return;
          seenSnapshot.current = snapshot;
          const now = Date.now();
          const observed = dockObserve(memo.current, snapshot, { t: tRef.current, currentSessionId: sessionId || null, now });
          memo.current = observed.memo;
          if (observed.flash) setFlashUntil(now + DOCK_SHOW_MS);
          const trigger = observed.trigger;
          if (!trigger) return;
          dockRememberTrigger(trigger);
          setLastTrigger(trigger);
          setAnnounce(trigger.text);
          if (snapshot.settings?.dockDetails === true) setDwell(null);
          else setDwell((current) => dockNextDwell(current, trigger, now, hovered.current));
        }, [feedState.snapshot, sessionId]);

        // Settle on time (end of the dwell or of the flash), not on the next snapshot.
        React.useEffect(() => {
          const now = Date.now();
          const ends = [];
          if (dwell && dwell.left == null && dwell.until > now) ends.push(dwell.until);
          if (flashUntil > now) ends.push(flashUntil);
          if (!ends.length) return undefined;
          const timer = setTimeout(() => setTick((value) => value + 1), Math.min(...ends) - now + 20);
          return () => clearTimeout(timer);
        }, [dwell, flashUntil]);

        const now = Date.now();
        const view = dockView(t, { snapshot: feedState.snapshot, currentSessionId: sessionId || null, failures: feedState.failures, now, dwell, lastTrigger, flashUntil });
        if (view.hidden) return null;
        // The card holds still while it is open; it takes the latest data once the pointer leaves.
        const card = frozen || { view, recent };

        const openPanel = () => {
          try {
            if (sessionId) ctx.sidebarRight?.openTabIn?.(sessionId, DOCK_TYPE_ID);
          } catch {
            // Navigation is optional.
          }
        };
        const openSettings = () => {
          try {
            ctx.get?.('pluginNavigation')?.openBundle?.(DOCK_PKG);
          } catch {
            // Navigation is optional.
          }
        };
        const goTo = (targetId) => {
          if (targetId) openSession(targetId);
          else openPanel();
        };
        const pause = () => {
          if (hovered.current) return;
          hovered.current = true;
          setDwell((current) => dockPauseDwell(current, Date.now()));
          setFrozen({ view, recent });
        };
        const resume = () => {
          if (!hovered.current) return;
          hovered.current = false;
          setDwell((current) => dockResumeDwell(current, Date.now()));
          setFrozen(null);
        };
        const onBlur = (event) => {
          if (event.currentTarget.contains?.(event.relatedTarget)) return;
          resume();
        };

        const cardId = `slate-dock-card-${sessionId || 'none'}`;
        const cardView = card.view;
        return h(
          'span',
          { className: 'slate-dock-wrap', 'data-state': view.state, onMouseEnter: pause, onMouseLeave: resume, onFocus: pause, onBlur, lang: locale },
          h(
            'button',
            {
              type: 'button',
              className: 'slate-dock',
              'aria-label': view.full,
              'aria-describedby': cardId,
              onClick: openPanel,
              'data-state': view.state,
              'data-dwell': view.dwelling ? 'true' : undefined,
              'data-details': view.details ? 'true' : undefined,
            },
            h(SlateGlyph, { success: view.success, running: view.running, state: view.state }),
            // Keyed by the text so the swap back to the short line fades in (not under reduce-motion).
            h('span', { key: view.label, className: 'slate-dock-text', 'aria-hidden': 'true' }, view.label)
          ),
          h('span', { className: 'slate-sr', role: 'status', 'aria-live': 'polite' }, announce),
          h(
            'span',
            { id: cardId, className: 'slate-dock-card', 'data-frozen': frozen ? 'true' : undefined },
            h('span', { className: 'slate-dock-card-title' }, t('dock.card.title')),
            h('span', { className: 'slate-dock-card-lead' }, cardView.full),
            cardView.state === 'unavailable' ? h('span', { className: 'slate-dock-card-line' }, t('dock.unavailableHint')) : null,
            card.recent.length
              ? h(
                  'span',
                  { className: 'slate-dock-card-recent', 'data-slate-recent': 'true' },
                  card.recent.map((entry, index) =>
                    h('button', { key: `${entry.at}-${index}`, type: 'button', className: 'slate-dock-card-item', onClick: () => goTo(entry.sessionId) }, entry.text)
                  )
                )
              : null,
            cardView.attentionRows.length
              ? h(
                  'span',
                  { className: 'slate-dock-card-attention' },
                  cardView.attentionRows.map((row) =>
                    h('button', { key: row.sessionId, type: 'button', className: 'slate-dock-card-item', 'data-state': row.state, onClick: () => goTo(row.sessionId) }, row.text)
                  )
                )
              : null,
            cardView.state === 'unavailable' ? null : h('span', { className: 'slate-dock-card-line' }, cardView.summaryLine),
            h(
              'span',
              { className: 'slate-dock-card-foot' },
              h('button', { type: 'button', className: 'slate-dock-link', onClick: openPanel }, t('dock.card.openPanel')),
              h('button', { type: 'button', className: 'slate-dock-link', onClick: openSettings }, t('dock.card.settings'))
            )
          )
        );
      }

      function mountSlateStyles(ctx, tagId, cssText, label) {
        ctx.effect(() => {
          if (typeof document === 'undefined' || !cssText) return undefined;
          if (document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) !== null) return undefined;
          const tag = document.createElement('style');
          tag.dataset.plugin = DOCK_TYPE_ID;
          tag.dataset.pluginCss = tagId;
          tag.textContent = cssText;
          document.head.appendChild(tag);
          return () => tag.remove();
        }, label);
      }

      function dictionariesWithPrefix(prefix) {
        const pick = (dict) => Object.fromEntries(Object.entries(dict).filter(([key]) => key.startsWith(prefix)));
        return { zh: pick(SLATE_I18N.zh), en: pick(SLATE_I18N.en) };
      }

      /** `conversation.composer.dock`, order 0: after Mem0 (-1) and Strata (-0.5). */
      function mountSlateDock(ctx, { feed, openSession, getLocale, subscribeLocale }) {
        mountSlateStyles(ctx, 'dsh-slate/dock.css', typeof DOCK_CSS === 'string' ? DOCK_CSS : '', 'dsh-slate: dock and settings styles');
        try {
          const localeService = ctx.get?.('locale');
          if (typeof localeService?.register === 'function') {
            ctx.effect(() => localeService.register(DOCK_LOCALE_NS, dictionariesWithPrefix('dock.')), 'dsh-slate: dock dictionaries');
          }
        } catch {
          // The dock carries its own dictionaries; host registration is optional.
        }
        ctx.effect(
          () =>
            ctx.slots.inject('conversation.composer.dock', () =>
              ctx.slots.register(
                { name: 'conversation.composer.dock', id: DOCK_SLOT_ID, order: 0, locale: DOCK_LOCALE_NS },
                (props) => h(SlateDock, { ctx, feed, openSession, getLocale, subscribeLocale, sessionId: props?.sessionId })
              )
            ),
          'dsh-slate: composer dock'
        );
      }
      /* Settings page (SPEC §4.9): `plugins.bundle.config`, entry id `dsh-slate`.
       *
       * Client-only script fragment, bundled after src/client.js together with
       * src/settings.js (defaults, resolveSettings, save ops), src/dock-model.js and src/dock.js (see scripts/build.mjs). Layout and save
       * semantics follow DSH-Strata's settings page: changes are written only on
       * "Save", through `form.mutate(ops, snapshot.revision)`; a field equal to its
       * default is sent as `unset`, anything else as `set`.
       *
       * Interop toggles are shown only for services the Host reports in the
       * snapshot's `capabilities`; the Client never reads `configForms` for anything
       * else (§4.9.3).
       */

      const SETTINGS_ENTRY_ID = 'dsh-slate';
      const SETTINGS_LOCALE_NS = 'dsh-slate.settings';

      const SETTINGS_REFRESH_CHOICES = REFRESH_SECONDS_CHOICES;
      const SETTINGS_RECENT_CHOICES = RECENT_DONE_HOURS_CHOICES;
      /**
       * Hot reload (§4.9.3) was verified on a real Host in M4 (scripts/dock-ui-test.mjs):
       * a saved value reaches the next snapshot without a restart. Flip to true only
       * if that check fails, so the page says "takes effect after restarting DSH".
       */
      const SETTINGS_NEEDS_RESTART = false;

      function SlateSegments({ label, value, choices, labelOf, onChange, disabled }) {
        return h(
          'div',
          { className: 'slate-field' },
          h('span', { className: 'slate-label' }, label),
          h(
            'div',
            { className: 'slate-segments', role: 'radiogroup', 'aria-label': label, style: { '--slate-segments': choices.length } },
            choices.map((choice) =>
              h(
                'button',
                {
                  key: String(choice),
                  type: 'button',
                  role: 'radio',
                  'aria-checked': value === choice,
                  className: 'slate-segment',
                  'data-active': value === choice ? 'true' : 'false',
                  disabled,
                  onClick: () => onChange(choice),
                },
                labelOf(choice)
              )
            )
          )
        );
      }

      function SlateToggle({ label, hint, checked, onChange, disabled }) {
        return h(
          'div',
          { className: 'slate-toggle-row' },
          h('div', { className: 'slate-toggle-copy' }, h('span', { className: 'slate-toggle-label' }, label), hint ? h('span', { className: 'slate-hint' }, hint) : null),
          h(
            'button',
            { type: 'button', className: 'slate-toggle', role: 'switch', 'aria-checked': checked, 'aria-label': label, 'data-on': checked ? 'true' : 'false', disabled, onClick: () => onChange(!checked) },
            h('span')
          )
        );
      }

      function SlateLegacyCard({ t, callRpc, locale }) {
        const [rows, setRows] = React.useState([]);
        const [status, setStatus] = React.useState({});
        React.useEffect(() => {
          let live = true;
          callRpc('listLegacy', {})
            .then((value) => {
              if (live && Array.isArray(value)) setRows(value);
            })
            .catch(() => {});
          return () => {
            live = false;
          };
        }, [callRpc]);
        if (!rows.length) return null;
        const copy = async (key) => {
          try {
            const value = await callRpc('exportLegacy', { key, locale });
            await navigator.clipboard.writeText(String(value?.markdown || ''));
            setStatus((current) => ({ ...current, [key]: 'copied' }));
          } catch {
            setStatus((current) => ({ ...current, [key]: 'failed' }));
          }
        };
        return h(
          'section',
          { className: 'slate-card', 'data-slate-legacy': 'true' },
          h('h4', { className: 'slate-card-title' }, t('settings.card.legacy')),
          rows.map((row) =>
            h(
              'div',
              { key: row.key, className: 'slate-legacy-row' },
              h('span', null, t('settings.legacyRow', { folder: row.folder, tasks: row.tasks, issues: row.issues })),
              status[row.key] === 'copied'
                ? h('span', { className: 'slate-ok' }, t('settings.legacyCopied'))
                : status[row.key] === 'failed'
                  ? h('span', { className: 'slate-error' }, t('settings.legacyFailed'))
                  : null,
              h('button', { type: 'button', className: 'slate-secondary', onClick: () => void copy(row.key) }, t('settings.legacyCopy'))
            )
          )
        );
      }

      function SlateSettingsPage({ ctx, feed, callRpc, getLocale, subscribeLocale }) {
        const locale = useDockLocale(getLocale, subscribeLocale);
        const t = React.useMemo(() => SLATE_I18N.createTranslator(locale), [locale]);
        const form = React.useMemo(() => {
          try {
            return ctx.configForms?.get?.(SETTINGS_ENTRY_ID) || null;
          } catch {
            return null;
          }
        }, [ctx]);
        const [snapshot, setSnapshot] = React.useState(() => form?.getSnapshot?.() || { status: 'loading' });
        const [draft, setDraft] = React.useState(null);
        const [initial, setInitial] = React.useState(null);
        const [state, setState] = React.useState({ phase: 'idle', message: '' });
        const [confirmReset, setConfirmReset] = React.useState(false);
        const [capabilities, setCapabilities] = React.useState(() => feed.getState().snapshot?.capabilities || null);

        React.useEffect(() => (form?.subscribe ? form.subscribe(() => setSnapshot(form.getSnapshot())) : undefined), [form]);
        React.useEffect(() => {
          const sync = () => setCapabilities(feed.getState().snapshot?.capabilities || null);
          const unsubscribe = feed.subscribe(sync);
          sync();
          return unsubscribe;
        }, [feed]);
        React.useEffect(() => {
          if (snapshot?.status !== 'ready') return;
          const next = resolveSettings(snapshot.value);
          // Follow outside changes while nothing is being edited.
          setInitial((current) => {
            if (!current || !draft || JSON.stringify(draft) === JSON.stringify(current)) setDraft(next);
            return next;
          });
        }, [snapshot]);

        const header = h('div', null, h('h3', { className: 'slate-title' }, t('settings.title')), h('p', { className: 'slate-sub' }, t('settings.subtitle')));
        if (!form || !draft || !initial) {
          return h('div', { className: 'slate-page', 'data-slate-settings': 'true', lang: locale }, header, h('p', { className: 'slate-sub' }, t('settings.loading')));
        }

        const writable = snapshot.writable !== false;
        const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
        const set = (key) => (value) => {
          setDraft({ ...draft, [key]: value });
          setState({ phase: 'idle', message: '' });
        };

        const save = async () => {
          const ops = settingsSaveOps(draft, initial);
          if (!ops.length) return;
          setState({ phase: 'saving', message: '' });
          try {
            const accepted = await form.mutate(ops, snapshot.revision);
            if (accepted) setInitial({ ...draft });
            setState(accepted ? { phase: 'saved', message: t('settings.saved') } : { phase: 'error', message: t('settings.saveFailed') });
          } catch {
            setState({ phase: 'error', message: t('settings.saveFailed') });
          }
        };

        const reset = async () => {
          if (!confirmReset) {
            setConfirmReset(true);
            return;
          }
          setConfirmReset(false);
          setState({ phase: 'saving', message: '' });
          try {
            const accepted = await form.mutate(settingsResetOps(), snapshot.revision);
            if (accepted) {
              setDraft({ ...DEFAULT_SETTINGS });
              setInitial({ ...DEFAULT_SETTINGS });
            }
            setState(accepted ? { phase: 'saved', message: t('settings.resetDone') } : { phase: 'error', message: t('settings.saveFailed') });
          } catch {
            setState({ phase: 'error', message: t('settings.saveFailed') });
          }
        };

        const caps = capabilities || {};
        const known = Boolean(capabilities);
        const interop = [];
        if (known) {
          if (caps.strata) {
            interop.push(h(SlateToggle, { key: 'ctx', label: t('settings.showContextLevel'), checked: draft.showContextLevel, disabled: !writable, onChange: set('showContextLevel') }));
          } else {
            interop.push(h('p', { key: 'no-strata', className: 'slate-hint' }, t('settings.noStrata')));
          }
          if (caps.mem0Context) {
            interop.push(h(SlateToggle, { key: 'bg', label: t('settings.showProjectBackground'), checked: draft.showProjectBackground, disabled: !writable, onChange: set('showProjectBackground') }));
          } else {
            interop.push(h('p', { key: 'no-mem0', className: 'slate-hint' }, t('settings.noMem0')));
          }
          if (caps.mem0Milestone) {
            interop.push(h(SlateToggle, { key: 'mem', label: t('settings.offerSaveToMemory'), checked: draft.offerSaveToMemory, disabled: !writable, onChange: set('offerSaveToMemory') }));
          }
        }

        return h(
          'div',
          { className: 'slate-page', 'data-slate-settings': 'true', lang: locale },
          header,
          h(
            'section',
            { className: 'slate-card' },
            h('h4', { className: 'slate-card-title' }, t('settings.card.refresh')),
            h(SlateSegments, {
              label: t('settings.refreshSeconds'),
              value: draft.refreshSeconds,
              choices: SETTINGS_REFRESH_CHOICES,
              labelOf: (choice) => t(`settings.refresh.${choice}`),
              onChange: set('refreshSeconds'),
              disabled: !writable,
            }),
            h('p', { className: 'slate-hint' }, t('settings.refreshHint')),
            h(SlateSegments, {
              label: t('settings.recentDoneHours'),
              value: draft.recentDoneHours,
              choices: SETTINGS_RECENT_CHOICES,
              labelOf: (choice) => t(`settings.recent.${choice}`),
              onChange: set('recentDoneHours'),
              disabled: !writable,
            })
          ),
          h(
            'section',
            { className: 'slate-card' },
            h('h4', { className: 'slate-card-title' }, t('settings.card.dock')),
            h(SlateToggle, { label: t('settings.dockEnabled'), checked: draft.dockEnabled, disabled: !writable, onChange: set('dockEnabled') }),
            h(SlateToggle, { label: t('settings.dockDetails'), hint: t('settings.dockDetailsHint'), checked: draft.dockDetails, disabled: !writable, onChange: set('dockDetails') })
          ),
          known ? h('section', { className: 'slate-card', 'data-slate-interop': 'true' }, h('h4', { className: 'slate-card-title' }, t('settings.card.interop')), interop) : null,
          h(SlateLegacyCard, { t, callRpc, locale }),
          h(
            'div',
            { className: 'slate-actions' },
            h(
              'button',
              { type: 'button', className: 'slate-primary', 'data-slate-save': 'true', disabled: !writable || !dirty || state.phase === 'saving', onClick: () => void save() },
              state.phase === 'saving' ? t('settings.saving') : t('settings.save')
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'slate-secondary',
                'data-slate-reset': 'true',
                disabled: !writable || state.phase === 'saving',
                onClick: () => void reset(),
                onBlur: () => setConfirmReset(false),
              },
              confirmReset ? t('settings.resetConfirm') : t('settings.reset')
            ),
            state.phase === 'saved' ? h('span', { className: 'slate-ok', role: 'status' }, SETTINGS_NEEDS_RESTART ? `${state.message} · ${t('settings.restartHint')}` : state.message) : null,
            state.phase === 'error' ? h('span', { className: 'slate-error', role: 'alert' }, state.message) : null
          ),
          !writable ? h('p', { className: 'slate-error' }, t('settings.readOnly')) : null
        );
      }

      /** `plugins.bundle.config` for `@lightcheng/dsh-slate`, only where the Host offers config forms. */
      function mountSlateSettings(ctx, { feed, callRpc, getLocale, subscribeLocale }) {
        if (typeof ctx.inject !== 'function') return;
        try {
          const localeService = ctx.get?.('locale');
          if (typeof localeService?.register === 'function') {
            ctx.effect(() => localeService.register(SETTINGS_LOCALE_NS, dictionariesWithPrefix('settings.')), 'dsh-slate: settings dictionaries');
          }
        } catch {
          // Optional.
        }
        ctx.inject(['configForms'], (child) => {
          child.slots.inject('plugins.bundle.config', () =>
            child.slots.register({ name: 'plugins.bundle.config', key: DOCK_PKG, locale: SETTINGS_LOCALE_NS }, () =>
              h(SlateSettingsPage, { ctx: child, feed, callRpc, getLocale, subscribeLocale })
            )
          );
        });
      }
      return { SlateGlyph, mountSlateDock, mountSlateSettings };
    })();
    return module.exports;
  }
});
