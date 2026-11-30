// SPEC §4.12 static gates for the reminder engine (M8): X2 (new), X18, X20.
// Shared by scripts/verify.mjs and test/remind-gates.test.mjs (which also feeds it probe
// text to prove each gate fires, AC-21 reverse check).
//
// X2  - anywhere: tool registration, system-prompt sections, the prompt-assembly hook;
//       anywhere: the waking inbox call `steer(` and `send(` with the next-turn target;
//       outside src/remind/deliver.js: `followup(`, an inbox `.inject(` (cordis dependency
//       injection `.inject([...])` and slot injection `.inject('name', …)` are not inbox calls),
//       and the three step hooks. Anywhere (2026-11-30): `additionalContexts`.
// X18 - a Host listener on the approval request event (it would answer for the user).
// X20 - Strata's internal services or fold-line reader.

import { join } from 'node:path';

export const DELIVER_FILE = join('src', 'remind', 'deliver.js');

const X2_ANYWHERE = [
  [/tools\.register/, 'tools.register'],
  [/systemPrompt/, 'systemPrompt'],
  [/system-prompt\/assemble/, 'system-prompt/assemble'],
  [/\bsteer\(/, 'steer('],
  [/\bsend\([^)\n]*['"`]next-turn['"`]/, "send(…'next-turn')"],
  // 2026-11-30 (SPEC §2.4.1): reminders reach a step only through the pre-step decision, where
  // they step aside for another plugin's notice; tool results carry none.
  [/additionalContexts/, 'additionalContexts'],
];
const X2_OUTSIDE_DELIVER = [
  [/\bfollowup\(/, 'followup('],
  [/\.inject\(\s*(?![[\]'"`\s])/, 'inbox .inject('],
  [/agent\/pre-step/, 'agent/pre-step'],
  [/tools\/post-execute/, 'tools/post-execute'],
  [/agent\/turn-stopping/, 'agent/turn-stopping'],
];
const X18 = [[/\bon\(\s*['"`]approval\/request['"`]/, "on('approval/request')"]];
const X20 = [
  [/get\??\.?\(\s*['"`]compaction['"`]/, "get('compaction')"],
  [/strataLayer/, 'strataLayer'],
  [/foldLines/, 'foldLines'],
];

/**
 * @param {[string, string][]} files `[relativePath, text]` pairs (index.js, src/, lib/, locale/)
 * @returns {string[]} failures
 */
export function checkRemindGates(files) {
  const out = [];
  for (const [rel, text] of files) {
    if (!/\.m?js$/.test(rel)) continue;
    const isDeliver = rel === DELIVER_FILE || rel.replace(/\\/g, '/') === 'src/remind/deliver.js';
    for (const [re, label] of X2_ANYWHERE) if (re.test(text)) out.push(`X2 ${rel}: ${label}`);
    if (!isDeliver) for (const [re, label] of X2_OUTSIDE_DELIVER) if (re.test(text)) out.push(`X2 ${rel}: ${label} outside ${DELIVER_FILE}`);
    for (const [re, label] of X18) if (re.test(text)) out.push(`X18 ${rel}: ${label}`);
    for (const [re, label] of X20) if (re.test(text)) out.push(`X20 ${rel}: ${label}`);
  }
  return out;
}
