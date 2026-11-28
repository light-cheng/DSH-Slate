import { registerRpc, createEmptySnapshot } from './src/rpc.js';
import { resolveSettings } from './src/settings.js';
import { createSlateStore } from './src/store.js';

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
 * DSH-Slate Host plugin (0 Token, SPEC §2.2 / §2.3).
 *
 * - Registers no tools, no system-prompt sections, no runtime context.
 * - Everything mounts inside `ctx.inject(['connection'], …)`; a Headless process
 *   (no `connection`) mounts nothing.
 * - Host services (`typertGateway`, `workspaceRegistry`, …) become ready after
 *   construction, so they are always looked up lazily with `ctx.get?.(name)`.
 * - `config` is re-read on `loader/volatile-update` (hot settings; verified on a
 *   real Host in M4).
 *
 * M1 mounts the RPC/SSE skeleton with a placeholder empty snapshot; M2 adds the
 * tracker, reconcile loop and real snapshots.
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
      const reloadSettings = () => {
        host.settings = resolveSettings(config);
        this.settings = host.settings;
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

      registerRpc(connCtx, {
        store: host.store,
        getSnapshot: () => createEmptySnapshot({ settings: host.settings }),
      });
    });
  }
}
