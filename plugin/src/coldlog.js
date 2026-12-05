/**
 * Cold reads of multi-frame zstd session logs (SPEC §2.5.4, FR-04, AC-05).
 *
 * `session.v4.jsonl.zstd` is several zstd frames written back to back (5–17 in M0).
 * Whole-buffer `zlib.zstdDecompressSync` / `createZstdDecompress()` behaviour on
 * multi-frame input depends on the Node release: the host's v24.21.0 stops after the
 * first frame (P8), while v24.22.x decodes every frame. So the file is never
 * decompressed whole, and only single-frame byte ranges are handed to zlib. The frame structure is
 * walked from the start of the file (magic → Frame_Header → Block_Headers → optional
 * checksum; skippable frames skipped by their length field), never by searching for
 * the magic bytes, and frames are decoded one at a time from the end.
 *
 * - The frame index is cached per `(path, size, mtimeMs)`; when the file grows only the
 *   new bytes are walked (logs are append-only).
 * - Decoded frame texts are kept in an LRU of 6 files / 48 MiB total, so a frame that
 *   was decoded once is not decoded again after an append.
 * - A tail read stops once it has every event after the last `turn/start`, at 8 MiB of
 *   decoded text, or at the head of the file. Files over 64 MiB compressed are not decoded.
 * - Without `zlib.zstdDecompressSync`, `available` is false and every read returns null.
 * - 0.2.3 (M13, AC-37): `findEvidenceCall` maps an evidence id back to its shell call for
 *   `getEvidenceOutput` after a restart. It keeps a per-file in-memory call index (never on
 *   disk) and checks it against `{ dev, ino, size, tailProbe }` before every use, so an
 *   append is scanned incrementally and a replaced, cut or rewritten file starts over.
 */

import fs from 'node:fs';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { SHELL_TOOL_NAMES } from './observer.js';
import { evidenceId as evidenceIdOf } from './state-machine.js';

export const ZSTD_MAGIC = 0xfd2fb528;
export const MAX_BLOCK_SIZE = 128 * 1024;
export const TAIL_DECODE_LIMIT = 8 * 1024 * 1024;
export const MAX_COMPRESSED_BYTES = 64 * 1024 * 1024;
export const DECODE_LRU_FILES = 6;
export const DECODE_LRU_BYTES = 48 * 1024 * 1024;
export const FRAME_INDEX_LIMIT = 2000;
/** Evidence call index (M13): files kept, entries per file, bytes hashed at `lastFrameEnd`. */
export const EVIDENCE_INDEX_FILES = 200;
export const EVIDENCE_INDEX_ENTRIES = 2000;
export const TAIL_PROBE_BYTES = 64;

const TURN_START_MARK = '"type":"turn/start"';
const CALL_MARK = 'tool/call';

/**
 * True when `text` is one whole JSON object. A proper prefix or suffix of a JSONL object
 * line never is (its braces do not balance), so this tells a complete line from a piece of
 * one cut at a frame boundary.
 */
function isWholeObject(text) {
  const s = text.trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return false;
  try {
    const v = JSON.parse(s);
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  } catch {
    return false;
  }
}

function resultIdOf(event) {
  const msg = event?.data?.message;
  return msg?.toolCallId || msg?.source?.callId || msg?.callId;
}

/**
 * Walk zstd frames in `buf`, whose first byte sits at file offset `base`.
 * Pure function.
 * @param {Buffer} buf
 * @param {number} [base]
 * @returns {{ frames: Array<{ start: number, end: number, skippable: boolean }>, end: number, corrupt: boolean, incomplete: boolean }}
 *   `end` is the file offset just after the last complete frame. `corrupt`: bytes that are
 *   not a valid frame; `incomplete`: a frame cut short at the end of the buffer.
 */
