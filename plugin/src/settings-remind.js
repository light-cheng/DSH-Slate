/**
 * Settings page, new cards (SPEC §4.9.2 / §4.9.4, M10): the reminder level, the
 * per-kind "custom" overrides, "when another session has a problem" and the
 * board card's switch. Pure functions, no React; shared by the Client bundle
 * (scripts/build.mjs strips the ESM syntax; src/settings.js comes first in the
 * same scope) and `test/settings-remind.test.mjs`.
 *
 * Levels, kinds, presets, choices and defaults are M8's (src/settings.js), the
 * same definitions the Host merges into `settings.remind`; this file only adds
 * the page's display order and the draft / save logic.
 */

import {
  DEFAULT_SETTINGS,
  OTHER_SESSION_ACTIONS,
  REMIND_LEVELS,
  REMIND_LOOP_THRESHOLD_CHOICES,
  REMIND_MAX_REPEATS_CHOICES,
  REMIND_PRESETS,
  REMIND_WAKE_MAX_RANGE,
  REMIND_WAKE_FIRST_RANGE,
  REMIND_WAKE_HOURS_RANGE,
  REMIND_WAKE_STEP_RANGE,
  inRange,
} from './settings.js';

/** The eight kinds in the order the "custom" list shows them (§4.9.4); REMIND_KINDS is the priority order. */
export const REMIND_DISPLAY_KINDS = Object.freeze(['failing', 'stale', 'gap', 'loop', 'conflict', 'regress', 'relay', 'recon']);

/** Plain keys of the remind and board cards, with M8's defaults (§4.9.3). */
export const REMIND_PLAIN_KEYS = Object.freeze(['remindEnabled', 'remindLevel', 'otherSessionAction', 'awaySummary', 'remindWakeFirstMinutes', 'remindWakeStepMinutes', 'remindWakeMaxHours', 'remindWakeMax']);
export const REMIND_DEFAULTS = Object.freeze(Object.fromEntries(REMIND_PLAIN_KEYS.map((key) => [key, DEFAULT_SETTINGS[key]])));

