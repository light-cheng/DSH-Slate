/**
 * Reminder delivery (SPEC §2.4.1 hook table, §2.11.4, P21 – P23, P26).
 *
 * This is the ONLY file that registers the reminder host hooks and calls the agent inbox
 * (gate X2): `agent/pre-step` (prepend: outermost, runs after every inner listener),
 * `tools/post-execute` (`additionalContexts`, next step), `agent/turn-stopping` (active-level
 * gate for a missing check) and `agent/created` (re-inject after a restart, P23).
 * Allowed inbox calls: queued `inject` and, on the active level within the wake budget,
 * `followup`. Waking with the other inbox call, and `send` with the next-turn target, are
 * never used (P22).
 *
 * Every hook is wrapped: an error inside Slate returns the inner result unchanged. Without a
 * trigger the hooks return exactly what `next()` returned (same object, AC-01).
 */

import { tokenCounter } from './text.js';

function sessionIdOf(agentLike) {
  const id = agentLike?.session?.id ?? agentLike?.id;
  return typeof id === 'string' ? id : '';
}

/**
 * Host inbox access for the engine. `ctx.agents` is looked up at use time (late service).
 * @param {object} ctx
 */
export const IDLE_POLL_MS = 100;
export const IDLE_WAIT_MS = 10000;

export function createDeliverer(ctx, { setTimer = setTimeout } = {}) {
  const stats = { inject: 0, followup: 0, failed: 0 };
  const agents = () => {
    try {
      return ctx.get?.('agents') || null;
    } catch {
      return null;
    }
  };
  function agentOf(sessionId) {
    try {
      const a = agents()?.get?.(sessionId);
      return a && typeof a === 'object' ? a : null;
    } catch {
      return null;
    }
  }
  /**
   * Run an inbox call now, or — for a session whose turn is just ending — once the agent
   * reports `idle`. Live run (0.2.2-rc.5): an inject made while the `turn/end` event is being
   * dispatched never reaches the next turn, so calls for a finishing turn wait for `idle`
   * (polled every 100 ms, at most 10 s). `done(ok)` reports the outcome.
   */
  function call(sessionId, method, notice, { whenIdle = false, done } = {}) {
    const attempt = () => {
      const a = agentOf(sessionId);
      if (!a || typeof a[method] !== 'function') return false;
      try {
        a[method](notice);
        stats[method] += 1;
        return true;
      } catch {
        stats.failed += 1;
        return false;
      }
    };
    if (!whenIdle) {
      const ok = attempt();
      done?.(ok);
      return ok;
    }
    let waited = 0;
    const tick = () => {
      const a = agentOf(sessionId);
      if (!a) {
        done?.(false);
        return;
      }
      if (a.status !== undefined && a.status !== 'idle' && waited < IDLE_WAIT_MS) {
        waited += IDLE_POLL_MS;
        const t = setTimer(tick, IDLE_POLL_MS);
        t?.unref?.();
        return;
      }
      // Not `done?.(attempt())`: an optional call skips its arguments when `done` is absent.
      const ok = attempt();
      done?.(ok);
    };
    const t = setTimer(tick, IDLE_POLL_MS);
    t?.unref?.();
    return true;
  }

  return {
    stats,
    agentOf,
    /** Queue for the session's next step; never wakes an idle session (P22). */
    queue: (sessionId, notice, opts) => call(sessionId, 'inject', notice, opts),
    /** Wake an idle session with the reminder (active level only, budgeted by the engine). */
    wake: (sessionId, notice, opts) => call(sessionId, 'followup', notice, opts),
    get countTokens() {
      let count = null;
      try {
        const svc = ctx.get?.('strataBudget');
        if (svc && (svc.version === 1 || svc.version === 2) && typeof svc.countTokens === 'function') count = (t) => svc.countTokens(t);
      } catch {
        count = null;
      }
      return tokenCounter(count);
    },
  };
}

/**
 * Register the four reminder hooks on a context that has `connection`.
 * @param {object} ctx
 * @param {ReturnType<import('./engine.js').createReminderEngine>} engine
 * @returns {() => void} dispose
 */
export function mountReminderHooks(ctx, engine) {
  const offs = [];
  const on = (name, fn, prepend) => {
    try {
      const off = prepend === undefined ? ctx.on(name, fn) : ctx.on(name, fn, prepend);
      if (typeof off === 'function') offs.push(off);
    } catch {
      // the hook is optional; reminders degrade for this timing only
    }
  };

  on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    try {
      if (decision?.kind !== 'enter' || !Array.isArray(decision.messages)) return decision;
      const agent = payload?.agent;
      const sid = sessionIdOf(agent);
      if (!sid) return decision;
      const plan = engine.planStep(sid, agent?.session || null, decision.messages);
      for (const notice of plan.reinject) {
        try {
          agent.inject(notice);
        } catch {
          // the next step simply goes without it
        }
      }
      return plan.messages ? { ...decision, messages: plan.messages } : decision;
    } catch {
      return decision;
    }
  }, true);

  on('tools/post-execute', async (exec, result, next) => {
    const out = await next();
    try {
      const sid = sessionIdOf(exec?.agent);
      if (!sid) return out;
      const notice = engine.onToolExecuted(sid, exec, out && typeof out === 'object' && 'value' in out ? out : result);
      if (!notice) return out;
      const base = out && typeof out === 'object' ? out : {};
      return { ...base, additionalContexts: [...(Array.isArray(base.additionalContexts) ? base.additionalContexts : []), notice] };
    } catch {
      return out;
    }
  });

  on('agent/turn-stopping', (payload) => {
    try {
      const agent = payload?.agent;
      const sid = sessionIdOf(agent);
      if (!sid || typeof agent?.inject !== 'function') return;
      const notice = engine.onTurnStopping(sid);
      if (notice) agent.inject(notice);
    } catch {
      // never block the turn from ending
    }
  });

  on('agent/created', (payload) => {
    try {
      const agent = payload?.agent && typeof payload.agent === 'object' ? payload.agent : payload;
      const sid = sessionIdOf(agent);
      if (!sid || typeof agent?.inject !== 'function') return;
      for (const notice of engine.onAgentCreated(sid)) agent.inject(notice);
    } catch {
      // the reminder stays on the board
    }
  });

  return () => {
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        // ignore
      }
    }
  };
}
