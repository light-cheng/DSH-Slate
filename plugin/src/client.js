const React = require('react');
const h = React.createElement;
const { useCallback, useEffect, useMemo, useRef, useState } = React;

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
const COPY_FEEDBACK_MS = 2500;

const EMPTY_VIEW = {
  id: '',
  workspacePath: '',
  goal: '',
  acceptanceCriteria: [],
  manualOverrides: { goal: false, acceptanceCriteria: false },
  hasGoalOverride: false,
  tasks: [],
  activeTasks: [],
  archivedTasks: [],
  checks: [],
  issues: [],
  observedExecutions: [],
  activity: [],
  activityEntries: [],
  summary: {
    inProgressCount: 0,
    awaitingAcceptanceCount: 0,
    openIssuesCount: 0,
    verifiedCount: 0,
    archivedCount: 0,
    totalTasks: 0,
  },
  priorityItem: null,
  latestVerified: null,
  revision: 0,
  createdAt: null,
  updatedAt: null,
};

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

function writeStoredLocale(locale) {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage write restrictions.
  }
}

async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback below.
  }

  try {
    if (typeof document !== 'undefined' && document.body && typeof document.execCommand === 'function') {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const copied = document.execCommand('copy');
      ta.remove();
      return Boolean(copied);
    }
  } catch {
    // Clipboard unavailable.
  }
  return false;
}

