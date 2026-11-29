window.__ModuleLoader__.load({
  id: "@lightcheng/dsh-slate",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const STYLE_CSS = "/* DSH-Slate 0.2.0 — M1 shell. Graphite only; DSH native tokens, fonts and sizes.\n   Long text wraps with overflow-wrap: break-word (gate X6). M3 rewrites this sheet. */\n\n.slate-root {\n  box-sizing: border-box;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  min-height: 100%;\n  padding: 12px;\n  background: var(--dsw-alias-bg-base, #ffffff);\n  color: var(--dsw-alias-label-primary, #1f2328);\n  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, \"PingFang SC\", sans-serif);\n  font-size: max(14px, var(--dsh-content-font-size, 14px));\n  line-height: 1.5;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.slate-empty {\n  margin: 24px 0 0;\n  color: var(--dsw-alias-label-secondary, #656d76);\n  font-size: 12px;\n  text-align: center;\n}\n\n.sl-tab-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  line-height: 1;\n}\n\n.sl-tab-icon {\n  width: 16px;\n  height: 16px;\n  flex: none;\n  display: block;\n  object-fit: contain;\n}\n\n.sl-tab-icon-dark {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-light {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-dark {\n  display: block;\n}\n";
    const ICON_DARK_DATA_URL = "data:image/png;base64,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";
    const ICON_LIGHT_DATA_URL = "data:image/png;base64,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";
    const SLATE_I18N = (() => {
      const zh = {"app.title":"项目","app.description":"本机各工作区的会话状态，按项目归并","workspace.fallbackName":"当前项目","common.tbd":"待定","shell.loading":"正在加载…","shell.empty":"暂时没有会话","shell.unavailable":"状态不可用","error.requestFailedHttp":"请求失败 ({endpoint}): HTTP {status}","error.requestFailed":"请求失败 ({endpoint})","task.status.verified":"已验收","task.status.failed":"验收未通过","task.status.awaitingAcceptance":"待验收","task.status.blocked":"阻塞中","task.status.planned":"待开始","task.status.inProgress":"进行中","export.title":"项目交付摘要","export.workspaceLabel":"工作区","export.updatedAtLabel":"更新时间","export.notUpdated":"尚未更新","export.section.goal":"项目目标","export.goalEmpty":"未设置","export.section.criteria":"验收标准","export.criteriaEmpty":"暂无验收标准","export.section.tasks":"任务与验收结果","export.tasksEmpty":"暂无任务记录","export.col.task":"任务","export.col.priority":"优先级","export.col.status":"状态","export.col.evidence":"验证记录","export.archivedTag":"已归档","export.evidence.verifiedWithCmd":"实测通过 [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"实测通过","export.evidence.manualConfirmed":"人工确认","export.evidence.failedWithCmd":"未通过 [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"未通过","export.evidence.awaiting":"待验收","export.evidence.running":"验收中","export.section.issues":"待修问题","export.issuesEmpty":"暂无问题记录","export.issuesOpenHeading":"未解决","export.issuesResolvedHeading":"已解决","export.issuesNoneOpen":"无未解决问题","export.issuesNoneResolved":"无已解决问题"};
      const en = {"app.title":"Projects","app.description":"Session status across your workspaces, grouped by project","workspace.fallbackName":"Current project","common.tbd":"TBD","shell.loading":"Loading…","shell.empty":"No sessions yet","shell.unavailable":"Status unavailable","error.requestFailedHttp":"Request failed ({endpoint}): HTTP {status}","error.requestFailed":"Request failed ({endpoint})","task.status.verified":"Verified","task.status.failed":"Verification failed","task.status.awaitingAcceptance":"Awaiting acceptance","task.status.blocked":"Blocked","task.status.planned":"Planned","task.status.inProgress":"In progress","export.title":"Project Delivery Summary","export.workspaceLabel":"Workspace","export.updatedAtLabel":"Updated","export.notUpdated":"Not yet updated","export.section.goal":"Project Goal","export.goalEmpty":"Not set","export.section.criteria":"Acceptance Criteria","export.criteriaEmpty":"No acceptance criteria recorded.","export.section.tasks":"Tasks & Checks","export.tasksEmpty":"No tasks recorded.","export.col.task":"Task","export.col.priority":"Priority","export.col.status":"Status","export.col.evidence":"Checks","export.archivedTag":"Archived","export.evidence.verifiedWithCmd":"Verified [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"Verified","export.evidence.manualConfirmed":"Manually confirmed","export.evidence.failedWithCmd":"Failed [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"Failed","export.evidence.awaiting":"Awaiting acceptance","export.evidence.running":"Running check","export.section.issues":"Issues","export.issuesEmpty":"No issues recorded.","export.issuesOpenHeading":"Open","export.issuesResolvedHeading":"Resolved","export.issuesNoneOpen":"No open issues.","export.issuesNoneResolved":"No resolved issues."};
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

  return h(
    'span',
    { className: 'sl-tab-title' },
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
}

module.exports = { name, inject, apply };
    return module.exports;
  }
});
