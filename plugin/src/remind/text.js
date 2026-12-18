/**
 * Reminder wording (SPEC §2.11.2 rules 1–3, §2.11.7; gate X16).
 *
 * - The first line is always the fixed declaration; it is never truncated.
 * - Each reminder is ≤ 120 tokens: Strata `countTokens` when present, else ceil(chars / 3).
 *   Over the limit, the file name and the other session's title shrink first, then the
 *   fact sentence.
 * - Facts plus one optional suggestion. No orders to delete / revert / push, no internal
 *   terms, and no preference-like wording ("the user wants / always / from now on") that a
 *   memory plugin could pick up as a user preference (§3.6.1 M1).
 * - Project-relative paths only; absolute paths are never placed in a reminder.
 * - Language follows the session's latest user message: any CJK character → zh, else en.
 */

import { randomUUID } from 'node:crypto';
import { redactLine } from '../redact.js';

export const REMINDER_MAX_TOKENS = 120;
export const DECLARATION = Object.freeze({
  zh: '【Slate 自动提醒，不是用户发的】',
  en: '[Slate auto-reminder, not from the user]',
});
export const NOTICE_SOURCE_KIND = 'dsh-slate';
export const NOTICE_FORM = 'notice';

export const KIND_NAMES = Object.freeze({
  zh: Object.freeze({ conflict: '多个会话改同一文件', relay: '该写交接了' }),
  en: Object.freeze({ conflict: 'Same file, several sessions', relay: 'Time to write a hand-off' }),
});

/** §2.11.7 bodies, `{…}` placeholders. The head of each is the kind's name (KIND_NAMES). */
export const TEMPLATES = Object.freeze({
  zh: Object.freeze({
    conflict: '多个会话改同一文件：会话「{other}」在 {time} 也改了 {file}。继续改之前请先看清对方的改动，避免互相覆盖。',
    relay: '该写交接了：上下文快到 Strata 的折叠线了。请把目前的进展、没做完的事和下一步写成一段交接（项目已有交接文档就写在那里），方便之后接上。',
  }),
  en: Object.freeze({
    conflict: 'Same file, several sessions: session "{other}" also changed {file} at {time}. Check its change before you continue, so neither overwrites the other.',
    relay: 'Time to write a hand-off: context is close to Strata\'s fold line. Write a short hand-off with progress, open items and next steps (in the project\'s hand-off doc if it has one).',
  }),
});

/** Short board summaries (≤ 80 chars, facts only; §2.11.6). */
const SUMMARIES = Object.freeze({
  zh: Object.freeze({
    conflict: '和「{other}」同时改了 {file}',
    relay: '上下文快到折叠线，提醒写交接',
  }),
  en: Object.freeze({
    conflict: 'Also changed {file} in "{other}"',
    relay: 'Context near the fold line, asked for a hand-off',
  }),
});

/** Response result texts (§2.11.6), by code. */
export const RESPONSE_TEXTS = Object.freeze({
  zh: Object.freeze({
    stopped: '已停手',
    handoff: '已写交接 ✓',
    lapsed: '已失效',
    escalated: '提醒 {n} 次没回应 → 转给你了',
    replied: '你已在会话里回应',
    acknowledged: '你已确认',
  }),
  en: Object.freeze({
    stopped: 'Stopped',
    handoff: 'Hand-off written ✓',
    lapsed: 'No longer applies',
    escalated: 'Reminded {n}×, no response → handed to you',
    replied: 'You replied in the session',
    acknowledged: 'Marked as seen',
  }),
});

/** Language of a user message: zh when it contains a CJK character, else en (§2.11.7). */
export function detectLang(text) {
  return /[㐀-鿿豈-﫿]/.test(String(text || '')) ? 'zh' : 'en';
}

export function fallbackTokens(text) {
  return Math.ceil(Array.from(String(text || '')).length / 3);
}

/** A token counter: Strata `countTokens` when it works, else the conservative estimate. */
export function tokenCounter(strataCount) {
  return (text) => {
    if (typeof strataCount === 'function') {
      try {
        const n = strataCount(text);
        if (typeof n === 'number' && Number.isFinite(n) && n >= 0) return Math.max(n, 0);
      } catch {
        // fall back
      }
    }
    return fallbackTokens(text);
  };
}

