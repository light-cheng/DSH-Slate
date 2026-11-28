/**
 * Authenticated RPC (`POST api/dsh-slate/rpc`) and global snapshot SSE
 * (`GET api/dsh-slate/events`) routes (SPEC §5.1, §5.2).
 *
 * Both are registered through `ctx.connection.fetch.register`, so they sit behind the
 * Host's `/api` BrowserAuth, Host / Origin fence and `owner` peer check (401 otherwise).
 *
 * M1 skeleton: `getSnapshot` (placeholder empty snapshot until M2 supplies one),
 * `listLegacy`, `exportLegacy`. M2 adds the remaining §5.2 endpoints through
 * `extraEndpoints`. Every other endpoint, including all local-0.2 ones
 * (`getState`, `updateGoal`, `createTask`, …), returns `slate/unknown-endpoint`.
 */

import { exportLegacy, listLegacy } from './legacy.js';
import { DEFAULT_SETTINGS } from './settings.js';

export const RPC_PATH = '/api/dsh-slate/rpc';
export const SSE_PATH = '/api/dsh-slate/events';
export const SSE_KEEPALIVE_MS = 20000;

export function rpcSuccess(value) {
  return { ok: true, value };
}

export function rpcFailure(code, message) {
  return { ok: false, error: { code, message: String(message) } };
}

/**
 * Placeholder snapshot in the §5.3 shape with no projects or sessions.
 * @param {{ settings?: object }} [options]
 */
export function createEmptySnapshot(options = {}) {
  return {
    v: 3,
    revision: 0,
    reconciledAt: null,
    eventAt: null,
    settings: { ...DEFAULT_SETTINGS, ...(options.settings || {}) },
    capabilities: { strata: false, mem0Context: false, mem0Milestone: false, coldHistory: false, dispatch: false },
    projects: [],
    sessions: [],
  };
}

/**
 * @typedef {object} RpcDeps
 * @property {ReturnType<import('./store.js').createSlateStore>} store
 * @property {() => object} [getSnapshot] current snapshot (default: empty placeholder)
 * @property {(listener: (snapshot: object) => void) => () => void} [subscribe] snapshot push feed for SSE
 * @property {Record<string, (payload: object, meta: { request?: Request }) => Promise<unknown> | unknown>} [extraEndpoints]
 */

/**
 * Pure endpoint dispatcher.
 * @param {RpcDeps} deps
 */
export function createRpcDispatcher(deps) {
  const getSnapshot = typeof deps?.getSnapshot === 'function' ? deps.getSnapshot : () => createEmptySnapshot();
  const builtins = {
    getSnapshot: () => getSnapshot(),
    listLegacy: () => listLegacy(deps.store),
    exportLegacy: (payload) => exportLegacy(
      deps.store,
      typeof payload?.key === 'string' ? payload.key : '',
      typeof payload?.locale === 'string' ? payload.locale : 'zh'
    ),
  };
  const table = { ...builtins, ...(deps?.extraEndpoints || {}) };

  return async function handleRpc(endpoint, rawPayload, meta = {}) {
    const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload) ? rawPayload : {};
    const handler = Object.prototype.hasOwnProperty.call(table, endpoint) ? table[endpoint] : null;
    if (typeof handler !== 'function') {
      return rpcFailure('slate/unknown-endpoint', `Unknown RPC endpoint: ${endpoint}`);
    }
    try {
      return rpcSuccess(await handler(payload, meta));
    } catch (error) {
      const code = typeof error?.code === 'string' && error.code.startsWith('slate/') ? error.code : 'slate/internal';
      return rpcFailure(code, error?.message || String(error));
    }
  };
}

function encodeSnapshotEvent(encoder, snapshot) {
  return encoder.encode(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
}

/**
 * Register the RPC and SSE routes on a context that has `connection`.
 * @param {object} connCtx
 * @param {RpcDeps} deps
 */
export function registerRpc(connCtx, deps) {
  const dispatcher = createRpcDispatcher(deps);
  const getSnapshot = typeof deps?.getSnapshot === 'function' ? deps.getSnapshot : () => createEmptySnapshot();
  const subscribe = typeof deps?.subscribe === 'function' ? deps.subscribe : () => () => {};
  const noStore = { 'cache-control': 'no-store' };

  connCtx.effect(
    () =>
      connCtx.connection.fetch.register({
        path: RPC_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        async fetch(request) {
          let body;
          try {
            body = await request.json();
          } catch {
            return Response.json(rpcFailure('slate/bad-request', 'Invalid JSON request body'), { status: 400, headers: noStore });
          }
          const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
          if (!endpoint) {
            return Response.json(rpcFailure('slate/bad-request', 'Missing RPC endpoint'), { status: 400, headers: noStore });
          }
          const result = await dispatcher(endpoint, body.payload, { request });
          return Response.json(result, { status: 200, headers: noStore });
        },
      }),
    'dsh-slate: authenticated RPC route'
  );

  connCtx.effect(
    () =>
      connCtx.connection.fetch.register({
        path: SSE_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        async fetch(request) {
          const encoder = new TextEncoder();
          let cleanup = null;

          const stream = new ReadableStream({
            start(controller) {
              let closed = false;
              let lastRevision = null;

              const send = (snapshot) => {
                if (closed || !snapshot || typeof snapshot !== 'object') return;
                if (lastRevision !== null && snapshot.revision === lastRevision) return;
                lastRevision = snapshot.revision;
                try {
                  controller.enqueue(encodeSnapshotEvent(encoder, snapshot));
                } catch {
                  // Stream closed concurrently.
                }
              };

              try {
                send(getSnapshot());
              } catch {
                // Snapshot source failed; keepalive continues, client falls back to polling.
              }

              let unsubscribe = () => {};
              try {
                unsubscribe = subscribe(send) || (() => {});
              } catch {
                unsubscribe = () => {};
              }

              const heartbeat = setInterval(() => {
                if (closed) return;
                try {
                  controller.enqueue(encoder.encode(': keepalive\n\n'));
                } catch {
                  // Stream closed concurrently.
                }
              }, SSE_KEEPALIVE_MS);
              if (typeof heartbeat.unref === 'function') heartbeat.unref();

              cleanup = () => {
                if (closed) return;
                closed = true;
                clearInterval(heartbeat);
                try {
                  unsubscribe();
                } catch {
                  // Ignore unsubscribe errors.
                }
              };

              if (request.signal) {
                request.signal.addEventListener('abort', () => {
                  cleanup?.();
                  try {
                    controller.close();
                  } catch {
                    // Already closed.
                  }
                }, { once: true });
              }
            },
            cancel() {
              cleanup?.();
            },
          });

          return new Response(stream, {
            status: 200,
            headers: {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              connection: 'keep-alive',
            },
          });
        },
      }),
    'dsh-slate: authenticated SSE feed'
  );
}
