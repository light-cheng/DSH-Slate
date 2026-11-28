/**
 * Composer Dock model (SPEC §4.8): pure functions, no React, no DOM.
 *
 * Shared by the Client bundle (scripts/build.mjs concatenates this file with its
 * ESM syntax stripped) and by `test/dock.test.mjs`. Every function that produces
 * copy takes the translator `t` from `src/i18n/index.js` as an argument.
 *
 * Dwell semantics are copied from DSH-Strata `client.js` (`startDwell`,
 * `pauseDwell`, `resumeDwell`, `pushRecent`, `RECENT_MAX = 5`).
 */

/** How long a new notice stays on the dock (and the ice-blue success colour). */
export const DOCK_SHOW_MS = 8000;
/** An event first seen later than this after it happened is shown silently (§2.7.3 rule 5). */
export const DOCK_FRESH_MS = 15000;
/** Notices kept for the hover card, window-wide, in Client memory only. */
export const DOCK_RECENT_MAX = 5;
/** Consecutive failed snapshot fetches before the dock says the status is unavailable. */
export const DOCK_UNAVAILABLE_AFTER = 2;
/** Titles inside full sentences are cut to this many characters. */
export const DOCK_TITLE_MAX = 16;
/** Rows in the hover card's "needs you" block. */
export const DOCK_ATTENTION_ROWS = 5;
/** Short-line limits (§4.8): CJK count and mixed width ≤ 12 for zh, ≤ 16 characters for en. */
export const DOCK_SHORT_MAX_ZH = 12;
export const DOCK_SHORT_MAX_EN = 16;

export const DOCK_ATTENTION_STATES = Object.freeze(['error', 'approval', 'question', 'failing', 'interrupted']);
/** Short-line priority (§4.8 table). */
export const DOCK_SHORT_ORDER = Object.freeze([...DOCK_ATTENTION_STATES, 'running']);
/** State priority (§2.7.1); lower is more important. */
export const DOCK_RANK = Object.freeze({ error: 1, approval: 2, question: 3, failing: 4, interrupted: 5, running: 6, done: 7, idle: 8 });

const PREFIX_RE = /^Slate\s·\s/;
const CJK_RE = /[　-鿿＀-￯]/;

/** Strata's `cjk()` counter: characters in [　-鿿＀-￯]. */
export function dockCjkCount(text) {
  return [...String(text ?? '')].filter((ch) => CJK_RE.test(ch)).length;
}

/** Mixed width: a CJK character counts 1, anything else 0.5. */
export function dockTextWidth(text) {
  return [...String(text ?? '')].reduce((sum, ch) => sum + (CJK_RE.test(ch) ? 1 : 0.5), 0);
}

/** True when a short line obeys §4.8 for its locale (and never names the product). */
export function dockShortFits(text, locale) {
  const value = String(text ?? '');
  if (/slate/i.test(value)) return false;
  if (locale === 'en') return [...value].length <= DOCK_SHORT_MAX_EN;
  return dockCjkCount(value) <= DOCK_SHORT_MAX_ZH && dockTextWidth(value) <= DOCK_SHORT_MAX_ZH;
}

/** Cut a session title to DOCK_TITLE_MAX characters (code points), adding an ellipsis. */
export function dockTruncateTitle(title, max = DOCK_TITLE_MAX) {
  const chars = [...String(title ?? '').replace(/\s+/g, ' ').trim()];
  if (chars.length <= max) return chars.join('');
  return `${chars.slice(0, max).join('').trimEnd()}…`;
}

/** `HH:mm` in local time. */
export function dockClock(at) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '--:--';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function toTime(value) {
  const n = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(n) ? n : 0;
}

/** When a session entered its current state (done uses `doneAt`). */
export function dockStateTime(session) {
  if (session?.state === 'done' && session.doneAt) return toTime(session.doneAt);
  return toTime(session?.stateAt ?? session?.lastActivityAt);
}

/**
 * Sessions the dock counts: every session except the one the dock sits in
 * (§2.7.3 rule 6). Ids are counted once.
 */
export function dockOthers(snapshot, currentSessionId) {
  const list = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
  const seen = new Set();
  const out = [];
  for (const session of list) {
    if (!session || typeof session.id !== 'string' || seen.has(session.id)) continue;
    seen.add(session.id);
    if (currentSessionId && session.id === currentSessionId) continue;
    out.push(session);
  }
  return out;
}

export function dockCounts(sessions) {
  const counts = { error: 0, approval: 0, question: 0, failing: 0, interrupted: 0, running: 0, done: 0, idle: 0 };
  for (const session of sessions || []) {
    if (Object.prototype.hasOwnProperty.call(counts, session?.state)) counts[session.state] += 1;
  }
  return counts;
}

