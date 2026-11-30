// Test-only stand-in for DSH-Strata's proposed `strataBudget` v2 (SPEC §3.2.1): `pressure()`
// and `lines()` only, driven by a control file so a live test can move a session across the
// hand-off line. Never shipped; used by scripts/trio-remind.mjs (T13 / AC-35).
//
// Control file: $DSH_HOME/strata-v2-mock.json
//   { "ratio": 0.9, "autoFoldPct": 0.85, "mode": "ok" | "throw" | "null" }
// Read synchronously on each call (a mock; the real service answers from memory).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const name = 'dsh-slate-e2e-strata-v2-mock';
export const inject = [];

const CONTROL = join(process.env.DSH_HOME || '.', 'strata-v2-mock.json');
function control() {
  try {
    return JSON.parse(readFileSync(CONTROL, 'utf8'));
  } catch {
    return { ratio: 0, autoFoldPct: 0.85, mode: 'ok' };
  }
}

export function apply(ctx) {
  const budget = {
    version: 2,
    pressure() {
      const c = control();
      const ratio = Number(c.ratio) || 0;
      return { totalTokens: Math.round(ratio * 100_000), window: 100_000, ratio, stage: ratio >= 0.75 ? 'force' : ratio >= 0.65 ? 'warn' : 'normal' };
    },
    lines() {
      const c = control();
      if (c.mode === 'throw') throw new Error('strata-v2-mock: lines() failure');
      if (c.mode === 'null') return null;
      return { autoFoldPct: Number(c.autoFoldPct) || 0.85, autoFoldForcePct: 0.9 };
    },
    countTokens(text) {
      return Math.ceil(String(text || '').length / 3);
    },
  };
  ctx.provide('strataBudget', budget);
}