function escapeSelectorValue(value) {
  const str = String(value ?? '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(str);
  }
  return str.replace(/["\\]/g, '\\$&');
}

function workspaceDisplayName(workspacePath, t) {
  const clean = String(workspacePath || '').replace(/[/\\]+$/, '');
  if (!clean) return t('workspace.fallbackName');
  const parts = clean.split(/[/\\]/).filter(Boolean);
  return parts.at(-1) || clean;
}

function formatSessionLabel(id) {
  const clean = String(id || '').replace(/^session-/, '').trim();
  return clean ? `#${clean.slice(0, 8)}` : '';
}

function workStatusText(task, t) {
  if (task.verified) return t('task.status.verified');
  if (task.hasFailedCheck) return t('task.status.failed');
  if (task.workStatus === 'done') return t('task.status.awaitingAcceptance');
  if (task.workStatus === 'blocked') return t('task.status.blocked');
  if (task.workStatus === 'planned') return t('task.status.planned');
  return t('task.status.inProgress');
}

function taskStateClass(task) {
  if (task.verified) return 'is-verified';
  if (task.hasFailedCheck) return 'is-failed';
  if (task.workStatus === 'blocked' || task.workStatus === 'done') return 'is-waiting';
  return '';
}

function checkGlyph(state) {
  if (state === 'passed') return '✓';
  if (state === 'failed') return '×';
  if (state === 'running') return '◌';
  return '○';
}

function checkStateLabel(check, t) {
  if (check.state === 'passed') {
    return check.verifiedBy === 'user' ? t('check.state.confirmed') : t('check.state.passed');
  }
  if (check.state === 'failed') return t('check.state.failed');
  if (check.state === 'running') return t('check.state.running');
  return t('check.state.todo');
}

function formatLatestEvidence(evidence, t) {
  if (evidence === SLATE_I18N.zh['latest.userConfirmedFallback']) {
    return t('latest.userConfirmedFallback');
  }
  if (evidence === SLATE_I18N.zh['latest.evidenceFallback']) {
    return t('latest.evidenceFallback');
  }
  return evidence || t('latest.evidenceFallback');
}

/**
 * Reusable on-demand full command output viewer for VerificationChecks (`checkId`)
 * and ObservedExecutions (`observedId`).
 *
 * @param {{
 *   targetKey: string,
 *   outputRef: string,
 *   onLoadOutput: () => Promise<{ content: string, bytes: number, truncated: boolean, fileName?: string }>,
 *   t: (key: string, vars?: Record<string, unknown>) => string,
 *   cache?: Map<string, { content: string, bytes: number, truncated: boolean, fileName?: string }>,
 *   triggerLabel?: string,
 * }} props
 */
function OutputViewer(props) {
  const { targetKey, outputRef, onLoadOutput, t, cache, triggerLabel } = props;
  const fallbackCacheRef = useRef(new Map());
  const cacheMap = cache || fallbackCacheRef.current;
  const cacheKey = `${targetKey}::${outputRef}`;

  const [viewState, setViewState] = useState(() => ({
    key: cacheKey,
    open: false,
    loading: false,
    artifact: cacheMap.get(cacheKey) || null,
    loadError: null,
    copyStatus: '',
  }));

  const isCurrentKey = viewState.key === cacheKey;
  const open = isCurrentKey ? viewState.open : false;
  const loading = isCurrentKey ? viewState.loading : false;
  const artifact = isCurrentKey ? viewState.artifact : (cacheMap.get(cacheKey) || null);
  const loadError = isCurrentKey ? viewState.loadError : null;
  const copyStatus = isCurrentKey ? viewState.copyStatus : '';

  const reqSeqRef = useRef(0);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    reqSeqRef.current += 1;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setViewState((prev) =>
      prev.key === cacheKey
        ? prev
        : {
            key: cacheKey,
            open: false,
            loading: false,
            artifact: cacheMap.get(cacheKey) || null,
            loadError: null,
            copyStatus: '',
          }
    );
  }, [cacheKey, cacheMap]);

  useEffect(() => {
    return () => {
      reqSeqRef.current += 1;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleToggle = async () => {
    if (open) {
      setViewState((prev) => ({ ...prev, key: cacheKey, open: false }));
      return;
    }

    const cached = cacheMap.get(cacheKey);
    if (cached) {
      setViewState({
        key: cacheKey,
        open: true,
        loading: false,
        artifact: cached,
        loadError: null,
        copyStatus: '',
      });
      return;
    }

    const seq = ++reqSeqRef.current;
    setViewState({
      key: cacheKey,
      open: true,
      loading: true,
      artifact: null,
      loadError: null,
      copyStatus: '',
    });
    try {
      const res = await onLoadOutput();
      if (seq !== reqSeqRef.current) return;
      const normalized = {
        content: typeof res?.content === 'string' ? res.content : '',
        bytes: typeof res?.bytes === 'number' ? res.bytes : 0,
        truncated: Boolean(res?.truncated),
        fileName: typeof res?.fileName === 'string' ? res.fileName : '',
      };
      cacheMap.set(cacheKey, normalized);
      setViewState({
        key: cacheKey,
        open: true,
        loading: false,
        artifact: normalized,
        loadError: null,
        copyStatus: '',
      });
    } catch (cause) {
      if (seq !== reqSeqRef.current) return;
      const code = cause && typeof cause === 'object' ? cause.code : '';
      const message = cause instanceof Error ? cause.message : String(cause);
      const nextErr =
        code === 'slate/output-not-found' ||
        code === 'slate/invalid-output-ref' ||
        /output artifact not found/i.test(message)
          ? { kind: 'missing', message: '' }
          : { kind: 'error', message };
      setViewState({
        key: cacheKey,
        open: true,
        loading: false,
        artifact: null,
        loadError: nextErr,
        copyStatus: '',
      });
    }
  };

  const handleCopy = async () => {
    if (!artifact) return;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const ok = await copyTextToClipboard(artifact.content || '');
    if (ok) {
      setViewState((prev) => (prev.key === cacheKey ? { ...prev, copyStatus: 'copied' } : prev));
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setViewState((prev) => (prev.key === cacheKey ? { ...prev, copyStatus: '' } : prev));
      }, COPY_FEEDBACK_MS);
    } else {
      setViewState((prev) => (prev.key === cacheKey ? { ...prev, copyStatus: 'failed' } : prev));
    }
  };

  return h('div', { className: 'sl-output-wrap' },
    h('button', {
      type: 'button',
      className: 'sl-text-btn',
      'aria-expanded': open,
      onClick: handleToggle,
    }, open ? t('output.hide') : (triggerLabel || t('output.viewFull'))),
    open
      ? h('div', { className: 'sl-output-panel' },
          h('div', { className: 'sl-output-toolbar' },
            artifact
              ? h('button', {
                  type: 'button',
                  className: 'sl-text-btn',
                  onClick: handleCopy,
                }, copyStatus === 'copied' ? t('output.copied') : t('output.copy'))
              : null,
            h('button', {
              type: 'button',
              className: 'sl-text-btn',
              onClick: () => setViewState((prev) => ({ ...prev, key: cacheKey, open: false })),
            }, t('output.hide'))
          ),
          loading
            ? h('div', { className: 'sl-output-note', role: 'status' }, t('output.loading'))
            : loadError
              ? h(
                  'div',
                  {
                    className: `sl-output-note ${loadError.kind === 'missing' ? 'is-warn' : 'is-error'}`,
                    role: loadError.kind === 'missing' ? 'status' : 'alert',
                  },
                  loadError.kind === 'missing'
                    ? t('output.missing')
                    : t('output.loadFailed', { message: loadError.message })
                )
              : artifact
                ? [
                    artifact.truncated
                      ? h('div', { key: 'trunc', className: 'sl-output-note is-warn', role: 'status' },
                          t('output.truncated', { bytes: artifact.bytes })
                        )
                      : null,
                    copyStatus === 'failed'
                      ? h('div', { key: 'copy-err', className: 'sl-output-note is-warn', role: 'status' },
                          t('output.copyFailed')
                        )
                      : null,
                    h(
                      'pre',
                      {
                        key: 'viewer',
                        className: 'sl-output-viewer',
                        tabIndex: 0,
                        role: 'region',
                        'aria-label': t('output.viewerAriaLabel'),
                      },
                      artifact.content.length > 0 ? artifact.content : t('output.empty')
                    ),
                  ]
                : null
        )
      : null
  );
}

function App(props) {
  const {
    sessionId,
    useTabInfo,
    useSessions,
    useSessionStatus,
    useWorkspaces,
    callRpc,
    requestWidth,
    openSession,
    isLiveHttp,
    getLocale,
    subscribeLocale,
    toggleLocale,
  } = props;

  const { sidebar, panel, tab } = useTabInfo();
  const [locale, setLocaleState] = useState(() => (getLocale ? getLocale() : 'zh'));

  useEffect(() => {
    if (!subscribeLocale || !getLocale) return undefined;
    setLocaleState(getLocale());
    return subscribeLocale((next) => setLocaleState(next));
  }, [getLocale, subscribeLocale]);

  const t = useMemo(() => SLATE_I18N.createTranslator(locale), [locale]);

  const sessionCwd = useSessions ? useSessions((s) => s?.byId?.[sessionId]?.cwd) : '';
  const boundWorkspacePath = useWorkspaces
    ? useWorkspaces((w) => w?.items?.find((item) => item.sessionIds?.includes(sessionId))?.path)
    : '';
  const workspacePath = boundWorkspacePath || sessionCwd || '';

  const sessionsById = useSessions ? useSessions((s) => s?.byId) : null;
  const sessionStatuses = useSessionStatus ? useSessionStatus((s) => s) : null;
  const workspaceItems = useWorkspaces ? useWorkspaces((w) => w?.items) : null;
  const archivedSessionIds = useWorkspaces ? useWorkspaces((w) => w?.archivedSessionIds) : null;

  const archivedSessionSet = useMemo(
    () =>
      new Set(
        archivedSessionIds && typeof archivedSessionIds[Symbol.iterator] === 'function'
          ? [...archivedSessionIds]
          : []
      ),
    [archivedSessionIds]
  );

  const isSessionRunning = useCallback(
    (id) => {
      if (!id || archivedSessionSet.has(id)) return false;
      const fromStatus =
        typeof sessionStatuses?.get === 'function'
          ? sessionStatuses.get(id)?.running
          : sessionStatuses?.[id]?.running;
      if (typeof fromStatus === 'boolean') return fromStatus;
      return sessionsById?.[id]?.running === true;
    },
    [archivedSessionSet, sessionStatuses, sessionsById]
  );

  const isTaskRunning = useCallback(
    (task) => {
      if (!task || task.archived) return false;
      const ids = Array.isArray(task.sessionIds) ? task.sessionIds : [];
      for (const id of ids) {
        if (isSessionRunning(id)) return true;
      }
      if (task.primarySessionId && !ids.includes(task.primarySessionId)) {
        return isSessionRunning(task.primarySessionId);
      }
      return false;
    },
    [isSessionRunning]
  );

  const hasLiveSessions = Boolean(
    sessionsById &&
      typeof sessionsById === 'object' &&
      Object.keys(sessionsById).length > 0
  );

  const liveSessionSnapshot = useMemo(() => {
    if (!hasLiveSessions || !Array.isArray(workspaceItems)) {
      return null;
    }

    const normalizePath = (p) => {
      if (typeof p !== 'string') return '';
      const trimmed = p.replace(/\\/g, '/').replace(/\/+$/, '');
      const normalizedDrive = trimmed.replace(/^([A-Z]):(?=\/|$)/, (_, d) => `${d.toLowerCase()}:`);
      return normalizedDrive || (p ? '/' : '');
    };
    const targetPath = normalizePath(workspacePath);
    const matched =
      workspaceItems.find((item) => Array.isArray(item?.sessionIds) && item.sessionIds.includes(sessionId)) ||
      (targetPath ? workspaceItems.find((item) => normalizePath(item?.path) === targetPath) : null);

    if (!matched || !Array.isArray(matched.sessionIds)) {
      return null;
    }

    const seen = new Set();
    const items = [];

    for (const id of matched.sessionIds) {
      if (typeof id !== 'string' || !id || id === sessionId || seen.has(id)) continue;
      if (archivedSessionSet.has(id)) continue;
      const summary = sessionsById[id];
      if (!summary || summary.blank === true || summary.origin === 'subagent') continue;
      seen.add(id);
      const label = formatSessionLabel(id);
      const rawTitle = String(
        summary.displayTitle ||
          summary.projections?.values?.title ||
          summary.title ||
          ''
      ).trim();
      const rawTs = summary.updatedAt ?? summary.lastActiveAt ?? summary.createdAt;
      const ts =
        typeof rawTs === 'number' && Number.isFinite(rawTs)
          ? rawTs
          : (typeof rawTs === 'string' && rawTs ? Date.parse(rawTs) || 0 : 0);
      items.push({ id, label, title: rawTitle, ts });
    }

    items.sort((a, b) => b.ts - a.ts);
    return {
      totalSessions: items.length,
      recentSessions: items,
    };
  }, [hasLiveSessions, sessionsById, workspaceItems, archivedSessionSet, sessionId, workspacePath]);

  const [project, setProject] = useState(EMPTY_VIEW);
  const [workspaceContext, setWorkspaceContext] = useState(null);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [initStarted, setInitStarted] = useState(false);
  const [quickInitPending, setQuickInitPending] = useState(false);
  const [navNotice, setNavNotice] = useState(null);
  const [fixStartedNotice, setFixStartedNotice] = useState(false);
  const [dispatchingFixKey, setDispatchingFixKey] = useState('');
  const [taskDispatchNotice, setTaskDispatchNotice] = useState('');
  const [dispatchingTaskId, setDispatchingTaskId] = useState('');
  const [pickingDispatchTaskId, setPickingDispatchTaskId] = useState(null);
  const [dispatchTargetSessionId, setDispatchTargetSessionId] = useState('__new__');
  const [createDispatchPending, setCreateDispatchPending] = useState(false);
  const [sseDegraded, setSseDegraded] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState('');
  const [refreshedTime, setRefreshedTime] = useState('');
  const [copySummaryStatus, setCopySummaryStatus] = useState('');
  const [exportFallbackText, setExportFallbackText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [goalEditing, setGoalEditing] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [criteriaDraft, setCriteriaDraft] = useState('');

  const [observedExpanded, setObservedExpanded] = useState(true);
  const [linkingObservedId, setLinkingObservedId] = useState(null);
  const [linkTaskId, setLinkTaskId] = useState('');

  const [creatingTask, setCreatingTask] = useState(false);
  const [newTaskDraft, setNewTaskDraft] = useState({ title: '', priority: 'P1', nextDeliverable: '' });
  const [createTaskError, setCreateTaskError] = useState('');

  const [editingTaskId, setEditingTaskId] = useState(null);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState(null);
  const [taskDraft, setTaskDraft] = useState({ title: '', priority: 'P1', progressEstimate: 0, nextDeliverable: '' });
  const [taskEditError, setTaskEditError] = useState('');

  const [taskFilter, setTaskFilter] = useState('all');
  const [verifiedGroupExpanded, setVerifiedGroupExpanded] = useState(false);
  const [archivedGroupExpanded, setArchivedGroupExpanded] = useState(false);

  const [openCheckId, setOpenCheckId] = useState(null);
  const [confirmDeleteCheckId, setConfirmDeleteCheckId] = useState(null);
  const [openIssueId, setOpenIssueId] = useState(null);
  const [confirmDeleteIssueId, setConfirmDeleteIssueId] = useState(null);

  const rootRef = useRef(null);
  const exportTextareaRef = useRef(null);
  const outputCacheRef = useRef(new Map());
  const latestRevisionRef = useRef(-1);
  const latestWorkspaceRef = useRef('');
  const contextSeqRef = useRef(0);
  const copyResetTimerRef = useRef(null);
  const refreshResetTimerRef = useRef(null);

  const isSurfaceVisible = Boolean(tab?.visible && sidebar?.expanded);
  const surfaceVisibleRef = useRef(isSurfaceVisible);
  surfaceVisibleRef.current = isSurfaceVisible;

  const wasVisibleRef = useRef(
    Boolean(isSurfaceVisible && (typeof document === 'undefined' || !document.hidden))
  );
  const transportControlRef = useRef(null);

  const applyView = useCallback((view) => {
    if (!view) return;
    latestRevisionRef.current = view.revision ?? 0;
    latestWorkspaceRef.current = view.workspacePath || '';
    setProject(view);
    if (view.goal || (view.tasks && view.tasks.length > 0)) {
      setInitStarted(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const view = await callRpc('getState', { sessionId, workspacePath });
      if (view) applyView(view);
      setError('');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    }
  }, [callRpc, sessionId, workspacePath, applyView]);

  const loadWorkspaceContext = useCallback(async () => {
    const seq = ++contextSeqRef.current;
    if (!workspacePath && !sessionId) {
      setWorkspaceContext(null);
      return;
    }
    try {
      const ctxInfo = await callRpc('getWorkspaceContext', { sessionId, workspacePath });
      if (seq === contextSeqRef.current) {
        setWorkspaceContext(ctxInfo || null);
      }
    } catch {
      // Zero-token workspace context is advisory only; keep empty state interactive on failure.
    }
  }, [callRpc, sessionId, workspacePath]);

  useEffect(() => {
    outputCacheRef.current.clear();
    setShowAllSessions(false);
    setNavNotice(null);
    setFixStartedNotice(false);
    setDispatchingFixKey('');
    setTaskDispatchNotice('');
    setDispatchingTaskId('');
    setPickingDispatchTaskId(null);
    setDispatchTargetSessionId('__new__');
    setCreateDispatchPending(false);
    setConfirmDeleteTaskId(null);
    setEditingTaskId(null);
    setTaskEditError('');
    setCreatingTask(false);
    setCreateTaskError('');
    setNewTaskDraft({ title: '', priority: 'P1', nextDeliverable: '' });
    setObservedExpanded(true);
    setLinkingObservedId(null);
    setLinkTaskId('');
    setTaskFilter('all');
    setVerifiedGroupExpanded(false);
    setArchivedGroupExpanded(false);
    setOpenCheckId(null);
    setConfirmDeleteCheckId(null);
    setOpenIssueId(null);
    setConfirmDeleteIssueId(null);
    setQuickInitPending(false);
    setExportFallbackText('');
    setCopySummaryStatus('');
    setRefreshStatus('');
    setRefreshedTime('');
    if (refreshResetTimerRef.current !== null) {
      clearTimeout(refreshResetTimerRef.current);
      refreshResetTimerRef.current = null;
    }
  }, [sessionId, workspacePath]);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
      if (refreshResetTimerRef.current !== null) {
        clearTimeout(refreshResetTimerRef.current);
        refreshResetTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!exportFallbackText) return;
    const el = exportTextareaRef.current;
    if (el && typeof el.focus === 'function') {
      el.focus();
      if (typeof el.select === 'function') el.select();
    }
  }, [exportFallbackText]);

  useEffect(() => {
    latestRevisionRef.current = -1;
    setError('');
    setInitStarted(false);
    setWorkspaceContext(null);
    refresh();
    loadWorkspaceContext();
  }, [refresh, loadWorkspaceContext]);

  // SSE-first live sync with exponential backoff fallback (3s -> 6s -> 12s) and visibility pause (FR-12).
  useEffect(() => {
    let disposed = false;
    let source = null;
    let sseHealthy = false;
    let degraded = false;
    let backoffIndex = 0;
    let pollTimer = null;
    let inFlightPoll = false;

    const canUseSse = Boolean(
      isLiveHttp && (workspacePath || sessionId) && typeof EventSource !== 'undefined'
    );

    const clearPollTimer = () => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const isCurrentlyVisible = () =>
      Boolean(surfaceVisibleRef.current && (typeof document === 'undefined' || !document.hidden));

    const openStateCode = () =>
      typeof EventSource !== 'undefined' && typeof EventSource.OPEN === 'number'
        ? EventSource.OPEN
        : 1;

    const closedStateCode = () =>
      typeof EventSource !== 'undefined' && typeof EventSource.CLOSED === 'number'
        ? EventSource.CLOSED
        : 2;

    const markSseHealthy = () => {
      if (disposed) return;
      sseHealthy = true;
      degraded = false;
      backoffIndex = 0;
      clearPollTimer();
      setSseDegraded(false);
      setError((prev) => (prev ? '' : prev));
    };

    const runSinglePoll = async () => {
      if (disposed || inFlightPoll) return false;
      inFlightPoll = true;
      try {
        const next = await callRpc('getState', { sessionId, workspacePath });
        if (disposed) return false;
        setError((prev) => (prev ? '' : prev));
        if (
          next &&
          (next.revision !== latestRevisionRef.current ||
            next.workspacePath !== latestWorkspaceRef.current)
        ) {
          applyView(next);
        }
        return true;
      } catch (cause) {
        if (!disposed) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        return false;
      } finally {
        inFlightPoll = false;
      }
    };

    const openEventSource = () => {
      if (disposed || !canUseSse) return;
      if (source) {
        try {
          source.close();
        } catch {
          // Ignore close errors.
        }
        source = null;
      }

      const qs = new URLSearchParams({
        sessionId: sessionId || '',
        workspacePath: workspacePath || '',
      });
      const sseUrl = `${resolveApiUrl(SSE_RELATIVE_PATH)}?${qs.toString()}`;
      const es = new EventSource(sseUrl);
      source = es;

      es.addEventListener('open', () => {
        if (disposed || source !== es) return;
        markSseHealthy();
      });

      es.addEventListener('state', (event) => {
        if (disposed || source !== es) return;
        markSseHealthy();
        try {
          const next = JSON.parse(event.data);
          applyView(next);
          setError('');
        } catch {
          // Ignore malformed SSE payload.
        }
      });

      es.addEventListener('error', () => {
        if (disposed || source !== es) return;
        if (es.readyState === openStateCode()) {
          // Server-emitted error event on an otherwise open SSE connection; keep stream healthy.
          return;
        }
        enterDegradedMode();
      });
    };

    const scheduleFallbackPoll = () => {
      clearPollTimer();
      if (disposed || sseHealthy || !degraded || !isCurrentlyVisible()) return;
      const delay = POLL_BACKOFF_STEPS[Math.min(backoffIndex, POLL_BACKOFF_STEPS.length - 1)];
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        if (disposed || sseHealthy || !degraded || !isCurrentlyVisible()) return;
        const ok = await runSinglePoll();
        if (disposed || sseHealthy || !degraded) return;
        if (ok && canUseSse && (!source || source.readyState === closedStateCode())) {
          // Server responded over RPC while EventSource was permanently CLOSED; re-establish SSE.
          openEventSource();
        }
        if (disposed || sseHealthy || !degraded || !isCurrentlyVisible()) return;
        backoffIndex = Math.min(backoffIndex + 1, POLL_BACKOFF_STEPS.length - 1);
        scheduleFallbackPoll();
      }, delay);
    };

    const enterDegradedMode = () => {
      if (disposed) return;
      sseHealthy = false;
      if (!degraded) {
        degraded = true;
        backoffIndex = 0;
      }
      setSseDegraded(canUseSse);
      if (isCurrentlyVisible() && pollTimer === null) {
        scheduleFallbackPoll();
      }
    };

    const pausePolling = () => {
      clearPollTimer();
    };

    const resumeAfterVisible = async () => {
      if (disposed || !isCurrentlyVisible()) return;
      clearPollTimer();
      const ok = await runSinglePoll();
      if (disposed || !isCurrentlyVisible()) return;
      if (!sseHealthy && degraded) {
        if (ok && canUseSse && (!source || source.readyState === closedStateCode())) {
          openEventSource();
        }
        if (!sseHealthy && degraded && isCurrentlyVisible()) {
          scheduleFallbackPoll();
        }
      }
    };

    const reconnectIfDegraded = () => {
      if (disposed || !canUseSse) return;
      if (!sseHealthy || !source || source.readyState !== openStateCode()) {
        openEventSource();
      }
    };

    transportControlRef.current = { pausePolling, resumeAfterVisible, reconnectIfDegraded };
    setSseDegraded(false);

    if (canUseSse) {
      openEventSource();
    } else if (workspacePath || sessionId) {
      enterDegradedMode();
    }

    return () => {
      disposed = true;
      clearPollTimer();
      if (transportControlRef.current?.pausePolling === pausePolling) {
        transportControlRef.current = null;
      }
      if (source) {
        try {
          source.close();
        } catch {
          // Ignore close errors.
        }
        source = null;
      }
    };
  }, [isLiveHttp, sessionId, workspacePath, callRpc, applyView]);

  // Coordinate document.visibilitychange + sidebar/tab visibility transitions (FR-12).
  useEffect(() => {
    const syncVisibility = () => {
      const nowVisible = Boolean(
        surfaceVisibleRef.current && (typeof document === 'undefined' || !document.hidden)
      );
      if (nowVisible === wasVisibleRef.current) return;
      wasVisibleRef.current = nowVisible;
      const controller = transportControlRef.current;
      if (!controller) return;
      if (!nowVisible) {
        controller.pausePolling();
      } else {
        void controller.resumeAfterVisible();
      }
    };

    syncVisibility();

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', syncVisibility);
      return () => document.removeEventListener('visibilitychange', syncVisibility);
    }
    return undefined;
  }, [isSurfaceVisible]);

  useEffect(() => {
    if (
      !tab.visible ||
      !sidebar.expanded ||
      sidebar.fullscreen ||
      panel.isFloating ||
      panel.isSoleDockedPane === false
    ) {
      return;
    }
    return requestWidth(420);
  }, [
    tab.visible,
    sidebar.expanded,
    sidebar.fullscreen,
    panel.isFloating,
    panel.isSoleDockedPane,
    requestWidth,
  ]);

  const runMutation = useCallback(async (endpoint, payload, onSuccess) => {
    setBusy(true);
    try {
      const next = await callRpc(endpoint, { sessionId, workspacePath, ...payload });
      if (next) applyView(next);
      setError('');
      onSuccess?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [callRpc, sessionId, workspacePath, applyView]);

  const openGoalEditor = () => {
    setGoalDraft(project.goal || '');
    setCriteriaDraft((project.acceptanceCriteria || []).join('\n'));
    setGoalEditing(true);
  };

  const saveGoal = () =>
    runMutation(
      'updateGoal',
      { goal: goalDraft, acceptanceCriteria: criteriaDraft },
      () => setGoalEditing(false)
    );

  const restoreGoal = () => runMutation('restoreGoal', {});

  const runQuickInit = useCallback(async () => {
    setBusy(true);
    setQuickInitPending(true);
    try {
      const res = await callRpc('quickInit', { sessionId, workspacePath });
      setError('');
      setInitStarted(true);
      if (res?.sessionId) {
        openSession(res.sessionId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setQuickInitPending(false);
      setBusy(false);
    }
  }, [callRpc, sessionId, workspacePath, openSession]);

  const runFixSession = useCallback(
    async ({ checkId = '', issueId = '' }) => {
      const targetKey = issueId ? `issue:${issueId}` : (checkId ? `check:${checkId}` : '');
      if (!targetKey || busy) return;
      setBusy(true);
      setDispatchingFixKey(targetKey);
      setFixStartedNotice(false);
      try {
        const res = await callRpc('dispatchFixSession', {
          sessionId,
          workspacePath,
          ...(checkId ? { checkId } : {}),
          ...(issueId ? { issueId } : {}),
        });
        setError('');
        setNavNotice(null);
        setFixStartedNotice(true);
        if (res?.sessionId) {
          openSession(res.sessionId);
        }
      } catch (cause) {
        setFixStartedNotice(false);
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setDispatchingFixKey('');
        setBusy(false);
      }
    },
    [busy, callRpc, sessionId, workspacePath, openSession]
  );

  const runTaskSession = useCallback(
    async (taskId, targetSessionId = '__new__') => {
      if (!taskId || busy) return;
      const cleanTarget = typeof targetSessionId === 'string' && targetSessionId.trim()
        ? targetSessionId.trim()
        : '__new__';
      setBusy(true);
      setDispatchingTaskId(taskId);
      setTaskDispatchNotice('');
      setFixStartedNotice(false);
      try {
        const res = await callRpc('dispatchTaskSession', {
          sessionId,
          workspacePath,
          taskId,
          ...(cleanTarget !== '__new__' ? { targetSessionId: cleanTarget } : {}),
        });
        if (res?.view) applyView(res.view);
        setError('');
        setNavNotice(null);
        setPickingDispatchTaskId(null);
        setDispatchTargetSessionId('__new__');
        if (res?.reused && res?.sessionId === sessionId) {
          setTaskDispatchNotice('current');
        } else if (res?.reused) {
          setTaskDispatchNotice('existing');
          if (res?.sessionId) openSession(res.sessionId);
        } else {
          setTaskDispatchNotice('new');
          if (res?.sessionId) openSession(res.sessionId);
        }
      } catch (cause) {
        setTaskDispatchNotice('');
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setDispatchingTaskId('');
        setBusy(false);
      }
    },
    [busy, callRpc, sessionId, workspacePath, applyView, openSession]
  );

  const handleManualRefresh = useCallback(async () => {
    if (busy || refreshStatus === 'loading') return;
    if (refreshResetTimerRef.current !== null) {
      clearTimeout(refreshResetTimerRef.current);
      refreshResetTimerRef.current = null;
    }
    setNavNotice(null);
    setFixStartedNotice(false);
    setTaskDispatchNotice('');
    setCopySummaryStatus('');
    outputCacheRef.current.clear();
    setRefreshStatus('loading');
    const [ok] = await Promise.all([refresh(), loadWorkspaceContext()]);
    transportControlRef.current?.reconnectIfDegraded?.();
    if (ok) {
      const nowTime = new Date().toLocaleTimeString(locale === 'en' ? 'en-US' : 'zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      setRefreshedTime(nowTime);
      setRefreshStatus('done');
      refreshResetTimerRef.current = setTimeout(() => {
        setRefreshStatus('');
        refreshResetTimerRef.current = null;
      }, COPY_FEEDBACK_MS);
    } else {
      setRefreshStatus('');
    }
  }, [busy, refreshStatus, refresh, loadWorkspaceContext, locale]);

  const handleCopySummary = useCallback(async () => {
    const markdown = SLATE_EXPORT.formatDeliveryMarkdown(project, locale);
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = null;
    }
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(markdown);
        setExportFallbackText('');
        setCopySummaryStatus('copied');
        copyResetTimerRef.current = setTimeout(() => {
          copyResetTimerRef.current = null;
          setCopySummaryStatus('');
        }, COPY_FEEDBACK_MS);
        return;
      }
    } catch {
      // Fall through to controlled read-only textarea fallback.
    }
    setCopySummaryStatus('');
    setExportFallbackText(markdown);
  }, [project, locale]);

  const resolveSessionTarget = useCallback(
    (preferredId, fallbackIds = []) => {
      const seen = new Set();
      const candidates = [];
      for (const raw of [preferredId, ...(Array.isArray(fallbackIds) ? fallbackIds : [])]) {
        const id = typeof raw === 'string' ? raw.trim() : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        candidates.push(id);
      }
      if (candidates.length === 0) {
        return { status: 'unlinked', sessionId: '', label: '' };
      }
      if (!hasLiveSessions) {
        return {
          status: 'unknown',
          sessionId: candidates[0],
          label: formatSessionLabel(candidates[0]),
        };
      }
      for (const id of candidates) {
        if (sessionsById[id] && !archivedSessionSet.has(id)) {
          return {
            status: 'openable',
            sessionId: id,
            label: formatSessionLabel(id),
          };
        }
      }
      const primary = candidates[0];
      return {
        status: archivedSessionSet.has(primary) ? 'archived' : 'missing',
        sessionId: primary,
        label: formatSessionLabel(primary),
      };
    },
    [hasLiveSessions, sessionsById, archivedSessionSet]
  );

  const safeOpenSession = useCallback(
    (preferredId, { fallbackIds = [], label = '', allowDeleteHint = false } = {}) => {
      const target = resolveSessionTarget(preferredId, fallbackIds);
      if (target.status === 'openable' || target.status === 'unknown') {
        setNavNotice(null);
        if (!target.sessionId || target.sessionId === sessionId) {
          return;
        }
        openSession(target.sessionId);
        return;
      }
      if (target.status === 'unlinked') {
        setNavNotice({ kind: 'unlinked' });
        return;
      }
      setNavNotice({
        kind: 'unavailable',
        label: label || target.label || '',
        status: target.status,
        allowDeleteHint,
      });
    },
    [resolveSessionTarget, sessionId, openSession]
  );

  const navNoticeText = useMemo(() => {
    if (!navNotice) return '';
    if (navNotice.kind === 'unlinked') {
      return t('task.noSessionNotice');
    }
    const reason =
      navNotice.status === 'archived'
        ? t('session.reasonArchived')
        : t('session.reasonMissing');
    const displayLabel = navNotice.label || t('session.fallbackLabel');
    return navNotice.allowDeleteHint
      ? t('nav.sessionUnavailableWithDelete', { label: displayLabel, reason })
      : t('nav.sessionUnavailable', { label: displayLabel, reason });
  }, [navNotice, t]);

  const startTaskEdit = (task) => {
    setConfirmDeleteTaskId(null);
    setPickingDispatchTaskId(null);
    setCreatingTask(false);
    setTaskEditError('');
    setEditingTaskId(task.id);
    setTaskDraft({
      title: task.title || '',
      priority: task.priority,
      progressEstimate: task.progressEstimate,
      nextDeliverable: task.nextDeliverable || '',
    });
  };

  const saveTask = () => {
    const cleanTitle = String(taskDraft.title || '').trim();
    if (!cleanTitle) {
      setTaskEditError(t('tasks.titleRequired'));
      return;
    }
    setTaskEditError('');
    return runMutation(
      'updateTask',
      {
        taskId: editingTaskId,
        title: cleanTitle,
        priority: taskDraft.priority,
        progressEstimate: taskDraft.progressEstimate,
        nextDeliverable: taskDraft.nextDeliverable,
      },
      () => {
        setEditingTaskId(null);
        setTaskEditError('');
      }
    );
  };

  const submitCreateTask = async ({ dispatchAfter = false } = {}) => {
    const cleanTitle = String(newTaskDraft.title || '').trim();
    if (!cleanTitle) {
      setCreateTaskError(t('tasks.titleRequired'));
      return;
    }
    setCreateTaskError('');
    if (!dispatchAfter) {
      return runMutation(
        'createTask',
        {
          title: cleanTitle,
          priority: newTaskDraft.priority,
          nextDeliverable: newTaskDraft.nextDeliverable,
        },
        () => {
          setCreatingTask(false);
          setCreateTaskError('');
          setNewTaskDraft({ title: '', priority: 'P1', nextDeliverable: '' });
        }
      );
    }

    const prevIds = new Set((project.tasks || []).map((tk) => tk.id));
    setBusy(true);
    setCreateDispatchPending(true);
    setTaskDispatchNotice('');
    setFixStartedNotice(false);
    try {
      const createdView = await callRpc('createTask', {
        sessionId,
        workspacePath,
        title: cleanTitle,
        priority: newTaskDraft.priority,
        nextDeliverable: newTaskDraft.nextDeliverable,
      });
      if (createdView) applyView(createdView);
      setCreatingTask(false);
      setCreateTaskError('');
      setNewTaskDraft({ title: '', priority: 'P1', nextDeliverable: '' });

      const newTask = (createdView?.tasks || []).find((tk) => !prevIds.has(tk.id));
      if (newTask?.id) {
        const res = await callRpc('dispatchTaskSession', {
          sessionId,
          workspacePath,
          taskId: newTask.id,
        });
        if (res?.view) applyView(res.view);
        setError('');
        setNavNotice(null);
        setTaskDispatchNotice('new');
        if (res?.sessionId) {
          openSession(res.sessionId);
        }
      }
    } catch (cause) {
      setTaskDispatchNotice('');
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCreateDispatchPending(false);
      setBusy(false);
    }
  };

  const focusPriorityTarget = (item) => {
    if (!item) return;
    if (item.kind === 'issue') {
      setOpenIssueId(item.id);
      setTimeout(() => {
        rootRef.current?.querySelector(`[data-issue-id="${escapeSelectorValue(item.id)}"]`)?.scrollIntoView({ block: 'center' });
      }, 0);
      return;
    }
    if (item.kind === 'check') {
      setOpenCheckId(item.id);
      setTimeout(() => {
        rootRef.current?.querySelector(`[data-check-id="${escapeSelectorValue(item.id)}"]`)?.scrollIntoView({ block: 'center' });
      }, 0);
    }
  };

  const tasks = project.tasks || [];
  const activeTasks = useMemo(() => {
    if (Array.isArray(project.activeTasks)) return project.activeTasks;
    return tasks.filter((tk) => !tk.archived);
  }, [project.activeTasks, tasks]);
  const archivedTasks = useMemo(() => {
    if (Array.isArray(project.archivedTasks)) return project.archivedTasks;
    return tasks.filter((tk) => Boolean(tk.archived));
  }, [project.archivedTasks, tasks]);
  const unverifiedActiveTasks = useMemo(
    () => activeTasks.filter((tk) => !tk.verified),
    [activeTasks]
  );
  const verifiedActiveTasks = useMemo(
    () => activeTasks.filter((tk) => Boolean(tk.verified)),
    [activeTasks]
  );
  const orderedActiveTasks = useMemo(
    () => [...unverifiedActiveTasks, ...verifiedActiveTasks],
    [unverifiedActiveTasks, verifiedActiveTasks]
  );
  const observedExecutions = useMemo(
    () => (project.observedExecutions || []).filter((obs) => obs && !obs.dismissed),
    [project.observedExecutions]
  );
  const checks = project.checks || [];
  const issues = project.issues || [];
  const summary = project.summary || EMPTY_VIEW.summary;

  const canDispatchFix = Boolean(isLiveHttp && workspaceContext?.canQuickInit !== false);
  const dispatchableSessions = useMemo(() => {
    const normalizePath = (p) => {
      if (typeof p !== 'string') return '';
      const trimmed = p.replace(/\\/g, '/').replace(/\/+$/, '');
      const normalizedDrive = trimmed.replace(/^([A-Z]):(?=\/|$)/, (_, d) => `${d.toLowerCase()}:`);
      return normalizedDrive || (p ? '/' : '');
    };
    const parseTs = (raw) => {
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
      if (typeof raw === 'string' && raw) return Date.parse(raw) || 0;
      return 0;
    };

    const result = [];
    const seen = new Set();
    if (sessionId && !archivedSessionSet.has(sessionId)) {
      const curSummary = sessionsById?.[sessionId];
      const curLabel = formatSessionLabel(sessionId);
      const curTitle = String(
        curSummary?.displayTitle ||
          curSummary?.projections?.values?.title ||
          curSummary?.title ||
          ''
      ).trim();
      seen.add(sessionId);
      result.push({
        id: sessionId,
        label: curLabel,
        title: curTitle || curLabel,
        isCurrent: true,
        ts: Number.MAX_SAFE_INTEGER,
      });
    }

    const others = [];
    const addCandidate = (id, title, label, ts) => {
      if (typeof id !== 'string' || !id || seen.has(id) || archivedSessionSet.has(id)) return;
      const liveSummary = sessionsById?.[id];
      if (liveSummary && (liveSummary.blank === true || liveSummary.origin === 'subagent')) return;
      seen.add(id);
      const resolvedLabel = label || formatSessionLabel(id);
      const liveTitle = String(
        liveSummary?.displayTitle ||
          liveSummary?.projections?.values?.title ||
          liveSummary?.title ||
          ''
      ).trim();
      others.push({
        id,
        label: resolvedLabel,
        title: liveTitle || String(title || '').trim() || resolvedLabel,
        isCurrent: false,
        ts: ts || parseTs(liveSummary?.updatedAt ?? liveSummary?.lastActiveAt ?? liveSummary?.createdAt),
      });
    };

    // 1. Live workspace sessions (matched via workspaceItems)
    for (const item of liveSessionSnapshot?.recentSessions || []) {
      addCandidate(item?.id, item?.title, item?.label, item?.ts);
    }

    // 2. Direct sessionsById scan matching normalized workspacePath (catches sessions not yet in workspaceItems)
    const targetPath = normalizePath(workspacePath);
    if (targetPath && sessionsById && typeof sessionsById === 'object') {
      for (const [id, summary] of Object.entries(sessionsById)) {
        if (!summary || summary.blank === true || summary.origin === 'subagent') continue;
        if (normalizePath(summary.cwd) !== targetPath) continue;
        addCandidate(
          id,
          summary.displayTitle || summary.projections?.values?.title || summary.title || '',
          formatSessionLabel(id),
          parseTs(summary.updatedAt ?? summary.lastActiveAt ?? summary.createdAt)
        );
      }
    }

    // 3. Host workspaceContext fallback (workspaceRegistry + session/list)
    for (const item of workspaceContext?.recentSessions || []) {
      addCandidate(item?.id, item?.title, item?.label, parseTs(item?.updatedAt));
    }

    others.sort((a, b) => b.ts - a.ts);
    return [...result, ...others];
  }, [sessionId, workspacePath, archivedSessionSet, sessionsById, liveSessionSnapshot, workspaceContext]);
  const showTaskFilter = activeTasks.length > 5;
  const effectiveTaskFilter = showTaskFilter ? taskFilter : 'all';
  const shouldCollapseVerified = effectiveTaskFilter === 'all' && verifiedActiveTasks.length >= 3;

  const hasProjectContent = Boolean(
    (typeof project.goal === 'string' && project.goal.trim()) ||
    (project.acceptanceCriteria && project.acceptanceCriteria.length > 0) ||
    tasks.length > 0 ||
    checks.length > 0 ||
    issues.length > 0
  );

  const updatedText = useMemo(() => {
    if (!project.updatedAt) return t('header.waitingForReport');
    const time = new Date(project.updatedAt).toLocaleTimeString(
      locale === 'en' ? 'en-US' : 'zh-CN',
      {
        hour: '2-digit',
        minute: '2-digit',
      }
    );
    return t('header.updatedAt', { time });
  }, [project.updatedAt, locale, t]);

  const goalEditor = h('div', {
    className: 'sl-editor sl-goal-editor',
    onKeyDown: (e) => {
      if (e.key === 'Escape') setGoalEditing(false);
    },
  },
    h('div', { className: 'sl-editor-head' }, h('span', null, t('goal.editorTitle'))),
    h('label', { className: 'sl-field' },
      t('goal.label'),
      h('textarea', {
        rows: 3,
        value: goalDraft,
        placeholder: t('goal.placeholder'),
        onChange: (e) => setGoalDraft(e.target.value),
      })
    ),
    h('label', { className: 'sl-field' },
      t('goal.criteriaLabel'),
      h('textarea', {
        rows: 3,
        value: criteriaDraft,
        placeholder: t('goal.criteriaPlaceholder'),
        onChange: (e) => setCriteriaDraft(e.target.value),
      })
    ),
    h('div', { className: 'sl-editor-note' }, t('goal.editorNote')),
    h('div', { className: 'sl-editor-actions' },
      h('button', { type: 'button', className: 'sl-btn', disabled: busy, onClick: () => setGoalEditing(false) }, t('common.cancel')),
      h('button', { type: 'button', className: 'sl-btn-primary', disabled: busy, onClick: saveGoal }, t('goal.save'))
    )
  );

  const renderTask = (task) => {
    const isArchived = Boolean(task.archived);
    const isEditing = !isArchived && editingTaskId === task.id;
    const isConfirmingDelete = confirmDeleteTaskId === task.id;
    const isPickingDispatch = !isArchived && !task.verified && pickingDispatchTaskId === task.id;
    const effectiveDispatchTarget =
      dispatchTargetSessionId === '__new__' ||
      dispatchableSessions.some((s) => s.id === dispatchTargetSessionId)
        ? dispatchTargetSessionId
        : '__new__';
    const taskRunning = isTaskRunning(task);
    const fallbackSessionIds = [...(task.sessionIds || [])].reverse();
    const taskNav = resolveSessionTarget(task.primarySessionId, fallbackSessionIds);
    const isSessionUnlinked = taskNav.status === 'unlinked';
    const isSessionUnavailable = taskNav.status === 'missing' || taskNav.status === 'archived';
    const statusLabel = workStatusText(task, t);
    const statusClass = task.verified
      ? 'sl-status-verified'
      : task.hasFailedCheck
        ? 'sl-status-danger'
        : (task.workStatus === 'blocked' || task.workStatus === 'done')
          ? 'sl-status-warn'
          : '';
    const sessionLabelsText = (task.sessionLabels || []).map((s) => s.label).join(' ') || task.primaryLabel;

    return h('article', {
      key: task.id,
      className: `sl-task ${taskStateClass(task)} ${isArchived ? 'is-archived' : ''}`.trim(),
      'data-task-id': task.id,
      'data-task-archived': isArchived ? 'true' : undefined,
      'data-task-running': taskRunning ? 'true' : undefined,
    },
      h('div', { className: 'sl-task-head' },
        h('div', { className: 'sl-task-head-main' },
          h('button', {
            type: 'button',
            className: `sl-task-title ${isSessionUnavailable || isSessionUnlinked ? 'is-unavailable' : ''}`,
            title: isSessionUnlinked
              ? t('task.noSessionTitle')
              : isSessionUnavailable
                ? t('task.sessionUnavailableTitle', {
                    label: task.primaryLabel,
                    reason:
                      taskNav.status === 'archived'
                        ? t('session.reasonArchived')
                        : t('session.reasonMissing'),
                  })
                : t('task.openSessionTitle', { label: taskNav.label || task.primaryLabel }),
            onClick: () =>
              safeOpenSession(task.primarySessionId, {
                fallbackIds: fallbackSessionIds,
                label: task.primaryLabel,
                allowDeleteHint: true,
              }),
          }, task.title),
          h('div', { className: 'sl-task-meta', title: (task.sessionIds || []).join(', ') },
            h('span', null, task.priority),
            sessionLabelsText
              ? [
                  h('span', { key: 'sep-ses' }, '·'),
                  h('span', { key: 'txt-ses' }, sessionLabelsText),
                ]
              : isSessionUnlinked
                ? [
                    h('span', { key: 'sep-manual' }, '·'),
                    h(
                      'span',
                      { key: 'txt-manual', className: 'sl-task-badge' },
                      task.origin === 'manual' ? t('task.manualBadge') : t('task.noSessionTitle')
                    ),
                  ]
                : null,
            h('span', null, '·'),
            h('span', { className: statusClass }, statusLabel),
            taskRunning
              ? [
                  h('span', { key: 'sep-run' }, '·'),
                  h(
                    'span',
                    { key: 'txt-run', className: 'sl-running-badge' },
                    h('span', { className: 'sl-running-dot', 'aria-hidden': 'true' }),
                    h('span', null, t('task.running'))
                  ),
                ]
              : null,
            isArchived
              ? [
                  h('span', { key: 'sep-arch' }, '·'),
                  h('span', { key: 'txt-arch', className: 'sl-task-badge' }, t('task.archivedBadge')),
                ]
              : null,
            isSessionUnavailable
              ? [
                  h('span', { key: 'sep-unavail' }, '·'),
                  h(
                    'span',
                    { key: 'txt-unavail', className: 'sl-session-missing' },
                    taskNav.status === 'archived'
                      ? t('session.badgeArchived')
                      : t('session.badgeDeleted')
                  ),
                ]
              : null,
            task.hasManualOverride
              ? h('span', { className: 'sl-override-chip' }, `· ${t('common.manualOverride')}`)
              : null
          )
        ),
        h('strong', { className: 'sl-task-pct' }, `${task.progressEstimate}%`)
      ),
      h('div', { className: 'sl-deliverable' },
        h('span', { className: 'sl-deliverable-label' }, t('task.nextDeliverableShort')),
        task.nextDeliverable || t('common.tbd')
      ),
      h('div', { className: 'sl-track', 'aria-hidden': 'true' },
        h('span', { className: 'sl-track-fill', style: { width: `${task.progressEstimate}%` } })
      ),
      h('div', { className: 'sl-task-actions' },
        !isArchived && !task.verified && canDispatchFix
          ? h('button', {
              type: 'button',
              className: 'sl-text-btn sl-dispatch-task-btn',
              disabled: busy,
              'aria-expanded': isPickingDispatch,
              'data-dispatch-task': task.id,
              onClick: () => {
                if (isPickingDispatch) {
                  setPickingDispatchTaskId(null);
                  setDispatchTargetSessionId('__new__');
                } else {
                  setEditingTaskId(null);
                  setConfirmDeleteTaskId(null);
                  setPickingDispatchTaskId(task.id);
                  setDispatchTargetSessionId('__new__');
                  void loadWorkspaceContext();
                }
              },
            }, dispatchingTaskId === task.id ? t('task.action.dispatching') : t('task.action.dispatch'))
          : null,
        !isArchived
          ? h('button', {
              type: 'button',
              className: 'sl-text-btn',
              disabled: busy,
              onClick: () => startTaskEdit(task),
            }, t('task.action.edit'))
          : null,
        !isArchived && task.hasManualOverride ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('restoreTask', { taskId: task.id }),
        }, t('common.restoreSessionReport')) : null,
        !isArchived && task.workStatus !== 'done' ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('completeTask', { taskId: task.id }),
        }, t('task.action.complete')) : null,
        !isArchived && !task.verified ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('verifyTask', { taskId: task.id }),
        }, t('task.action.verify')) : null,
        !isArchived && task.verified ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () =>
            runMutation('archiveTask', { taskId: task.id, archived: true }, () => {
              if (editingTaskId === task.id) setEditingTaskId(null);
              if (confirmDeleteTaskId === task.id) setConfirmDeleteTaskId(null);
            }),
        }, t('task.action.archive')) : null,
        isArchived ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('archiveTask', { taskId: task.id, archived: false }),
        }, t('task.action.unarchive')) : null,
        isConfirmingDelete
          ? h('span', { className: 'sl-delete-confirm' },
              h('button', {
                type: 'button',
                className: 'sl-text-btn is-danger',
                disabled: busy,
                onClick: () =>
                  runMutation('deleteTask', { taskId: task.id }, () => {
                    setConfirmDeleteTaskId(null);
                    setNavNotice(null);
                    if (editingTaskId === task.id) setEditingTaskId(null);
                  }),
              }, t('task.action.confirmDelete')),
              h('button', {
                type: 'button',
                className: 'sl-text-btn',
                disabled: busy,
                onClick: () => setConfirmDeleteTaskId(null),
              }, t('common.cancel'))
            )
          : h('button', {
              type: 'button',
              className: 'sl-text-btn',
              disabled: busy,
              onClick: () => {
                setEditingTaskId(null);
                setConfirmDeleteTaskId(task.id);
              },
            }, t('task.action.delete'))
      ),
      isPickingDispatch ? h('div', {
        className: 'sl-dispatch-box',
        'data-dispatch-picker': task.id,
        onKeyDown: (e) => {
          if (e.key === 'Escape') {
            setPickingDispatchTaskId(null);
            setDispatchTargetSessionId('__new__');
          }
        },
      },
        h('span', { className: 'sl-dispatch-label' }, t('task.dispatch.targetLabel')),
        h('select', {
          className: 'sl-observed-link-select',
          'aria-label': t('task.dispatch.targetLabel'),
          value: effectiveDispatchTarget,
          disabled: busy,
          onChange: (e) => setDispatchTargetSessionId(e.target.value),
        },
          h('option', { value: '__new__' }, t('task.dispatch.newSession')),
          dispatchableSessions.map((ses) => {
            const labelText = ses.isCurrent
              ? t('task.dispatch.currentSession', { title: ses.title })
              : `${ses.title} (${ses.label})`;
            return h('option', { key: ses.id, value: ses.id }, labelText);
          })
        ),
        h('div', { className: 'sl-observed-link-btns' },
          h('button', {
            type: 'button',
            className: 'sl-btn sl-btn-compact',
            disabled: busy,
            onClick: () => {
              setPickingDispatchTaskId(null);
              setDispatchTargetSessionId('__new__');
            },
          }, t('common.cancel')),
          h('button', {
            type: 'button',
            className: 'sl-btn-primary sl-btn-compact',
            disabled: busy,
            'data-dispatch-confirm': task.id,
            onClick: () => runTaskSession(task.id, effectiveDispatchTarget),
          }, dispatchingTaskId === task.id ? t('task.action.dispatching') : t('task.dispatch.confirm'))
        )
      ) : null,
      isEditing ? h('div', {
        className: 'sl-editor',
        onKeyDown: (e) => {
          if (e.key === 'Escape') {
            setEditingTaskId(null);
            setTaskEditError('');
          }
        },
      },
        h('div', { className: 'sl-editor-head' },
          h('span', null, t('task.editorTitle')),
          h('strong', null, `${taskDraft.progressEstimate}%`)
        ),
        h('label', { className: 'sl-field' },
          t('task.field.title'),
          h('input', {
            type: 'text',
            'aria-label': t('task.field.title'),
            placeholder: t('task.field.titlePlaceholder'),
            value: taskDraft.title,
            onChange: (e) => {
              setTaskDraft({ ...taskDraft, title: e.target.value });
              if (taskEditError) setTaskEditError('');
            },
            onKeyDown: (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                saveTask();
              }
            },
          })
        ),
        h('label', { className: 'sl-field' },
          t('task.field.progressEstimate'),
          h('input', {
            type: 'range',
            min: 0,
            max: 100,
            'aria-label': t('task.field.progressEstimate'),
            value: taskDraft.progressEstimate,
            onChange: (e) => setTaskDraft({ ...taskDraft, progressEstimate: Number(e.target.value) }),
          })
        ),
        h('div', { className: 'sl-field-grid' },
          h('label', { className: 'sl-field' },
            t('task.field.priority'),
            h('select', {
              'aria-label': t('task.field.priority'),
              value: taskDraft.priority,
              onChange: (e) => setTaskDraft({ ...taskDraft, priority: e.target.value }),
            },
              h('option', { value: 'P0' }, 'P0'),
              h('option', { value: 'P1' }, 'P1'),
              h('option', { value: 'P2' }, 'P2')
            )
          ),
          h('label', { className: 'sl-field' },
            t('task.field.nextDeliverable'),
            h('input', {
              type: 'text',
              'aria-label': t('task.field.nextDeliverable'),
              placeholder: t('task.field.nextDeliverablePlaceholder'),
              value: taskDraft.nextDeliverable,
              onChange: (e) => setTaskDraft({ ...taskDraft, nextDeliverable: e.target.value }),
              onKeyDown: (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveTask();
                }
              },
            })
          )
        ),
        taskEditError
          ? h('div', { className: 'sl-editor-note is-error', role: 'alert' }, taskEditError)
          : null,
        h('div', { className: 'sl-editor-note' }, t('task.editorNote')),
        h('div', { className: 'sl-editor-actions' },
          h('button', {
            type: 'button',
            className: 'sl-btn',
            disabled: busy,
            onClick: () => {
              setEditingTaskId(null);
              setTaskEditError('');
            },
          }, t('common.cancel')),
          h('button', { type: 'button', className: 'sl-btn-primary', disabled: busy, onClick: saveTask }, t('task.save'))
        )
      ) : null
    );
  };

  return h('div', { className: 'sl-root', ref: rootRef, 'data-slate-workspace': project.workspacePath || workspacePath, 'data-slate-locale': locale },
    h('header', { className: 'sl-mast' },
      h('h2', { className: 'sl-mast-title' }, t('app.title')),
      h('span', { className: 'sl-workspace-tag', title: project.workspacePath || workspacePath },
        workspaceDisplayName(project.workspacePath || workspacePath, t)
      ),
      h('div', { className: 'sl-mast-actions' },
        hasProjectContent
          ? h('button', {
              type: 'button',
              className: 'sl-text-btn',
              title: t('header.copySummaryTitle'),
              onClick: handleCopySummary,
            }, copySummaryStatus === 'copied' ? t('output.copied') : t('header.copySummary'))
          : null,
        h('button', {
          type: 'button',
          className: 'sl-text-btn sl-refresh',
          disabled: busy || refreshStatus === 'loading',
          'aria-busy': refreshStatus === 'loading' ? 'true' : undefined,
          onClick: handleManualRefresh,
        }, refreshStatus === 'loading'
          ? t('header.refreshing')
          : refreshStatus === 'done'
            ? t('header.refreshed')
            : t('header.refresh')),
        h('button', {
          type: 'button',
          className: 'sl-locale-btn',
          'aria-label': t('header.localeToggleLabel'),
          title: t('header.localeToggleLabel'),
          onClick: () => toggleLocale?.(),
        }, t('header.localeToggle'))
      )
    ),
    error
      ? h('div', { className: 'sl-notice is-error', role: 'alert' }, error)
      : navNoticeText
        ? h('div', { className: 'sl-notice is-warn', role: 'status' },
            h('span', null, navNoticeText),
            h('button', {
              type: 'button',
              className: 'sl-text-btn sl-notice-dismiss',
              onClick: () => setNavNotice(null),
            }, t('common.dismiss'))
          )
        : fixStartedNotice
          ? h('div', { className: 'sl-notice is-confirm', role: 'status' }, t('fix.started'))
          : taskDispatchNotice
            ? h(
                'div',
                { className: 'sl-notice is-confirm', role: 'status' },
                taskDispatchNotice === 'current'
                  ? t('task.dispatchSentCurrent')
                  : taskDispatchNotice === 'existing'
                    ? t('task.dispatchSentExisting')
                    : t('task.dispatchStarted')
              )
            : copySummaryStatus === 'copied'
            ? h('div', { className: 'sl-notice is-confirm', role: 'status' }, t('header.copiedSummary'))
            : refreshStatus === 'done'
              ? h('div', { className: 'sl-notice is-confirm', role: 'status' }, t('header.refreshedNotice', { time: refreshedTime }))
              : sseDegraded
                ? h('div', { className: 'sl-notice is-warn', role: 'status' }, t('header.reconnecting'))
                : h('div', { className: 'sl-notice' }, updatedText),

    exportFallbackText
      ? h('div', { className: 'sl-export-panel' },
          h('div', { className: 'sl-export-panel-head' },
            h('span', null, t('header.copyFallbackTitle')),
            h('button', {
              type: 'button',
              className: 'sl-text-btn sl-notice-dismiss',
              onClick: () => setExportFallbackText(''),
            }, t('common.close'))
          ),
          h('textarea', {
            ref: exportTextareaRef,
            className: 'sl-export-fallback',
            readOnly: true,
            rows: 8,
            'aria-label': t('export.title'),
            value: exportFallbackText,
            onFocus: (e) => e.target.select(),
            onKeyDown: (e) => {
              if (e.key === 'Escape') setExportFallbackText('');
            },
          })
        )
      : null,

    goalEditing
      ? goalEditor
      : h('section', { className: 'sl-goal' },
          h('div', { className: 'sl-kicker' },
            h('span', null, t('goal.sectionTitle')),
            project.hasGoalOverride
              ? h('span', { className: 'sl-override-chip' }, `· ${t('common.manualOverride')}`)
              : null,
            h('div', { className: 'sl-kicker-actions' },
              project.hasGoalOverride ? h('button', {
                type: 'button',
                className: 'sl-text-btn',
                disabled: busy,
                onClick: restoreGoal,
              }, t('common.restoreSessionReport')) : null,
              h('button', {
                type: 'button',
                className: 'sl-text-btn',
                disabled: busy,
                onClick: openGoalEditor,
              }, t('common.edit'))
            )
          ),
          h('h1', { className: `sl-goal-title ${project.goal ? '' : 'sl-goal-empty'}` },
            project.goal || t('goal.empty')
          ),
          (project.acceptanceCriteria || []).length > 0
            ? h('ul', { className: 'sl-criteria-list' },
                project.acceptanceCriteria.map((criterion, idx) => h('li', { key: `${idx}-${criterion}` }, criterion))
              )
            : (!project.goal && tasks.length === 0 && checks.length === 0 && issues.length === 0)
              ? (() => {
                  const historicalTotal = liveSessionSnapshot
                    ? liveSessionSnapshot.totalSessions
                    : (workspaceContext?.totalSessions || 0);
                  const historicalSessions = liveSessionSnapshot
                    ? liveSessionSnapshot.recentSessions
                    : (workspaceContext?.recentSessions || []);
                  const visibleSessions = showAllSessions ? historicalSessions : historicalSessions.slice(0, 3);
                  const hiddenSessionCount = Math.max(0, historicalSessions.length - 3);
                  return h('div', { className: 'sl-bootstrap' },
                    h('p', { className: 'sl-bootstrap-desc' }, t('bootstrap.desc')),
                    (workspaceContext?.git || historicalSessions.length > 0)
                      ? h('div', { className: 'sl-bootstrap-meta' },
                          workspaceContext?.git
                            ? h('div', null, [
                                t('bootstrap.gitBranch', { branch: workspaceContext.git.branch }),
                                workspaceContext.git.latestTag
                                  ? t('bootstrap.gitTag', { tag: workspaceContext.git.latestTag })
                                  : '',
                                workspaceContext.git.dirtyCount > 0
                                  ? t('bootstrap.gitDirty', { count: workspaceContext.git.dirtyCount })
                                  : '',
                              ].filter(Boolean).join(' · '))
                            : null,
                          workspaceContext?.git?.recentCommits?.[0]
                            ? h('div', null, t('bootstrap.gitLatestCommit', {
                                sha: workspaceContext.git.recentCommits[0].sha,
                                subject: workspaceContext.git.recentCommits[0].subject,
                              }))
                            : null,
                          historicalSessions.length > 0
                            ? h('div', { className: 'sl-bootstrap-sessions' },
                                h('div', { className: 'sl-bootstrap-sessions-head' },
                                  h('span', null, t('bootstrap.historySessions', { count: historicalTotal })),
                                  hiddenSessionCount > 0
                                    ? h('button', {
                                        type: 'button',
                                        className: 'sl-text-btn',
                                        onClick: () => setShowAllSessions((prev) => !prev),
                                      }, showAllSessions
                                        ? t('common.collapse')
                                        : t('bootstrap.expandMoreSessions', { count: hiddenSessionCount }))
                                    : null
                                ),
                                h('div', { className: `sl-bootstrap-sessions-list ${showAllSessions ? 'is-expanded' : ''}` },
                                  visibleSessions.map((item) => {
                                    const sessionTitle = item.title || t('session.unnamed', { label: item.label });
                                    return h('button', {
                                      key: item.id,
                                      type: 'button',
                                      className: 'sl-session-chip',
                                      title: `${sessionTitle} (${item.label})`,
                                      onClick: () => safeOpenSession(item.id, { label: item.label }),
                                    },
                                      h('span', { className: 'sl-session-chip-title' }, sessionTitle)
                                    );
                                  })
                                )
                              )
                            : null
                        )
                      : null,
                    h('div', { className: 'sl-bootstrap-actions' },
                      workspaceContext?.canQuickInit
                        ? h('button', {
                            type: 'button',
                            className: 'sl-btn-primary',
                            disabled: busy,
                            'aria-busy': quickInitPending ? 'true' : undefined,
                            onClick: runQuickInit,
                          }, quickInitPending ? t('bootstrap.quickInitializing') : t('bootstrap.quickInit'))
                        : null,
                      h('button', {
                        type: 'button',
                        className: 'sl-btn',
                        disabled: busy,
                        onClick: openGoalEditor,
                      }, t('bootstrap.manualGoal'))
                    ),
                    initStarted ? h('div', { className: 'sl-editor-note' }, t('bootstrap.initStarted')) : null
                  );
                })()
              : h('div', { className: 'sl-editor-note' }, t('goal.emptyCriteria'))
        ),

    h('section', { className: 'sl-summary', 'aria-label': t('summary.ariaLabel') },
      h('div', { className: 'sl-summary-item', 'data-summary-key': 'inProgress' },
        h('strong', null, summary.inProgressCount),
        h('span', null, t('summary.inProgress'))
      ),
      h('div', { className: 'sl-summary-item', 'data-summary-key': 'awaitingAcceptance' },
        h('strong', null, summary.awaitingAcceptanceCount),
        h('span', null, t('summary.awaitingAcceptance'))
      ),
      h('div', { className: 'sl-summary-item', 'data-summary-key': 'openIssues' },
        h('strong', null, summary.openIssuesCount),
        h('span', null, t('summary.openIssues'))
      )
    ),

    project.priorityItem ? h('section', { className: 'sl-focus' },
      h('div', { className: 'sl-focus-head' },
        h('span', null, t('focus.title')),
        h(
          'span',
          { className: 'sl-focus-severity' },
          project.priorityItem.kind === 'check'
            ? t('focus.failedSeverity')
            : project.priorityItem.severity
        )
      ),
      h('p', { className: 'sl-focus-title' }, project.priorityItem.title),
      h('button', {
        type: 'button',
        className: 'sl-focus-link',
        onClick: () => focusPriorityTarget(project.priorityItem),
      }, project.priorityItem.kind === 'check' ? t('focus.viewCheck') : t('focus.viewIssue'))
    ) : null,

    project.latestVerified ? (() => {
      const verifiedTask = tasks.find((tk) => tk.id === project.latestVerified.taskId);
      const latestFallbacks = [...(verifiedTask?.sessionIds || [])].reverse();
      const latestNav = resolveSessionTarget(project.latestVerified.sessionId, latestFallbacks);
      const latestUnlinked = latestNav.status === 'unlinked';
      const latestUnavailable = latestNav.status === 'missing' || latestNav.status === 'archived';
      return h('section', { className: 'sl-latest' },
        h('span', { className: 'sl-latest-label' }, t('latest.title')),
        h('button', {
          type: 'button',
          className: `sl-latest-link ${latestUnavailable || latestUnlinked ? 'is-unavailable' : ''}`,
          title: latestUnlinked
            ? t('task.noSessionTitle')
            : latestUnavailable
              ? t('task.sessionUnavailableTitle', {
                  label: project.latestVerified.sessionLabel || '',
                  reason:
                    latestNav.status === 'archived'
                      ? t('session.reasonArchived')
                      : t('session.reasonMissing'),
                })
              : t('task.openSessionTitle', {
                  label: latestNav.label || project.latestVerified.sessionLabel || '',
                }),
          onClick: () =>
            safeOpenSession(project.latestVerified.sessionId, {
              fallbackIds: latestFallbacks,
              label: project.latestVerified.sessionLabel || '',
              allowDeleteHint: true,
            }),
        }, project.latestVerified.title),
        h('span', { className: 'sl-latest-evidence' }, formatLatestEvidence(project.latestVerified.evidence, t))
      );
    })() : null,

    observedExecutions.length > 0
      ? h('section', { className: 'sl-observed', 'data-slate-observed': 'true' },
          h('button', {
            type: 'button',
            className: 'sl-observed-head-btn',
            'aria-expanded': observedExpanded,
            onClick: () => setObservedExpanded((prev) => !prev),
          },
            h('span', { className: 'sl-group-caret', 'aria-hidden': 'true' }, observedExpanded ? '▾' : '▸'),
            h('span', { className: 'sl-observed-title' }, t('observed.sectionTitle')),
            h('span', { className: 'sl-section-count' }, t('common.itemCount', { count: observedExecutions.length }))
          ),
          observedExpanded
            ? h('div', { className: 'sl-observed-list' },
                observedExecutions.map((obs) => {
                  const isPassed = obs.status === 'passed';
                  const isLinking = linkingObservedId === obs.id;
                  const obsLabel = obs.sourceLabel || formatSessionLabel(obs.sessionId);
                  const obsNav = resolveSessionTarget(obs.sessionId);
                  const obsSourceUnavailable = obsNav.status === 'missing' || obsNav.status === 'archived';
                  const exitText =
                    obs.exitCode !== undefined && obs.exitCode !== null
                      ? t('observed.exitCode', { code: obs.exitCode })
                      : t('observed.exitUnknown');
                  const effectiveLinkTaskId = activeTasks.some((tk) => tk.id === linkTaskId)
                    ? linkTaskId
                    : (orderedActiveTasks[0]?.id || '');

                  return h('article', {
                    key: obs.id,
                    className: `sl-observed-item ${isPassed ? 'is-passed' : 'is-failed'}`,
                    'data-observed-id': obs.id,
                  },
                    h('div', { className: 'sl-observed-meta' },
                      h('span', {
                        className: `sl-observed-status ${isPassed ? 'is-passed' : 'is-failed'}`,
                      },
                        h('span', { 'aria-hidden': 'true' }, isPassed ? '✓' : '×'),
                        h('span', null, isPassed ? t('observed.passed') : t('observed.failed'))
                      ),
                      h('span', { 'aria-hidden': 'true' }, '·'),
                      h('span', null, exitText),
                      obs.sessionId || obsLabel
                        ? [
                            h('span', { key: 'sep-obs-ses', 'aria-hidden': 'true' }, '·'),
                            h('button', {
                              key: 'btn-obs-ses',
                              type: 'button',
                              className: 'sl-text-btn',
                              title: obsSourceUnavailable
                                ? t('session.sourceUnavailable', {
                                    label: obsLabel,
                                    reason:
                                      obsNav.status === 'archived'
                                        ? t('session.statusArchivedShort')
                                        : t('session.statusDeletedShort'),
                                  })
                                : t('session.openSource', { label: obsLabel }),
                              onClick: () => safeOpenSession(obs.sessionId, { label: obsLabel }),
                            }, obsSourceUnavailable
                              ? t('session.sourceUnavailable', {
                                  label: obsLabel,
                                  reason:
                                    obsNav.status === 'archived'
                                      ? t('session.statusArchivedShort')
                                      : t('session.statusDeletedShort'),
                                })
                              : obsLabel),
                          ]
                        : null
                    ),
                    h('div', { className: 'sl-observed-cmd', title: obs.command }, obs.command),
                    obs.outputSummary
                      ? h('div', { className: 'sl-observed-summary' }, obs.outputSummary)
                      : null,
                    h('div', { className: 'sl-observed-actions' },
                      h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        'aria-expanded': isLinking,
                        title: activeTasks.length === 0 ? t('observed.noActiveTasks') : undefined,
                        onClick: () => {
                          if (isLinking) {
                            setLinkingObservedId(null);
                            setLinkTaskId('');
                          } else {
                            setLinkingObservedId(obs.id);
                            setLinkTaskId(orderedActiveTasks[0]?.id || '');
                          }
                        },
                      }, t('observed.linkToTask')),
                      h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        onClick: () =>
                          runMutation('dismissObservedCheck', { observedId: obs.id }, () => {
                            if (linkingObservedId === obs.id) {
                              setLinkingObservedId(null);
                              setLinkTaskId('');
                            }
                          }),
                      }, t('observed.dismiss'))
                    ),
                    isLinking
                      ? h('div', {
                          className: 'sl-observed-link-box',
                          onKeyDown: (e) => {
                            if (e.key === 'Escape') {
                              setLinkingObservedId(null);
                              setLinkTaskId('');
                            }
                          },
                        },
                          orderedActiveTasks.length > 0
                            ? [
                                h('select', {
                                  key: 'sel',
                                  className: 'sl-observed-link-select',
                                  'aria-label': t('observed.selectTaskPlaceholder'),
                                  value: effectiveLinkTaskId,
                                  disabled: busy,
                                  onChange: (e) => setLinkTaskId(e.target.value),
                                },
                                  !effectiveLinkTaskId
                                    ? h('option', { value: '' }, t('observed.selectTaskPlaceholder'))
                                    : null,
                                  orderedActiveTasks.map((tk) =>
                                    h('option', { key: tk.id, value: tk.id }, `${tk.priority} · ${tk.title}`)
                                  )
                                ),
                                h('div', { key: 'btns', className: 'sl-observed-link-btns' },
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn sl-btn-compact',
                                    disabled: busy,
                                    onClick: () => {
                                      setLinkingObservedId(null);
                                      setLinkTaskId('');
                                    },
                                  }, t('common.cancel')),
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn-primary sl-btn-compact',
                                    disabled: busy || !effectiveLinkTaskId,
                                    onClick: () =>
                                      runMutation(
                                        'attachObservedCheck',
                                        { observedId: obs.id, taskId: effectiveLinkTaskId },
                                        () => {
                                          setLinkingObservedId(null);
                                          setLinkTaskId('');
                                        }
                                      ),
                                  }, t('observed.confirmLink'))
                                ),
                              ]
                            : [
                                h('div', { key: 'empty-hint', className: 'sl-editor-note' }, t('observed.noActiveTasks')),
                                h('div', { key: 'empty-btns', className: 'sl-observed-link-btns' },
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn sl-btn-compact',
                                    onClick: () => {
                                      setLinkingObservedId(null);
                                      setLinkTaskId('');
                                    },
                                  }, t('common.cancel')),
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn-primary sl-btn-compact',
                                    disabled: true,
                                  }, t('observed.confirmLink'))
                                ),
                              ]
                        )
                      : null,
                    obs.outputRef
                      ? h(OutputViewer, {
                          targetKey: `observed:${obs.id}`,
                          outputRef: obs.outputRef,
                          cache: outputCacheRef.current,
                          t,
                          triggerLabel: t('observed.viewOutput'),
                          onLoadOutput: () =>
                            callRpc('getCheckOutput', {
                              sessionId,
                              workspacePath,
                              observedId: obs.id,
                            }),
                        })
                      : null
                  );
                })
              )
            : null
        )
      : null,

    h('section', { className: 'sl-tasks' },
      h('div', { className: 'sl-section-head' },
        h('h3', null, t('tasks.sectionTitle')),
        h('div', { className: 'sl-section-head-actions' },
          h('span', { className: 'sl-section-count' }, t('common.itemCount', { count: activeTasks.length })),
          h('button', {
            type: 'button',
            className: 'sl-text-btn sl-new-task-btn',
            disabled: busy,
            'aria-expanded': creatingTask,
            onClick: () => {
              setEditingTaskId(null);
              setConfirmDeleteTaskId(null);
              setCreateTaskError('');
              setCreatingTask((prev) => !prev);
            },
          }, t('tasks.newTaskBtn'))
        )
      ),
      showTaskFilter
        ? h('div', { className: 'sl-filter-bar', role: 'group', 'aria-label': t('tasks.filter.ariaLabel') },
            [
              ['active', t('tasks.filter.active')],
              ['all', t('tasks.filter.all')],
              ['verified', t('tasks.filter.verified')],
            ].map(([filterKey, filterLabel]) =>
              h('button', {
                key: filterKey,
                type: 'button',
                className: `sl-filter-btn ${effectiveTaskFilter === filterKey ? 'is-active' : ''}`,
                'aria-pressed': effectiveTaskFilter === filterKey,
                onClick: () => setTaskFilter(filterKey),
              }, filterLabel)
            )
          )
        : null,
      creatingTask
        ? h('div', {
            className: 'sl-editor sl-create-task-editor',
            onKeyDown: (e) => {
              if (e.key === 'Escape') {
                setCreatingTask(false);
                setCreateTaskError('');
              }
            },
          },
            h('div', { className: 'sl-editor-head' }, h('span', null, t('tasks.createFormTitle'))),
            h('label', { className: 'sl-field' },
              t('task.field.title'),
              h('input', {
                type: 'text',
                'aria-label': t('task.field.title'),
                placeholder: t('task.field.titlePlaceholder'),
                value: newTaskDraft.title,
                onChange: (e) => {
                  setNewTaskDraft({ ...newTaskDraft, title: e.target.value });
                  if (createTaskError) setCreateTaskError('');
                },
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submitCreateTask();
                  }
                },
              })
            ),
            h('div', { className: 'sl-field-grid' },
              h('label', { className: 'sl-field' },
                t('task.field.priority'),
                h('select', {
                  'aria-label': t('task.field.priority'),
                  value: newTaskDraft.priority,
                  onChange: (e) => setNewTaskDraft({ ...newTaskDraft, priority: e.target.value }),
                },
                  h('option', { value: 'P0' }, 'P0'),
                  h('option', { value: 'P1' }, 'P1'),
                  h('option', { value: 'P2' }, 'P2')
                )
              ),
              h('label', { className: 'sl-field' },
                t('task.field.nextDeliverable'),
                h('input', {
                  type: 'text',
                  'aria-label': t('task.field.nextDeliverable'),
                  placeholder: t('task.field.nextDeliverablePlaceholder'),
                  value: newTaskDraft.nextDeliverable,
                  onChange: (e) => setNewTaskDraft({ ...newTaskDraft, nextDeliverable: e.target.value }),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      submitCreateTask();
                    }
                  },
                })
              )
            ),
            createTaskError
              ? h('div', { className: 'sl-editor-note is-error', role: 'alert' }, createTaskError)
              : null,
            h('div', { className: 'sl-editor-actions' },
              h('button', {
                type: 'button',
                className: 'sl-btn',
                disabled: busy,
                onClick: () => {
                  setCreatingTask(false);
                  setCreateTaskError('');
                },
              }, t('common.cancel')),
              h('button', {
                type: 'button',
                className: canDispatchFix ? 'sl-btn' : 'sl-btn-primary',
                disabled: busy,
                onClick: () => submitCreateTask({ dispatchAfter: false }),
              }, t('tasks.createSubmit')),
              canDispatchFix
                ? h('button', {
                    type: 'button',
                    className: 'sl-btn-primary',
                    disabled: busy,
                    'data-create-and-dispatch': 'true',
                    onClick: () => submitCreateTask({ dispatchAfter: true }),
                  }, createDispatchPending ? t('tasks.creatingAndDispatching') : t('tasks.createAndDispatch'))
                : null
            )
          )
        : null,
      activeTasks.length === 0
        ? h('div', { className: 'sl-empty' }, t('tasks.empty'))
        : effectiveTaskFilter === 'active'
          ? (unverifiedActiveTasks.length > 0
              ? h('div', { className: 'sl-timeline' }, unverifiedActiveTasks.map(renderTask))
              : h('div', { className: 'sl-empty' }, t('tasks.emptyFiltered')))
          : effectiveTaskFilter === 'verified'
            ? (verifiedActiveTasks.length > 0
                ? h('div', { className: 'sl-timeline' }, verifiedActiveTasks.map(renderTask))
                : h('div', { className: 'sl-empty' }, t('tasks.emptyFiltered')))
            : shouldCollapseVerified
              ? [
                  unverifiedActiveTasks.length > 0
                    ? h('div', { key: 'active-tl', className: 'sl-timeline' }, unverifiedActiveTasks.map(renderTask))
                    : null,
                  h('div', { key: 'verified-grp', className: 'sl-task-group', 'data-task-group': 'verified' },
                    h('button', {
                      type: 'button',
                      className: 'sl-group-toggle',
                      'aria-expanded': verifiedGroupExpanded,
                      onClick: () => setVerifiedGroupExpanded((prev) => !prev),
                    },
                      h('span', { className: 'sl-group-caret', 'aria-hidden': 'true' }, verifiedGroupExpanded ? '▾' : '▸'),
                      h('span', null, t('tasks.verifiedGroup', { count: verifiedActiveTasks.length }))
                    ),
                    verifiedGroupExpanded
                      ? h('div', { className: 'sl-timeline sl-timeline-nested' }, verifiedActiveTasks.map(renderTask))
                      : null
                  ),
                ]
              : h('div', { className: 'sl-timeline' }, orderedActiveTasks.map(renderTask)),
      archivedTasks.length > 0
        ? h('div', { className: 'sl-task-group', 'data-task-group': 'archived' },
            h('button', {
              type: 'button',
              className: 'sl-group-toggle',
              'aria-expanded': archivedGroupExpanded,
              onClick: () => setArchivedGroupExpanded((prev) => !prev),
            },
              h('span', { className: 'sl-group-caret', 'aria-hidden': 'true' }, archivedGroupExpanded ? '▾' : '▸'),
              h('span', null, t('tasks.archivedGroup', { count: archivedTasks.length }))
            ),
            archivedGroupExpanded
              ? h('div', { className: 'sl-timeline sl-timeline-nested sl-timeline-archived' }, archivedTasks.map(renderTask))
              : null
          )
        : null
    ),

    h('section', { className: 'sl-section-rule' },
      h('div', { className: 'sl-section-head' },
        h('h3', null, t('checks.sectionTitle')),
        h('span', { className: 'sl-section-count' }, t('common.itemCount', { count: checks.length }))
      ),
      checks.length > 0
        ? checks.map((check) => {
            const expanded = openCheckId === check.id;
            const isConfirmingCheckDelete = confirmDeleteCheckId === check.id;
            const checkNav = resolveSessionTarget(check.sourceSessionId);
            const checkSourceUnavailable = checkNav.status === 'missing' || checkNav.status === 'archived';
            const checkFixKey = `check:${check.id}`;
            return h('div', {
              key: check.id,
              className: `sl-list-row sl-check is-${check.state}`,
              'data-check-id': check.id,
            },
              h('button', {
                type: 'button',
                className: 'sl-row-trigger',
                'aria-expanded': expanded,
                onClick: () => {
                  setOpenCheckId(expanded ? null : check.id);
                  if (expanded || (confirmDeleteCheckId && confirmDeleteCheckId !== check.id)) {
                    setConfirmDeleteCheckId(null);
                  }
                },
              },
                h('span', { className: 'sl-check-glyph', 'aria-hidden': 'true' }, checkGlyph(check.state)),
                h('span', { className: 'sl-row-title', title: check.title }, check.title),
                h('span', { className: 'sl-row-label' }, checkStateLabel(check, t))
              ),
              expanded ? h('div', { className: 'sl-detail-panel' },
                h('div', { className: 'sl-detail-summary' }, check.outputSummary || t('checks.noSummary')),
                check.command
                  ? h('div', { className: 'sl-code-line', title: check.command }, check.command)
                  : null,
                h('div', { className: 'sl-detail-meta' },
                  check.exitCode !== undefined && check.exitCode !== null
                    ? h('span', null, t('checks.exitCode', { code: check.exitCode }))
                    : null,
                  check.sourceSessionId || check.sourceLabel
                    ? h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        onClick: () => safeOpenSession(check.sourceSessionId, { label: check.sourceLabel }),
                      }, checkSourceUnavailable
                        ? t('session.sourceUnavailable', {
                            label: check.sourceLabel,
                            reason:
                              checkNav.status === 'archived'
                                ? t('session.statusArchivedShort')
                                : t('session.statusDeletedShort'),
                          })
                        : t('session.openSource', { label: check.sourceLabel }))
                    : null
                ),
                h('div', { className: 'sl-detail-actions' },
                  check.state === 'failed' && canDispatchFix
                    ? h('button', {
                        type: 'button',
                        className: 'sl-btn sl-btn-compact',
                        disabled: busy,
                        'data-fix-target': checkFixKey,
                        onClick: () => runFixSession({ checkId: check.id }),
                      }, dispatchingFixKey === checkFixKey ? t('fix.dispatching') : t('fix.action'))
                    : null,
                  isConfirmingCheckDelete
                    ? h('span', { className: 'sl-delete-confirm' },
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn is-danger',
                          disabled: busy,
                          'data-delete-check-confirm': check.id,
                          onClick: () =>
                            runMutation('deleteCheck', { checkId: check.id }, () => {
                              setConfirmDeleteCheckId(null);
                              if (openCheckId === check.id) setOpenCheckId(null);
                            }),
                        }, t('checks.confirmDelete')),
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn',
                          disabled: busy,
                          onClick: () => setConfirmDeleteCheckId(null),
                        }, t('common.cancel'))
                      )
                    : h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        'data-delete-check': check.id,
                        onClick: () => setConfirmDeleteCheckId(check.id),
                      }, t('checks.delete'))
                ),
                check.outputRef
                  ? h(OutputViewer, {
                      targetKey: `check:${check.id}`,
                      outputRef: check.outputRef,
                      cache: outputCacheRef.current,
                      t,
                      onLoadOutput: () =>
                        callRpc('getCheckOutput', {
                          sessionId,
                          workspacePath,
                          checkId: check.id,
                        }),
                    })
                  : null
              ) : null
            );
          })
        : h('div', { className: 'sl-empty' }, t('checks.empty'))
    ),

    h('section', { className: 'sl-section-rule' },
      h('div', { className: 'sl-section-head' },
        h('h3', null, t('issues.sectionTitle')),
        h('span', { className: 'sl-section-count' }, t('issues.openCount', { count: summary.openIssuesCount }))
      ),
      issues.length > 0
        ? issues.map((issue) => {
            const expanded = openIssueId === issue.id;
            const isConfirmingIssueDelete = confirmDeleteIssueId === issue.id;
            const isHigh = issue.severity === 'P0' || issue.severity === 'P1';
            const issueNav = resolveSessionTarget(issue.sourceSessionId);
            const issueSourceUnavailable = issueNav.status === 'missing' || issueNav.status === 'archived';
            const issueFixKey = `issue:${issue.id}`;
            return h('div', {
              key: issue.id,
              className: `sl-list-row sl-issue ${issue.status === 'resolved' ? 'is-resolved' : ''}`,
              'data-issue-id': issue.id,
            },
              h('button', {
                type: 'button',
                className: 'sl-row-trigger',
                'aria-expanded': expanded,
                onClick: () => {
                  setOpenIssueId(expanded ? null : issue.id);
                  if (expanded || (confirmDeleteIssueId && confirmDeleteIssueId !== issue.id)) {
                    setConfirmDeleteIssueId(null);
                  }
                },
              },
                h('span', { className: `sl-issue-sev ${isHigh && issue.status === 'open' ? 'is-high' : 'is-low'}` }, issue.severity),
                h('span', { className: 'sl-row-title', title: issue.title }, issue.title),
                h('span', { className: 'sl-row-label' }, issue.status === 'resolved' ? t('issues.statusResolved') : t('issues.details'))
              ),
              expanded ? h('div', { className: 'sl-detail-panel' },
                h('div', { className: 'sl-detail-summary' }, issue.detail || t('issues.noDetail')),
                h('div', { className: 'sl-detail-meta' },
                  issue.taskTitle ? h('span', null, t('issues.linkedTask', { title: issue.taskTitle })) : null,
                  issue.sourceSessionId || issue.sourceLabel
                    ? h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        onClick: () => safeOpenSession(issue.sourceSessionId, { label: issue.sourceLabel }),
                      }, issueSourceUnavailable
                        ? t('session.sourceUnavailable', {
                            label: issue.sourceLabel,
                            reason:
                              issueNav.status === 'archived'
                                ? t('session.statusArchivedShort')
                                : t('session.statusDeletedShort'),
                          })
                        : t('session.openSource', { label: issue.sourceLabel }))
                    : null,
                  h('button', {
                    type: 'button',
                    className: 'sl-text-btn',
                    disabled: busy,
                    onClick: () => runMutation('setIssueStatus', {
                      issueId: issue.id,
                      status: issue.status === 'resolved' ? 'open' : 'resolved',
                    }),
                  }, issue.status === 'resolved' ? t('issues.reopen') : t('issues.resolve'))
                ),
                h('div', { className: 'sl-detail-actions' },
                  issue.status === 'open' && canDispatchFix
                    ? h('button', {
                        type: 'button',
                        className: 'sl-btn sl-btn-compact',
                        disabled: busy,
                        'data-fix-target': issueFixKey,
                        onClick: () => runFixSession({ issueId: issue.id }),
                      }, dispatchingFixKey === issueFixKey ? t('fix.dispatching') : t('fix.action'))
                    : null,
                  isConfirmingIssueDelete
                    ? h('span', { className: 'sl-delete-confirm' },
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn is-danger',
                          disabled: busy,
                          'data-delete-issue-confirm': issue.id,
                          onClick: () =>
                            runMutation('deleteIssue', { issueId: issue.id }, () => {
                              setConfirmDeleteIssueId(null);
                              if (openIssueId === issue.id) setOpenIssueId(null);
                            }),
                        }, t('issues.confirmDelete')),
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn',
                          disabled: busy,
                          onClick: () => setConfirmDeleteIssueId(null),
                        }, t('common.cancel'))
                      )
                    : h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        'data-delete-issue': issue.id,
                        onClick: () => setConfirmDeleteIssueId(issue.id),
                      }, t('issues.delete'))
                )
              ) : null
            );
          })
        : h('div', { className: 'sl-empty' }, t('issues.empty'))
    ),

    ((project.activityEntries && project.activityEntries.length > 0) || (project.activity || []).length > 0)
      ? h('section', { className: 'sl-activity' },
          h('h3', null, t('activity.sectionTitle')),
          (project.activityEntries && project.activityEntries.length > 0
            ? project.activityEntries
            : (project.activity || []).map((text) => ({ text }))
          ).map((entry, idx) => {
            const kind = entry && typeof entry === 'object' ? entry.kind : '';
            const params = entry && typeof entry === 'object' && entry.params ? entry.params : {};
            const key = kind ? `activity.event.${kind}` : '';
            const hasKey = Boolean(key && SLATE_I18N.zh && Object.prototype.hasOwnProperty.call(SLATE_I18N.zh, key));
            const label = params.label ? String(params.label) : '';
            const prefix = label ? (locale === 'en' ? `${label}: ` : `${label}：`) : '';
            const display = hasKey
              ? t(key, { ...params, prefix })
              : (entry && typeof entry === 'object' ? entry.text : String(entry || ''));
            return h('div', { key: `${idx}-${display}`, className: 'sl-activity-item', title: display }, display);
          })
        )
      : null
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
  }, 'dsh-slate: monochrome sidebar styles');

  // Client-side locale store: localStorage -> host ctx.locale -> <html lang> -> navigator.language -> 'zh'
  let hostLocale = ctx.get?.('locale')?.getSnapshot?.()?.active || '';
  let storedLocale = readStoredLocale();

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
  const setLocale = (next) => {
    const normalized = SLATE_I18N.normalizeLocale(next);
    if (!normalized) return;
    storedLocale = normalized;
    writeStoredLocale(normalized);
    notifyLocaleChange();
  };
  const toggleLocale = () => {
    setLocale(currentLocale === 'zh' ? 'en' : 'zh');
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
      if (res?.error?.details) err.details = res.error.details;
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

  const requestWidth = (width) => {
    if (typeof ctx.layout?.requestRightbarWidth === 'function') {
      const handle = ctx.layout.requestRightbarWidth(width);
      return () => handle?.dispose?.();
    }
    if (!initialWidthApplied) {
      initialWidthApplied = true;
      ctx.layout?.panels?.setRightbar?.(width);
    }
  };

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
              callRpc,
              openSession,
              requestWidth,
              isLiveHttp,
              getLocale,
              subscribeLocale,
              setLocale,
              toggleLocale,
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
