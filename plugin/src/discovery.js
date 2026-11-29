/**
 * Session discovery primitives moved out of the retired `bootstrap.js`
 * (`collectWorkspaceSessions`): the `session/list` call and the
 * blank / `origin === 'subagent'` / archived filters. M2 builds the multi-source
 * enumeration (SPEC §2.5) on top of these.
 */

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
      : (Array.isArray(listed?.items) ? listed.items : []);
    for (const item of items) {
      const sid = item?.sessionId || item?.id;
      if (typeof sid === 'string' && sid) {
        listMap.set(sid, item);
      }
    }
  } catch {
    // session/list unavailable: callers fall back to other sources.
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
