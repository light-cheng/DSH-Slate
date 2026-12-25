// Test-only helper (never shipped): an authenticated route that forwards to the Host's
// typertGateway so the e2e scripts can register workspaces, create / prompt / cancel /
// archive sessions and read pending approvals the same way the browser does.
// It registers no tools, no prompt sections and no UI, so it does not change what the
// model sees (AC-01 compares profiles that both carry it).
export const name = 'dsh-slate-e2e-helper';
export const inject = [];

// With the fake model (E2E_ONLY_PORT) this process may reach that port and nothing else, so no
// plugin can probe a real local service. Refused connections are listed in E2E_GUARD_LOG.
if (process.env.E2E_ONLY_PORT) {
  const [{ default: net }, { appendFileSync }] = await Promise.all([import('node:net'), import('node:fs')]);
  const note = (line) => {
    try {
      appendFileSync(process.env.E2E_GUARD_LOG, `${line}\n`);
    } catch {}
  };
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guarded(...args) {
    const first = Array.isArray(args[0]) ? args[0] : args;
    const to = first[0] && typeof first[0] === 'object' ? first[0] : { port: first[0], host: first[1] };
    if (to.path || String(to.port) === process.env.E2E_ONLY_PORT) return connect.apply(this, args);
    note(`refused ${to.host || 'localhost'}:${to.port}`);
    process.nextTick(() => this.destroy(Object.assign(new Error('refused by the e2e guard'), { code: 'ECONNREFUSED' })));
    return this;
  };
  note('guard on');
}

const folds = [];
// T10: host event-loop delay, sampled every 10 ms for the whole life of the process.
let loopHistogram = null;
try {
  const { monitorEventLoopDelay } = await import('node:perf_hooks');
  loopHistogram = monitorEventLoopDelay({ resolution: 10 });
  loopHistogram.enable();
} catch {}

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
              if (body.op === 'loop') {
                if (!loopHistogram) return Response.json({ ok: false, error: 'no histogram' });
                const ms = (ns) => Math.round((ns / 1e6) * 100) / 100;
                // The histogram records the interval between 10 ms samples, so the delay is value − 10 ms.
                const late = (ns) => Math.max(0, ms(ns) - 10);
                const value = { p50: late(loopHistogram.percentile(50)), p99: late(loopHistogram.percentile(99)), max: late(loopHistogram.max), raw: { p50: ms(loopHistogram.percentile(50)), p99: ms(loopHistogram.percentile(99)) }, count: loopHistogram.count };
                if (body.reset) loopHistogram.reset();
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
