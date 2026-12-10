/**
 * Anchor extraction, privacy redaction, miss-evidence verification, and prompt
 * assembly for DSH-Slate optional rule learning (FR-37, AC-48).
 *
 * Redaction invariant (AC-48):
 *   Secrets, temp paths, project roots, home directory, and other absolute paths
 *   are ALWAYS redacted BEFORE any tail/head truncation, so sensitive tokens
 *   straddling a truncation boundary can never leak.
 */

import { cleanRel, FILE_TOOL_NAMES, fileToolPathOf, toProjectRelative } from '../files.js';
import { countsAsCheck, SHELL_TOOL_NAMES } from '../observer.js';
import { homeToTilde, redactBlock, redactSecrets } from '../redact.js';

export const MAX_REPLY_CHARS = 600;
export const MAX_ANCHOR_REPLY_CHARS = 2000;
export const MAX_USER_CHARS = 300;
export const MAX_CMD_CHARS = 400;
export const MAX_RESULT_CHARS = 1000;

const MAX_REDACT_INPUT_BYTES = 2 * 1024 * 1024;
const REPLY_TRUNC_PREFIX = '…（截断）';
const WINDOW_STEPS = 6;
const MAX_MISS_ANCHORS = 5;
const RESULT_TAIL_LINES = 20;

export const MISS_KEYWORDS_RE = /(?:没(?:有)?(?:跑|做|重跑|重新)?(?:测试|验证|检查|构建|编译)|(?:忘|漏)(?:了)?(?:跑|测|验证|检查)|(?:测试|构建|编译|检查)(?:没过|没通过|失败|报错|挂了|坏了|通不过|跑不过)|(?:报错|挂了|出错了|坏了|不通过|编译不过|跑不通|有\s*bug)|(?:didn['’]?t|did\s+not|forgot\s+to)\s+(?:run|test|verify|check|build)|(?:not\s+tested|tests?\s+fail(?:ed|ing)?|build\s+fail(?:ed|ing)?|still\s+failing|doesn['’]?t\s+compile|does\s+not\s+compile|compile\s+error|syntax\s+error|broken))/i;

const EXCLUDED_EVENT_TYPES = new Set([
  'request/context',
  'request/header',
  'system/message',
  'runtime-context',
  'runtime/context',
]);

