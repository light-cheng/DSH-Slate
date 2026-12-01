/**
 * Come-back summary (M11, SPEC §2.13, FR-30). Client only, no new RPC.
 *
 * "Away" = every window of this Client is hidden for ≥ 30 minutes; "back" = one of them is
 * shown again. Windows share `localStorage('dsh-slate:away')` (never uploaded):
 *
 *   { v: 1, windows: { [clientId]: { visible, at, checklist? } }, last: { since, until, checklist, checklistBack?, dismissed } | null }
 *
 * - A window going hidden (or closing: `pagehide`) records `{ visible: false, at, checklist }`,
 *   where `checklist` is each project's checked count at that moment.
 * - A visible window refreshes `at` every minute; a visible entry not refreshed for 3 minutes
 *   is a window that closed without saying so and does not count as watching.
 * - Becoming visible: when no other window is visible and the last one hid ≥ 30 minutes ago,
 *   `last` becomes that absence (`since` = when the last window hid, `until` = now, and the
 *   checklist counts recorded then). `checklistBack` = the counts in the first snapshot after
 *   coming back. `last` stays until ✕ or the user's first action after coming back
 *   (`dismissed`, snapshot `userActedAt`), or the next absence.
 *
 * The summary itself (`awaySummary`) counts only what happened between `since` and `until`
 * (user 2026-12-01): `doneAt`, `stateAt`, reminder `at`, checklist `checklist` → `checklistBack`.
 * Nothing happened → no banner; "waiting" alone never shows one.
 *
 * Pure helpers; concatenated into lib/client.js and imported by tests.
 */

export const AWAY_STORAGE_KEY = 'dsh-slate:away';
export const AWAY_MS = 30 * 60_000;
export const AWAY_HEARTBEAT_MS = 60_000;
export const AWAY_WINDOW_STALE_MS = 3 * 60_000;
const AWAY_HIDDEN_KEEP_MS = 7 * 24 * 3_600_000;
const AWAY_WINDOWS_MAX = 20;

function awayEmpty() {
  return { v: 1, windows: {}, last: null };
}

function awayFinite(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function awayCleanChecklist(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value)) if (typeof k === 'string' && Number.isInteger(v) && v >= 0) out[k] = v;
  return out;
}

/** Parse the stored state; anything malformed reads as empty. */
export function awayParse(raw) {
  try {
    const s = typeof raw === 'string' ? JSON.parse(raw) : null;
    if (!s || typeof s !== 'object' || s.v !== 1) return awayEmpty();
    const windows = {};
    for (const [id, w] of Object.entries(s.windows && typeof s.windows === 'object' ? s.windows : {})) {
      if (!w || typeof w !== 'object' || !awayFinite(w.at)) continue;
      windows[id] = { visible: w.visible === true, at: w.at, ...(w.visible === true ? {} : { checklist: awayCleanChecklist(w.checklist) }) };
    }
    const l = s.last;
    const last = l && awayFinite(l.since) && awayFinite(l.until) && l.until >= l.since
      ? {
        since: l.since,
        until: l.until,
        checklist: awayCleanChecklist(l.checklist),
        ...(l.checklistBack && typeof l.checklistBack === 'object' ? { checklistBack: awayCleanChecklist(l.checklistBack) } : {}),
        dismissed: l.dismissed === true,
      }
      : null;
    return { v: 1, windows, last };
  } catch {
    return awayEmpty();
  }
}

/** Drop closed windows: visible entries without a heartbeat, hidden ones older than a week. */
function awayPrune(state, now) {
  const windows = {};
  const entries = Object.entries(state.windows)
    .filter(([, w]) => (w.visible ? now - w.at <= AWAY_WINDOW_STALE_MS : now - w.at <= AWAY_HIDDEN_KEEP_MS))
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, AWAY_WINDOWS_MAX);
  for (const [id, w] of entries) windows[id] = w;
  return { ...state, windows };
}

/** Each project's checked count, from a snapshot (projects without a usable checklist are left out). */
export function awayChecklistCounts(snapshot) {
  const out = {};
  for (const p of Array.isArray(snapshot?.projects) ? snapshot.projects : []) {
    const ck = p?.checklist;
    if (p && typeof p.projectId === 'string' && ck && ck.status === 'ok' && Number.isInteger(ck.done)) out[p.projectId] = ck.done;
  }
  return out;
}

/** This window was hidden (or is closing). */
export function awayOnHidden(state, { clientId, now, checklist }) {
  const next = awayPrune(state, now);
  next.windows = { ...next.windows, [clientId]: { visible: false, at: now, checklist: awayCleanChecklist(checklist) } };
  return next;
}

/** A visible window's heartbeat. */
export function awayHeartbeat(state, { clientId, now }) {
  const next = awayPrune(state, now);
  next.windows = { ...next.windows, [clientId]: { visible: true, at: now } };
  return next;
}

/**
 * This window became visible (or loaded visible). Returns the new state and the absence that
 * just ended, if any.
 */
