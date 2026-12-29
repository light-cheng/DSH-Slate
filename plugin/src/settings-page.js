/* Settings page (SPEC §4.9): `plugins.bundle.config`, entry id `dsh-slate`.
 *
 * Client-only script fragment, bundled after src/client.js together with
 * src/settings.js (defaults, resolveSettings, save ops), src/dock-model.js and src/dock.js (see scripts/build.mjs). Layout and save
 * semantics follow DSH-Strata's settings page: changes are written only on
 * "Save settings" in the floating save bar (same bar as DSH-Mem0), through `form.mutate(ops, snapshot.revision)`; a field equal to its
 * default is sent as `unset`, anything else as `set`.
 *
 * The "Works with" card only shows the family status the Host reports in the
 * snapshot's `capabilities.family` (no switches; a linked sibling is used
 * automatically, user 2026-12-01). The Client never reads `configForms` for
 * anything else (§4.9.3).
 */

const SETTINGS_ENTRY_ID = 'dsh-slate';
const SETTINGS_LOCALE_NS = 'dsh-slate.settings';

/** 决策模型 (the model 边聊边记 uses): a custom endpoint; empty fields are `unset`. */
const SETTINGS_DECISION_KEYS = DECISION_MODEL_KEYS;

function settingsResolveDecisionDraft(raw) {
  const input = unwrapConfig(raw);
  const out = {};
  for (const key of SETTINGS_DECISION_KEYS) out[key] = typeof input[key] === 'string' ? input[key].trim() : '';
  return out;
}

function settingsDecisionSaveOps(draft, initial) {
  const ops = [];
  for (const key of SETTINGS_DECISION_KEYS) {
    const next = typeof draft[key] === 'string' ? draft[key].trim() : '';
    const prev = typeof initial[key] === 'string' ? initial[key].trim() : '';
    if (next === prev) continue;
    ops.push(next ? { op: 'set', path: [key], value: next } : { op: 'unset', path: [key] });
  }
  if (ops.length > 0) {
    const hasUrl = Boolean(typeof draft.learnDecisionBaseUrl === 'string' && draft.learnDecisionBaseUrl.trim());
    const hasModel = Boolean(typeof draft.learnDecisionModel === 'string' && draft.learnDecisionModel.trim());
    if (hasUrl && hasModel) {
      ops.push({ op: 'set', path: ['learnDecisionEnabled'], value: true });
    } else {
      const hadUrl = Boolean(typeof initial.learnDecisionBaseUrl === 'string' && initial.learnDecisionBaseUrl.trim());
      const hadModel = Boolean(typeof initial.learnDecisionModel === 'string' && initial.learnDecisionModel.trim());
      if ((hadUrl && !hasUrl) || (hadModel && !hasModel)) {
        ops.push({ op: 'unset', path: ['learnDecisionEnabled'] });
      }
    }
  }
  return ops;
}

function settingsDedupeOps(ops) {
  const map = new Map();
  for (const op of ops) {
    if (!op || !Array.isArray(op.path)) continue;
    map.set(op.path.join('.'), op);
  }
  return [...map.values()];
}

/** "现在用：…" line of 决策模型 from the Host's model environment (custom → selected DSH → DSH decision → default). */
function settingsDecisionUsing(modelEnv, t) {
  const source = modelEnv?.activeSource;
  const model = modelEnv?.activeModel?.name || modelEnv?.activeModel?.model || '';
  if (source === 'custom-decision' && model) return { kind: 'custom', text: t('settings.decision.using.custom', { model }) };
  if (source === 'selected-host' && model) return { kind: 'selected-host', text: t('settings.decision.using.selectedHost', { model }) };
  if (source === 'host-decision' && model) return { kind: 'host', text: t('settings.decision.using.host', { model }) };
  if (source === 'host-default' && model) return { kind: 'default', text: t('settings.decision.using.default', { model }) };
  return { kind: 'none', text: t('settings.decision.using.none') };
}

function normalizeDecisionUrlDraft(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  return sanitizeDecisionBaseUrl(text) || text.replace(/\/+$/, '');
}

function encodeLocalDecisionOption(baseUrl, model) {
  return `local:${encodeURIComponent(baseUrl)}::${model}`;
}

function decodeLocalDecisionOption(value) {
  if (typeof value !== 'string' || !value.startsWith('local:')) return null;
  const rest = value.slice('local:'.length);
  const sep = rest.indexOf('::');
  if (sep < 0) return null;
  try {
    return {
      baseUrl: decodeURIComponent(rest.slice(0, sep)),
      model: rest.slice(sep + 2),
    };
  } catch {
    return null;
  }
}

/**
 * Hot reload (§4.9.3) was verified on a real Host in M4 (scripts/dock-ui-test.mjs):
 * a saved value reaches the next snapshot without a restart. Flip to true only
 * if that check fails, so the page says "takes effect after restarting DSH".
 */
const SETTINGS_NEEDS_RESTART = false;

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

