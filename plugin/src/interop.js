/**
 * Optional sibling-plugin contracts (SPEC §3, FR-18), Phase 1.
 *
 * - `strataBudget.pressure(session)` (version 1 or 2): sampled only at `turn/end` and during
 *   reconcile, for sessions this process holds; cached as `{ ratio, at }`. `stage` is
 *   never read (it ignores the window size). With v2, the same sample also reads
 *   `lines(session)` for the board thresholds `{ showMin, redMin }` (S5, §4.6).
 * - `strata/fold-landed`: validated, then only `{ foldId, tier, topic ≤60 redacted, at }`
 *   is kept. `summary` is never stored.
 * - `mem0Context`: Phase 2. Phase 1 only reports whether a v1 service is present; no
 *   background, no milestone.
 *
 * Every service is looked up at use time (`ctx.get?.(name)`), every call is wrapped in
 * try/catch, and a wrong `version` or shape counts as "not installed" for the board (§3.1,
 * §3.4); the settings card tells the reasons apart (`src/family.js`).
 */

import { redactLine } from './redact.js';
import { checkContract, familyFromChecks, siblingInstalled } from './family.js';

export { siblingInstalled };

/** Accepted `strataBudget` versions (§3.1 rule 5): v2 only adds `lines()`. */
export const STRATA_BUDGET_VERSIONS = Object.freeze([1, 2]);
export const MEM0_CONTEXT_VERSION = 1;
export const RATIO_SHOW_MIN = 0.65;

/**
 * Slate's contract table (family spec §1.3 ① ②). `checkContract` tells why a contract does not
 * hold: missing or older than accepted → old, newer than accepted → new, `available()` false →
 * off, `ctx.get` / `available()` throwing → error.
 */
export const STRATA_CONTRACT = Object.freeze({
  service: 'strataBudget',
  versions: STRATA_BUDGET_VERSIONS,
  shapeOk: (svc) => typeof svc.pressure === 'function',
});
export const MEM0_CONTRACT = Object.freeze({
  service: 'mem0Context',
  versions: Object.freeze([MEM0_CONTEXT_VERSION]),
  shapeOk: (svc) => typeof svc.available === 'function',
  available: (svc) => svc.available(),
});

/** `strataBudget` with its reason: `{ ok: true, version, svc }` or `{ ok: false, why }`. */
export function strataBudgetCheck(ctx) {
  return checkContract(ctx, STRATA_CONTRACT);
}

/** `mem0Context` with its reason: `{ ok: true, version, svc }` or `{ ok: false, why }`. */
export function mem0ContextCheck(ctx) {
  return checkContract(ctx, MEM0_CONTRACT);
}

/** The Strata budget service when it is present and speaks version 1 or 2, else null. */
export function strataBudget(ctx) {
  const r = strataBudgetCheck(ctx);
  return r.ok ? r.svc : null;
}

/**
 * The v2 service when it offers per-session fold lines (`lines(session)`, §3.2.1, agreed
 * with Strata 2026-12-03, S1), else null. Without it the hand-off reminder is hidden and cannot be
 * turned on. Slate never reads Strata's internal services for these lines (gate X20).
 */
export function strataLines(ctx) {
  const svc = strataBudget(ctx);
  return svc && svc.version === 2 && typeof svc.lines === 'function' ? svc : null;
}

/**
 * Hand-off line from a `lines()` result: `max(0, autoFoldPct − 0.05)`, decided by the Strata
 * master on 2026-12-03 (S1). `autoFoldPct` is already lowered for small windows by Strata and
 * shares its denominator with `pressure(session).ratio`. Returns null on a bad shape.
 */
export const RELAY_LEAD = 0.05;
function fraction(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1 ? v : null;
}
export function relayLineOf(lines) {
  const v = fraction(lines?.autoFoldPct);
  return v === null ? null : Math.max(0, Math.round((v - RELAY_LEAD) * 1e6) / 1e6);
}

/** Board fallback thresholds (§4.6, user 2026-12-01) when a session carries no `lines()`. */
export const RATIO_RED_MIN = 0.75;

/**
 * Board thresholds from a `lines()` result (S5, §4.6): show from the hand-off line, red from
 * the forced auto-fold line `autoFoldForcePct`. Returns `{ showMin, redMin }` or null on a
 * bad shape (then the board keeps the fixed 0.65 / 0.75).
 */
export function ratioLinesOf(lines) {
  const showMin = relayLineOf(lines);
  const redMin = fraction(lines?.autoFoldForcePct);
  if (showMin === null || redMin === null || redMin < showMin) return null;
  return { showMin, redMin };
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
 * Sample the context ratio of a live session. Returns `{ ratio, at }`, plus
 * `{ showMin, redMin }` board thresholds when Strata v2 `lines()` gives a good shape, or null.
 * A throwing or malformed `lines()` only drops the thresholds; the ratio is still kept.
 * @param {object} ctx
 * @param {object} session live session object
 * @param {number} [now]
 */
export function samplePressure(ctx, session, now = Date.now()) {
  const svc = strataBudget(ctx);
  if (!svc || !session) return null;
  let sample;
  try {
    const p = svc.pressure(session);
    const ratio = p?.ratio;
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0) return null;
    sample = { ratio: Math.min(ratio, 10), at: now };
  } catch {
    return null;
  }
  if (svc.version === 2 && typeof svc.lines === 'function') {
    try {
      const th = ratioLinesOf(svc.lines(session));
      if (th) Object.assign(sample, th);
    } catch {
      // no thresholds this time: the board falls back to 0.65 / 0.75
    }
  }
  return sample;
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
  return mem0ContextCheck(ctx).ok;
}

/** Package names of the siblings in the profile (`cordis.yml` entry `name`). */
export const SIBLING_PACKAGES = Object.freeze({ strata: 'dsh-strata', mem0: 'dsh-mem0' });

/**
 * Snapshot capability flags for the sibling plugins (Phase 1: milestone is always false).
 * `family` drives the read-only "Works with" card (family spec §1, `src/family.js`): each
 * sibling is `{ state, detail }`. linked carries the contract version (`v1` / `v2`), installed
 * the reason (`old` / `new` / `off` / `error`), absent no detail. A sibling turned off in DSH
 * counts as absent (user 2026-12-01). `strata` / `mem0Context` drive the board. Each contract
 * is checked once per call.
 * @param {object} ctx
 */
export function interopCapabilities(ctx) {
  const strataCheck = strataBudgetCheck(ctx);
  const mem0Check = mem0ContextCheck(ctx);
  const strata = strataCheck.ok;
  return {
    strata,
    strataLines: strata && strataCheck.svc.version === 2 && typeof strataCheck.svc.lines === 'function',
    mem0Context: mem0Check.ok,
    mem0Milestone: false,
    family: {
      strata: familyFromChecks(ctx, SIBLING_PACKAGES.strata, [strataCheck]),
      mem0: familyFromChecks(ctx, SIBLING_PACKAGES.mem0, [mem0Check]),
    },
  };
}