export function dockAttentionTotal(counts) {
  return DOCK_ATTENTION_STATES.reduce((sum, state) => sum + (counts?.[state] || 0), 0);
}

/**
 * The short line: the highest-priority category only, number first (§4.8, §4.11).
 * @returns {{ kind: string, text: string }}
 */
export function dockShort(t, { counts, unavailable = false } = {}) {
  if (unavailable) return { kind: 'unavailable', text: t('dock.short.unavailable') };
  for (const state of DOCK_SHORT_ORDER) {
    const n = counts?.[state] || 0;
    if (n > 0) {
      const key = state === 'error' ? (n === 1 ? 'dock.short.error.one' : 'dock.short.error.other') : `dock.short.${state}`;
      return { kind: state, text: t(key, { n }) };
    }
  }
  return { kind: 'ready', text: t('dock.short.ready') };
}

/** One session's full sentence (`Slate · <title> …`). */
export function dockSessionSentence(t, session) {
  return t(`dock.full.${session.state}`, { title: dockTruncateTitle(dockSessionTitle(t, session)) });
}

/** The Host sends `title: ''` when it knows none; show `会话 <short id>` / `Session <short id>`. */
export function dockSessionTitle(t, session) {
  const title = String(session?.title ?? '').trim();
  if (title) return title;
  return t('session.untitled', { id: String(session?.id || '').replace(/^session-/, '').slice(0, 8) });
}

/** Drop the `Slate · ` prefix (hover-card "recent" entries). */
export function dockStripPrefix(text) {
  return String(text ?? '').replace(PREFIX_RE, '');
}

/**
 * The full description of the current short line (dockDetails on, or the hover
 * card lead when nothing is on show).
 */
export function dockSummaryFull(t, { others, counts, unavailable = false }) {
  if (unavailable) return t('dock.full.unavailable');
  const attention = dockAttentionTotal(counts);
  if (attention >= 2) return t('dock.full.multi', { n: attention });
  if (attention === 1) {
    const session = others.find((item) => DOCK_ATTENTION_STATES.includes(item.state));
    if (session) return dockSessionSentence(t, session);
  }
  const running = counts?.running || 0;
  if (running > 0) return t(running === 1 ? 'dock.full.running.one' : 'dock.full.running.other', { n: running });
  return t('dock.full.ready');
}

/**
 * Compare a snapshot with what the dock saw before (§4.8 triggers).
 *
 * - A dwell fires when an attention category's count goes up (which covers a
 *   higher-priority category appearing) or a non-current session goes
 *   `running → done`.
 * - Counts going down or states clearing update the short line silently.
 * - The first snapshot only records where we are. An event first seen more than
 *   DOCK_FRESH_MS after it happened (reconnect / reload) is recorded silently.
 * - The ice-blue flash needs a live `running → done` that is fresh.
 *
 * @returns {{ memo: object, notices: object[], trigger: object | null, flash: boolean }}
 */
export function dockObserve(memo, snapshot, { t, currentSessionId = null, now = Date.now() } = {}) {
  const others = dockOthers(snapshot, currentSessionId);
  const counts = dockCounts(others);
  const states = new Map(others.map((session) => [session.id, session.state]));
  const next = { states, counts };
  if (!memo) return { memo: next, notices: [], trigger: null, flash: false };

  const notices = [];
  let flash = false;
  for (const session of others) {
    const before = memo.states.get(session.id);
    if (before === session.state) continue;
    const at = dockStateTime(session) || now;
    const fresh = now - at <= DOCK_FRESH_MS;
    if (!fresh) continue;
    if (DOCK_ATTENTION_STATES.includes(session.state)) {
      if ((counts[session.state] || 0) <= (memo.counts[session.state] || 0)) continue;
    } else if (session.state === 'done') {
      if (before !== 'running') continue;
      if (session.live === true) flash = true;
    } else {
      continue;
    }
    const text = dockSessionSentence(t, session);
    notices.push({ kind: session.state, rank: DOCK_RANK[session.state], at, sessionId: session.id, text, entry: dockStripPrefix(text) });
  }
  notices.sort((a, b) => a.rank - b.rank || b.at - a.at);
  return { memo: next, notices, trigger: dockTrigger(t, notices), flash };
}

/**
 * One dwell per observation: the top notice, or "{n} sessions need you" when
 * several sessions newly need attention at once.
 */
export function dockTrigger(t, notices) {
  if (!notices?.length) return null;
  const attention = notices.filter((notice) => DOCK_ATTENTION_STATES.includes(notice.kind));
  if (attention.length >= 2) {
    const text = t('dock.full.multi', { n: attention.length });
    return {
      kind: 'multi',
      rank: attention[0].rank,
      at: Math.max(...attention.map((notice) => notice.at)),
      sessionId: null,
      members: attention.map((notice) => ({ sessionId: notice.sessionId, kind: notice.kind })),
      text,
      entry: dockStripPrefix(text),
    };
  }
  const top = notices[0];
  return { ...top, members: [{ sessionId: top.sessionId, kind: top.kind }] };
}

