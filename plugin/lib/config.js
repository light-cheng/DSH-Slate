// The settings page's Config (dsh-slate row, SPEC §4.9.3). Kept apart so a
// schemastery failure leaves the plugin loading with built-in defaults
// (index.js imports this dynamically, like DSH-Strata gate.js). The settings
// page itself is drawn by the Client (src/settings-page.js); these
// descriptions document the keys for any generic config view.

import z from '@deepseek-ai/schemastery';
import { DEFAULT_SETTINGS, RECENT_DONE_HOURS_CHOICES, REFRESH_SECONDS_CHOICES } from '../src/settings.js';

const choice = (values, fallback) => z.union(values.map((v) => z.const(v))).default(fallback);

export const Config = z.object({
  refreshSeconds: choice(REFRESH_SECONDS_CHOICES, DEFAULT_SETTINGS.refreshSeconds).description('Check all sessions every N seconds; 0 = manual'),
  recentDoneHours: choice(RECENT_DONE_HOURS_CHOICES, DEFAULT_SETTINGS.recentDoneHours).description('Keep finished sessions in "recently done" for N hours'),
  dockEnabled: z.boolean().default(DEFAULT_SETTINGS.dockEnabled).description('Show in the status bar'),
  dockDetails: z.boolean().default(DEFAULT_SETTINGS.dockDetails).description('Status bar: always show the full sentence (display only)'),
  showContextLevel: z.boolean().default(DEFAULT_SETTINGS.showContextLevel).description('Show context usage (DSH-Strata)'),
  showProjectBackground: z.boolean().default(DEFAULT_SETTINGS.showProjectBackground).description('Show project background (DSH-Mem0)'),
  offerSaveToMemory: z.boolean().default(DEFAULT_SETTINGS.offerSaveToMemory).description('Offer to save finished sessions to memory'),
}).i18n({
  zh: {
    refreshSeconds: '刷新频率：10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动（0）。立即生效。',
    recentDoneHours: '近期完成保留：2 小时 / 24 小时 / 3 天。立即生效。',
    dockEnabled: '在底部栏显示。立即生效。',
    dockDetails: '底部栏显示详情：打开后底部栏一直显示完整详情；关闭时只显示简短状态，新提示会先停留 8 秒，再收进悬停时的浮窗。只影响显示。立即生效。',
    showContextLevel: '显示上下文用量（DSH-Strata）。',
    showProjectBackground: '显示项目背景（DSH-Mem0）。',
    offerSaveToMemory: '允许把完成的会话存入记忆。',
  },
  en: {
    refreshSeconds: 'Refresh: 10 s / 30 s / 60 s / 5 min / manual (0). Applies immediately.',
    recentDoneHours: 'Keep done for: 2 hours / 24 hours / 3 days. Applies immediately.',
    dockEnabled: 'Show in the status bar. Applies immediately.',
    dockDetails: 'Show details in the status bar: on, the status bar always shows the full details; off, it shows a short status, and a new notice stays for 8 seconds before moving into the hover card. Display only. Applies immediately.',
    showContextLevel: 'Show context usage (DSH-Strata).',
    showProjectBackground: 'Show project background (DSH-Mem0).',
    offerSaveToMemory: 'Offer to save finished sessions to memory.',
  },
}).volatile();
