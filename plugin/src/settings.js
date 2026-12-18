/**
 * Settings defaults and resolution (SPEC §4.9.2 / §4.9.3).
 * Zero dependencies so the Host works even when `lib/config.js` (schemastery) fails to load.
 * M4 builds the settings page on top of this.
 */

export const REFRESH_SECONDS_CHOICES = Object.freeze([10, 30, 60, 300, 0]);
export const RECENT_DONE_HOURS_CHOICES = Object.freeze([2, 24, 72]);
export const AUTONOMY_LEVELS = Object.freeze(['auto', 'default', 'confirm']);
export const OTHER_SESSION_ACTIONS = Object.freeze(['board', 'send', 'spawn']);
export const LEARN_FREQUENCIES = Object.freeze(['daily', '3days', 'weekly', 'manual']);
export const LEARN_MODEL_MODES = Object.freeze(['auto', 'default', 'custom']);
export const LEARN_RUN_INPUT_CAP_RANGE = Object.freeze([1000, 1000000]);
export const LEARN_RUN_OUTPUT_CAP_RANGE = Object.freeze([500, 100000]);
export const LEARN_MONTHLY_CAP_RANGE = Object.freeze([50000, 50000000]);
/** Whole number inside an inclusive [min, max] range. */
export function inRange(value, [min, max]) {
  return Number.isInteger(value) && value >= min && value <= max;
}
/**
 * Keys of the removed 「提醒模型」 settings card (reminder level, master switch, per-kind
 * overrides, loop / repeat limits, waking). A stored value is ignored on read and dropped
 * (`unset`) by the next save or reset of the settings page.
 */
export const LEGACY_REMIND_KEYS = Object.freeze([
  'remindEnabled',
  'remindLevel',
  'remindTypes',
  'remindLoopThreshold',
  'remindMaxRepeats',
  'remindWakeFirstMinutes',
  'remindWakeStepMinutes',
  'remindWakeMaxHours',
  'remindWakeMax',
]);

/** Must stay identical to the `config` block in `cordis.patch.yml`. */
export const DEFAULT_SETTINGS = Object.freeze({
  refreshSeconds: 60,
  recentDoneHours: 24,
  dockEnabled: true,
  dockDetails: false,
  offerSaveToMemory: true,
  autonomyLevel: 'default',
  handoffEnabled: true,
  otherSessionAction: 'send',
  awaySummary: true,
  learnEnabled: false,
  learnModelMode: 'auto',
  learnFrequency: 'daily',
  learnOnSessionEnd: false,
  learnDisableApplied: false,
  learnRunInputCap: 60000,
  learnRunOutputCap: 16000,
  learnMonthlyCap: 2000000,
});

/**
 * Unwrap a schemastery volatile reference, leaving plain objects as they are
 * (same contract as DSH-Strata `lib/settings.js`).
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
export function unwrapConfig(raw) {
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
export function resolveSettings(raw) {
  const input = unwrapConfig(raw);
  const pickChoice = (key, choices) => (choices.includes(input[key]) ? input[key] : DEFAULT_SETTINGS[key]);
  const pickBool = (key) => (typeof input[key] === 'boolean' ? input[key] : DEFAULT_SETTINGS[key]);
  const pickRange = (key, range) => (inRange(input[key], range) ? input[key] : DEFAULT_SETTINGS[key]);
  return {
    refreshSeconds: pickChoice('refreshSeconds', REFRESH_SECONDS_CHOICES),
    recentDoneHours: pickChoice('recentDoneHours', RECENT_DONE_HOURS_CHOICES),
    dockEnabled: pickBool('dockEnabled'),
    dockDetails: pickBool('dockDetails'),
    offerSaveToMemory: pickBool('offerSaveToMemory'),
    autonomyLevel: pickChoice('autonomyLevel', AUTONOMY_LEVELS),
    handoffEnabled: pickBool('handoffEnabled'),
    otherSessionAction: pickChoice('otherSessionAction', OTHER_SESSION_ACTIONS),
    awaySummary: pickBool('awaySummary'),
    learnEnabled: pickBool('learnEnabled'),
    learnModelMode: pickChoice('learnModelMode', LEARN_MODEL_MODES),
    learnFrequency: pickChoice('learnFrequency', LEARN_FREQUENCIES),
    learnOnSessionEnd: pickBool('learnOnSessionEnd'),
    learnDisableApplied: pickBool('learnDisableApplied'),
    learnRunInputCap: pickRange('learnRunInputCap', LEARN_RUN_INPUT_CAP_RANGE),
    learnRunOutputCap: pickRange('learnRunOutputCap', LEARN_RUN_OUTPUT_CAP_RANGE),
    learnMonthlyCap: pickRange('learnMonthlyCap', LEARN_MONTHLY_CAP_RANGE),
    ...pickCustomDecision(input),
  };
}

function pickCustomDecision(input) {
  const out = {};
  if (typeof input.learnDecisionBaseUrl === 'string' && input.learnDecisionBaseUrl.trim()) {
    out.learnDecisionBaseUrl = input.learnDecisionBaseUrl.trim().slice(0, 500);
  }
  if (typeof input.learnDecisionModel === 'string' && input.learnDecisionModel.trim()) {
    out.learnDecisionModel = input.learnDecisionModel.trim().slice(0, 200);
  }
  if (typeof input.learnDecisionApiKey === 'string' && input.learnDecisionApiKey.trim()) {
    out.learnDecisionApiKey = input.learnDecisionApiKey.trim().slice(0, 500);
  }
  return out;
}

/**
 * True for `localhost`, `*.localhost`, 127.0.0.0/8 and `[::1]`.
 * @param {string} hostname as parsed by `URL` (IPv6 in brackets)
 */
