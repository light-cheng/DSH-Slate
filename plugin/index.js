import { registerRpc, createEngineEndpoints, MOUNTED_PROJECT_TTL_MS } from './src/rpc.js';
import { effectiveRemind, resolveSettings } from './src/settings.js';
import { createSlateStore } from './src/store.js';
import { createColdLog } from './src/coldlog.js';
import { createIdentityResolver, UNASSIGNED_ID } from './src/identity.js';
import { interopCapabilities, readRelay, strataLines } from './src/interop.js';
import { createPresence, createReconciler, createScheduler } from './src/reconcile.js';
import { redactBlock, redactSecrets } from './src/redact.js';
import { buildSnapshotBody, createSnapshotHub, titleOf } from './src/snapshot.js';
import { createRootResolver } from './src/files.js';
import { createReminderEngine } from './src/remind/engine.js';
import { createDeliverer, mountReminderHooks } from './src/remind/deliver.js';
import { createRemindStore } from './src/remind/store.js';
import { effectiveState } from './src/state-machine.js';
import { createOutputRing, createSessionIndex, createTracker } from './src/tracker.js';
import { dshDefaultWorkspaces } from './src/vendor/project-scope.js';
import { archivedSessionIds } from './src/discovery.js';
import * as dispatch from './src/dispatch.js';

// The settings page's Config. Loaded apart so a schemastery failure leaves the
// plugin working with built-in defaults (same pattern as DSH-Strata gate.js).
let SlateConfig;
try {
  SlateConfig = (await import('./lib/config.js')).Config;
} catch {}

export const name = 'dsh-slate';
/** No hard dependency on any service (SPEC §1.5 / §2.3). */
export const inject = [];

/**
 * Assemble the collection engine (SPEC §2.1) on a context that has `connection`.
 * Host services are always looked up lazily (`ctx.get?.(name)`): most of them become
 * ready seconds after the plugin starts (§2.3).
 *
 * @param {object} ctx
 * @param {{ getSettings: () => ReturnType<typeof resolveSettings>, store?: ReturnType<typeof createSlateStore>, remindStore?: ReturnType<typeof createRemindStore>, dshHome?: string, now?: () => number, coldlog?: object, git?: Function, branchOf?: Function, listSessions?: Function, env?: object, defer?: Function, setTimer?: Function }} options
 */
export function createSlateEngine(ctx, options) {
  const now = options.now || Date.now;
  const getSettings = options.getSettings;
  const store = options.store || createSlateStore({ dshHome: options.dshHome });
  const index = createSessionIndex();
  const outputs = createOutputRing();
  const coldlog = options.coldlog || createColdLog();
  const projects = new Map();
  const presence = createPresence({ now });
  /** M5: projects a sidebar is mounted in (resolveProject), listed even with 0 sessions. */
  const mountedProjects = new Map();
  const get = (n) => {
    try {
      return ctx.get?.(n);
    } catch {
      return undefined;
    }
  };
  const identity = createIdentityResolver({
    store,
    now,
    git: options.git,
    defaultWorkspaces: () => dshDefaultWorkspaces(get('workspaceRegistry')),
  });
  let eventAt = 0;
  let hub = null;

  // Reminder engine (§2.11). Hooks mount with the engine (`mountHooks`); until they do, or
  // when they cannot, reminders read as "off" (P21 fallback).
  const deliverer = createDeliverer(ctx, options.setTimer ? { setTimer: options.setTimer } : {});
  const remindStore = options.remindStore || createRemindStore({ dshHome: options.dshHome, now });
  let hooksMounted = false;
  const getRemind = () => {
    const r = effectiveRemind(getSettings(), { env: options.env, strataLines: Boolean(strataLines(ctx)) });
    if (hooksMounted) return r;
    return { ...r, enabled: false, level: 'off', custom: false, types: Object.fromEntries(Object.keys(r.types).map((k) => [k, false])) };
  };
  const reminders = createReminderEngine({
    index,
    getRemind,
    getSettings,
    deliverer,
    store: remindStore,
    roots: createRootResolver({ now }),
    titleOf,
    checklistFileOf: (pid) => projects.get(pid)?.checklistFile || null,
    relay: { read: (session) => readRelay(ctx, session) },
    dispatch,
    dispatchCtx: ctx,
    isArchived: (sid) => archivedSessionIds(ctx).has(sid),
    now,
    defer: options.defer,
    onChange: () => hub?.markDirty(),
  });

  const tracker = createTracker(ctx, {
    index,
    outputs,
    now,
    onEvent: (rec, event) => reminders.onEvent(rec, event),
    onTurnDiff: (rec, paths) => reminders.onTurnDiff(rec, paths),
    onChange: (_rec, info) => {
      if (info?.at > eventAt) eventAt = info.at;
      hub.markDirty();
    },
    onSessionSeen: (rec) => {
      if (!rec.cwd) return;
      identity.resolveCwd(rec.cwd).then((id) => {
        rec.projectId = id ? id.projectId : UNASSIGNED_ID;
        if (id && id.projectId !== UNASSIGNED_ID && !projects.has(id.projectId)) {
          projects.set(id.projectId, { name: id.name, kind: id.kind, goal: null, revision: 0 });
        }
        hub.markDirty();
      }, () => {});
    },
  });

  const reconciler = createReconciler({
    ctx,
    index,
    coldlog,
    identity,
    store,
    projects,
    dshHome: options.dshHome,
    now,
    branchOf: options.branchOf,
    listSessions: options.listSessions,
    onChange: () => {
      reminders.sweep();
      hub.markDirty();
    },
  });

  const liveMountedProjects = () => {
    const t = now();
    for (const [pid, at] of mountedProjects) if (t - at > MOUNTED_PROJECT_TTL_MS) mountedProjects.delete(pid);
    return [...mountedProjects.keys()];
  };

  hub = createSnapshotHub({
    build: () => {
      const settings = getSettings();
      const gateway = get('typertGateway');
      return buildSnapshotBody({
        records: index.values(),
        projects,
        settings,
        capabilities: {
          ...interopCapabilities(ctx),
          coldHistory: coldlog.available,
          dispatch: typeof gateway?.invoke === 'function',
          remind: hooksMounted,
        },
        reminders,
        remind: getRemind(),
        now: now(),
        reconciledAt: reconciler.stats.lastReconciledAt,
        eventAt,
        extraProjectIds: liveMountedProjects(),
      });
    },
  });

  const scheduler = createScheduler({ reconciler, presence, getSettings, now });

  const endpoints = createEngineEndpoints({
    ctx,
    store,
    index,
    outputs,
    coldlog,
    projects,
    hub,
    presence,
    identity,
    mountedProjects,
    now,
    getSettings,
    refreshNow: () => scheduler.refreshNow(),
    dispatch,
    redact: redactSecrets,
    redactBlock,
    effectiveState: (rec) => effectiveState(rec, now(), getSettings().recentDoneHours),
    reminders,
  });

  let sseSeq = 0;
  return {
    index,
    tracker,
    reconciler,
    scheduler,
    hub,
    presence,
    identity,
    coldlog,
    projects,
    endpoints,
    store,
    reminders,
    deliverer,
    getRemind,
    /** Register the reminder hooks (§2.4.1) on a context that has `connection`. */
    mountHooks(hookCtx) {
      if (typeof hookCtx?.on !== 'function') return () => {};
      const off = mountReminderHooks(hookCtx, reminders);
      hooksMounted = true;
      hub.markDirty();
      return () => {
        hooksMounted = false;
        off();
      };
    },
    /** An open SSE stream counts as a visible window until it closes or reports hidden. */
    onSseOpen(clientId) {
      const id = clientId || `sse-${(sseSeq += 1)}`;
      return presence.hold(id);
    },
    onSettings() {
      scheduler.reschedule();
      hub.markDirty();
    },
    start() {
      scheduler.start();
      reminders.load().catch(() => {});
    },
    dispose() {
      tracker.dispose();
      scheduler.dispose();
      reminders.flush().catch(() => {});
      hub.dispose();
    },
  };
}

