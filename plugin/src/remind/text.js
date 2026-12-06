/**
 * Reminder wording (SPEC §2.11.2 rules 1–3, §2.11.7; gate X16).
 *
 * - The first line is always the fixed declaration; it is never truncated.
 * - Each reminder is ≤ 120 tokens: Strata `countTokens` when present, else ceil(chars / 3).
 *   Over the limit, the file list and the command shrink first, then the fact sentence.
 * - Facts plus one optional suggestion. No orders to delete / revert / push, no internal
 *   terms, and no preference-like wording ("the user wants / always / from now on") that a
 *   memory plugin could pick up as a user preference (§3.6.1 M1).
 * - Project-relative paths only; absolute paths are never placed in a reminder.
 * - Language follows the session's latest user message: any CJK character → zh, else en.
 */

import { randomUUID } from 'node:crypto';
import { hiddenTempPathNote, redactLine } from '../redact.js';

export const REMINDER_MAX_TOKENS = 120;
export const DECLARATION = Object.freeze({
  zh: '【Slate 自动提醒，不是用户发的】',
  en: '[Slate auto-reminder, not from the user]',
});
export const NOTICE_SOURCE_KIND = 'dsh-slate';
export const NOTICE_FORM = 'notice';

export const KIND_NAMES = Object.freeze({
  zh: Object.freeze({ failing: '测试未通过', stale: '改后没重测', gap: '没跑测试', loop: '反复重试', conflict: '多个会话改同一文件', regress: '测试又失败', relay: '该写交接了', recon: '该勾清单了' }),
  en: Object.freeze({ failing: 'Tests not passing', stale: 'Not retested after changes', gap: 'No tests run', loop: 'Retrying over and over', conflict: 'Same file, several sessions', regress: 'Tests failing again', relay: 'Time to write a hand-off', recon: 'Time to tick the checklist' }),
});

/**
 * `{turn}` in gap / recon (user 2026-12-03): "this turn" when the reminder stops the turn
 * from ending (turn-stopping gate), "last turn" when it is delivered with a later turn.
 */
export const TURN_WORDS = Object.freeze({
  zh: Object.freeze({ this: '这一轮', last: '上一轮' }),
  en: Object.freeze({ this: 'this turn', last: 'last turn' }),
});

/** §2.11.7 bodies, `{…}` placeholders. The head of each is the kind's name (KIND_NAMES). */
export const TEMPLATES = Object.freeze({
  zh: Object.freeze({
    failing: '测试未通过：`{runner}` {time} 失败（exit {code}），之后没有再通过。请先看失败原因，修好后重跑；如果这次失败在预期之内，请直接说明。',
    stale: '改后没重测：`{cmd}` 在 {time} 通过后，你又改了 {files}。之前的结果可能不再成立；如果改动影响行为，请重跑后再报告。',
    gap: '没跑测试：{turn}改了 {files}，之后没有跑过测试或构建。报告完成前请先跑相关验证；确实不需要的话请说明原因。',
    loop: '反复重试：`{runner}` 已经失败 {n} 次，参数换过也没过。请先停下来看失败原因，换个思路，不要再小改参数重试。',
    conflict: '多个会话改同一文件：会话「{other}」在 {time} 也改了 {file}。继续改之前请先看清对方的改动，避免互相覆盖。',
    regress: '测试又失败：`{runner}` 在会话「{other}」{time} 通过，这里失败了。可能是本会话的改动造成了回归，请先确认。',
    relay: '该写交接了：上下文快到 Strata 的折叠线了。请把目前的进展、没做完的事和下一步写成一段交接（项目已有交接文档就写在那里），方便之后接上。',
    recon: '该勾清单了：{turn}验证通过了。如果完成了 {file} 里的某一项，请把它改成 `- [x]`。Slate 只读，不会替你改。',
  }),
  en: Object.freeze({
    failing: 'Tests not passing: `{runner}` failed at {time} (exit {code}) and has not passed since. Read the failure, fix it and rerun; if the failure is expected, say so.',
    stale: 'Not retested after changes: `{cmd}` passed at {time}, then you changed {files}. That result may no longer hold; if the change affects behaviour, rerun it before reporting.',
    gap: 'No tests run: {files} changed {turn} and nothing was tested or built afterwards. Run the relevant check before reporting done, or say why none is needed.',
    loop: 'Retrying over and over: `{runner}` has failed {n} times with different arguments. Stop and read the failure, then try a different approach instead of tweaking arguments.',
    conflict: 'Same file, several sessions: session "{other}" also changed {file} at {time}. Check its change before you continue, so neither overwrites the other.',
    regress: 'Tests failing again: `{runner}` passed in session "{other}" at {time} but fails here. Check whether a change in this session caused it.',
    relay: 'Time to write a hand-off: context is close to Strata\'s fold line. Write a short hand-off with progress, open items and next steps (in the project\'s hand-off doc if it has one).',
    recon: 'Time to tick the checklist: checks passed {turn}. If you finished an item in {file}, mark it `- [x]`. Slate is read-only and will not edit it for you.',
  }),
});

