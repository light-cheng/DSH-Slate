// The settings page's Config (dsh-slate row, SPEC §4.9.3). Kept apart so a
// schemastery failure leaves the plugin loading with built-in defaults
// (index.js imports this dynamically, like DSH-Strata gate.js). Labels for the
// page live in the client (zh / en); these descriptions document the keys.

import z from '@deepseek-ai/schemastery';
import { DEFAULT_SETTINGS } from '../src/settings.js';

const choice = (values, fallback) => z.union(values.map((v) => z.const(v))).default(fallback);

export const Config = z.object({
  refreshSeconds: choice([10, 30, 60, 300, 0], DEFAULT_SETTINGS.refreshSeconds).description('Check all sessions every N seconds; 0 = manual'),
  recentDoneHours: choice([2, 24, 72], DEFAULT_SETTINGS.recentDoneHours).description('Keep finished sessions in "recently done" for N hours'),
  dockEnabled: z.boolean().default(DEFAULT_SETTINGS.dockEnabled).description('Show in the status bar'),
  dockDetails: z.boolean().default(DEFAULT_SETTINGS.dockDetails).description('Status bar: always show the full sentence (display only)'),
  showContextLevel: z.boolean().default(DEFAULT_SETTINGS.showContextLevel).description('Show context level (DSH-Strata)'),
  showProjectBackground: z.boolean().default(DEFAULT_SETTINGS.showProjectBackground).description('Show project background (DSH-Mem0)'),
  offerSaveToMemory: z.boolean().default(DEFAULT_SETTINGS.offerSaveToMemory).description('Offer to save finished sessions to memory'),
}).volatile();
