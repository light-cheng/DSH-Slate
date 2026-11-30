/**
 * Come-back summary (M11, SPEC §2.13, FR-30). Client only, no new RPC.
 *
 * "Away" = every window of this Client is hidden for ≥ 30 minutes; "back" = one of them is
 * shown again. Windows share `localStorage('dsh-slate:away')` (never uploaded):
 *
 *   { v: 1, windows: { [clientId]: { visible, at, checklist? } }, last: { since, until, checklist, dismissed } | null }
 *
 * - A window going hidden (or closing: `pagehide`) records `{ visible: false, at, checklist }`,
 *   where `checklist` is each project's checked count at that moment.
 * - A visible window refreshes `at` every minute; a visible entry not refreshed for 3 minutes
 *   is a window that closed without saying so and does not count as watching.
 * - Becoming visible: when no other window is visible and the last one hid ≥ 30 minutes ago,
 *   `last` becomes that absence (`since` = when the last window hid, `until` = now, and the
 *   checklist counts recorded then). `last` stays until "Got it" (`dismissed`) or the next absence.
 *
 * The summary itself (`awaySummary`) is computed from the snapshot: `doneAt`, `stateAt`,
 * `verified`, reminder `at`, checklist counts.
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
      ? { since: l.since, until: l.until, checklist: awayCleanChecklist(l.checklist), dismissed: l.dismissed === true }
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

/** "Got it": hide the banner until the next absence. */
export function awayDismiss(state) {
  return state.last ? { ...state, last: { ...state.last, dismissed: true } } : state;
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
 * The banner's numbers (§2.13 content), for one project (`projectId`) or all (`null`).
 * - done / verified: sessions now `done` whose `doneAt` is after `since` (verified = the Host's
 *   `verified`: last check passed, no code change after it);
 * - failing / errors: sessions now `failing` / `error` whose `stateAt` is after `since`;
 * - waiting: sessions that need you now for another reason (approval, question, interrupted,
 *   or escalated while not failing / error), wherever they started;
 * - checklist: this project's checked count when you left → now (project view only);
 * - reminders / unanswered: reminder log entries after `since` (unanswered = response `none`).
 * @returns {null | { sinceMs, untilMs, durationText, done, verified, failing, errors, waiting, checklistFrom, checklistTo, reminders, unanswered }}
 */
export function awaySummary(t, snapshot, last, { projectId = null } = {}) {
  if (!last || last.dismissed || !snapshot) return null;
  const since = last.since;
  const inScope = (pid) => projectId === null || pid === projectId;
  let done = 0;
  let verified = 0;
  let failing = 0;
  let errors = 0;
  let waiting = 0;
  for (const s of Array.isArray(snapshot.sessions) ? snapshot.sessions : []) {
    if (!s || !inScope(s.projectId)) continue;
    if (s.state === 'done' && awayMs(s.doneAt || s.stateAt) >= since) {
      done += 1;
      if (s.verified === true) verified += 1;
    } else if (s.state === 'failing' && awayMs(s.stateAt) >= since) failing += 1;
    else if (s.state === 'error' && awayMs(s.stateAt) >= since) errors += 1;
    else if (AWAY_WAITING_STATES.has(s.state) || (s.escalated === true && s.state !== 'failing' && s.state !== 'error')) waiting += 1;
  }
  let reminders = 0;
  let unanswered = 0;
  let checklistFrom = NaN;
  let checklistTo = NaN;
  for (const p of Array.isArray(snapshot.projects) ? snapshot.projects : []) {
    if (!p || !inScope(p.projectId)) continue;
    for (const e of Array.isArray(p.reminderLog) ? p.reminderLog : []) {
      if (!e || awayMs(e.at) < since) continue;
      reminders += 1;
      if (e.response === 'none') unanswered += 1;
    }
    if (projectId !== null && p.checklist && p.checklist.status === 'ok' && Number.isInteger(p.checklist.done) && Number.isInteger(last.checklist?.[p.projectId])) {
      checklistFrom = last.checklist[p.projectId];
      checklistTo = p.checklist.done;
    }
  }
  return {
    sinceMs: since,
    untilMs: last.until,
    durationText: awayDurationText(t, last.until - since),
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
