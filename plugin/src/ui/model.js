// DSH-Slate sidebar view model (SPEC §4.2–§4.7). Pure functions only: no DOM, no React,
// no host access. Imported by unit tests as ESM and concatenated into lib/client.js by
// scripts/build.mjs (ESM syntax stripped). Every top-level name starts with `sb` or `SB_`
// so it cannot collide with other concatenated client sources.

import { stripLeadingDirectoryCommands } from '../shell-command.js';

export const SB_STATES = ['error', 'approval', 'question', 'failing', 'interrupted', 'running', 'done', 'idle'];
export const SB_ATTENTION = new Set(['error', 'approval', 'question', 'failing', 'interrupted']);
export const SB_GLYPHS = {
  running: '◐',
  approval: '◇',
  question: '?',
  failing: '✕',
  error: '!',
  interrupted: '‖',
  done: '✓',
  idle: '·',
};
export const SB_LIST_LIMIT = 30;
export const SB_UNASSIGNED_KIND = 'unassigned';
/** Phase 2 gate for "save to memory" (§4.7). Phase 1 keeps the slot but never shows it. */
export const SB_SAVE_TO_MEMORY_PHASE = false;
export const SB_DISPATCH_PROTOCOLS = new Set(['http:', 'https:', 'dsh-app:']);

export function sbStateRank(state) {
  const i = SB_STATES.indexOf(state);
  return i === -1 ? SB_STATES.length : i;
}

export function sbIsAttention(state) {
  return SB_ATTENTION.has(state);
}

/** `error` / `warning` / '' — the 2px bar and glyph tone (§2.7.1). */
export function sbStateTone(state) {
  if (state === 'error' || state === 'failing') return 'error';
  if (state === 'approval' || state === 'question' || state === 'interrupted') return 'warning';
  return '';
}

