/**
 * 0.3.2 ① 带着进度开新对话: relay packs staged for a brand-new session.
 *
 * A pack is built when the user asks for a clean new chat from a full one. It carries the
 * progress (the newest Strata fold summary when Strata is present, else Slate's own two-line
 * progress recap), project memory and open todos. The first-turn handoff of the new session
 * uses the pack instead of guessing; the overlay of the new session shows what was carried.
 *
 * On disk, so a DSH restart keeps them: one file per new session under
 * `v3/state/relay/<sha256(sessionId)>.json`, mode 0600, `{ version, pack }` or, once a pack
 * that was never used is gone, `{ version, gone }`: a marker without any of its content, so the
 * overlay can say so instead of the automatic handoff quietly standing in. A delivered pack also
 * gets an empty `<file>.sent` beside it: if the pack is damaged later, that it was delivered is
 * still known, and nobody is told that nothing was carried over.
 *
 * Several DSH processes may share the folder, and any of them may end at any point. Beside a pack:
 * - `<file>.claim.<n>`: the process about to put the pack into the chat. The newest one counts;
 *   the claim of a process that ended is taken over by the next number.
 * - `<file>.closed`: the notice of a file that cannot be opened was closed; the file is untouched.
 * - `<file>.removed`: the chat was deleted. A write another process still had waiting is dropped.
 */

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { plainClip } from '../plain-text.js';
import { sanitizeHandoffText, UNCLOSED_SECRETS } from '../slate-context.js';
import {
  acquireFileLock, createExclusiveJsonSync, isProcessAlive, removeStorageFileSync, removeStoragePath,
  RENAME_RETRY_CODES, resolveStorageRoot, writeAtomicJson,
} from '../store.js';

/** A pack lives 7 days after it was made (after it was delivered, once it was). */
export const RELAY_PACK_TTL_MS = 7 * 24 * 3600 * 1000;
export const RELAY_PACK_CAP = 200;
/**
 * A marker of a pack that is gone stays until its chat has had its first turn, and 90 days more:
 * cleared any earlier, that first turn would quietly get the automatic handoff.
 */
export const RELAY_GONE_TTL_MS = 90 * 24 * 3600 * 1000;
export const RELAY_SWEEP_MS = 6 * 3600 * 1000;
const RELAY_FILE_VERSION = 1;
const RELAY_FILE_MAX_BYTES = 64 * 1024;
const ORPHAN_TMP_MS = 3600 * 1000;
/** How long a user's click waits for the disk; the write goes on behind it. */
const WRITE_WAIT_MS = 1000;
/** Retries of a failed write, counted per change; the pack stays usable in memory meanwhile. */
const WRITE_RETRY_MS = Object.freeze([5_000, 30_000, 120_000, 600_000]);

/**
 * A claim lasts from picking the pack until its delivery is on disk: normally milliseconds. One of
 * a living process is respected this long; after that the pid may be another program's by now.
 */
export const RELAY_CLAIM_HOLD_MS = 15 * 60 * 1000;
/** A claim without readable content: its process may be writing it this moment, or it stopped there. */
const CLAIM_BLANK_MS = 10 * 1000;

export const RELAY_MEMORY_MAX = 8;
export const RELAY_TODO_MAX = 5;
export const RELAY_DONE_MAX = 6;
export const RELAY_RECENT_MAX = 4;
export const RELAY_FILE_MAX = 8;
export const RELAY_CHECK_MAX = 6;
export const RELAY_NEXT_MAX = 6;

/**
 * Secrets go from the whole text first, and only then is it cut: a cut inside a secret would
 * leave a half that no pattern knows. Again after Markdown is gone, which can hide one.
 */
function cleanLine(text, max, repoRoots = []) {
  let s = plainClip(sanitizeHandoffText(text, { repoRoots }), 0);
  for (const re of UNCLOSED_SECRETS) s = s.replace(re, '$1[REDACTED]');
  return plainClip(sanitizeHandoffText(s, { repoRoots }), max);
}

function cleanTextArray(list, maxItems, maxItemChars, repoRoots = []) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const val = typeof raw === 'string' ? raw : (raw && typeof raw.text === 'string' ? raw.text : '');
    if (!val) continue;
    const cleaned = cleanLine(val, maxItemChars, repoRoots);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function formatRecentTurns(recentTurns, recent, repoRoots = [], zh = false) {
  if (Array.isArray(recent) && recent.length > 0) {
    return cleanTextArray(recent, RELAY_RECENT_MAX, 240, repoRoots);
  }
  if (!Array.isArray(recentTurns) || recentTurns.length === 0) return [];
  const out = [];
  for (const turn of recentTurns.slice(-2)) {
    if (!turn) continue;
    if (typeof turn === 'string') {
      const s = cleanLine(turn, 240, repoRoots);
      if (s) out.push(s);
      continue;
    }
    const u = cleanLine(turn.user || '', 180, repoRoots);
    const a = cleanLine(turn.assistant || '', 220, repoRoots);
    if (u && a) {
      out.push(zh ? `用户：${u}` : `User: ${u}`);
      out.push(zh ? `助手：${a}` : `Assistant: ${a}`);
    } else if (u) {
      out.push(zh ? `用户：${u}` : `User: ${u}`);
    } else if (a) {
      out.push(zh ? `助手：${a}` : `Assistant: ${a}`);
    }
    if (out.length >= RELAY_RECENT_MAX) break;
  }
  return out.slice(0, RELAY_RECENT_MAX);
}

