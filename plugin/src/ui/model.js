// DSH-Slate sidebar view model (SPEC §4.2–§4.7). Pure functions only: no DOM, no React,
// no host access. Imported by unit tests as ESM and concatenated into lib/client.js by
// scripts/build.mjs (ESM syntax stripped). Every top-level name starts with `sb` or `SB_`
// so it cannot collide with other concatenated client sources.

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
 * Shorten a shell command for one-line display (§4.3 `compactCommandTitle(cmd, 48)`):
 * collapse whitespace, drop a leading `cd … &&`, then cut at `max` with an ellipsis.
 */
export function sbCompactCommand(cmd, max = 48) {
  let s = String(cmd ?? '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^cd\s+\S+\s*&&\s*/, '');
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

/**
 * Context level (§4.6): only for other sessions, only when enabled and Strata exists,
 * hidden below 0.65. Returns null (render nothing) or `{ pct, tone }`.
 */
export function sbRatio(session, { currentSessionId, settings, capabilities } = {}) {
  if (!session || session.id === currentSessionId) return null;
  if (settings && settings.showContextLevel === false) return null;
  if (capabilities && capabilities.strata === false) return null;
  const r = session.ratio;
  if (typeof r !== 'number' || !Number.isFinite(r) || r < 0.65) return null;
  const at = typeof session.ratioAt === 'string' && session.ratioAt ? session.ratioAt : null;
  return { pct: Math.round(r * 100), tone: r >= 0.75 ? 'error' : 'warning', at };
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

/**
 * "This project" view (§4.2): resolves the project of the session the sidebar is mounted
 * in, then splits its sessions into attention (priority order) and the rest
 * (running → done → idle, newest first). No session appears in both lists.
 */
export function sbCurrentView(snapshot, currentSessionId, fallbackProjectId = '') {
  const sessions = sbSessions(snapshot);
  const projects = sbProjectsById(snapshot);
  const mine = sessions.find((s) => s.id === currentSessionId) || null;
  // A blank draft is not in the snapshot (§2.5.3); the Host resolves its project
  // through `resolveProject` and keeps that project listed.
  const projectId = mine?.projectId || (typeof fallbackProjectId === 'string' ? fallbackProjectId : '');
  const project = projectId ? projects.get(projectId) || null : null;
  if (!projectId) return { projectId: '', project: null, unassigned: false, attention: [], rest: [] };
  const inProject = sessions.filter((s) => s.projectId === projectId);
  const attention = inProject.filter((s) => sbIsAttention(s.state)).sort(byRankThenActivity);
  const rest = inProject.filter((s) => !sbIsAttention(s.state)).sort(byRankThenActivity);
  const unassigned = project?.kind === SB_UNASSIGNED_KIND || projectId === SB_UNASSIGNED_KIND;
  return { projectId, project, unassigned, attention, rest };
}

/** "All" view (§4.2): attention / running / recently done; idle never appears. */
export function sbAllView(snapshot) {
  const sessions = sbSessions(snapshot);
  const attention = sessions.filter((s) => sbIsAttention(s.state)).sort(byRankThenActivity);
  const running = sessions.filter((s) => s.state === 'running').sort(sbByActivityDesc);
  const done = sessions.filter((s) => s.state === 'done').sort(sbByActivityDesc);
  return { attention, running, done };
}

/** "Fix in new session" (§4.4): failing / error, live origin, host can dispatch. */
export function sbCanFix(session, { protocol, capabilities } = {}) {
  if (!session || (session.state !== 'failing' && session.state !== 'error')) return false;
  if (!SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase())) return false;
  return capabilities?.dispatch === true;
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

/** Project background (§4.2 #4): Phase 2 only, non-empty, setting on. */
export function sbBackground(project, { settings, capabilities } = {}) {
  const bg = project?.background;
  if (!bg || !capabilities?.mem0Context) return null;
  if (settings && settings.showProjectBackground === false) return null;
  const text = typeof bg === 'string' ? bg : typeof bg.text === 'string' ? bg.text : '';
  if (!text.trim()) return null;
  const items = Number.isFinite(bg.items) ? bg.items : Array.isArray(bg.items) ? bg.items.length : 1;
  return { text: text.length > 600 ? `${text.slice(0, 599)}…` : text, items };
}

/** Goal editor input → `{ text, criteria }` with SPEC limits (≤120 chars, ≤10 criteria). */
export function sbNormalizeGoalInput(text, criteriaText) {
  const goal = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const criteria = String(criteriaText ?? '')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 10);
  return { text: goal, criteria };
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
