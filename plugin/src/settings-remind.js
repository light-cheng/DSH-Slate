/**
 * Settings page, new cards (SPEC §4.9.2 / §4.9.4, M10): the reminder level, the
 * per-kind "custom" overrides, "when another session has a problem" and the
 * board card's switch. Pure functions, no React; shared by the Client bundle
 * (scripts/build.mjs strips the ESM syntax) and `test/settings-remind.test.mjs`.
 *
 * Key names and presets follow SPEC §4.9.2 / §4.9.3 / §2.11.3. The Host side of
 * these keys (lib/config.js, cordis.patch.yml, the effective `settings.remind`
 * in the snapshot) belongs to M8; this file only reads and writes the config
 * form row, so it keeps its own copy of the defaults until M8 lands.
 */

export const REMIND_LEVELS = Object.freeze(['off', 'restrained', 'standard', 'active']);
/** The seven reminder kinds, in the order the "custom" list shows them (§4.9.4). */
export const REMIND_KINDS = Object.freeze(['stale', 'gap', 'loop', 'conflict', 'regress', 'relay', 'recon']);
export const REMIND_LOOP_CHOICES = Object.freeze([2, 3, 4]);
export const REMIND_MAX_CHOICES = Object.freeze([1, 2, 3]);
export const OTHER_SESSION_ACTIONS = Object.freeze(['board', 'send', 'spawn']);

/** §2.11.3: kinds, loop threshold and max reminders per level. */
export const REMIND_PRESETS = Object.freeze({
  off: Object.freeze({ kinds: Object.freeze([]), loopThreshold: 3, maxRepeats: 2 }),
  restrained: Object.freeze({ kinds: Object.freeze(['stale', 'gap', 'loop', 'conflict']), loopThreshold: 3, maxRepeats: 2 }),
  standard: Object.freeze({ kinds: Object.freeze(['stale', 'gap', 'loop', 'conflict', 'regress', 'relay']), loopThreshold: 3, maxRepeats: 2 }),
  active: Object.freeze({ kinds: Object.freeze(['stale', 'gap', 'loop', 'conflict', 'regress', 'relay', 'recon']), loopThreshold: 2, maxRepeats: 3 }),
});

/** Defaults of the plain keys this module edits (same values as SPEC §4.9.3). */
export const REMIND_DEFAULTS = Object.freeze({
  remindEnabled: true,
  remindLevel: 'restrained',
  otherSessionAction: 'send',
  awaySummary: true,
});
export const REMIND_PLAIN_KEYS = Object.freeze(Object.keys(REMIND_DEFAULTS));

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
    types: Object.fromEntries(REMIND_KINDS.map((kind) => [kind, preset.kinds.includes(kind)])),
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
    overrides: { types: {} },
  };
  const types = input.remindTypes && typeof input.remindTypes === 'object' && !Array.isArray(input.remindTypes) ? input.remindTypes : {};
  for (const kind of REMIND_KINDS) if (typeof types[kind] === 'boolean') draft.overrides.types[kind] = types[kind];
  if (REMIND_LOOP_CHOICES.includes(input.remindLoopThreshold)) draft.overrides.loopThreshold = input.remindLoopThreshold;
  if (REMIND_MAX_CHOICES.includes(input.remindMaxRepeats)) draft.overrides.maxRepeats = input.remindMaxRepeats;
  return normalizeRemindDraft(draft);
}

/** Drop overrides equal to the preset of the draft's level, so a match goes back to the level. */
export function normalizeRemindDraft(draft) {
  const preset = remindPreset(draft.remindLevel);
  const types = {};
  for (const kind of REMIND_KINDS) {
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
    types: Object.fromEntries(REMIND_KINDS.map((kind) => [kind, typeof o.types?.[kind] === 'boolean' ? o.types[kind] : preset.types[kind]])),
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

/** Kinds to list (relay only with Strata's v2 fold lines, §2.11.3). */
export function remindVisibleKinds(hasRelay) {
  return REMIND_KINDS.filter((kind) => kind !== 'relay' || hasRelay);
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
  const key = draft.remindLevel === 'standard' && !hasRelay ? 'settings.levelDesc.standardNoRelay' : `settings.levelDesc.${draft.remindLevel}`;
  return { name: levelName, base: '', body: t(key) };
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
  for (const kind of REMIND_KINDS) {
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
 * (`settings.remind.envOverride` in the snapshot, §2.11.3), or null.
 */
export function remindEnvOverride(snapshotSettings) {
  const value = snapshotSettings?.remind?.envOverride;
  return REMIND_LEVELS.includes(value) ? value : null;
}
