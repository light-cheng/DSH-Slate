/**
 * Session discovery primitives moved out of the retired `bootstrap.js`
 * (`collectWorkspaceSessions`): the `session/list` call and the
 * blank / `origin === 'subagent'` / archived filters. M2 builds the multi-source
 * enumeration (SPEC §2.5) on top of these.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { canonicalizeWorkspacePath } from './store.js';

export const SESSION_LIST_TIMEOUT_MS = 8000;

/**
 * The browser peer of the active connection, when the Host exposes one.
 * @param {object} ctx
 */
export function resolveBrowserPeer(ctx) {
  const peer = ctx.get?.('connection')?.browserPeer;
  return peer && typeof peer === 'object' ? peer : null;
}

/**
 * Compare two workspace paths after canonicalization (case-insensitive on Windows).
 * @param {string} a
 * @param {string} b
 */
export function pathsEqual(a, b) {
  const ca = canonicalizeWorkspacePath(a);
  const cb = canonicalizeWorkspacePath(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  if (process.platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(ca) || /^[a-zA-Z]:[\\/]/.test(cb)) {
    return ca.toLowerCase() === cb.toLowerCase();
  }
  return false;
}

/**
 * Archived session ids from `workspaceRegistry.archivedSessionIds` (empty when unavailable).
 * @param {object} ctx
 * @returns {Set<string>}
 */
export function archivedSessionIds(ctx) {
  const archivedRaw = ctx.get?.('workspaceRegistry')?.archivedSessionIds;
  return new Set(
    archivedRaw && typeof archivedRaw[Symbol.iterator] === 'function' ? [...archivedRaw] : []
  );
}

/**
 * Whether one session is archived, without copying the registry's set (the live track asks
 * this on every event).
 * @param {object} ctx
 * @param {string} sessionId
 */
export function isArchivedSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return false;
  try {
    const raw = ctx.get?.('workspaceRegistry')?.archivedSessionIds;
    if (!raw) return false;
    if (typeof raw.has === 'function') return Boolean(raw.has(sessionId));
    if (typeof raw[Symbol.iterator] === 'function') {
      for (const id of raw) if (id === sessionId) return true;
    }
  } catch {
    // an unreadable registry archives nothing
  }
  return false;
}

/**
 * Call `session/list` through `typertGateway` and index the items by session id.
 * Returns an empty Map when the gateway is not ready yet or the call fails.
 * @param {object} ctx
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<Map<string, object>>}
 */
export async function listHostSessions(ctx, options = {}) {
  const gateway = ctx.get?.('typertGateway');
  const listMap = new Map();
  if (!gateway || typeof gateway.invoke !== 'function') return listMap;
  const peer = resolveBrowserPeer(ctx);
  try {
    const listed = await gateway.invoke({
      namespace: 'session',
      method: 'list',
      args: { _request: {} },
      signal: AbortSignal.timeout(options.timeoutMs ?? SESSION_LIST_TIMEOUT_MS),
      ...(peer ? { peer } : {}),
    });
    const items = Array.isArray(listed)
      ? listed
      : (Array.isArray(listed?.items) ? listed.items : null);
    // An answer that carries no list is not an empty list.
    if (!items) throw new Error('session/list returned no list');
    for (const item of items) {
      const sid = item?.sessionId || item?.id;
      if (typeof sid === 'string' && sid) {
        listMap.set(sid, item);
      }
    }
  } catch (error) {
    // session/list unavailable: callers fall back to other sources. A missing gateway (above)
    // is not a failure; a call that throws or rejects is, for callers that want to retry.
    try {
      options.onFailure?.(error);
    } catch {
      // never throws into the caller
    }
  }
  return listMap;
}

/**
 * The retained filters: archived sessions, blank drafts and subagent sessions are hidden.
 * @param {string} sessionId
 * @param {object | undefined} summary `session/list` item, when known
 * @param {Set<string>} archived
 */
export function isListedSessionVisible(sessionId, summary, archived) {
  if (typeof sessionId !== 'string' || !sessionId) return false;
  if (archived?.has?.(sessionId)) return false;
  if (summary?.blank === true) return false;
  if (summary?.origin === 'subagent') return false;
  return true;
}

// ---------------------------------------------------------------------------
// M2: multi-source enumeration, projcache fast path, log location (SPEC §2.5)
// ---------------------------------------------------------------------------

export const PROJCACHE_MAX_BYTES = 1024 * 1024;
export const LOG_FILE_NAME = 'session.v4.jsonl.zstd';

