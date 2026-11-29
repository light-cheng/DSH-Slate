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
 */

import fs from 'node:fs';
import zlib from 'node:zlib';

export const ZSTD_MAGIC = 0xfd2fb528;
export const MAX_BLOCK_SIZE = 128 * 1024;
export const TAIL_DECODE_LIMIT = 8 * 1024 * 1024;
export const MAX_COMPRESSED_BYTES = 64 * 1024 * 1024;
export const DECODE_LRU_FILES = 6;
export const DECODE_LRU_BYTES = 48 * 1024 * 1024;
export const FRAME_INDEX_LIMIT = 2000;

const TURN_START_MARK = '"type":"turn/start"';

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

  const stats = { scannedBytes: 0, decodedBytes: 0, framesDecoded: 0, reads: 0 };

  async function readRange(path, start, end) {
    const length = Math.max(0, end - start);
    const buf = Buffer.alloc(length);
    if (length === 0) return buf;
    const fh = await fsp.open(path, 'r');
    try {
      let off = 0;
      while (off < length) {
        const { bytesRead } = await fh.read(buf, off, length - off, start + off);
        if (bytesRead === 0) break;
        off += bytesRead;
      }
      stats.reads += 1;
      return off === length ? buf : buf.subarray(0, off);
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

  async function decodeFrame(path, frame) {
    if (frame.skippable) return '';
    const cached = cachedFrame(path, frame.start);
    if (cached !== undefined) return cached;
    const buf = await readRange(path, frame.start, frame.end);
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

  return {
    available,
    stats,
    indexFile,
    readTail,
    readHeader,
    findToolResult,
    /** test helper */
    cacheSizes: () => ({ index: indexCache.size, decodedFiles: decodeCache.size, decodedBytes: decodeBytes }),
  };
}
