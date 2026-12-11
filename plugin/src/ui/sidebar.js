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
// 知道了 lets the next newer snapshot through a hover freeze (§4.5); the pass lapses after this.
const SB_ACK_PASS_MS = 3000;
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

const SB_ERROR_KEYS = {
  'slate/state-unreadable': 'sidebar.error.stateUnreadable',
  'slate/state-newer': 'sidebar.error.stateNewer',
  'slate/rules-file-unreadable': 'sidebar.error.rulesUnreadable',
  'slate/history-incomplete': 'sidebar.error.historyIncomplete',
};

function sbErrorMessage(t, err) {
  const key = err && typeof err.code === 'string' ? SB_ERROR_KEYS[err.code] : '';
  if (key) return t(key);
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

/* --------------------------------------------------- away summary slot (§2.13, data: M11) */

/**
 * "You were away" banner (§4.2.1 ①). M9 places it; M11 computes `away` from the
 * snapshot and `localStorage('dsh-slate:away')`. Only non-zero parts are shown.
 * `away`: { durationText, done, verified, failing, errors, waiting, checklistFrom, checklistTo, reminders, unanswered }
 */
function SbAwayBanner({ t, away, onClose }) {
  if (!away) return null;
  const num = (n) => h('span', { className: 'sl-away-num' }, String(n));
  const parts = [];
  if (away.done > 0) parts.push(h('span', { key: 'done' }, ...sbAwayText(t, 'away.done', away.done, num), away.verified > 0 ? t('away.verified', { k: away.verified }) : null));
  if (away.failing > 0) parts.push(h('span', { key: 'failing', className: 'sl-away-err' }, ...sbAwayText(t, 'away.failing', away.failing, num)));
  if (away.errors > 0) parts.push(h('span', { key: 'errors', className: 'sl-away-err' }, ...sbAwayText(t, 'away.errors', away.errors, num)));
  if (away.waiting > 0) parts.push(h('span', { key: 'waiting' }, ...sbAwayText(t, 'away.waiting', away.waiting, num)));
  if (Number.isFinite(away.checklistFrom) && Number.isFinite(away.checklistTo) && away.checklistTo !== away.checklistFrom) {
    parts.push(h('span', { key: 'ck' }, t('away.checklist'), ' ', num(`${away.checklistFrom} → ${away.checklistTo}`)));
  }
  if (away.reminders > 0) parts.push(h('span', { key: 'rem' }, ...sbAwayText(t, 'away.reminders', away.reminders, num), away.unanswered > 0 ? t('away.unanswered', { u: away.unanswered }) : null));
  const joined = [];
  parts.forEach((p, i) => {
    if (i) joined.push(h('span', { key: `sep${i}`, className: 'sl-away-sep' }, ' · '));
    joined.push(p);
  });
  return h(
    'div',
    { className: 'sl-away', role: 'status', 'data-section': 'away' },
    h('div', { className: 'sl-away-main' }, h('div', { className: 'sl-away-title' }, t('away.title', { time: away.durationText || '' })), joined.length ? h('div', { className: 'sl-away-sum' }, joined) : null),
    h('button', { type: 'button', className: 'sl-away-x', 'aria-label': t('away.close'), title: t('away.close'), onClick: onClose }, '✕')
  );
}

/** `{n}` rendered as a monospace number inside a localized phrase. */
function sbAwayText(t, key, n, num) {
  const text = t(key, { n: '\u0000' });
  const [head, tail = ''] = text.split('\u0000');
  return [head, num(n), tail];
}

/* ------------------------------------------------------------- project card (§4.2.1 ②) */

const SB_CHECK_SVG = () =>
  h(
    'svg',
    { viewBox: '0 0 12 12', 'aria-hidden': 'true' },
    h('path', { d: 'M2.5 6.3l2.3 2.3 4.7-5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' })
  );

/** Text with `code` spans (hint copy quotes `- [ ]` / `- [x]`). */
function sbCodeText(text) {
  return String(text)
    .split('`')
    .map((part, i) => (i % 2 ? h('code', { key: i, className: 'sl-code' }, part) : part));
}

function sbBaseName(file) {
  const parts = String(file || '').split('/');
  return parts[parts.length - 1] || '';
}

function sbCkErrorText(t, err) {
  if (err?.code === 'slate/conflict') return t('checklist.error.conflict');
  if (err?.code === 'slate/invalid-file') return t('checklist.error.invalidFile');
  if (err?.code === 'slate/checklist-changed') return t('checklist.error.changed');
  return t('sidebar.action.failed', { message: sbErrorMessage(t, err) });
}

/** Inline "file (project-relative) + optional section" editor (§2.12.5). */
function SbChecklistSource({ t, project, ck, onWrite, onDone }) {
  const [file, setFile] = sbUseState(() => (ck?.manual && ck.file ? ck.file : ''));
  const [section, setSection] = sbUseState(() => (ck?.manual && ck.section ? ck.section : ''));
  const [busy, setBusy] = sbUseState(false);
  const [error, setError] = sbUseState('');
  const save = async () => {
    if (busy || !file.trim()) return;
    setBusy(true);
    setError('');
    try {
      const payload = { projectId: project.projectId, file: file.trim(), section: section.trim() || null };
      if (Number.isInteger(project.revision)) payload.revision = project.revision;
      await onWrite('setChecklistSource', payload);
      onDone(true);
    } catch (err) {
      setError(sbCkErrorText(t, err));
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
      e.preventDefault();
      void save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onDone(false);
    }
  };
  return h(
    'div',
    { className: 'sl-ck-source', 'data-ck-source': 'true' },
    h('input', { className: 'sl-input', type: 'text', value: file, maxLength: 200, autoFocus: true, disabled: busy, placeholder: t('checklist.source.file'), 'aria-label': t('checklist.source.file'), onChange: (e) => setFile(e.target.value), onKeyDown: onKey }),
    h('input', { className: 'sl-input', type: 'text', value: section, maxLength: 120, disabled: busy, placeholder: t('checklist.source.section'), 'aria-label': t('checklist.source.section'), onChange: (e) => setSection(e.target.value), onKeyDown: onKey }),
    h(
      'div',
      { className: 'sl-ck-source-actions' },
      h('button', { type: 'button', className: 'sl-btn-sm is-primary', disabled: busy || !file.trim(), onClick: () => void save() }, busy ? t('sidebar.action.working') : t('checklist.source.save')),
      h('button', { type: 'button', className: 'sl-btn-sm', disabled: busy, onClick: () => onDone(false) }, t('checklist.source.cancel')),
      ck?.manual
        ? h(
            'button',
            {
              type: 'button',
              className: 'sl-text-btn',
              disabled: busy,
              onClick: async () => {
                setBusy(true);
                setError('');
                try {
                  const payload = { projectId: project.projectId };
                  if (Number.isInteger(project.revision)) payload.revision = project.revision;
                  await onWrite('clearChecklistSource', payload);
                  onDone(true);
                } catch (err) {
                  setError(sbCkErrorText(t, err));
                } finally {
                  setBusy(false);
                }
              },
            },
            t('checklist.source.clear')
          )
        : null
    ),
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

/** One faint hint line with inline text buttons (§2.12.5). */
function SbChecklistHint({ t, project, ck, mode, ctx, onWrite, setNote }) {
  const [editing, setEditing] = sbUseState(false);
  const [busy, setBusy] = sbUseState(false);
  const [error, setError] = sbUseState('');
  const kind = mode;
  const markShown = () => onWrite('setChecklistHint', { projectId: project.projectId, kind, action: 'shown' }).catch(() => {});
  const ask = async (askKind) => {
    if (busy || !ctx.currentSessionId) return;
    setBusy(true);
    setError('');
    try {
      const res = await ctx.callRpc('askChecklist', { projectId: project.projectId, sessionId: ctx.currentSessionId, kind: askKind, locale: ctx.locale });
      const delivery = ['prompted', 'queued', 'board', 'spawned'].includes(res?.delivery) ? res.delivery : 'prompted';
      setNote(t(`checklist.ask.${delivery}`));
    } catch (err) {
      setError(sbCkErrorText(t, err));
    } finally {
      setBusy(false);
    }
  };
  const off = () => {
    setBusy(true);
    onWrite('setChecklistHint', { projectId: project.projectId, kind, action: 'off' })
      .catch((err) => setError(sbCkErrorText(t, err)))
      .finally(() => setBusy(false));
  };
  let text = '';
  if (kind === 'nofile') text = t('checklist.hint.nofile');
  else if (kind === 'nobox') text = t('checklist.hint.nobox', { file: ck.file || '' });
  else text = t('checklist.hint.nosection', { file: ck.file || '', section: ck.section || '' });
  const btn = (key, label, onClick, extra = {}) =>
    h('button', { key, type: 'button', className: 'sl-ck-hint-btn', 'data-hint-action': key, disabled: busy || extra.disabled, onClick }, label);
  const buttons = [];
  if (kind === 'nofile') buttons.push(btn('create', t('checklist.hint.create'), () => void ask('create'), { disabled: !ctx.currentSessionId || !ctx.canAsk }));
  if (kind === 'nobox') buttons.push(btn('organize', t('checklist.hint.organize'), () => void ask('organize'), { disabled: !ctx.currentSessionId || !ctx.canAsk }));
  buttons.push(btn('specify', kind === 'nosection' ? t('checklist.hint.respecify') : t('checklist.hint.specify'), () => setEditing(true)));
  buttons.push(btn('off', t('checklist.hint.off'), off));
  const joined = [];
  buttons.forEach((b, i) => {
    if (i) joined.push(h('span', { key: `d${i}`, className: 'sl-ck-hint-dot', 'aria-hidden': 'true' }, '·'));
    joined.push(b);
  });
  return h(
    'div',
    { className: 'sl-ck-hint-wrap', 'data-hint': kind },
    h('div', { className: 'sl-ck-hint', role: 'note' }, h('span', { className: 'sl-ck-hint-text' }, ...sbCodeText(text)), ' ', joined),
    editing
      ? h(SbChecklistSource, {
          t,
          project,
          ck,
          onWrite,
          onDone: (saved) => {
            setEditing(false);
            if (saved) void markShown();
          },
        })
      : null,
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

function SbChecklistItem({ t, item, ck, next, project, ctx, dispatchOpen, setDispatchOpen }) {
  const [brief, setBrief] = sbUseState('');
  const [busy, setBusy] = sbUseState(false);
  const [error, setError] = sbUseState('');
  const isNext = !item.done && item.index === next;
  const canGo = !item.done && !item.dispatched && ctx.canDispatchNew;
  // §2.12.4 (user 2026-12-02): fill the mounted session's composer, never send. Any item,
  // checked or not: the point is to correct what the item says.
  const canEdit = sbCanEditHere({ currentSessionId: ctx.currentSessionId, sessionProjectId: ctx.sessionProjectId, projectId: project.projectId, inputActions: ctx.inputActions });
  const editHere = () => {
    setError('');
    if (!sbInsertIntoComposer(ctx.inputActions, sbEditHereText(t, ck.file, item.text))) setError(t('checklist.editHere.busy'));
  };
  const open = () => {
    setBrief(t('checklist.dispatch.brief', { file: ck.file || '', n: item.index, text: item.text }));
    setError('');
    setDispatchOpen(item.index);
  };
  const send = async () => {
    const text = brief.trim().slice(0, 2000);
    if (!text || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await ctx.callRpc('dispatchSession', {
        projectId: project.projectId,
        brief: text,
        checklistItem: { file: ck.file, index: item.index, textHash: sbChecklistTextHash(item.text) },
      });
      setDispatchOpen(0);
      if (res && typeof res.sessionId === 'string' && res.sessionId) ctx.navigate(res.sessionId, { force: true });
    } catch (err) {
      setError(sbCkErrorText(t, err));
    } finally {
      setBusy(false);
    }
  };
  const row = h(
    'li',
    {
      key: `i${item.index}`,
      className: `sl-ck-item${isNext ? ' is-next' : ''}`,
      'data-index': item.index,
      'data-done': item.done ? 'true' : 'false',
      'data-next': isNext ? 'true' : undefined,
      tabIndex: canGo || canEdit ? 0 : undefined,
    },
    h('span', { className: 'sl-ck-box', 'aria-hidden': 'true' }, item.done ? SB_CHECK_SVG() : null),
    h('span', { className: 'sl-ck-text', title: item.text }, item.text),
    h('span', { className: 'sl-visually-hidden' }, item.done ? t('checklist.item.done') : t('checklist.item.open')),
    isNext ? h('span', { className: 'sl-ck-tag is-solid' }, t('checklist.next')) : null,
    item.dispatched ? h('span', { className: 'sl-ck-tag', 'data-tag': 'dispatched' }, t('checklist.dispatched')) : null,
    (canEdit || canGo) && dispatchOpen !== item.index
      ? h(
        'span',
        { className: 'sl-ck-acts' },
        canEdit ? h('button', { type: 'button', className: 'sl-ck-edit', 'data-action': 'ck-edit-here', onClick: editHere }, t('checklist.editHere')) : null,
        canGo ? h('button', { type: 'button', className: 'sl-ck-go', 'data-action': 'ck-dispatch', onClick: open }, t('checklist.dispatch.open')) : null
      )
      : null
  );
  const editError = error && dispatchOpen !== item.index
    ? h('li', { key: `e${item.index}`, className: 'sl-ck-dispatch', 'data-ck-edit-error': item.index }, h('div', { className: 'sl-inline-error', role: 'alert' }, error))
    : null;
  if (dispatchOpen !== item.index) return editError ? [row, editError] : row;
  return [
    row,
    h(
      'li',
      { key: `d${item.index}`, className: 'sl-ck-dispatch', 'data-ck-dispatch': item.index },
      h('span', { className: 'sl-ck-dispatch-label' }, t('checklist.dispatch.label')),
      h('textarea', {
        className: 'sl-textarea',
        rows: 3,
        value: brief,
        maxLength: 2000,
        autoFocus: true,
        disabled: busy,
        'aria-label': t('checklist.dispatch.label'),
        onChange: (e) => setBrief(e.target.value),
        onKeyDown: (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            setDispatchOpen(0);
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
        },
      }),
      h(
        'div',
        { className: 'sl-ck-dispatch-actions' },
        h('button', { type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'ck-dispatch-send', disabled: busy || !brief.trim(), onClick: () => void send() }, busy ? t('sidebar.action.working') : t('checklist.dispatch.send')),
        h('button', { type: 'button', className: 'sl-btn-sm', disabled: busy, onClick: () => setDispatchOpen(0) }, t('checklist.dispatch.cancel'))
      ),
      error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
    ),
  ];
}

/** Checklist middle window, progress row and "expand all" (§2.12.3). */
function SbChecklist({ t, project, ck, ctx, onWrite }) {
  const [all, setAll] = sbUseState(false);
  const [full, setFull] = sbUseState({ status: 'idle', items: [], truncated: false });
  const [dispatchOpen, setDispatchOpen] = sbUseState(0);
  const [editing, setEditing] = sbUseState(false);
  const fileKey = `${ck.file}|${ck.section || ''}|${ck.done}/${ck.total}`;

  sbUseEffect(() => {
    if (!all) return undefined;
    let alive = true;
    setFull((f) => ({ ...f, status: f.items.length ? 'ready' : 'loading' }));
    ctx
      .callRpc('getChecklist', { projectId: project.projectId })
      .then((res) => alive && setFull({ status: 'ready', items: Array.isArray(res?.items) ? res.items : [], truncated: res?.truncated === true }))
      .catch(() => alive && setFull({ status: 'failed', items: [], truncated: false }));
    return () => {
      alive = false;
    };
  }, [all, project.projectId, fileKey, ctx.callRpc]);

  const ratio = sbChecklistRatio(ck);
  const gaps = sbChecklistGaps(ck);
  const label = t('checklist.barLabel', { a: ck.done, b: ck.total });
  const pathTitle = ck.section ? `${ck.file} › ${ck.section}` : ck.file;
  const expand = () => setAll(true);
  const gap = (key, text) => h('li', { key, className: 'sl-ck-gap-li' }, h('button', { type: 'button', className: 'sl-ck-gap', 'data-gap': key, onClick: expand }, text));

  let items;
  if (all) {
    if (full.status === 'loading') items = [h('li', { key: 'loading', className: 'sl-ck-note' }, t('sidebar.detail.loading'))];
    else if (full.status === 'failed') items = [h('li', { key: 'failed', className: 'sl-ck-note' }, t('checklist.loadFailed'))];
    else items = full.items.map((it) => h(SbChecklistItem, { key: it.index, t, item: it, ck, next: ck.next, project, ctx, dispatchOpen, setDispatchOpen }));
  } else {
    items = [];
    if (gaps.allDone) items.push(gap('all-done', t('checklist.gap.allDone', { n: ck.total })));
    else if (gaps.before > 0) items.push(gap('before', gaps.beforeAllDone ? t('checklist.gap.beforeDone', { n: gaps.before }) : t('checklist.gap.before', { n: gaps.before })));
    for (const it of ck.window) items.push(h(SbChecklistItem, { key: it.index, t, item: it, ck, next: ck.next, project, ctx, dispatchOpen, setDispatchOpen }));
    if (!gaps.allDone && gaps.after > 0) items.push(gap('after', gaps.afterHasDone ? t('checklist.gap.after', { n: gaps.after }) : t('checklist.gap.afterOpen', { n: gaps.after })));
  }

  return h(
    'div',
    { className: 'sl-ck', 'data-checklist': 'ok' },
    h(
      'div',
      { className: 'sl-ck-prog' },
      h('span', { className: 'sl-ck-count' }, `${ck.done}/${ck.total}`),
      h('span', { className: 'slate-ck-bar', role: 'img', 'aria-label': label, title: label }, h('i', { style: { width: `${Math.round(ratio * 1000) / 10}%` } })),
      h('span', { className: 'sl-ck-file', title: pathTitle }, sbBaseName(ck.file)),
      all ? h('button', { type: 'button', className: 'sl-text-btn', 'data-action': 'ck-specify', onClick: () => setEditing((v) => !v) }, t('checklist.hint.specify')) : null,
      h('button', { type: 'button', className: 'sl-text-btn', 'data-action': 'ck-all', 'aria-expanded': all ? 'true' : 'false', onClick: () => { setAll(!all); setEditing(false); } }, all ? t('checklist.collapse') : t('checklist.expandAll'))
    ),
    editing ? h(SbChecklistSource, { t, project, ck, onWrite, onDone: () => setEditing(false) }) : null,
    h('ul', { className: `sl-ck-list${all ? ' is-all' : ''}` }, items),
    all && full.truncated ? h('div', { className: 'sl-ck-note' }, t('checklist.truncated')) : null,
    !all && ck.truncated ? h('div', { className: 'sl-ck-note' }, t('checklist.truncated')) : null
  );
}

function SbBackgroundLine({ t, background }) {
  const [open, setOpen] = sbUseState(false);
  const first = String(background.text).split(/(?<=[。！？.!?])\s*/)[0] || background.text;
  return h(
    'div',
    { className: 'sl-pc-bg-wrap', 'data-section': 'background' },
    h(
      'button',
      { type: 'button', className: 'sl-pc-bg', 'aria-expanded': open ? 'true' : 'false', onClick: () => setOpen(!open) },
      h('span', { className: 'sl-pc-bg-k' }, t('sidebar.background.label')),
      h('span', { className: 'sl-pc-bg-v' }, open ? '' : first),
      h('span', { className: 'sl-pc-bg-src' }, t('sidebar.background.source')),
      h('span', { className: 'sl-chev', 'aria-hidden': 'true' }, open ? '▾' : '▸')
    ),
    open ? h('div', { className: 'sl-bg-body' }, background.text) : null
  );
}

function SbProjectRulesDrawer({ t, project, ctx }) {
  const [open, setOpen] = sbUseState(false);
  const [state, setState] = sbUseState({ status: 'idle', rules: [], suggestions: [], fileError: false });
  const [busyId, setBusyId] = sbUseState('');
  const [error, setError] = sbUseState('');
  const rulesCount = Number.isFinite(project?.rulesCount) ? project.rulesCount : 0;
  const suggestionsCount = Number.isFinite(project?.suggestionsCount) ? project.suggestionsCount : 0;
  const fileError = Boolean(project?.rulesFileError || state.fileError);

  const load = sbUseCallback(() => {
    if (!project?.projectId) return undefined;
    let alive = true;
    setState((prev) => ({ ...prev, status: prev.rules.length || prev.suggestions.length ? 'ready' : 'loading' }));
    setError('');
    ctx.api
      .getRules({ projectId: project.projectId })
      .then((res) => {
        if (!alive) return;
        const rules = Array.isArray(res?.rules) ? res.rules : [];
        const suggestions = (Array.isArray(res?.suggestions) ? res.suggestions : []).filter((s) => !s.status || s.status === 'suggestion');
        setState({ status: 'ready', rules, suggestions, fileError: Boolean(res?.fileError) });
      })
      .catch((err) => {
        if (!alive) return;
        setState((prev) => ({ ...prev, status: 'failed' }));
        setError(sbErrorMessage(t, err));
      });
    return () => {
      alive = false;
    };
  }, [project?.projectId, ctx.api, t]);

  sbUseEffect(() => {
    if (!open) return undefined;
    return load();
  }, [open, load, rulesCount, suggestionsCount]);

  if (!project?.projectId || (rulesCount <= 0 && suggestionsCount <= 0 && !fileError)) return null;

  const act = async (id, fn) => {
    if (busyId) return;
    setBusyId(id);
    setError('');
    ctx.letNextThrough?.();
    try {
      await fn();
      load();
    } catch (err) {
      ctx.letNextThrough?.(false);
      setError(sbErrorMessage(t, err));
    } finally {
      setBusyId('');
    }
  };

  const sourceLabel = (rule) => {
    const kind = rule?.source?.kind;
    if (kind === 'learned') return t('project.rules.source.learned');
    if (kind === 'repo') return t('project.rules.source.repo');
    return t('project.rules.source.user');
  };

  return h(
    'div',
    { className: 'sl-rules-wrap', 'data-section': 'project-rules' },
    h(
      'button',
      {
        type: 'button',
        className: 'sl-rules-bar',
        'data-action': 'toggle-rules',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => setOpen((v) => !v),
      },
      h('span', { className: 'sl-rules-label' }, t('project.rules.btn', { n: rulesCount })),
      suggestionsCount > 0 ? h('span', { className: 'sl-rules-badge' }, t('project.rules.suggestions', { n: suggestionsCount })) : null,
      h('span', { className: 'sl-chev', 'aria-hidden': 'true' }, open ? '▾' : '▸')
    ),
    fileError ? h('div', { className: 'sl-rules-warn', role: 'status' }, t('project.rules.fileError')) : null,
    open
      ? h(
          'div',
          { className: 'sl-rules-drawer', 'data-rules-drawer': 'true' },
          state.status === 'loading' ? h('div', { className: 'sl-detail-note' }, t('sidebar.detail.loading')) : null,
          state.status === 'ready' && !state.suggestions.length && !state.rules.length
            ? h('div', { className: 'sl-detail-note' }, t('project.rules.empty'))
            : null,
          state.suggestions.length
            ? h(
                'div',
                { className: 'sl-rules-sec' },
                h('div', { className: 'sl-rules-sec-title' }, t('project.rules.suggestionsTitle')),
                state.suggestions.map((cand) => {
                  const cid = cand.id || cand.candidateId || '';
                  const text = sbRuleSummaryText(cand.rule || cand, t);
                  return h(
                    'div',
                    { key: cid || text, className: 'sl-rules-row', 'data-suggestion-id': cid },
                    h('span', { className: 'sl-rules-text', title: text }, text),
                    h(
                      'span',
                      { className: 'sl-rules-acts' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'sl-btn-sm is-primary',
                          'data-action': 'adopt-suggestion',
                          disabled: Boolean(busyId),
                          onClick: () => void act(cid, () => ctx.api.acceptSuggestion({ projectId: project.projectId, candidateId: cid })),
                        },
                        t('project.rules.adopt')
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'sl-text-btn',
                          'data-action': 'dismiss-suggestion',
                          disabled: Boolean(busyId),
                          onClick: () => void act(cid, () => ctx.api.dismissSuggestion({ projectId: project.projectId, candidateId: cid })),
                        },
                        t('project.rules.dismiss')
                      )
                    )
                  );
                })
              )
            : null,
          state.rules.length
            ? h(
                'div',
                { className: 'sl-rules-sec' },
                h('div', { className: 'sl-rules-sec-title' }, t('project.rules.activeTitle')),
                state.rules.map((rule) => {
                  const rid = rule.id || '';
                  const disabled = rule.enabled === false;
                  const readOnly = rule.source?.kind === 'repo';
                  const text = sbRuleSummaryText(rule, t);
                  return h(
                    'div',
                    { key: rid || text, className: `sl-rules-row${disabled ? ' is-disabled' : ''}`, 'data-rule-id': rid },
                    h('span', { className: 'sl-rules-text', title: text }, text),
                    h(
                      'span',
                      { className: 'sl-rules-acts' },
                      h('span', { className: 'sl-rules-tag' }, disabled ? t('project.rules.disabled') : sourceLabel(rule)),
                      !readOnly && rid
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'sl-text-btn',
                              'data-action': disabled ? 'restore-rule' : 'revoke-rule',
                              disabled: Boolean(busyId),
                              onClick: () =>
                                void act(rid, () =>
                                  disabled
                                    ? ctx.api.restoreRule({ scope: 'project', projectId: project.projectId, ruleId: rid })
                                    : ctx.api.revokeRule({ scope: 'project', projectId: project.projectId, ruleId: rid })
                                ),
                            },
                            disabled ? t('project.rules.restore') : t('project.rules.undo')
                          )
                        : null
                    )
                  );
                })
              )
            : null,
          error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
        )
      : null
  );
}

function SbProjectCard({ t, view, ctx, onWrite }) {
  const [note, setNoteState] = sbUseState('');
  const [modeOpen, setModeOpen] = sbUseState(false);
  const [modeBusy, setModeBusy] = sbUseState(false);
  const [modeError, setModeError] = sbUseState('');
  const [localMode, setLocalMode] = sbUseState(null);
  sbUseEffect(() => {
    if (!note) return undefined;
    const id = setTimeout(() => setNoteState(''), 6000);
    return () => clearTimeout(id);
  }, [note]);
  const project = view.project || { projectId: view.projectId, name: '', kind: '' };
  sbUseEffect(() => {
    setLocalMode(null);
    setModeOpen(false);
    setModeError('');
  }, [project.projectId]);
  const name = view.unassigned ? t('sidebar.project.unassigned') : project.name || '';
  const branch = sbBranch(view.mine && view.mine.branch ? view.mine : project);
  const count = Number.isFinite(project.sessionCount) ? project.sessionCount : 0;
  const countText = count > 0 ? sbPlural(t, 'project.sessions', count) : '';
  const mode = sbChecklistMode(project, view.unassigned);
  const ck = project.checklist;
  const background = sbBackground(project, { settings: ctx.settings, capabilities: ctx.capabilities });
  const mergedProject = localMode ? { ...project, ...localMode } : project;
  const modeInfo = sbProjectModeInfo(mergedProject);
  const showMode = !view.unassigned && Boolean(project.projectId);
  const modeText = modeInfo.isGeneral ? t('project.mode.general') : t('project.mode.code');
  const modeTitle = modeInfo.isAuto ? t('project.mode.autoTag', { mode: modeText }) : modeText;
  const pickMode = async (nextMode) => {
    if (modeBusy || !project.projectId) return;
    setModeBusy(true);
    setModeError('');
    ctx.letNextThrough?.();
    try {
      const res = await ctx.api.setProjectMode({ projectId: project.projectId, mode: nextMode });
      setLocalMode({
        mode: res?.mode || nextMode,
        detectedMode: res?.detectedMode || modeInfo.detectedMode,
        effectiveMode: res?.effectiveMode || (nextMode === 'auto' ? modeInfo.detectedMode : nextMode),
      });
      setModeOpen(false);
    } catch (err) {
      ctx.letNextThrough?.(false);
      setModeError(sbErrorMessage(t, err));
    } finally {
      setModeBusy(false);
    }
  };
  return h(
    'section',
    { className: 'sl-pcard', 'data-section': 'project', 'aria-label': name || t('sidebar.view.current') },
    h(
      'div',
      { className: 'sl-pc-top' },
      name ? h('span', { className: 'sl-pc-name', title: name }, name) : null,
      branch || countText
        ? h(
            'span',
            { className: 'sl-pc-meta' },
            branch ? h('span', { className: 'sl-pc-branch', title: branch }, branch) : null,
            branch && countText ? h('span', { className: 'sl-pc-sep', 'aria-hidden': 'true' }, ' · ') : null,
            countText ? h('span', { className: 'sl-pc-count' }, countText) : null
          )
        : null,
      showMode
        ? h(
            'button',
            {
              type: 'button',
              className: 'sl-mode-btn',
              'data-action': 'project-mode',
              'data-mode': modeInfo.effectiveMode,
              'data-auto': modeInfo.isAuto ? 'true' : 'false',
              'aria-expanded': modeOpen ? 'true' : 'false',
              title: modeTitle,
              onClick: () => setModeOpen((v) => !v),
            },
            modeText
          )
        : null
    ),
    showMode && modeOpen
      ? h(
          'div',
          { className: 'sl-mode-picker', role: 'group', 'aria-label': t('project.mode.label'), 'data-mode-picker': 'true' },
          h(
            'div',
            { className: 'sl-mode-opts' },
            [
              ['auto', t('project.mode.auto')],
              ['general', t('project.mode.general')],
              ['code', t('project.mode.code')],
            ].map(([val, label]) =>
              h(
                'button',
                {
                  key: val,
                  type: 'button',
                  className: 'sl-mode-opt',
                  'data-mode-choice': val,
                  'aria-pressed': modeInfo.mode === val ? 'true' : 'false',
                  disabled: modeBusy,
                  onClick: () => void pickMode(val),
                },
                label
              )
            )
          ),
          modeInfo.isGeneral ? h('div', { className: 'sl-mode-hint' }, t('project.mode.generalHint')) : null,
          modeError ? h('div', { className: 'sl-inline-error', role: 'alert' }, modeError) : null
        )
      : null,
    mode === 'list' ? h(SbChecklist, { key: `${project.projectId}|${ck.file}|${ck.section || ''}`, t, project, ck, ctx, onWrite }) : null,
    mode && mode !== 'list' ? h(SbChecklistHint, { key: `${project.projectId}|${mode}`, t, project, ck, mode, ctx, onWrite, setNote: setNoteState }) : null,
    note ? h('div', { className: 'sl-ck-note sl-ck-asknote', role: 'status' }, note) : null,
    !view.unassigned ? h(SbProjectRulesDrawer, { key: `rules-${project.projectId}`, t, project, ctx }) : null,
    background ? h(SbBackgroundLine, { t, background }) : null
  );
}

/* ---------------------------------------------------------- needs you: chips (§4.2.1 ③) */

function SbNeedChips({ t, sessions, projects, ctx, acked = [] }) {
  const [openId, setOpenId] = sbUseState('');
  const open = sessions.find((s) => s.id === openId) || null;
  return h(
    'section',
    { className: 'sl-sec sl-need', 'data-section': 'need' },
    h('div', { className: 'sl-sec-head' }, t('board.need', { n: sessions.length })),
    sessions.length === 0 ? null : h(
      'div',
      { className: 'sl-chips' },
      sessions.map((s) => {
        const title = sbSessionTitle(t, s);
        const up = sbIsEscalated(s);
        const stateLabel = t(`sidebar.state.${s.state}`);
        return h(
          'button',
          {
            key: s.id,
            type: 'button',
            className: 'sl-chip',
            'data-session-id': s.id,
            'data-escalated': up ? 'true' : undefined,
            'aria-expanded': openId === s.id ? 'true' : 'false',
            title: up ? `${title} · ${stateLabel} · ${t('remind.escalated')}` : `${title} · ${stateLabel}`,
            onClick: () => {
              ctx.setExpandedId('');
              setOpenId(openId === s.id ? '' : s.id);
            },
          },
          h('span', { className: 'sl-glyph', 'data-s': s.state, 'aria-hidden': 'true' }, SB_GLYPHS[s.state]),
          h('span', { className: 'sl-chip-t' }, title),
          up ? h('span', { className: 'sl-up', 'aria-label': t('remind.escalated') }, '↑') : null
        );
      })
    ),
    open
      ? h(
          'div',
          { className: 'sl-chip-open' },
          h(SbRow, { t, session: open, project: projects.get(open.projectId) || null, showProject: false, ctx, chipOpen: true }),
          h(SbInbox, { key: open.id, t, session: open, project: projects.get(open.projectId) || null, ctx })
        )
      : null,
    h(SbAckedGroup, { t, sessions: acked, ctx, variant: 'line' })
  );
}

/* ------------------------------------------------- inbox: in-place actions (§4.2.4, M11) */

/** Re-render when the Client's session status changes (or `uiSession` arrives / leaves). */
function sbUseUiStatus(holder) {
  const [, setTick] = sbUseState(0);
  sbUseEffect(() => {
    if (!holder || typeof holder.subscribe !== 'function') return undefined;
    let offStatus = () => {};
    const bind = () => {
      offStatus();
      offStatus = inboxSubscribe(holder.get(), () => setTick((n) => n + 1));
      setTick((n) => n + 1);
    };
    bind();
    const offHolder = holder.subscribe(bind);
    return () => {
      offHolder();
      offStatus();
    };
  }, [holder]);
  return holder && typeof holder.get === 'function' ? holder.get() : null;
}

/** "Resume" (§4.4): the fixed request to an interrupted session. */
function SbResumeButton({ t, session, project, ctx, setNote, setError }) {
  const [busy, setBusy] = sbUseState(false);
  if (session.state !== 'interrupted' || !ctx.canDispatchNew) return null;
  const elsewhere = session.elsewhere === true;
  const go = async () => {
    if (busy || elsewhere) return;
    setBusy(true);
    setError('');
    try {
      await ctx.callRpc('dispatchSession', { projectId: session.projectId || project?.projectId, targetSessionId: session.id, resume: true, brief: '', locale: ctx.locale });
      setNote(t('inbox.resumed'));
    } catch (err) {
      setError(err?.code === 'slate/session-elsewhere' ? t('inbox.resumeElsewhere') : t('sidebar.action.failed', { message: sbErrorMessage(t, err) }));
    } finally {
      setBusy(false);
    }
  };
  return h(
    'button',
    { type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'resume', disabled: busy || elsewhere, title: elsewhere ? t('inbox.resumeElsewhere') : undefined, onClick: () => void go() },
    busy ? t('inbox.working') : t('inbox.resume')
  );
}

/** One question of an in-place answer: single choice = button group, multi = check boxes. */
function SbInboxQuestion({ q, picked, disabled, onPick }) {
  const set = new Set(picked || []);
  return h(
    'fieldset',
    { className: 'sl-ib-q', 'data-question-id': q.id, disabled },
    h('legend', { className: 'sl-ib-qt' }, q.header ? h('span', { className: 'sl-ib-qh' }, `${q.header} · `) : null, q.question),
    h(
      'div',
      { className: 'sl-ib-opts', role: q.multiSelect ? 'group' : 'radiogroup' },
      q.options.map((o) =>
        q.multiSelect
          ? h(
              'label',
              { key: o.label, className: 'sl-ib-check', title: o.description || undefined },
              h('input', { type: 'checkbox', checked: set.has(o.label), onChange: (e) => onPick(o.label, e.target.checked) }),
              h('span', null, o.label)
            )
          : h(
              'button',
              { key: o.label, type: 'button', role: 'radio', className: 'sl-ib-opt', 'aria-checked': set.has(o.label) ? 'true' : 'false', title: o.description || undefined, onClick: () => onPick(o.label, true) },
              o.label
            )
      )
    )
  );
}

/* ------------------------------- 0.2.2: failing / error rows (NOTES 「知道了」「在原会话修复」) */

const SB_PREVIEW_DELAY_MS = 400;

/**
 * Buttons of a failing / error / 「要你看」 row: 知道了 (text button, leftmost) · the secondary
 * fix (outlined) · the primary fix (filled, always rightmost; `sbFixLayout`), a small note
 * under them, and the prompt preview while 「在原会话修复 / 处理」 is hovered.
 * - `ack`: `{ endpoint, payload }` for 知道了, or null;
 * - `here`: `{ causeId, busy, elsewhere }` (`sbFixHere` / `sbHandleHere`) and `hereLabel`;
 * - `fresh`: `{ label, endpoint, payload, action }` for the new-session button, or null;
 * - `menu`: extra `{ label, endpoint, payload, action }` items behind 「⋯」 (decision 14).
 */
function SbFixActions({ t, session, ctx, ack, here, hereLabel, fresh, menu = [] }) {
  const [busy, setBusy] = sbUseState('');
  const [sent, setSent] = sbUseState(false);
  const [error, setError] = sbUseState('');
  const [menuOpen, setMenuOpen] = sbUseState(false);
  const [preview, setPreview] = sbUseState({ open: false, text: '', loading: false });
  const timer = sbUseRef(null);
  const cache = sbUseRef('');
  sbUseEffect(() => () => clearTimeout(timer.current), []);
  const layout = sbFixLayout(session, { here, fresh: Boolean(fresh) }, { settings: ctx.settings, capabilities: ctx.capabilities });
  const herePayload = { sessionId: session.id, locale: ctx.locale, ...(here && here.causeId ? { causeId: here.causeId } : {}) };

  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (err) {
      const code = err?.code || '';
      setError(code === 'slate/session-busy' ? t('sidebar.fix.running') : code === 'slate/session-elsewhere' ? t('inbox.resumeElsewhere') : t('sidebar.action.failed', { message: sbErrorMessage(t, err) }));
    } finally {
      setBusy('');
    }
  };
  const doAck = () =>
    run('ack', async () => {
      ctx.letNextThrough?.();
      try {
        await ctx.callRpc(ack.endpoint, ack.payload);
      } catch (err) {
        ctx.letNextThrough?.(false);
        throw err;
      }
    });
  const doHere = () =>
    run('here', async () => {
      setPreview({ open: false, text: cache.current, loading: false });
      const res = await ctx.callRpc('dispatchFixInPlace', herePayload);
      setSent(true);
      ctx.navigate((res && res.sessionId) || session.id, { force: true });
    });
  const doCall = (item) =>
    run(item.action, async () => {
      const res = await ctx.callRpc(item.endpoint, item.payload);
      if (res && typeof res.sessionId === 'string' && res.sessionId) ctx.navigate(res.sessionId, { force: true });
    });

  const showPreview = () => {
    clearTimeout(timer.current);
    if (!here || layout.hereDisabled || sent) return;
    timer.current = setTimeout(() => {
      if (cache.current) {
        setPreview({ open: true, text: cache.current, loading: false });
        return;
      }
      setPreview({ open: true, text: '', loading: true });
      ctx.callRpc('dispatchFixInPlace', { ...herePayload, preview: true }).then(
        (res) => {
          cache.current = typeof res?.prompt === 'string' ? res.prompt : '';
          setPreview((p) => (p.open ? { open: true, text: cache.current, loading: false } : p));
        },
        () => setPreview({ open: false, text: '', loading: false })
      );
    }, SB_PREVIEW_DELAY_MS);
  };
  const hidePreview = () => {
    clearTimeout(timer.current);
    setPreview((p) => (p.open ? { ...p, open: false } : p));
  };

  const buttons = [];
  if (ack) buttons.push(h('button', { key: 'ack', type: 'button', className: 'sl-text-btn', 'data-action': 'ack', disabled: Boolean(busy), onClick: () => void doAck() }, t('board.remindLog.ack')));
  for (const k of layout.order) {
    const primary = layout.primary === k;
    if (k === 'here') {
      buttons.push(
        h(
          'button',
          {
            key: 'here',
            type: 'button',
            className: `sl-btn-sm${primary ? ' is-primary' : ''}`,
            'data-action': 'fix-here',
            disabled: Boolean(busy) || sent || layout.hereDisabled,
            title: layout.hereDisabled ? (layout.note?.kind === 'elsewhere' ? t('inbox.resumeElsewhere') : t('sidebar.fix.running')) : undefined,
            onMouseEnter: showPreview,
            onMouseLeave: hidePreview,
            onFocus: showPreview,
            onBlur: hidePreview,
            onClick: () => void doHere(),
          },
          sent ? t('sidebar.fix.sent') : busy === 'here' ? t('inbox.working') : hereLabel
        )
      );
    } else if (fresh) {
      buttons.push(
        h(
          'button',
          { key: 'fresh', type: 'button', className: `sl-btn-sm${primary ? ' is-primary' : ''}`, 'data-action': fresh.action, disabled: Boolean(busy), onClick: () => void doCall(fresh) },
          busy === fresh.action ? t('inbox.working') : fresh.label
        )
      );
    }
  }
  if (menu.length) {
    buttons.push(
      h(
        'span',
        { key: 'more', className: 'sl-fix-more' },
        h('button', { type: 'button', className: 'sl-btn-sm', 'data-action': 'more', 'aria-haspopup': 'menu', 'aria-expanded': menuOpen ? 'true' : 'false', 'aria-label': t('sidebar.more'), title: t('sidebar.more'), onClick: () => setMenuOpen(!menuOpen) }, '⋯'),
        menuOpen
          ? h(
              'div',
              { className: 'sl-menu sl-fix-menu', role: 'menu', onKeyDown: (e) => e.key === 'Escape' && setMenuOpen(false) },
              menu.map((item) =>
                h('button', { key: item.action, type: 'button', role: 'menuitem', className: 'sl-menu-item', 'data-action': item.action, disabled: Boolean(busy), onClick: () => { setMenuOpen(false); void doCall(item); } }, item.label)
              )
            )
          : null
      )
    );
  }
  let note = '';
  if (layout.note?.kind === 'running') note = t('sidebar.fix.running');
  else if (layout.note?.kind === 'elsewhere') note = t('inbox.resumeElsewhere');
  else if (layout.note?.kind === 'ctxHigh') note = t('sidebar.fix.ctxHigh', { pct: layout.note.pct });
  const head = t('sidebar.fix.previewHead', { target: '\u0000' }).split('\u0000');
  return h(
    'div',
    { className: 'sl-fix', 'data-fix-for': session.id },
    h('div', { className: 'sl-ib-actions' }, buttons),
    note ? h('div', { className: 'sl-fix-note', 'data-note': layout.note.kind }, note) : null,
    preview.open
      ? h(
          'div',
          { className: 'sl-fix-preview', role: 'tooltip', 'data-preview-for': session.id },
          h('div', { className: 'sl-fix-preview-head' }, head[0], h('b', null, t('sidebar.fix.previewTarget')), head[1] || ''),
          h('pre', { className: 'sl-fix-preview-text' }, preview.loading ? t('sidebar.fix.previewLoading') : preview.text)
        )
      : null,
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

/**
 * The failure of a failing / error row in three layers (NOTES 「收件箱内容改成三层」):
 * 1. 「未通过」/「报错」 + what happened; 2. the red outlined tag 「✕ exit 1」/「! 报错」 + time;
 * the whole command / error text in a monospace block (≤ 3 lines); 3. the small hint (how it
 * goes away, when to press 知道了). `meta` replaces the time line's tail; `hint` false drops it.
 */
function SbFailureBlock({ t, session, kind, failingEsc, project, ctx, meta = '', hint = true }) {
  const now = ctx.rowNow;
  if (kind === 'error') {
    const raw = typeof session.line2?.text === 'string' ? session.line2.text.trim() : '';
    return h(
      'div',
      { className: 'sl-ib-block sl-fail', 'data-inbox': 'error' },
      h('div', { className: 'sl-ib-l1' }, h('span', { className: 'sl-ib-kind' }, t('inbox.error.title')), t('inbox.error.what')),
      h('div', { className: 'sl-rl-st' }, h('span', { className: 'sl-tag', 'data-tone': 'fail' }, h('span', { className: 'sl-tag-ic', 'aria-hidden': 'true' }, '!'), t('inbox.error.title')), h('span', { className: 'sl-rl-when' }, sbFormatClock(session.stateAt, now))),
      raw ? h('code', { className: 'sl-code is-wrap', title: raw }, raw) : null,
      hint ? h('div', { className: 'sl-rl-hint' }, t('inbox.hint.error')) : null
    );
  }
  const f = session.failure || null;
  const code = f && Number.isInteger(f.exitCode) ? f.exitCode : null;
  const when = [sbFormatClock(f?.at || session.stateAt, now)];
  if (meta) when.push(meta);
  else if (f && f.nth >= 2) when.push(t('inbox.failing.nth', { n: f.nth }));
  const command = f?.command || (typeof session.line2?.text === 'string' ? session.line2.text.replace(/^exit -?\d+ · /, '') : '');
  let lead = '';
  if (failingEsc) {
    const n = Number.isInteger(failingEsc.attempt) ? failingEsc.attempt : 1;
    const times = sbCauseTimes(project, session.id, failingEsc.causeId, ctx.locale === 'en' ? ', ' : '、', now);
    lead = t('inbox.hint.failingHanded', { n, times: times && n > 1 ? t('inbox.hint.times', { times }) : '' });
  } else {
    lead = sbRemindOn(ctx.settings) ? t('inbox.hint.failingDirect') : t('inbox.hint.failingOff');
  }
  return h(
    'div',
    { className: 'sl-ib-block sl-fail', 'data-inbox': 'failing' },
    h('div', { className: 'sl-ib-l1' }, h('span', { className: 'sl-ib-kind' }, t('inbox.failing.title')), t('inbox.failing.what')),
    h(
      'div',
      { className: 'sl-rl-st' },
      h('span', { className: 'sl-tag', 'data-tone': 'fail' }, h('span', { className: 'sl-tag-ic', 'aria-hidden': 'true' }, '✕'), code === null ? t('inbox.failing.title') : `exit ${code}`),
      h('span', { className: 'sl-rl-when' }, when.filter(Boolean).join(' · '))
    ),
    command ? h('code', { className: 'sl-code is-wrap', title: command }, command) : null,
    hint ? h('div', { className: 'sl-rl-hint' }, `${lead}${t('inbox.hint.failingWhen')}`) : null
  );
}

/**
 * 「已处理 N」 at the bottom of 需要确认 (NOTES decision 4): sessions whose failing / error the
 * user acknowledged, grey, until their next turn. `variant` `line` (project board: one line,
 * the tag on the right) or `row` (All: a compressed two-line row, what it was after the tag).
 * A click opens the session.
 */
function SbAckedGroup({ t, sessions, ctx, variant = 'line', showProject = false, projects = null }) {
  if (!sessions.length) return null;
  return h(
    'div',
    { className: 'sl-acked', 'data-variant': variant },
    h('div', { className: 'sl-rl-group' }, t('board.remindLog.done', { n: sessions.length })),
    sessions.map((s) => {
      const title = sbSessionTitle(t, s);
      const tag = `✓ ${t('remind.tag.acked', { time: sbFormatClock(s.ackedAt, ctx.rowNow) })}`;
      const project = showProject && projects ? projects.get(s.projectId) : null;
      const prefix = project ? (project.kind === SB_UNASSIGNED_KIND ? t('sidebar.project.unassigned') : project.name || '') : '';
      const line2 = sbLine2(t, { ...s, state: s.ackedState });
      return h(
        'button',
        { key: s.id, type: 'button', className: 'sl-acked-row', 'data-session-id': s.id, 'data-acked': s.ackedState, onClick: () => ctx.navigate(s.id) },
        h(
          'span',
          { className: 'sl-acked-l1' },
          h('span', { className: 'sl-glyph', 'aria-hidden': 'true' }, SB_GLYPHS[s.ackedState]),
          prefix ? h('span', { className: 'sl-proj-prefix' }, `${prefix} ·`) : null,
          h('span', { className: 'sl-acked-t', title }, title),
          variant === 'line' ? h('span', { className: 'sl-acked-tag' }, tag) : h('span', { className: 'sl-time' }, sbFormatTime(t, s.ackedAt, ctx.rowNow))
        ),
        variant === 'row' ? h('span', { className: 'sl-acked-l2' }, line2.empty ? tag : `${tag} · ${line2.text}`) : null
      );
    })
  );
}

/**
 * The inbox / detail parts of a failing or error row (0.2.2): the failure block, the 「要你看」
 * block when the session also has an escalated reminder of another kind (one 知道了 for both,
 * decision 3; 开新会话接手 behind 「⋯」, decision 14), and `SbFixActions`.
 */
function sbFixParts({ t, session, project, ctx, target }) {
  const escalated = sbEscalatedEntries(project, session);
  const failingEsc = sbEscalatedFailing(session) || escalated.find((e) => e.kind === 'failing') || null;
  const other = escalated.find((e) => e.kind !== 'failing') || null;
  const blocks = [];
  if (target.kind === 'error') blocks.push(h(SbFailureBlock, { key: 'fail', t, session, kind: 'error', project, ctx }));
  else {
    const meta = other && failingEsc ? t('inbox.failing.remindedShort', { n: Number.isInteger(failingEsc.attempt) ? failingEsc.attempt : 1 }) : '';
    blocks.push(h(SbFailureBlock, { key: 'fail', t, session, kind: 'failing', failingEsc, project, ctx, meta, hint: !other }));
  }
  if (other) blocks.push(sbEscalatedBlock({ t, r: other, both: target.kind === 'failing' }));
  const fixHere = ctx.fixHere(session);
  const here = fixHere ? { ...fixHere, causeId: target.kind === 'failing' ? (failingEsc?.causeId || fixHere.causeId || null) : null } : null;
  const fresh = ctx.canFix(session) ? { label: t('sidebar.action.fix'), endpoint: 'dispatchFix', payload: { sessionId: session.id }, action: 'fix' } : null;
  const menu = [];
  if (other && sbCanTakeover(ctx, session, other)) menu.push({ label: t('inbox.takeover'), endpoint: 'spawnTakeover', payload: { sessionId: session.id, causeId: other.causeId }, action: 'takeover' });
  const actions = h(SbFixActions, {
    key: 'fix',
    t,
    session,
    ctx,
    ack: { endpoint: 'acknowledgeState', payload: { sessionId: session.id } },
    here,
    hereLabel: t('sidebar.action.fixHere'),
    fresh,
    menu,
  });
  return { blocks, actions };
}

/** 「开新会话接手」: the setting is 「开新会话接手」, the session runs in this window, a cause id. */
function sbCanTakeover(ctx, session, r) {
  return ctx.settings?.otherSessionAction === 'spawn' && session.live === true && typeof r?.causeId === 'string' && Boolean(r.causeId) && ctx.canDispatchNew && !session.takenOverBy;
}

/** The 「↑ 要你看」 block (0.2.1 three layers); `both`: its hint says one 知道了 clears both. */
function sbEscalatedBlock({ t, r, both = false }) {
  const w = sbReminderWording(t, r, { status: 'handed', where: 'inbox' });
  const summary = sbSummaryParts(r);
  let hint = w ? sbRenderParts(w.hint) : null;
  if (both) {
    const v = { ...(sbSummaryParse(r)?.values || {}) };
    hint = sbRenderParts(sbFillParts(t('inbox.hint.both', { when: t(`remind.when.${r.kind === 'stale' && !v.cmd ? 'staleBare' : r.kind}`) }), v));
  }
  return h(
    'div',
    { key: 'esc', className: 'sl-ib-block', 'data-inbox': 'escalated' },
    h('div', { className: 'sl-ib-l1' }, h('span', { className: 'sl-ib-kind' }, sbReminderKind(t, r.kind)), sbRenderParts(summary)),
    w ? h('div', { className: 'sl-rl-st' }, h(SbTag, { tone: 'handed', t }), h('span', { className: 'sl-rl-lead' }, sbRenderParts(w.lead)), ' ', sbRenderParts(w.ask)) : null,
    hint ? h('div', { className: 'sl-rl-hint' }, hint) : null
  );
}

/**
 * Action area under the open "Needs you" row (§4.2.4). Approvals and questions are answered
 * in place only through src/inbox.js; anything it cannot read (no `uiSession`, unverified
 * host version, wrong shape, a session in another process) leaves "Open session" only.
 */
function SbInbox({ t, session, project, ctx }) {
  const uiSession = sbUseUiStatus(ctx.uiSessionHolder);
  const [pending, setPending] = sbUseState(null);
  const [note, setNote] = sbUseState('');
  const [error, setError] = sbUseState('');
  const [selections, setSelections] = sbUseState({});
  const [moreReason, setMoreReason] = sbUseState(false);
  const [busy, setBusy] = sbUseState(false);
  const asks = session.state === 'approval' || session.state === 'question';
  const read = asks ? inboxRead(uiSession, session.id, ctx.capabilities?.hostVersion) : null;
  const readKey = read ? read.key : '';

  // After a click: done when the request is gone or replaced; no change in 3 s → say so.
  sbUseEffect(() => {
    if (!pending) return undefined;
    if (readKey !== pending.key) {
      setPending(null);
      return undefined;
    }
    const id = setTimeout(() => {
      setPending(null);
      setError(t('inbox.noEffect'));
    }, Math.max(0, pending.at + INBOX_SETTLE_MS - Date.now()));
    return () => clearTimeout(id);
  }, [pending, readKey]);
  sbUseEffect(() => setSelections({}), [readKey]);

  const act = async (fn) => {
    if (!read || pending) return;
    setError('');
    setPending({ key: read.key, at: Date.now() });
    try {
      await fn();
    } catch {
      setPending(null);
      setError(t('inbox.noEffect'));
    }
  };
  const call = async (endpoint, payload) => {
    if (busy) return;
    setBusy(true);
    setError('');
    const ack = endpoint === 'acknowledgeReminder';
    if (ack) ctx.letNextThrough?.();
    try {
      const res = await ctx.callRpc(endpoint, payload);
      if (res && typeof res.sessionId === 'string' && res.sessionId) ctx.navigate(res.sessionId, { force: true });
    } catch (err) {
      if (ack) ctx.letNextThrough?.(false);
      setError(t('sidebar.action.failed', { message: sbErrorMessage(t, err) }));
    } finally {
      setBusy(false);
    }
  };
  const working = Boolean(pending);
  const openBtn = (label = t('sidebar.action.open')) => h('button', { key: 'open', type: 'button', className: 'sl-btn-sm', 'data-action': 'open', onClick: () => ctx.navigate(session.id) }, label);
  const blocks = [];
  const buttons = [];

  // 0.2.2: a failing / error row (and an escalated failing whose state moved on): three
  // layers, 知道了 · secondary fix · primary fix; 打开会话 is the session row above.
  const target = sbFixTarget(session);
  if (target && !asks && session.state !== 'interrupted') {
    const parts = sbFixParts({ t, session, project, ctx, target });
    return h(
      'div',
      { className: 'sl-inbox', 'data-inbox-for': session.id, 'data-inbox-mode': 'fix' },
      parts.blocks,
      parts.actions,
      session.takenOverBy ? h('div', { className: 'sl-ib-note' }, t('remind.takenOverBy', { title: ctx.titleOf(session.takenOverBy) || session.takenOverBy })) : null
    );
  }
  // 0.2.2: a 「要你看」 row alone (state not needing you): 知道了 · 开新会话接手 · 在原会话处理.
  if (!asks && session.state !== 'interrupted' && session.state !== 'error' && session.state !== 'failing' && sbIsEscalated(session) && session.reminder) {
    const r = session.reminder;
    const here = ctx.handleHere(session, r);
    const fresh = sbCanTakeover(ctx, session, r) ? { label: t('inbox.takeover'), endpoint: 'spawnTakeover', payload: { sessionId: session.id, causeId: r.causeId }, action: 'takeover' } : null;
    return h(
      'div',
      { className: 'sl-inbox', 'data-inbox-for': session.id, 'data-inbox-mode': 'escalated' },
      sbEscalatedBlock({ t, r }),
      h(SbFixActions, {
        t,
        session,
        ctx,
        ack: sbCanAcknowledge(r) ? { endpoint: 'acknowledgeReminder', payload: { sessionId: session.id, causeId: r.causeId } } : null,
        here,
        hereLabel: t('inbox.handleHere'),
        fresh,
      }),
      session.takenOverBy ? h('div', { className: 'sl-ib-note' }, t('remind.takenOverBy', { title: ctx.titleOf(session.takenOverBy) || session.takenOverBy })) : null
    );
  }

  if (session.state === 'approval') {
    if (read) {
      const long = read.reason.split('\n').length > 3 || read.reason.length > 160;
      blocks.push(
        h(
          'div',
          { key: 'ap', className: 'sl-ib-block', 'data-inbox': 'approval' },
          h('div', { className: 'sl-ib-label' }, t('inbox.approval', { tool: read.toolName })),
          read.reason ? h('pre', { className: `sl-ib-reason${moreReason ? ' is-open' : ''}` }, read.reason) : null,
          read.reason && long ? h('button', { type: 'button', className: 'sl-text-btn', onClick: () => setMoreReason(!moreReason) }, moreReason ? t('sidebar.detail.collapse') : t('inbox.more')) : null
        )
      );
      buttons.push(
        h('button', { key: 'allow', type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'allow-once', disabled: working, onClick: () => void act(() => inboxAnswerApproval(read, 'allowed-once')) }, working ? t('inbox.working') : t('inbox.allowOnce')),
        h('button', { key: 'reject', type: 'button', className: 'sl-btn-sm', 'data-action': 'reject', disabled: working, onClick: () => void act(() => inboxAnswerApproval(read, 'rejected')) }, t('inbox.reject'))
      );
    }
    buttons.push(openBtn());
  } else if (session.state === 'question') {
    if (read && read.inline) {
      const batch = inboxBuildAnswers(read.questions, selections);
      blocks.push(
        h(
          'div',
          { key: 'q', className: 'sl-ib-block', 'data-inbox': read.kind },
          read.questions.map((q) =>
            h(SbInboxQuestion, {
              key: q.id,
              q,
              picked: selections[q.id],
              disabled: working,
              onPick: (label, on) =>
                setSelections((cur) => {
                  const prev = Array.isArray(cur[q.id]) ? cur[q.id] : [];
                  const next = q.multiSelect ? (on ? [...new Set([...prev, label])] : prev.filter((l) => l !== label)) : [label];
                  return { ...cur, [q.id]: next };
                }),
            })
          )
        )
      );
      buttons.push(
        h('button', { key: 'submit', type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'submit', disabled: working || !batch, onClick: () => void act(() => inboxAnswerQuestion(read, batch)) }, working ? t('inbox.working') : t('inbox.submit'))
      );
      if (read.canSkip) buttons.push(h('button', { key: 'skip', type: 'button', className: 'sl-btn-sm', 'data-action': 'skip', disabled: working, onClick: () => void act(() => inboxSkip(read)) }, t('inbox.skip')));
      buttons.push(openBtn());
    } else buttons.push(openBtn(read ? t('inbox.openToAnswer') : t('sidebar.action.open')));
  } else if (session.state === 'error' || session.state === 'failing') {
    const line2 = sbLine2(t, session);
    if (!line2.empty) blocks.push(h('div', { key: 'err', className: 'sl-ib-block sl-ib-text', 'data-inbox': session.state }, line2.text));
    if (ctx.canFix(session)) {
      buttons.push(h('button', { key: 'fix', type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'fix', disabled: busy, onClick: () => void call('dispatchFix', { sessionId: session.id }) }, busy ? t('inbox.working') : t('sidebar.action.fix')));
    }
    buttons.push(openBtn());
  } else if (session.state === 'interrupted') {
    blocks.push(h('div', { key: 'int', className: 'sl-ib-block sl-ib-text', 'data-inbox': 'interrupted' }, t('sidebar.line2.interrupted')));
    buttons.push(h(SbResumeButton, { key: 'resume', t, session, project, ctx, setNote, setError }), openBtn());
  } else {
    buttons.push(openBtn());
  }

  // Escalation mark (§4.2.4 last row): the latest reminder and its count; with the setting
  // "start a new session", the take-over button. Slate never opens one by itself.
  if (sbIsEscalated(session) && session.reminder) {
    const r = session.reminder;
    // 0.2.1: the same three layers as the reminder log (kind + summary; 「↑ 要你看」 + what
    // happened → what to do; how it goes away), then 打开会话 → 知道了 → 开新会话接手.
    const w = sbReminderWording(t, r, { status: 'handed', where: 'inbox' });
    const summary = sbSummaryParts(r);
    blocks.push(
      h(
        'div',
        { key: 'esc', className: 'sl-ib-block', 'data-inbox': 'escalated' },
        h('div', { className: 'sl-ib-l1' }, h('span', { className: 'sl-ib-kind' }, sbReminderKind(t, r.kind)), sbRenderParts(summary)),
        w ? h('div', { className: 'sl-rl-st' }, h(SbTag, { tone: 'handed', t }), h('span', { className: 'sl-rl-lead' }, sbRenderParts(w.lead)), ' ', sbRenderParts(w.ask)) : null,
        w ? h('div', { className: 'sl-rl-hint' }, sbRenderParts(w.hint)) : null
      )
    );
    if (sbCanAcknowledge(r)) {
      buttons.push(h('button', { key: 'ack', type: 'button', className: 'sl-btn-sm', 'data-action': 'ack', disabled: busy, onClick: () => void call('acknowledgeReminder', { sessionId: session.id, causeId: r.causeId }) }, t('board.remindLog.ack')));
    }
    if (session.takenOverBy) {
      blocks.push(h('div', { key: 'took', className: 'sl-ib-note' }, t('remind.takenOverBy', { title: ctx.titleOf(session.takenOverBy) || session.takenOverBy })));
    } else if (ctx.settings?.otherSessionAction === 'spawn' && session.live === true && typeof r.causeId === 'string' && r.causeId && ctx.canDispatchNew) {
      buttons.push(h('button', { key: 'takeover', type: 'button', className: 'sl-btn-sm', 'data-action': 'takeover', disabled: busy, onClick: () => void call('spawnTakeover', { sessionId: session.id, causeId: r.causeId }) }, busy ? t('inbox.working') : t('inbox.takeover')));
    }
  }

  return h(
    'div',
    { className: 'sl-inbox', 'data-inbox-for': session.id, 'data-inbox-mode': read ? (read.kind === 'approval' || read.inline ? 'inline' : 'open') : 'jump' },
    blocks,
    h('div', { className: 'sl-ib-actions' }, buttons),
    note ? h('div', { className: 'sl-ib-note', role: 'status' }, note) : null,
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

/* ----------------------------------------------------------- reminder log (§4.2.1 ⑤) */

/** Display parts (model `sbFillParts`) as nodes: commands in `.sl-code`, files by base name in `.sl-file`. */
function sbRenderParts(parts) {
  return (parts || []).map((p, i) => {
    if (p.type === 'code') return h('code', { key: i, className: 'sl-code', title: p.title || p.text }, p.text);
    if (p.type === 'file') return h('span', { key: i, className: 'sl-file', title: p.title || p.text }, p.text);
    return p.text;
  });
}

/** The clock glyph of 「在等模型」: inline SVG in currentColor (⏳ is a colour emoji on macOS). */
function SbClockIcon() {
  return h(
    'svg',
    { viewBox: '0 0 12 12', width: 11, height: 11, 'aria-hidden': 'true' },
    h('circle', { cx: 6, cy: 6, r: 4.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
    h('path', { d: 'M6 3.5V6l1.7 1.1', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' })
  );
}

/**
 * Status tag (0.2.1): 「↑ 要你看」 filled, 「◷ 在等模型」 outlined, done ones only an icon and
 * grey text (`done` = sbReminderDoneTag).
 */
function SbTag({ tone, t, done = null }) {
  if (tone === 'handed') return h('span', { className: 'sl-tag', 'data-tone': 'handed' }, h('span', { className: 'sl-tag-ic', 'aria-hidden': 'true' }, '↑'), t('remind.tag.handed'));
  if (tone === 'waiting') return h('span', { className: 'sl-tag', 'data-tone': 'waiting' }, h(SbClockIcon), t('remind.tag.waiting'));
  return h('span', { className: 'sl-tag', 'data-tone': 'handled', 'data-done': done?.kind || 'handled' }, h('span', { className: 'sl-tag-ic', 'aria-hidden': 'true' }, done?.icon || '✓'), done?.text || t('remind.tag.handled'));
}

function SbWrongReminderBox({ t, projectId, g, ctx, onClose }) {
  const [reason, setReason] = sbUseState('not-code');
  const [note, setNote] = sbUseState('');
  const [quickRules, setQuickRules] = sbUseState([]);
  const [busy, setBusy] = sbUseState(false);
  const [submitted, setSubmitted] = sbUseState(false);
  const [appliedId, setAppliedId] = sbUseState('');
  const [status, setStatus] = sbUseState('');
  const [error, setError] = sbUseState('');

  sbUseEffect(() => {
    if (!projectId || !g?.latest) return undefined;
    let alive = true;
    ctx.api
      .getQuickRules({
        projectId,
        kind: g.kind,
        causeKey: g.latest.causeKey || '',
        params: sbWrongQuickParams(g.latest),
      })
      .then((res) => {
        if (!alive) return;
        if (Array.isArray(res?.quickRules)) setQuickRules(res.quickRules);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [projectId, g?.key, ctx.api]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    ctx.letNextThrough?.();
    try {
      const res = await ctx.api.reportWrongReminder({
        projectId,
        sessionId: g.sessionId,
        causeId: g.latest.causeId,
        reason,
        note: note.trim().slice(0, 200),
      });
      if (Array.isArray(res?.quickRules) && res.quickRules.length) setQuickRules(res.quickRules);
      setSubmitted(true);
      setStatus(t('remind.wrong.recorded'));
    } catch (err) {
      ctx.letNextThrough?.(false);
      setError(sbErrorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  const applyQuick = async (qr) => {
    if (busy || !qr?.rule) return;
    setBusy(true);
    setError('');
    ctx.letNextThrough?.();
    try {
      if (!submitted) {
        await ctx.api.reportWrongReminder({
          projectId,
          sessionId: g.sessionId,
          causeId: g.latest.causeId,
          reason,
          note: note.trim().slice(0, 200),
          quickRule: qr.rule,
        });
        setSubmitted(true);
      } else {
        await ctx.api.applyQuickRule({ projectId, rule: qr.rule });
      }
      setAppliedId(qr.id || qr.label || 'done');
      setStatus(t('remind.wrong.applied'));
    } catch (err) {
      ctx.letNextThrough?.(false);
      setError(sbErrorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  return h(
    'div',
    { className: 'sl-wrong-box', 'data-wrong-for': g.latest.causeId },
    h('div', { className: 'sl-wrong-head' }, t('remind.wrong.title')),
    h(
      'div',
      { className: 'sl-wrong-chips', role: 'group', 'aria-label': t('remind.wrong.title') },
      SB_WRONG_REASONS.map((r) =>
        h(
          'button',
          {
            key: r,
            type: 'button',
            className: 'sl-wrong-chip',
            'data-reason': r,
            'aria-pressed': reason === r ? 'true' : 'false',
            disabled: busy,
            onClick: () => setReason(r),
          },
          t(sbWrongReasonKey(r))
        )
      )
    ),
    h('input', {
      className: 'sl-input sl-wrong-note',
      type: 'text',
      value: note,
      maxLength: 200,
      disabled: busy,
      placeholder: t('remind.wrong.notePlaceholder'),
      'aria-label': t('remind.wrong.notePlaceholder'),
      onChange: (e) => setNote(e.target.value),
      onKeyDown: (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
          e.preventDefault();
          void submit();
        }
      },
    }),
    quickRules.length
      ? h(
          'div',
          { className: 'sl-quick-rules' },
          h('div', { className: 'sl-quick-title' }, t('remind.wrong.quickTitle')),
          h(
            'div',
            { className: 'sl-quick-list' },
            quickRules.map((qr) => {
              const id = qr.id || qr.label;
              const isApplied = appliedId === id;
              return h(
                'button',
                {
                  key: id,
                  type: 'button',
                  className: 'sl-quick-btn',
                  'data-action': 'apply-quick-rule',
                  'data-applied': isApplied ? 'true' : undefined,
                  disabled: busy || isApplied,
                  onClick: () => void applyQuick(qr),
                },
                qr.label || sbRuleSummaryText(qr.rule, t)
              );
            })
          )
        )
      : null,
    h(
      'div',
      { className: 'sl-wrong-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'sl-btn-sm is-primary',
          'data-action': 'wrong-submit',
          disabled: busy || submitted,
          onClick: () => void submit(),
        },
        busy ? t('sidebar.action.working') : t('remind.wrong.submit')
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'sl-btn-sm',
          disabled: busy,
          onClick: onClose,
        },
        t('remind.wrong.cancel')
      ),
      status ? h('span', { className: 'sl-wrong-status', role: 'status' }, status) : null
    ),
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

function SbReminderLog({ t, project, sessionsById, ctx, collapsed, toggleCollapsed, away: awayProp }) {
  // Which problems are opened to show each reminder (user 2026-12-03); not stored.
  const [opened, setOpened] = sbUseState(() => new Set());
  // 知道了 in flight (cause ids) and the last failure, per problem.
  const [acking, setAcking] = sbUseState(() => new Set());
  const [ackError, setAckError] = sbUseState(null);
  // 0.2.3: the one reminder whose output is shown (sbReminderOutputKey), '' = none; not stored.
  const [openOutput, setOpenOutput] = sbUseState('');
  // 0.2.x: the one reminder whose "This is wrong" feedback panel is open, '' = none.
  const [wrongOpenKey, setWrongOpenKey] = sbUseState('');
  const on = sbRemindOn(ctx.settings);
  const log = sbReminderGroups(project);
  if (on && !log.groups.length) return null;
  const acknowledge = async (g) => {
    const causeId = g.latest.causeId;
    if (acking.has(causeId)) return;
    setAckError(null);
    setAcking((prev) => new Set(prev).add(causeId));
    ctx.letNextThrough?.();
    try {
      await ctx.callRpc('acknowledgeReminder', { sessionId: g.sessionId, causeId });
    } catch (err) {
      ctx.letNextThrough?.(false);
      setAckError({ key: g.key, text: t('sidebar.action.failed', { message: sbErrorMessage(t, err) }) });
    } finally {
      setAcking((prev) => {
        const next = new Set(prev);
        next.delete(causeId);
        return next;
      });
    }
  };
  const isCollapsed = collapsed.remindLog === true;
  const right = on ? t('board.remindLog.sub', { e: log.forYou, u: log.waiting }) : '';
  const toggleOpen = (key) => {
    // Folding a problem closes its output panel too.
    if (opened.has(key)) setOpenOutput((cur) => sbReminderOutputNext(cur, { closeGroup: key }));
    setOpened((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const toggleOutput = (key) => setOpenOutput((cur) => sbReminderOutputNext(cur, { toggle: key }));
  const toggleWrong = (key) => setWrongOpenKey((cur) => (cur === key ? '' : key));
  // Split into "since you left" / "earlier" only while the come-back banner shows (§2.13).
  // Same window as the banner (user 2026-12-01): problems last reminded after coming back sit
  // on top without a heading, the absence gets "since you left", anything before it "earlier".
  const away = awayProp && awayProp.sinceMs ? awayProp : null;
  const rows = [];
  if (!isCollapsed) {
    if (!on) rows.push(h('div', { key: 'off', className: 'sl-rl-off' }, t('board.remindLog.off')));
    else {
      // Order (user 2026-12-04): for you → waiting for the model → 「已处理 N」 and the done ones.
      // While the banner shows, the open ones split once (each part: for you, then waiting).
      for (const item of sbReminderLayout(log.groups, away)) {
        if (item.type === 'done') {
          rows.push(h('div', { key: 'done-group', className: 'sl-rl-group' }, t('board.remindLog.done', { n: log.done })));
        } else if (item.type === 'div') {
          rows.push(h('div', { key: `div-${item.mode}`, className: 'sl-rl-div' }, item.mode === 'away' ? t('board.remindLog.away', { time: away.durationText || '' }) : t('board.remindLog.earlier')));
        } else {
          const g = item.g;
          rows.push(
            sbReminderRow({
              t,
              projectId: project?.projectId || '',
              g,
              ctx,
              sessionsById,
              isOpen: opened.has(g.key),
              toggleOpen,
              openOutput,
              toggleOutput,
              wrongOpen: wrongOpenKey === g.key,
              toggleWrong,
              acknowledge,
              acking: acking.has(g.latest.causeId),
              error: ackError && ackError.key === g.key ? ackError.text : '',
            })
          );
        }
      }
    }
  }
  return h(
    'section',
    { className: 'sl-sec', 'data-section': 'remind-log' },
    h(
      'button',
      {
        type: 'button',
        className: 'sl-sec-head is-toggle',
        'aria-expanded': isCollapsed ? 'false' : 'true',
        onClick: () => {
          // Collapsing the reminder log closes its output and feedback panels.
          if (!isCollapsed) {
            setOpenOutput('');
            setWrongOpenKey('');
          }
          toggleCollapsed('remindLog', !isCollapsed);
        },
      },
      h('span', null, t('board.remindLog', { n: on ? log.groups.length : 0 })),
      h('span', { className: 'sl-sec-right' }, right ? h('span', { className: 'sl-sec-sub' }, right) : null, h('span', { className: 'sl-chev', 'aria-hidden': 'true' }, isCollapsed ? '▸' : '▾'))
    ),
    rows
  );
}

/**
 * One problem of the reminder log, in three layers (0.2.1, user 2026-12-04):
 * 1. kind + subject (file names, full path on hover);
 * 2. status tag + one sentence (waiting: what the model is asked to do, the command on its own
 *    line; for you: bold "what happened →" + what to do; done: the grey tag only);
 * 3. how it goes away (open ones), then session · times with 知道了 / 这条不对 / ▸ 展开 on the right.
 * Opened: each reminder in a light inset block, and the closing tag when the user answered.
 */
function sbReminderRow({ t, projectId = '', g, ctx, sessionsById, isOpen, toggleOpen, openOutput = '', toggleOutput = () => {}, wrongOpen = false, toggleWrong = () => {}, acknowledge, acking, error }) {
  const s = sessionsById.get(g.sessionId) || null;
  const title = s ? sbSessionTitle(t, s) : sbSessionTitle(t, { id: g.sessionId || '' });
  const done = sbReminderDone(g.status);
  const doneTag = done ? sbReminderDoneTag(t, g.latest, ctx.rowNow) : null;
  const w = done ? null : sbReminderWording(t, { ...g.latest, attempt: g.count }, { status: g.status });
  const canAck = !done && sbCanAcknowledge(g.latest);
  const canWrong = sbCanReportWrong(g.latest);
  let status;
  if (g.status === 'handed') {
    status = h('span', { className: 'sl-rl-st' }, h(SbTag, { tone: 'handed', t }), w ? h('span', { className: 'sl-rl-lead' }, sbRenderParts(w.lead)) : null, w ? ' ' : null, w ? sbRenderParts(w.ask) : null);
  } else if (g.status === 'waiting') {
    status = h('span', { className: 'sl-rl-st' }, h(SbTag, { tone: 'waiting', t }), w ? sbRenderParts(w.sentence) : null);
  } else {
    status = h('span', { className: 'sl-rl-st' }, h(SbTag, { tone: 'handled', t, done: doneTag }));
  }
  const answered = doneTag && doneTag.kind !== 'handled';
  return h(
    'div',
    { key: g.key, className: 'sl-rl', 'data-session-id': g.sessionId, 'data-status': doneTag && doneTag.kind !== 'handled' ? doneTag.kind : g.status, 'data-done': done ? 'true' : undefined, 'data-count': String(g.entries.length) },
    h(
      'button',
      { type: 'button', className: 'sl-rl-main', onClick: () => g.sessionId && ctx.navigate(g.sessionId) },
      h('span', { className: 'sl-rl-l1' }, h('span', { className: 'sl-rl-kind' }, sbReminderKind(t, g.kind)), g.subject ? h('span', { className: 'sl-rl-subj' }, sbRenderParts(sbSubjectParts(g.latest))) : null),
      status,
      w && w.cmd ? h('span', { className: 'sl-rl-cmd' }, h('code', { className: 'sl-code', title: w.cmd }, w.cmd)) : null,
      w ? h('span', { className: 'sl-rl-hint' }, sbRenderParts(w.hint)) : null
    ),
    h(
      'div',
      { className: 'sl-rl-foot' },
      h('span', { className: 'sl-rl-meta' }, h('span', { className: 'sl-rl-who' }, title), h('span', { className: 'sl-rl-times' }, ` · ${sbReminderTimes(g.entries, ctx.rowNow)}`)),
      h(
        'span',
        { className: 'sl-rl-acts' },
        canAck ? h('button', { type: 'button', className: 'sl-btn-sm', 'data-action': 'ack', disabled: acking, onClick: () => void acknowledge(g) }, t('board.remindLog.ack')) : null,
        canWrong
          ? h(
              'button',
              {
                type: 'button',
                className: 'sl-rl-wrong',
                'data-action': 'report-wrong',
                'aria-expanded': wrongOpen ? 'true' : 'false',
                onClick: () => toggleWrong(g.key),
              },
              t('remind.wrong')
            )
          : null,
        h('button', { type: 'button', className: 'sl-rl-more', 'aria-expanded': isOpen ? 'true' : 'false', onClick: () => toggleOpen(g.key) }, isOpen ? `▾ ${t('board.remindLog.collapse')}` : `▸ ${t('board.remindLog.expand')}`)
      )
    ),
    error ? h('div', { className: 'sl-inline-error sl-rl-err', role: 'alert' }, error) : null,
    wrongOpen && canWrong ? h(SbWrongReminderBox, { key: `wrong-${g.key}`, t, projectId, g, ctx, onClose: () => toggleWrong(g.key) }) : null,
    isOpen
      ? h(
          'ol',
          { className: 'sl-rl-each' },
          g.entries.map((e, i) => {
            const resp = sbReminderResponse(t, e, ctx.titleOf);
            // 0.2.3 「查看输出」: the check this reminder was about, read from its own session.
            const evId = sbReminderOutputId(e, g.sessionId);
            const outKey = sbReminderOutputKey(g.key, i);
            const outOpen = Boolean(evId) && openOutput === outKey;
            const respEl = resp.text ? h('span', { className: 'sl-rl-one-resp' }, resp.text) : null;
            return h(
              'li',
              { key: `${e.at}-${i}`, className: 'sl-rl-one' },
              h(
                'span',
                { className: 'sl-rl-one-head' },
                h('span', null, `${t('board.remindLog.nth', { n: i + 1 })} · ${sbFormatClock(e.at, ctx.rowNow)}`),
                evId
                  ? h(
                      'span',
                      { className: 'sl-rl-acts' },
                      respEl,
                      h('button', { type: 'button', className: 'sl-text-btn', 'data-action': 'view-output', 'aria-expanded': outOpen ? 'true' : 'false', onClick: () => toggleOutput(outKey) }, outOpen ? t('sidebar.detail.collapse') : t('sidebar.detail.viewOutput'))
                    )
                  : respEl
              ),
              e.summary ? h('span', { className: 'sl-rl-one-sum' }, sbRenderParts(sbSummaryParts(e))) : null,
              outOpen ? h(SbOutput, { t, sessionId: g.sessionId, evidenceId: evId, callRpc: ctx.callRpc, feedStamp: ctx.feedStamp, clientId: ctx.clientId, onClose: () => toggleOutput(outKey) }) : null
            );
          }),
          answered ? h('li', { key: 'end', className: 'sl-rl-one is-end' }, h(SbTag, { tone: 'handled', t, done: doneTag })) : null
        )
      : null
  );
}

/* --------------------------------------------------------- recently done line (§4.2.1 ⑥) */

function SbDoneLine({ t, sessions, projects, ctx }) {
  const [open, setOpen] = sbUseState(false);
  const titles = sessions.map((s) => sbSessionTitle(t, s)).join(' · ');
  return h(
    'section',
    { className: 'sl-sec', 'data-section': 'done' },
    h(
      'button',
      { type: 'button', className: 'sl-done-line', 'aria-expanded': open ? 'true' : 'false', onClick: () => setOpen(!open) },
      h('span', { className: 'sl-done-n' }, t('board.done', { n: sessions.length })),
      h('span', { className: 'sl-done-titles' }, open ? t('checklist.collapse') : titles)
    ),
    open ? h(SbRows, { t, sessions, projects, showProject: false, ctx }) : null
  );
}

/* ------------------------------------------------------------------ detail */

function SbOutput({ t, sessionId, evidenceId, callRpc, feedStamp = '', clientId = '', onClose }) {
  const [state, setState] = sbUseState({ status: 'loading', content: '', truncated: false });
  const [copied, setCopied] = sbUseState(false);
  const [attempt, setAttempt] = sbUseState(0);
  // 0.2.3: right after a restart the session may not be in Slate's index yet
  // (slate/session-not-found). Keep 正在读取输出… and read again on each new snapshot,
  // for up to SB_OUTPUT_WAIT_MS from the click (sbOutputAfterError).
  const stampRef = sbUseRef(feedStamp);
  stampRef.current = feedStamp;
  const startedRef = sbUseRef(Date.now());
  const waitingRef = sbUseRef(null); // stamp the last session-not-found was read at
  // 0.2.3: over the per-window lookup limit (slate/rate-limited) read again a second later.
  const rateRef = sbUseRef(0);
  sbUseEffect(() => {
    startedRef.current = Date.now();
    waitingRef.current = null;
    rateRef.current = 0;
    const timer = setTimeout(() => {
      if (waitingRef.current === null) return;
      waitingRef.current = null;
      setState({ status: 'unavailable', content: '', truncated: false });
    }, SB_OUTPUT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [sessionId, evidenceId]);
  sbUseEffect(() => {
    let alive = true;
    let later = null;
    const readAt = stampRef.current;
    callRpc('getEvidenceOutput', sbOutputPayload(sessionId, evidenceId, clientId))
      .then((res) => {
        if (!alive) return;
        waitingRef.current = null;
        setState({ status: 'ready', content: String(res?.content ?? ''), truncated: res?.truncated === true });
      })
      .catch((err) => {
        if (!alive) return;
        const next = sbOutputAfterError(err, { startedAt: startedRef.current, now: Date.now(), readAt, latest: stampRef.current, rateRetries: rateRef.current });
        if (next === 'later') {
          rateRef.current += 1;
          later = setTimeout(() => {
            if (alive) setAttempt((n) => n + 1);
          }, SB_OUTPUT_RATE_DELAY_MS);
        } else if (next === 'retry') {
          waitingRef.current = null;
          setAttempt((n) => n + 1);
        } else if (next === 'wait') {
          waitingRef.current = readAt;
        } else {
          waitingRef.current = null;
          setState({ status: 'unavailable', content: '', truncated: false });
        }
      });
    return () => {
      alive = false;
      if (later !== null) clearTimeout(later);
    };
  }, [callRpc, sessionId, evidenceId, clientId, attempt]);
  sbUseEffect(() => {
    if (waitingRef.current === null || waitingRef.current === feedStamp) return;
    waitingRef.current = null;
    setAttempt((n) => n + 1);
  }, [feedStamp]);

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
              isOpen ? h(SbOutput, { t, sessionId: session.id, evidenceId: ev.id, callRpc, feedStamp: ctx.feedStamp, clientId: ctx.clientId, onClose: () => setOpenOutput('') }) : null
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
  const [resumeNote, setResumeNote] = sbUseState('');
  // 0.2.2 (NOTES decision 13, shot-session-row): a failing / error row gets the inbox's buttons
  // (知道了 · secondary fix · primary fix); 打开会话 is in the row's 「⋯」 menu. An escalated
  // failing opens with a 「Slate 提醒」 block saying how often the model was reminded.
  const target = sbFixTarget(session);
  if (target) {
    const escalated = sbEscalatedEntries(project, session);
    const failingEsc = target.kind === 'failing' ? sbEscalatedFailing(session) || escalated.find((e) => e.kind === 'failing') || null : null;
    const other = escalated.find((e) => e.kind !== 'failing') || null;
    const fixHere = ctx.fixHere(session);
    const failedEv = data?.evidence?.find((e) => e.status === 'failed' && e.id);
    const menu = other && sbCanTakeover(ctx, session, other) ? [{ label: t('inbox.takeover'), endpoint: 'spawnTakeover', payload: { sessionId: session.id, causeId: other.causeId }, action: 'takeover' }] : [];
    let remindBlock = null;
    if (failingEsc) {
      const n = Number.isInteger(failingEsc.attempt) ? failingEsc.attempt : 1;
      const times = sbCauseTimes(project, session.id, failingEsc.causeId, ctx.locale === 'en' ? ', ' : '、', now);
      const text = t('inbox.detailRemindFailing', { kind: sbReminderKind(t, 'failing'), n, times: times && n > 1 ? t('inbox.hint.times', { times }) : '' });
      remindBlock = h('div', { key: 'remind', className: 'sl-detail-block', 'data-block': 'remind' }, h('div', { className: 'sl-detail-label' }, t('inbox.detailRemind')), h('div', { className: 'sl-detail-line', title: text }, text));
    }
    return h(
      'div',
      { className: 'sl-detail', id: `sl-detail-${session.id}`, 'data-detail-for': session.id },
      remindBlock,
      blocks,
      h(SbFixActions, {
        t,
        session,
        ctx,
        ack: { endpoint: 'acknowledgeState', payload: { sessionId: session.id } },
        here: fixHere ? { ...fixHere, causeId: target.kind === 'failing' ? (failingEsc?.causeId || fixHere.causeId || null) : null } : null,
        hereLabel: t('sidebar.action.fixHere'),
        fresh: fixable ? { label: t('sidebar.action.fix'), endpoint: 'dispatchFix', payload: failedEv ? { sessionId: session.id, evidenceId: failedEv.id } : { sessionId: session.id }, action: 'fix' } : null,
        menu,
      })
    );
  }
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
        : null,
      // §4.4 "Resume" (M11): interrupted sessions only.
      h(SbResumeButton, { t, session, project, ctx, setNote: setResumeNote, setError: setActionError })
    ),
    resumeNote ? h('div', { className: 'sl-ib-note', role: 'status' }, resumeNote) : null,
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

function SbRow({ t, session, project, showProject, ctx, chipOpen = false }) {
  const { expandedId, setExpandedId, menuId, setMenuId, notice, navigate, rowNow, currentSessionId, settings, capabilities } = ctx;
  const escalated = sbIsEscalated(session);
  const reminder = sbReminderLine(t, session, settings, rowNow, ctx.titleOf);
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

  // 0.2.2 (NOTES 「打开会话」): the row under an open chip opens its session (the inbox below
  // it is the detail); hovering says so with 「打开 ↗」 in place of the time.
  const toggle = () => {
    setMenuId('');
    if (chipOpen) {
      navigate(session.id);
      return;
    }
    setExpandedId(expanded ? '' : session.id);
  };

  return h(
    'div',
    {
      className: 'sl-row-wrap',
      'data-session-id': session.id,
      'data-state': session.state,
      'data-attention': tone && sbIsAttention(session.state) ? tone : escalated ? 'escalated' : undefined,
      'data-escalated': escalated ? 'true' : undefined,
      'data-chip-open': chipOpen ? 'true' : undefined,
      'data-current': session.id === currentSessionId ? 'true' : undefined,
    },
    h(
      'div',
      {
        className: 'sl-row',
        'data-remind': reminder ? 'true' : undefined,
        role: 'button',
        tabIndex: 0,
        'aria-expanded': chipOpen ? undefined : expanded ? 'true' : 'false',
        'aria-controls': expanded && !chipOpen ? `sl-detail-${session.id}` : undefined,
        'data-opens': chipOpen ? 'session' : undefined,
        title: chipOpen ? t('sidebar.action.open') : undefined,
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
        escalated ? h('span', { className: 'sl-up', role: 'img', 'aria-label': t('remind.escalated'), title: t('remind.escalated') }, '↑') : null,
        branch ? h('span', { className: 'sl-branch', title: branch }, branch) : null,
        ratio
          ? h(
              'span',
              {
                className: 'sl-ratio',
                'data-tone': ratio.tone,
                title: sbRatioLabel(t, ratio, rowNow),
                'aria-label': sbRatioLabel(t, ratio, rowNow),
              },
              `${ratio.pct}%`
            )
          : null,
        time ? h('span', { className: 'sl-time' }, time) : null,
        chipOpen ? h('span', { className: 'sl-open-hint', 'aria-hidden': 'true' }, t('sidebar.row.openHint')) : null
      ),
      h('div', { className: 'sl-line2', 'data-empty': line2.empty ? 'true' : 'false', title: line2.empty ? undefined : line2.text }, line2.text),
      // §4.3 reminder line: only the newest Slate reminder, one line.
      reminder
        ? h(
            'div',
            { className: 'sl-remind', title: reminder.title || undefined },
            h('span', { className: 'sl-remind-pre' }, 'Slate · '),
            h('span', { className: 'sl-remind-kind' }, reminder.kind),
            h('span', { className: 'sl-remind-arrow' }, ' → '),
            h('span', { className: 'sl-remind-resp', 'data-tone': reminder.resp.tone }, reminder.resp.tone === 'escalated' ? '↑ ' : reminder.resp.tone === 'none' ? '○ ' : '', reminder.resp.text)
          )
        : null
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
    expanded && !chipOpen ? h(SbDetail, { t, session, project, ctx }) : null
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

function SbCurrentView({ t, snapshot, ctx, collapsed, toggleCollapsed, onWrite, projectOverride }) {
  const projects = sbUseMemo(() => sbProjectsById(snapshot), [snapshot]);
  const sessionsById = sbUseMemo(() => new Map(sbSessions(snapshot).map((s) => [s.id, s])), [snapshot]);
  const base = sbUseMemo(() => sbCurrentView(snapshot, ctx.currentSessionId, ctx.resolvedProjectId), [snapshot, ctx.currentSessionId, ctx.resolvedProjectId]);

  if (!base.projectId) return h('div', { className: 'sl-view', 'data-view': 'current' }, h('div', { className: 'sl-empty' }, t('sidebar.empty.noProject')));

  // A checklist write shows at once; the next snapshot with a newer revision takes over.
  let v = base;
  if (projectOverride && projectOverride.projectId === base.projectId && !(snapshot.revision > projectOverride.baseRevision)) {
    v = { ...base, project: { ...(base.project || {}), ...projectOverride.project } };
  }
  const project = v.project || { projectId: v.projectId, name: '', kind: '' };
  const nothing = !v.need.length && !v.running.length && !v.done.length && !v.acked.length;
  const away = ctx.awayOn ? awaySummary(t, snapshot, ctx.awayLast, { projectId: v.projectId }) : null;

  return h(
    'div',
    { className: 'sl-view', 'data-view': 'current', 'data-project-id': v.projectId },
    h(SbAwayBanner, { t, away, onClose: ctx.closeAway }),
    h(SbProjectCard, { t, view: v, ctx, onWrite }),
    v.need.length || v.acked.length ? h(SbNeedChips, { t, sessions: v.need, projects, ctx, acked: v.acked }) : null,
    v.running.length
      ? h(SbSection, { id: 'running', title: t('sidebar.section.running', { n: v.running.length }) }, h(SbRows, { t, sessions: v.running, projects, showProject: false, ctx }))
      : null,
    h(SbReminderLog, { t, project, sessionsById, ctx, collapsed, toggleCollapsed, away }),
    v.done.length ? h(SbDoneLine, { t, sessions: v.done, projects, ctx }) : null,
    nothing ? h('div', { className: 'sl-empty' }, t('sidebar.empty.current')) : null
  );
}

function SbAllView({ t, snapshot, ctx, collapsed, toggleCollapsed }) {
  const projects = sbUseMemo(() => sbProjectsById(snapshot), [snapshot]);
  const v = sbUseMemo(() => sbAllView(snapshot), [snapshot]);
  const groups = [
    ['attention', 'sidebar.section.attention', v.attention],
    ['running', 'sidebar.section.running', v.running],
    ['done', 'sidebar.section.recentDone', v.done],
  ].filter(([id, , list]) => list.length > 0 || (id === 'attention' && v.acked.length > 0));
  // §4.2.2: the come-back banner counts every project and leaves the checklist out.
  const away = ctx.awayOn ? awaySummary(t, snapshot, ctx.awayLast, { projectId: null }) : null;
  const banner = h(SbAwayBanner, { t, away, onClose: ctx.closeAway });
  if (!groups.length) return h('div', { className: 'sl-view', 'data-view': 'all' }, banner, h('div', { className: 'sl-empty' }, t('sidebar.empty.all')));
  return h(
    'div',
    { className: 'sl-view', 'data-view': 'all' },
    banner,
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
        h(SbRows, { t, sessions: list, projects, showProject: true, ctx }),
        // 0.2.2: acknowledged failing / error rows, grey and compressed, under 「已处理 N」.
        id === 'attention' ? h(SbAckedGroup, { t, sessions: v.acked, ctx, variant: 'row', showProject: true, projects }) : null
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
  const { t, locale, feed, feedState, callRpc, api: apiProp, openSession, sessionId, useSessions, useWorkspaces, uiSessionHolder, away: awayTracker, inputActions } = props;
  const api = sbUseMemo(() => apiProp || createSlateApi(callRpc), [apiProp, callRpc]);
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
  const [projectOverride, setProjectOverride] = sbUseState(null);
  // M11 (§2.13): the last absence this Client saw, shared by its windows.
  const [awayLast, setAwayLast] = sbUseState(() => (awayTracker && typeof awayTracker.getLast === 'function' ? awayTracker.getLast() : null));
  sbUseEffect(() => {
    if (!awayTracker || typeof awayTracker.subscribe !== 'function') return undefined;
    setAwayLast(awayTracker.getLast());
    return awayTracker.subscribe(() => setAwayLast(awayTracker.getLast()));
  }, [awayTracker]);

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
  // One-shot pass (§4.5): after 知道了 the snapshot carrying the answer shows at once, even
  // with the pointer still on the list; the freeze then holds as before.
  const passRef = sbUseRef(null);
  sbUseEffect(() => {
    const pass = passRef.current;
    if (pass && Date.now() > pass.until) passRef.current = null;
    const through = Boolean(passRef.current) && (Number(feedState.snapshot?.revision) || 0) > passRef.current.revision;
    if (through) passRef.current = null;
    if (!frozenRef.current || !shownRef.current || through) setShown(feedState.snapshot);
  }, [feedState.snapshot]);
  const letNextThrough = (on = true) => {
    passRef.current = on ? { revision: Number(latestRef.current?.revision) || 0, until: Date.now() + SB_ACK_PASS_MS } : null;
  };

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
    api,
    // The live feed, not the (maybe frozen) shown snapshot: 查看输出 retries follow it.
    feedStamp: sbFeedStamp(feedState.snapshot),
    // This window's id (SSE / presence): its own budget for log lookups (§5.2).
    clientId: typeof feed?.clientId === 'string' ? feed.clientId : '',
    navigate,
    letNextThrough,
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
    // 0.2.2: 在原会话修复 / 在原会话处理 (RPC dispatchFixInPlace).
    fixHere: (s) => sbFixHere(s, { protocol, capabilities: snapshot?.capabilities }),
    handleHere: (s, r) => sbHandleHere(s, r, { protocol, capabilities: snapshot?.capabilities }),
    canDispatch: (s) => sbCanDispatch(s, { protocol, capabilities: snapshot?.capabilities }),
    // M9: new-session dispatch from a checklist item, and "ask the model" hint buttons.
    canDispatchNew: SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase()) && snapshot?.capabilities?.dispatch === true,
    canAsk: SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase()) && snapshot?.capabilities?.dispatch === true,
    locale,
    // Reminder delivery names a session by id (M8 `sessionId` / `spawnedSessionId`).
    titleOf: (id) => {
      const s = Array.isArray(snapshot?.sessions) ? snapshot.sessions.find((x) => x && x.id === id) : null;
      return s ? sbSessionTitle(t, s) : '';
    },
    // M11: come-back summary (§2.13) and in-place inbox (§4.2.4).
    awayLast,
    awayOn: snapshot?.settings?.awaySummary !== false,
    closeAway: () => {
      if (awayTracker && typeof awayTracker.dismiss === 'function') awayTracker.dismiss();
    },
    uiSessionHolder: uiSessionHolder || null,
    // §2.12.4 "Edit in this session": the mounted session's project and its composer.
    sessionProjectId:
      (Array.isArray(snapshot?.sessions) ? snapshot.sessions.find((x) => x && x.id === currentSessionId)?.projectId : '') || resolvedProjectId || '',
    inputActions: inputActions || null,
  };

  // Checklist writes (§2.12.5): the reply carries the project as the Host now sees it.
  const onWrite = async (endpoint, payload) => {
    const res = await callRpc(endpoint, payload);
    const project = res && typeof res === 'object' ? res.project : null;
    if (project && typeof project.projectId === 'string') {
      setProjectOverride({ projectId: project.projectId, project, baseRevision: Number(latestRef.current?.revision) || 0 });
    }
    return res;
  };

  let body;
  if (!snapshot) {
    body = h('div', { className: 'sl-empty' }, feedState.failures >= 2 ? t('shell.unavailable') : t('shell.loading'));
  } else if (view === 'all') {
    body = h(SbAllView, { t, snapshot, ctx, collapsed, toggleCollapsed });
  } else {
    body = h(SbCurrentView, { t, snapshot, ctx, collapsed, toggleCollapsed, onWrite, projectOverride });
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