export function awayOnVisible(state, { clientId, now }) {
  const pruned = awayPrune(state, now);
  let returned = null;
  const others = Object.entries(pruned.windows).filter(([id]) => id !== clientId).map(([, w]) => w);
  if (!others.some((w) => w.visible)) {
    const hidden = Object.values(pruned.windows).filter((w) => !w.visible);
    // When the last window hid; this window's own entry counts only if it was hidden.
    const lastHid = hidden.reduce((best, w) => (!best || w.at > best.at ? w : best), null);
    if (lastHid && now - lastHid.at >= AWAY_MS) returned = { since: lastHid.at, until: now, checklist: lastHid.checklist || {}, dismissed: false };
  }
  const next = { ...pruned, windows: { ...pruned.windows, [clientId]: { visible: true, at: now } } };
  if (returned) next.last = returned;
  return { state: next, returned };
}

/** ✕, or the user's first action after coming back: hide the banner until the next absence. */
export function awayDismiss(state) {
  return state.last ? { ...state, last: { ...state.last, dismissed: true } } : state;
}

/**
 * Record each project's checked count when coming back (the first snapshot after `until`),
 * once; the banner's checklist figure stays fixed after that.
 */
export function awayOnBackSnapshot(state, snapshot) {
  const l = state.last;
  if (!l || l.dismissed || l.checklistBack || !snapshot) return state;
  return { ...state, last: { ...l, checklistBack: awayChecklistCounts(snapshot) } };
}

/**
 * Whether the user acted after coming back (user 2026-12-01): the Host's `userActedAt`
 * (a message the user sent, an approval they decided, a question they answered; never a
 * model's own step, a follow-up wake or another plugin's note) is later than `until`.
 */
export function awayUserActed(last, snapshot) {
  if (!last || last.dismissed) return false;
  const at = awayMs(snapshot?.userActedAt);
  return at > last.until;
}

/** `N 分钟` / `N 小时` / `N 天` (§2.13), rounded down, at least one minute. */
export function awayDurationText(t, ms) {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return t(minutes === 1 ? 'away.minutes.one' : 'away.minutes.other', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t(hours === 1 ? 'away.hours.one' : 'away.hours.other', { n: hours });
  const days = Math.floor(hours / 24);
  return t(days === 1 ? 'away.days.one' : 'away.days.other', { n: days });
}

function awayMs(iso) {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

const AWAY_WAITING_STATES = new Set(['approval', 'question', 'interrupted']);

/**
 * The banner's numbers (§2.13 content), for one project (`projectId`) or all (`null`). Only
 * events between `since` and `until` count (user 2026-12-01), so what happens after coming
 * back never changes the banner:
 * - done / verified: sessions now `done` whose `doneAt` is in the absence (verified = the
 *   Host's `verified`: last check passed, no code change after it);
 * - failing / errors: sessions now `failing` / `error` whose `stateAt` is in the absence;
 * - reminders / unanswered: reminder log entries whose `at` is in the absence;
 * - checklist: this project's checked count when you left → when you came back (project view);
 * - waiting: sessions that need you now (approval, question, interrupted, or escalated while
 *   not failing / error). Shown alongside, never a reason for the banner on its own.
 * Returns null when nothing happened in the absence.
 * @returns {null | { sinceMs, untilMs, durationText, done, verified, failing, errors, waiting, checklistFrom, checklistTo, reminders, unanswered }}
 */
export function awaySummary(t, snapshot, last, { projectId = null } = {}) {
  if (!last || last.dismissed || !snapshot) return null;
  const since = last.since;
  const until = last.until;
  const during = (ms) => ms >= since && ms <= until;
  const inScope = (pid) => projectId === null || pid === projectId;
  let done = 0;
  let verified = 0;
  let failing = 0;
  let errors = 0;
  let waiting = 0;
  for (const s of Array.isArray(snapshot.sessions) ? snapshot.sessions : []) {
    if (!s || !inScope(s.projectId)) continue;
    if (s.state === 'done' && during(awayMs(s.doneAt || s.stateAt))) {
      done += 1;
      if (s.verified === true) verified += 1;
    } else if (s.state === 'failing' && during(awayMs(s.stateAt))) failing += 1;
    else if (s.state === 'error' && during(awayMs(s.stateAt))) errors += 1;
    else if (AWAY_WAITING_STATES.has(s.state) || (s.escalated === true && s.state !== 'failing' && s.state !== 'error')) waiting += 1;
  }
  let reminders = 0;
  let unanswered = 0;
  let checklistFrom = NaN;
  let checklistTo = NaN;
  const back = last.checklistBack || awayChecklistCounts(snapshot);
  for (const p of Array.isArray(snapshot.projects) ? snapshot.projects : []) {
    if (!p || !inScope(p.projectId)) continue;
    for (const e of Array.isArray(p.reminderLog) ? p.reminderLog : []) {
      if (!e || !during(awayMs(e.at))) continue;
      reminders += 1;
      if (e.response === 'none') unanswered += 1;
    }
    if (projectId !== null && Number.isInteger(back[p.projectId]) && Number.isInteger(last.checklist?.[p.projectId])) {
      checklistFrom = last.checklist[p.projectId];
      checklistTo = back[p.projectId];
    }
  }
  const checklistMoved = Number.isFinite(checklistFrom) && checklistTo !== checklistFrom;
  if (!done && !failing && !errors && !reminders && !checklistMoved) return null;
  return {
    sinceMs: since,
    untilMs: until,
    durationText: awayDurationText(t, until - since),
    done,
    verified,
    failing,
    errors,
    waiting,
    checklistFrom,
    checklistTo,
    reminders,
    unanswered,
  };
}