function mergeFilesAndChanged(files, changed, repoRoots = []) {
  const baseFiles = cleanTextArray(files, RELAY_FILE_MAX, 160, repoRoots);
  const modelChanged = cleanTextArray(changed, RELAY_FILE_MAX, 200, repoRoots);
  if (modelChanged.length === 0) return baseFiles;
  if (baseFiles.length === 0) return modelChanged;
  const out = [...modelChanged];
  for (const f of baseFiles) {
    if (out.length >= RELAY_FILE_MAX) break;
    const fLow = f.toLowerCase();
    if (out.some((c) => c.toLowerCase().includes(fLow))) continue;
    out.push(f);
  }
  return out.slice(0, RELAY_FILE_MAX);
}

/**
 * @param {{
 *   fromSessionId: string, fromTitle: string, projectId: string, at: number,
 *   strataOn: boolean,
 *   fold?: { topic?: string, summary?: string, foldId?: string } | null,
 *   folds?: Array<{ topic?: string, summary?: string, foldId?: string }>,
 *   recap?: { now?: string, next?: string } | null,
 *   recentTurns?: Array<{ user?: string, assistant?: string } | string>,
 *   recent?: string[],
 *   files?: string[],
 *   checks?: string[],
 *   memories?: Array<{ text: string } | string>,
 *   todos?: Array<{ text: string, done?: boolean } | string>,
 *   modelSummary?: { goal?: string, done?: string[], changed?: string[], next?: string[] } | null,
 *   goal?: string,
 *   done?: string[],
 *   next?: string[],
 *   summaryBy?: 'model' | 'deterministic',
 *   repoRoots?: string[],
 *   locale?: string,
 * }} input
 */