export function scanFrames(buf, base = 0) {
  const frames = [];
  const len = buf.length;
  let pos = 0;
  let corrupt = false;
  let incomplete = false;

  while (pos < len) {
    if (len - pos < 4) {
      incomplete = true;
      break;
    }
    const magic = buf.readUInt32LE(pos);
    if ((magic & 0xfffffff0) === 0x184d2a50) {
      if (len - pos < 8) {
        incomplete = true;
        break;
      }
      const size = buf.readUInt32LE(pos + 4);
      const end = pos + 8 + size;
      if (end > len) {
        incomplete = true;
        break;
      }
      frames.push({ start: base + pos, end: base + end, skippable: true });
      pos = end;
      continue;
    }
    if (magic !== ZSTD_MAGIC) {
      corrupt = true;
      break;
    }
    const result = walkFrame(buf, pos);
    if (result.status === 'corrupt') {
      corrupt = true;
      break;
    }
    if (result.status === 'incomplete') {
      incomplete = true;
      break;
    }
    frames.push({ start: base + pos, end: base + result.end, skippable: false });
    pos = result.end;
  }

  const end = frames.length ? frames[frames.length - 1].end : base;
  return { frames, end, corrupt, incomplete };
}

function walkFrame(buf, start) {
  const len = buf.length;
  let pos = start + 4;
  if (pos >= len) return { status: 'incomplete' };
  const fhd = buf[pos];
  pos += 1;
  if (fhd & 0x08) return { status: 'corrupt' }; // reserved bit
  const fcsFlag = fhd >> 6;
  const singleSegment = (fhd >> 5) & 1;
  const hasChecksum = (fhd >> 2) & 1;
  const dictFlag = fhd & 3;
  if (!singleSegment) pos += 1; // Window_Descriptor
  pos += [0, 1, 2, 4][dictFlag];
  pos += fcsFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
  if (pos > len) return { status: 'incomplete' };

  for (;;) {
    if (pos + 3 > len) return { status: 'incomplete' };
    const header = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16);
    const last = header & 1;
    const type = (header >> 1) & 3;
    const size = header >>> 3;
    if (type === 3) return { status: 'corrupt' };
    if (type !== 1 && size > MAX_BLOCK_SIZE) return { status: 'corrupt' };
    pos += 3 + (type === 1 ? 1 : size);
    if (pos > len) return { status: 'incomplete' };
    if (last) break;
  }
  if (hasChecksum) {
    pos += 4;
    if (pos > len) return { status: 'incomplete' };
  }
  return { status: 'ok', end: pos };
}

/** Parse JSONL text, skipping bad lines. */
export function parseJsonLines(text, { skipFirstPartial = false } = {}) {
  const events = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === 'object') events.push(value);
    } catch {
      if (i === 0 && skipFirstPartial) continue;
      // bad line: skipped
    }
  }
  return events;
}

/**
 * @param {{ zstdDecompress?: ((buf: Buffer) => Buffer) | null, fsImpl?: typeof fs, maxDecodedBytes?: number, maxCompressedBytes?: number }} [options]
 */