const FILE_URI_RE = /(?<![\w.+-])file:\/\/[^\s"'`()<>[\]{}|;&,]+/gi;
const WIN_ABS_PATH_RE = /(?<![\w\\])[A-Za-z]:[\\/][^\s"'`()<>[\]{}|;&,]+/g;
const POSIX_ROOT_PATH_RE = /(?<![\w.~:/\\-])\/(?:Users|home|root|etc|var|opt|usr|srv|mnt|media|Volumes|Applications|Library|System|private|proc|sys|dev|bin|sbin|lib)(?:\/[^\s"'`()<>[\]{}|;&,:]+)*/g;
const POSIX_MULTI_ABS_RE = /(?<![\w.~:/\\-])\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._@+-]+)+/g;

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceProjectRoots(text, projectRoots = []) {
  let out = String(text ?? '');
  if (!out || !Array.isArray(projectRoots) || projectRoots.length === 0) return out;
  const variants = new Set();
  for (const raw of projectRoots) {
    const clean = String(raw || '').trim().replace(/[\\/]+$/, '');
    if (!clean || clean.length < 2) continue;
    variants.add(clean);
    const tilde = homeToTilde(clean);
    if (tilde && tilde !== clean) variants.add(tilde);
    if (clean.includes('\\')) variants.add(clean.replace(/\\/g, '/'));
  }
  const sorted = [...variants].sort((a, b) => b.length - a.length);
  for (const root of sorted) {
    const reWithSlash = new RegExp(`${escapeRegExp(root)}[\\\\/]`, 'g');
    out = out.replace(reWithSlash, '');
    const reExact = new RegExp(`${escapeRegExp(root)}(?![\\w./\\\\-])`, 'g');
    out = out.replace(reExact, '.');
  }
  return out;
}

function replaceOtherAbsPaths(text) {
  let out = String(text ?? '');
  if (!out) return out;
  out = out.replace(FILE_URI_RE, '<path>');
  out = out.replace(WIN_ABS_PATH_RE, '<path>');
  out = out.replace(POSIX_ROOT_PATH_RE, '<path>');
  out = out.replace(POSIX_MULTI_ABS_RE, '<path>');
  return out;
}

/**
 * Full privacy redaction pipeline (no truncation):
 * 1. Secret patterns first (on untouched full text)
 * 2. Project roots → project-relative paths
 * 3. `redactBlock` (secrets + host temp paths + home → `~`)
 * 4. Any remaining absolute paths → `<path>`
 */
function redactPrivacyText(text, projectRoots = []) {
  const raw = String(text ?? '');
  if (!raw) return '';
  const secretsRedacted = redactSecrets(raw);
  const rootsStripped = replaceProjectRoots(secretsRedacted, projectRoots);
  const { content } = redactBlock(rootsStripped, MAX_REDACT_INPUT_BYTES);
  const rootsAgain = replaceProjectRoots(content, projectRoots);
  return replaceOtherAbsPaths(rootsAgain);
}

function clampHeadChars(text, maxChars) {
  const chars = Array.from(String(text ?? ''));
  if (chars.length <= maxChars) return chars.join('');
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

/**
 * Redact an assistant reply FIRST, THEN tail-truncate to `maxChars` characters,
 * prepending `'…（截断）'` when truncated (AC-48).
 *
 * @param {unknown} text
 * @param {{ projectRoots?: string[], maxChars?: number }} [opts]
 * @returns {string}
 */
export function redactAndTruncateReply(text, { projectRoots = [], maxChars = MAX_REPLY_CHARS } = {}) {
  const cleaned = redactPrivacyText(text, projectRoots);
  const chars = Array.from(cleaned);
  const limit = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : MAX_REPLY_CHARS;
  if (chars.length <= limit) return cleaned;
  const prefixChars = Array.from(REPLY_TRUNC_PREFIX);
  if (limit <= prefixChars.length) return chars.slice(-limit).join('');
  const keep = limit - prefixChars.length;
  return `${REPLY_TRUNC_PREFIX}${chars.slice(-keep).join('')}`;
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && (b.type === 'text' || typeof b.text === 'string'))
    .map((b) => String(b.text ?? ''))
    .join('\n');
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function eventSourceKind(event) {
  return (
    event?.source?.kind
    ?? event?.data?.source?.kind
    ?? event?.data?.message?.source?.kind
    ?? event?.message?.source?.kind
    ?? ''
  );
}

function eventText(event) {
  if (typeof event?.text === 'string') return event.text;
  if (typeof event?.data?.text === 'string') return event.data.text;
  if (event?.content !== undefined) return textOfContent(event.content);
  if (event?.data?.content !== undefined) return textOfContent(event.data.content);
  if (event?.data?.message?.content !== undefined) return textOfContent(event.data.message.content);
  if (event?.message?.content !== undefined) return textOfContent(event.message.content);
  return '';
}

function eventTimestamp(event) {
  for (const v of [event?.at, event?.ts, event?.timestamp, event?.data?.at, event?.data?.ts]) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v) {
      const parsed = Date.parse(v);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function eventToolName(event) {
  return String(
    event?.name
    ?? event?.tool
    ?? event?.toolName
    ?? event?.data?.name
    ?? event?.data?.tool
    ?? event?.data?.message?.toolName
    ?? event?.data?.message?.source?.toolName
    ?? '',
  );
}

function eventShellCommand(event) {
  const args = parseArgs(event?.arguments ?? event?.args ?? event?.data?.arguments ?? event?.data?.args);
  const direct = event?.command ?? event?.data?.command;
  if (typeof direct === 'string' && direct.trim()) return direct;
  for (const key of ['command', 'cmd', 'script']) {
    if (typeof args[key] === 'string' && args[key].trim()) return args[key];
  }
  return '';
}

function eventExitCode(event) {
  for (const v of [
    event?.exitCode,
    event?.code,
    event?.data?.exitCode,
    event?.data?.code,
    event?.data?.message?.exitCode,
    event?.data?.message?.metadata?.exitCode,
  ]) {
    if (Number.isInteger(v)) return v;
  }
  const output = eventResultOutput(event);
  const m = output.match(/(?:^|\n)(?:exit(?:\s+code)?|Exit code)\s*[:=]\s*(-?\d+)/i);
  return m ? Number(m[1]) : null;
}

function eventResultOutput(event) {
  if (typeof event?.output === 'string') return event.output;
  if (typeof event?.data?.output === 'string') return event.data.output;
  if (typeof event?.result === 'string') return event.result;
  return eventText(event);
}

function eventCallId(event) {
  return String(
    event?.callId
    ?? event?.toolCallId
    ?? event?.data?.callId
    ?? event?.data?.toolCallId
    ?? event?.data?.message?.toolCallId
    ?? event?.data?.message?.source?.callId
    ?? event?.data?.message?.callId
    ?? '',
  );
}

function eventTurnReasonKind(event) {
  const r = event?.reason ?? event?.data?.reason;
  if (typeof r === 'string') return r;
  if (r && typeof r === 'object' && typeof r.kind === 'string') return r.kind;
  return '';
}

function isExcludedSession(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.isSubagent === true || session.subagent === true || session.machine === true) return true;
  const kind = String(session.kind ?? session.role ?? session.source ?? '').toLowerCase();
  if (kind === 'subagent' || kind === 'machine' || kind === 'maintenance') return true;
  if (typeof session.parentAgentId === 'string' && session.parentAgentId) return true;
  if (typeof session.purpose === 'string' && session.purpose.trim()) return true;
  return false;
}

function formatWriteEditPath(event, projectRoots, sessionCwd) {
  const data = event?.data && typeof event.data === 'object' ? event.data : event;
  const rawPath = fileToolPathOf(data)
    || String(parseArgs(data?.arguments ?? data?.args)?.file_path ?? parseArgs(data?.arguments ?? data?.args)?.path ?? data?.file_path ?? data?.path ?? '').trim();
  if (!rawPath) return '';
  for (const root of projectRoots) {
    const rel = toProjectRelative(rawPath, { cwd: sessionCwd || root, root });
    if (rel) return rel;
  }
  const stripped = replaceProjectRoots(rawPath, projectRoots);
  if (stripped && !stripped.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(stripped) && !stripped.startsWith('~')) {
    return cleanRel(stripped);
  }
  return '';
}

/**
 * Classify and sanitize one raw session event against the AC-48 whitelist.
 * Returns `null` if the event must be excluded.
 */
function sanitizeEvent(rawEvent, rawIndex, { projectRoots, sessionCwd, shellCallIds }) {
  if (!rawEvent || typeof rawEvent !== 'object') return null;
  const type = String(rawEvent.type || '');
  if (!type || EXCLUDED_EVENT_TYPES.has(type)) return null;

  const sourceKind = String(eventSourceKind(rawEvent) || '');
  if (sourceKind === 'runtime-context' || rawEvent.form === 'runtime-context') return null;

  const at = eventTimestamp(rawEvent);

  if (type === 'user/message') {
    if (sourceKind === 'user') {
      const redacted = redactPrivacyText(eventText(rawEvent), projectRoots).replace(/\s+/g, ' ').trim();
      return {
        rawIndex,
        type: 'user/message',
        sourceKind: 'user',
        at,
        text: clampHeadChars(redacted, MAX_USER_CHARS),
      };
    }
    if (sourceKind === 'dsh-slate') {
      const redacted = redactPrivacyText(eventText(rawEvent), projectRoots).trim();
      return {
        rawIndex,
        type: 'user/message',
        sourceKind: 'dsh-slate',
        at,
        text: redacted,
      };
    }
    // Exclude notices from all other plugins and system-injected user messages.
    return null;
  }

  if (type === 'assistant/message') {
    const rawText = eventText(rawEvent);
    const fullRedacted = redactPrivacyText(rawText, projectRoots);
    const originalChars = Array.from(fullRedacted).length;
    const text = redactAndTruncateReply(rawText, { projectRoots, maxChars: MAX_REPLY_CHARS });
    return {
      rawIndex,
      type: 'assistant/message',
      sourceKind: 'assistant',
      contextOnly: true,
      at,
      text,
      originalChars,
    };
  }

  if (type === 'tool/call') {
    const name = eventToolName(rawEvent);
    if (SHELL_TOOL_NAMES.has(name)) {
      const callId = eventCallId(rawEvent);
      if (callId) shellCallIds.add(callId);
      const rawCmd = eventShellCommand(rawEvent);
      const redactedCmd = redactPrivacyText(rawCmd, projectRoots).replace(/\s+/g, ' ').trim();
      const command = clampHeadChars(redactedCmd, MAX_CMD_CHARS);
      return {
        rawIndex,
        type: 'tool/call',
        tool: name,
        toolKind: 'shell',
        callId,
        at,
        command,
        checkTier: countsAsCheck(rawCmd)?.tier || null,
      };
    }
    if (FILE_TOOL_NAMES.has(name)) {
      // ONLY project-relative path; NEVER include file contents or patch payloads.
      const relPath = formatWriteEditPath(rawEvent, projectRoots, sessionCwd);
      if (!relPath) return null;
      return {
        rawIndex,
        type: 'tool/call',
        tool: name,
        toolKind: 'file',
        at,
        path: relPath,
      };
    }
    return null;
  }

  if (type === 'tool/result') {
    const name = eventToolName(rawEvent);
    const callId = eventCallId(rawEvent);
    const isShell = SHELL_TOOL_NAMES.has(name) || (callId && shellCallIds.has(callId)) || rawEvent.toolKind === 'shell';
    if (!isShell) return null;
    const exitCode = eventExitCode(rawEvent);
    const rawOut = eventResultOutput(rawEvent);
    const redactedOut = redactPrivacyText(rawOut, projectRoots);
    const lines = redactedOut.split(/\r?\n/);
    const tail = lines.slice(-RESULT_TAIL_LINES).join('\n');
    const output = clampHeadChars(tail, MAX_RESULT_CHARS);
    return {
      rawIndex,
      type: 'tool/result',
      toolKind: 'shell',
      callId,
      at,
      exitCode,
      output,
    };
  }

  if (type === 'turn/start') {
    return {
      rawIndex,
      type: 'turn/start',
      at,
      reasonKind: eventTurnReasonKind(rawEvent),
    };
  }

  if (type === 'turn/end') {
    return {
      rawIndex,
      type: 'turn/end',
      at,
      reasonKind: eventTurnReasonKind(rawEvent),
    };
  }

  return null;
}

function sanitizeSessionEvents(rawEvents, { projectRoots, sessionCwd }) {
  const shellCallIds = new Set();
  const list = Array.isArray(rawEvents) ? rawEvents : [];
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const clean = sanitizeEvent(list[i], i, { projectRoots, sessionCwd, shellCallIds });
    if (clean) out.push(clean);
  }
  return out;
}

/**
 * Enforce MAX_ANCHOR_REPLY_CHARS (2000) across assistant/message events in one anchor:
 * prioritize replies closest AFTER the anchor, then closest BEFORE.
 * Overflowing replies are replaced with `'模型回复 N 字（略）'`.
 */
function applyAssistantBudget(windowEvents, anchorPos) {
  const assistantIndices = [];
  for (let i = 0; i < windowEvents.length; i += 1) {
    if (windowEvents[i].type === 'assistant/message') {
      assistantIndices.push({
        idx: i,
        isAfter: i >= anchorPos,
        dist: Math.abs(i - anchorPos),
      });
    }
  }
  assistantIndices.sort((a, b) => {
    if (a.isAfter !== b.isAfter) return a.isAfter ? -1 : 1;
    return a.dist - b.dist;
  });

  let remaining = MAX_ANCHOR_REPLY_CHARS;
  const kept = new Set();
  for (const item of assistantIndices) {
    const ev = windowEvents[item.idx];
    const len = Array.from(ev.text || '').length;
    if (len <= remaining) {
      remaining -= len;
      kept.add(item.idx);
    }
  }

  return windowEvents.map((ev, idx) => {
    if (ev.type !== 'assistant/message') return { ...ev };
    if (kept.has(idx)) {
      const { originalChars: _oc, ...rest } = ev;
      return rest;
    }
    const n = ev.originalChars ?? Array.from(ev.text || '').length;
    const { originalChars: _oc, ...rest } = ev;
    return {
      ...rest,
      text: `模型回复 ${n} 字（略）`,
      omitted: true,
    };
  });
}

function findAnchorIndexInSanitized(sanitized, { at = 0, causeId = '', rawIndex = -1 } = {}) {
  if (!sanitized.length) return -1;
  if (rawIndex >= 0) {
    const exact = sanitized.findIndex((e) => e.rawIndex === rawIndex);
    if (exact >= 0) return exact;
    const nearest = sanitized.findIndex((e) => e.rawIndex >= rawIndex);
    if (nearest >= 0) return nearest;
    return sanitized.length - 1;
  }
  if (causeId) {
    const bySlate = sanitized.findIndex((e) => e.type === 'user/message' && e.sourceKind === 'dsh-slate' && e.text.includes(causeId));
    if (bySlate >= 0) return bySlate;
  }
  if (at > 0) {
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < sanitized.length; i += 1) {
      if (sanitized[i].at > 0) {
        const diff = Math.abs(sanitized[i].at - at);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
    }
    if (bestDiff < Infinity) return bestIdx;
  }
  const lastNotice = [...sanitized].map((e, i) => [e, i]).reverse().find(([e]) => e.type === 'user/message' && e.sourceKind === 'dsh-slate');
  if (lastNotice) return lastNotice[1];
  return sanitized.length - 1;
}

function resolveProjectWatermark(watermarks, projectId) {
  if (!watermarks || typeof watermarks !== 'object') return { lastReminderAt: 0, lastFeedbackId: '' };
  const p = (projectId && watermarks.projects?.[projectId]) || watermarks;
  return {
    lastReminderAt: Number(p?.lastReminderAt) || 0,
    lastFeedbackId: typeof p?.lastFeedbackId === 'string' ? p.lastFeedbackId : '',
  };
}

function resolveSessionWatermarkSeq(watermarks, sessionId) {
  if (!watermarks || typeof watermarks !== 'object') return -1;
  const s = watermarks.sessions?.[sessionId] || watermarks[sessionId];
  return Number.isFinite(Number(s?.seq)) ? Number(s.seq) : -1;
}

function detectMissCandidates(sanitized, sessionId, reminderEntries, wmSeq) {
  const out = [];
  const sessionReminders = reminderEntries.filter((r) => r.sessionId === sessionId);
  let turnStartIdx = -1;
  let turnHasFileEdit = false;
  let turnHasSlateNotice = false;
  let turnStartAt = 0;

  for (let i = 0; i < sanitized.length; i += 1) {
    const ev = sanitized[i];
    if (ev.type === 'turn/start') {
      turnStartIdx = i;
      turnHasFileEdit = false;
      turnHasSlateNotice = false;
      turnStartAt = ev.at;
      continue;
    }
    if (turnStartIdx >= 0) {
      if (ev.type === 'tool/call' && ev.toolKind === 'file') {
        turnHasFileEdit = true;
      } else if (ev.type === 'user/message' && ev.sourceKind === 'dsh-slate') {
        turnHasSlateNotice = true;
      }
    }
    if (ev.type === 'turn/end') {
      const done = !ev.reasonKind || ev.reasonKind === 'done' || ev.reasonKind === 'completed' || ev.reasonKind === 'stop';
      const pastWatermark = wmSeq < 0 || ev.rawIndex > wmSeq;
      if (done && pastWatermark && turnHasFileEdit && !turnHasSlateNotice) {
        const hasLogReminder = sessionReminders.some((r) => {
          if (!r.at || (!turnStartAt && !ev.at)) return false;
          const lo = turnStartAt || (ev.at - 60_000);
          const hi = (ev.at || turnStartAt) + 5_000;
          return r.at >= lo && r.at <= hi;
        });
        if (!hasLogReminder) {
          // Look forward for a user message matching MISS_KEYWORDS_RE with no A-tier check in between.
          let sawATierCheck = false;
          for (let j = i + 1; j < Math.min(sanitized.length, i + 1 + WINDOW_STEPS); j += 1) {
            const next = sanitized[j];
            if (next.type === 'tool/call' && next.toolKind === 'shell' && next.checkTier === 'A') {
              sawATierCheck = true;
              break;
            }
            if (next.type === 'user/message' && next.sourceKind === 'user') {
              if (!sawATierCheck && MISS_KEYWORDS_RE.test(next.text)) {
                out.push({
                  sessionId,
                  turnEndIndex: i,
                  turnEndRawIndex: ev.rawIndex,
                  userMsgIndex: j,
                  at: ev.at || next.at,
                });
              }
              break;
            }
          }
        }
      }
      turnStartIdx = -1;
      turnHasFileEdit = false;
      turnHasSlateNotice = false;
      turnStartAt = 0;
    }
  }
  return out;
}

/**
 * Extract prioritized, privacy-redacted anchors for one project.
 *
 * @param {{
 *   projectId?: string,
 *   projectName?: string,
 *   sessions?: object[],
 *   reminderLog?: object[],
 *   feedback?: object[],
 *   eventsBySession?: Record<string, object[]>,
 *   watermarks?: object,
 *   projectRoots?: string[],
 *   roots?: string[],
 *   maxAnchors?: number,
 * }} [opts]
 */
export function extractAnchors({
  projectId = '',
  projectName = '',
  sessions = [],
  reminderLog = [],
  feedback = [],
  eventsBySession = {},
  watermarks = {},
  projectRoots = [],
  roots = [],
  maxAnchors = 5,
} = {}) {
  const effectiveRoots = Array.isArray(projectRoots) && projectRoots.length > 0
    ? projectRoots
    : (Array.isArray(roots) ? roots : []);

  const excludedSessions = new Set();
  const sessionMeta = new Map();
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || typeof s !== 'object') continue;
    const sid = s.id || s.sessionId;
    if (!sid) continue;
    sessionMeta.set(sid, s);
    if (isExcludedSession(s)) excludedSessions.add(sid);
  }

  const sanitizedBySession = new Map();
  function getSanitized(sid) {
    if (!sid || excludedSessions.has(sid)) return [];
    if (!sanitizedBySession.has(sid)) {
      const raw = eventsBySession?.[sid] || [];
      const cwd = sessionMeta.get(sid)?.cwd || effectiveRoots[0] || '';
      sanitizedBySession.set(sid, sanitizeSessionEvents(raw, { projectRoots: effectiveRoots, sessionCwd: cwd }));
    }
    return sanitizedBySession.get(sid);
  }

  const { lastReminderAt, lastFeedbackId } = resolveProjectWatermark(watermarks, projectId);

  // Filter feedback newer than watermark.
  const projectFeedback = (Array.isArray(feedback) ? feedback : []).filter((f) => {
    if (!f || typeof f !== 'object') return false;
    if (projectId && f.projectId && f.projectId !== projectId) return false;
    if (f.sessionId && excludedSessions.has(f.sessionId)) return false;
    return true;
  });

  let freshFeedback = projectFeedback;
  if (lastFeedbackId) {
    const idx = projectFeedback.findIndex((f) => f.id === lastFeedbackId);
    if (idx >= 0) freshFeedback = projectFeedback.slice(idx + 1);
    else if (lastReminderAt > 0) freshFeedback = projectFeedback.filter((f) => (f.at || 0) > lastReminderAt);
  } else if (lastReminderAt > 0) {
    freshFeedback = projectFeedback.filter((f) => (f.at || 0) > lastReminderAt);
  }

  const projectReminders = (Array.isArray(reminderLog) ? reminderLog : []).filter((r) => {
    if (!r || typeof r !== 'object') return false;
    if (projectId && r.projectId && r.projectId !== projectId) return false;
    if (r.sessionId && excludedSessions.has(r.sessionId)) return false;
    return true;
  });

  const reminderByCause = new Map();
  for (const r of projectReminders) {
    if (r.causeId) reminderByCause.set(r.causeId, r);
  }

  const anchors = [];
  const anchorEvents = new Map();
  const feedbackMap = new Map();
  const anchoredCauses = new Set();
  let eventSeq = 0;
  let feedbackSeq = 0;
  const limit = Math.max(1, Number(maxAnchors) || 5);

  function buildAnchor({ kind, sessionId, reminder = null, feedbackEntry = null, anchorIdx = -1, turnEndIdxInWindow = -1 }) {
    const anchorId = `A${anchors.length + 1}`;
    const sanitized = getSanitized(sessionId);
    const resolvedIdx = anchorIdx >= 0
      ? anchorIdx
      : findAnchorIndexInSanitized(sanitized, {
          at: feedbackEntry?.at || reminder?.at || 0,
          causeId: feedbackEntry?.causeId || reminder?.causeId || '',
        });

    let rawWindow = [];
    let posInWindow = 0;
    if (sanitized.length > 0 && resolvedIdx >= 0) {
      const start = Math.max(0, resolvedIdx - WINDOW_STEPS);
      const end = Math.min(sanitized.length, resolvedIdx + WINDOW_STEPS + 1);
      rawWindow = sanitized.slice(start, end);
      posInWindow = resolvedIdx - start;
    }

    const budgeted = applyAssistantBudget(rawWindow, posInWindow);
    const resolvedTurnEndPos = turnEndIdxInWindow >= 0
      ? turnEndIdxInWindow
      : (kind === 'miss-candidate' ? posInWindow : -1);

    // Track whether an A-tier check occurred after `turn/end` inside this anchor window.
    let seenATierAfterTurnEnd = false;
    const events = budgeted.map((ev, idx) => {
      eventSeq += 1;
      const id = `E${eventSeq}`;
      const afterAnchorTurnEnd = resolvedTurnEndPos >= 0 && idx > resolvedTurnEndPos;
      if (afterAnchorTurnEnd && ev.type === 'tool/call' && ev.toolKind === 'shell' && ev.checkTier === 'A') {
        seenATierAfterTurnEnd = true;
      }
      const entry = {
        id,
        anchorId,
        sessionId,
        ...ev,
        afterAnchorTurnEnd,
        verifyBetweenTurnEndAndEvent: afterAnchorTurnEnd && seenATierAfterTurnEnd,
      };
      anchorEvents.set(id, entry);
      return entry;
    });

    let feedbackId = null;
    if (feedbackEntry) {
      feedbackSeq += 1;
      feedbackId = `F${feedbackSeq}`;
      feedbackMap.set(feedbackId, {
        id: feedbackId,
        anchorId,
        ...feedbackEntry,
        note: feedbackEntry.note ? clampHeadChars(redactPrivacyText(feedbackEntry.note, effectiveRoots), 200) : '',
      });
    }

    const anchor = {
      id: anchorId,
      kind,
      projectId,
      projectName,
      sessionId,
      feedbackId,
      reminder: reminder
        ? {
            id: reminder.id || '',
            causeId: reminder.causeId || '',
            kind: reminder.kind || '',
            key: reminder.key ? redactPrivacyText(reminder.key, effectiveRoots) : '',
            responseCode: reminder.responseCode || '',
            at: reminder.at || 0,
            params: reminder.params || {},
          }
        : null,
      feedback: feedbackId ? feedbackMap.get(feedbackId) : null,
      events,
    };
    anchors.push(anchor);
    return anchor;
  }

  // 1. Feedback anchors (highest priority)
  for (const fb of freshFeedback) {
    if (anchors.length >= limit) break;
    const rem = fb.causeId ? (reminderByCause.get(fb.causeId) || null) : null;
    if (fb.causeId) anchoredCauses.add(fb.causeId);
    buildAnchor({
      kind: 'feedback',
      sessionId: fb.sessionId || rem?.sessionId || '',
      reminder: rem,
      feedbackEntry: fb,
    });
  }

  // 2. Reminder anchors (newer than watermark, not duplicated with feedback anchors)
  const freshReminders = projectReminders.filter((r) => (r.at || 0) > lastReminderAt);
  for (const rem of freshReminders) {
    if (anchors.length >= limit) break;
    if (rem.causeId && anchoredCauses.has(rem.causeId)) continue;
    if (rem.causeId) anchoredCauses.add(rem.causeId);
    buildAnchor({
      kind: 'reminder',
      sessionId: rem.sessionId || '',
      reminder: rem,
    });
  }

  // 3. Miss-candidate anchors (up to 5)
  let missCount = 0;
  const candidateSessionIds = new Set([
    ...Object.keys(eventsBySession || {}),
    ...sessionMeta.keys(),
  ]);
  for (const sid of candidateSessionIds) {
    if (anchors.length >= limit || missCount >= MAX_MISS_ANCHORS) break;
    if (excludedSessions.has(sid)) continue;
    const sanitized = getSanitized(sid);
    if (!sanitized.length) continue;
    const wmSeq = resolveSessionWatermarkSeq(watermarks, sid);
    const misses = detectMissCandidates(sanitized, sid, projectReminders, wmSeq);
    for (const m of misses) {
      if (anchors.length >= limit || missCount >= MAX_MISS_ANCHORS) break;
      missCount += 1;
      buildAnchor({
        kind: 'miss-candidate',
        sessionId: sid,
        anchorIdx: m.turnEndIndex,
      });
    }
  }

  return {
    projectId,
    projectName,
    anchors,
    anchorMap: anchorEvents,
    anchorEvents,
    feedbackMap,
  };
}

