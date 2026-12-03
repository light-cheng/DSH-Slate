// The settings page's Config (dsh-slate row, SPEC §4.9.3). Kept apart so a
// schemastery failure leaves the plugin loading with built-in defaults
// (index.js imports this dynamically, like DSH-Strata gate.js). The settings
// page itself is drawn by the Client (src/settings-page.js); these
// descriptions document the keys for any generic config view.

import z from '@deepseek-ai/schemastery';
import {
  DEFAULT_SETTINGS, OTHER_SESSION_ACTIONS, RECENT_DONE_HOURS_CHOICES, REFRESH_SECONDS_CHOICES,
  REMIND_KINDS, REMIND_LEVELS, REMIND_LOOP_THRESHOLD_CHOICES, REMIND_MAX_REPEATS_CHOICES,
  REMIND_WAKE_MAX_RANGE, REMIND_WAKE_MINUTES_RANGE, REMIND_WAKE_SPACINGS,
} from '../src/settings.js';

const choice = (values, fallback) => z.union(values.map((v) => z.const(v))).default(fallback);
// Custom reminder keys have no default: unset = follow the level (§4.9.3).
const optionalChoice = (values) => z.union(values.map((v) => z.const(v)));
const remindTypes = z.object(Object.fromEntries(REMIND_KINDS.map((kind) => [kind, z.boolean()])));

export const Config = z.object({
  refreshSeconds: choice(REFRESH_SECONDS_CHOICES, DEFAULT_SETTINGS.refreshSeconds).description('Check all sessions every N seconds; 0 = manual'),
  recentDoneHours: choice(RECENT_DONE_HOURS_CHOICES, DEFAULT_SETTINGS.recentDoneHours).description('Keep finished sessions in "recently done" for N hours'),
  dockEnabled: z.boolean().default(DEFAULT_SETTINGS.dockEnabled).description('Show in the status bar'),
  dockDetails: z.boolean().default(DEFAULT_SETTINGS.dockDetails).description('Status bar: always show the full sentence (display only)'),
  offerSaveToMemory: z.boolean().default(DEFAULT_SETTINGS.offerSaveToMemory).description('Offer to save finished sessions to memory'),
  remindEnabled: z.boolean().default(DEFAULT_SETTINGS.remindEnabled).description('Remind the model when something is off'),
  remindLevel: choice(REMIND_LEVELS, DEFAULT_SETTINGS.remindLevel).description('Reminder level: off | restrained | standard | active'),
  otherSessionAction: choice(OTHER_SESSION_ACTIONS, DEFAULT_SETTINGS.otherSessionAction).description('When another session has a problem: board | send | spawn'),
  awaySummary: z.boolean().default(DEFAULT_SETTINGS.awaySummary).description('Show a summary when you come back'),
  remindWakeSpacing: choice(REMIND_WAKE_SPACINGS, DEFAULT_SETTINGS.remindWakeSpacing).description('Active level: time between two wakes of a session: ramp | fixed'),
  remindWakeMinutes: z.natural().min(REMIND_WAKE_MINUTES_RANGE[0]).max(REMIND_WAKE_MINUTES_RANGE[1]).default(DEFAULT_SETTINGS.remindWakeMinutes).description('Active level: fixed time between two wakes, in minutes (5-720)'),
  remindWakeMax: z.natural().min(REMIND_WAKE_MAX_RANGE[0]).max(REMIND_WAKE_MAX_RANGE[1]).default(DEFAULT_SETTINGS.remindWakeMax).description('Active level: wakes per session at most (1-50)'),
  remindTypes: remindTypes.description('Custom: turn single reminder kinds on or off (unset = follow the level)'),
  remindLoopThreshold: optionalChoice(REMIND_LOOP_THRESHOLD_CHOICES).description('Custom: failures before "going in circles" (unset = follow the level)'),
  remindMaxRepeats: optionalChoice(REMIND_MAX_REPEATS_CHOICES).description('Custom: reminders per problem (unset = follow the level)'),
}).i18n({
  zh: {
    refreshSeconds: '刷新频率：10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动（0）。立即生效。',
    recentDoneHours: '近期完成保留：2 小时 / 24 小时 / 3 天。立即生效。',
    dockEnabled: '在底部栏显示。立即生效。',
    dockDetails: '底部栏显示详情：打开后底部栏一直显示完整详情；关闭时只显示简短状态，新提示会先停留 8 秒，再收进悬停时的浮窗。只影响显示。立即生效。',
    offerSaveToMemory: '允许把完成的会话存入记忆。',
    remindEnabled: '提醒模型：发现问题时往出问题的会话末尾追加一条短提醒，并写明不是你发的。',
    remindLevel: '提醒强度：关闭 / 克制 / 标准 / 积极。',
    otherSessionAction: '其他会话出问题时：只标在项目板 / 发给那个会话 / 开新会话接手。',
    awaySummary: '回来时显示摘要。',
    remindWakeSpacing: '积极档叫醒间隔：逐步拉长（30 分钟起，每次加 30 分钟，最长 6 小时）/ 固定间隔。',
    remindWakeMinutes: '积极档固定叫醒间隔（分钟，5–720）。',
    remindWakeMax: '积极档每个会话最多叫醒几次（1–50），你给它发消息后重新计。',
    remindTypes: '自定义：逐项开关 7 种提醒（不设置时跟随所选档）。',
    remindLoopThreshold: '自定义：原地打转，同一处失败几次算（不设置时跟随所选档）。',
    remindMaxRepeats: '自定义：同一问题最多提醒几次（不设置时跟随所选档）。',
  },
  en: {
    refreshSeconds: 'Refresh: 10 s / 30 s / 60 s / 5 min / manual (0). Applies immediately.',
    recentDoneHours: 'Keep done for: 2 hours / 24 hours / 3 days. Applies immediately.',
    dockEnabled: 'Show in the status bar. Applies immediately.',
    dockDetails: 'Show details in the status bar: on, the status bar always shows the full details; off, it shows a short status, and a new notice stays for 8 seconds before moving into the hover card. Display only. Applies immediately.',
    offerSaveToMemory: 'Offer to save finished sessions to memory.',
    remindEnabled: 'Remind the model: when something is off, append one short reminder to that session, marked as not from you.',
    remindLevel: 'Reminder level: Off / Light / Standard / Active.',
    otherSessionAction: 'When another session has a problem: board only / send to that session / start a new session.',
    awaySummary: 'Show a summary when you come back.',
    remindWakeSpacing: 'Active level, time between wakes: getting longer (30 minutes, then 30 more each time, up to 6 hours) / fixed.',
    remindWakeMinutes: 'Active level, fixed time between wakes (minutes, 5-720).',
    remindWakeMax: 'Active level, wakes per session at most (1-50); counted again after you write to it.',
    remindTypes: 'Custom: turn each of the 7 reminder kinds on or off (unset follows the level).',
    remindLoopThreshold: 'Custom: failures before "going in circles" (unset follows the level).',
    remindMaxRepeats: 'Custom: reminders per problem at most (unset follows the level).',
  },
}).volatile();