/**
 * 「边聊边记」 card (0.3.2): only two items. The switch is a Slate preference shared with the
 * overlay and applies at once; 决策模型 fields are saved with the save bar.
 */
function SlateLedgerCard({ t, ddraft, setD, writable, autoLedger, decisionModel, callRpc, onResumeCustom, resuming, customResumed }) {
  const [enabled, setEnabled] = React.useState(autoLedger?.enabled !== false);
  const [switchBusy, setSwitchBusy] = React.useState(false);
  const [switchError, setSwitchError] = React.useState(false);
  const [scannedEnv, setScannedEnv] = React.useState(null);
  const [rescanning, setRescanning] = React.useState(false);
  const [probeFeedback, setProbeFeedback] = React.useState(null);
  const [pickerForceCustom, setPickerForceCustom] = React.useState(false);
  // One connection test: `draft` is what it tested, so its state only shows beside those values.
  const [testRun, setTestRun] = React.useState({ id: 0, draft: '', pending: false, tone: '', text: '' });
  const [fetchRun, setFetchRun] = React.useState({ id: 0, endpointKey: '', pending: false, tone: '', text: '', models: [], suggestedBaseUrl: '' });
  const draftKey = JSON.stringify(SETTINGS_DECISION_KEYS.map((key) => (ddraft[key] || '').trim()));
  const endpointKey = JSON.stringify([(ddraft.learnDecisionBaseUrl || '').trim(), (ddraft.learnDecisionApiKey || '').trim()]);
  const shownRun = testRun.draft === draftKey ? testRun : null;
  const shownFetch = fetchRun.endpointKey === endpointKey ? fetchRun : null;
  const testing = Boolean(shownRun?.pending);
  const fetchingModels = Boolean(shownFetch?.pending);

  React.useEffect(() => {
    if (!switchBusy) setEnabled(autoLedger?.enabled !== false);
  }, [autoLedger?.enabled]);
  React.useEffect(() => {
    setScannedEnv(null);
  }, [decisionModel?.modelEnv]);
  React.useEffect(() => {
    if (ddraft.learnDecisionBaseUrl || ddraft.learnDecisionModel || ddraft.learnDecisionHostModel) {
      setPickerForceCustom(false);
    }
  }, [ddraft.learnDecisionBaseUrl, ddraft.learnDecisionModel, ddraft.learnDecisionHostModel]);

  const toggle = async (next) => {
    if (switchBusy) return;
    setSwitchBusy(true);
    setSwitchError(false);
    setEnabled(next);
    try {
      const res = await callRpc('setAutoLedger', { enabled: next });
      setEnabled(res?.enabled !== false);
    } catch {
      setEnabled(!next);
      setSwitchError(true);
    } finally {
      setSwitchBusy(false);
    }
  };

  const rescan = async () => {
    if (rescanning) return;
    setRescanning(true);
    try {
      const res = await callRpc('detectDecisionModels', { probeLocal: true });
      if (res?.modelEnv) {
        setScannedEnv(res.modelEnv);
        const services = Array.isArray(res.modelEnv.localServices) ? res.modelEnv.localServices : [];
        const readyServices = services.filter((svc) => svc?.ok && Array.isArray(svc.models) && svc.models.length > 0);
        const modelCount = readyServices.reduce((sum, svc) => sum + svc.models.length, 0);
        const needsKeyCount = services.filter((svc) => svc?.running && svc?.needsKey).length;
        if (modelCount > 0) {
          setProbeFeedback({ tone: 'ok', text: t('settings.decision.probeFound', { count: modelCount, services: readyServices.length }) });
        } else if (needsKeyCount > 0) {
          setProbeFeedback({ tone: 'hint', text: t('settings.decision.probeNeedsKey') });
        } else {
          setProbeFeedback({ tone: 'hint', text: t('settings.decision.probeEmpty') });
        }
      } else {
        setProbeFeedback({ tone: 'error', text: t('settings.decision.probeFailed') });
      }
    } catch {
      setProbeFeedback({ tone: 'error', text: t('settings.decision.probeFailed') });
    } finally {
      setRescanning(false);
    }
  };

  const fetchModels = async () => {
    if (fetchingModels) return;
    const id = fetchRun.id + 1;
    setFetchRun({ id, endpointKey, pending: true, tone: '', text: t('settings.decision.fetchingModels'), models: [], suggestedBaseUrl: '' });
    const finish = (patch) => setFetchRun((run) => (run.id === id ? { ...run, pending: false, ...patch } : run));
    try {
      const res = await callRpc('listDecisionModels', {
        baseUrl: ddraft.learnDecisionBaseUrl || '',
        apiKey: ddraft.learnDecisionApiKey || '',
      });
      if (res?.ok) {
        const models = Array.isArray(res.models) ? res.models : [];
        finish({
          tone: models.length > 0 ? 'ok' : 'hint',
          text: models.length > 0 ? t('settings.decision.fetchOk', { count: models.length }) : t('settings.decision.fetchEmpty'),
          models,
          suggestedBaseUrl: typeof res.suggestedBaseUrl === 'string' ? res.suggestedBaseUrl : '',
        });
      } else {
        const message = res?.errorCode === 'INSECURE_URL'
          ? t('settings.decision.err.insecure')
          : res?.errorCode === 'INVALID_CONFIG'
            ? t('settings.decision.err.missingUrl')
            : res?.errorCode === 'AUTH'
              ? t('settings.decision.err.auth')
              : (res?.error || t('settings.decision.err.failed'));
        finish({
          tone: 'error',
          text: t('settings.decision.fetchFail', { message }),
          models: [],
          suggestedBaseUrl: typeof res?.suggestedBaseUrl === 'string' ? res.suggestedBaseUrl : '',
        });
      }
    } catch (err) {
      finish({
        tone: 'error',
        text: t('settings.decision.fetchFail', { message: err?.message || t('settings.decision.err.failed') }),
        models: [],
        suggestedBaseUrl: '',
      });
    }
  };

  const test = async () => {
    if (testing) return;
    const id = testRun.id + 1;
    setTestRun({ id, draft: draftKey, pending: true, tone: '', text: t('settings.decision.testing') });
    // A newer test replaces this one: its answer is dropped.
    const finish = (tone, text) => setTestRun((run) => (run.id === id ? { ...run, pending: false, tone, text } : run));
    try {
      const res = await callRpc('testDecisionModel', {
        baseUrl: ddraft.learnDecisionBaseUrl || '',
        model: ddraft.learnDecisionModel || '',
        apiKey: ddraft.learnDecisionApiKey || '',
      });
      if (res?.ok) {
        finish('ok', t('settings.decision.testOk', { ms: Math.max(0, Math.round(Number(res.latencyMs) || 0)) }));
      } else {
        const message = res?.errorCode === 'INSECURE_URL'
          ? t('settings.decision.err.insecure')
          : res?.errorCode === 'INVALID_CONFIG'
            ? t('settings.decision.err.missing')
            : (res?.error || t('settings.decision.err.failed'));
        finish('error', t('settings.decision.testFail', { message }));
      }
    } catch (err) {
      finish('error', t('settings.decision.testFail', { message: err?.message || t('settings.decision.err.failed') }));
    }
  };

  const modelEnv = scannedEnv || decisionModel?.modelEnv || null;
  const using = settingsDecisionUsing(modelEnv, t);
  const paused = Boolean(!customResumed && modelEnv?.customDecision?.paused && (ddraft.learnDecisionBaseUrl || '').trim() && (ddraft.learnDecisionModel || '').trim());
  const localServices = Array.isArray(modelEnv?.localServices) ? modelEnv.localServices : [];
  const readyLocalServices = localServices.filter((svc) => svc?.ok && Array.isArray(svc.models) && svc.models.length > 0);
  const needsKeyServices = localServices.filter((svc) => svc?.running && svc?.needsKey);
  const registeredModels = Array.isArray(modelEnv?.registeredModels) ? modelEnv.registeredModels : [];

  const cleanUrl = normalizeDecisionUrlDraft(ddraft.learnDecisionBaseUrl);
  const cleanModel = (ddraft.learnDecisionModel || '').trim();
  const cleanHostModel = (ddraft.learnDecisionHostModel || '').trim();
  const matchedLocal = (cleanUrl && cleanModel && !pickerForceCustom)
    ? readyLocalServices.find((svc) => normalizeDecisionUrlDraft(svc.baseUrl) === cleanUrl && svc.models.includes(cleanModel))
    : null;
  const selectValue = matchedLocal
    ? encodeLocalDecisionOption(matchedLocal.baseUrl, cleanModel)
    : (cleanUrl || cleanModel)
      ? 'custom'
      : cleanHostModel
        ? `host:${cleanHostModel}`
        : pickerForceCustom
          ? 'custom'
          : 'auto';
  const savedHostNotListed = Boolean(cleanHostModel && !registeredModels.some((item) => item.value === cleanHostModel));

  const onSelectModel = (val) => {
    if (val === 'auto') {
      setPickerForceCustom(false);
      setD({
        ...ddraft,
        learnDecisionBaseUrl: '',
        learnDecisionModel: '',
        learnDecisionApiKey: '',
        learnDecisionHostModel: '',
      });
      return;
    }
    if (val === 'custom') {
      setPickerForceCustom(true);
      if (cleanHostModel) {
        setD({ ...ddraft, learnDecisionHostModel: '' });
      }
      return;
    }
    if (val.startsWith('host:')) {
      setPickerForceCustom(false);
      setD({
        ...ddraft,
        learnDecisionHostModel: val.slice('host:'.length),
        learnDecisionBaseUrl: '',
        learnDecisionModel: '',
        learnDecisionApiKey: '',
      });
      return;
    }
    const localPick = decodeLocalDecisionOption(val);
    if (localPick) {
      setPickerForceCustom(false);
      const sameEndpoint = Boolean(cleanUrl && normalizeDecisionUrlDraft(localPick.baseUrl) === cleanUrl);
      setD({
        ...ddraft,
        learnDecisionBaseUrl: localPick.baseUrl,
        learnDecisionModel: localPick.model,
        learnDecisionApiKey: sameEndpoint ? (ddraft.learnDecisionApiKey || '') : '',
        learnDecisionHostModel: '',
      });
    }
  };

  const fillNeedsKeyAddress = (svc) => {
    const nextUrl = svc.baseUrl;
    const prevClean = normalizeDecisionUrlDraft(ddraft.learnDecisionBaseUrl);
    const keepKey = !prevClean || prevClean === normalizeDecisionUrlDraft(nextUrl);
    setPickerForceCustom(true);
    setD({
      ...ddraft,
      learnDecisionBaseUrl: nextUrl,
      learnDecisionModel: keepKey ? (ddraft.learnDecisionModel || '') : '',
      learnDecisionApiKey: keepKey ? (ddraft.learnDecisionApiKey || '') : '',
      learnDecisionHostModel: '',
    });
  };

  const field = (key, label, extra = {}) =>
    h(
      'label',
      { className: `slate-decision-field${extra.full ? ' slate-decision-full' : ''}` },
      h('span', { className: 'slate-hint' }, label),
      h('input', {
        className: 'slate-decision-input',
        type: extra.type || 'text',
        value: ddraft[key] || '',
        placeholder: extra.placeholder || '',
        autoComplete: 'off',
        spellCheck: false,
        disabled: !writable,
        'data-slate-decision-input': key,
        onChange: (e) => setD({
          ...ddraft,
          [key]: e.target.value,
          ...(ddraft.learnDecisionHostModel ? { learnDecisionHostModel: '' } : {}),
        }),
      })
    );

  return h(
    'section',
    { className: 'slate-card', 'data-slate-ledger': 'true' },
    h(
      'div',
      { className: 'slate-card-head' },
      h('h4', { className: 'slate-card-title' }, t('settings.card.ledger')),
      h(SlateSwitch, {
        label: t('settings.card.ledger'),
        checked: enabled,
        disabled: !writable || switchBusy,
        onChange: (on) => void toggle(on),
      })
    ),
    h('p', { className: 'slate-hint', 'data-slate-ledger-hint': 'true' }, t('settings.ledger.hint')),
    switchError ? h('p', { className: 'slate-error', role: 'alert' }, t('settings.ledger.switchFailed')) : null,
    h(
      'div',
      { className: 'slate-decision', 'data-slate-decision-model': 'true', 'data-using': using.kind },
      h('span', { className: 'slate-label' }, t('settings.decision.title')),
      h('p', { className: 'slate-hint' }, t('settings.decision.desc')),
      h(
        'div',
        { className: 'slate-decision-row' },
        h('span', { className: 'slate-decision-using', 'data-slate-decision-using': using.kind }, using.text),
        h(
          'button',
          { type: 'button', className: 'slate-text-button', 'data-slate-decision-rescan': 'true', disabled: rescanning, onClick: () => void rescan() },
          rescanning ? t('settings.decision.rescanning') : t('settings.decision.rescan')
        )
      ),
      probeFeedback
        ? h(
            'p',
            {
              className: `${probeFeedback.tone === 'error' ? 'slate-error' : 'slate-hint'} slate-decision-probe-msg`,
              role: probeFeedback.tone === 'error' ? 'alert' : 'status',
              'data-slate-decision-probe-msg': 'true',
            },
            probeFeedback.text
          )
        : null,
      h(
        'select',
        {
          className: 'slate-decision-select',
          'data-slate-decision-select': 'true',
          'aria-label': t('settings.decision.selectLabel'),
          value: selectValue,
          disabled: !writable,
          onChange: (e) => onSelectModel(e.target.value),
        },
        h('option', { value: 'auto' }, t('settings.decision.optionAuto')),
        readyLocalServices.length > 0
          ? h(
              'optgroup',
              { label: t('settings.decision.groupLocal') },
              readyLocalServices.flatMap((svc) =>
                svc.models.map((m) =>
                  h('option', { key: `${svc.id}:${m}`, value: encodeLocalDecisionOption(svc.baseUrl, m) }, `${svc.label} (${svc.port}) · ${m}`)
                )
              )
            )
          : null,
        (registeredModels.length > 0 || savedHostNotListed)
          ? h(
              'optgroup',
              { label: t('settings.decision.groupHost') },
              savedHostNotListed
                ? h('option', { key: `saved:${cleanHostModel}`, value: `host:${cleanHostModel}` }, cleanHostModel.replace('::', ' / '))
                : null,
              registeredModels.map((item) =>
                h(
                  'option',
                  { key: item.value, value: `host:${item.value}` },
                  item.name && item.name !== item.model ? `${item.provider} / ${item.name} (${item.model})` : `${item.provider} / ${item.model}`
                )
              )
            )
          : null,
        h('option', { value: 'custom' }, t('settings.decision.optionCustom'))
      ),
      needsKeyServices.map((svc) =>
        h(
          'div',
          { key: svc.id, className: 'slate-decision-needs-key', 'data-slate-decision-needs-key': svc.id },
          h('span', { className: 'slate-hint' }, t('settings.decision.needsKeyHint', { label: svc.label, port: svc.port })),
          h(
            'button',
            {
              type: 'button',
              className: 'slate-secondary slate-decision-btn',
              'data-slate-decision-fill-url': svc.id,
              disabled: !writable,
              onClick: () => fillNeedsKeyAddress(svc),
            },
            t('settings.decision.fillAddress')
          )
        )
      ),
      paused
        ? h(
            'div',
            { className: 'slate-decision-paused', 'data-slate-decision-paused': 'true' },
            h('span', { className: 'slate-hint' }, t('settings.decision.pausedHint')),
            h(
              'button',
              {
                type: 'button',
                className: 'slate-secondary slate-decision-btn',
                'data-slate-decision-resume': 'true',
                disabled: !writable || resuming,
                onClick: () => void onResumeCustom?.(),
              },
              resuming ? t('settings.decision.resuming') : t('settings.decision.resume')
            )
          )
        : null,
      h(
        'div',
        { className: 'slate-decision-grid' },
        field('learnDecisionBaseUrl', t('settings.decision.baseUrl'), { placeholder: 'https://api.example.com/v1' }),
        field('learnDecisionModel', t('settings.decision.model'), { placeholder: 'decision-1' }),
        field('learnDecisionApiKey', t('settings.decision.apiKey'), { type: 'password', full: true, placeholder: 'DECISION_API_KEY' })
      ),
      h(
        'div',
        { className: 'slate-decision-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'slate-secondary slate-decision-btn',
            'data-slate-decision-test': 'true',
            disabled: testing || !(ddraft.learnDecisionBaseUrl || '').trim() || !(ddraft.learnDecisionModel || '').trim(),
            onClick: () => void test(),
          },
          testing ? t('settings.decision.testing') : t('settings.decision.test')
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'slate-secondary slate-decision-btn',
            'data-slate-decision-fetch-models': 'true',
            disabled: fetchingModels || !(ddraft.learnDecisionBaseUrl || '').trim(),
            onClick: () => void fetchModels(),
          },
          fetchingModels ? t('settings.decision.fetchingModels') : t('settings.decision.fetchModels')
        ),
        shownRun?.text
          ? h('span', { className: shownRun.tone === 'error' ? 'slate-error' : shownRun.tone === 'ok' ? 'slate-ok' : 'slate-hint', role: shownRun.tone === 'error' ? 'alert' : 'status', 'data-slate-decision-test-msg': 'true' }, shownRun.text)
          : null
      ),
      shownFetch?.text || shownFetch?.models?.length > 0 || shownFetch?.suggestedBaseUrl
        ? h(
            'div',
            { className: 'slate-decision-models', 'data-slate-decision-models': 'true' },
            shownFetch?.text
              ? h('span', { className: shownFetch.tone === 'error' ? 'slate-error' : shownFetch.tone === 'ok' ? 'slate-ok' : 'slate-hint', role: shownFetch.tone === 'error' ? 'alert' : 'status', 'data-slate-decision-fetch-msg': 'true' }, shownFetch.text)
              : null,
            shownFetch?.models?.length > 0
              ? h(
                  'div',
                  { className: 'slate-decision-model-list', 'data-slate-decision-model-list': 'true' },
                  shownFetch.models.map((m) =>
                    h(
                      'button',
                      {
                        key: m,
                        type: 'button',
                        className: 'slate-secondary slate-decision-chip',
                        'data-slate-decision-model-chip': m,
                        'data-active': cleanModel === m ? 'true' : 'false',
                        disabled: !writable,
                        onClick: () => setD({ ...ddraft, learnDecisionModel: m, learnDecisionHostModel: '' }),
                      },
                      m
                    )
                  )
                )
              : null,
            shownFetch?.suggestedBaseUrl
              ? h(
                  'div',
                  { className: 'slate-decision-row', 'data-slate-decision-suggested-url': shownFetch.suggestedBaseUrl },
                  h('span', { className: 'slate-hint' }, t('settings.decision.suggestedUrlHint', { url: shownFetch.suggestedBaseUrl })),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'slate-secondary slate-decision-btn',
                      'data-slate-decision-use-suggested-url': 'true',
                      disabled: !writable,
                      onClick: () => setD({ ...ddraft, learnDecisionBaseUrl: shownFetch.suggestedBaseUrl, learnDecisionHostModel: '' }),
                    },
                    t('settings.decision.useSuggestedUrl')
                  )
                )
              : null
          )
        : null
    )
  );
}

