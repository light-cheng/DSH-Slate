// DSH-Slate right sidebar "Projects" tab (SPEC §4.2–§4.7). M3-owned.
// Concatenated into lib/client.js after src/client.js (which defines `React` and `h`) and
// src/ui/model.js (the pure `sb*` helpers). Not an ES module: no import / export here.

const {
  useCallback: sbUseCallback,
  useEffect: sbUseEffect,
  useMemo: sbUseMemo,
  useRef: sbUseRef,
  useState: sbUseState,
} = React;

const SB_VIEW_KEY = 'dsh-slate:view';
const SB_COLLAPSED_KEY = 'dsh-slate:collapsed';
const SB_FREEZE_RELEASE_MS = 150;
const SB_TICK_MS = 30_000;
const SB_REFRESH_ERROR_MS = 3000;
const SB_NOTICE_MS = 4000;

function sbReadStorage(key, fallback) {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    return raw === null || raw === undefined ? fallback : raw;
  } catch {
    return fallback;
  }
}

function sbWriteStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable (private mode, sandbox); the UI keeps working.
  }
}

function sbReadCollapsed() {
  try {
    const parsed = JSON.parse(sbReadStorage(SB_COLLAPSED_KEY, '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sbErrorMessage(t, err) {
  const msg = err && typeof err.message === 'string' ? err.message.trim() : '';
  return msg || t('sidebar.error.generic');
}

function sbProtocol() {
  try {
    return typeof location !== 'undefined' ? String(location.protocol || '') : '';
  } catch {
    return '';
  }
}

function sbToIdSet(value) {
  if (!value) return new Set();
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  if (typeof value[Symbol.iterator] === 'function') return new Set([...value]);
  if (typeof value === 'object') return new Set(Object.keys(value).filter((k) => value[k]));
  return new Set();
}

function SbIcon({ name }) {
  if (name === 'refresh') {
    return h(
      'svg',
      { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('path', {
        d: 'M13.2 6.4A5.5 5.5 0 1 0 13.5 9',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
      }),
      h('path', { d: 'M13.6 2.8v3.8H9.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })
    );
  }
  return null;
}

/* ------------------------------------------------------------------ header */

function SbHeader({ t, view, setView, snapshot, failures, headerNow, refreshing, refreshFailed, onRefresh }) {
  let updatedText = '';
  let updatedError = false;
  if (refreshFailed) {
    updatedText = t('sidebar.updatedFailed');
    updatedError = true;
  } else if (failures >= 2) {
    updatedText = t('shell.unavailable');
  } else if (snapshot) {
    const at = sbSnapshotUpdatedAt(snapshot);
    const label = at ? sbFormatTime(t, at, headerNow) : '';
    updatedText = label ? t('sidebar.updated', { time: label }) : '';
  }
  const segBtn = (id, label) =>
    h(
      'button',
      {
        key: id,
        type: 'button',
        className: 'sl-seg-btn',
        'data-view': id,
        'data-active': view === id ? 'true' : 'false',
        'aria-pressed': view === id ? 'true' : 'false',
        onClick: () => setView(id),
      },
      label
    );
  return h(
    'div',
    { className: 'sl-head' },
    h(
      'div',
      { className: 'sl-seg', role: 'group', 'aria-label': t('sidebar.view.label') },
      segBtn('current', t('sidebar.view.current')),
      segBtn('all', t('sidebar.view.all'))
    ),
    h(
      'div',
      { className: 'sl-head-right' },
      updatedText
        ? h('span', { className: 'sl-updated', 'data-error': updatedError ? 'true' : 'false', 'aria-live': 'polite' }, updatedText)
        : null,
      h(
        'button',
        {
          type: 'button',
          className: 'sl-refresh-btn',
          'aria-label': t('sidebar.refresh'),
          title: t('sidebar.refresh'),
          'aria-busy': refreshing ? 'true' : 'false',
          onClick: onRefresh,
        },
        h(SbIcon, { name: 'refresh' })
      )
    )
  );
}

/* -------------------------------------------------------------------- goal */

function SbGoal({ t, project, goal, callRpc, onSaved }) {
  const [editing, setEditing] = sbUseState(false);
  const [showCriteria, setShowCriteria] = sbUseState(false);
  const [text, setText] = sbUseState('');
  const [criteriaText, setCriteriaText] = sbUseState('');
  const [saving, setSaving] = sbUseState(false);
  const [error, setError] = sbUseState('');
  const inputRef = sbUseRef(null);

  const criteria = Array.isArray(goal?.criteria) ? goal.criteria.filter((c) => typeof c === 'string' && c.trim()) : [];
  const goalText = typeof goal?.text === 'string' ? goal.text.trim() : '';

  const startEdit = () => {
    setText(goalText);
    setCriteriaText(criteria.join('\n'));
    setError('');
    setEditing(true);
  };

  sbUseEffect(() => {
    if (editing && inputRef.current) inputRef.current.focus();
  }, [editing]);

  const cancel = () => {
    if (saving) return;
    setEditing(false);
    setError('');
  };

  const save = async (forceClear = false) => {
    if (saving) return;
    const next = sbNormalizeGoalInput(forceClear ? '' : text, forceClear ? '' : criteriaText);
    const payload = { projectId: project.projectId };
    if (Number.isInteger(project.revision)) payload.revision = project.revision;
    setSaving(true);
    setError('');
    try {
      if (next.text) {
        await callRpc('setGoal', { ...payload, text: next.text, criteria: next.criteria });
        onSaved(project.projectId, { text: next.text, criteria: next.criteria });
      } else {
        await callRpc('clearGoal', payload);
        onSaved(project.projectId, null);
      }
      setEditing(false);
    } catch (err) {
      // Show the failure in place; the previous goal was never replaced (§4.2).
      setError(err?.code === 'slate/conflict' ? t('sidebar.goal.conflict') : t('sidebar.goal.saveFailed', { message: sbErrorMessage(t, err) }));
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return h(
      'div',
      { className: 'sl-goal-wrap', 'data-editing': 'true' },
      h(
        'div',
        { className: 'sl-goal-editor' },
        h(
          'div',
          { className: 'sl-goal-row' },
          h('input', {
            ref: inputRef,
            className: 'sl-input',
            type: 'text',
            value: text,
            maxLength: 120,
            'aria-label': t('sidebar.goal.inputLabel'),
            placeholder: t('sidebar.goal.placeholder'),
            disabled: saving,
            onChange: (e) => setText(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                e.preventDefault();
                void save();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancel();
              }
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'sl-goal-more',
              'aria-label': t('sidebar.goal.criteriaToggle'),
              title: t('sidebar.goal.criteria'),
              'aria-expanded': showCriteria ? 'true' : 'false',
              onClick: () => setShowCriteria((v) => !v),
            },
            '⋯'
          )
        ),
        showCriteria
          ? h('textarea', {
              className: 'sl-textarea',
              rows: 4,
              value: criteriaText,
              'aria-label': t('sidebar.goal.criteria'),
              placeholder: t('sidebar.goal.criteriaHint'),
              disabled: saving,
              onChange: (e) => setCriteriaText(e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancel();
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void save();
                }
              },
            })
          : null,
        h(
          'div',
          { className: 'sl-goal-actions' },
          h(
            'button',
            { type: 'button', className: 'sl-btn-sm is-primary', disabled: saving, onClick: () => void save() },
            saving ? t('sidebar.goal.saving') : t('sidebar.goal.save')
          ),
          h('button', { type: 'button', className: 'sl-btn-sm', disabled: saving, onClick: cancel }, t('sidebar.goal.cancel')),
          goalText
            ? h('button', { type: 'button', className: 'sl-text-btn sl-goal-clear', disabled: saving, onClick: () => void save(true) }, t('sidebar.goal.clear'))
            : null
        ),
        error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
      )
    );
  }

  return h(
    'div',
    { className: 'sl-goal-wrap' },
    h(
      'div',
      { className: 'sl-goal-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'sl-goal-btn',
          'data-empty': goalText ? 'false' : 'true',
          title: goalText || t('sidebar.goal.placeholder'),
          'aria-label': goalText ? `${t('sidebar.goal.edit')}: ${goalText}` : t('sidebar.goal.placeholder'),
          onClick: startEdit,
        },
        goalText || t('sidebar.goal.placeholder')
      ),
      goalText
        ? h(
            'button',
            {
              type: 'button',
              className: 'sl-goal-more',
              'aria-label': t('sidebar.goal.criteriaToggle'),
              title: t('sidebar.goal.criteria'),
              'aria-expanded': showCriteria ? 'true' : 'false',
              onClick: () => setShowCriteria((v) => !v),
            },
            '⋯'
          )
        : null
    ),
    showCriteria && goalText
      ? criteria.length
        ? h('ol', { className: 'sl-criteria-list' }, criteria.map((c, i) => h('li', { key: i }, c)))
        : h('div', { className: 'sl-criteria-empty' }, t('sidebar.goal.criteriaEmpty'))
      : null,
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

/* ------------------------------------------------------------------ detail */

function SbOutput({ t, sessionId, evidenceId, callRpc, onClose }) {
  const [state, setState] = sbUseState({ status: 'loading', content: '', truncated: false });
  const [copied, setCopied] = sbUseState(false);
  sbUseEffect(() => {
    let alive = true;
    callRpc('getEvidenceOutput', { sessionId, evidenceId })
      .then((res) => {
        if (!alive) return;
        setState({ status: 'ready', content: String(res?.content ?? ''), truncated: res?.truncated === true });
      })
      .catch(() => {
        if (alive) setState({ status: 'unavailable', content: '', truncated: false });
      });
    return () => {
      alive = false;
    };
  }, [callRpc, sessionId, evidenceId]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be blocked; the text stays selectable in the box.
    }
  };

  if (state.status === 'loading') return h('div', { className: 'sl-detail-note' }, t('sidebar.detail.outputLoading'));
  if (state.status === 'unavailable') {
    return h(
      'div',
      { className: 'sl-output-bar is-left' },
      h('span', { className: 'sl-detail-note' }, t('sidebar.detail.outputUnavailable')),
      h('button', { type: 'button', className: 'sl-text-btn', onClick: onClose }, t('sidebar.detail.collapse'))
    );
  }
  return h(
    'div',
    { className: 'sl-output' },
    h('pre', { className: 'sl-output-box', tabIndex: 0 }, state.content),
    h(
      'div',
      { className: 'sl-output-bar' },
      state.truncated ? h('span', { className: 'sl-detail-note sl-output-trunc' }, t('sidebar.detail.outputTruncated')) : null,
      h('button', { type: 'button', className: 'sl-text-btn', onClick: copy }, copied ? t('sidebar.detail.copied') : t('sidebar.detail.copy')),
      h('button', { type: 'button', className: 'sl-text-btn', onClick: onClose }, t('sidebar.detail.collapse'))
    )
  );
}

function SbDetail({ t, session, project, ctx }) {
  const { callRpc, navigate, canFix, canDispatch, now } = ctx;
  const [state, setState] = sbUseState({ status: 'loading', data: null });
  const [attempt, setAttempt] = sbUseState(0);
  const [openOutput, setOpenOutput] = sbUseState('');
  const [dispatchOpen, setDispatchOpen] = sbUseState(false);
  const [brief, setBrief] = sbUseState('');
  const [busy, setBusy] = sbUseState(false);
  const [actionError, setActionError] = sbUseState('');

  sbUseEffect(() => {
    let alive = true;
    setState({ status: 'loading', data: null });
    callRpc('getSessionDetail', { sessionId: session.id })
      .then((res) => alive && setState({ status: 'ready', data: sbNormalizeDetail(res) }))
      .catch(() => alive && setState({ status: 'failed', data: null }));
    return () => {
      alive = false;
    };
  }, [callRpc, session.id, attempt]);

  const data = state.data;
  const runAction = async (fn) => {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await fn();
      if (res && typeof res.sessionId === 'string' && res.sessionId) navigate(res.sessionId, { force: true });
      setDispatchOpen(false);
      setBrief('');
    } catch (err) {
      setActionError(t('sidebar.action.failed', { message: sbErrorMessage(t, err) }));
    } finally {
      setBusy(false);
    }
  };

  const fix = () => {
    const failed = data?.evidence?.find((e) => e.status === 'failed' && e.id);
    return runAction(() => callRpc('dispatchFix', failed ? { sessionId: session.id, evidenceId: failed.id } : { sessionId: session.id }));
  };
  const sendBrief = () => {
    const text = brief.trim().slice(0, 2000);
    if (!text) return undefined;
    return runAction(() =>
      callRpc('dispatchSession', { projectId: session.projectId || project?.projectId, brief: text, targetSessionId: session.id })
    );
  };

  const blocks = [];
  if (state.status === 'loading') {
    blocks.push(h('div', { key: 'loading', className: 'sl-detail-note' }, t('sidebar.detail.loading')));
  } else if (state.status === 'failed') {
    blocks.push(
      h(
        'div',
        { key: 'failed', className: 'sl-detail-note' },
        t('sidebar.detail.failed'),
        ' ',
        h('button', { type: 'button', className: 'sl-text-btn', onClick: () => setAttempt((n) => n + 1) }, t('sidebar.detail.retry'))
      )
    );
  } else if (data) {
    if (data.evidence.length) {
      blocks.push(
        h(
          'div',
          { key: 'checks', className: 'sl-detail-block', 'data-block': 'checks' },
          h('div', { className: 'sl-detail-label' }, t('sidebar.detail.checks')),
          data.evidence.map((ev, i) => {
            const key = ev.id || `ev-${i}`;
            const isOpen = openOutput === key;
            return h(
              'div',
              { key, className: 'sl-ev' },
              h(
                'div',
                { className: 'sl-ev-row' },
                h(
                  'span',
                  { className: 'sl-ev-text', 'data-s': ev.status, title: ev.command },
                  h('span', { className: 'sl-ev-mark', 'aria-hidden': 'true' }, ev.status === 'failed' ? '✕' : ev.status === 'passed' ? '✓' : '·'),
                  ' ',
                  sbEvidenceText(ev, now)
                ),
                ev.id
                  ? h(
                      'button',
                      { type: 'button', className: 'sl-text-btn', 'aria-expanded': isOpen ? 'true' : 'false', onClick: () => setOpenOutput(isOpen ? '' : key) },
                      isOpen ? t('sidebar.detail.collapse') : t('sidebar.detail.viewOutput')
                    )
                  : null
              ),
              isOpen ? h(SbOutput, { t, sessionId: session.id, evidenceId: ev.id, callRpc, onClose: () => setOpenOutput('') }) : null
            );
          })
        )
      );
    }
    if (data.changes) {
      blocks.push(
        h(
          'div',
          { key: 'changes', className: 'sl-detail-block', 'data-block': 'changes' },
          h(
            'div',
            { className: 'sl-detail-label' },
            sbPlural(t, 'sidebar.detail.changes', data.changes.count, { added: data.changes.added, removed: data.changes.removed })
          ),
          data.changes.paths.length
            ? h('ul', { className: 'sl-path-list' }, data.changes.paths.map((p) => h('li', { key: p, title: p }, p)))
            : null
        )
      );
    }
    if (data.todo.length) {
      const statusKey = { completed: 'sidebar.detail.todo.completed', in_progress: 'sidebar.detail.todo.inProgress', pending: 'sidebar.detail.todo.pending' };
      blocks.push(
        h(
          'div',
          { key: 'todo', className: 'sl-detail-block', 'data-block': 'todo' },
          h('div', { className: 'sl-detail-label' }, t('sidebar.detail.todo')),
          h(
            'ul',
            { className: 'sl-plain-list' },
            data.todo.map((it, i) =>
              h(
                'li',
                { key: i, className: 'sl-todo', 'data-status': it.status },
                h('span', { className: 'sl-todo-status' }, t(statusKey[it.status])),
                h('span', { className: 'sl-todo-text', title: it.text }, it.text)
              )
            )
          )
        )
      );
    }
    if (data.folds.length) {
      blocks.push(
        h(
          'div',
          { key: 'folds', className: 'sl-detail-block', 'data-block': 'folds' },
          h('div', { className: 'sl-detail-label' }, t('sidebar.detail.folds')),
          h('ul', { className: 'sl-plain-list' }, data.folds.map((f, i) => h('li', { key: i, title: f }, f)))
        )
      );
    }
    if (!blocks.length) blocks.push(h('div', { key: 'empty', className: 'sl-detail-note' }, t('sidebar.detail.empty')));
  }

  const fixable = canFix(session);
  const dispatchable = canDispatch(session);
  return h(
    'div',
    { className: 'sl-detail', id: `sl-detail-${session.id}`, 'data-detail-for': session.id },
    blocks,
    h(
      'div',
      { className: 'sl-detail-actions' },
      h('button', { type: 'button', className: 'sl-btn-sm', 'data-action': 'open', onClick: () => navigate(session.id) }, t('sidebar.action.open')),
      fixable
        ? h(
            'button',
            { type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'fix', disabled: busy, onClick: fix },
            busy ? t('sidebar.action.working') : t('sidebar.action.fix')
          )
        : null,
      dispatchable && !dispatchOpen
        ? h(
            'button',
            { type: 'button', className: 'sl-btn-sm', 'data-action': 'dispatch', onClick: () => setDispatchOpen(true) },
            t('sidebar.action.dispatch')
          )
        : null
    ),
    dispatchable && dispatchOpen
      ? h(
          'div',
          { className: 'sl-dispatch-box', 'data-dispatch-box': 'true' },
          h('input', {
            className: 'sl-input',
            type: 'text',
            value: brief,
            maxLength: 2000,
            autoFocus: true,
            disabled: busy,
            placeholder: t('sidebar.action.dispatchPlaceholder'),
            'aria-label': t('sidebar.action.dispatchPlaceholder'),
            onChange: (e) => setBrief(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                e.preventDefault();
                void sendBrief();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setDispatchOpen(false);
              }
            },
          }),
          h(
            'button',
            { type: 'button', className: 'sl-btn-sm is-primary', disabled: busy || !brief.trim(), onClick: () => void sendBrief() },
            busy ? t('sidebar.action.working') : t('sidebar.action.dispatchSend')
          ),
          h(
            'button',
            { type: 'button', className: 'sl-btn-sm', disabled: busy, onClick: () => setDispatchOpen(false) },
            t('sidebar.action.dispatchCancel')
          )
        )
      : null,
    actionError ? h('div', { className: 'sl-inline-error', role: 'alert' }, actionError) : null
  );
}

/* --------------------------------------------------------------------- row */

function SbRow({ t, session, project, showProject, ctx }) {
  const { expandedId, setExpandedId, menuId, setMenuId, notice, navigate, rowNow, currentSessionId, settings, capabilities } = ctx;
  const expanded = expandedId === session.id;
  const menuOpen = menuId === session.id;
  const tone = sbStateTone(session.state);
  const line2 = sbLine2(t, session);
  const ratio = sbRatio(session, { currentSessionId, settings, capabilities });
  const branch = sbBranch(session);
  const time = sbFormatTime(t, session.lastActivityAt || session.stateAt, rowNow);
  const stateLabel = t(`sidebar.state.${session.state}`);
  const title = sbSessionTitle(t, session);
  const projectName = showProject && project ? (project.kind === SB_UNASSIGNED_KIND ? t('sidebar.project.unassigned') : project.name || '') : '';
  const canSave = sbCanSaveToMemory(session, project, { settings, capabilities });

  const toggle = () => {
    setMenuId('');
    setExpandedId(expanded ? '' : session.id);
  };

  return h(
    'div',
    {
      className: 'sl-row-wrap',
      'data-session-id': session.id,
      'data-state': session.state,
      'data-attention': tone && sbIsAttention(session.state) ? tone : undefined,
      'data-current': session.id === currentSessionId ? 'true' : undefined,
    },
    h(
      'div',
      {
        className: 'sl-row',
        role: 'button',
        tabIndex: 0,
        'aria-expanded': expanded ? 'true' : 'false',
        'aria-controls': expanded ? `sl-detail-${session.id}` : undefined,
        onClick: toggle,
        onKeyDown: (e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        },
      },
      h(
        'div',
        { className: 'sl-line1' },
        h('span', { className: 'sl-glyph', 'data-s': session.state, role: 'img', 'aria-label': stateLabel, title: stateLabel }, SB_GLYPHS[session.state]),
        projectName ? h('span', { className: 'sl-proj-prefix', title: projectName }, `${projectName} ·`) : null,
        h('span', { className: 'sl-title', title }, title),
        branch ? h('span', { className: 'sl-branch', title: branch }, branch) : null,
        ratio
          ? h(
              'span',
              {
                className: 'sl-ratio',
                'data-tone': ratio.tone,
                title: t('sidebar.ratio.title', { n: ratio.pct }),
                'aria-label': t('sidebar.ratio.title', { n: ratio.pct }),
              },
              `${ratio.pct}%`
            )
          : null,
        time ? h('span', { className: 'sl-time' }, time) : null
      ),
      h('div', { className: 'sl-line2', 'data-empty': line2.empty ? 'true' : 'false', title: line2.empty ? undefined : line2.text }, line2.text)
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'sl-more-btn',
        'aria-label': t('sidebar.more'),
        title: t('sidebar.more'),
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen ? 'true' : 'false',
        onClick: (e) => {
          e.stopPropagation();
          setMenuId(menuOpen ? '' : session.id);
        },
      },
      '⋯'
    ),
    menuOpen
      ? h(
          'div',
          {
            className: 'sl-menu',
            role: 'menu',
            onKeyDown: (e) => {
              if (e.key === 'Escape') setMenuId('');
            },
          },
          h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              className: 'sl-menu-item',
              onClick: () => {
                setMenuId('');
                navigate(session.id);
              },
            },
            t('sidebar.menu.open')
          ),
          // Phase 2 slot (§4.7): "save to memory" — sbCanSaveToMemory is false in Phase 1.
          canSave
            ? h(
                'button',
                { type: 'button', role: 'menuitem', className: 'sl-menu-item', disabled: session.milestoneSaved === true },
                session.milestoneSaved ? t('sidebar.menu.savedMemory') : t('sidebar.menu.saveMemory')
              )
            : null
        )
      : null,
    notice && notice.id === session.id ? h('div', { className: 'sl-row-notice', role: 'status' }, notice.text) : null,
    expanded ? h(SbDetail, { t, session, project, ctx }) : null
  );
}

function SbRows({ t, sessions, projects, showProject, ctx }) {
  return sessions.map((s) =>
    h(SbRow, { key: s.id, t, session: s, project: projects.get(s.projectId) || null, showProject, ctx })
  );
}

/* ---------------------------------------------------------------- sections */

function SbSection({ id, title, collapsible, collapsed, onToggle, children }) {
  return h(
    'section',
    { className: 'sl-sec', 'data-section': id },
    collapsible
      ? h(
          'button',
          {
            type: 'button',
            className: 'sl-sec-head is-toggle',
            'aria-expanded': collapsed ? 'false' : 'true',
            onClick: onToggle,
          },
          h('span', null, title),
          h('span', { className: 'sl-chev', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾')
        )
      : h('div', { className: 'sl-sec-head' }, title),
    collapsed ? null : children
  );
}

function SbCurrentView({ t, snapshot, ctx, goalOverride, onGoalSaved, collapsed, toggleCollapsed }) {
  const [showAll, setShowAll] = sbUseState(false);
  const projects = sbUseMemo(() => sbProjectsById(snapshot), [snapshot]);
  const v = sbUseMemo(() => sbCurrentView(snapshot, ctx.currentSessionId, ctx.resolvedProjectId), [snapshot, ctx.currentSessionId, ctx.resolvedProjectId]);

  if (!v.projectId) return h('div', { className: 'sl-empty' }, t('sidebar.empty.noProject'));

  const project = v.project || { projectId: v.projectId, name: '', kind: '' };
  let goal = project.goal || null;
  if (goalOverride && goalOverride.projectId === v.projectId && !(snapshot.revision > goalOverride.baseRevision)) {
    goal = goalOverride.goal;
  }
  const visibleRest = showAll ? v.rest : v.rest.slice(0, SB_LIST_LIMIT);
  const hidden = v.rest.length - visibleRest.length;
  const background = sbBackground(project, { settings: snapshot.settings, capabilities: snapshot.capabilities });

  return h(
    'div',
    { className: 'sl-view', 'data-view': 'current', 'data-project-id': v.projectId },
    v.unassigned ? null : h(SbGoal, { key: v.projectId, t, project, goal, callRpc: ctx.callRpc, onSaved: onGoalSaved }),
    v.attention.length
      ? h(
          SbSection,
          { id: 'attention', title: t('sidebar.section.attention', { n: v.attention.length }) },
          h(SbRows, { t, sessions: v.attention, projects, showProject: false, ctx })
        )
      : null,
    v.rest.length
      ? h(
          SbSection,
          { id: 'sessions', title: t('sidebar.section.sessions', { n: v.rest.length }) },
          h(SbRows, { t, sessions: visibleRest, projects, showProject: false, ctx }),
          hidden > 0
            ? h(
                'button',
                { type: 'button', className: 'sl-more-rows', onClick: () => setShowAll(true) },
                sbPlural(t, 'sidebar.showEarlier', hidden)
              )
            : null
        )
      : null,
    !v.attention.length && !v.rest.length ? h('div', { className: 'sl-empty' }, t('sidebar.empty.current')) : null,
    background
      ? h(
          SbSection,
          {
            id: 'background',
            title: t('sidebar.section.background', { n: background.items }),
            collapsible: true,
            collapsed: collapsed.background !== false,
            onToggle: () => toggleCollapsed('background', collapsed.background === false),
          },
          h('div', { className: 'sl-bg-body' }, background.text, h('div', { className: 'sl-bg-src' }, t('sidebar.background.source')))
        )
      : null
  );
}

function SbAllView({ t, snapshot, ctx, collapsed, toggleCollapsed }) {
  const projects = sbUseMemo(() => sbProjectsById(snapshot), [snapshot]);
  const v = sbUseMemo(() => sbAllView(snapshot), [snapshot]);
  const groups = [
    ['attention', 'sidebar.section.attention', v.attention],
    ['running', 'sidebar.section.running', v.running],
    ['done', 'sidebar.section.recentDone', v.done],
  ].filter(([, , list]) => list.length > 0);
  if (!groups.length) return h('div', { className: 'sl-view', 'data-view': 'all' }, h('div', { className: 'sl-empty' }, t('sidebar.empty.all')));
  return h(
    'div',
    { className: 'sl-view', 'data-view': 'all' },
    groups.map(([id, key, list]) =>
      h(
        SbSection,
        {
          key: id,
          id,
          title: t(key, { n: list.length }),
          collapsible: true,
          collapsed: collapsed[id] === true,
          onToggle: () => toggleCollapsed(id, !(collapsed[id] === true)),
        },
        h(SbRows, { t, sessions: list, projects, showProject: true, ctx })
      )
    )
  );
}

/* -------------------------------------------------------------------- root */

/**
 * Sidebar body. `feedState` comes from the shared module-level feed (§5.1); everything
 * the list shows is taken from `shown`, which stops following the feed while the list is
 * hovered or focused (§4.5) and catches up 150 ms after both end.
 */
function SlateSidebar(props) {
  const { t, locale, feed, feedState, callRpc, openSession, sessionId, useSessions, useWorkspaces } = props;
  const currentSessionId = typeof sessionId === 'string' ? sessionId : '';

  const hostById = typeof useSessions === 'function' ? useSessions((s) => s?.byId) : null;
  const archivedRaw = typeof useWorkspaces === 'function' ? useWorkspaces((w) => w?.archivedSessionIds) : null;
  const archived = sbUseMemo(() => sbToIdSet(archivedRaw), [archivedRaw]);

  const [view, setViewState] = sbUseState(() => (sbReadStorage(SB_VIEW_KEY, 'current') === 'all' ? 'all' : 'current'));
  const [collapsed, setCollapsed] = sbUseState(sbReadCollapsed);
  const [shown, setShown] = sbUseState(() => feedState.snapshot);
  const [rowNow, setRowNow] = sbUseState(() => Date.now());
  const [headerNow, setHeaderNow] = sbUseState(() => Date.now());
  const [expandedId, setExpandedId] = sbUseState('');
  const [menuId, setMenuId] = sbUseState('');
  const [notice, setNotice] = sbUseState(null);
  const [refreshing, setRefreshing] = sbUseState(false);
  const [refreshFailed, setRefreshFailed] = sbUseState(false);
  const [goalOverride, setGoalOverride] = sbUseState(null);

  const latestRef = sbUseRef(feedState.snapshot);
  const frozenRef = sbUseRef(false);
  const hoverRef = sbUseRef(false);
  const focusRef = sbUseRef(false);
  const releaseTimer = sbUseRef(null);
  const bodyRef = sbUseRef(null);
  latestRef.current = feedState.snapshot;

  // §4.2: "This project" follows the mounted session's working directory. A blank draft
  // is filtered out of the snapshot (§2.5.3), so ask the Host once per session id.
  const [resolved, setResolved] = sbUseState({ sessionId: '', projectId: '' });
  const mountedListed = Boolean(
    currentSessionId && Array.isArray(feedState.snapshot?.sessions) && feedState.snapshot.sessions.some((s) => s && s.id === currentSessionId)
  );
  const hasSnapshot = Boolean(feedState.snapshot);
  sbUseEffect(() => {
    if (!currentSessionId || mountedListed || !hasSnapshot || resolved.sessionId === currentSessionId) return undefined;
    let cancelled = false;
    Promise.resolve()
      .then(() => callRpc('resolveProject', { sessionId: currentSessionId }))
      .then(
        (value) => {
          if (!cancelled) setResolved({ sessionId: currentSessionId, projectId: typeof value?.projectId === 'string' ? value.projectId : '' });
        },
        () => {
          if (!cancelled) setResolved({ sessionId: currentSessionId, projectId: '' });
        }
      );
    return () => {
      cancelled = true;
    };
  }, [currentSessionId, mountedListed, hasSnapshot, resolved.sessionId, callRpc]);
  const resolvedProjectId = resolved.sessionId === currentSessionId ? resolved.projectId : '';

  // Follow the feed unless frozen. Nothing shown yet means nothing to hold still.
  const shownRef = sbUseRef(shown);
  shownRef.current = shown;
  sbUseEffect(() => {
    if (!frozenRef.current || !shownRef.current) setShown(feedState.snapshot);
  }, [feedState.snapshot]);

  const clearRelease = () => {
    if (releaseTimer.current !== null) {
      clearTimeout(releaseTimer.current);
      releaseTimer.current = null;
    }
  };
  // `data-frozen` on the list mirrors the freeze for tests and debugging; it is set on the
  // element directly so freezing itself never re-renders the list.
  const markFrozen = (value) => {
    frozenRef.current = value;
    if (bodyRef.current) bodyRef.current.setAttribute('data-frozen', value ? 'true' : 'false');
  };
  const freeze = () => {
    clearRelease();
    markFrozen(true);
  };
  const focusInside = () => {
    const el = bodyRef.current;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    return Boolean(el && active && el !== active && el.contains(active));
  };
  // Live pointer check: a missed pointerleave (content swapped under a still pointer) must
  // not leave the list frozen, so the flags are re-read from the DOM before releasing.
  const hoverInside = () => {
    const el = bodyRef.current;
    try {
      return Boolean(el && el.matches(':hover'));
    } catch {
      return hoverRef.current;
    }
  };
  const scheduleRelease = () => {
    clearRelease();
    releaseTimer.current = setTimeout(() => {
      releaseTimer.current = null;
      focusRef.current = focusInside();
      hoverRef.current = hoverInside();
      if (hoverRef.current || focusRef.current) return;
      markFrozen(false);
      setShown(latestRef.current);
      setRowNow(Date.now());
    }, SB_FREEZE_RELEASE_MS);
  };
  sbUseEffect(() => clearRelease, []);

  // Watchdog: a focused element that unmounts (e.g. the goal input after saving) fires no
  // blur in every engine, and a pointerleave can be missed; re-check every 500 ms so the
  // list never stays frozen with nothing hovered or focused.
  sbUseEffect(() => {
    const id = setInterval(() => {
      if (frozenRef.current && releaseTimer.current === null && !hoverInside() && !focusInside()) {
        hoverRef.current = false;
        focusRef.current = false;
        scheduleRelease();
      }
    }, 500);
    return () => clearInterval(id);
  }, []);

  // Clocks: header text always ticks; row times only tick while not frozen (§4.5).
  sbUseEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      setHeaderNow(now);
      if (!frozenRef.current) setRowNow(now);
    }, SB_TICK_MS);
    return () => clearInterval(id);
  }, []);

  sbUseEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(() => setNotice(null), SB_NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  sbUseEffect(() => {
    if (!refreshFailed) return undefined;
    const id = setTimeout(() => setRefreshFailed(false), SB_REFRESH_ERROR_MS);
    return () => clearTimeout(id);
  }, [refreshFailed]);

  // Close the overflow menu on any outside click.
  sbUseEffect(() => {
    if (!menuId) return undefined;
    const onDown = (e) => {
      const wrap = e.target && typeof e.target.closest === 'function' ? e.target.closest('.sl-row-wrap') : null;
      if (!wrap || wrap.getAttribute('data-session-id') !== menuId) setMenuId('');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [menuId]);

  const setView = (next) => {
    setViewState(next);
    setExpandedId('');
    setMenuId('');
    sbWriteStorage(SB_VIEW_KEY, next);
  };

  const toggleCollapsed = (id, value) => {
    setCollapsed((prev) => {
      const next = { ...prev, [id]: value };
      sbWriteStorage(SB_COLLAPSED_KEY, JSON.stringify(next));
      return next;
    });
  };

  const onRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await callRpc('refresh', feed?.clientId ? { clientId: feed.clientId } : {});
      if (feed && typeof feed.refreshNow === 'function') await feed.refreshNow();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  // FR-12: archived / deleted sessions get an in-place notice instead of a jump.
  const navigate = sbUseCallback(
    (id, opts = {}) => {
      if (!id) return;
      if (!opts.force) {
        if (archived.has(id)) {
          setNotice({ id, text: t('sidebar.nav.archived') });
          return;
        }
        if (hostById && typeof hostById === 'object' && Object.keys(hostById).length > 0 && !hostById[id]) {
          setNotice({ id, text: t('sidebar.nav.missing') });
          return;
        }
      }
      try {
        openSession(id);
      } catch {
        setNotice({ id, text: t('sidebar.nav.failed') });
      }
    },
    [archived, hostById, openSession, t]
  );

  const snapshot = shown;
  const protocol = sbProtocol();
  const ctx = {
    callRpc,
    navigate,
    expandedId,
    setExpandedId,
    menuId,
    setMenuId,
    notice,
    rowNow,
    currentSessionId,
    resolvedProjectId,
    settings: snapshot?.settings || {},
    capabilities: snapshot?.capabilities || {},
    now: rowNow,
    canFix: (s) => sbCanFix(s, { protocol, capabilities: snapshot?.capabilities }),
    canDispatch: (s) => sbCanDispatch(s, { protocol, capabilities: snapshot?.capabilities }),
  };

  const onGoalSaved = (projectId, goal) => {
    setGoalOverride({ projectId, goal, baseRevision: Number(latestRef.current?.revision) || 0 });
  };

  let body;
  if (!snapshot) {
    body = h('div', { className: 'sl-empty' }, feedState.failures >= 2 ? t('shell.unavailable') : t('shell.loading'));
  } else if (view === 'all') {
    body = h(SbAllView, { t, snapshot, ctx, collapsed, toggleCollapsed });
  } else {
    body = h(SbCurrentView, { t, snapshot, ctx, goalOverride, onGoalSaved, collapsed, toggleCollapsed });
  }

  return h(
    'div',
    {
      className: 'slate-root',
      'data-slate-shell': 'projects',
      'data-slate-session': currentSessionId,
      'data-slate-locale': locale,
      lang: locale,
    },
    h(SbHeader, {
      t,
      view,
      setView,
      snapshot: feedState.snapshot,
      failures: feedState.failures,
      headerNow,
      refreshing,
      refreshFailed,
      onRefresh,
    }),
    h(
      'div',
      {
        ref: bodyRef,
        className: 'sl-body',
        'data-frozen-scope': 'true',
        onPointerEnter: () => {
          hoverRef.current = true;
          freeze();
        },
        onPointerLeave: () => {
          hoverRef.current = false;
          if (!focusRef.current) scheduleRelease();
        },
        onFocus: () => {
          focusRef.current = true;
          freeze();
        },
        onBlur: (e) => {
          const next = e.relatedTarget;
          if (next && bodyRef.current && bodyRef.current.contains(next)) return;
          focusRef.current = false;
          if (!hoverRef.current) scheduleRelease();
        },
      },
      body
    )
  );
}
