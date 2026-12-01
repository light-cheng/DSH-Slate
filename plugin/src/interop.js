/**
 * Optional sibling-plugin contracts (SPEC §3, FR-18), Phase 1.
 *
 * - `strataBudget.pressure(session)` (version 1 or 2): sampled only at `turn/end` and during
 *   reconcile, for sessions this process holds; cached as `{ ratio, at }`. `stage` is
 *   never read (it follows Strata's own tunable lines, not Slate's fixed 65 % / 75 %).
 * - `strata/fold-landed`: validated, then only `{ foldId, tier, topic ≤60 redacted, at }`
 *   is kept. `summary` is never stored.
 * - `mem0Context`: Phase 2. Phase 1 only reports whether a v1 service is present; no
 *   background, no milestone.
 *
 * Every service is looked up at use time (`ctx.get?.(name)`), every call is wrapped in
 * try/catch, and a wrong `version` or shape counts as "not installed" (§3.1, §3.4).
 */

import { redactLine } from './redact.js';

/** Accepted `strataBudget` versions (§3.1 rule 5): v2 only adds `lines()`. */
export const STRATA_BUDGET_VERSIONS = Object.freeze([1, 2]);
export const MEM0_CONTEXT_VERSION = 1;
export const RATIO_SHOW_MIN = 0.65;

function service(ctx, name) {
  try {
    const svc = ctx?.get?.(name);
    return svc && (typeof svc === 'object' || typeof svc === 'function') ? svc : null;
  } catch {
    return null;
  }
}

/** The Strata budget service when it is present and speaks version 1 or 2, else null. */
export function strataBudget(ctx) {
  const svc = service(ctx, 'strataBudget');
  if (!svc || !STRATA_BUDGET_VERSIONS.includes(svc.version) || typeof svc.pressure !== 'function') return null;
  return svc;
}

/**
 * The v2 service when it offers per-session fold lines (`lines(session)`, §3.2.1 proposal,
 * pending Strata S1), else null. Without it the hand-off reminder is hidden and cannot be
 * turned on. Slate never reads Strata's internal services for these lines (gate X20).
 */
export function strataLines(ctx) {
  const svc = strataBudget(ctx);
  return svc && svc.version === 2 && typeof svc.lines === 'function' ? svc : null;
}

/**
 * Hand-off line from a `lines()` result. PROVISIONAL until Strata answers S1 (which line,
 * how early): the auto-fold line `autoFoldPct`, no lead. Returns null on a bad shape.
 */
export const RELAY_LEAD = 0;
export function relayLineOf(lines) {
  const v = lines?.autoFoldPct;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1 ? Math.max(0, v - RELAY_LEAD) : null;
}

/**
 * One relay reading for a live session: `{ ratio, line }`, or null when Strata v2 is absent,
 * `lines()` throws or returns null / a bad shape (that session is not judged this time).
 */
export function readRelay(ctx, session) {
  const svc = strataLines(ctx);
  if (!svc || !session) return null;
  try {
    const line = relayLineOf(svc.lines(session));
    if (line === null) return null;
    const ratio = svc.pressure(session)?.ratio;
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0) return null;
    return { ratio, line };
  } catch {
    return null;
  }
}

/**
 * Sample the context ratio of a live session. Returns `{ ratio, at }` or null.
 * @param {object} ctx
 * @param {object} session live session object
 * @param {number} [now]
 */
export function samplePressure(ctx, session, now = Date.now()) {
  const svc = strataBudget(ctx);
  if (!svc || !session) return null;
  try {
    const p = svc.pressure(session);
    const ratio = p?.ratio;
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0) return null;
    return { ratio: Math.min(ratio, 10), at: now };
  } catch {
    return null;
  }
}

/**
 * Validate a `strata/fold-landed` payload. Returns the stored shape or null.
 * @param {unknown} payload
 * @param {number} [now]
 * @returns {{ sessionId: string, fold: { foldId: string, tier: number, topic: string, at: number } } | null}
 */
export function normalizeFoldLanded(payload, now = Date.now()) {
  if (!payload || typeof payload !== 'object') return null;
  const { sessionId, foldId } = payload;
  if (typeof sessionId !== 'string' || !sessionId || typeof foldId !== 'string' || !foldId) return null;
  const tier = Number.isInteger(payload.tier) && payload.tier > 0 ? payload.tier : 1;
  const topic = redactLine(typeof payload.topic === 'string' ? payload.topic : '', 60);
  return { sessionId, fold: { foldId: foldId.slice(0, 80), tier, topic, at: now } };
}

/** Whether a Mem0 `mem0Context` v1 service is present and reports itself available. */
export function mem0ContextAvailable(ctx) {
  const svc = service(ctx, 'mem0Context');
  if (!svc || svc.version !== MEM0_CONTEXT_VERSION || typeof svc.available !== 'function') return false;
  try {
    return svc.available() === true;
  } catch {
    return false;
  }
}

/** Package names of the siblings in the profile (`cordis.yml` entry `name`). */
export const SIBLING_PACKAGES = Object.freeze({ strata: 'dsh-strata', mem0: 'dsh-mem0' });

/**
 * Whether a sibling plugin is in this profile, from the Host's `loader` service (its
 * entries carry the package name and the disabled flag). Matches `dsh-mem0` as well as
 * a scoped `@scope/dsh-mem0`. Returns `'installed'`, `'disabled'`, `'absent'`, or
 * `'unknown'` when the loader is missing or throws (then the settings page never says
 * "not installed", user 2026-12-01).
 * @param {object} ctx
 * @param {string} pkg
 */
export function siblingInstall(ctx, pkg) {
  const loader = service(ctx, 'loader');
  if (!loader || typeof loader.entries !== 'function') return 'unknown';
  try {
    let found = null;
    for (const entry of loader.entries()) {
      const name = entry?.options?.name;
      if (typeof name !== 'string' || (name !== pkg && !name.endsWith(`/${pkg}`))) continue;
      let disabled = false;
      try {
        disabled = entry.disabled === true;
      } catch {
        disabled = false;
      }
      if (!disabled) return 'installed';
      found = 'disabled';
    }
    return found || 'absent';
  } catch {
    return 'unknown';
  }
}

/**
 * One family row state for the settings page (§4.9.2 "Works with"): `'linked'` when the
 * contract service is there, else what the profile says (`'installed'` = present and on
 * but without the contract, e.g. Mem0 ≤ 0.5.0 has no `mem0Context` v1).
 */
function familyState(linked, install) {
  return linked ? 'linked' : install;
}

/**
 * Snapshot capability flags for the sibling plugins (Phase 1: milestone is always false).
 * `family` drives the read-only "Works with" card; `strata` / `mem0Context` drive the board.
 * @param {object} ctx
 */
export function interopCapabilities(ctx) {
  const strata = Boolean(strataBudget(ctx));
  const mem0Context = mem0ContextAvailable(ctx);
  return {
    strata,
    strataLines: Boolean(strataLines(ctx)),
    mem0Context,
    mem0Milestone: false,
    family: {
      strata: familyState(strata, siblingInstall(ctx, SIBLING_PACKAGES.strata)),
      mem0: familyState(mem0Context, siblingInstall(ctx, SIBLING_PACKAGES.mem0)),
    },
  };
}
