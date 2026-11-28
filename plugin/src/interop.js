/**
 * Optional sibling-plugin contracts (SPEC §3, FR-18), Phase 1.
 *
 * - `strataBudget.pressure(session)` (version 1): sampled only at `turn/end` and during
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

export const STRATA_BUDGET_VERSION = 1;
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

/** The Strata budget service when it is present and speaks version 1, else null. */
export function strataBudget(ctx) {
  const svc = service(ctx, 'strataBudget');
  if (!svc || svc.version !== STRATA_BUDGET_VERSION || typeof svc.pressure !== 'function') return null;
  return svc;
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

/**
 * Snapshot capability flags for the sibling plugins (Phase 1: milestone is always false).
 * @param {object} ctx
 */
export function interopCapabilities(ctx) {
  return {
    strata: Boolean(strataBudget(ctx)),
    mem0Context: mem0ContextAvailable(ctx),
    mem0Milestone: false,
  };
}