/**
 * gap when the turn was checked before its last edits (user 2026-12-05): `params.afterCheck`
 * selects these, and `{files}` lists only what changed after that check. Same head.
 */
export const AFTER_CHECK_TEMPLATES = Object.freeze({
  zh: Object.freeze({ gap: '没跑测试：{turn}最后一次验证之后又改了 {files}，之后没有再跑测试或构建。报告完成前请先跑相关验证；确实不需要的话请说明原因。' }),
  en: Object.freeze({ gap: 'No tests run: {files} changed {turn} after the last check, and nothing was tested or built since. Run the relevant check before reporting done, or say why none is needed.' }),
});

const AFTER_CHECK_SUMMARIES = Object.freeze({
  zh: Object.freeze({ gap: '最后一次验证之后又改了 {files}' }),
  en: Object.freeze({ gap: 'Changed {files} after the last check' }),
});

/** Short board summaries (≤ 80 chars, facts only; §2.11.6). */
const SUMMARIES = Object.freeze({
  zh: Object.freeze({
    failing: '{runner} 失败（exit {code}），之后没再通过',
    stale: '改了 {files}，还在用改动前 {cmd} 的通过结果',
    gap: '改了 {files}，之后没有跑验证',
    loop: '{runner} 换了参数仍失败 {n} 次',
    conflict: '和「{other}」同时改了 {file}',
    regress: '{runner} 在「{other}」通过，这里失败',
    relay: '上下文快到折叠线，提醒写交接',
    recon: '验证通过，提醒勾选 {file}',
  }),
  en: Object.freeze({
    failing: '{runner} failed (exit {code}), not passed since',
    stale: 'Changed {files} after {cmd} passed',
    gap: 'Changed {files}, no check afterwards',
    loop: '{runner} failed {n} times with new arguments',
    conflict: 'Also changed {file} in "{other}"',
    regress: '{runner} passed in "{other}", fails here',
    relay: 'Context near the fold line, asked for a hand-off',
    recon: 'Checks passed, asked to tick {file}',
  }),
});