function normalizeQuote(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function resolveAnchorEventLookup(anchorMap) {
  if (anchorMap instanceof Map) return (ref) => anchorMap.get(ref) || null;
  if (anchorMap?.anchorMap instanceof Map) return (ref) => anchorMap.anchorMap.get(ref) || null;
  if (anchorMap?.anchorEvents instanceof Map) return (ref) => anchorMap.anchorEvents.get(ref) || null;
  if (Array.isArray(anchorMap)) {
    const map = new Map();
    for (const a of anchorMap) {
      for (const ev of a?.events || []) if (ev?.id) map.set(ev.id, ev);
    }
    return (ref) => map.get(ref) || null;
  }
  if (anchorMap && typeof anchorMap === 'object') {
    return (ref) => (Object.prototype.hasOwnProperty.call(anchorMap, ref) ? anchorMap[ref] : null);
  }
  return () => null;
}

/**
 * Mechanical 4-part check for model-claimed miss evidence (FR-37):
 * 1. `ref` points to a real `E#` event in an extracted anchor;
 * 2. event is `user/message` with `source.kind === 'user'`;
 * 3. event occurs after the anchor's `turn/end` with no A-tier check in between;
 * 4. normalized `quote` is a substring of the event text AND matches `MISS_KEYWORDS_RE`.
 *
 * @param {{ ref?: string, quote?: string }} miss
 * @param {Map<string, object> | Record<string, object> | object[]} anchorMap
 * @returns {{ ok: boolean, reason?: string, ref?: string, event?: object }}
 */
export function verifyMissEvidence(miss, anchorMap) {
  if (!miss || typeof miss !== 'object') return { ok: false, reason: 'invalid-miss' };
  const ref = typeof miss.ref === 'string' ? miss.ref.trim() : '';
  const quote = typeof miss.quote === 'string' ? miss.quote : '';
  if (!ref) return { ok: false, reason: 'missing-ref' };

  const lookup = resolveAnchorEventLookup(anchorMap);
  const event = lookup(ref);
  // (1) ref points to real E in anchor
  if (!event) return { ok: false, reason: 'unknown-ref' };

  // (2) event is user/message with source.kind === 'user'
  if (event.type !== 'user/message' || event.sourceKind !== 'user') {
    return { ok: false, reason: 'not-user-message' };
  }

  // (3) after anchor turn/end with no A-tier check in between
  if (event.afterAnchorTurnEnd !== true) {
    return { ok: false, reason: 'not-after-turn-end' };
  }
  if (event.verifyBetweenTurnEndAndEvent === true) {
    return { ok: false, reason: 'verify-in-between' };
  }

  // (4) normalized quote is substring of event text AND matches MISS_KEYWORDS_RE
  const normQuote = normalizeQuote(quote);
  const normEvent = normalizeQuote(event.text);
  if (normQuote.length < 2 || !normEvent.includes(normQuote)) {
    return { ok: false, reason: 'quote-mismatch' };
  }
  if (!MISS_KEYWORDS_RE.test(quote)) {
    return { ok: false, reason: 'no-miss-keyword' };
  }

  return { ok: true, ref, event };
}

function formatEventLine(ev) {
  if (ev.type === 'user/message') {
    const tag = ev.sourceKind === 'dsh-slate' ? 'slate-notice' : 'user';
    return `  [${ev.id}] ${tag}: ${ev.text}`;
  }
  if (ev.type === 'assistant/message') {
    return `  [${ev.id}] assistant(context-only): ${ev.text}`;
  }
  if (ev.type === 'tool/call' && ev.toolKind === 'shell') {
    return `  [${ev.id}] shell(${ev.tool}): ${ev.command}`;
  }
  if (ev.type === 'tool/call' && ev.toolKind === 'file') {
    return `  [${ev.id}] ${ev.tool}: ${ev.path}`;
  }
  if (ev.type === 'tool/result') {
    const code = Number.isInteger(ev.exitCode) ? ` exit=${ev.exitCode}` : '';
    const out = ev.output ? `\n    ${ev.output.replace(/\n/g, '\n    ')}` : '';
    return `  [${ev.id}] shell-result${code}${out}`;
  }
  if (ev.type === 'turn/start' || ev.type === 'turn/end') {
    return `  [${ev.id}] ${ev.type}${ev.reasonKind ? `(${ev.reasonKind})` : ''}`;
  }
  return `  [${ev.id}] ${ev.type}`;
}

/**
 * Build the out-of-session learning prompt (system instructions + redacted user prompt).
 *
 * @param {{
 *   projectName?: string,
 *   detectedMode?: 'code' | 'general',
 *   effectiveMode?: 'code' | 'general',
 *   projectMode?: 'code' | 'general',
 *   toolchain?: string[],
 *   activeRules?: object[],
 *   anchors?: object[],
 *   feedback?: object[],
 * }} [params]
 * @returns {{ system: string, prompt: string, estimatedInputTokens: number }}
 */
export function buildLearningPrompt({
  projectName = '',
  detectedMode = 'code',
  effectiveMode,
  projectMode,
  toolchain = [],
  activeRules = [],
  anchors = [],
  feedback = [],
} = {}) {
  const mode = effectiveMode || projectMode || detectedMode || 'code';

  const system = [
    'You are the offline rule-learning analyzer for DSH-Slate.',
    'Important context: DSH is a general-purpose task agent, not only a software engineering agent. A workspace can be either `general` (reports, hardware/device testing, documents, data analysis) or `code` (software repository).',
    '',
    'Your job: inspect the redacted project anchors and user feedback below, and propose minimal, precise declarative rules that eliminate real false-alarm reminders or fix clear workspace misclassifications.',
    '',
    'Allowed rule types (ONLY these 6 types are permitted):',
    '1. `verifyCommand`: `match: { exe, args?, script?, path? }`, `effect: { tier: "A" | "B" | "none" }` (`"none"` is project-scope only)',
    '2. `probeCommand`: `match: { exe?, path? }`, `effect: { probe: true }` (add-only; never remove built-in probes)',
    '3. `pathClass`: `match: { glob: string[] }`, `effect: { class: "code" | "doc" | "ignore" }` (never use catch-all `**` or `*`)',
    '4. `runnerCoverage`: `match: { runner: string }`, `effect: { covers: string[] }` (`covers` must be non-empty safe globs)',
    '5. `fileDependency`: `match: { from: string[] }`, `effect: { readBy: string[] }`',
    '6. `projectMode`: `match: { project: true }`, `effect: { mode: "general" | "code" }` (project-scope only)',
    '',
    'Hard constraints:',
    '- NEVER use regular expressions. Use only command tokens, prefixes, and safe relative globs (`*`, `**`, `?`, `{a,b}`, no leading `/` or `..`).',
    '- NEVER propose changing reminder levels, repeat caps, cooldown windows, or deleting built-in probes.',
    '- Do NOT propose rules already covered by built-in defaults (such as doc/image/artifact extensions like .md/.pdf/.png/.pptx, basic non-check shell commands like mkdir/ls/cd/echo, or built-in read-only probe commands).',
    '- `assistant/message` events are marked `context-only`: they may help you understand what happened, but MUST NOT be cited as `evidence.ref` for auto-apply rules. Cite real event IDs (`E#`) from user/tool/slate-notice events or feedback IDs (`F#`).',
    '- If no rule is clearly justified, return empty arrays.',
    '- Keep your reasoning brief and emit compact JSON (at most 5 candidates) so the response finishes cleanly within the output token cap.',
    '',
    'Output STRICT JSON only (a single JSON object, no markdown commentary outside the JSON):',
    '{',
    '  "candidates": [',
    '    {',
    '      "scope": "project" | "global",',
    '      "type": "verifyCommand" | "probeCommand" | "pathClass" | "runnerCoverage" | "fileDependency" | "projectMode",',
    '      "match": { ... },',
    '      "effect": { ... },',
    '      "reason": "concise plain explanation",',
    '      "evidence": [{ "ref": "E1" | "F1", "quote": "short exact excerpt <= 200 chars" }]',
    '    }',
    '  ],',
    '  "missEvidence": [',
    '    { "anchorId": "A1", "ref": "E2", "quote": "exact user excerpt <= 200 chars", "note": "what was missed" }',
    '  ],',
    '  "bugReports": [',
    '    { "title": "short bug summary", "detail": "concise description", "evidence": [{ "ref": "E1", "quote": "..." }] }',
    '  ]',
    '}',
  ].join('\n');

  const lines = [
    `Project: ${projectName || '(unnamed)'}`,
    `Detected mode: ${detectedMode}`,
    `Effective mode: ${mode}`,
    `Toolchain: ${Array.isArray(toolchain) && toolchain.length ? toolchain.join(', ') : '(none detected)'}`,
    `Active rules (${Array.isArray(activeRules) ? activeRules.length : 0}): ${
      Array.isArray(activeRules) && activeRules.length
        ? JSON.stringify(activeRules.slice(0, 30))
        : '[]'
    }`,
    '',
  ];

  if (Array.isArray(feedback) && feedback.length > 0) {
    lines.push('User feedback:');
    for (const fb of feedback) {
      const id = fb.id || 'F?';
      const reason = fb.reason || 'other';
      const note = fb.note ? ` note="${fb.note}"` : '';
      lines.push(`- [${id}] cause=${fb.causeId || '-'} reason=${reason}${note}`);
    }
    lines.push('');
  }

  lines.push(`Anchors (${Array.isArray(anchors) ? anchors.length : 0}):`);
  for (const a of Array.isArray(anchors) ? anchors : []) {
    lines.push(`\n### ${a.id} (${a.kind}) session=${a.sessionId || '-'}`);
    if (a.reminder) {
      lines.push(
        `  reminder: kind=${a.reminder.kind} cause=${a.reminder.causeId} response=${a.reminder.responseCode || 'pending'} key=${a.reminder.key || '-'}`,
      );
    }
    if (a.feedback) {
      lines.push(
        `  feedback: [${a.feedback.id}] reason=${a.feedback.reason || 'other'}${a.feedback.note ? ` note="${a.feedback.note}"` : ''}`,
      );
    }
    for (const ev of a.events || []) {
      lines.push(formatEventLine(ev));
    }
  }

  const prompt = lines.join('\n');
  const estimatedInputTokens = Math.ceil((Array.from(system).length + Array.from(prompt).length) / 3);
  return { system, prompt, estimatedInputTokens };
}
