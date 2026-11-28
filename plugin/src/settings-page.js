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