/** A bare switch (card title row). */
function SlateSwitch({ label, checked, onChange, disabled }) {
  return h(
    'button',
    { type: 'button', className: 'slate-toggle', role: 'switch', 'aria-checked': checked, 'aria-label': label, 'data-on': checked ? 'true' : 'false', disabled, onClick: () => onChange(!checked) },
    h('span')
  );
}

/** Family rows on the "Works with" card, in this order (§4.9.2). */
const SETTINGS_FAMILY = Object.freeze([
  { key: 'strata', name: 'DSH-Strata' },
  { key: 'mem0', name: 'DSH-Mem0' },
  // `mem0Milestone` (save to memory) adds no row in this phase; when it ships, it extends
  // the DSH-Mem0 description, not a switch (user 2026-12-01).
]);
const SETTINGS_FAMILY_STATES = Object.freeze(['linked', 'installed', 'absent']);

/**
 * Sentences that depend on `detail` (family spec §2.2, Slate's page). Strata linked v3 or later
 * reads like v2. Any other detail uses the state's base sentence: linked v1, installed old, absent. Strata never reports `off`.
 * "linked v1 + save to memory" waits for Phase 2.
 */
const SETTINGS_FAMILY_DETAIL_KEYS = Object.freeze({
  strata: Object.freeze({ 'linked.v2': 'linkedV2', 'installed.new': 'installedNew', 'installed.error': 'installedError' }),
  mem0: Object.freeze({ 'installed.off': 'installedOff', 'installed.new': 'installedNew', 'installed.error': 'installedError' }),
});