function unwrap(raw) {
  let value = raw;
  try {
    value = raw && typeof raw.get === 'function' ? raw.get() : raw;
  } catch {
    value = null;
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** The preset of a level as `{ types: {kind: bool}, loopThreshold, maxRepeats }`. */
export function remindPreset(level) {
  const preset = REMIND_PRESETS[level] || REMIND_PRESETS[REMIND_DEFAULTS.remindLevel];
  return {
    types: Object.fromEntries(REMIND_DISPLAY_KINDS.map((kind) => [kind, preset.types[kind] === true])),
    loopThreshold: preset.loopThreshold,
    maxRepeats: preset.maxRepeats,
  };
}

/**
 * Read the form row into a draft. Overrides keep only values that differ from
 * the preset of the stored level ("not set = follow the level", §4.9.2).
 * @returns {{ remindEnabled: boolean, remindLevel: string, otherSessionAction: string, awaySummary: boolean,
 *             overrides: { types: Record<string, boolean>, loopThreshold?: number, maxRepeats?: number } }}
 */
export function resolveRemindDraft(raw) {
  const input = unwrap(raw);
  const pick = (key, ok) => (ok(input[key]) ? input[key] : REMIND_DEFAULTS[key]);
  const draft = {
    remindEnabled: pick('remindEnabled', (v) => typeof v === 'boolean'),
    remindLevel: pick('remindLevel', (v) => REMIND_LEVELS.includes(v)),
    otherSessionAction: pick('otherSessionAction', (v) => OTHER_SESSION_ACTIONS.includes(v)),
    awaySummary: pick('awaySummary', (v) => typeof v === 'boolean'),
    remindWakeFirstMinutes: pick('remindWakeFirstMinutes', (v) => inRange(v, REMIND_WAKE_FIRST_RANGE)),
    remindWakeStepMinutes: pick('remindWakeStepMinutes', (v) => inRange(v, REMIND_WAKE_STEP_RANGE)),
    remindWakeMaxHours: pick('remindWakeMaxHours', (v) => inRange(v, REMIND_WAKE_HOURS_RANGE)),
    remindWakeMax: pick('remindWakeMax', (v) => inRange(v, REMIND_WAKE_MAX_RANGE)),
    overrides: { types: {} },
  };
  const types = input.remindTypes && typeof input.remindTypes === 'object' && !Array.isArray(input.remindTypes) ? input.remindTypes : {};
  for (const kind of REMIND_DISPLAY_KINDS) if (typeof types[kind] === 'boolean') draft.overrides.types[kind] = types[kind];
  if (REMIND_LOOP_THRESHOLD_CHOICES.includes(input.remindLoopThreshold)) draft.overrides.loopThreshold = input.remindLoopThreshold;
  if (REMIND_MAX_REPEATS_CHOICES.includes(input.remindMaxRepeats)) draft.overrides.maxRepeats = input.remindMaxRepeats;
  return normalizeRemindDraft(draft);
}

/** Drop overrides equal to the preset of the draft's level, so a match goes back to the level. */
export function normalizeRemindDraft(draft) {
  const preset = remindPreset(draft.remindLevel);
  const types = {};
  for (const kind of REMIND_DISPLAY_KINDS) {
    const value = draft.overrides?.types?.[kind];
    if (typeof value === 'boolean' && value !== preset.types[kind]) types[kind] = value;
  }
  const overrides = { types };
  if (draft.overrides?.loopThreshold != null && draft.overrides.loopThreshold !== preset.loopThreshold) overrides.loopThreshold = draft.overrides.loopThreshold;
  if (draft.overrides?.maxRepeats != null && draft.overrides.maxRepeats !== preset.maxRepeats) overrides.maxRepeats = draft.overrides.maxRepeats;
  return { ...draft, overrides };
}

/** True when any override is left (the level line says "Custom (from {level})"). */
export function remindIsCustom(draft) {
  const o = draft?.overrides || {};
  return Object.keys(o.types || {}).length > 0 || o.loopThreshold != null || o.maxRepeats != null;
}

/** What the page shows: preset merged with overrides. */
export function remindEffective(draft) {
  const preset = remindPreset(draft.remindLevel);
  const o = draft.overrides || {};
  return {
    types: Object.fromEntries(REMIND_DISPLAY_KINDS.map((kind) => [kind, typeof o.types?.[kind] === 'boolean' ? o.types[kind] : preset.types[kind]])),
    loopThreshold: o.loopThreshold ?? preset.loopThreshold,
    maxRepeats: o.maxRepeats ?? preset.maxRepeats,
  };
}

/** Flip one kind / pick a threshold; the result is normalised against the level. */
export function remindSetType(draft, kind, on) {
  return normalizeRemindDraft({ ...draft, overrides: { ...draft.overrides, types: { ...draft.overrides.types, [kind]: on } } });
}
export function remindSetNumber(draft, key, value) {
  return normalizeRemindDraft({ ...draft, overrides: { ...draft.overrides, [key]: value } });
}
/**
 * Picking a level starts from that level's preset (overrides cleared), as in the
 * approved board prototype; "Back to the {level} preset" does the same.
 */
export function remindSetLevel(draft, level) {
  return { ...draft, remindLevel: level, overrides: { types: {} } };
}

/**
 * The waking settings (warning + spacing + count) show only while Active is the level the
 * page shows (user 2026-12-03); Light and Standard never wake a session.
 */
export function remindShowsWake(draft) {
  return Boolean(draft?.remindEnabled) && draft?.remindLevel === 'active';
}

/** A typed number for a wake field: a whole number inside its range, else null (not saved). */
export function remindWakeNumber(key, text) {
  const range = { remindWakeFirstMinutes: REMIND_WAKE_FIRST_RANGE, remindWakeStepMinutes: REMIND_WAKE_STEP_RANGE, remindWakeMaxHours: REMIND_WAKE_HOURS_RANGE }[key] || REMIND_WAKE_MAX_RANGE;
  const n = typeof text === 'number' ? text : (/^\s*\d+\s*$/.test(String(text ?? '')) ? Number(text) : NaN);
  return inRange(n, range) ? n : null;
}

/** Kinds to list (relay only with Strata's v2 fold lines, §2.11.3). */
export function remindVisibleKinds(hasRelay) {
  return REMIND_DISPLAY_KINDS.filter((kind) => kind !== 'relay' || hasRelay);
}

/**
 * The one-line description under the level bar (§4.9.4).
 * @returns {{ name: string, base: string, body: string }} the name is shown bold
 */
export function remindLevelLine(t, draft, { hasRelay = false } = {}) {
  const levelName = t(`settings.level.${draft.remindLevel}`);
  if (remindIsCustom(draft) && draft.remindLevel !== 'off') {
    const eff = remindEffective(draft);
    const on = remindVisibleKinds(hasRelay).filter((kind) => eff.types[kind]);
    const types = on.length ? on.map((kind) => t(`settings.kindList.${kind}`)).join(t('settings.typesJoin')) : t('settings.levelDesc.customNone');
    return {
      name: t('settings.levelDesc.custom'),
      base: t('settings.levelDesc.customBase', { level: levelName }),
      body: t('settings.levelDesc.customBody', { types, n: eff.loopThreshold, m: eff.maxRepeats }),
    };
  }
  // One description per level (user 2026-12-03); Standard's says Strata is needed for hand-offs.
  const name = draft.remindLevel === REMIND_DEFAULTS.remindLevel ? `${levelName}${t('settings.defaultSuffix')}` : levelName;
  return { name, base: '', body: t(`settings.levelDesc.${draft.remindLevel}`) };
}

/**
 * Config-form ops that turn `initial` into `draft` (Strata semantics): plain keys
 * equal to their default are `unset`; overrides equal to the level's preset are
 * `unset` (they are already dropped by normalisation); anything else is `set`.
 * Kinds are written one by one under `remindTypes`.
 */
export function remindSaveOps(draft, initial) {
  const ops = [];
  for (const key of REMIND_PLAIN_KEYS) {
    if (draft[key] === initial[key]) continue;
    ops.push(draft[key] === REMIND_DEFAULTS[key] ? { op: 'unset', path: [key] } : { op: 'set', path: [key], value: draft[key] });
  }
  const a = normalizeRemindDraft(draft).overrides;
  const b = initial.overrides || { types: {} };
  for (const kind of REMIND_DISPLAY_KINDS) {
    const next = a.types[kind];
    const before = b.types?.[kind];
    if (next === before) continue;
    ops.push(next === undefined ? { op: 'unset', path: ['remindTypes', kind] } : { op: 'set', path: ['remindTypes', kind], value: next });
  }
  for (const [field, key] of [['loopThreshold', 'remindLoopThreshold'], ['maxRepeats', 'remindMaxRepeats']]) {
    if (a[field] === b[field]) continue;
    ops.push(a[field] === undefined ? { op: 'unset', path: [key] } : { op: 'set', path: [key], value: a[field] });
  }
  return ops;
}

/** "Restore defaults": every key this module owns unset. */
export function remindResetOps() {
  return [...REMIND_PLAIN_KEYS, 'remindTypes', 'remindLoopThreshold', 'remindMaxRepeats'].map((key) => ({ op: 'unset', path: [key] }));
}

export function remindDefaultDraft() {
  return { ...REMIND_DEFAULTS, overrides: { types: {} } };
}

/**
 * The level the Host actually uses when `DSH_SLATE_REMINDERS` overrides it
 * (`settings.remind.envOverride` in the snapshot, §2.11.3), or null. (M8's
 * `remindEnvOverride(env)` in src/settings.js reads the variable on the Host.)
 */
export function remindSnapshotEnvLevel(snapshotSettings) {
  const value = snapshotSettings?.remind?.envOverride;
  return REMIND_LEVELS.includes(value) ? value : null;
}
