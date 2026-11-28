// Test-only helper (never shipped): an authenticated route that forwards to the Host's
// typertGateway so the e2e scripts can register workspaces, create / prompt / cancel /
// archive sessions and read pending approvals the same way the browser does.
// It registers no tools, no prompt sections and no UI, so it does not change what the
// model sees (AC-01 compares profiles that both carry it).
export const name = 'dsh-slate-e2e-helper';
export const inject = [];

const folds = [];

export function apply(ctx) {
  // Joint tests (T2): keep the last Strata fold-landed payloads to grep Slate's storage
  // and snapshot for the summary text.
  try {
    ctx.on?.('strata/fold-landed', (p) => {
      folds.push({ at: Date.now(), sessionId: p?.sessionId, foldId: p?.foldId, tier: p?.tier, topic: p?.topic, summary: typeof p?.summary === 'string' ? p.summary : '' });
      if (folds.length > 20) folds.shift();
    });
  } catch {}
  ctx.inject(['connection'], (c) => {
    const get = (n) => {
      try {
        return c.get?.(n);
      } catch {
        return undefined;
      }
    };
    c.effect(
      () =>
        c.connection.fetch.register({
          path: '/api/slate-e2e/rpc',
          methods: ['POST'],
          requestBody: 'buffered',
          async fetch(request) {
            try {
              const body = await request.json();
              const gw = get('typertGateway');
              const peer = get('connection')?.browserPeer;
              if (body.op === 'invoke') {
                const value = await gw.invoke({
                  namespace: body.namespace,
                  method: body.method,
                  args: body.args || {},
                  signal: AbortSignal.timeout(body.timeoutMs || 20000),
                  ...(peer && typeof peer === 'object' ? { peer } : {}),
                });
                return Response.json({ ok: true, value });
              }
              if (body.op === 'folds') return Response.json({ ok: true, value: folds });
              if (body.op === 'pending') return Response.json({ ok: true, value: gw?.getPendingRemoteEvents?.() ?? null });
              if (body.op === 'workspaces') {
                const list = get('workspaceRegistry')?.list?.() || [];
                return Response.json({ ok: true, value: list.map((w) => ({ id: w.id, path: w.path ?? w.workspacePath, sessionIds: w.sessionIds })) });
              }
              if (body.op === 'events') {
                // Debugging aid: the last event types of a live session (no payload text).
                const s = get('sessions')?.get?.(body.sessionId);
                const list = Array.isArray(s?.events) ? s.events : typeof s?.events?.toArray === 'function' ? s.events.toArray() : [];
                return Response.json({ ok: true, value: list.slice(-(body.last || 60)).map((e) => ({ seq: e?.seq, type: e?.type, reason: e?.data?.reason?.kind, name: e?.data?.name, id: e?.data?.id, outcome: e?.data?.outcome })) });
              }
              if (body.op === 'home') {
                const os = await import('node:os');
                return Response.json({ ok: true, value: { homedir: os.homedir(), HOME: process.env.HOME || null } });
              }
              if (body.op === 'live') {
                const s = get('sessions')?.get?.(body.sessionId);
                return Response.json({ ok: true, value: s ? { id: s.id, cwd: s.header?.cwd || null } : null });
              }
              return Response.json({ ok: false, error: 'unknown op' });
            } catch (error) {
              return Response.json({ ok: false, error: String(error?.message || error) });
            }
          },
        }),
      'slate-e2e-helper route'
    );
  });
}
