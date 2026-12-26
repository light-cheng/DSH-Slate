/**
 * Corrections in a manual fold summary → 边聊边记 project memories.
 *
 * 0.3.2: this used to keep its own "project rules". It now writes only through the 边聊边记 ledger
 * (`applyLedgerOps`), so a correction is one project memory: undoable from the undo bar, eligible
 * for 写入全局记忆, and never stored a second time when the chat line already recorded it.
 *
 * What it adds over the chat-line ledger: a manual Strata fold summary is longer than one chat line
 * and states corrections in the AI's own words, so it gets one model call that sees the existing
 * memories. Strictly zero LLM calls when 边聊边记 is off, when no correction cues appear (including
 * questions), or during automatic Strata folds (the caller passes manual folds only).
 * Never calls `ctx.llm` or `.stream(` directly (gate X22).
 */

import { createHash } from 'node:crypto';
import { sanitizeExportText } from '../slate-context.js';
import {
  completeCustomLearningJson,
  completeLearningJson,
  resolveLlmServicesFromCtx,
  resolveRuleLearningTarget,
} from './llm.js';
import { applyLedgerOps, bigramCoverage, validateLedgerOps } from '../ledger/auto-ledger.js';

export { resolveRuleLearningTarget };

const CORRECTION_CUE_RE = /(?:不要(?:再|默认|使用|直接)?|别(?:再|用|默认|动|这么)|禁止|严禁|记住(?:以后)?|以后(?:都|别|不要|记住|必须|统一|一律)|始终(?:使用|先|走)|必须先|切勿|don['’]?t\s+(?:use|default|run|modify|edit|assume)|do\s+not\s+(?:use|default|run|modify|edit|assume)|never\s+(?:use|run|commit|modify)|stop\s+(?:using|running)|from\s+now\s+on|always\s+(?:use|run|check)|remember\s+(?:not\s+to|to))/i;

const QUESTION_INQUIRY_RE = /(?:[?？]|要不要|是否|行不行|好不好|可不可以|能不能|怎么|为什么|\b(?:should\s+(?:we|i)|could\s+(?:we|i)|would\s+(?:you|we)|do\s+we\s+need|why\s+not|is\s+it\s+ok|can\s+(?:we|i))\b)/i;

const GENERIC_PLATITUDE_RE = /^(?:write clean code|be careful|test your code|follow best practices|always verify|仔细检查|保持代码整洁|多写测试)$/i;

/**
 * Pure zero-LLM check for explicit user corrections / project rules.
 * Filters out fenced code examples and question/inquiry prompts.
 * @param {unknown} text
 * @returns {boolean}
 */
export function looksLikeRuleCorrection(text) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (raw.length < 6) return false;
  // Strip fenced code blocks, markdown blockquotes (> ...), inline code (single/multi backticks), and paired quoted examples/citations.
  const withoutQuoted = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/(`+)[\s\S]*?\1/g, ' ')
    .replace(/「[\s\S]*?」/g, ' ')
    .replace(/『[\s\S]*?』/g, ' ')
    .replace(/“[\s\S]*?”/g, ' ')
    .replace(/‘[\s\S]*?’/g, ' ')
    .replace(/"[\s\S]*?"/g, ' ')
    .replace(/(?<![A-Za-z0-9_])'(?:\\'|(?<=[A-Za-z0-9])'(?=[A-Za-z0-9])|[^'])*?'(?![A-Za-z0-9_])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (withoutQuoted.length < 4) return false;
  if (QUESTION_INQUIRY_RE.test(withoutQuoted)) return false;
  return CORRECTION_CUE_RE.test(withoutQuoted);
}

// ---- Rules that share most of their letters but say something else (`Use npm` / `Do not use npm`) ----

const NEGATION = String.raw`\b(?:do|does|did|is|are|was|should|must|may|can|could|will|would)\s+not\b|\b\w+n['’]t\b|\b(?:cannot|never|no|without|avoid|stop|disallow(?:ed)?|forbid(?:den)?|prohibit(?:ed)?|ban(?:ned)?)\b|不(?:要|用|使用|准|能|许|得|可以?|再|应该?|该|必|需要?|允许|走|跑|写|改|加|提交|直接)|无需|禁止|禁用|严禁|切勿|请勿|避免|停止|停用|(?<![特分区级类个性告识判辨差])别(?![名的人处])`;
const NEGATION_RE = new RegExp(NEGATION, 'i');
const NEGATION_ALL_RE = new RegExp(NEGATION, 'gi');
// The words before these stand, the words after them do not (`Use pnpm, not npm`).
const CONTRAST_RE = /\b(?:instead\s+of|rather\s+than)\b|而不是|而非|(?<!\b(?:do|does|did|is|are|was|should|must|may|can|could|will|would)\s)\bnot\b/i;
const CLAUSE_RE = /[,，;；。.!！?？、\n](?!\w)|[，；。！？、]|\b(?:but|instead(?!\s+of))\b|而是|但是?|改用|换成/i;
const FILLER_WORDS = new Set('a an the to of in on at by as it its for from with and or we you i this that these those is are be do does did not always please must should will can use uses used using run runs all any every when only just project rule allowed permitted ok okay default'.split(' '));
const FILLER_CJK_RE = /以后|今后|始终|总是|一定要?|必须|应该|需要|记得|请|都|统一|一律|默认|可以|允许|使用|采用|一直|务必|[用的了是要在时]/g;
const MEASURE_RE = /(?:\d+(?:\.\d+)*|[零〇一二两三四五六七八九十百千万半]+)(?=\s*(?:个|条|行|次|天|周|月|年|小时|分钟|秒|位|倍|级|层|人|份|字|%))/g;
const OPPOSITES = [
  [/\benabl\w+|启用|开启|打开/i, /\bdisabl\w+|禁用|停用|关闭|关掉/i],
  [/\ballow\w*|允许/i, /\b(?:disallow|forbid|den[yi]|block)\w*|禁止|不允许/i],
  [/\bbefore\b|之前|前(?!端|缀|面)/i, /\bafter\b|之后|后(?!端|缀|面|台)/i],
  [/\bwith\b/i, /\bwithout\b/i],
];

/** Content words of a stretch of text: Latin / digit words, and character pairs of Chinese runs. */
function contentWords(text) {
  const out = new Set();
  const s = String(text).toLowerCase();
  for (const w of s.match(/[a-z0-9]+(?:[._/@:-]+[a-z0-9]+)*/g) || []) if (!FILLER_WORDS.has(w)) out.add(w);
  for (const run of s.replace(FILLER_CJK_RE, ' ').match(/[\u3400-\u9FFF]+/g) || []) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i < run.length - 1; i += 1) out.add(run.slice(i, i + 2));
  }
  return out;
}

/** What a rule asks for (`wants`) and rules out (`bars`). A word on both sides says nothing. */
function stanceOf(text) {
  const wants = new Set();
  const bars = new Set();
  for (const clause of String(text).split(CLAUSE_RE)) {
    if (!clause) continue;
    const no = NEGATION_RE.exec(clause);
    const contrast = CONTRAST_RE.exec(clause);
    const hit = contrast && (!no || contrast.index < no.index) ? contrast : no;
    if (!hit) {
      for (const w of contentWords(clause)) wants.add(w);
      continue;
    }
    const before = contentWords(clause.slice(0, hit.index));
    const after = contentWords(clause.slice(hit.index + hit[0].length));
    for (const w of after) bars.add(w);
    if (hit === contrast) for (const w of before) wants.add(w);
    // `npm is not allowed`: nothing follows, so it is about what came before.
    else if (after.size === 0) for (const w of before) bars.add(w);
  }
  for (const w of [...wants]) {
    if (!bars.has(w)) continue;
    wants.delete(w);
    bars.delete(w);
  }
  return { wants, bars };
}

const only = (a, b) => [...a].filter((x) => !b.has(x));
const sameWord = (a, b) => a === b || (!/\d/.test(a + b) && a.slice(0, 4) === b.slice(0, 4) && Math.min(a.length, b.length) >= 4);
const latinWords = (text) => new Set([...contentWords(text)].filter((w) => /[a-z0-9]/.test(w)));
const valuesOf = (text) => new Set([...(String(text).match(/\d+(?:\.\d+)*/g) || []), ...(String(text).match(MEASURE_RE) || [])]);

/** The two texts are the same sentence with one Chinese word swapped (`红色主题` / `蓝色主题`). */
function swapsOneWord(a, b) {
  // 不要 / 禁止 are the same instruction; opposite ones were told apart before this.
  const [x, y] = [a, b].map((t) => String(t).toLowerCase().replace(NEGATION_ALL_RE, '').replace(FILLER_CJK_RE, '').replace(/[\s\p{P}\p{S}]+/gu, ''));
  let head = 0;
  while (head < Math.min(x.length, y.length) && x[head] === y[head]) head += 1;
  let tail = 0;
  while (tail < Math.min(x.length, y.length) - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail += 1;
  const [p, q] = [x.slice(head, x.length - tail), y.slice(head, y.length - tail)];
  return /^[\u3400-\u9FFF]{1,6}$/.test(p) && /^[\u3400-\u9FFF]{1,6}$/.test(q);
}

/**
 * True when `text` is not a restatement of `other`: it rules out what the other asks for (or the
 * reverse), or names another tool, port, version or amount. When in doubt the answer is true: one
 * entry too many can be deleted, a lost correction cannot be found again.
 */
export function saysOtherwise(text, other) {
  const [a, b] = [stanceOf(text), stanceOf(other)];
  if ([...a.wants].some((w) => b.bars.has(w)) || [...a.bars].some((w) => b.wants.has(w))) return true;
  for (const [x, y] of OPPOSITES) {
    const [ax, ay, bx, by] = [x.test(text) && !y.test(text), y.test(text), x.test(other) && !y.test(other), y.test(other)];
    if ((ax && by) || (ay && bx)) return true;
  }
  if (only(valuesOf(text), valuesOf(other)).length) return true;
  const [la, lb] = [latinWords(text), latinWords(other)];
  const [newer, older] = [only(la, lb), only(lb, la)];
  if (newer.some((w) => !older.some((o) => sameWord(w, o))) && older.some((o) => !newer.some((w) => sameWord(w, o)))) return true;
  return swapsOneWord(text, other);
}

/** A candidate that restates an active memory in other words (0..1 bigram overlap either way). */
export const NEAR_DUPLICATE_COVERAGE = 0.7;

export function isNearDuplicateMemory(text, memories = []) {
  for (const m of memories) {
    if (!m || m.active === false || !m.text) continue;
    if (Math.max(bigramCoverage(text, m.text), bigramCoverage(m.text, text)) < NEAR_DUPLICATE_COVERAGE) continue;
    if (!saysOtherwise(text, m.text)) return true;
  }
  return false;
}

/**
 * Turn the corrections in `text` (a manual fold summary) into 边聊边记 project memories.
 * Returns `{ ok, skipped?, added, activities, llmCalls, targetKind? }`; `added` are the memory texts.
 * `deps` are the ledger deps (`isPromoted`, `emitSuperseded`) passed on to `applyLedgerOps`.
 */
export async function extractProjectRulesFromText({
  ctx,
  settings = {},
  projectId,
  text,
  existingRules = [],
  managedStore = null,
  sessionId = '',
  deps = {},
  seenHashes = null,
  env,
  fetchImpl,
} = {}) {
  const skip = (reason) => ({ ok: true, skipped: reason, added: [], activities: [], llmCalls: 0 });
  if (managedStore?.getPrefsSync?.().autoLedger === false) return skip('auto-ledger-off');
  const pid = typeof projectId === 'string' ? projectId.trim() : '';
  if (!pid) return skip('no-project');
  if (!looksLikeRuleCorrection(text)) return skip('no-correction-cue');
  const safeText = sanitizeExportText(text, 1200);
  if (!safeText) return skip('empty-text');
  const digest = createHash('sha256').update(`${pid}:${safeText}`).digest('hex').slice(0, 16);
  if (seenHashes?.has(digest)) return skip('deduped');

  const services = resolveLlmServicesFromCtx(ctx);
  const target = resolveRuleLearningTarget(services, settings, env);
  if (!target) return skip('no-model');

  if (seenHashes) {
    seenHashes.add(digest);
    while (seenHashes.size > 400) seenHashes.delete(seenHashes.keys().next().value);
  }

  let memories = Array.isArray(existingRules) ? existingRules : [];
  if (managedStore?.readProject) {
    try {
      const own = (await managedStore.readProject(pid)).rules;
      const snap = managedStore.getSnapshot?.(pid);
      // A project with docs in the repo: the snapshot also holds the rules written there.
      memories = (snap?.docsDetected && Array.isArray(snap.rules) ? snap.rules : own) || memories;
    } catch {
      // Keep the caller's list.
    }
  }
  const active = memories.filter((m) => m && m.active !== false && m.text);

  const system = [
    'Extract only concrete, project-specific engineering rules stated as explicit user corrections, prohibitions, or persistent preferences.',
    'Do NOT invent generic coding advice. Do NOT repeat a rule that one of the existing project memories already states, even in other words.',
    'If no new concrete project rule is stated, return {"rules":[]}.',
    'Output strict JSON: {"rules":[{"text":"<concise rule <=120 chars, no file system paths or secrets>"}]}.',
  ].join('\n');

  const prompt = [
    'Existing project memories:',
    ...(active.length ? active.slice(-30).map((m) => `- ${sanitizeExportText(m.text, 120)}`) : ['(none)']),
    '',
    `User feedback / session correction (redacted):\n${safeText}`,
  ].join('\n');

  let rawRules;
  try {
    const res = target.kind === 'custom'
      ? await completeCustomLearningJson({
          baseUrl: target.baseUrl,
          model: target.model,
          apiKey: target.apiKey,
          system,
          prompt,
          maxTokens: 280,
          timeoutMs: 20_000,
          env,
          fetchImpl,
        })
      : await completeLearningJson(services, {
          system,
          prompt,
          maxTokens: 280,
          temperature: 0,
          timeoutMs: 20_000,
          selection: target.kind === 'host'
            ? { provider: target.provider, model: target.model }
            : undefined,
          providerWaitMs: 250,
        });
    rawRules = Array.isArray(res?.json?.rules) ? res.json.rules : [];
  } catch {
    return { ok: false, added: [], activities: [], llmCalls: 1, targetKind: target.kind, reason: 'llm-error' };
  }

  const candidates = [];
  for (const candidate of rawRules.slice(0, 3)) {
    const clean = sanitizeExportText(typeof candidate === 'string' ? candidate : candidate?.text, 160);
    if (!clean || clean.length < 6 || GENERIC_PLATITUDE_RE.test(clean)) continue;
    if (isNearDuplicateMemory(clean, [...active, ...candidates.map((c) => ({ text: c.text }))])) continue;
    candidates.push({ op: 'add_memory', text: clean });
  }
  const ops = validateLedgerOps(candidates, { memories: active });
  if (!ops.length) return { ok: true, added: [], activities: [], llmCalls: 1, targetKind: target.kind };
  if (!managedStore) return { ok: true, added: ops.map((o) => o.text), activities: [], llmCalls: 1, targetKind: target.kind };
  try {
    const activities = await applyLedgerOps({ managedStore, projectId: pid, sessionId, ops, deps });
    return { ok: true, added: activities.map((a) => a.text), activities, llmCalls: 1, targetKind: target.kind };
  } catch {
    return { ok: false, added: [], activities: [], llmCalls: 1, targetKind: target.kind, reason: 'write-failed' };
  }
}