export function buildRelayPack({
  fromSessionId,
  fromTitle,
  projectId,
  at,
  strataOn,
  fold = null,
  folds = null,
  recap = null,
  recentTurns = null,
  recent = null,
  files = [],
  checks = [],
  memories = [],
  todos = [],
  modelSummary = null,
  goal: explicitGoal = '',
  done: explicitDone = null,
  next: explicitNext = null,
  summaryBy: explicitSummaryBy = '',
  repoRoots = [],
  locale = '',
}) {
  const foldList = Array.isArray(folds) && folds.length > 0
    ? folds.filter((f) => f && (f.summary || f.topic)).slice(0, 2)
    : (fold && (fold.summary || fold.topic) ? [fold] : []);
  const primaryFold = foldList[0] || null;
  const hasModelSummary = Boolean(
    modelSummary
    && typeof modelSummary === 'object'
    && (modelSummary.goal || modelSummary.done?.length || modelSummary.changed?.length || modelSummary.next?.length),
  );
  const zhHint = /[\u3400-\u9fff]/.test(
    `${fromTitle || ''} ${primaryFold?.summary || ''} ${primaryFold?.topic || ''} ${recap?.now || ''} ${modelSummary?.goal || ''} ${
      Array.isArray(recentTurns) ? recentTurns.map((t) => (typeof t === 'string' ? t : `${t?.user || ''} ${t?.assistant || ''}`)).join(' ') : ''
    }`,
  ) || String(locale || '').toLowerCase().startsWith('zh');

  const goal = hasModelSummary
    ? cleanLine(modelSummary.goal || '', 240, repoRoots)
    : cleanLine(explicitGoal, 240, repoRoots);
  const done = hasModelSummary
    ? cleanTextArray(modelSummary.done, RELAY_DONE_MAX, 200, repoRoots)
    : (Array.isArray(explicitDone)
        ? cleanTextArray(explicitDone, RELAY_DONE_MAX, 200, repoRoots)
        : (strataOn && foldList.length > 1
            ? cleanTextArray(
                foldList.slice(1).map((f) => (f.topic && f.summary ? `${f.topic}：${f.summary}` : (f.summary || f.topic))),
                RELAY_DONE_MAX,
                260,
                repoRoots,
              )
            : []));
  const recentList = formatRecentTurns(recentTurns, recent, repoRoots, zhHint);
  const fileList = hasModelSummary
    ? mergeFilesAndChanged(files, modelSummary.changed, repoRoots)
    : cleanTextArray(files, RELAY_FILE_MAX, 160, repoRoots);
  const checkList = cleanTextArray(checks, RELAY_CHECK_MAX, 180, repoRoots);
  const nextList = hasModelSummary
    ? cleanTextArray(modelSummary.next, RELAY_NEXT_MAX, 200, repoRoots)
    : cleanTextArray(explicitNext, RELAY_NEXT_MAX, 200, repoRoots);

  let stageKind = 'recap';
  let stageText = '';
  if (hasModelSummary) {
    stageKind = 'model';
    stageText = cleanLine(
      [goal, done[0], nextList[0]].filter(Boolean).join(zhHint ? '；' : '; '),
      300,
      repoRoots,
    ) || goal;
  } else if (strataOn && primaryFold && (primaryFold.summary || primaryFold.topic)) {
    stageKind = 'fold';
    stageText = cleanLine(
      primaryFold.topic && primaryFold.summary
        ? `${primaryFold.topic}：${primaryFold.summary}`
        : (primaryFold.summary || primaryFold.topic),
      300,
      repoRoots,
    );
  } else if (recap?.now || recap?.next) {
    stageText = cleanLine([recap?.now, recap?.next].filter(Boolean).join(' '), 300, repoRoots);
  } else if (recentList.length > 0) {
    stageText = cleanLine(recentList.slice(-2).join(' '), 300, repoRoots);
  }

  const summaryBy = hasModelSummary
    ? 'model'
    : (explicitSummaryBy === 'model' || explicitSummaryBy === 'deterministic' ? explicitSummaryBy : undefined);
  const cleanMemories = memories
    .filter((m) => m && (typeof m === 'string' || m.text))
    .slice(0, RELAY_MEMORY_MAX)
    .map((m) => cleanLine(typeof m === 'string' ? m : m.text, 160, repoRoots))
    .filter(Boolean);
  const cleanTodos = todos
    .filter((td) => td && (typeof td === 'string' ? td : (td.text && !td.done)))
    .slice(-RELAY_TODO_MAX)
    .map((td) => cleanLine(typeof td === 'string' ? td : td.text, 120, repoRoots))
    .filter(Boolean);

  return {
    fromSessionId: String(fromSessionId || ''),
    fromTitle: cleanLine(fromTitle, 60, repoRoots),
    projectId: String(projectId || ''),
    at: Number(at) || 0,
    stageKind,
    stageText,
    ...(summaryBy ? { summaryBy } : {}),
    ...(goal ? { goal } : {}),
    ...(done.length > 0 ? { done } : {}),
    ...(recentList.length > 0 ? { recent: recentList } : {}),
    ...(fileList.length > 0 ? { files: fileList } : {}),
    ...(checkList.length > 0 ? { checks: checkList } : {}),
    ...(nextList.length > 0 ? { next: nextList } : {}),
    ...(locale === 'zh' || locale === 'en' ? { locale } : {}),
    memories: cleanMemories,
    todos: cleanTodos,
    delivered: false,
    deliveredAt: 0,
  };
}

/** `v3/state/relay` under the plugin's storage root. */
export function relayPackDir(dshHome) {
  return join(resolveStorageRoot(dshHome), 'v3', 'state', 'relay');
}

const idText = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
const textList = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, max) : []);

/** The known fields of a pack, or null when it is not one. */
function normalizePack(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || typeof p.stageText !== 'string' || !Number.isFinite(p.at)) return null;
  const stageKind = p.stageKind === 'model' ? 'model' : (p.stageKind === 'fold' ? 'fold' : 'recap');
  const goal = typeof p.goal === 'string' ? p.goal : '';
  const done = textList(p.done, RELAY_DONE_MAX);
  const recent = textList(p.recent, RELAY_RECENT_MAX);
  const files = textList(p.files, RELAY_FILE_MAX);
  const checks = textList(p.checks, RELAY_CHECK_MAX);
  const next = textList(p.next, RELAY_NEXT_MAX);
  return {
    fromSessionId: idText(p.fromSessionId),
    fromTitle: typeof p.fromTitle === 'string' ? p.fromTitle : '',
    projectId: idText(p.projectId),
    at: p.at,
    stageKind,
    stageText: p.stageText,
    ...(p.summaryBy === 'model' || p.summaryBy === 'deterministic' ? { summaryBy: p.summaryBy } : {}),
    ...(goal ? { goal } : {}),
    ...(done.length > 0 ? { done } : {}),
    ...(recent.length > 0 ? { recent } : {}),
    ...(files.length > 0 ? { files } : {}),
    ...(checks.length > 0 ? { checks } : {}),
    ...(next.length > 0 ? { next } : {}),
    ...(p.locale === 'zh' || p.locale === 'en' ? { locale: p.locale } : {}),
    memories: textList(p.memories, RELAY_MEMORY_MAX),
    todos: textList(p.todos, RELAY_TODO_MAX),
    delivered: p.delivered === true,
    deliveredAt: Number(p.deliveredAt) || 0,
  };
}

