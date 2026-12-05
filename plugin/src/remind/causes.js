/**
 * Causes (SPEC §2.11.2 rules 4–7, 9): one cause = (session, kind, key).
 *
 * - A cause is reminded once. While it still holds at a later judging point it may be
 *   reminded again, at least one judging point and at least 2 steps after the last time,
 *   up to `maxRepeats` reminders in total.
 * - At the judging point after the cap, a cause that still holds escalates (once): the
 *   session carries `escalated` until the cause resolves, the user writes to the session,
 *   or the session is archived. An escalated cause is never reminded again. When the
 *   turn-stopping gate gave the last reminder and the model still ends, that turn's
 *   `turn/end` is the judging point after the cap (user 2026-12-04).
 * - A message from the user answers the causes they can see (escalated, or reminded in the
 *   conversation): each is closed by the user and not reminded again until it stops holding
 *   (`rearm`); a later occurrence then starts a fresh round.
 * - 知道了 on the board (`acknowledge`, 0.2.1) closes a cause for good: the same
 *   (session, kind, key) never re-arms; only a new key starts a round.
 * - Several causes at once: the first by priority failing > gap > stale > regress > loop >
 *   conflict > relay > recon is delivered, the rest wait for the next step.
 * Pure bookkeeping: no I/O, no host calls.
 */

import { createHash } from 'node:crypto';
import { REMIND_KINDS } from '../settings.js';

export const MIN_STEPS_BETWEEN = 2;
export const KIND_PRIORITY = Object.freeze(Object.fromEntries(REMIND_KINDS.map((k, i) => [k, i])));
export const MAX_CAUSES = 2000;

export function causeIdOf(sessionId, kind, key) {
  return `c${createHash('sha256').update(`${sessionId}\u0000${kind}\u0000${key}`).digest('hex').slice(0, 16)}`;
}

/** Sort candidates by the rule-9 priority (stable). */
export function byPriority(a, b) {
  return (KIND_PRIORITY[a.kind] ?? 99) - (KIND_PRIORITY[b.kind] ?? 99);
}

/**
 * @param {{ now?: () => number }} [opts]
 */
export function createCauseBook(opts = {}) {
  const now = opts.now || Date.now;
  /** @type {Map<string, object>} */
  const causes = new Map();

  function get(id) {
    return causes.get(id) || null;
  }

  function ensure(sessionId, kind, key) {
    const id = causeIdOf(sessionId, kind, key);
    let c = causes.get(id);
    if (!c) {
      c = { id, sessionId, kind, key: String(key), state: 'new', attempts: 0, lastRemindStep: -Infinity, lastJudgeAt: 0, judgesSinceRemind: 0, createdAt: now(), escalatedAt: 0, lastEntryId: '', data: {} };
      causes.set(id, c);
      if (causes.size > MAX_CAUSES) {
        for (const [cid, old] of causes) {
          // A cause the user acknowledged stays: dropping it would let the same key remind again.
          if (old.state === 'resolved' || (old.state === 'closed' && old.data?.acked !== true)) causes.delete(cid);
          if (causes.size <= MAX_CAUSES) break;
        }
      }
    }
    return c;
  }

  /**
   * A cause read back from the reminder log after a restart (its latest entry still
   * `pending`): active, with the attempts the log shows. Its id is the logged one (the key
   * in the log is redacted, so the id is not recomputed). Nothing happens when the book
   * already holds the cause.
   */
  function restore({ id, sessionId, kind, key, attempts, lastEntryId, state = 'active', data = {} }) {
    if (typeof id !== 'string' || !id || causes.has(id)) return causes.get(id) || null;
    const c = { id, sessionId, kind, key: String(key ?? ''), state: state === 'closed' ? 'closed' : 'active', attempts: Math.max(1, Number(attempts) || 1), lastRemindStep: -Infinity, lastJudgeAt: 0, judgesSinceRemind: 0, createdAt: now(), escalatedAt: 0, lastEntryId: lastEntryId || '', data: { ...data } };
    causes.set(id, c);
    return c;
  }

  /**
   * The cause holds at a judging point. Returns what to do:
   * `remind` (attempt number), `escalate`, or `wait` (too soon / already escalated).
   * @param {object} c cause
   * @param {{ step: number, maxRepeats: number }} at
   */
  function judge(c, { step, maxRepeats }) {
    if (c.state === 'escalated' || c.state === 'closed') return { action: 'wait' };
    if (c.state === 'resolved') {
      // The same problem came back: a fresh round.
      c.state = 'new';
      c.attempts = 0;
      c.lastRemindStep = -Infinity;
      c.judgesSinceRemind = 0;
    }
    c.lastJudgeAt = now();
    if (c.attempts === 0) return { action: 'remind', attempt: 1 };
    c.judgesSinceRemind += 1;
    if (c.attempts >= maxRepeats) return { action: 'escalate', attempts: c.attempts };
    if (c.judgesSinceRemind >= 1 && step - c.lastRemindStep >= MIN_STEPS_BETWEEN) return { action: 'remind', attempt: c.attempts + 1 };
    return { action: 'wait' };
  }

  /** Book one reminder that is being delivered (or marked on the board). */
  function reminded(c, step) {
    c.attempts += 1;
    c.lastRemindStep = step;
    c.judgesSinceRemind = 0;
    c.state = 'active';
  }

  function escalate(c) {
    c.state = 'escalated';
    c.escalatedAt = now();
  }

  /** The cause no longer holds (responded or lapsed). Returns the previous state. */
  function resolve(c) {
    const prev = c.state;
    c.state = 'resolved';
    return prev;
  }

  /** Stop tracking without a response (e.g. `recon` closed as unanswered). */
  function close(c) {
    c.state = 'closed';
  }

  /** The user answered it (wrote to the session, or 知道了): closed until it stops holding. */
  function closeByUser(c) {
    c.state = 'closed';
    c.data.closedByUser = true;
  }

  function closedByUser(c) {
    return c.state === 'closed' && c.data.closedByUser === true;
  }

  /**
   * The user pressed 知道了 (0.2.1, user 2026-12-04): closed for good. The same cause (same
   * session, kind and key) is never reminded or escalated again, even after it stops holding;
   * only a cause with a new key starts a round.
   */
  function acknowledge(c) {
    closeByUser(c);
    c.data.acked = true;
  }

  function acknowledged(c) {
    return closedByUser(c) && c.data.acked === true;
  }

  /** A cause the user closed stopped holding: the next time it holds is a fresh round (not after 知道了). */
  function rearm(c) {
    if (!closedByUser(c) || c.data.acked === true) return;
    c.data.closedByUser = false;
    c.state = 'resolved';
  }

  function forSession(sessionId) {
    return [...causes.values()].filter((c) => c.sessionId === sessionId);
  }

  function open(sessionId) {
    return forSession(sessionId).filter((c) => c.state === 'active' || c.state === 'escalated');
  }

  function dropSession(sessionId) {
    for (const [id, c] of causes) if (c.sessionId === sessionId) causes.delete(id);
  }

  return { get, ensure, restore, judge, reminded, escalate, resolve, close, closeByUser, closedByUser, acknowledge, acknowledged, rearm, forSession, open, dropSession, all: () => causes.values(), get size() { return causes.size; } };
}