/** Response result texts (§2.11.6), by code. */
export const RESPONSE_TEXTS = Object.freeze({
  zh: Object.freeze({
    'rerun-pass': '已重跑，通过 ✓',
    'rerun-fail': '已重跑，未通过',
    'check-pass': '已补跑，通过 ✓',
    'check-fail': '已补跑，未通过',
    fixed: '已修复，通过 ✓',
    'model-replied': '模型已回复，没重跑',
    stopped: '已停手',
    handoff: '已写交接 ✓',
    ticked: '已勾选 ✓',
    lapsed: '已失效',
    none: '模型未回应',
    escalated: '提醒 {n} 次没回应 → 转给你了',
    replied: '你已在会话里回应',
    acknowledged: '你已确认',
  }),
  en: Object.freeze({
    'rerun-pass': 'Rerun, passed ✓',
    'rerun-fail': 'Rerun, failed',
    'check-pass': 'Checked, passed ✓',
    'check-fail': 'Checked, failed',
    fixed: 'Fixed, passed ✓',
    'model-replied': 'Model replied without rerunning',
    stopped: 'Stopped',
    handoff: 'Hand-off written ✓',
    ticked: 'Ticked ✓',
    lapsed: 'No longer applies',
    none: "Model didn't respond",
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

function fileList(files, lang, { maxFiles = 3, maxLen = 60 } = {}) {
  const list = (Array.isArray(files) ? files : []).map((f) => safe(f, maxLen)).filter(Boolean);
  if (list.length === 0) return lang === 'zh' ? '一些文件' : 'some files';
  const shown = list.slice(0, maxFiles);
  const rest = list.length - shown.length;
  if (lang === 'zh') return `${shown.join('、')}${rest > 0 ? ` 等 ${list.length} 个文件` : ''}`;
  return `${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}

export function formatClock(ms) {
  const d = new Date(typeof ms === 'number' && ms > 0 ? ms : Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `{code}` (failing): the exit code, `?` when the result carried none. */
function exitCodeText(code) {
  return Number.isInteger(code) ? String(code) : '?';
}

function fill(template, values) {
  return template.replace(/\{([a-z]+)\}/g, (_m, k) => (values[k] === undefined ? '' : String(values[k])));
}

/** Truncation steps tried in order until the reminder fits (rule 1). */
const SHRINK_STEPS = Object.freeze([
  { maxFiles: 3, maxLen: 60, cmd: 80, other: 40 },
  { maxFiles: 2, maxLen: 40, cmd: 60, other: 30 },
  { maxFiles: 1, maxLen: 32, cmd: 40, other: 24 },
  { maxFiles: 1, maxLen: 20, cmd: 24, other: 16 },
]);

/**
 * Render a reminder body (declaration + fact + suggestion) within the token limit.
 * @param {string} kind one of the eight kinds
 * @param {{ cmd?: string, runner?: string, time?: number, files?: string[], file?: string, other?: string, n?: number, code?: number, turn?: 'this'|'last', afterCheck?: boolean }} params
 * @param {'zh'|'en'} lang
 * @param {(text: string) => number} [count]
 * @returns {string}
 */
export function renderReminder(kind, params = {}, lang = 'en', count = fallbackTokens) {
  const L = lang === 'zh' ? 'zh' : 'en';
  const template = (params.afterCheck === true && AFTER_CHECK_TEMPLATES[L][kind]) || TEMPLATES[L][kind];
  if (!template) throw new Error(`unknown reminder kind: ${kind}`);
  const head = DECLARATION[L];
  // §5.6 (0.2.3): the command shown may carry a hidden temp path; the short note keeps the 120-token budget.
  const shown = template.includes('{runner}') ? (params.runner || params.cmd) : (template.includes('{cmd}') ? params.cmd : '');
  const note = hiddenTempPathNote(redactLine(String(shown ?? ''), 400), { lang: L, short: true });
  const tail = note ? (L === 'zh' ? note : ` ${note}`) : '';
  let text = '';
  for (const step of SHRINK_STEPS) {
    const body = fill(template, {
      cmd: safe(params.cmd, step.cmd),
      runner: safe(params.runner || params.cmd, step.cmd),
      time: formatClock(params.time),
      files: fileList(params.files, L, step),
      file: safe(params.file, step.maxLen),
      other: safe(params.other, step.other) || (L === 'zh' ? '另一个会话' : 'another session'),
      n: Number.isFinite(params.n) ? params.n : '',
      code: exitCodeText(params.code),
      turn: TURN_WORDS[L][params.turn === 'this' ? 'this' : 'last'],
    }) + tail;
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
  const template = (params.afterCheck === true && AFTER_CHECK_SUMMARIES[L][kind]) || SUMMARIES[L][kind] || '';
  const text = fill(template, {
    cmd: safe(params.cmd, 40),
    runner: safe(params.runner || params.cmd, 40),
    files: fileList(params.files, L, { maxFiles: 2, maxLen: 32 }),
    file: safe(params.file, 40),
    other: safe(params.other, 24) || (L === 'zh' ? '另一个会话' : 'another session'),
    n: Number.isFinite(params.n) ? params.n : '',
    code: exitCodeText(params.code),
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
