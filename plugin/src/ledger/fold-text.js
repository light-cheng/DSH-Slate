/**
 * Readable text from Strata fold summaries and archives.
 *
 * An automatic digest is not prose: its topic reads "automatic digest (17 messages)" and its
 * body is one line per message, `- [user s00008] …`, `- [assistant s00022] …`, tool calls
 * (`→ read …`) with their output (`= …`, `[3 lines]`), and redaction placeholders such as
 * `[temp path]` or `{{ACCOUNT_x}}`. User messages may also carry what other plugins injected
 * (the skill catalog, Mem0 search results). None of that belongs in the overlay, the progress
 * recap, search, or a notice sent to the model. This module keeps what people said, in order.
 */

import { stripInlineMarkdown } from '../plain-text.js';

const AUTO_TOPIC_RE = /^(?:s\d+\s*[–—-]\s*s\d+\s+)?automatic digest\s*\((\d+)\s+messages?\)\s*$/i;
const RANGE_PREFIX_RE = /^s\d+\s*[–—-]\s*s\d+\s+/i;
// Strata fold checkpoint headers (full or truncated) and boilerplate lines that leak into T2/T3 summaries.
const FOLD_HEADER_RE = /(?:^|\s)(?:Fold|Automatic digest)\s+f\d+\s*·\s*T\d+(?:\s*·\s*(?:s\d+(?:\s*[–—-]\s*s?\d*)?|~?\d+(?:\s+[a-zA-Z]+(?:\s+folded)?)?|…))*(?:\s*·)?…?(?=\s|$)/gi;
const FOLD_CONTAINS_LINE_RE = /^[ \t]*Contains:\s*f\d+\s*\(T\d+\)[^\n]*$/gim;
const FOLD_CONTAINS_INLINE_RE = /(?:^|\s)Contains:\s*(?:f\d+\s*\(T\d+\)(?:\s*,\s*)?)+/gi;
const FOLD_RESTORE_LINE_RE = /^[ \t]*Restore:\s*decompress\([^)]*\)[^\n]*$/gim;
const FOLD_RESTORE_INLINE_RE = /(?:^|\s)Restore:\s*decompress\([^)]*\)/gi;
const FOLD_TOOL_HEADER_LINE_RE = /^[ \t]*Tool results folded here(?:\s*\([^)]*\))?:[^\n]*$/gim;
const FOLD_TOOL_HEADER_INLINE_RE = /(?:^|\s)Tool results folded here(?:\s*\([^)]*\))?:\s*/gi;
const FOLD_TOOL_ITEM_LINE_RE = /^[ \t]*-\s+\[(?!user\b|assistant\b)[A-Za-z0-9_:-]{2,}\]\s+[^\n]*$/gim;
const FOLD_SUBTOPIC_PREFIX_RE = /(?:^|\s)Topic:\s*(?:(?:s\d+\s*[–—-]\s*s?\d+\s+)?automatic digest\s*\(\d+\s+messages?\)\s*|(?:s\d+\s*[–—-]\s*s?\d+\s+)?)?/gi;
// Marker-only parenthesized groups removed before individual marker replacement so `([path])` never leaves `()`.
const EMPTY_MARKER_PARENS_RE = /[(（]\s*(?:(?:<(?:home|tmp|temp|path|user)>(?:\[path\])?|\[(?:temp path|path|home|redacted[^\]\n]{0,40}|secret|email|token|url)\]|\{\{[A-Z][A-Z0-9_]{0,40}(?:_[^}\s]{0,40})?\}\})[\s,，;；/]*)+[)）]/gi;
const PATH_PLACEHOLDER_PARENS_RE = /[(（]\s*(?:(?:<(?:home|tmp|temp|path|user)>(?:\[path\])?|\[(?:temp path|path|home)\])[\s,，;；/]*)+\s*[)）]/gi;
const PATH_PLACEHOLDER_RES = [
  /\[(?:temp path|path|home)\]/gi,
  /<(?:home|tmp|temp|path|user)>(?:\[path\])?/gi,
];
// Speaker / nested-fold markers that start a new message inside a digest (one line or flattened).
const SEGMENT_RE = /(?:^|\s)-\s+(?:\[(user|assistant)\s+s\d+\]|\((?:fold|card)\s+[^)]*\))\s*/gi;
// A tool call: on its own indented line, or (flattened to one line) an arrow followed by a tool
// name. Prose arrows such as 「从 A -> B 迁移」 are not tool calls.
const TOOL_START_RE = /(?:^|\n)[ \t]*(?:→|->)\s+\S|\s(?:→|->)\s+(?:read|write|edit|multi_?edit|bash|shell|grep|glob|ls|find|fetch|search|web_search|web_fetch|apply_patch|todo_?write|task|mcp__\S+|[a-z][a-z0-9]*_[a-z0-9_]+)(?=\s|$)/;
/** Bounds before cleaning: Strata summaries and archives have no length cap of their own. */
const MAX_SUMMARY_IN = 20000;
const MAX_ARCHIVE_IN = 200000;
const MARKER_RES = [
  /\[(?:user|assistant|tool)\s+s\d+\]/gi,
  /\[(?:temp path|path|home|redacted[^\]\n]{0,40}|secret|email|token|url)\]/gi,
  /<(?:home|tmp|temp|path|user)>(?:\[path\])?/gi,
  /\[\d+\s+lines?\]/gi,
  /\{\{[A-Z][A-Z0-9_]{0,40}(?:_[^}\s]{0,40})?\}\}/g,
  /…\s*\(\d+\s+lines in all;[^)]*\)/gi,
  /\[strata:[^\]]*\]/gi,
  /<\/?(?:system-reminder|compacted-summary|skills?|available_skills)[^>]*>/gi,
  // The Host's time-context note, injected as a user message before a step.
  /Time sampled while preparing turn \d+,\s*step \d+:\s*\S+/gi,
  /Browser time zone for this request:[^\n]*?(?:in this zone|dates and times)\./gi,
  /Elapsed since the preceding [^:\n]{1,40}:[^\n]*?\./gi,
];
// Text other plugins or the host put into a user message: never the user's own words.
const SLATE_NOTICE_RE = /【Slate (?:自动提醒|自动交接|项目交接)|\[Slate (?:auto-reminder|auto-handoff|project handoff)|【(?:接力自上一个对话|上个对话进度)|\[(?:Handoff from previous chat|Previous chat progress)/i;
const RELAY_BOILERPLATE_RE = /^\s*(?:请直接基于以下进度配合用户的新指示，无需复述这段交接内容[。.]?|Continue from this progress based on the user's new request; no need to repeat this handoff[。.]?)\s*$/i;
const NOISE_RES = [
  /\[mem0:[0-9a-f]{4,}/i,
  /\bmem0_(?:update|add|search|delete|get)\b/i,
  /\bUpdated memory [0-9a-f]{4,}/i,
  /`[a-z0-9][a-z0-9_.:-]{0,60}`\s*:\s*Use (?:when|this|for)\b/i,
  /^\s*(?:available skills|skill catalog|skills? you can use)\s*:/i,
  SLATE_NOTICE_RE,
];
// Tool output (`= …`) or a tool call (`→ …`) on its own line: noise in a digest or archive only;
// a written summary may start a line with an arrow.
const TOOL_LINE_RE = /^\s*(?:=|→|->)\s/;

// Tool output kept in an archive node: numbered file lines, read wrappers, exit codes, stack traces,
// JSON, diffs or shell prompts.
const TOOL_OUTPUT_LINE_RE = /^\s*(?:\d+\s*[:|]\s|<\/?(?:path|type|content)>|\[(?:exit code: \d+|stderr)\]|Traceback|\s*at\s+\S+\s+\(|[{[]\s*["{\[]|[+-]{3}\s|@@\s|\$\s+\S|>>>\s|(?:import|export|const|let|var|function|def|class|return)\b[^。，]*[;{(=]\s*$|[})\];]+\s*$)/;

/** True when most lines of a message look like tool output or code rather than prose. */
export function looksLikeToolOutput(text) {
  const lines = String(text ?? '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  const hits = lines.filter((l) => TOOL_OUTPUT_LINE_RE.test(l)).length;
  return TOOL_OUTPUT_LINE_RE.test(lines[0]) || hits * 2 >= lines.length;
}

/** `{ count }` when the topic is Strata's automatic-digest label, else null. */
export function autoDigestTopic(topic) {
  const m = AUTO_TOPIC_RE.exec(String(topic ?? '').trim());
  return m ? { count: Number(m[1]) || 0 } : null;
}

/** Strip Strata fold checkpoint headers, boilerplate lines, and sub-topic prefixes. */
export function stripStrataFoldMeta(text, { stripSubTopic = true } = {}) {
  let out = String(text ?? '')
    .replace(FOLD_TOOL_ITEM_LINE_RE, '')
    .replace(FOLD_TOOL_HEADER_LINE_RE, '')
    .replace(FOLD_CONTAINS_LINE_RE, '')
    .replace(FOLD_RESTORE_LINE_RE, '')
    .replace(FOLD_HEADER_RE, ' ')
    .replace(FOLD_CONTAINS_INLINE_RE, ' ')
    .replace(FOLD_RESTORE_INLINE_RE, ' ')
    .replace(FOLD_TOOL_HEADER_INLINE_RE, ' ');
  if (stripSubTopic) out = out.replace(FOLD_SUBTOPIC_PREFIX_RE, ' ');
  return out;
}

/** Strip OS-path placeholders and empty parens around them without touching `[REDACTED]`. */
export function stripFoldPathPlaceholders(text) {
  let out = String(text ?? '').replace(PATH_PLACEHOLDER_PARENS_RE, ' ');
  for (const re of PATH_PLACEHOLDER_RES) out = out.replace(re, ' ');
  return out
    .replace(/(?:^|(?<=\s))\(\s*\)(?=$|[\s，。！？,.;:：])|（\s*）/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ([，。；：、,.;:!?！？])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Strip markers and placeholders; collapse spaces. */
export function stripFoldMarkers(text) {
  let out = String(text ?? '').replace(EMPTY_MARKER_PARENS_RE, ' ');
  for (const re of MARKER_RES) out = out.replace(re, ' ');
  return out
    .replace(/`{1,3}\s*`{1,3}/g, ' ')
    .replace(/(?:^|(?<=\s))\(\s*\)(?=$|[\s，。！？,.;:：])|（\s*）/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ([，。；：、,.;:!?！？])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/^[\s\-–—•·,，;；:：]+/, '')
    .trim();
}

export function isFoldNoise(text) {
  const s = String(text ?? '');
  return NOISE_RES.some((re) => re.test(s));
}

function splitWrittenSegments(text) {
  const raw = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];
  const parts = raw
    .split(/\n[ \t]*\n+|\n(?=[ \t]*(?:[-*•·]|\d+[.)、])\s+)|(?<=[。！？!?;；\s])\s*(?=【[^】\n]{1,30}】)/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [raw];
}

/**
 * Split a digest into the messages people wrote: `[{ role, text }]`, tool calls and their
 * output dropped, injected text dropped. A non-digest summary is split into readable
 * paragraph / section items, cleaned.
 */
export function foldUtterances(raw, { strict = false } = {}) {
  const text = String(raw ?? '');
  const marks = [...text.matchAll(SEGMENT_RE)];
  const out = [];
  const push = (role, body, digest) => {
    const cleanedBody = !role ? stripStrataFoldMeta(body) : body;
    // In a digest, a message's own words end where its tool calls begin.
    const strictish = digest || strict;
    const toolAt = strictish ? cleanedBody.search(TOOL_START_RE) : -1;
    const words = toolAt >= 0 ? cleanedBody.slice(0, toolAt) : cleanedBody;
    let lines = words.split(/\n+/).filter((line) => line.trim());
    // A message carrying the skill catalog, Mem0 results, or a Slate notice was injected,
    // not written: drop it whole. A written summary only loses the offending lines.
    if (strictish && lines.some((line) => isFoldNoise(line))) return;
    const hadSlateHeader = lines.some((line) => SLATE_NOTICE_RE.test(line));
    lines = lines.filter((line) => !isFoldNoise(line) && !(hadSlateHeader && RELAY_BOILERPLATE_RE.test(line)) && !(strictish && TOOL_LINE_RE.test(line)));
    const clean = stripFoldMarkers(lines.join(' '));
    if (clean && /[\p{L}\p{N}]/u.test(clean)) out.push({ role, text: clean });
  };
  if (marks.length === 0) {
    const stripped = stripStrataFoldMeta(text);
    if (strict && stripped.split(/\n+/).some((line) => isFoldNoise(line))) return out;
    for (const seg of splitWrittenSegments(stripped)) {
      push('', seg, false);
    }
    return out;
  }
  // Words before the first speaker marker still belong to the digest.
  if (marks[0].index > 0) push('', text.slice(0, marks[0].index), false);
  for (let i = 0; i < marks.length; i += 1) {
    const start = marks[i].index + marks[i][0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const role = (marks[i][1] || '').toLowerCase();
    const body = text.slice(start, end);
    if (!role) {
      for (const seg of splitWrittenSegments(stripStrataFoldMeta(body))) {
        push('', seg, false);
      }
    } else {
      push(role, body, true);
    }
  }
  return out;
}

function clip(text, max) {
  const chars = Array.from(String(text ?? ''));
  if (chars.length <= max) return chars.join('');
  if (max <= 1) return chars.slice(0, max).join('');
  const limit = max - 1;
  const minCut = Math.floor(limit * 0.7);
  let cut = -1;
  for (let i = limit - 1; i >= minCut; i -= 1) {
    const ch = chars[i];
    if (ch === '\n' || ch === ' ' || ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?' || ch === ';' || ch === '；') {
      cut = i;
      break;
    }
  }
  if (cut > 0 && cut >= minCut) {
    const includeChar = chars[cut] !== ' ' && chars[cut] !== '\n';
    const head = chars.slice(0, includeChar ? cut + 1 : cut).join('').trimEnd();
    if (head) return `${head}…`;
  }
  return `${chars.slice(0, limit).join('').trimEnd()}…`;
}

function sentencesOf(text) {
  return String(text ?? '')
    .split(/(?<=[。！？!?；;])\s*|(?<=[.!?])\s+|\n+/)
    .map((x) => x.replace(/^[\s，,、；;：:·•\-–—]+|[\s，,、；;：:]+$/g, '').trim())
    .filter((x) => /[\p{L}\p{N}]/u.test(x));
}

function firstSentence(text, max) {
  return clip(sentencesOf(text)[0] || '', max);
}

function endSentence(text) {
  if (/[。！？!?.…]$/.test(text)) return text;
  return /[\u3400-\u9fff]/.test(text) ? `${text}。` : `${text}.`;
}

function joinSentences(list) {
  let out = '';
  for (const x of list) out = out && !/[。！？]$/.test(out) ? `${out} ${x}` : `${out}${x}`;
  return out;
}

/**
 * A readable topic and a 1–3 sentence summary from a digest's messages, without a model: the
 * first sentence of the first request, then where it went (the last request) and where it ended
 * (the last reply). Never the whole conversation strung together.
 */
export function digestTopicAndSummary(items) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && it.text);
  const users = list.filter((it) => it.role === 'user');
  const replies = list.filter((it) => it.role === 'assistant');
  const first = users[0] || list[0];
  if (!first) return { topic: '', summary: '' };
  const topic = firstSentence(first.text, 40).replace(/[。！？!?.]+$/u, '');
  const parts = [];
  const lastAsk = users.length > 1 ? users[users.length - 1] : (!users.length && list.length > 1 ? list[list.length - 1] : null);
  if (lastAsk) {
    const x = firstSentence(lastAsk.text, 80);
    if (x && x !== topic) parts.push(x);
  }
  const lastReply = replies[replies.length - 1];
  if (lastReply && lastReply !== lastAsk) {
    const x = firstSentence(lastReply.text, 80);
    if (x && !parts.includes(x)) parts.push(x);
  }
  if (!parts.length) {
    const x = firstSentence(first.text, 80);
    if (x) parts.push(x);
  }
  return { topic, summary: joinSentences(parts.slice(0, 3).map(endSentence)) };
}

/**
 * Clean a stored fold `{ topic, summary, bullets }`. An automatic digest gets the first thing
 * the user asked as its topic (or none, with `autoCount` for a localized label) and the
 * messages as bullets; a written summary keeps its words without markers or injected text.
 */
export function cleanFoldFields({ topic = '', summary = '', bullets = [], autoCount = 0, modelDigest = false } = {}) {
  const rawTopic = String(topic ?? '').slice(0, 2000);
  summary = String(summary ?? '').slice(0, MAX_SUMMARY_IN);
  bullets = (Array.isArray(bullets) ? bullets : []).slice(0, 50).map((b) => String(b ?? '').slice(0, 2000));
  const auto = autoDigestTopic(rawTopic);
  // Cleaning runs on every read and write: a count found earlier stays with the fold.
  const keptCount = auto ? auto.count : (Number.isInteger(autoCount) && autoCount > 0 ? autoCount : 0);
  const items = foldUtterances(summary);
  const said = items.map((it) => it.text);
  let cleanTopic = auto ? '' : stripFoldMarkers(stripStrataFoldMeta(rawTopic.replace(RANGE_PREFIX_RE, '')));
  if (isFoldNoise(cleanTopic)) cleanTopic = '';
  // A digest stored before 0.3.2 kept every message strung together with 「；」: read it as messages.
  const legacyDigest = !auto && keptCount > 0 && !modelDigest && summary.split('；').length >= 3;
  const digestItems = auto ? items : (legacyDigest ? summary.split('；').map((x) => ({ role: '', text: stripFoldMarkers(stripStrataFoldMeta(x)) })).filter((it) => it.text) : null);
  const digest = digestItems ? digestTopicAndSummary(digestItems) : null;
  if (auto) cleanTopic = digest.topic;
  const ownBullets = (Array.isArray(bullets) ? bullets : [])
    .flatMap((b) => splitWrittenSegments(stripStrataFoldMeta(b)).map((seg) => (isFoldNoise(seg) ? '' : stripFoldMarkers(seg))))
    .filter((b) => b && /[\p{L}\p{N}]/u.test(b));
  // Bullets cut from a digest line by line still carry its markers; rebuild them from the messages.
  const digestBullets = items.some((it) => it.role) || auto;
  const outBullets = (digestBullets ? said : (ownBullets.length ? ownBullets : said))
    .map((b) => clip(stripInlineMarkdown(b), 1200))
    .filter(Boolean)
    .slice(0, 12);
  const plain = (x) => stripInlineMarkdown(x).replace(/\s+/g, ' ').trim();
  if (!auto && !cleanTopic && rawTopic.trim()) {
    const firstReadable = outBullets[0] || said[0] || '';
    if (firstReadable) {
      cleanTopic = firstSentence(firstReadable, 40).replace(/[。！？!?.]+$/u, '');
    }
  }
  return {
    topic: clip(plain(cleanTopic), 120),
    summary: clip(plain(digest ? digest.summary : said.join(' ')), 4000),
    bullets: outBullets,
    ...(keptCount ? { autoCount: keptCount } : {}),
  };
}

/**
 * Archive text shown under "expand the original": one paragraph per message, labelled
 * by speaker, with tool output and injected text left out.
 */
export function cleanArchiveText(raw, { user = 'User', assistant = 'Assistant', topic = 'Topic' } = {}) {
  const text = String(raw ?? '').slice(0, MAX_ARCHIVE_IN);
  const firstLine = /^Topic:\s*([^\n]*)/i.exec(text);
  const head = [];
  if (firstLine) {
    const auto = autoDigestTopic(firstLine[1]);
    const t = auto ? '' : stripFoldMarkers(firstLine[1].replace(RANGE_PREFIX_RE, ''));
    if (t && !isFoldNoise(t)) head.push(`${topic}: ${t}`);
  }
  const body = firstLine ? text.slice(firstLine[0].length) : text;
  // Archived messages follow the summary as `[s00008 id] text` (tool output: `[tool id] …`);
  // when present they are the original, so the digest above them is not repeated.
  const NODE_RE = /^\[(s\d+|user|assistant|tool|node)(?:\s+([^\]\n]*))?\][ \t]*/gim;
  const nodes = [...body.matchAll(NODE_RE)];
  let items;
  if (nodes.length > 0) {
    items = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const kind = nodes[i][1].toLowerCase();
      const id = nodes[i][2] || '';
      const start = nodes[i].index + nodes[i][0].length;
      const end = i + 1 < nodes.length ? nodes[i + 1].index : body.length;
      if (kind === 'tool' || kind === 'node' || /^(?:call|tool)/i.test(id)) continue;
      const role = kind === 'user' || kind === 'assistant' ? kind : '';
      const nodeText = body.slice(start, end);
      // Tool results carry no speaker in the archive: leave out what reads as tool output or code.
      if (role !== 'user' && looksLikeToolOutput(nodeText)) continue;
      for (const it of foldUtterances(nodeText, { strict: true })) items.push({ role: it.role || role, text: it.text });
    }
  } else {
    items = foldUtterances(body);
  }
  const lines = items.map((it) => (it.role === 'user' ? `${user}: ${it.text}` : it.role === 'assistant' ? `${assistant}: ${it.text}` : it.text));
  return [...head, ...lines].join('\n\n').trim();
}