/** Secrets, home and other local paths go before a pack is kept (SPEC §5.6). */
function redactPack(p) {
  const pack = normalizePack(p);
  if (!pack) return null;
  const goal = pack.goal ? cleanLine(pack.goal, 240) : '';
  const done = pack.done ? pack.done.map((x) => cleanLine(x, 200)).filter(Boolean) : [];
  const recent = pack.recent ? pack.recent.map((x) => cleanLine(x, 240)).filter(Boolean) : [];
  const files = pack.files ? pack.files.map((x) => cleanLine(x, 200)).filter(Boolean) : [];
  const checks = pack.checks ? pack.checks.map((x) => cleanLine(x, 180)).filter(Boolean) : [];
  const next = pack.next ? pack.next.map((x) => cleanLine(x, 200)).filter(Boolean) : [];
  return {
    ...pack,
    fromTitle: cleanLine(pack.fromTitle, 60),
    stageText: cleanLine(pack.stageText, 300),
    ...(goal ? { goal } : {}),
    ...(done.length > 0 ? { done } : {}),
    ...(recent.length > 0 ? { recent } : {}),
    ...(files.length > 0 ? { files } : {}),
    ...(checks.length > 0 ? { checks } : {}),
    ...(next.length > 0 ? { next } : {}),
    memories: pack.memories.map((m) => cleanLine(m, 160)).filter(Boolean),
    todos: pack.todos.map((m) => cleanLine(m, 120)).filter(Boolean),
  };
}

/** Whether a redacted pack says anything: what redaction left as bare placeholders does not count. */
function hasContent(pack) {
  return [
    pack.stageText,
    pack.goal || '',
    ...(pack.done || []),
    ...(pack.recent || []),
    ...(pack.files || []),
    ...(pack.checks || []),
    ...(pack.next || []),
    ...pack.memories,
    ...pack.todos,
  ].some((text) => /[\p{L}\p{N}]/u.test(text.replace(/\[(?:REDACTED|path|temp path|host temp file)\]/g, '')));
}

/** `promise`, or false when it takes longer than `ms`. */
function within(ms, promise) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function normalizeGone(g) {
  if (!g || typeof g !== 'object' || !Number.isFinite(g.at)) return null;
  return {
    reason: g.reason === 'expired' ? 'expired' : 'unreadable',
    projectId: idText(g.projectId),
    fromSessionId: idText(g.fromSessionId),
    at: g.at,
    seen: g.seen === true,
    usedAt: Number(g.usedAt) || 0,
    ...(g.claimed === true ? { claimed: true } : {}),
  };
}

const NONE = Object.freeze({ kind: 'none' });
/** The chat was deleted: whatever is or was to be written for it goes. */
const REMOVED = Object.freeze({ kind: 'removed' });
/** Delivered, but the pack file is damaged: only the flag beside it is written. */
const SENT = Object.freeze({ kind: 'sent' });
const sentFlagOf = (file) => `${file}.sent`;
const closedFlagOf = (file) => `${file}.closed`;
const removedFlagOf = (file) => `${file}.removed`;
const claimOf = (file, n) => `${file}.claim.${n}`;
const BESIDE_PACK = /\.json\.(?:sent|closed|claim\.\d+)$/;

/** Stores of this process that are in use: a claim by any other one of the same pid is left over. */
const liveOwners = (globalThis[Symbol.for('dsh-slate.relay.owners')] ||= new Set());

/** The number of the newest claim on `file`, 0 without one. */
function lastClaim(file) {
  let n = 0;
  while (existsSync(claimOf(file, n + 1))) n += 1;
  return n;
}

/** Who holds a claim: its owner id, or '' when that process ended before it could deliver. */
function claimHolder(path) {
  const age = Date.now() - statSync(path).mtimeMs;
  if (age > RELAY_CLAIM_HOLD_MS) return '';
  let claim = null;
  try {
    claim = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // blank or cut off: below
  }
  if (typeof claim?.owner !== 'string') return age > CLAIM_BLANK_MS ? '' : 'unknown';
  const alive = claim.pid === process.pid ? liveOwners.has(claim.owner) : isProcessAlive(claim.pid);
  return alive ? claim.owner : '';
}

/** Whether `file` is known not to exist; one that cannot be looked at is not known to. */
function isMissing(file) {
  try {
    statSync(file);
    return false;
  } catch (error) {
    return error?.code === 'ENOENT';
  }
}

/** The file's text, or '' (no pack) when it is larger than any pack: it is never read whole. */
function readCapped(file) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(RELAY_FILE_MAX_BYTES + 1);
    let size = 0;
    while (size < buf.length) {
      const n = readSync(fd, buf, size, buf.length - size, null);
      if (n === 0) break;
      size += n;
    }
    return size > RELAY_FILE_MAX_BYTES ? '' : buf.toString('utf8', 0, size);
  } finally {
    closeSync(fd);
  }
}

