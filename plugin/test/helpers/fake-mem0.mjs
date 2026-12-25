// A fake Mem0 that keeps the agreed `mem0Sync` / `slate/decision-superseded` contract (SPEC §3.3.3),
// plus an engine wired to it. In memory only: no network, no real Mem0.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSlateEngine } from '../../index.js';
import { DEFAULT_SETTINGS } from '../../src/settings.js';

export const PID = 'p0123456789abcdef';
export const SUPERSEDED = 'slate/decision-superseded';

/**
 * `legacy: true` is a Mem0 from before `scope`: no recordDecision, `scope` ignored (the global copy is
 * marked and the search stops there), an outdated mark never cleared. `updates: false` is one that answers
 * DEDUP for a known id and keeps the old text (0.6.5).
 */
export function createFakeMem0({ legacy = false, available = true, updates = true } = {}) {
  const rows = [];
  let made = 0;
  const calls = { promote: [], record: [] };
  const state = { available, promoteReply: null, recordReply: null };
  const add = (row) => {
    const full = { id: `mem_${(made += 1)}`, expiredAt: null, bySlate: true, slateText: row.text, slateAt: '', ...row };
    rows.push(full);
    return full;
  };
  const revive = (row, at) => {
    if (legacy || row.expiredAt === null || !(Date.parse(at) > Date.parse(row.expiredAt))) return false;
    row.expiredAt = null;
    return true;
  };
  const sync = {
    version: 1,
    available: () => state.available,
    async promoteRule(p) {
      calls.promote.push(p);
      if (state.promoteReply) return state.promoteReply(p);
      const row = rows.find((r) => r.area === 'global' && (r.slateId === p.ruleId || r.text === p.text));
      if (!row) return { ok: true, event: 'ADD', id: add({ area: 'global', slateId: p.ruleId, text: p.text }).id };
      row.slateId = p.ruleId;
      const restored = revive(row, p.at) && row.bySlate;
      return { ok: true, event: 'DEDUP', id: row.id, ...(restored ? { restored: true } : {}) };
    },
    ...(legacy ? {} : {
      async recordDecision(p) {
        calls.record.push(p);
        if (state.recordReply) return state.recordReply(p);
        const here = rows.filter((r) => r.area === p.projectId);
        const row = here.find((r) => r.slateId === p.decisionId) || here.find((r) => r.text === p.text);
        if (!row) return { ok: true, event: 'ADD', id: add({ area: p.projectId, slateId: p.decisionId, text: p.text, slateAt: p.at }).id };
        row.slateId = p.decisionId;
        const restored = revive(row, p.at) && row.bySlate;
        // Only what Slate wrote and nobody edited since, and only for a later request.
        const updated = updates && row.text !== p.text && row.bySlate && row.text === row.slateText && Date.parse(p.at) > (Date.parse(row.slateAt) || 0);
        if (updated) Object.assign(row, { text: p.text, slateText: p.text, slateAt: p.at });
        return { ok: true, event: 'DEDUP', id: row.id, ...(updated ? { updated: true } : {}), ...(restored ? { restored: true } : {}) };
      },
    }),
  };
  const onSuperseded = (e) => {
    if (e?.version !== 1 || !e.projectId || !e.decisionId) return;
    const global = rows.find((r) => r.area === 'global' && r.slateId === e.decisionId);
    const project = rows.find((r) => r.area === e.projectId && r.slateId === e.decisionId);
    const scope = legacy ? undefined : e.scope;
    let hit = [global || project];
    if (scope === 'all') hit = [global, project];
    else if (scope === 'global') hit = [global];
    else if (scope === 'project') hit = [project];
    for (const row of hit) if (row) row.expiredAt = e.at;
  };
  return {
    sync,
    state,
    calls,
    rows,
    onSuperseded,
    /** A memory Mem0 already had before Slate copied the same text. */
    addExisting: (area, text) => add({ area, text, bySlate: false, slateId: null }),
    /** 'live' | 'outdated' | 'none' for one copy. */
    textOf: (area, slateId) => rows.find((r) => r.area === area && r.slateId === slateId)?.text,
    copy(area, slateId) {
      const row = rows.find((r) => r.area === area && r.slateId === slateId);
      if (!row) return 'none';
      return row.expiredAt === null ? 'live' : 'outdated';
    },
  };
}

export const tick = () => new Promise((r) => setImmediate(r));

/** Wait until every queued copy and retirement is done and its event delivered: what has not happened by then never will. */
export async function settled({ engine }) {
  await engine.ledgerHooks.copiesSettled();
  await tick();
}

/** Wait for a fire-and-forget copy to land. */
export async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 5));
  }
  return false;
}

/** Runs `fn({ engine, store, mem0, events })` on a temporary engine linked to a fake Mem0. */
export async function withEngine(opts, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-slate-mem0copy-'));
  const mem0 = createFakeMem0(opts);
  const events = [];
  const ctx = {
    get: (name) => ({ mem0Sync: mem0.sync }[name]),
    on: () => () => {},
    emit: (name, payload) => {
      if (name !== SUPERSEDED) return;
      events.push(payload);
      mem0.onSuperseded(payload);
    },
    inject: () => ({ dispose() {} }),
    effect: (f) => f(),
  };
  // Slate's own timers never keep the process alive. With only those left, Node 22 cancels a test that
  // waits for a held call, so the test holds the event loop open itself.
  const alive = setInterval(() => {}, 1000);
  let t = 1_800_000_000_000;
  const engine = createSlateEngine(ctx, {
    dshHome: dir,
    getSettings: () => ({ ...DEFAULT_SETTINGS, ...(opts.settings || {}) }),
    // Every reading is later than the one before, as `at` must be for Mem0 to clear a mark.
    // `frozen`: a clock that only moves with `advance(ms)`.
    now: () => { if (!opts.frozen) t += 1; return t; },
    setTimer: () => null,
  });
  try {
    await engine.managedStore.preloadAll();
    await engine.managedStore.ensureProject(PID, { name: 'Demo' });
    return await fn({ engine, store: engine.managedStore, mem0, events, dir, advance: (ms) => { t += ms; } });
  } finally {
    clearInterval(alive);
    engine.dispose?.();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