const ABS_PATH = /(?:^|[\s"'`(「])(?:\/(?!\/)[^\s"'`)」]+|[A-Za-z]:[\\/][^\s"'`)」]*|\\\\[^\s"'`)」]+|~[\\/][^\s"'`)」]*)/;
/** Whether text carries an absolute (or home-relative) path — never allowed in a reminder. */
export function hasAbsolutePath(text) {
  return ABS_PATH.test(String(text || ''));
}

function clip(text, max) {
  const chars = Array.from(String(text || ''));
  return chars.length > max ? `${chars.slice(0, Math.max(1, max - 1)).join('')}…` : chars.join('');
}

/** A placeholder value made safe: one line, redacted, no absolute path. */
function safe(value, max) {
  let s = redactLine(String(value ?? ''), 400);
  if (hasAbsolutePath(` ${s}`)) s = s.replace(/(?:\/(?!\/)|[A-Za-z]:[\\/]|\\\\|~[\\/])[^\s"'`)」]*/g, (m) => m.split(/[\\/]/).filter(Boolean).pop() || '…');
  return clip(s, max);
}

export function formatClock(ms) {
  const d = new Date(typeof ms === 'number' && ms > 0 ? ms : Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fill(template, values) {
  return template.replace(/\{([a-z]+)\}/g, (_m, k) => (values[k] === undefined ? '' : String(values[k])));
}

/** Truncation steps tried in order until the reminder fits (rule 1). */
const SHRINK_STEPS = Object.freeze([
  { maxLen: 60, other: 40 },
  { maxLen: 40, other: 30 },
  { maxLen: 32, other: 24 },
  { maxLen: 20, other: 16 },
]);

/**
 * Render a reminder body (declaration + fact + suggestion) within the token limit.
 * @param {string} kind `conflict` or `relay`
 * @param {{ time?: number, file?: string, other?: string }} params
 * @param {'zh'|'en'} lang
 * @param {(text: string) => number} [count]
 * @returns {string}
 */
export function renderReminder(kind, params = {}, lang = 'en', count = fallbackTokens) {
  const L = lang === 'zh' ? 'zh' : 'en';
  const template = TEMPLATES[L][kind];
  if (!template) throw new Error(`unknown reminder kind: ${kind}`);
  const head = DECLARATION[L];
  let text = '';
  for (const step of SHRINK_STEPS) {
    const body = fill(template, {
      time: formatClock(params.time),
      file: safe(params.file, step.maxLen),
      other: safe(params.other, step.other) || (L === 'zh' ? '另一个会话' : 'another session'),
    });
    text = `${head}\n${body}`;
    if (count(text) <= REMINDER_MAX_TOKENS) return text;
  }
  // Last resort: cut the body, never the declaration.
  const chars = Array.from(text.slice(head.length + 1));
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (count(`${head}\n${chars.slice(0, mid).join('')}…`) <= REMINDER_MAX_TOKENS) lo = mid;
    else hi = mid - 1;
  }
  return `${head}\n${chars.slice(0, lo).join('')}…`;
}

/** Board summary (≤ 80 chars, redacted, project-relative only). */
export function renderSummary(kind, params = {}, lang = 'en') {
  const L = lang === 'zh' ? 'zh' : 'en';
  const template = SUMMARIES[L][kind] || '';
  const text = fill(template, {
    file: safe(params.file, 40),
    other: safe(params.other, 24) || (L === 'zh' ? '另一个会话' : 'another session'),
  });
  return clip(text, 80);
}

/** A response result text by code (`escalated` takes `{ n }`). */
export function responseText(code, lang = 'en', n = 0) {
  const L = lang === 'zh' ? 'zh' : 'en';
  const t = RESPONSE_TEXTS[L][code];
  return t ? t.replace('{n}', String(n)) : '';
}

/**
 * The host message for a reminder (P21): `role: 'user'`, `source.kind: 'dsh-slate'`,
 * `form: 'notice'`, with the one-line summary the conversation shows as a folded row.
 * Built in plain JS and frozen; the id lets Slate recognise delivery later.
 */
export function buildNotice({ id, kind, text, lang = 'en', summary }) {
  const L = lang === 'zh' ? 'zh' : 'en';
  const folded = typeof summary === 'string' && summary ? summary : `Slate · ${KIND_NAMES[L][kind] || kind}`;
  const msg = {
    id: typeof id === 'string' && id ? id : randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: String(text) }],
    source: { kind: NOTICE_SOURCE_KIND, form: NOTICE_FORM, summary: folded },
  };
  Object.freeze(msg.content[0]);
  Object.freeze(msg.content);
  Object.freeze(msg.source);
  return Object.freeze(msg);
}

/** Whether a message is a plugin notice (any plugin), and whether it is Slate's own. */
export function noticeOwner(message) {
  const src = message?.source;
  if (!src || src.form !== NOTICE_FORM) return null;
  return src.kind === NOTICE_SOURCE_KIND ? 'slate' : 'other';
}