/**
 * Read one pack file, synchronously: the first turn of a session asks inside a host hook, and
 * there is nothing to preload and so nothing to miss right after a start. Never throws.
 * @returns {{ kind: 'none', damaged?: 'io' | 'content' } | { kind: 'pack', pack: object } | { kind: 'gone', gone: object, damaged?: 'io' | 'content' }}
 */
function readPackFile(file) {
  let text = null;
  for (let attempt = 0; text === null; attempt += 1) {
    try {
      text = readCapped(file);
    } catch (error) {
      if (error?.code === 'ENOENT') return NONE;
      // Windows: the file is being replaced right now; that is over within milliseconds.
      if (process.platform === 'win32' && RENAME_RETRY_CODES.has(error?.code) && attempt < 5) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        continue;
      }
      break;
    }
  }
  // Deleted by a process that ended before the pack file was gone too.
  if (existsSync(removedFlagOf(file))) return NONE;
  if (text) {
    try {
      const raw = JSON.parse(text);
      if (raw?.version === RELAY_FILE_VERSION) {
        const pack = normalizePack(raw.pack);
        // One without content says nothing to the new chat: damaged, unless it was delivered.
        if (pack && (pack.delivered || hasContent(pack))) {
          // The flag is written first: a stop before the pack file was rewritten is a delivery too.
          if (!pack.delivered && existsSync(sentFlagOf(file))) {
            pack.delivered = true;
            pack.deliveredAt = statSync(sentFlagOf(file)).mtimeMs;
          }
          return { kind: 'pack', pack };
        }
        const gone = normalizeGone(raw.gone);
        if (gone) return { kind: 'gone', gone };
      }
    } catch {
      // damaged: below
    }
  }
  // There is a file for this chat but no pack in it. An unusable folder has no file to stat
  // and says nothing about this chat.
  const damaged = text === null ? 'io' : 'content';
  if (existsSync(sentFlagOf(file))) return { kind: 'none', damaged };
  try {
    const at = statSync(file).mtimeMs;
    return { kind: 'gone', damaged, gone: { reason: 'unreadable', projectId: '', fromSessionId: '', at, seen: false, usedAt: 0 } };
  } catch {
    return NONE;
  }
}

/**
 * The disk is the record; `local` holds only what is not written yet (everything, without
 * `dir`). Each write takes the folder's lock and reads the file again first, so profiles
 * sharing one DSH_HOME keep each other's packs, deliveries and removals.
 *
 * @param {{ dir?: string, now?: () => number, ttlMs?: number, cap?: number, writeWaitMs?: number, retryMs?: readonly number[] }} [opts] `writeWaitMs`, `retryMs`: for tests
 */