/**
 * Row `{ state, detail }` from the snapshot's `capabilities.family[key]`: the `{ state, detail }`
 * object, or the older bare state string. Anything else reads as not installed.
 */
function settingsFamilyState(caps, key) {
  const reported = caps?.family?.[key];
  const state = typeof reported === 'string' ? reported : reported?.state;
  if (!SETTINGS_FAMILY_STATES.includes(state)) return { state: 'absent', detail: null };
  const detail = typeof reported?.detail === 'string' ? reported.detail : null;
  return { state, detail: state === 'absent' ? null : detail };
}

function settingsFamilyTextKey(key, state, detail) {
  // Strata v2 and every later version that links offer lines() (user 2026-12-12, SPEC §3.1 rule 5).
  if (key === 'strata' && state === 'linked' && /^v\d+$/.test(detail || '') && Number(detail.slice(1)) >= 2) detail = 'v2';
  const variant = detail ? SETTINGS_FAMILY_DETAIL_KEYS[key]?.[`${state}.${detail}`] : null;
  return `settings.family.${key}.${variant || state}`;
}

function SlateFamilyRows({ t, caps }) {
  return h(
    'ul',
    { className: 'slate-family' },
    SETTINGS_FAMILY.map(({ key, name }) => {
      const { state: st, detail } = settingsFamilyState(caps, key);
      return h(
        'li',
        { key, className: 'slate-family-row', 'data-slate-family': key, 'data-state': st, 'data-detail': detail || undefined },
        h('span', { className: 'slate-family-name' }, name),
        h(
          'span',
          { className: 'slate-family-status' },
          h('span', { className: 'slate-family-state', 'data-state': st }, t(`settings.family.state.${st}`)),
          ` · ${t(settingsFamilyTextKey(key, st, detail))}`
        )
      );
    })
  );
}