/** The active DSH_HOME (same rule as the store). */
export function resolveDshHome(dshHome) {
  if (dshHome && String(dshHome).trim()) return String(dshHome).trim();
  if (process.env.DSH_HOME && process.env.DSH_HOME.trim()) return process.env.DSH_HOME.trim();
  return join(homedir(), '.dsh');
}

/** Registry workspace fields: the live objects expose getters, serialized ones carry `record`. */
export function workspacePathOf(ws) {
  const p = ws?.path ?? ws?.record?.path;
  return typeof p === 'string' ? p : '';
}
export function workspaceSessionIdsOf(ws) {
  const ids = ws?.sessionIds ?? ws?.record?.sessionIds;
  return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : [];
}
function workspaceUpdatedAtOf(ws) {
  const raw = ws?.updatedAt ?? ws?.record?.updatedAt;
  const t = typeof raw === 'number' ? raw : Date.parse(raw || '');
  return Number.isFinite(t) ? t : 0;
}

/** `workspaceRegistry.list()` (empty when unavailable). */
export function listWorkspaces(ctx) {
  try {
    const list = ctx.get?.('workspaceRegistry')?.list?.();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Session id → owning workspace. A session listed in several workspaces counts once,
 * for the workspace with the most recent activity (§2.7.3 rule 7).
 * @param {object} ctx
 * @returns {Map<string, { workspacePath: string, workspaceId: string }>}
 */
export function registrySessions(ctx) {
  const out = new Map();
  const seenAt = new Map();
  for (const ws of listWorkspaces(ctx)) {
    const wsPath = workspacePathOf(ws);
    const updated = workspaceUpdatedAtOf(ws);
    for (const id of workspaceSessionIdsOf(ws)) {
      if (out.has(id) && (seenAt.get(id) ?? 0) >= updated) continue;
      out.set(id, { workspacePath: wsPath, workspaceId: typeof ws?.id === 'string' ? ws.id : '' });
      seenAt.set(id, updated);
    }
  }
  return out;
}

/** Sessions currently held by this process's `sessions` service. */
export function liveSessions(ctx) {
  const svc = ctx.get?.('sessions');
  if (!svc) return [];
  const candidates = [];
  try {
    for (const method of ['list', 'values', 'all']) {
      if (typeof svc[method] === 'function') {
        const v = svc[method]();
        if (v && typeof v[Symbol.iterator] === 'function') {
          candidates.push(...v);
          break;
        }
      }
    }
    if (candidates.length === 0 && typeof svc[Symbol.iterator] === 'function') {
      for (const entry of svc) candidates.push(Array.isArray(entry) ? entry[1] : entry);
    }
  } catch {
    return [];
  }
  return candidates.filter((s) => s && typeof s.id === 'string');
}

/** The live session object for an id, when this process holds it. */
export function getLiveSession(ctx, id) {
  try {
    const s = ctx.get?.('sessions')?.get?.(id);
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}

/**
 * Read `$DSH_HOME/storages/session_projcache/sessions/<id>.json` (§2.5.2).
 * @returns {Promise<null | { fp: string, mtimeMs: number, size: number, cwd: string, title: string, todos: unknown, turnBoundary: object | null, turnOutline: object | null, maxSeq: number }>}
 */
export function projcachePath(dshHome, sessionId) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(sessionId || '')) || String(sessionId).startsWith('.')) return '';
  return join(resolveDshHome(dshHome), 'storages', 'session_projcache', 'sessions', `${sessionId}.json`);
}

export async function readProjcache(dshHome, sessionId) {
  const file = projcachePath(dshHome, sessionId);
  if (!file) return null;
  let st;
  try {
    st = await stat(file);
  } catch {
    return null;
  }
  if (!st.isFile() || st.size > PROJCACHE_MAX_BYTES) return null;
  let raw;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
  const rows = raw?.record?.rows && typeof raw.record.rows === 'object' ? raw.record.rows : {};
  let maxSeq = -1;
  for (const row of Object.values(rows)) if (typeof row?.seq === 'number' && row.seq > maxSeq) maxSeq = row.seq;
  const val = (k) => (rows[k] && typeof rows[k] === 'object' ? rows[k].val : undefined);
  return {
    fp: `${st.mtimeMs}:${st.size}`,
    mtimeMs: st.mtimeMs,
    size: st.size,
    cwd: typeof raw?.record?.identity?.cwd === 'string' ? raw.record.identity.cwd : '',
    title: typeof val('title') === 'string' ? val('title') : '',
    todos: val('todos'),
    turnBoundary: val('turnBoundary') && typeof val('turnBoundary') === 'object' ? val('turnBoundary') : null,
    turnOutline: val('turnOutline') && typeof val('turnOutline') === 'object' ? val('turnOutline') : null,
    maxSeq,
  };
}