function toMs(iso) {
  if (typeof iso === 'number' && Number.isFinite(iso)) return iso;
  if (typeof iso !== 'string' || !iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function sbActivityMs(session) {
  return toMs(session?.lastActivityAt) || toMs(session?.stateAt) || 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Time label per §4.2: < 60 s "just now"; < 1 h "N min ago"; same day "HH:mm";
 * another day "MM-DD". Returns '' for a missing time.
 */
export function sbFormatTime(t, iso, now = Date.now()) {
  const ms = toMs(iso);
  if (!ms) return '';
  const diff = Math.max(0, now - ms);
  if (diff < 60_000) return t('sidebar.time.justNow');
  if (diff < 3_600_000) return t('sidebar.time.minutesAgo', { n: Math.floor(diff / 60_000) });
  const d = new Date(ms);
  const n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  if (sameDay) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Clock time for evidence rows (`14:02`), or `MM-DD HH:mm` on another day. */
export function sbFormatClock(iso, now = Date.now()) {
  const ms = toMs(iso);
  if (!ms) return '';
  const d = new Date(ms);
  const n = new Date(now);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? hm : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`;
}

/**
 * Time column of the reminder log (§4.2.1 ⑤, §4.11 #7): `HH:mm` today, `MM-DD` on another
 * day, so the column stays one line wide.
 */
export function sbFormatLogTime(iso, now = Date.now()) {
  const ms = toMs(iso);
  if (!ms) return '';
  const d = new Date(ms);
  const n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** "Updated" time: the newer of `reconciledAt` and `eventAt` (§4.2). */
export function sbSnapshotUpdatedAt(snapshot) {
  const a = toMs(snapshot?.reconciledAt);
  const b = toMs(snapshot?.eventAt);
  const m = Math.max(a, b);
  return m ? new Date(m).toISOString() : '';
}

/** Plural helper: `key.one` for n === 1, `key.other` otherwise (both locales define both). */
export function sbPlural(t, key, n, vars = {}) {
  return t(`${key}.${n === 1 ? 'one' : 'other'}`, { n, ...vars });
}

/**
 * Shorten a command in the expanded Checks list using the same directory-prefix
 * rule as the snapshot's second line (§4.3).
 */
export function sbCompactCommand(cmd, max = 48) {
  const s = stripLeadingDirectoryCommands(String(cmd ?? '')).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

const MILESTONE_PREFIX = /^(?:阶段[:：]\s*|Phase:\s*)/i;

/**
 * Second line (§4.3). The host sends `line2: { kind, text }` already chosen by priority;
 * the client only adds the localized prefix. Returns `{ text, empty }`; `empty` renders
 * a tertiary `—` (an in-row empty value, not a degradation placeholder).
 */
export function sbLine2(t, session) {
  const state = session?.state;
  const kind = session?.line2?.kind || '';
  const raw = typeof session?.line2?.text === 'string' ? session.line2.text.trim() : '';
  if (state === 'approval' || kind === 'approval') {
    if (raw) return { text: t('sidebar.line2.approval', { text: raw }), empty: false };
  }
  if (state === 'question' || kind === 'question') {
    return { text: raw ? t('sidebar.line2.question', { text: raw }) : t('sidebar.line2.questionBare'), empty: false };
  }
  if (state === 'error' || kind === 'error') {
    if (raw) return { text: t('sidebar.line2.error', { text: raw }), empty: false };
  }
  if (state === 'interrupted' || kind === 'interrupted') {
    return { text: t('sidebar.line2.interrupted'), empty: false };
  }
  if (kind === 'milestone' && raw) {
    const topic = raw.replace(MILESTONE_PREFIX, '').trim();
    if (topic) return { text: t('sidebar.line2.milestone', { text: topic }), empty: false };
  }
  if (raw) return { text: raw, empty: false };
  return { text: '—', empty: true };
}

/** Fixed board thresholds (§4.6, user 2026-12-01) for sessions without Strata v2 lines. */
export const SB_RATIO_SHOW_MIN = 0.65;
export const SB_RATIO_RED_MIN = 0.75;

function sbFraction(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
}

/**
 * Context level (§4.6): only for other sessions, only when Strata is linked. Shown from
 * `ratioShowMin`, red from `ratioRedMin` (this session's Strata v2 lines) when the snapshot
 * carries a consistent pair, else hidden below 0.65 and red from 0.75.
 * Returns null (render nothing) or `{ pct, tone, at }`.
 */
export function sbRatio(session, { currentSessionId, settings, capabilities } = {}) {
  if (!session || session.id === currentSessionId) return null;
  if (capabilities && capabilities.strata === false) return null;
  const r = session.ratio;
  let showMin = sbFraction(session.ratioShowMin);
  let redMin = sbFraction(session.ratioRedMin);
  if (showMin === null || redMin === null || redMin < showMin) {
    showMin = SB_RATIO_SHOW_MIN;
    redMin = SB_RATIO_RED_MIN;
  }
  if (typeof r !== 'number' || !Number.isFinite(r) || r < 0 || r < showMin) return null;
  const at = typeof session.ratioAt === 'string' && session.ratioAt ? session.ratioAt : null;
  return { pct: Math.round(r * 100), tone: r >= redMin ? 'error' : 'warning', at };
}

/** Branch label: hidden for main / master / detached / empty (§4.3). */
export function sbBranch(session) {
  const b = typeof session?.branch === 'string' ? session.branch.trim() : '';
  if (!b || b === 'main' || b === 'master' || b === 'HEAD' || /^detached\b/i.test(b) || /^\(HEAD/.test(b)) return '';
  return b;
}

export function sbByActivityDesc(a, b) {
  return sbActivityMs(b) - sbActivityMs(a);
}

function byRankThenActivity(a, b) {
  return sbStateRank(a.state) - sbStateRank(b.state) || sbByActivityDesc(a, b);
}

/** Sessions with a usable id and a known state; later duplicates of an id are dropped. */
export function sbSessions(snapshot) {
  const list = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
  const seen = new Set();
  const out = [];
  for (const s of list) {
    if (!s || typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    if (!SB_STATES.includes(s.state)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

export function sbProjectsById(snapshot) {
  const map = new Map();
  for (const p of Array.isArray(snapshot?.projects) ? snapshot.projects : []) {
    if (p && typeof p.projectId === 'string') map.set(p.projectId, p);
  }
  return map;
}

/** Escalated (§2.7.1): Slate reminded up to the limit without an answer. Not a state. */
export function sbIsEscalated(session) {
  return session?.escalated === true;
}

/**
 * 0.2.2 (user 2026-12-05, E2): a `failing` the reminder engine still handles (it held the
 * turn with a reminder; `failingOwned` in the snapshot) and that has not escalated. It is
 * not "needs you": it sits under recently done, still with its ✕.
 */
export function sbOwnedFailing(session) {
  return session?.state === 'failing' && session.failingOwned === true && !sbIsEscalated(session);
}

/** "Needs you" (§4.2.1 ③, §4.2.2): attention states plus escalated sessions, minus a `failing` Slate still handles. */
export function sbNeedsYou(session) {
  if (sbOwnedFailing(session)) return false;
  return sbIsAttention(session?.state) || sbIsEscalated(session);
}

/** Recently done (§4.2.1, §4.2.2): `done`, and a `failing` Slate still handles (E2). */
function sbInDone(session) {
  return session.state === 'done' || sbOwnedFailing(session);
}

/** Order inside "needs you": state priority; escalated non-attention after `interrupted`. */
export function sbNeedRank(session) {
  return sbIsAttention(session.state) ? sbStateRank(session.state) : SB_ATTENTION.size;
}

function byNeedThenStateTime(a, b) {
  return sbNeedRank(a) - sbNeedRank(b) || toMs(b.stateAt) - toMs(a.stateAt) || sbByActivityDesc(a, b);
}

/**
 * "This project" — monitoring desk P4 (§4.2.1). Resolves the project of the session the
 * sidebar is mounted in, then splits its sessions into needs-you (chips), running and
 * recently done. `idle` sessions are not shown. No session is in two groups.
 */
export function sbCurrentView(snapshot, currentSessionId, fallbackProjectId = '') {
  const sessions = sbSessions(snapshot);
  const projects = sbProjectsById(snapshot);
  const mine = sessions.find((s) => s.id === currentSessionId) || null;
  // A blank draft is not in the snapshot (§2.5.3); the Host resolves its project
  // through `resolveProject` and keeps that project listed.
  const projectId = mine?.projectId || (typeof fallbackProjectId === 'string' ? fallbackProjectId : '');
  const project = projectId ? projects.get(projectId) || null : null;
  const empty = { projectId: '', project: null, unassigned: false, need: [], running: [], done: [], acked: [], mine: null };
  if (!projectId) return empty;
  const inProject = sessions.filter((s) => s.projectId === projectId);
  const need = inProject.filter(sbNeedsYou).sort(byNeedThenStateTime);
  const running = inProject.filter((s) => !sbNeedsYou(s) && s.state === 'running').sort(sbByActivityDesc);
  const done = inProject.filter((s) => !sbNeedsYou(s) && sbInDone(s)).sort(sbByActivityDesc);
  const unassigned = project?.kind === SB_UNASSIGNED_KIND || projectId === SB_UNASSIGNED_KIND;
  // 0.2.2: acknowledged failing / error, grey under 「已处理 N」 at the bottom of 需要确认.
  const acked = inProject.filter(sbIsAcked).sort((a, b) => toMs(b.ackedAt) - toMs(a.ackedAt));
  return { projectId, project, unassigned, need, running, done, acked, mine };
}

/** "All" view (§4.2.2): needs-you (with escalated) / running / recently done; idle never appears. */
export function sbAllView(snapshot) {
  const sessions = sbSessions(snapshot);
  const attention = sessions.filter(sbNeedsYou).sort(byNeedThenStateTime);
  const running = sessions.filter((s) => !sbNeedsYou(s) && s.state === 'running').sort(sbByActivityDesc);
  const done = sessions.filter((s) => !sbNeedsYou(s) && sbInDone(s)).sort(sbByActivityDesc);
  const acked = sessions.filter(sbIsAcked).sort((a, b) => toMs(b.ackedAt) - toMs(a.ackedAt));
  return { attention, running, done, acked };
}

/**
 * The session's escalated `failing` reminder (its latest one), or null. It keeps the fix
 * buttons even after the state moved on (a next turn that ended without the runner).
 */
export function sbEscalatedFailing(session) {
  const r = session?.reminder;
  return sbIsEscalated(session) && r && r.kind === 'failing' && r.response === 'escalated' ? r : null;
}

/**
 * Which failure the fix buttons are for (0.2.2, user 2026-12-05): an `error`; a `failing`
 * that came straight to the user (Slate could not remind it: `failingOwned` false); or an
 * escalated `failing` reminder (whatever the state is now). A `failing` Slate still handles
 * gets none. Returns `{ kind: 'error'|'failing', causeId }` (causeId only for an escalated
 * reminder), or null.
 */
export function sbFixTarget(session) {
  if (!session) return null;
  const esc = sbEscalatedFailing(session);
  if (esc) return { kind: 'failing', causeId: typeof esc.causeId === 'string' ? esc.causeId : null };
  if (session.state === 'error') return { kind: 'error', causeId: null };
  if (session.state === 'failing' && session.failingOwned !== true) return { kind: 'failing', causeId: null };
  if (session.state === 'failing' && sbIsEscalated(session)) return { kind: 'failing', causeId: null };
  return null;
}

/** "Fix in new session" (§4.4): see `sbFixTarget`; live origin, host can dispatch. */
export function sbCanFix(session, { protocol, capabilities } = {}) {
  if (!sbFixTarget(session)) return false;
  if (!SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase())) return false;
  return capabilities?.dispatch === true;
}

/**
 * "Fix in this session" (RPC `dispatchFixInPlace`, §5.2): offered where `sbCanFix` is.
 * `busy`: the session is running (or waits on approval / an answer), so the button is
 * greyed; `elsewhere`: it runs in another DSH window. The Host checks again on click
 * (`slate/session-busy`, `slate/session-elsewhere`).
 * @returns {null | { causeId: string | null, busy: boolean, elsewhere: boolean }}
 */
export function sbFixHere(session, opts = {}) {
  if (!sbCanFix(session, opts)) return null;
  const target = sbFixTarget(session);
  return {
    causeId: target.causeId,
    busy: ['running', 'approval', 'question'].includes(session.state),
    elsewhere: session.elsewhere === true,
  };
}

/**
 * 0.2.2 「知道了」 on a failing / error row (RPC `acknowledgeState`; NOTES decisions 1–4):
 * wherever the fix buttons are for (`sbFixTarget`), whatever the page's origin.
 */
export function sbCanAckState(session) {
  return Boolean(sbFixTarget(session));
}

/** Whether the session's context is past its red line (§4.6; no Strata or no sample → low). */
export function sbContextHigh(session, { settings, capabilities } = {}) {
  const r = sbRatio(session, { currentSessionId: '', settings, capabilities });
  return r && r.tone === 'error' ? r.pct : 0;
}

/**
 * The fix buttons of a failing / error row (NOTES 「按钮方案」, decisions 6–8 and 11):
 * `here` (在原会话修复, or 在原会话处理 for a 「要你看」 row) and `fresh` (新建会话修复 / 开新会话接手).
 * The primary one is always rightmost: `here` when the session is idle and its context low;
 * `fresh` when the context is past the red line (`ratioRedMin`, default 75%) or the session
 * runs (here or in another DSH window, `here` greyed). `note` is the small line under them.
 * @param {{ here: object|null, fresh: boolean }} avail
 * @returns {{ order: ('here'|'fresh')[], primary: 'here'|'fresh'|'', hereDisabled: boolean, note: null | { kind: 'running'|'elsewhere'|'ctxHigh', pct?: number } }}
 */
export function sbFixLayout(session, avail, opts = {}) {
  const here = avail?.here || null;
  const fresh = Boolean(avail?.fresh);
  const busy = Boolean(here && here.busy);
  const elsewhere = Boolean(here && here.elsewhere);
  const pct = here ? sbContextHigh(session, opts) : 0;
  let note = null;
  if (busy) note = { kind: 'running' };
  else if (elsewhere) note = { kind: 'elsewhere' };
  else if (pct && fresh) note = { kind: 'ctxHigh', pct };
  const herePrimary = !(busy || elsewhere || pct);
  let order;
  if (here && fresh) order = herePrimary ? ['fresh', 'here'] : ['here', 'fresh'];
  else order = here ? ['here'] : fresh ? ['fresh'] : [];
  const primary = order.length ? order[order.length - 1] : '';
  return { order, primary: primary === 'here' && (busy || elsewhere) ? '' : primary, hereDisabled: busy || elsewhere, note };
}

/**
 * 「在原会话处理」 on a 「要你看」 row (an escalated reminder of another kind): like
 * `sbFixHere`, for the reminder's cause. Null without a cause id or a dispatching host.
 * @returns {null | { causeId: string, busy: boolean, elsewhere: boolean }}
 */
export function sbHandleHere(session, reminder, { protocol, capabilities } = {}) {
  if (!session || !reminder || reminder.response !== 'escalated' || !sbIsEscalated(session)) return null;
  if (typeof reminder.causeId !== 'string' || !/^c[0-9a-f]{16}$/.test(reminder.causeId)) return null;
  if (!SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase()) || capabilities?.dispatch !== true) return null;
  return { causeId: reminder.causeId, busy: ['running', 'approval', 'question'].includes(session.state), elsewhere: session.elsewhere === true };
}

/** A session whose failing / error the user acknowledged (grey 「已处理」 row; `ackedAt` in the snapshot). */
export function sbIsAcked(session) {
  return session?.state === 'idle' && typeof session.ackedAt === 'string' && Boolean(session.ackedAt) && (session.ackedState === 'failing' || session.ackedState === 'error');
}

/** Acknowledged sessions, newest acknowledgement first (`projectId` limits them to one project). */
export function sbAckedSessions(snapshot, projectId = null) {
  return sbSessions(snapshot)
    .filter((s) => sbIsAcked(s) && (projectId === null || s.projectId === projectId))
    .sort((a, b) => toMs(b.ackedAt) - toMs(a.ackedAt));
}

/**
 * A session's problems handed to the user (latest entry of each cause `escalated`), newest
 * first, from the project's reminder log; the session's own latest reminder counts too (the
 * log in the snapshot may be cut). Lets a row with both a failing and a 「要你看」 reminder
 * find each (`session.reminder` is only the newest one).
 */
export function sbEscalatedEntries(project, session) {
  if (!session || !sbIsEscalated(session)) return [];
  const latest = new Map();
  const log = (Array.isArray(project?.reminderLog) ? project.reminderLog : []).filter((e) => e && e.sessionId === session.id && typeof e.causeId === 'string');
  for (const e of log.slice().sort((a, b) => toMs(a.at) - toMs(b.at))) latest.set(e.causeId, e);
  const r = session.reminder;
  if (r && typeof r.causeId === 'string' && r.causeId) {
    const prev = latest.get(r.causeId);
    if (!prev || toMs(r.at) >= toMs(prev.at)) latest.set(r.causeId, { sessionId: session.id, ...r });
  }
  return [...latest.values()].filter((e) => e.response === 'escalated').sort((a, b) => toMs(b.at) - toMs(a.at));
}

/** Reminder times of one cause from the project log, oldest first: `17:20、17:31` / `17:20, 17:31`. */
export function sbCauseTimes(project, sessionId, causeId, sep = '、', now = Date.now()) {
  if (!causeId) return '';
  const list = (Array.isArray(project?.reminderLog) ? project.reminderLog : [])
    .filter((e) => e && e.sessionId === sessionId && e.causeId === causeId)
    .sort((a, b) => toMs(a.at) - toMs(b.at));
  return list.map((e) => sbFormatClock(e.at, now)).filter(Boolean).join(sep);
}

/** "Send to this session…" (§4.4): idle / done, live origin, host can dispatch. */
export function sbCanDispatch(session, { protocol, capabilities } = {}) {
  if (!session || (session.state !== 'idle' && session.state !== 'done')) return false;
  if (!SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase())) return false;
  return capabilities?.dispatch === true;
}

/** "Save to memory" (§4.7). Phase 1: always false (SB_SAVE_TO_MEMORY_PHASE). */
export function sbCanSaveToMemory(session, project, { settings, capabilities, phase2 = SB_SAVE_TO_MEMORY_PHASE } = {}) {
  if (!phase2) return false;
  if (!session || session.state !== 'done') return false;
  if (!capabilities?.mem0Context || !capabilities?.mem0Milestone) return false;
  if (settings && settings.offerSaveToMemory === false) return false;
  if (!project || project.kind === SB_UNASSIGNED_KIND || project.projectId === SB_UNASSIGNED_KIND) return false;
  return true;
}

/** Project background (§4.2 #4): Phase 2 only, non-empty, Mem0 `mem0Context` linked. */
export function sbBackground(project, { settings, capabilities } = {}) {
  const bg = project?.background;
  if (!bg || !capabilities?.mem0Context) return null;
  const text = typeof bg === 'string' ? bg : typeof bg.text === 'string' ? bg.text : '';
  if (!text.trim()) return null;
  const items = Number.isFinite(bg.items) ? bg.items : Array.isArray(bg.items) ? bg.items.length : 1;
  return { text: text.length > 600 ? `${text.slice(0, 599)}…` : text, items };
}

/**
 * Normalize a `getSessionDetail` response (§5.2) defensively; unknown fields are ignored
 * and missing sections come back empty so the UI can hide them.
 */
export function sbNormalizeDetail(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const evidence = (Array.isArray(d.evidence) ? d.evidence : [])
    .filter((e) => e && typeof e === 'object')
    .slice(0, 5)
    .map((e) => ({
      id: typeof e.id === 'string' ? e.id : typeof e.evidenceId === 'string' ? e.evidenceId : '',
      status: e.status === 'failed' || e.status === 'passed' ? e.status : 'other',
      exitCode: Number.isInteger(e.exitCode) ? e.exitCode : null,
      command: String(e.command ?? ''),
      counts: e.counts && Number.isFinite(e.counts.passed) && Number.isFinite(e.counts.total) ? e.counts : null,
      at: e.finishedAt || e.at || '',
    }));
  let changes = null;
  if (d.changes && typeof d.changes === 'object') {
    const paths = (Array.isArray(d.changes.paths) ? d.changes.paths : Array.isArray(d.changes.top) ? d.changes.top : Array.isArray(d.changes.files) ? d.changes.files : [])
      .map((p) => (typeof p === 'string' ? p : typeof p?.path === 'string' ? p.path : ''))
      .filter(Boolean);
    const count = Number.isFinite(d.changes.count)
      ? d.changes.count
      : Number.isFinite(d.changes.total)
        ? d.changes.total
        : Number.isFinite(d.changes.files)
          ? d.changes.files
          : paths.length;
    if (count > 0) {
      changes = {
        count,
        added: Number.isFinite(d.changes.added) ? d.changes.added : 0,
        removed: Number.isFinite(d.changes.removed) ? d.changes.removed : Number.isFinite(d.changes.deleted) ? d.changes.deleted : 0,
        paths: paths.slice(0, 5),
      };
    }
  }
  const todoRaw = Array.isArray(d.todo) ? d.todo : Array.isArray(d.todo?.items) ? d.todo.items : [];
  const todo = todoRaw
    .filter((it) => it && (typeof it.text === 'string' || typeof it.content === 'string'))
    .slice(0, 8)
    .map((it) => ({
      text: String(it.text ?? it.content),
      status: it.status === 'completed' || it.status === 'in_progress' ? it.status : 'pending',
    }));
  const folds = (Array.isArray(d.folds) ? d.folds : [])
    .map((f) => (typeof f === 'string' ? f : typeof f?.topic === 'string' ? f.topic : ''))
    .filter(Boolean)
    .slice(0, 3);
  return { evidence, changes, todo, folds };
}

/** One evidence line: `exit 1 · npm test · 14:02` or `55/55 PASS · npm test · 14:02`. */
export function sbEvidenceText(ev, now = Date.now()) {
  const parts = [];
  if (ev.counts) parts.push(`${ev.counts.passed}/${ev.counts.total} ${ev.status === 'failed' ? 'FAIL' : 'PASS'}`);
  else if (ev.exitCode !== null) parts.push(`exit ${ev.exitCode}`);
  if (ev.command) parts.push(sbCompactCommand(ev.command, 48));
  const clock = sbFormatClock(ev.at, now);
  if (clock) parts.push(clock);
  return parts.join(' · ');
}

/** How long a 查看输出 panel keeps 正在读取输出… for a session Slate has not listed yet. */
export const SB_OUTPUT_WAIT_MS = 30000;
/** A `slate/rate-limited` read (2 log lookups a second per window) is tried again after 1 s, at most 5 times. */
export const SB_OUTPUT_RATE_DELAY_MS = 1000;
export const SB_OUTPUT_RATE_RETRIES = 5;

/** `getEvidenceOutput` payload: this window's client id when it has the Host's shape, so each window gets its own lookup budget. */
export function sbOutputPayload(sessionId, evidenceId, clientId) {
  const payload = { sessionId, evidenceId };
  if (typeof clientId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(clientId)) payload.clientId = clientId;
  return payload;
}

/** A snapshot's stamp: the feed takes a new snapshot when its revision or reconcile time moves. */
export function sbFeedStamp(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return '';
  return `${snapshot.revision ?? ''}|${snapshot.reconciledAt ?? ''}`;
}

/**
 * What a 查看输出 panel does after `getEvidenceOutput` failed (§4.2.1, 0.2.3). Right after
 * a Host restart the reminder log can name a session the startup reconcile has not put in
 * the index yet: the read answers `slate/session-not-found` until it has. The panel then
 * keeps loading (`wait`) and reads again on the next snapshot (`retry` at once when one
 * already came while the read was out: `latest` differs from `readAt`, both
 * `sbFeedStamp`s), for up to `waitMs` from the click. Over the per-window lookup limit
 * (`slate/rate-limited`) it reads again after `SB_OUTPUT_RATE_DELAY_MS` (`later`), at most
 * `SB_OUTPUT_RATE_RETRIES` times (`rateRetries` = how many it has had). Any other error, or
 * a limit spent, shows 输出已不可用 (`unavailable`).
 */
export function sbOutputAfterError(err, { startedAt, now = Date.now(), readAt = '', latest = '', waitMs = SB_OUTPUT_WAIT_MS, rateRetries = 0, maxRateRetries = SB_OUTPUT_RATE_RETRIES } = {}) {
  const code = err?.code;
  if (code !== 'slate/session-not-found' && code !== 'slate/rate-limited') return 'unavailable';
  if (!(now - startedAt < waitMs)) return 'unavailable';
  if (code === 'slate/rate-limited') return rateRetries < maxRateRetries ? 'later' : 'unavailable';
  return latest !== readAt ? 'retry' : 'wait';
}

/** Session title, or `会话 <short id>` / `Session <short id>` when the Host sends ''. */
export function sbSessionTitle(t, session) {
  const title = typeof session?.title === 'string' ? session.title.trim() : '';
  if (title) return title;
  const short = String(session?.id || '').replace(/^session-/, '').slice(0, 8);
  return t('session.untitled', { id: short });
}

/**
 * Hover and aria text of the context level (§4.6): `上下文已用 68%（3 分钟前读取）` /
 * `Context 68% (read 3 min ago)`. The time follows §4.2; without a sample time the
 * label omits it.
 */
export function sbRatioLabel(t, ratio, now = Date.now()) {
  if (!ratio) return '';
  const time = ratio.at ? sbFormatTime(t, ratio.at, now) : '';
  return time ? t('sidebar.ratio.title', { n: ratio.pct, time }) : t('sidebar.ratio.titleNoTime', { n: ratio.pct });
}

/* ---------------------------------------------------------------- M9: checklist (§2.12) */

/** Same FNV-1a 32-bit hash as `checklistTextHash` in `src/checklist.js`. */
export function sbChecklistTextHash(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Grey lines around the middle window (§2.12.3), from the snapshot counts alone.
 * `before`: items above the window (all checked → "前 N 项已完成", else "前面还有 N 项").
 * `after`: items below it (any checked → "后面还有 M 项", else "还有 M 项未完成").
 */
export function sbChecklistGaps(ck) {
  const win = Array.isArray(ck?.window) ? ck.window : [];
  const total = Number.isFinite(ck?.total) ? ck.total : 0;
  const done = Number.isFinite(ck?.done) ? ck.done : 0;
  const next = Number.isInteger(ck?.next) ? ck.next : null;
  if (!win.length) return { before: 0, beforeAllDone: true, after: 0, afterHasDone: false, allDone: total > 0 && done === total };
  const first = win[0].index;
  const last = win[win.length - 1].index;
  const before = Math.max(0, first - 1);
  const beforeAllDone = next === null || first <= next;
  const after = Math.max(0, total - last);
  let doneThroughLast = done;
  if (next !== null) {
    const openShown = win.filter((w) => w.index >= next).length;
    doneThroughLast = next - 1 + Math.max(0, last - next + 1 - openShown);
  }
  return { before, beforeAllDone, after, afterHasDone: done - doneThroughLast > 0, allDone: next === null && total > 0 };
}

/** Width of the 2px bar: checked / total from the checklist alone (X7 exception). */
export function sbChecklistRatio(ck) {
  const total = Number.isFinite(ck?.total) ? ck.total : 0;
  const done = Number.isFinite(ck?.done) ? ck.done : 0;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(1, done / total));
}

/** Visible checklist block: 'list', a hint kind, or '' (hidden). Unassigned shows nothing. */
export function sbChecklistMode(project, unassigned) {
  const ck = project?.checklist;
  if (unassigned || !ck || typeof ck !== 'object') return '';
  if (ck.status === 'ok' && Number.isFinite(ck.total) && ck.total > 0) return 'list';
  if (['nofile', 'nobox', 'nosection'].includes(ck.hint)) return ck.hint;
  return '';
}

/* ---------------------------------------------------------------- M9: reminders (§4.2.1 ⑤, §4.3) */

export const SB_REMIND_KINDS = ['failing', 'stale', 'gap', 'loop', 'conflict', 'regress', 'relay', 'recon'];
const SB_HOUR = 3_600_000;

/** Reminders on (§2.11.3): level not `off` and the master switch on. Missing settings → on. */
export function sbRemindOn(settings) {
  const r = settings?.remind;
  if (!r || typeof r !== 'object') return true;
  return r.enabled !== false && r.level !== 'off';
}

/**
 * Response half of a reminder (§2.11.6) as `{ text, tone }`; tone is `ok` / `none` (○) /
 * `escalated` (↑, bold) / `delivery`. The Host sends a locale-neutral `responseCode`
 * (M8); the text comes from the UI dictionary (`remind.response.<code>`). While the
 * response is pending the delivery is shown; `sent` names the reminded session and
 * `spawned` the new one, both looked up by id through `titleOf`.
 */
export function sbReminderResponse(t, entry, titleOf = () => '') {
  const response = entry?.response;
  const code = typeof entry?.responseCode === 'string' ? entry.responseCode : '';
  const known = (key) => {
    const text = t(key, { n: Number.isInteger(entry?.attempt) ? entry.attempt : 1 });
    return text && text !== key ? text : '';
  };
  const hostText = typeof entry?.responseText === 'string' ? entry.responseText.trim() : '';
  if (response === 'escalated') return { text: known('remind.response.escalated'), tone: 'escalated' };
  if (response === 'none') return { text: known('remind.response.none'), tone: 'none' };
  if (response === 'ok') return { text: (code && known(`remind.response.${code}`)) || hostText || known('remind.response.pending'), tone: 'ok' };
  const delivery = entry?.delivery;
  if (delivery === 'sent' || delivery === 'spawned') {
    const id = delivery === 'sent' ? entry.sessionId : entry.spawnedSessionId;
    const title = (id && titleOf(id)) || '';
    if (title) return { text: t(`remind.delivery.${delivery}`, { title }), tone: 'delivery' };
  }
  if (['queued', 'delivered', 'board', 'expired'].includes(delivery)) return { text: t(`remind.delivery.${delivery}`), tone: 'delivery' };
  if (delivery === 'sent' || delivery === 'spawned') return { text: t(`remind.delivery.${delivery}Bare`), tone: 'delivery' };
  return { text: t('remind.delivery.queued'), tone: 'delivery' };
}

export function sbReminderKind(t, kind) {
  return SB_REMIND_KINDS.includes(kind) ? t(`remind.kind.${kind}`) : t('remind.kind.other');
}

/**
 * The one reminder line under a session row (§4.3), or null. Hidden when reminders are
 * off, or the latest reminder expired more than an hour ago.
 */
export function sbReminderLine(t, session, settings, now = Date.now(), titleOf = () => '') {
  const r = session?.reminder;
  if (!r || typeof r !== 'object' || !sbRemindOn(settings)) return null;
  const at = toMs(r.at);
  if (r.delivery === 'expired' && (!at || now - at > SB_HOUR)) return null;
  let resp = sbReminderResponse(t, { sessionId: session.id, ...r }, titleOf);
  // 0.2.1: handed to you reads "提醒 2 次模型没补跑 → 请你看一下" (what happened, then the ask).
  if (resp.tone === 'escalated') {
    const w = sbReminderWording(t, r, { status: 'handed' });
    if (w) resp = { text: `${sbPartsText(w.lead)} ${t('remind.lookPlease')}`, tone: 'escalated' };
  }
  const summary = typeof r.summary === 'string' ? r.summary.trim() : '';
  const clock = sbFormatClock(r.at, now);
  return { kind: sbReminderKind(t, r.kind), resp, title: [clock, summary].filter(Boolean).join(' ') };
}

/** Reminder log entries (newest first, ≤ 50) and the raw unanswered / escalated counts. */
export function sbReminderLog(project) {
  const list = (Array.isArray(project?.reminderLog) ? project.reminderLog : [])
    .filter((e) => e && typeof e === 'object')
    .slice()
    .sort((a, b) => toMs(b.at) - toMs(a.at))
    .slice(0, 50);
  return {
    entries: list,
    unanswered: list.filter((e) => e.response === 'none').length,
    escalated: list.filter((e) => e.response === 'escalated').length,
  };
}

/*
 * The thing a reminder is about (a file, a command), read back from its board summary with
 * the same templates the engine fills (src/remind/text.js SUMMARIES; user 2026-12-03). Only
 * the placeholder in `[]` is captured; `null` when the summary does not match (clipped, or
 * written by another version), and the row then shows the summary itself.
 */
const SB_SUBJECT_TEMPLATES = {
  failing: ['[runner] 失败（exit {code}），之后没再通过', '[runner] failed (exit {code}), not passed since'],
  stale: ['改了 [files]，还在用改动前 {cmd} 的通过结果', 'Changed [files] after {cmd} passed'],
  gap: ['改了 [files]，之后没有跑验证', 'Changed [files], no check afterwards', '最后一次验证之后又改了 [files]', 'Changed [files] after the last check'],
  loop: ['[runner] 换了参数仍失败 {n} 次', '[runner] failed {n} times with new arguments'],
  conflict: ['和「{other}」同时改了 [file]', 'Also changed [file] in "{other}"'],
  regress: ['[runner] 在「{other}」通过，这里失败', '[runner] passed in "{other}", fails here'],
  recon: ['验证通过，提醒勾选 [file]', 'Checks passed, asked to tick [file]'],
};
const sbReEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SB_SUBJECT_RE = Object.fromEntries(
  Object.entries(SB_SUBJECT_TEMPLATES).map(([kind, list]) => [
    kind,
    list.map((tpl) => new RegExp(`^${tpl.split(/(\[[a-z]+\]|\{[a-z]+\})/).map((part) => (/^\[/.test(part) ? '(.+?)' : /^\{/.test(part) ? '.*?' : sbReEscape(part))).join('')}$`)),
  ])
);

/** What a reminder is about, or '' (relay has none). Falls back to the summary. */
export function sbReminderSubject(entry) {
  const summary = typeof entry?.summary === 'string' ? entry.summary.trim() : '';
  if (entry?.kind === 'relay') return '';
  for (const re of SB_SUBJECT_RE[entry?.kind] || []) {
    const m = re.exec(summary);
    if (m && m[1]) return m[1];
  }
  return summary;
}

/*
 * 0.2.1 three-layer log (user 2026-12-04): the placeholders of a board summary read back by
 * name (`cmd`, `runner`, `files`, `file`, `other`, `n`), with the template they came from.
 * The snapshot carries no placeholders (they stay on the Host), so the summary is the source.
 */
const SB_SUMMARY_TEMPLATES = {
  failing: ['{runner} 失败（exit {code}），之后没再通过', '{runner} failed (exit {code}), not passed since'],
  stale: ['改了 {files}，还在用改动前 {cmd} 的通过结果', 'Changed {files} after {cmd} passed'],
  gap: ['改了 {files}，之后没有跑验证', 'Changed {files}, no check afterwards', '最后一次验证之后又改了 {files}', 'Changed {files} after the last check'],
  loop: ['{runner} 换了参数仍失败 {n} 次', '{runner} failed {n} times with new arguments'],
  conflict: ['和「{other}」同时改了 {file}', 'Also changed {file} in "{other}"'],
  regress: ['{runner} 在「{other}」通过，这里失败', '{runner} passed in "{other}", fails here'],
  recon: ['验证通过，提醒勾选 {file}', 'Checks passed, asked to tick {file}'],
};
const SB_SUMMARY_RE = Object.fromEntries(
  Object.entries(SB_SUMMARY_TEMPLATES).map(([kind, list]) => [
    kind,
    list.map((tpl) => {
      const names = [];
      const src = tpl.split(/(\{[a-z]+\})/).map((part) => {
        const m = /^\{([a-z]+)\}$/.exec(part);
        if (!m) return sbReEscape(part);
        names.push(m[1]);
        return '(.+?)';
      }).join('');
      return { tpl, names, re: new RegExp(`^${src}$`) };
    }),
  ])
);

/** `{ tpl, values }` of a summary, or null when it matches no template (clipped, or another version). */
export function sbSummaryParse(entry) {
  const summary = typeof entry?.summary === 'string' ? entry.summary.trim() : '';
  for (const { tpl, names, re } of SB_SUMMARY_RE[entry?.kind] || []) {
    const m = re.exec(summary);
    if (!m) continue;
    const values = {};
    names.forEach((n, i) => {
      values[n] = m[i + 1];
    });
    return { tpl, values };
  }
  return null;
}

/** The last path segment: `a/b/detector_gui.py` → `detector_gui.py`. */
export function sbPathBase(path) {
  const s = String(path || '');
  const parts = s.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : s;
}

/**
 * A file list as the engine writes it (`a、b 等 3 个文件` / `a, b and 1 more`) → parts: each
 * file shows its base name and keeps the full path for the hover title.
 */
function sbFileListParts(text) {
  const s = String(text || '');
  const zhMore = /^(.*?)( 等 \d+ 个文件)$/.exec(s);
  const enMore = /^(.*?)( and \d+ more)$/.exec(s);
  const head = zhMore ? zhMore[1] : enMore ? enMore[1] : s;
  const tail = zhMore ? zhMore[2] : enMore ? enMore[2] : '';
  const sep = head.includes('、') ? '、' : ', ';
  const out = [];
  head.split(sep).forEach((f, i) => {
    if (i) out.push({ type: 'text', text: sep });
    out.push({ type: 'file', text: sbPathBase(f), title: f });
  });
  if (tail) out.push({ type: 'text', text: tail });
  return out;
}

/**
 * A template (`…{cmd}…{file}…`) filled into display parts: commands and runners become
 * monospace chips (`code`), files show their base name (`file`, full path in `title`).
 * A placeholder without a value becomes empty text.
 * @returns {{ type: 'text'|'code'|'file', text: string, title?: string }[]}
 */
export function sbFillParts(template, values = {}) {
  const out = [];
  for (const part of String(template || '').split(/(\{[a-z]+\})/)) {
    const m = /^\{([a-z]+)\}$/.exec(part);
    if (!m) {
      if (part) out.push({ type: 'text', text: part });
      continue;
    }
    const v = values[m[1]];
    if (v === undefined || v === null || v === '') {
      // No value: drop the space it leaves behind (`重试  →`).
      const prev = out[out.length - 1];
      if (prev && prev.type === 'text') prev.text = prev.text.replace(/ $/, '');
      continue;
    }
    if (m[1] === 'cmd' || m[1] === 'runner') out.push({ type: 'code', text: String(v), title: String(v) });
    else if (m[1] === 'files') out.push(...sbFileListParts(v));
    else if (m[1] === 'file') out.push({ type: 'file', text: sbPathBase(v), title: String(v) });
    else out.push({ type: 'text', text: String(v) });
  }
  return out;
}

/** A summary as display parts (files by base name, commands as chips); plain text when it matches no template. */
export function sbSummaryParts(entry) {
  const parsed = sbSummaryParse(entry);
  if (parsed) return sbFillParts(parsed.tpl, parsed.values);
  const summary = typeof entry?.summary === 'string' ? entry.summary.trim() : '';
  return summary ? [{ type: 'text', text: summary }] : [];
}

/** The subject (layer 1) as display parts: file names with their full path on hover. */
export function sbSubjectParts(entry) {
  const parsed = sbSummaryParse(entry);
  if (parsed) {
    const v = parsed.values;
    if (entry.kind === 'stale' || entry.kind === 'gap') return sbFillParts('{files}', v);
    if (entry.kind === 'conflict' || entry.kind === 'recon') return sbFillParts('{file}', v);
    return [{ type: 'text', text: v.runner || '' }];
  }
  const subject = sbReminderSubject(entry);
  return subject ? [{ type: 'text', text: subject }] : [];
}

/**
 * Layer 2 and the hint of an open problem (user 2026-12-04, wording table in the 0.2.1 spec).
 * - waiting: `{ sentence, cmd, hint }`: the sentence after 「◷ 在等模型」; stale puts its command
 *   on a line of its own (`cmd`);
 * - handed: `{ lead, ask, hint }`: bold "what happened →", then what to do.
 * Each text is a list of display parts. `where` is `log` or `inbox` (shorter hint).
 */
export function sbReminderWording(t, entry, { status = sbReminderStatus(entry), where = 'log' } = {}) {
  const kind = SB_REMIND_KINDS.includes(entry?.kind) ? entry.kind : '';
  if (!kind) return null;
  const v = { ...(sbSummaryParse(entry)?.values || {}) };
  if (!v.other) v.other = t('remind.otherSession');
  const bare = kind === 'stale' && !v.cmd;
  const k = bare ? 'staleBare' : kind;
  const n = Number.isInteger(entry?.attempt) && entry.attempt > 0 ? entry.attempt : 1;
  const when = t(`remind.when.${k}`);
  if (status === 'handed') {
    return {
      lead: sbFillParts(t(`remind.lead.${kind}`, { n }), v),
      ask: sbFillParts(t(`remind.ask.${k}`), v),
      hint: sbFillParts(t(where === 'inbox' ? 'remind.hint.inbox' : 'remind.hint.handed', { when }), v),
    };
  }
  if (status === 'waiting') {
    return {
      sentence: sbFillParts(t(`remind.wait.${k}`), kind === 'stale' ? {} : v),
      cmd: kind === 'stale' && v.cmd ? v.cmd : '',
      hint: sbFillParts(t('remind.hint.waiting', { when }), v),
    };
  }
  return null;
}

/**
 * The grey tag of a problem in the "已处理" group: `✓ 你已确认 · 18:02`,
 * `↩ 你已在会话里回应 · 17:49` (U+FE0E keeps ↩ a text glyph), `○ 模型未回应`
 * (response none, user 2026-12-04), else `✓ 已处理`.
 * @returns {{ icon: string, text: string, kind: 'acked'|'replied'|'none'|'handled' }}
 */
export function sbReminderDoneTag(t, entry, now = Date.now()) {
  const time = sbFormatClock(entry?.respondedAt || entry?.at, now);
  if (entry?.response === 'acknowledged') return { icon: '✓', text: t('remind.tag.acked', { time }), kind: 'acked' };
  if (entry?.response === 'replied') return { icon: '↩︎', text: t('remind.tag.replied', { time }), kind: 'replied' };
  if (entry?.response === 'none') return { icon: '○', text: t('remind.response.none'), kind: 'none' };
  return { icon: '✓', text: t('remind.tag.handled'), kind: 'handled' };
}

/** Plain text of display parts (titles, the session row's reminder line). */
export function sbPartsText(parts) {
  return (parts || []).map((p) => p.text).join('');
}

/**
 * Board status of one problem (user 2026-12-03): only three wordings.
 * - `handed`: reminded up to the limit with no response, now the user's ("转给你了");
 * - `waiting`: reminded, no answer yet;
 * - `handled`: answered, or it no longer holds (a response came in, the reminder lapsed);
 * - `acked` (0.2.1): the user pressed 知道了. Counted with `handled` (`sbReminderDone`).
 */
export function sbReminderStatus(entry) {
  if (entry?.response === 'escalated') return 'handed';
  if (entry?.response === 'acknowledged') return 'acked';
  // The user wrote to the session: answered, grey (user 2026-12-04).
  if (entry?.response === 'replied') return 'handled';
  if (entry?.response === 'pending' || !entry?.response) return entry?.delivery === 'expired' ? 'handled' : 'waiting';
  return 'handled';
}

/** Reminder times `10:50 / 11:20 / 13:30`; a date goes in front only when the day changes and it is not today. */
export function sbReminderTimes(entries, now = Date.now()) {
  const out = [];
  let lastDay = '';
  const today = new Date(now).toDateString();
  for (const e of entries) {
    const ms = toMs(e.at);
    if (!ms) continue;
    const d = new Date(ms);
    const day = d.toDateString();
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    out.push(day !== lastDay && day !== today ? `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}` : hm);
    lastDay = day;
  }
  return out.join(' / ');
}

/**
 * The reminder log as one row per problem (user 2026-12-03): entries of the same cause in the
 * same session (the engine's `causeId`, i.e. session + kind + the key it uses to tell "the same
 * problem"; older entries without one fall back to session + kind + summary) fold into one
 * group, oldest first inside it. A cause that was answered or handed over and later comes back
 * starts a new group. Groups are newest first; `forYou` / `waiting` count groups.
 */
export function sbReminderGroups(project) {
  const asc = sbReminderLog(project).entries.slice().reverse();
  const open = new Map();
  const groups = [];
  for (const e of asc) {
    const key = `${e.sessionId || ''}\u0000${typeof e.causeId === 'string' && e.causeId ? e.causeId : `${e.kind || ''}\u0000${e.summary || ''}`}`;
    let g = open.get(key);
    if (!g || g.closed) {
      g = { key: `${key}@${e.at}`, entries: [], closed: false };
      open.set(key, g);
      groups.push(g);
    }
    g.entries.push(e);
    g.closed = sbReminderStatus(e) !== 'waiting';
  }
  const out = groups.map((g) => {
    const latest = g.entries[g.entries.length - 1];
    const attempt = Number.isInteger(latest.attempt) ? latest.attempt : 0;
    return {
      key: g.key,
      entries: g.entries,
      latest,
      sessionId: latest.sessionId || '',
      kind: latest.kind,
      subject: sbReminderSubject(latest),
      status: sbReminderStatus(latest),
      count: Math.max(g.entries.length, attempt),
      at: latest.at,
    };
  });
  // 0.2.1 (user 2026-12-04): for you → waiting for the model → done; newest first in each.
  out.sort((a, b) => (SB_STATUS_ORDER[a.status] - SB_STATUS_ORDER[b.status]) || (toMs(b.at) - toMs(a.at)));
  return {
    groups: out,
    forYou: out.filter((g) => g.status === 'handed').length,
    waiting: out.filter((g) => g.status === 'waiting').length,
    done: out.filter((g) => sbReminderDone(g.status)).length,
  };
}

const SB_STATUS_ORDER = { handed: 0, waiting: 1, handled: 2, acked: 2 };

/**
 * 0.2.3 「查看输出」 in the reminder log (user 2026-12-06): the check one reminder is about —
 * the entry's own `evidenceId`, only when it is the group's session (the output is read with
 * that session id). '' for older entries and kinds without a command: no button.
 */
export function sbReminderOutputId(entry, sessionId) {
  const id = entry && typeof entry.evidenceId === 'string' ? entry.evidenceId : '';
  if (!/^e[0-9a-f]{16}$/.test(id)) return '';
  if (!sessionId || entry.sessionId !== sessionId) return '';
  return id;
}

/** Key of the i-th reminder of a group, for the one output panel the reminder log keeps open. */
export function sbReminderOutputKey(groupKey, i) {
  return `${groupKey}\u0001${i}`;
}

/**
 * The open output panel after an action: `{ toggle: key }` opens it (closing any other: one
 * at a time in the whole log) or closes it again; `{ closeGroup: groupKey }` (that problem was
 * folded) closes a panel of that group. '' = none open.
 */
export function sbReminderOutputNext(current, action) {
  const cur = typeof current === 'string' ? current : '';
  if (action && typeof action.toggle === 'string') return cur === action.toggle ? '' : action.toggle;
  if (action && typeof action.closeGroup === 'string') return cur.startsWith(`${action.closeGroup}\u0001`) ? '' : cur;
  return cur;
}

/**
 * The reminder log's rows in display order (§4.2.1): `{ type: 'row', g }`, the come-back split
 * lines `{ type: 'div', mode: 'away' | 'earlier' }` and the `{ type: 'done' }` heading.
 * Without `away`: 要你看 → 在等模型 → 「已处理 N」 → done (the order of `log.groups`).
 * With `away` (the come-back banner shows; user 2026-12-04): the open ones split once by time —
 * newer than `untilMs` on top without a line, then 「你离开后」, then 「更早」 — each part
 * 要你看 before 在等模型, newest first; an empty part gets no line. The done ones follow unsplit.
 */
export function sbReminderLayout(groups, away) {
  const out = [];
  const open = groups.filter((g) => !sbReminderDone(g.status));
  const done = groups.filter((g) => sbReminderDone(g.status));
  if (away && away.sinceMs) {
    const part = (g) => {
      const at = toMs(g.at);
      return at > away.untilMs ? 'after' : at >= away.sinceMs ? 'away' : 'earlier';
    };
    for (const mode of ['after', 'away', 'earlier']) {
      const rows = open.filter((g) => part(g) === mode);
      if (!rows.length) continue;
      if (mode !== 'after') out.push({ type: 'div', mode });
      for (const g of rows) out.push({ type: 'row', g });
    }
  } else {
    for (const g of open) out.push({ type: 'row', g });
  }
  if (done.length) out.push({ type: 'done' });
  for (const g of done) out.push({ type: 'row', g });
  return out;
}

/** Whether a problem sits in the "已处理 N" group at the bottom of the log. */
export function sbReminderDone(status) {
  return status === 'handled' || status === 'acked';
}

/** Whether 知道了 is offered for a problem: still open (for you or waiting), and the Host knows its cause. */
export function sbCanAcknowledge(entry) {
  const s = sbReminderStatus(entry);
  return (s === 'handed' || s === 'waiting') && typeof entry?.causeId === 'string' && /^c[0-9a-f]{16}$/.test(entry.causeId);
}

/**
 * "Edit in this session" on a checklist item (§2.12.4, user 2026-12-02): only while the
 * sidebar is mounted on a session of this very project, and only when the Host hands this
 * tab the session's composer (`inputActions` of the `sidebar.right.pane.tab` slot) with the
 * two methods used: `captureInsertion()` and `insertText(text, span)`. Slate never sends.
 * @param {{ currentSessionId?: string, sessionProjectId?: string, projectId?: string, inputActions?: object }} o
 */
export function sbCanEditHere({ currentSessionId, sessionProjectId, projectId, inputActions } = {}) {
  if (!currentSessionId || !projectId || sessionProjectId !== projectId) return false;
  return Boolean(inputActions && typeof inputActions.captureInsertion === 'function' && typeof inputActions.insertText === 'function');
}

/** The text put into the composer: `关于 <file> 里这一项：「<item>」——` (the user finishes it). */
export function sbEditHereText(t, file, text) {
  return t('checklist.editHere.text', { file: String(file || ''), text: String(text || '').trim() });
}

/**
 * Put `text` into the session's composer at the caret, without sending. Returns true when the
 * Host took it (false: the draft is being submitted, changed in between, or the call threw).
 */
export function sbInsertIntoComposer(inputActions, text) {
  try {
    const span = inputActions.captureInsertion();
    return inputActions.insertText(text, span) === true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------ 0.2.x: project mode, rules & learning */

export const SB_WRONG_REASONS = ['not-code', 'is-check', 'expected-fail', 'not-same', 'wrong-mode', 'other'];

const SB_WRONG_REASON_KEY = {
  'not-code': 'remind.wrong.reason.notCode',
  'is-check': 'remind.wrong.reason.isCheck',
  'expected-fail': 'remind.wrong.reason.expectedFail',
  'not-same': 'remind.wrong.reason.notSame',
  'wrong-mode': 'remind.wrong.reason.wrongMode',
  other: 'remind.wrong.reason.other',
};

export function sbWrongReasonKey(reason) {
  return SB_WRONG_REASON_KEY[reason] || 'remind.wrong.reason.other';
}

/**
 * Project working mode metadata (FR-33): normalizes `mode`, `detectedMode` and `effectiveMode`
 * from a snapshot project object so the sidebar mode pill and inline picker stay consistent.
 */
export function sbProjectModeInfo(project) {
  const rawMode = project?.mode;
  const mode = rawMode === 'code' || rawMode === 'general' || rawMode === 'auto' ? rawMode : 'auto';
  const detectedMode = project?.detectedMode === 'general' ? 'general' : 'code';
  const effectiveMode =
    project?.effectiveMode === 'general' || project?.effectiveMode === 'code'
      ? project.effectiveMode
      : mode === 'auto'
        ? detectedMode
        : mode;
  return {
    mode,
    detectedMode,
    effectiveMode,
    isAuto: mode === 'auto',
    isGeneral: effectiveMode === 'general',
    hasModeData: Boolean(project && (project.mode || project.effectiveMode || project.detectedMode)),
  };
}

/**
 * Compact token count formatting (FR-38): `850`, `1.5k`, `60k`, `412k`, `2M`.
 * Tokens only — never currency.
 */
export function sbFormatTokenCount(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num < 1000) return String(Math.round(num));
  if (num < 1_000_000) {
    if (num >= 999_500) return '1M';
    if (num >= 10_000 || num % 1000 === 0) return `${Math.round(num / 1000)}k`;
    const k = Number((num / 1000).toFixed(1));
    return k >= 1000 ? '1M' : `${k}k`;
  }
  const m = Number((num / 1_000_000).toFixed(1));
  return `${m}M`;
}

/**
 * Whether "This is wrong" feedback is offered on a reminder log entry (FR-36):
 * available for both active and handled rows as long as the entry carries a `causeId`.
 */
export function sbCanReportWrong(entry) {
  return Boolean(entry && typeof entry.causeId === 'string' && entry.causeId.trim().length > 0);
}

/**
 * Extract structured `{ files, file, cmd, runner }` params for `getQuickRules` from a reminder
 * entry (prefers `entry.params`, falls back to parsed summary placeholders).
 */
export function sbWrongQuickParams(entry) {
  const out = {};
  const parsed = sbSummaryParse(entry)?.values || {};
  const src = entry?.params && typeof entry.params === 'object' ? entry.params : {};
  if (Array.isArray(src.files) && src.files.length) out.files = src.files;
  else if (typeof src.files === 'string' && src.files.trim()) out.files = src.files.trim();
  else if (typeof parsed.files === 'string' && parsed.files.trim()) out.files = parsed.files.trim();
  if (typeof src.file === 'string' && src.file.trim()) out.file = src.file.trim();
  else if (typeof parsed.file === 'string' && parsed.file.trim()) out.file = parsed.file.trim();
  if (typeof src.cmd === 'string' && src.cmd.trim()) out.cmd = src.cmd.trim();
  else if (typeof parsed.cmd === 'string' && parsed.cmd.trim()) out.cmd = parsed.cmd.trim();
  if (typeof src.runner === 'string' && src.runner.trim()) out.runner = src.runner.trim();
  else if (typeof parsed.runner === 'string' && parsed.runner.trim()) out.runner = parsed.runner.trim();
  return out;
}

function sbFormatCommandMatch(match) {
  if (!match || typeof match !== 'object') return '';
  const parts = [];
  if (typeof match.exe === 'string' && match.exe) parts.push(match.exe);
  if (Array.isArray(match.args) && match.args.length) parts.push(...match.args.map(String));
  if (typeof match.script === 'string' && match.script) parts.push(match.script);
  if (typeof match.path === 'string' && match.path) parts.push(match.path);
  return parts.join(' ').trim();
}

/**
 * Concise localized one-line summary of any declarative rule (FR-35 / FR-38).
 */
export function sbRuleSummaryText(rule, t) {
  if (!rule || typeof rule !== 'object') return '';
  const tr = typeof t === 'function' ? t : (k) => k;
  const type = rule.type;
  const match = rule.match && typeof rule.match === 'object' ? rule.match : {};
  const effect = rule.effect && typeof rule.effect === 'object' ? rule.effect : {};
  if (type === 'pathClass') {
    const glob = Array.isArray(match.glob) ? match.glob.join(', ') : '';
    if (effect.class === 'ignore' || effect.class === 'doc' || effect.class === 'code') {
      return tr(`project.rules.type.pathClass.${effect.class}`, { glob });
    }
    const cls = String(effect.class || '');
    return tr('project.rules.type.pathClass', { glob, cls });
  }
  if (type === 'verifyCommand') {
    const cmd = sbFormatCommandMatch(match);
    if (effect.tier === 'A' || effect.tier === 'B' || effect.tier === 'none') {
      return tr(`project.rules.type.verifyCommand.${effect.tier}`, { cmd });
    }
    const tier = String(effect.tier || '');
    return tr('project.rules.type.verifyCommand', { cmd, tier });
  }
  if (type === 'probeCommand') {
    return tr('project.rules.type.probeCommand', { cmd: sbFormatCommandMatch(match) });
  }
  if (type === 'runnerCoverage') {
    const runner = typeof match.runner === 'string' ? match.runner : '';
    const covers = Array.isArray(effect.covers) ? effect.covers.join(', ') : '';
    return tr('project.rules.type.runnerCoverage', { runner, covers });
  }
  if (type === 'fileDependency') {
    const from = Array.isArray(match.from) ? match.from.join(', ') : '';
    const readBy = Array.isArray(effect.readBy) ? effect.readBy.join(', ') : '';
    return tr('project.rules.type.fileDependency', { from, readBy });
  }
  if (type === 'projectMode') {
    if (effect.mode === 'general' || effect.mode === 'code') {
      return tr(`project.rules.type.projectMode.${effect.mode}`);
    }
    const mode = effect.mode === 'general' ? tr('project.mode.general') : tr('project.mode.code');
    return tr('project.rules.type.projectMode', { mode });
  }
  return String(rule.label || rule.note || rule.id || '');
}

// Turn a glob list into a plain, wildcard-free target phrase for humans (v2 learn UI).
// Examples:
// - `['tmp/**']` -> zh: `tmp 文件夹`, en: `the tmp folder`
// - `['**/*.dat']` -> zh: `.dat 文件`, en: `.dat files`
// - `['tmp/*.ps1']` -> zh: `tmp 里的 .ps1 文件`, en: `.ps1 files in tmp`
export function sbHumanGlobTarget(globs, t) {
  const tr = typeof t === 'function' ? t : (k) => k;
  const list = Array.isArray(globs) ? globs.map((g) => String(g || '').trim()).filter(Boolean) : [];
  if (!list.length) return tr('settings.learn.target.files');
  const formatOne = (raw) => {
    const g = raw.replace(/^\.\//, '');
    if (g.endsWith('/**') && !g.slice(0, -3).includes('*')) {
      return tr('settings.learn.target.folder', { name: g.slice(0, -3) });
    }
    if (g.endsWith('/*') && !g.slice(0, -2).includes('*')) {
      return tr('settings.learn.target.folder', { name: g.slice(0, -2) });
    }
    const extOnly = g.match(/^(?:\*\*\/)?\*(\.[A-Za-z0-9_-]+)$/);
    if (extOnly) {
      return tr('settings.learn.target.ext', { ext: extOnly[1] });
    }
    const dirExt = g.match(/^([^*?{}]+)\/\*(\.[A-Za-z0-9_-]+)$/);
    if (dirExt) {
      return tr('settings.learn.target.dirExt', { dir: dirExt[1], ext: dirExt[2] });
    }
    return g.replace(/\/\*\*$/, '').replace(/\/\*$/, '');
  };
  return list.map(formatOne).join(tr('settings.typesJoin'));
}

/**
 * Compact technical expression for the collapsible "Technical details" panel.
 */
export function sbRuleTechDetail(rule) {
  if (!rule || typeof rule !== 'object') return '';
  const type = rule.type || '';
  const match = rule.match && typeof rule.match === 'object' ? rule.match : {};
  const effect = rule.effect && typeof rule.effect === 'object' ? rule.effect : {};
  if (type === 'pathClass') {
    const globs = Array.isArray(match.glob) ? match.glob.join(', ') : '';
    return `pathClass(${globs}) → ${effect.class || ''}`;
  }
  if (type === 'verifyCommand') {
    return `verifyCommand(${sbFormatCommandMatch(match)}) → ${effect.tier || ''}`;
  }
  if (type === 'probeCommand') {
    return `probeCommand(${sbFormatCommandMatch(match)}) → probe`;
  }
  if (type === 'runnerCoverage') {
    const covers = Array.isArray(effect.covers) ? effect.covers.join(', ') : '';
    return `runnerCoverage(${match.runner || ''}) → ${covers}`;
  }
  if (type === 'fileDependency') {
    const from = Array.isArray(match.from) ? match.from.join(', ') : '';
    const readBy = Array.isArray(effect.readBy) ? effect.readBy.join(', ') : '';
    return `fileDependency(${from}) → ${readBy}`;
  }
  if (type === 'projectMode') {
    return `projectMode → ${effect.mode || ''}`;
  }
  return String(rule.id || '');
}

/**
 * v2 plain-language headline for "What Slate learned" (zero jargon, no raw glob wildcards).
 * Incorporates project scope ("in <project>" / "in any project") directly into the sentence.
 */
export function sbLearnPlainText(item, t) {
  if (!item || typeof item !== 'object') return '';
  const tr = typeof t === 'function' ? t : (k) => k;
  const rule = item.rule && typeof item.rule === 'object' ? item.rule : item;
  const isGlobal = item.scope === 'global' || rule.scope === 'global';
  const scopeName = isGlobal
    ? ''
    : (typeof item.projectName === 'string' && item.projectName.trim()
        ? item.projectName.trim()
        : (typeof item.projectId === 'string' && item.projectId.trim() ? item.projectId.trim() : tr('sidebar.project.unassigned')));
  const scopeKey = isGlobal ? 'global' : 'project';
  const type = rule.type;
  const match = rule.match && typeof rule.match === 'object' ? rule.match : {};
  const effect = rule.effect && typeof rule.effect === 'object' ? rule.effect : {};

  if (type === 'pathClass') {
    const target = sbHumanGlobTarget(match.glob, tr);
    const cls = effect.class === 'ignore' || effect.class === 'doc' || effect.class === 'code' ? effect.class : 'ignore';
    return tr(`settings.learn.plain.pathClass.${cls}.${scopeKey}`, { scope: scopeName, target });
  }
  if (type === 'verifyCommand') {
    const cmd = sbFormatCommandMatch(match);
    const tier = effect.tier === 'A' || effect.tier === 'B' || effect.tier === 'none' ? effect.tier : 'none';
    return tr(`settings.learn.plain.verifyCommand.${tier}.${scopeKey}`, { scope: scopeName, cmd });
  }
  if (type === 'probeCommand') {
    const cmd = sbFormatCommandMatch(match);
    return tr(`settings.learn.plain.probeCommand.${scopeKey}`, { scope: scopeName, cmd });
  }
  if (type === 'runnerCoverage') {
    const runner = typeof match.runner === 'string' ? match.runner : '';
    const target = sbHumanGlobTarget(effect.covers, tr);
    return tr(`settings.learn.plain.runnerCoverage.${scopeKey}`, { scope: scopeName, runner, target });
  }
  if (type === 'fileDependency') {
    const target = sbHumanGlobTarget(match.from, tr);
    const readBy = Array.isArray(effect.readBy) ? effect.readBy.join(', ') : '';
    return tr(`settings.learn.plain.fileDependency.${scopeKey}`, { scope: scopeName, target, readBy });
  }
  if (type === 'projectMode') {
    const mode = effect.mode === 'general' ? 'general' : 'code';
    return tr(`settings.learn.plain.projectMode.${mode}`, { scope: scopeName });
  }
  return sbRuleSummaryText(rule, tr);
}
