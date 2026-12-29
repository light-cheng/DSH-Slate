/**
 * 0.3.10: Structured handoff summary for `startRelaySession` ("带着进度开新对话").
 *
 * Called ONLY when the user explicitly clicks "带着进度开新对话" (`startRelaySession` in rpc.js) —
 * NEVER inside the step hook. Prioritizes the decision model (`completeWithDecisionModel`) with
 * a hard 4500ms timeout and seamlessly falls back to `null` (deterministic extraction in relay.js)
 * whenever no model is configured, or on timeout, error, or invalid/empty JSON.
 */

import { completeWithDecisionModel } from '../learn/llm.js';
import { stripInlineMarkdown } from '../plain-text.js';
import { sanitizeHandoffText } from '../slate-context.js';

export const RELAY_SUMMARY_TIMEOUT_MS = 4500;
export const RELAY_PROMPT_MAX_CHARS = 4000;

const RELAY_SYSTEM_ZH = [
  '你要把上一个对话的进度整理成简洁、准确的交接 JSON，供新对话里的 AI 快速接手。',
  '只输出严格 JSON：{"goal":"...","done":["..."],"changed":["..."],"next":["..."]}',
  '规则：',
  '- 使用中文，自然简洁纯文本（不要 Markdown 标题或列表符号）。',
  '- 只写输入中能直接看出的事实，不编造、不猜测未发生的结果。',
  '- goal：1 句话说清上一个对话在做什么目标（<= 100 字）。',
  '- done：已完成的关键进展或结论（0–4 条，每条 <= 80 字）。',
  '- changed：刚改过的项目内相对路径文件及关键检查结果（0–6 条，保留项目内相对路径，不写外部绝对路径或密钥）。',
  '- next：接下来紧接着要做的步骤或未完待办（0–4 条，每条 <= 80 字）。',
].join('\n');

const RELAY_SYSTEM_EN = [
  'Summarize the previous chat into concise, accurate handoff JSON so an AI in a new chat can pick up cleanly.',
  'Output strict JSON only: {"goal":"...","done":["..."],"changed":["..."],"next":["..."]}',
  'Rules:',
  '- Use English, concise plain text (no Markdown headings or bullet markers).',
  '- Stick strictly to facts present in the input; never invent files, checks, or decisions.',
  '- goal: 1 short sentence stating what the previous chat was working on (<= 160 chars).',
  '- done: key completed progress or decisions (0–4 items, <= 120 chars each).',
  '- changed: project-relative files modified and recent check outcomes (0–6 items, keep repo-relative paths, never include external absolute paths or secrets).',
  '- next: immediate next steps or open todos (0–4 items, <= 120 chars each).',
].join('\n');

function hasCjk(text) {
  return /[\u3400-\u9fff]/.test(String(text || ''));
}

function hasReadableContent(text) {
  return /[\p{L}\p{N}]/u.test(
    String(text ?? '').replace(/\[(?:REDACTED|path|temp path|host temp file)\]/g, ''),
  );
}

function cleanField(text, maxChars, repoRoots) {
  const s = sanitizeHandoffText(stripInlineMarkdown(String(text ?? '')), { maxChars, repoRoots });
  return hasReadableContent(s) ? s : '';
}