export function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '[::1]' || h === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/**
 * True when `raw` is a plain-http URL to another machine (refused as a decision model address).
 * @param {unknown} raw
 */
export function isInsecureDecisionBaseUrl(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return false;
  try {
    const u = new URL(text);
    return u.protocol === 'http:' && !isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Strip userinfo/query/hash from a custom base URL before exposing it in snapshots or UI.
 * Plain http is accepted only for this machine (loopback); anything else returns ''.
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeDecisionBaseUrl(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  try {
    const u = new URL(text);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    // The API key and project text travel to this address: plain http only to this machine.
    if (u.protocol === 'http:' && !isLoopbackHost(u.hostname)) return '';
    u.username = '';
    u.password = '';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * The `settings` object of the snapshot (§5.3): display keys, the other-session action and
 * the away summary switch.
 */
export function snapshotSettings(settings) {
  const s = settings && typeof settings === 'object' ? settings : DEFAULT_SETTINGS;
  return {
    refreshSeconds: s.refreshSeconds,
    recentDoneHours: s.recentDoneHours,
    dockEnabled: s.dockEnabled,
    dockDetails: s.dockDetails,
    offerSaveToMemory: s.offerSaveToMemory,
    otherSessionAction: OTHER_SESSION_ACTIONS.includes(s.otherSessionAction) ? s.otherSessionAction : DEFAULT_SETTINGS.otherSessionAction,
    awaySummary: s.awaySummary !== false,
    learn: {
      enabled: s.learnEnabled === true,
      modelMode: LEARN_MODEL_MODES.includes(s.learnModelMode) ? s.learnModelMode : DEFAULT_SETTINGS.learnModelMode,
      customBaseUrl: sanitizeDecisionBaseUrl(s.learnDecisionBaseUrl),
      customModel: typeof s.learnDecisionModel === 'string' ? s.learnDecisionModel.trim() : '',
      customHasApiKey: typeof s.learnDecisionApiKey === 'string' && s.learnDecisionApiKey.trim().length > 0,
      frequency: LEARN_FREQUENCIES.includes(s.learnFrequency) ? s.learnFrequency : DEFAULT_SETTINGS.learnFrequency,
      onSessionEnd: s.learnOnSessionEnd === true,
      disableApplied: s.learnDisableApplied === true,
      runInputCap: inRange(s.learnRunInputCap, LEARN_RUN_INPUT_CAP_RANGE) ? s.learnRunInputCap : DEFAULT_SETTINGS.learnRunInputCap,
      runOutputCap: inRange(s.learnRunOutputCap, LEARN_RUN_OUTPUT_CAP_RANGE) ? s.learnRunOutputCap : DEFAULT_SETTINGS.learnRunOutputCap,
      monthlyCap: inRange(s.learnMonthlyCap, LEARN_MONTHLY_CAP_RANGE) ? s.learnMonthlyCap : DEFAULT_SETTINGS.learnMonthlyCap,
    },
  };
}

export const LEARN_SETTINGS_KEYS = Object.freeze([
  'learnEnabled',
  'learnModelMode',
  'learnDecisionBaseUrl',
  'learnDecisionModel',
  'learnDecisionApiKey',
  'learnFrequency',
  'learnOnSessionEnd',
  'learnDisableApplied',
  'learnRunInputCap',
  'learnRunOutputCap',
  'learnMonthlyCap',
]);

/** Keys the settings page edits, in page order (SPEC §4.9.2); rule learning keys are separate. */
export const SETTINGS_KEYS = Object.freeze(['refreshSeconds', 'recentDoneHours', 'dockEnabled', 'dockDetails', 'offerSaveToMemory', 'awaySummary']);

/**
 * Config-form ops that turn `initial` into `draft` (same semantics as DSH-Strata's
 * page): unchanged keys are skipped; a value equal to its default is `unset` so a
 * later default applies; anything else is `set`.
 * @returns {{ op: 'set' | 'unset', path: string[], value?: unknown }[]}
 */
export function settingsSaveOps(draft, initial) {
  const ops = [];
  for (const key of SETTINGS_KEYS) {
    if (draft[key] === initial[key]) continue;
    ops.push(draft[key] === DEFAULT_SETTINGS[key] ? { op: 'unset', path: [key] } : { op: 'set', path: [key], value: draft[key] });
  }
  return ops;
}

/** "Restore defaults": every key unset, and any stored key of the removed reminder card. */
export function settingsResetOps() {
  return [...SETTINGS_KEYS, ...LEGACY_REMIND_KEYS].map((key) => ({ op: 'unset', path: [key] }));
}

/**
 * `unset` ops for keys of the removed reminder card still present in the stored config,
 * so the next save drops them. Values are never read.
 * @param {unknown} raw stored config (plain object or volatile reference)
 */
export function settingsLegacyDropOps(raw) {
  const input = unwrapConfig(raw);
  return LEGACY_REMIND_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(input, key)).map((key) => ({ op: 'unset', path: [key] }));
}
