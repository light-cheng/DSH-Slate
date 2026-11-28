/**
 * Settings defaults and resolution (SPEC §4.9.2 / §4.9.3).
 * Zero dependencies so the Host works even when `lib/config.js` (schemastery) fails to load.
 * M4 builds the settings page on top of this.
 */

export const REFRESH_SECONDS_CHOICES = Object.freeze([10, 30, 60, 300, 0]);
export const RECENT_DONE_HOURS_CHOICES = Object.freeze([2, 24, 72]);

/** Must stay identical to the `config` block in `cordis.patch.yml`. */
export const DEFAULT_SETTINGS = Object.freeze({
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
export const SETTINGS_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS));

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

/** "Restore defaults": every key unset. */
export function settingsResetOps() {
  return SETTINGS_KEYS.map((key) => ({ op: 'unset', path: [key] }));
}