export function createColdLog(options = {}) {
  const decompress = Object.prototype.hasOwnProperty.call(options, 'zstdDecompress')
    ? options.zstdDecompress
    : (typeof zlib.zstdDecompressSync === 'function' ? zlib.zstdDecompressSync : null);
  const fsp = (options.fsImpl || fs).promises;
  const tailLimit = options.maxDecodedBytes ?? TAIL_DECODE_LIMIT;
  const compressedLimit = options.maxCompressedBytes ?? MAX_COMPRESSED_BYTES;
  const available = typeof decompress === 'function';

  /** path → { size, mtimeMs, frames, end, corrupt } (LRU by insertion order) */
  const indexCache = new Map();
  /** path → { key: `${size}|${mtimeMs}`?, frames: Map<start, string>, bytes } (LRU) */
  const decodeCache = new Map();
  let decodeBytes = 0;

  /** path → evidence call index (M13), LRU by insertion order. */
  const evidenceIndex = new Map();

  const stats = {
    scannedBytes: 0,
    decodedBytes: 0,
    framesDecoded: 0,
    reads: 0,
    // M13 evidence call index: frames whose lines were indexed, and indexes thrown away
    // because the file was replaced, cut or rewritten.
    indexedFrames: 0,
    indexRebuilds: 0,
  };

  async function readRangeFh(fh, start, end) {
    const length = Math.max(0, end - start);
    const buf = Buffer.alloc(length);
    if (length === 0) return buf;
    let off = 0;
    while (off < length) {
      const { bytesRead } = await fh.read(buf, off, length - off, start + off);
      if (bytesRead === 0) break;
      off += bytesRead;
    }
    stats.reads += 1;
    return off === length ? buf : buf.subarray(0, off);
  }

  async function readRange(path, start, end) {
    if (end - start <= 0) return Buffer.alloc(0);
    const fh = await fsp.open(path, 'r');
    try {
      return await readRangeFh(fh, start, end);
    } finally {
      await fh.close();
    }
  }

  function touchIndex(path, entry) {
    indexCache.delete(path);
    indexCache.set(path, entry);
    while (indexCache.size > FRAME_INDEX_LIMIT) indexCache.delete(indexCache.keys().next().value);
  }

  /**
   * Frame index of a file, walking only bytes appended since the last call.
   * @param {string} path
   * @returns {Promise<{ size: number, mtimeMs: number, frames: Array<{start:number,end:number,skippable:boolean}>, end: number, corrupt: boolean, tooLarge: boolean } | null>}
   */
  async function indexFile(path) {
    let st;
    try {
      st = await fsp.stat(path);
    } catch {
      return null;
    }
    const size = st.size;
    const mtimeMs = st.mtimeMs;
    if (size > compressedLimit) {
      return { size, mtimeMs, frames: [], end: 0, corrupt: false, tooLarge: true };
    }
    const prior = indexCache.get(path);
    if (prior && prior.size === size && prior.mtimeMs === mtimeMs) {
      touchIndex(path, prior);
      return prior;
    }
    let frames = [];
    let from = 0;
    if (prior && size > prior.size && prior.end <= size) {
      frames = prior.frames.slice();
      from = prior.end;
    } else if (prior) {
      // Shrunk or rewritten: start over and forget decoded frames of this file.
      dropDecoded(path);
    }
    const buf = await readRange(path, from, size);
    stats.scannedBytes += buf.length;
    const scan = scanFrames(buf, from);
    frames.push(...scan.frames);
    const entry = {
      size,
      mtimeMs,
      frames,
      end: scan.frames.length ? scan.end : from,
      corrupt: scan.corrupt || scan.incomplete,
      tooLarge: false,
    };
    touchIndex(path, entry);
    return entry;
  }

  function dropDecoded(path) {
    const hit = decodeCache.get(path);
    if (hit) {
      decodeBytes -= hit.bytes;
      decodeCache.delete(path);
    }
  }

  function cachedFrame(path, start) {
    const hit = decodeCache.get(path);
    if (!hit) return undefined;
    decodeCache.delete(path);
    decodeCache.set(path, hit);
    return hit.frames.get(start);
  }

  function rememberFrame(path, start, text) {
    let hit = decodeCache.get(path);
    if (!hit) {
      hit = { frames: new Map(), bytes: 0 };
    } else {
      decodeCache.delete(path);
    }
    decodeCache.set(path, hit);
    if (!hit.frames.has(start)) {
      hit.frames.set(start, text);
      hit.bytes += text.length;
      decodeBytes += text.length;
    }
    while (decodeCache.size > DECODE_LRU_FILES || (decodeBytes > DECODE_LRU_BYTES && decodeCache.size > 1)) {
      const oldest = decodeCache.keys().next().value;
      if (oldest === path && decodeCache.size === 1) break;
      dropDecoded(oldest);
    }
  }

  async function decodeFrame(path, frame, fh = null) {
    if (frame.skippable) return '';
    const cached = cachedFrame(path, frame.start);
    if (cached !== undefined) return cached;
    const buf = fh ? await readRangeFh(fh, frame.start, frame.end) : await readRange(path, frame.start, frame.end);
    let text = '';
    try {
      text = decompress(buf).toString('utf8');
    } catch {
      text = '';
    }
    stats.decodedBytes += text.length;
    stats.framesDecoded += 1;
    rememberFrame(path, frame.start, text);
    return text;
  }

  /**
   * Decode the tail of a session log.
   * @param {string} path
   * @param {{ untilTurnStart?: boolean, maxDecodedBytes?: number }} [opts]
   * @returns {Promise<null | { events: object[], header: object | null, reachedHead: boolean, decodedBytes: number, corrupt: boolean, tooLarge: boolean, size: number, mtimeMs: number }>}
   */
  async function readTail(path, opts = {}) {
    if (!available) return null;
    const index = await indexFile(path);
    if (!index) return null;
    if (index.tooLarge) {
      return { events: [], header: null, reachedHead: false, decodedBytes: 0, corrupt: false, tooLarge: true, size: index.size, mtimeMs: index.mtimeMs };
    }
    const untilTurnStart = opts.untilTurnStart !== false;
    const limit = opts.maxDecodedBytes ?? tailLimit;
    const parts = [];
    let total = 0;
    let firstIdx = index.frames.length;
    for (let i = index.frames.length - 1; i >= 0; i -= 1) {
      const text = await decodeFrame(path, index.frames[i]);
      parts.unshift(text);
      total += text.length;
      firstIdx = i;
      if (untilTurnStart && text.includes(TURN_START_MARK)) break;
      if (total >= limit) break;
    }
    const reachedHead = firstIdx === 0;
    const events = parseJsonLines(parts.join(''), { skipFirstPartial: !reachedHead });
    let header = null;
    if (reachedHead && events[0]?.type === 'session') header = events[0];
    return {
      events: events.filter((e) => e.type !== 'session'),
      header,
      reachedHead,
      decodedBytes: total,
      corrupt: index.corrupt,
      tooLarge: false,
      size: index.size,
      mtimeMs: index.mtimeMs,
    };
  }

  /** The header line (`{ type: 'session', cwd, … }`) from the first frame. */
  async function readHeader(path) {
    if (!available) return null;
    const index = await indexFile(path);
    if (!index || index.tooLarge || index.frames.length === 0) return null;
    const first = index.frames.find((f) => !f.skippable);
    if (!first) return null;
    const events = parseJsonLines(await decodeFrame(path, first));
    return events.find((e) => e.type === 'session') || null;
  }

  /**
   * Find the `tool/result` for `callId`, decoding backwards up to the 8 MiB limit.
   * @returns {Promise<{ found: boolean, event?: object, unavailable?: boolean }>}
   */
  async function findToolResult(path, callId) {
    if (!available) return { found: false, unavailable: true };
    const index = await indexFile(path);
    if (!index) return { found: false };
    if (index.tooLarge) return { found: false, unavailable: true };
    const marker = JSON.stringify(callId);
    let total = 0;
    for (let i = index.frames.length - 1; i >= 0; i -= 1) {
      const text = await decodeFrame(path, index.frames[i]);
      total += text.length;
      if (text.includes(marker)) {
        for (const event of parseJsonLines(text)) {
          const msg = event?.data?.message;
          const id = msg?.toolCallId || msg?.source?.callId || msg?.callId;
          if (event.type === 'tool/result' && id === callId) return { found: true, event };
        }
      }
      if (total >= tailLimit) return { found: false, unavailable: true };
    }
    return { found: false };
  }

  // ------------------------------------------------------------------------------------
  // M13 (0.2.3, AC-37): evidence id → shell call, for「查看输出」of earlier turns after a
  // restart. Index per file, in memory only:
  //   { sessionId, dev, ino, size, lastFrameEnd, tailProbe, frames, lo, entries, … }
  // `frames[lo..]` have been scanned (newest first); `entries` maps evidence id →
  // { callId, frameIdx } for every shell call that starts in a scanned frame, keeping the
  // occurrence nearest the end of the file when a call id repeats.
  // ------------------------------------------------------------------------------------

  function touchEvidenceIndex(path, idx) {
    evidenceIndex.delete(path);
    evidenceIndex.set(path, idx);
    while (evidenceIndex.size > EVIDENCE_INDEX_FILES) evidenceIndex.delete(evidenceIndex.keys().next().value);
  }

  async function probeAt(fh, end) {
    const buf = await readRangeFh(fh, Math.max(0, end - TAIL_PROBE_BYTES), end);
    return createHash('sha256').update(buf).digest('hex');
  }

  function callOnLine(line, sessionId) {
    if (!line.includes(CALL_MARK)) return null;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return null;
    }
    if (event?.type !== 'tool/call') return null;
    const data = event.data;
    if (!data || !SHELL_TOOL_NAMES.has(data.name)) return null;
    const callId = typeof data.callId === 'string' ? data.callId : '';
    if (!callId) return null;
    return { id: evidenceIdOf(sessionId, callId), callId };
  }

  function callsOnLines(lines, sessionId, frameIdx) {
    const calls = [];
    for (const line of lines) {
      const c = callOnLine(line, sessionId);
      if (c) calls.push({ ...c, frameIdx });
    }
    return calls;
  }

  /**
   * Store the calls of one frame. A backward scan keeps an entry already present (it is
   * nearer the end of the file); an append overwrites. Within a frame the later line wins.
   * Over `EVIDENCE_INDEX_ENTRIES`, a backward scan stops storing and an append evicts the
   * entry earliest in the file; either way `fullAt` marks frames that are no longer fully
   * indexed, and a miss rescans them.
   */
  function storeCalls(idx, calls, append) {
    const ordered = append ? calls : calls.slice().reverse();
    for (const c of ordered) {
      const has = idx.entries.has(c.id);
      if (has && !append) continue;
      if (!has && idx.entries.size >= EVIDENCE_INDEX_ENTRIES) {
        if (!append) {
          idx.fullAt = Math.max(idx.fullAt, c.frameIdx);
          continue;
        }
        let lowKey = null;
        let low = Infinity;
        for (const [k, v] of idx.entries) {
          if (v.frameIdx < low) {
            low = v.frameIdx;
            lowKey = k;
          }
        }
        idx.entries.delete(lowKey);
        idx.fullAt = Math.max(idx.fullAt, low);
      }
      idx.entries.set(c.id, { callId: c.callId, frameIdx: c.frameIdx });
    }
  }

  async function buildEvidenceIndex(fh, sessionId, snap) {
    const buf = await readRangeFh(fh, 0, snap.size);
    stats.scannedBytes += buf.length;
    const scan = scanFrames(buf, 0);
    return {
      sessionId,
      dev: snap.dev,
      ino: snap.ino,
      size: snap.size,
      lastFrameEnd: scan.end,
      tailProbe: '',
      frames: scan.frames,
      lo: scan.frames.length,
      tailOpen: true,
      headFrag: '',
      tailFrag: '',
      tailFragFrame: -1,
      entries: new Map(),
      fullAt: -1,
    };
  }

  async function evidenceIndexValid(fh, idx, snap, sessionId) {
    if (idx.sessionId !== sessionId) return false;
    if (idx.dev !== snap.dev || idx.ino !== snap.ino) return false; // replaced
    if (snap.size < idx.size || snap.size < idx.lastFrameEnd) return false; // cut
    return (await probeAt(fh, idx.lastFrameEnd)) === idx.tailProbe; // rewritten before the end
  }

  /** Scan one appended frame forward, joining a line cut at the previous frame's end. */
  async function indexAppendedFrame(fh, path, idx, frame, budget) {
    const j = idx.frames.length;
    idx.frames.push(frame);
    const text = await decodeFrame(path, frame, fh);
    budget.left -= text.length;
    stats.indexedFrames += 1;
    const startFrame = idx.tailFrag ? idx.tailFragFrame : j;
    const parts = (idx.tailFrag + text).split('\n');
    const last = parts.pop();
    const calls = [];
    parts.forEach((line, k) => calls.push(...callsOnLines([line], idx.sessionId, k === 0 ? startFrame : j)));
    const lastStart = parts.length ? j : startFrame;
    if (last.trim() && !isWholeObject(last)) {
      idx.tailFrag = last;
      idx.tailFragFrame = lastStart;
    } else {
      calls.push(...callsOnLines([last], idx.sessionId, lastStart));
      idx.tailFrag = '';
    }
    storeCalls(idx, calls, true);
    idx.lastFrameEnd = frame.end;
  }

  /**
   * Split frame `i`'s text (with `carry`, the cut first line of frame i + 1) into whole lines
   * that start in frame `i` and the new carry: its own first line when that is cut.
   */
  function splitBackward(text, carry, atHead) {
    const combined = text + carry;
    if (atHead) return { lines: combined.split('\n'), carry: '' };
    const nl = combined.indexOf('\n');
    if (nl < 0) return isWholeObject(combined) ? { lines: [combined], carry: '' } : { lines: [], carry: combined };
    const head = combined.slice(0, nl);
    const lines = combined.slice(nl + 1).split('\n');
    return isWholeObject(head) ? { lines: [head, ...lines], carry: '' } : { lines, carry: head };
  }

  /** Index frame `idx.lo - 1` (the next older one) and return its calls. */
  async function indexOlderFrame(fh, path, idx, budget) {
    const i = idx.lo - 1;
    const text = await decodeFrame(path, idx.frames[i], fh);
    budget.left -= text.length;
    stats.indexedFrames += 1;
    let body = text;
    let carry = idx.headFrag;
    if (idx.tailOpen) {
      // Still looking for where the file's last line starts: without its newline it may
      // still be being written, so it waits (as `tailFrag`) for the frames appended after it.
      const combined = text + carry;
      const nl = combined.lastIndexOf('\n');
      if (nl < 0 && i > 0) {
        idx.headFrag = combined;
        idx.lo = i;
        return [];
      }
      const tail = combined.slice(nl + 1);
      idx.tailOpen = false;
      if (tail.trim() && !isWholeObject(tail)) {
        idx.tailFrag = tail;
        idx.tailFragFrame = i;
        body = combined.slice(0, nl + 1);
      } else {
        body = combined;
      }
      carry = '';
    }
    const split = splitBackward(body, carry, i === 0);
    idx.headFrag = split.carry;
    idx.lo = i;
    const calls = callsOnLines(split.lines, idx.sessionId, i);
    storeCalls(idx, calls, false);
    return calls;
  }

  /** Rescan scanned frames that lost entries to the cap (`lo..fullAt`) for one id. */
  async function rescanCapped(fh, path, idx, wantId, budget) {
    const top = Math.min(idx.fullAt, idx.frames.length - 1);
    let carry = '';
    if (top + 1 < idx.frames.length) {
      const above = await decodeFrame(path, idx.frames[top + 1], fh);
      budget.left -= above.length;
      carry = splitBackward(above, '', false).carry;
    }
    for (let i = top; i >= idx.lo; i -= 1) {
      if (budget.left <= 0) return { unavailable: true };
      const text = await decodeFrame(path, idx.frames[i], fh);
      budget.left -= text.length;
      const split = splitBackward(text, carry, i === 0);
      carry = split.carry;
      const mine = callsOnLines(split.lines, idx.sessionId, i).filter((c) => c.id === wantId).pop();
      if (mine) return { hit: { callId: mine.callId, frameIdx: i } };
    }
    return { hit: null };
  }

  /** From the call's frame forward: the first `tool/result` after the last call with that id. */
  async function pairResult(fh, path, idx, hit, budget) {
    const marker = JSON.stringify(hit.callId);
    let carry = '';
    let seenCall = false;
    let result = null;
    const check = (line) => {
      if (!line.includes(marker)) return;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event?.type === 'tool/call' && event.data?.callId === hit.callId) {
        seenCall = true;
        result = null;
      } else if (event?.type === 'tool/result' && seenCall && !result && resultIdOf(event) === hit.callId) {
        result = event;
      }
    };
    for (let j = hit.frameIdx; j < idx.frames.length; j += 1) {
      if (budget.left <= 0) return { found: false, unavailable: true };
      const text = await decodeFrame(path, idx.frames[j], fh);
      budget.left -= text.length;
      const parts = (carry + text).split('\n');
      carry = parts.pop();
      for (const line of parts) check(line);
      if (result) return { found: true, callId: hit.callId, event: result };
    }
    if (carry) check(carry);
    if (result) return { found: true, callId: hit.callId, event: result };
    return { found: false, unavailable: true };
  }

  /**
   * Find the shell call whose evidence id is `wantId` (`evidenceId(sessionId, callId)`) and
   * its `tool/result`, decoding at most `maxDecodedBytes` (8 MiB) per call.
   *
   * Reads only `[0, size)` as `fstat` saw it at the start; bytes appended meanwhile wait for
   * the next call. A half-written last frame is neither indexed nor an error.
   *
   * @param {string} path
   * @param {string} sessionId
   * @param {string} wantId
   * @param {{ maxDecodedBytes?: number, onFrame?: (info: { phase: 'append' | 'back', frame: number }) => unknown }} [opts]
   *   `onFrame` is a test hook, awaited after each indexed frame.
   * @returns {Promise<{ found: true, callId: string, event: object } | { found: false, unavailable?: true }>}
   *   `unavailable`: over a limit, unreadable, or the result was not reached; retrying may
   *   go further. Plain `{ found: false }`: the whole log was scanned and the id is not in it.
   */
  async function findEvidenceCall(path, sessionId, wantId, opts = {}) {
    if (!available) return { found: false, unavailable: true };
    let fh;
    try {
      fh = await fsp.open(path, 'r');
    } catch (error) {
      // No log at all: nothing of this session's can be in it.
      return error?.code === 'ENOENT' ? { found: false } : { found: false, unavailable: true };
    }
    try {
      const st = await fh.stat();
      if (st.size > compressedLimit) return { found: false, unavailable: true };
      const snap = { dev: st.dev, ino: st.ino, size: st.size };
      const budget = { left: opts.maxDecodedBytes ?? tailLimit };
      const onFrame = typeof opts.onFrame === 'function' ? opts.onFrame : null;

      let idx = evidenceIndex.get(path) || null;
      if (idx && !(await evidenceIndexValid(fh, idx, snap, sessionId))) {
        // Replaced, cut or rewritten: the frame offsets and decoded texts are stale too.
        evidenceIndex.delete(path);
        indexCache.delete(path);
        dropDecoded(path);
        stats.indexRebuilds += 1;
        idx = null;
      }
      let fresh = false;
      if (!idx) {
        idx = await buildEvidenceIndex(fh, sessionId, snap);
        fresh = true;
      }
      touchEvidenceIndex(path, idx);

      // 1. Frames appended since the last lookup, oldest first.
      if (!fresh && snap.size > idx.lastFrameEnd) {
        const buf = await readRangeFh(fh, idx.lastFrameEnd, snap.size);
        stats.scannedBytes += buf.length;
        const scan = scanFrames(buf, idx.lastFrameEnd);
        if (idx.tailOpen) {
          // Nothing indexed yet (no whole line seen): start again from the new end.
          idx.frames.push(...scan.frames);
          idx.lo = idx.frames.length;
          idx.headFrag = '';
          if (scan.frames.length) idx.lastFrameEnd = scan.end;
        } else {
          for (const frame of scan.frames) {
            if (budget.left <= 0) break;
            await indexAppendedFrame(fh, path, idx, frame, budget);
            if (onFrame) await onFrame({ phase: 'append', frame: idx.frames.length - 1 });
          }
        }
      }
      idx.size = snap.size;
      idx.tailProbe = await probeAt(fh, idx.lastFrameEnd);

      // 2. Already indexed, or in frames that lost entries to the cap.
      let hit = idx.entries.get(wantId) || null;
      if (!hit && idx.fullAt >= idx.lo) {
        const again = await rescanCapped(fh, path, idx, wantId, budget);
        if (again.unavailable) return { found: false, unavailable: true };
        hit = again.hit;
      }
      // 3. Older frames, newest first, from where the last lookup stopped.
      while (!hit && idx.lo > 0) {
        if (budget.left <= 0) return { found: false, unavailable: true };
        const calls = await indexOlderFrame(fh, path, idx, budget);
        const mine = calls.filter((c) => c.id === wantId).pop();
        if (mine) hit = { callId: mine.callId, frameIdx: mine.frameIdx };
        if (onFrame) await onFrame({ phase: 'back', frame: idx.lo });
      }
      if (!hit) return { found: false };
      return await pairResult(fh, path, idx, hit, budget);
    } catch {
      return { found: false, unavailable: true };
    } finally {
      await fh.close().catch(() => {});
    }
  }

  return {
    available,
    stats,
    indexFile,
    readTail,
    readHeader,
    findToolResult,
    findEvidenceCall,
    /** test helper */
    cacheSizes: () => ({ index: indexCache.size, decodedFiles: decodeCache.size, decodedBytes: decodeBytes, evidenceFiles: evidenceIndex.size }),
    /** test helper: entries in a file's evidence call index */
    evidenceIndexSize: (path) => evidenceIndex.get(path)?.entries.size ?? 0,
  };
}
