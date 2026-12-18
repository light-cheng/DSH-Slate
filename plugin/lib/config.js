// The settings page's Config (dsh-slate row, SPEC §4.9.3). Kept apart so a
// schemastery failure leaves the plugin loading with built-in defaults
// (index.js imports this dynamically, like DSH-Strata gate.js). The settings
// page itself is drawn by the Client (src/settings-page.js); these
// descriptions document the keys for any generic config view.

import z from '@deepseek-ai/schemastery';
import {
  AUTONOMY_LEVELS,
  DEFAULT_SETTINGS, LEARN_FREQUENCIES, LEARN_MODEL_MODES, LEARN_MONTHLY_CAP_RANGE, LEARN_RUN_INPUT_CAP_RANGE, LEARN_RUN_OUTPUT_CAP_RANGE,
  OTHER_SESSION_ACTIONS, RECENT_DONE_HOURS_CHOICES, REFRESH_SECONDS_CHOICES,
} from '../src/settings.js';

const choice = (values, fallback) => z.union(values.map((v) => z.const(v))).default(fallback);

export const Config = z.object({
  refreshSeconds: choice(REFRESH_SECONDS_CHOICES, DEFAULT_SETTINGS.refreshSeconds).description('Check all sessions every N seconds; 0 = manual'),
  recentDoneHours: choice(RECENT_DONE_HOURS_CHOICES, DEFAULT_SETTINGS.recentDoneHours).description('Keep finished sessions in "recently done" for N hours'),
  dockEnabled: z.boolean().default(DEFAULT_SETTINGS.dockEnabled).description('Show in the status bar'),
  dockDetails: z.boolean().default(DEFAULT_SETTINGS.dockDetails).description('Status bar: always show the full sentence (display only)'),
  offerSaveToMemory: z.boolean().default(DEFAULT_SETTINGS.offerSaveToMemory).description('Offer to save finished sessions to memory'),
  autonomyLevel: choice(AUTONOMY_LEVELS, DEFAULT_SETTINGS.autonomyLevel).description('Project doc autonomy: auto | default | confirm'),
  handoffEnabled: z.boolean().default(DEFAULT_SETTINGS.handoffEnabled).description('Quietly hand off project context on the first turn of a new session'),
  otherSessionAction: choice(OTHER_SESSION_ACTIONS, DEFAULT_SETTINGS.otherSessionAction).description('When another session has a problem: board | send | spawn'),
  awaySummary: z.boolean().default(DEFAULT_SETTINGS.awaySummary).description('Show a summary when you come back'),
  learnEnabled: z.boolean().default(DEFAULT_SETTINGS.learnEnabled).description('Optional out-of-session rule learning (off by default)'),
  learnModelMode: choice(LEARN_MODEL_MODES, DEFAULT_SETTINGS.learnModelMode).description('Rule learning model mode: auto | default | custom'),
  learnDecisionBaseUrl: z.string().description('Custom OpenAI-compatible decision model base URL (optional)'),
  learnDecisionModel: z.string().description('Custom decision model ID (optional)'),
  learnDecisionApiKey: z.string().description('Custom decision model API key or environment variable name (optional, never logged)'),
  learnFrequency: choice(LEARN_FREQUENCIES, DEFAULT_SETTINGS.learnFrequency).description('Rule learning frequency: daily | 3days | weekly | manual'),
  learnOnSessionEnd: z.boolean().default(DEFAULT_SETTINGS.learnOnSessionEnd).description('Also trigger learning check after a session finishes'),
  learnDisableApplied: z.boolean().default(DEFAULT_SETTINGS.learnDisableApplied).description('Temporarily disable learned rules without deleting them'),
  learnRunInputCap: z.natural().min(LEARN_RUN_INPUT_CAP_RANGE[0]).max(LEARN_RUN_INPUT_CAP_RANGE[1]).default(DEFAULT_SETTINGS.learnRunInputCap).description('Maximum input tokens per learning run'),
  learnRunOutputCap: z.natural().min(LEARN_RUN_OUTPUT_CAP_RANGE[0]).max(LEARN_RUN_OUTPUT_CAP_RANGE[1]).default(DEFAULT_SETTINGS.learnRunOutputCap).description('Maximum output tokens per learning run'),
  learnMonthlyCap: z.natural().min(LEARN_MONTHLY_CAP_RANGE[0]).max(LEARN_MONTHLY_CAP_RANGE[1]).default(DEFAULT_SETTINGS.learnMonthlyCap).description('Maximum total tokens per month for rule learning'),
}).i18n({
  zh: {
    refreshSeconds: '刷新频率：10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动（0）。立即生效。',
    recentDoneHours: '近期完成保留：2 小时 / 24 小时 / 3 天。立即生效。',
    dockEnabled: '在底部栏显示。立即生效。',
    dockDetails: '底部栏显示详情：打开后底部栏一直显示完整详情；关闭时只显示简短状态，新提示会先停留 8 秒，再收进悬停时的浮窗。只影响显示。立即生效。',
    offerSaveToMemory: '允许把完成的会话存入记忆。',
    autonomyLevel: '项目文档自主度：全自动（auto）/ 默认（default，改 SPEC 须有用户原话）/ 每次都确认（confirm）。',
    handoffEnabled: '新对话首轮静默交接：开场自动带上当前阶段、已定约束和未决问题。',
    otherSessionAction: '其他会话出问题时：只标在项目板 / 发给那个会话 / 开新会话接手。',
    awaySummary: '回来时显示摘要。',
    learnEnabled: '规则学习：默认关闭；开启后在会话外分析误报与反馈，整理项目级规则。',
    learnModelMode: '整理模型模式：自动优先决策模型 / 跟随 DSH 默认模型（关思考）/ 手动配置。',
    learnDecisionBaseUrl: '自定义决策模型 Base URL（OpenAI 兼容接口，可选）。',
    learnDecisionModel: '自定义决策模型 ID（可选）。',
    learnDecisionApiKey: '自定义决策模型 API Key 或环境变量名（不入日志，可选）。',
    learnFrequency: '学习频率：每天 / 每 3 天 / 每周 / 仅手动。',
    learnOnSessionEnd: '会话结束后检查学习：关闭时仅按频率空闲整理。',
    learnDisableApplied: '先不用学到的规则：临时停用所有学到的规则，不删除历史。',
    learnRunInputCap: '单次整理输入 token 上限。',
    learnRunOutputCap: '单次整理输出 token 上限。',
    learnMonthlyCap: '每月规则学习 token 总上限。',
  },
  en: {
    refreshSeconds: 'Refresh: 10 s / 30 s / 60 s / 5 min / manual (0). Applies immediately.',
    recentDoneHours: 'Keep done for: 2 hours / 24 hours / 3 days. Applies immediately.',
    dockEnabled: 'Show in the status bar. Applies immediately.',
    dockDetails: 'Show details in the status bar: on, the status bar always shows the full details; off, it shows a short status, and a new notice stays for 8 seconds before moving into the hover card. Display only. Applies immediately.',
    offerSaveToMemory: 'Offer to save finished sessions to memory.',
    autonomyLevel: 'Project doc autonomy: auto | default (user quote required for SPEC) | confirm every change.',
    handoffEnabled: 'Quiet first-turn handoff: carry stage, agreed rules, and open items into new sessions.',
    otherSessionAction: 'When another session has a problem: board only / send to that session / start a new session.',
    awaySummary: 'Show a summary when you come back.',
    learnEnabled: 'Rule learning: off by default; when enabled, reviews false alarms out-of-session to refine project rules.',
    learnModelMode: 'Learning model mode: auto (prefer decision model) | default (DSH default, thinking off) | custom.',
    learnDecisionBaseUrl: 'Custom OpenAI-compatible decision model Base URL (optional).',
    learnDecisionModel: 'Custom decision model ID (optional).',
    learnDecisionApiKey: 'Custom decision model API key or env var name (never logged, optional).',
    learnFrequency: 'Learning frequency: daily / every 3 days / weekly / manual only.',
    learnOnSessionEnd: 'Check learning when a session finishes.',
    learnDisableApplied: 'Pause learned rules without deleting them.',
    learnRunInputCap: 'Max input tokens per learning run.',
    learnRunOutputCap: 'Max output tokens per learning run.',
    learnMonthlyCap: 'Max total tokens per month for rule learning.',
  },
}).volatile();
