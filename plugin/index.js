import { registerPassiveObserver } from './src/observer.js';
import { registerPromptGuidance } from './src/prompt.js';
import { registerRpc } from './src/rpc.js';
import { createProjectStore } from './src/store.js';
import { registerProjectTools } from './src/tool.js';

export const name = 'dsh-slate';
export const inject = ['tools'];

/**
 * Mount the DSH-Slate Host plugin:
 * - Always registers the authoritative `project_progress_report` and read-only `project_progress_get`
 *   tools (works in Headless, Web, and Desktop).
 * - Conditionally mounts static KV-Cache-friendly `systemPrompt` progress guidance when `systemPrompt` exists.
 * - Conditionally mounts the zero-token passive shell execution observer when `sessions` exists.
 * - Conditionally mounts authenticated Connection Fetch RPC + SSE routes when `connection` exists.
 */
export function apply(ctx) {
  const store = createProjectStore();
  ctx.effect(
    () => registerProjectTools(ctx, store),
    'dsh-slate: project_progress_report & project_progress_get tools'
  );
  registerPromptGuidance(ctx, store);
  registerPassiveObserver(ctx, store);

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (connCtx) => {
      registerRpc(connCtx, store);
    });
  }
}