/** A session log of any format version, compressed or not. */
const ANY_LOG_FILE = /^session\b.*\.jsonl(\.zstd)?$/;

/** `dev:ino` of a directory: tells the sessions root from an empty mount point in its place. */
async function directoryIdentity(dir) {
  const st = await stat(dir, { bigint: true });
  return `${st.dev}:${st.ino}`;
}

/** Whether a directory entry is a directory or a symlink to one; throws on a link that cannot be followed. */
async function leadsToDirectory(entry, path) {
  return entry.isDirectory() || (entry.isSymbolicLink() && (await stat(path)).isDirectory());
}

/**
 * Index of session logs under `$DSH_HOME/sessions/<escaped-cwd>/<id>/session.v4.jsonl.zstd`,
 * rebuilt at most every `ttlMs`.
 */
export function createLogLocator(dshHome, { ttlMs = 15000, now = Date.now } = {}) {
  let builtAt = 0;
  let map = new Map();
  let building = null;
  const root = join(resolveDshHome(dshHome), 'sessions');
  /** Identity of the root the first time a session was seen in it ('' until then). */
  let knownRoot = '';
  /** Every session whose directory was seen there by this process. */
  const seen = new Set();
  async function rebuild() {
    const next = new Map();
    let dirs = [];
    try {
      dirs = await readdir(root, { withFileTypes: true });
    } catch {
      dirs = [];
    }
    for (const dir of dirs) {
      if (!dir.isDirectory()) continue;
      let ids = [];
      try {
        ids = await readdir(join(root, dir.name), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of ids) if (ent.isDirectory()) next.set(ent.name, join(root, dir.name, ent.name, LOG_FILE_NAME));
    }
    if (!knownRoot && next.size > 0) knownRoot = await directoryIdentity(root).catch(() => '');
    for (const id of next.keys()) seen.add(id);
    map = next;
    builtAt = now();
  }

  /**
   * Which of `sessionIds` certainly have no log on disk, read now (not from the index).
   * Any doubt answers "none": the root is not the directory sessions were seen in earlier
   * (missing, not mounted, another volume), or a directory cannot be read. Symlinks in place
   * of a project or session directory are followed (the host's `session/list` does not).
   */
  async function withoutLog(sessionIds) {
    const wanted = new Set(sessionIds.filter((id) => projcachePath(dshHome, id)));
    if (!knownRoot || wanted.size === 0) return new Set();
    try {
      if ((await directoryIdentity(root)) !== knownRoot) return new Set();
      for (const dir of await readdir(root, { withFileTypes: true })) {
        const projectDir = join(root, dir.name);
        if (!(await leadsToDirectory(dir, projectDir))) continue;
        for (const ent of await readdir(projectDir, { withFileTypes: true })) {
          const sessionDir = join(projectDir, ent.name);
          if (!wanted.has(ent.name) || !(await leadsToDirectory(ent, sessionDir))) continue;
          const files = await readdir(sessionDir);
          if (files.some((name) => ANY_LOG_FILE.test(name))) wanted.delete(ent.name);
        }
      }
      // Still the same root after the walk: it was not unmounted halfway.
      return (await directoryIdentity(root)) === knownRoot ? wanted : new Set();
    } catch {
      return new Set();
    }
  }
  return {
    async locate(sessionId, { refresh = false } = {}) {
      if (refresh || now() - builtAt > ttlMs || (!map.has(sessionId) && now() - builtAt > 1000)) {
        building ||= rebuild().finally(() => { building = null; });
        await building;
      }
      return map.get(sessionId) || '';
    },
    async refresh() {
      building ||= rebuild().finally(() => { building = null; });
      await building;
    },
    withoutLog,
    /** `withoutLog`, for sessions whose directory was seen earlier: one never written is no answer. */
    deletedLogs: (sessionIds) => withoutLog(sessionIds.filter((id) => seen.has(id))),
    /** The sessions root is not the directory sessions were seen in earlier, or cannot be read. */
    async rootAway() {
      return Boolean(knownRoot) && (await directoryIdentity(root).catch(() => '')) !== knownRoot;
    },
    size: () => map.size,
  };
}

/** `(mtimeMs, size)` fingerprint of a file, or '' when missing. */
export async function fileFingerprint(file) {
  if (!file) return '';
  try {
    const st = await stat(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '';
  }
}
