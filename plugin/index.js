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
      try {
        connCtx.on?.('loader/volatile-update', reloadSettings);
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