/**
 * DSH-Slate Host plugin (SPEC §2.2 / §2.3): 0 Token while nothing is wrong; one short
 * reminder (`notice`) appended at the end when something is (§2.11).
 *
 * - Registers no tools, no system-prompt sections, no runtime context.
 * - Everything mounts inside `ctx.inject(['connection'], …)`; a Headless process
 *   (no `connection`) mounts nothing.
 * - The live track mounts under `inject(['sessions'])`; the reconcile loop, RPC and the
 *   global snapshot SSE mount with the connection.
 * - `config` is re-read on `loader/volatile-update` (hot settings; verified on a
 *   real Host in M4); timers are re-armed from the same callback.
 */
export default class DshSlate {
  static inject = [];
  static Config = SlateConfig;

  constructor(ctx, config) {
    this.settings = resolveSettings(config);
    if (typeof ctx?.inject !== 'function') return;

    ctx.inject(['connection'], (connCtx) => {
      const host = {
        store: createSlateStore(),
        settings: resolveSettings(config),
      };
      const engine = createSlateEngine(connCtx, { getSettings: () => host.settings, store: host.store });
      this.engine = engine;

      const reloadSettings = () => {
        host.settings = resolveSettings(config);
        this.settings = host.settings;
        engine.onSettings();
      };
      // Hot settings (M4, verified on DSH 0.2.2-rc.5): the loader emits
      // `loader/volatile-update` on the plugin's own fiber, and `config.get()` already
      // holds the saved values by then. A listener on this inject child never fires, so
      // listen on the root ctx and tie the listener's lifetime to this child.
      const listen = () => (typeof ctx.on === 'function' ? ctx : connCtx).on('loader/volatile-update', reloadSettings);
      try {
        if (typeof connCtx.effect === 'function') connCtx.effect(listen, 'dsh-slate: hot settings');
        else listen();
      } catch {
        // Hot reload is optional; settings stay at their load-time values.
      }
      try {
        connCtx.on?.('strata/fold-landed', (payload) => engine.tracker.handleFoldLanded(payload));
      } catch {
        // Strata is optional.
      }
      // Reminder hooks (§2.4.1): only in a process with `connection`, only for its own sessions.
      try {
        if (typeof connCtx.effect === 'function') connCtx.effect(() => engine.mountHooks(connCtx), 'dsh-slate: reminder hooks');
        else engine.mountHooks(connCtx);
      } catch {
        // Reminders stay off; the board still shows every problem.
      }

      registerRpc(connCtx, {
        store: host.store,
        getSnapshot: () => engine.hub.current(),
        subscribe: (send) => engine.hub.subscribe(send),
        extraEndpoints: engine.endpoints,
        onSseOpen: (clientId) => engine.onSseOpen(clientId),
      });

      try {
        connCtx.inject?.(['sessions'], (sessionCtx) => {
          if (typeof sessionCtx?.on !== 'function') return;
          if (typeof sessionCtx.effect === 'function') {
            sessionCtx.effect(() => engine.tracker.mount(sessionCtx), 'dsh-slate: live session tracker');
          } else {
            engine.tracker.mount(sessionCtx);
          }
        });
      } catch {
        // No live track: reconcile still reads sessions from disk.
      }

      const startEngine = () => {
        engine.start();
        return () => engine.dispose();
      };
      if (typeof connCtx.effect === 'function') connCtx.effect(startEngine, 'dsh-slate: collection engine');
      else startEngine();
    });
  }
}