/**
 * Floating save bar (§4.9.1), same as DSH-Mem0's SaveBar: only while something is unsaved, and
 * right after a save (saved / error). Last in the page's flow, so at the end of the page it
 * sits under the Reset row instead of over it.
 */
function SlateSaveBar({ t, writable, dirty, state, onSave, onDiscard, disabled }) {
  if (!writable) return null;
  const { phase, message } = state;
  if (!dirty && phase !== 'saved' && phase !== 'error') return null;
  const tone = phase === 'error' ? 'error' : dirty ? 'warn' : 'ok';
  const busy = disabled || phase === 'saving';
  return h(
    'div',
    { className: 'slate-savebar', role: 'status', 'data-slate-savebar': tone },
    h('span', { className: 'slate-savebar-dot', 'data-tone': tone, 'aria-hidden': 'true' }),
    h('span', { className: tone === 'error' ? 'slate-savebar-text slate-error' : 'slate-savebar-text' }, tone === 'warn' ? t('settings.unsaved') : message),
    dirty ? h('button', { type: 'button', className: 'slate-secondary slate-sm', 'data-slate-discard': 'true', disabled: busy, onClick: onDiscard }, t('settings.discard')) : null,
    dirty
      ? h('button', { type: 'button', className: 'slate-primary slate-sm', 'data-slate-save': 'true', disabled: busy, onClick: onSave }, phase === 'saving' ? t('settings.saving') : t('settings.save'))
      : null
  );
}