function cleanList(items, maxItems, maxItemChars, repoRoots) {
  if (!Array.isArray(items)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const cleaned = cleanField(raw, maxItemChars, repoRoots);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function detectRelayLanguage({ sourceTitle = '', folds = [], recentTurns = [], todos = [], memories = [], locale = '' } = {}) {
  const samples = [
    sourceTitle,
    ...(Array.isArray(folds) ? folds.map((f) => `${f?.topic || ''} ${f?.summary || ''}`) : []),
    ...(Array.isArray(recentTurns) ? recentTurns.map((t) => `${t?.user || ''} ${t?.assistant || ''}`) : []),
    ...(Array.isArray(todos) ? todos.map((td) => (typeof td === 'string' ? td : td?.text || '')) : []),
    ...(Array.isArray(memories) ? memories.map((m) => (typeof m === 'string' ? m : m?.text || '')) : []),
  ].join(' ');
  if (hasCjk(samples)) return 'zh';
  if (/[A-Za-z]{2,}/.test(samples)) return 'en';
  return String(locale || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

/**
 * Build a sanitized, <= 4000-char prompt for the decision model.
 * Returns `''` when there is no substantive context to summarize.
 */
export function buildRelaySummaryPrompt({
  sourceTitle = '',
  folds = [],
  recentTurns = [],
  files = [],
  checks = [],
  todos = [],
  memories = [],
  repoRoots = [],
} = {}) {
  const blocks = [];
  const cleanTitle = cleanField(sourceTitle, 80, repoRoots);
  if (cleanTitle) blocks.push(`Title: ${cleanTitle}`);

  const foldEntries = [];
  for (const f of (Array.isArray(folds) ? folds : []).slice(0, 2)) {
    if (!f) continue;
    const topic = cleanField(f.topic || '', 100, repoRoots);
    const summary = cleanField(f.summary || '', 500, repoRoots);
    const body = topic && summary && !summary.includes(topic)
      ? `${topic}: ${summary}`
      : (summary || topic);
    if (body) foldEntries.push(`- ${body}`);
  }
  if (foldEntries.length > 0) blocks.push(`Folds:\n${foldEntries.join('\n')}`);

  const turnLines = [];
  for (const t of (Array.isArray(recentTurns) ? recentTurns : []).slice(-2)) {
    if (!t) continue;
    const u = cleanField(typeof t === 'string' ? t : (t.user || ''), 280, repoRoots);
    const a = cleanField(typeof t === 'string' ? '' : (t.assistant || ''), 320, repoRoots);
    if (u) turnLines.push(`User: ${u}`);
    if (a) turnLines.push(`Assistant: ${a}`);
  }
  if (turnLines.length > 0) blocks.push(`Recent turns:\n${turnLines.join('\n')}`);

  const fileList = cleanList(
    (Array.isArray(files) ? files : []).map((f) => (typeof f === 'string' ? f : f?.path || '')),
    8,
    140,
    repoRoots,
  );
  if (fileList.length > 0) blocks.push(`Changed files:\n${fileList.map((f) => `- ${f}`).join('\n')}`);

  const checkList = cleanList(
    (Array.isArray(checks) ? checks : []).map((c) => (typeof c === 'string' ? c : c?.text || c?.summary || '')),
    6,
    180,
    repoRoots,
  );
  if (checkList.length > 0) blocks.push(`Checks & commits:\n${checkList.map((c) => `- ${c}`).join('\n')}`);

  const todoList = cleanList(
    (Array.isArray(todos) ? todos : []).map((td) => (typeof td === 'string' ? td : (td && !td.done ? td.text : ''))),
    5,
    120,
    repoRoots,
  );
  if (todoList.length > 0) blocks.push(`Open todos:\n${todoList.map((td) => `- ${td}`).join('\n')}`);

  const memList = cleanList(
    (Array.isArray(memories) ? memories : []).map((m) => (typeof m === 'string' ? m : m?.text || '')),
    8,
    140,
    repoRoots,
  );
  if (memList.length > 0) blocks.push(`Project agreements:\n${memList.map((m) => `- ${m}`).join('\n')}`);

  // Must have at least some real session/project context beyond just a title.
  const hasPayload = foldEntries.length > 0 || turnLines.length > 0 || fileList.length > 0 || checkList.length > 0 || todoList.length > 0 || memList.length > 0;
  if (!hasPayload) return '';

  return sanitizeHandoffText(blocks.join('\n\n'), {
    maxChars: RELAY_PROMPT_MAX_CHARS,
    repoRoots,
    multiline: true,
  });
}

function validateModelJson(rawJson, repoRoots) {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) return null;
  const goal = cleanField(rawJson.goal, 240, repoRoots);
  const done = cleanList(rawJson.done, 6, 200, repoRoots);
  const changed = cleanList(rawJson.changed, 8, 200, repoRoots);
  const next = cleanList(rawJson.next, 6, 200, repoRoots);
  if (!goal && done.length === 0 && changed.length === 0 && next.length === 0) {
    return null;
  }
  return { goal, done, changed, next };
}

function withHardTimeout(promise, timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([
    promise.then((res) => ({ timedOut: false, res }), () => ({ timedOut: false, res: null })),
    timeout,
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Summarize the source session for a relay pack using the decision model (`4.5s` hard timeout).
 * Returns `{ goal, done, changed, next }` or `null` (no model, empty input, timeout, error, or invalid JSON).
 */
export async function summarizeRelayWithModel({
  ctx = null,
  settings = {},
  sourceTitle = '',
  folds = [],
  recentTurns = [],
  files = [],
  checks = [],
  todos = [],
  memories = [],
  locale = '',
  repoRoots = [],
  timeoutMs = RELAY_SUMMARY_TIMEOUT_MS,
  env,
  fetchImpl,
} = {}) {
  const prompt = buildRelaySummaryPrompt({
    sourceTitle,
    folds,
    recentTurns,
    files,
    checks,
    todos,
    memories,
    repoRoots,
  });
  if (!prompt) return null;

  const lang = detectRelayLanguage({ sourceTitle, folds, recentTurns, todos, memories, locale });
  const system = lang === 'zh' ? RELAY_SYSTEM_ZH : RELAY_SYSTEM_EN;
  const limitMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : RELAY_SUMMARY_TIMEOUT_MS;

  const outcome = await withHardTimeout(
    completeWithDecisionModel({
      ctx,
      settings,
      system,
      prompt,
      maxTokens: 500,
      timeoutMs: limitMs,
      env,
      fetchImpl,
    }),
    limitMs,
  );
  if (!outcome || outcome.timedOut || !outcome.res) return null;
  return validateModelJson(outcome.res.json, repoRoots);
}