/** A trigger still describes the world while every member session keeps its state. */
export function dockTriggerValid(trigger, others) {
  if (!trigger) return false;
  const byId = new Map((others || []).map((session) => [session.id, session.state]));
  return (trigger.members || []).every((member) => byId.get(member.sessionId) === member.kind);
}

/** Newest first, at most DOCK_RECENT_MAX; a replaced notice stays in the list (Strata `pushRecent`). */
export function dockPushRecent(list, trigger) {
  if (!trigger) return list || [];
  const entry = { at: trigger.at, text: `${dockClock(trigger.at)} ${trigger.entry}`, sessionId: trigger.sessionId ?? null, kind: trigger.kind };
  return [entry, ...(list || [])].slice(0, DOCK_RECENT_MAX);
}

// ---- the 8 s notice on the dock (details off). Paused while hovered or focused (Strata semantics).
export function dockStartDwell(notice, now, paused = false) {
  return paused ? { notice, until: 0, left: DOCK_SHOW_MS } : { notice, until: now + DOCK_SHOW_MS, left: null };
}
export function dockPauseDwell(dwell, now) {
  if (!dwell || dwell.left != null) return dwell;
  if (now >= dwell.until) return null;
  return { ...dwell, left: dwell.until - now };
}
export function dockResumeDwell(dwell, now) {
  if (!dwell || dwell.left == null) return dwell;
  return { ...dwell, until: now + dwell.left, left: null };
}
export function dockDwellActive(dwell, now) {
  return !!dwell && (dwell.left != null || now < dwell.until);
}

/**
 * A new trigger while a notice is on show: keep the more important of the two
 * (ties go to the new one) and start the 8 s again.
 */
export function dockNextDwell(current, trigger, now, paused = false) {
  if (!trigger) return current;
  const keep = dockDwellActive(current, now) && current.notice.rank < trigger.rank ? current.notice : trigger;
  return dockStartDwell(keep, now, paused);
}

/**
 * What the dock shows.
 * @param {Function} t translator
 * @param {{ snapshot: object | null, currentSessionId?: string | null, failures?: number, now?: number,
 *           dwell?: object | null, lastTrigger?: object | null, flashUntil?: number }} input
 */
export function dockView(t, { snapshot, currentSessionId = null, failures = 0, now = Date.now(), dwell = null, lastTrigger = null, flashUntil = 0 } = {}) {
  const settings = snapshot?.settings || {};
  const hidden = settings.dockEnabled === false;
  const details = settings.dockDetails === true;
  const unavailable = failures >= DOCK_UNAVAILABLE_AFTER;
  const others = dockOthers(snapshot, currentSessionId);
  const counts = dockCounts(others);
  const short = dockShort(t, { counts, unavailable });
  const summary = dockSummaryFull(t, { others, counts, unavailable });
  const liveDwell = !unavailable && dockDwellActive(dwell, now) && dockTriggerValid(dwell.notice, others) ? dwell : null;
  const liveTrigger = !unavailable && dockTriggerValid(lastTrigger, others) ? lastTrigger : null;
  const full = details ? liveTrigger?.text || summary : liveDwell?.notice.text || summary;
  const label = details ? full : liveDwell ? liveDwell.notice.text : short.text;
  const attention = others
    .filter((session) => DOCK_ATTENTION_STATES.includes(session.state))
    .sort((a, b) => DOCK_RANK[a.state] - DOCK_RANK[b.state] || dockStateTime(b) - dockStateTime(a));
  const projects = new Map((Array.isArray(snapshot?.projects) ? snapshot.projects : []).map((project) => [project.projectId, project.kind === 'unassigned' ? t('sidebar.project.unassigned') : project.name]));
  return {
    hidden,
    details,
    state: unavailable ? 'unavailable' : short.kind,
    short: short.text,
    label,
    full,
    dwelling: !details && Boolean(liveDwell),
    success: !unavailable && now < flashUntil,
    running: !unavailable && counts.running > 0,
    counts,
    attentionRows: attention.slice(0, DOCK_ATTENTION_ROWS).map((session) => ({
      sessionId: session.id,
      state: session.state,
      text: [t(`dock.state.${session.state}`), projects.get(session.projectId) || '', dockSessionTitle(t, session)].filter(Boolean).join(' · '),
    })),
    summaryLine: t('dock.card.summary', { running: counts.running, done: counts.done }),
  };
}