export function createRelayPackStore({ dir = '', now = Date.now, ttlMs = RELAY_PACK_TTL_MS, cap = RELAY_PACK_CAP, writeWaitMs = WRITE_WAIT_MS, retryMs = WRITE_RETRY_MS } = {}) {
  /** @type {Map<string, { value: object, fromDisk: boolean, tries: number }>} `value` as `readPackFile` returns it */
  const local = new Map();
  /** Notices of files that cannot be opened, closed here: whether that is on its way to disk or failed. */
  const closing = new Map();
  /** Notices closed here whose marker did not reach the disk in time. */
  const unsavedClose = new Set();
  const owner = randomUUID();
  liveOwners.add(owner);
  const lockPath = dir ? join(dir, 'relay.lock') : '';
  let tail = Promise.resolve();
  const retryTimers = new Set();
  let sweepTimer = null;
  let disposed = false;

  const fileOf = (sid) => join(dir, `${createHash('sha256').update(sid).digest('hex').slice(0, 32)}.json`);
  const expired = (p) => now() - Math.max(p.at, p.deliveredAt) > ttlMs;
  /** `claimed`: a process was about to send it and never said how that went. Only the chat can tell. */
  const expiredMark = (p, file) => ({
    kind: 'gone',
    gone: {
      reason: 'expired', projectId: p.projectId, fromSessionId: p.fromSessionId, at: now(), seen: false, usedAt: 0,
      ...(dir && lastClaim(file) ? { claimed: true } : {}),
    },
  });

  /** What to write for `entry` over what is on disk now, or null to leave the disk as it is. */
  function merge({ value, fromDisk }, disk) {
    if (value.kind === 'removed') return value;
    // Removed by another process since it was read: never written back.
    if (fromDisk && disk.kind === 'none') return null;
    if (value.kind === 'pack' && value.pack.delivered) return value;
    if (value.kind === 'sent') return value;
    const usable = disk.kind === 'pack' && !expired(disk.pack);
    if (value.kind === 'none') return fromDisk && usable ? null : value;
    // Delivered by another process: that is final, short of removing the session.
    if (disk.kind === 'pack' && disk.pack.delivered) return null;
    if (value.kind === 'pack') return value;
    // Damaged when it was read, whole again now: it still goes out.
    if (usable) return null;
    if (disk.kind !== 'gone') return value;
    // It may open again, and then says itself what became of the pack.
    if (disk.damaged === 'io') throw new Error('relay pack file cannot be opened');
    const seen = value.gone.seen || disk.gone.seen;
    const usedAt = Math.min(...[value.gone.usedAt, disk.gone.usedAt].filter(Boolean));
    const { claimed, ...gone } = (disk.damaged ? value : disk).gone;
    return {
      kind: 'gone',
      gone: { ...gone, seen, usedAt: Number.isFinite(usedAt) ? usedAt : 0, ...(claimed && value.gone.claimed ? { claimed } : {}) },
    };
  }

  /** Highest first: a claim is only new to others once all of them are gone. */
  async function dropClaims(file) {
    for (let n = lastClaim(file); n > 0; n -= 1) await removeStoragePath(dir, claimOf(file, n));
  }

  async function write(file, value) {
    if (value.kind === 'none' || value.kind === 'removed') {
      if (value.kind === 'removed') await writeAtomicJson(removedFlagOf(file), {});
      await removeStoragePath(dir, file);
      await removeStoragePath(dir, sentFlagOf(file));
      await removeStoragePath(dir, closedFlagOf(file));
      await dropClaims(file);
      return;
    }
    if (value.kind === 'sent' || value.pack?.delivered) await writeAtomicJson(sentFlagOf(file), {});
    if (value.kind !== 'sent') await writeAtomicJson(file, { version: RELAY_FILE_VERSION, [value.kind]: value[value.kind] });
    // Only now: a claim made after this finds the flag or the marker.
    if (value.kind !== 'pack' || value.pack.delivered) await dropClaims(file);
  }

  function enqueue(fn) {
    const run = tail.then(fn);
    tail = run.then(() => {}, () => {});
    return run;
  }

  async function locked(fn) {
    const release = await acquireFileLock(lockPath);
    try {
      return await fn();
    } finally {
      await release();
    }
  }

  /** Write one session's pending change. Resolves to whether the disk now agrees. */
  async function commit(sid) {
    const entry = local.get(sid);
    if (!entry) return true;
    try {
      await locked(async () => {
        const file = fileOf(sid);
        // Deleted meanwhile, maybe by another process: nothing is written for it any more.
        const value = entry.value.kind !== 'removed' && existsSync(removedFlagOf(file)) ? null : merge(entry, readPackFile(file));
        if (value) await write(file, value);
      });
    } catch {
      scheduleRetry(sid, entry);
      return false;
    }
    if (local.get(sid) === entry) local.delete(sid);
    return true;
  }

  function scheduleRetry(sid, entry) {
    // A newer change to the same session has its own tries.
    if (disposed || local.get(sid) !== entry || entry.tries >= retryMs.length) return;
    const timer = setTimeout(() => {
      retryTimers.delete(timer);
      if (local.get(sid) === entry) enqueue(() => commit(sid));
    }, retryMs[entry.tries]);
    entry.tries += 1;
    retryTimers.add(timer);
    timer.unref?.();
  }

  /** Takes effect at once; resolves to whether it reached the disk. */
  function set(sid, value, fromDisk = false) {
    const prev = local.get(sid);
    if (!dir && (value.kind === 'none' || value.kind === 'removed')) {
      local.delete(sid);
      return Promise.resolve(false);
    }
    local.delete(sid);
    local.set(sid, { value, fromDisk: prev ? prev.fromDisk : fromDisk, tries: 0 });
    if (!dir) {
      while (local.size > cap) local.delete(local.keys().next().value);
      return Promise.resolve(false);
    }
    return enqueue(() => commit(sid));
  }

  function read(sid) {
    if (typeof sid !== 'string' || !sid) return NONE;
    let entry = local.get(sid);
    if (entry?.fromDisk && entry.value.kind === 'gone' && entry.value.gone.reason === 'unreadable'
      && readPackFile(fileOf(sid)).kind === 'pack') {
      // Whole again before the marker could be written.
      local.delete(sid);
      entry = undefined;
    }
    const value = entry ? entry.value : (dir ? readPackFile(fileOf(sid)) : NONE);
    if (value.kind !== 'pack' || !expired(value.pack)) return value;
    const next = value.pack.delivered ? NONE : expiredMark(value.pack, fileOf(sid));
    set(sid, next, !entry);
    return next;
  }

  const ageOf = (file) => Date.now() - statSync(file).mtimeMs;

  /** Expired packs become markers or go, old markers go, and the cap on delivered packs holds. */
  async function sweepNow() {
    if (!dir || !existsSync(dir)) return;
    try {
      await locked(async () => {
        const delivered = [];
        let packs = 0;
        for (const name of await readdir(dir)) {
          const file = join(dir, name);
          if (name.endsWith('.tmp')) {
            // Left by a crash mid-write.
            if (ageOf(file) > ORPHAN_TMP_MS) await removeStoragePath(dir, file);
            continue;
          }
          if (BESIDE_PACK.test(name)) {
            // A claim may be there before its pack: that one is still waiting to be written.
            if (isMissing(join(dir, name.replace(BESIDE_PACK, '.json')))
              && (!name.includes('.claim.') || ageOf(file) > RELAY_CLAIM_HOLD_MS)) await removeStoragePath(dir, file);
            continue;
          }
          if (name.endsWith('.json.removed')) {
            const pack = file.slice(0, -'.removed'.length);
            // Cut off halfway: finish it. A pack still waiting elsewhere after 7 days is expired itself.
            if (!isMissing(pack)) await write(pack, NONE);
            else if (ageOf(file) > ttlMs) await removeStoragePath(dir, file);
            continue;
          }
          if (!name.endsWith('.json') || isMissing(file)) continue;
          const value = readPackFile(file);
          // It may open again: looked at next time.
          if (value.damaged === 'io') continue;
          if (value.kind === 'pack') {
            if (expired(value.pack)) await write(file, value.pack.delivered ? NONE : expiredMark(value.pack, file));
            else {
              packs += 1;
              if (value.pack.delivered) delivered.push({ file, at: value.pack.deliveredAt });
            }
          } else if (value.kind === 'gone') {
            const { gone } = value;
            if (gone.usedAt && now() - gone.usedAt > RELAY_GONE_TTL_MS) await write(file, NONE);
            // What a damaged file still holds is not kept longer than a pack.
            else if (value.damaged && now() - gone.at > ttlMs) await write(file, { kind: 'gone', gone });
          } else if (value.damaged && now() - statSync(file).mtimeMs > ttlMs) {
            // Delivered, then damaged.
            await write(file, NONE);
          }
        }
        // A pack still waiting for its chat is never evicted: its 7 days are the limit.
        delivered.sort((a, b) => a.at - b.at);
        for (const { file } of delivered.slice(0, Math.max(0, packs - cap))) await write(file, NONE);
      });
    } catch {
      // Housekeeping only: the next sweep tries again.
    }
  }

  let sweepQueued = null;
  /** One sweep waits at a time: it covers every write queued before it runs. */
  const sweep = () => {
    sweepQueued ||= enqueue(() => {
      sweepQueued = null;
      return sweepNow();
    });
    return sweepQueued;
  };

  /** Remember on disk that this notice was closed, without touching the file that cannot be opened. */
  async function closeUnopened(sid) {
    try {
      await locked(async () => {
        const file = fileOf(sid);
        if (!isMissing(file)) await writeAtomicJson(closedFlagOf(file), {});
      });
      closing.delete(sid);
      return true;
    } catch {
      closing.set(sid, 'failed');
      return false;
    }
  }

  return {
    /**
     * Usable at once, even when the disk refuses it or is busy (`persisted: false`; it is written
     * later, and lost if DSH quits first). A pack with nothing in it is not kept (`kept: false`):
     * that chat is an ordinary one.
     */
    async put(sessionId, pack) {
      const clean = redactPack(pack);
      if (typeof sessionId !== 'string' || !sessionId || !clean || !hasContent(clean)) return { kept: false, persisted: false };
      const written = set(sessionId, { kind: 'pack', pack: clean });
      if (dir) sweep();
      return { kept: true, persisted: await within(writeWaitMs, written) };
    },
    get(sessionId) {
      const v = read(sessionId);
      return v.kind === 'pack' ? v.pack : null;
    },
    /** The pack still waiting for the session's first turn, or null. */
    pending(sessionId) {
      const p = this.get(sessionId);
      return p && !p.delivered ? p : null;
    },
    /** Whether the pack is only in this process so far: quitting now would lose it. */
    isUnsaved(sessionId) {
      const value = local.get(sessionId)?.value;
      return Boolean(dir && value?.kind === 'pack' && !value.pack.delivered);
    },
    /**
     * Take the pending pack for this process, right before it goes into the chat. False when
     * another process has it, or it is not pending any more.
     *
     * A process that ends after this and before the delivery is on disk leaves it open whether the
     * chat got the pack. Its history decides: with the notice in it the pack counts as delivered,
     * without it the pack is sent again. Where even that is not known, twice is better than never.
     */
    claim(sessionId) {
      if (!dir) return true;
      const file = fileOf(sessionId);
      let mine = '';
      try {
        const last = lastClaim(file);
        const holder = last ? claimHolder(claimOf(file, last)) : '';
        if (holder === owner) return true;
        if (holder) return false;
        mine = claimOf(file, last + 1);
        createExclusiveJsonSync(dir, mine, { pid: process.pid, owner });
      } catch (error) {
        // Taken a moment ago, or gone while it was looked at: the next step sees how that went.
        if (error?.code === 'EEXIST' || error?.code === 'ENOENT') return false;
        // No claim can be written here, so none keeps the progress back.
        return true;
      }
      // Whoever delivered or removed the pack said so before dropping their claim.
      const disk = readPackFile(file);
      const pending = !existsSync(sentFlagOf(file)) && !existsSync(removedFlagOf(file))
        && (disk.kind !== 'none' || local.has(sessionId));
      if (!pending) removeStorageFileSync(dir, mine);
      return pending;
    },
    /** Whether the session had a pack that expired, or cannot be read, before it was used. */
    isGone(sessionId) {
      return read(sessionId).kind === 'gone';
    },
    /** What to tell the user about such a pack, until they dismiss it; `unsaved`: they did, but not on disk yet. */
    notice(sessionId) {
      const v = read(sessionId);
      if (v.kind !== 'gone') return null;
      if (v.damaged === 'io') {
        const state = closing.get(sessionId);
        if (state === 'failed') return { ...v.gone, unsaved: true };
        return state || existsSync(closedFlagOf(fileOf(sessionId))) ? null : v.gone;
      }
      if (!v.gone.seen) return v.gone;
      if (unsavedClose.has(sessionId) && local.has(sessionId)) return { ...v.gone, unsaved: true };
      unsavedClose.delete(sessionId);
      return null;
    },
    /** Resolves to whether the notice stays closed after a restart; if not, calling again tries again. */
    async dismissNotice(sessionId) {
      const v = read(sessionId);
      if (v.kind !== 'gone' || (v.gone.seen && !local.has(sessionId))) return true;
      if (v.damaged === 'io') {
        closing.set(sessionId, 'waiting');
        const saved = await within(writeWaitMs, enqueue(() => closeUnopened(sessionId)));
        if (!saved && closing.has(sessionId)) closing.set(sessionId, 'failed');
        return saved;
      }
      unsavedClose.delete(sessionId);
      const saved = await within(writeWaitMs, set(sessionId, { kind: 'gone', gone: { ...v.gone, seen: true } }, true));
      if (!saved) unsavedClose.add(sessionId);
      return saved || !dir;
    },
    /** The chat of a gone pack has started, without it: from now on its marker may age out. */
    markGoneUsed(sessionId) {
      const v = read(sessionId);
      // A file that only could not be opened may open again: it is not written over.
      if (v.kind !== 'gone' || (v.gone.usedAt && !v.gone.claimed) || v.damaged === 'io') return Promise.resolve(false);
      const { claimed, ...gone } = v.gone;
      return set(sessionId, { kind: 'gone', gone: { ...gone, usedAt: gone.usedAt || now() } }, true);
    },
    /** The chat's history holds the pack, whatever was or was not written down about it. */
    markCarried(sessionId) {
      const v = read(sessionId);
      if (v.kind === 'pack' && !v.pack.delivered) this.markDelivered(sessionId, v.pack);
      // Nothing is left to tell. A damaged file stays as it is, with the flag beside it.
      else if (v.kind === 'gone') set(sessionId, v.damaged ? SENT : NONE, true);
    },
    /** `picked`: the pack that went out. Its 7 days may have ended since; it is delivered all the same. */
    markDelivered(sessionId, picked = this.pending(sessionId)) {
      if (picked) set(sessionId, { kind: 'pack', pack: { ...picked, delivered: true, deliveredAt: now() } }, true);
    },
    /**
     * The session itself is gone: its pack goes with it, without a marker. Written down even when
     * there is nothing here: another process may still have the pack waiting to be written.
     */
    remove(sessionId) {
      if (typeof sessionId !== 'string' || !sessionId) return Promise.resolve(false);
      // Final whatever is on disk by then, unlike an expiry worked out from an earlier read.
      local.delete(sessionId);
      return set(sessionId, REMOVED);
    },
    sweep,
    start() {
      if (sweepTimer || disposed || !dir) return;
      sweep();
      sweepTimer = setInterval(sweep, RELAY_SWEEP_MS);
      sweepTimer.unref?.();
    },
    /** Resolves once every write so far has been tried. */
    async flush() {
      let seen;
      do {
        seen = tail;
        await seen;
      } while (seen !== tail);
    },
    dispose() {
      disposed = true;
      if (sweepTimer) clearInterval(sweepTimer);
      for (const timer of retryTimers) clearTimeout(timer);
      retryTimers.clear();
      // One last try for whatever is not written, whether or not it had tries left.
      if (dir) for (const sid of local.keys()) enqueue(() => commit(sid));
      return this.flush().finally(() => liveOwners.delete(owner));
    },
  };
}