function SlateSettingsPage({ ctx, feed, callRpc, api, openSession, getLocale, subscribeLocale }) {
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
  const [resetState, setResetState] = React.useState({ phase: 'idle', message: '' });
  const [confirmReset, setConfirmReset] = React.useState(false);
  const [capabilities, setCapabilities] = React.useState(() => feed.getState().snapshot?.capabilities || null);
  // 0.3.2: 决策模型 keys of the 边聊边记 card.
  const [ddraft, setDdraft] = React.useState(null);
  const [dinitial, setDinitial] = React.useState(null);
  const [autoLedger, setAutoLedger] = React.useState(() => feed.getState().snapshot?.autoLedger || null);
  const [decisionModel, setDecisionModel] = React.useState(() => feed.getState().snapshot?.decisionModel || null);
  const [savedMinRev, setSavedMinRev] = React.useState(0);
  const [resuming, setResuming] = React.useState(false);
  const [customResumed, setCustomResumed] = React.useState(false);

  React.useEffect(() => (form?.subscribe ? form.subscribe(() => setSnapshot(form.getSnapshot())) : undefined), [form]);
  React.useEffect(() => {
    const sync = () => {
      const snap = feed.getState().snapshot;
      setCapabilities(snap?.capabilities || null);
      setAutoLedger(snap?.autoLedger || null);
      setDecisionModel(snap?.decisionModel || null);
      if (snap?.decisionModel?.modelEnv?.customDecision?.paused === false) setCustomResumed(false);
    };
    const unsubscribe = feed.subscribe(sync);
    sync();
    return unsubscribe;
  }, [feed]);
  React.useEffect(() => {
    if (snapshot?.status !== 'ready') return;
    if (savedMinRev > 0 && typeof snapshot.revision === 'number' && snapshot.revision < savedMinRev) return;
    if (savedMinRev > 0) setSavedMinRev(0);
    const next = resolveSettings(snapshot.value);
    // Follow outside changes while nothing is being edited.
    setInitial((current) => {
      if (!current || !draft || JSON.stringify(draft) === JSON.stringify(current)) setDraft(next);
      return next;
    });
    const nextD = settingsResolveDecisionDraft(snapshot.value);
    setDinitial((current) => {
      if (!current || !ddraft || JSON.stringify(ddraft) === JSON.stringify(current)) setDdraft(nextD);
      return nextD;
    });
  }, [snapshot, savedMinRev]);

  // As in DSH-Mem0: the saved message goes away by itself.
  React.useEffect(() => {
    if (state.phase !== 'saved') return undefined;
    const timer = setTimeout(() => setState((current) => (current.phase === 'saved' ? { phase: 'idle', message: '' } : current)), 2600);
    return () => clearTimeout(timer);
  }, [state]);

  const header = h('div', null, h('h3', { className: 'slate-title' }, t('settings.title')), h('p', { className: 'slate-sub' }, t('settings.subtitle')));
  if (!form || !draft || !initial || !ddraft || !dinitial) {
    return h('div', { className: 'slate-page', 'data-slate-settings': 'true', lang: locale }, header, h('p', { className: 'slate-sub' }, t('settings.loading')));
  }

  const writable = snapshot.writable !== false;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial) || settingsDecisionSaveOps(ddraft, dinitial).length > 0;
  const clearStatus = () => {
    setState({ phase: 'idle', message: '' });
    setResetState({ phase: 'idle', message: '' });
  };
  const set = (key) => (value) => {
    setDraft({ ...draft, [key]: value });
    clearStatus();
  };
  const setD = (next) => {
    setDdraft(next);
    clearStatus();
  };
  const discard = () => {
    setDraft(initial);
    setDdraft(dinitial);
    clearStatus();
  };

  const save = async () => {
    const changes = [...settingsSaveOps(draft, initial), ...settingsDecisionSaveOps(ddraft, dinitial)];
    if (!changes.length) return;
    // Stored keys of removed settings cards go with the first save.
    const ops = settingsDedupeOps([...changes, ...settingsLegacyDropOps(snapshot.value)]);
    setResetState({ phase: 'idle', message: '' });
    setState({ phase: 'saving', message: '' });
    const revAtSave = snapshot?.revision;
    try {
      const accepted = await form.mutate(ops, revAtSave);
      if (accepted) {
        if (typeof revAtSave === 'number') setSavedMinRev(revAtSave + 1);
        setInitial({ ...draft });
        setDinitial({ ...ddraft });
        if (ops.some((op) => op.op === 'set' && op.path?.[0] === 'learnDecisionEnabled' && op.value === true)) setCustomResumed(true);
      }
      setState(accepted ? { phase: 'saved', message: SETTINGS_NEEDS_RESTART ? `${t('settings.saved')} · ${t('settings.restartHint')}` : t('settings.saved') } : { phase: 'error', message: t('settings.saveFailed') });
    } catch {
      setState({ phase: 'error', message: t('settings.saveFailed') });
    }
  };

  const resumeCustom = async () => {
    if (!writable || resuming || state.phase === 'saving' || resetState.phase === 'saving') return;
    const ops = settingsDedupeOps([
      { op: 'set', path: ['learnDecisionEnabled'], value: true },
      ...settingsLegacyDropOps(snapshot.value),
    ]);
    setResetState({ phase: 'idle', message: '' });
    setState({ phase: 'saving', message: '' });
    setResuming(true);
    const revAtSave = snapshot?.revision;
    try {
      const accepted = await form.mutate(ops, revAtSave);
      if (accepted) {
        if (typeof revAtSave === 'number') setSavedMinRev(revAtSave + 1);
        setCustomResumed(true);
      }
      setState(accepted ? { phase: 'saved', message: SETTINGS_NEEDS_RESTART ? `${t('settings.saved')} · ${t('settings.restartHint')}` : t('settings.saved') } : { phase: 'error', message: t('settings.saveFailed') });
    } catch {
      setState({ phase: 'error', message: t('settings.saveFailed') });
    } finally {
      setResuming(false);
    }
  };

  const reset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    setState({ phase: 'idle', message: '' });
    setResetState({ phase: 'saving', message: '' });
    const revAtReset = snapshot?.revision;
    try {
      const accepted = await form.mutate(settingsDedupeOps(settingsResetOps()), revAtReset);
      if (accepted) {
        if (typeof revAtReset === 'number') setSavedMinRev(revAtReset + 1);
        setDraft({ ...DEFAULT_SETTINGS });
        setInitial({ ...DEFAULT_SETTINGS });
        setDdraft(settingsResolveDecisionDraft({}));
        setDinitial(settingsResolveDecisionDraft({}));
        setCustomResumed(false);
      }
      setResetState(accepted ? { phase: 'saved', message: t('settings.resetDone') } : { phase: 'error', message: t('settings.saveFailed') });
    } catch {
      setResetState({ phase: 'error', message: t('settings.saveFailed') });
    }
  };

  const caps = capabilities || {};
  const known = Boolean(capabilities);

  return h(
    'div',
    { className: 'slate-page', 'data-slate-settings': 'true', lang: locale },
    header,
    // Card order: 边聊边记 → status bar → new chat → works with.
    h(SlateLedgerCard, { t, ddraft, setD, writable, autoLedger, decisionModel, callRpc, onResumeCustom: resumeCustom, resuming, customResumed }),
    h(
      'section',
      { className: 'slate-card', 'data-slate-dock': 'true' },
      h('h4', { className: 'slate-card-title' }, t('settings.card.dock')),
      h(SlateToggle, { label: t('settings.dockEnabled'), checked: draft.dockEnabled, disabled: !writable, onChange: set('dockEnabled') }),
      h(SlateToggle, { label: t('settings.dockDetails'), hint: t('settings.dockDetailsHint'), checked: draft.dockDetails, disabled: !writable, onChange: set('dockDetails') })
    ),
    h(
      'section',
      { className: 'slate-card', 'data-slate-handoff': 'true' },
      h('h4', { className: 'slate-card-title' }, t('settings.card.handoff')),
      h(SlateToggle, { label: t('settings.handoffEnabled'), hint: t('settings.handoffEnabledHint'), checked: draft.handoffEnabled, disabled: !writable, onChange: set('handoffEnabled') })
    ),
    // Status only, no switches (user 2026-12-01).
    known ? h('section', { className: 'slate-card', 'data-slate-interop': 'true' }, h('h4', { className: 'slate-card-title' }, t('settings.card.interop')), h(SlateFamilyRows, { t, caps })) : null,
    h(
      'div',
      { className: 'slate-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'slate-secondary',
          'data-slate-reset': 'true',
          disabled: !writable || state.phase === 'saving' || resetState.phase === 'saving',
          onClick: () => void reset(),
          onBlur: () => setConfirmReset(false),
        },
        confirmReset ? t('settings.resetConfirm') : t('settings.reset')
      ),
      resetState.phase === 'saved' ? h('span', { className: 'slate-ok', role: 'status' }, SETTINGS_NEEDS_RESTART ? `${resetState.message} · ${t('settings.restartHint')}` : resetState.message) : null,
      resetState.phase === 'error' ? h('span', { className: 'slate-error', role: 'alert' }, resetState.message) : null
    ),
    !writable ? h('p', { className: 'slate-error' }, t('settings.readOnly')) : null,
    h(SlateSaveBar, { t, writable, dirty, state, onSave: () => void save(), onDiscard: discard, disabled: resetState.phase === 'saving' })
  );
}

/** `plugins.bundle.config` for `@lightcheng/dsh-slate`, only where the Host offers config forms. */
function mountSlateSettings(ctx, { feed, callRpc, api, openSession, getLocale, subscribeLocale }) {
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
        h(SlateSettingsPage, { ctx: child, feed, callRpc, api, openSession, getLocale, subscribeLocale })
      )
    );
  });
}
