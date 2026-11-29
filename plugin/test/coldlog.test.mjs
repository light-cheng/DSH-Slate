// SPEC §2.5.4 / §6.3.1 / AC-05: multi-frame zstd cold reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { copyFile, mkdtemp, readFile, rm, truncate, appendFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createColdLog, parseJsonLines, scanFrames } from '../src/coldlog.js';
import { compressFrame, jsonl, rawFrame, skippableFrame } from './helpers/session-log.mjs';

const FIXTURE = new URL('./fixtures/coldlog-60frames.jsonl.zstd', import.meta.url);
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

async function withTmp(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-slate-cold-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Reference decoding: every non-skippable frame on its own, concatenated. */
function decodeAll(buf) {
  const { frames } = scanFrames(buf);
  return frames.filter((f) => !f.skippable).map((f) => zlib.zstdDecompressSync(buf.subarray(f.start, f.end)).toString('utf8')).join('');
}

function countMagic(buf) {
  let n = 0;
  for (let i = buf.indexOf(MAGIC); i >= 0; i = buf.indexOf(MAGIC, i + 1)) n += 1;
  return n;
}

test('fixture has ≥ 50 frames; the frame walk matches the file exactly and is not fooled by embedded magic bytes', async () => {
  const buf = await readFile(FIXTURE);
  const scan = scanFrames(buf);
  assert.ok(scan.frames.length >= 50, `frames: ${scan.frames.length}`);
  assert.equal(scan.corrupt, false);
  assert.equal(scan.incomplete, false);
  assert.equal(scan.end, buf.length);
  assert.equal(scan.frames.filter((f) => f.skippable).length, 1);
  // Magic bytes appear inside the skippable payload and inside a raw block: more
  // occurrences than real frame starts, yet the walk splits only at real boundaries.
  assert.ok(countMagic(buf) > scan.frames.filter((f) => !f.skippable).length);
  for (let i = 1; i < scan.frames.length; i += 1) assert.equal(scan.frames[i].start, scan.frames[i - 1].end);
  // Whole-file zstdDecompressSync stops after the first frame on some Node releases
  // (P8, host v24.21.0; also v24.19 / v26.7) and decodes every frame on others (v24.22.x).
  // Nothing relies on either: the reader hands zlib one frame at a time. Assert only that
  // the walk-and-decode result equals decoding each frame independently and concatenating.
  const independent = [];
  for (const f of scan.frames) {
    if (f.skippable) continue;
    const one = Buffer.from(buf.subarray(f.start, f.end));
    independent.push(zlib.zstdDecompressSync(one).toString('utf8'));
  }
  const walked = decodeAll(buf);
  assert.equal(walked, independent.join(''));
  assert.equal(walked.trim().startsWith('{"type":"session"'), true);
  const whole = zlib.zstdDecompressSync(buf).toString('utf8');
  assert.ok(walked.startsWith(whole), 'whole-file decode, whatever it covers, is a prefix of the frame walk');
});

test('tail read equals full per-frame decoding; header comes from the first frame', async () => {
  await withTmp(async (dir) => {
    const file = join(dir, 'session.v4.jsonl.zstd');
    await copyFile(FIXTURE, file);
    const buf = await readFile(file);
    const all = parseJsonLines(decodeAll(buf));
    const cold = createColdLog();
    assert.equal(cold.available, true);

    const full = await cold.readTail(file, { untilTurnStart: false });
    assert.equal(full.reachedHead, true);
    assert.equal(full.header.cwd, '/work/fixture-repo');
    assert.deepEqual(full.events, all.filter((e) => e.type !== 'session'));
    assert.equal(full.events.filter((e) => e.type === 'noise').length, 1, 'the raw frame holding magic bytes decodes as one frame');

    const tail = await createColdLog().readTail(file);
    const lastStart = all.map((e) => e.type).lastIndexOf('turn/start');
    assert.deepEqual(tail.events, all.slice(lastStart));
    assert.equal(tail.reachedHead, false);
    assert.equal((await cold.readHeader(file)).id, 'session-fixture-60');
  });
});

test('appending a frame walks and decodes only the new bytes', async () => {
  await withTmp(async (dir) => {
    const file = join(dir, 'session.v4.jsonl.zstd');
    await copyFile(FIXTURE, file);
    const cold = createColdLog();
    const first = await cold.readTail(file);
    const size0 = (await readFile(file)).length;
    assert.equal(cold.stats.scannedBytes, size0);
    const decodedBefore = cold.stats.decodedBytes;
    const framesBefore = cold.stats.framesDecoded;

    const extra = compressFrame(jsonl([{ type: 'assistant/message', seq: 999, data: { message: { content: [{ type: 'text', text: 'late' }] } } }]));
    await appendFile(file, extra);
    const second = await cold.readTail(file);
    assert.equal(cold.stats.scannedBytes - size0, extra.length, 'only the appended frame is walked');
    assert.equal(cold.stats.framesDecoded - framesBefore, 1, 'only the appended frame is decoded');
    assert.equal(cold.stats.decodedBytes - decodedBefore, zlib.zstdDecompressSync(extra).length);
    assert.equal(second.events.length, first.events.length + 1);
    assert.equal(second.events.at(-1).seq, 999);
  });
});

test('truncated or corrupt tails fall back to the last complete frame without throwing', async () => {
  await withTmp(async (dir) => {
    const src = await readFile(FIXTURE);
    const full = scanFrames(src);

    const cut = join(dir, 'cut.zstd');
    await writeFile(cut, src);
    await truncate(cut, src.length - 5);
    const cold = createColdLog();
    const idx = await cold.indexFile(cut);
    assert.equal(idx.corrupt, true);
    assert.equal(idx.frames.length, full.frames.length - 1);
    const tail = await cold.readTail(cut);
    assert.ok(Array.isArray(tail.events));

    const garbage = join(dir, 'garbage.zstd');
    await writeFile(garbage, Buffer.concat([src, Buffer.from('not a frame at all')]));
    const g = await createColdLog().indexFile(garbage);
    assert.equal(g.corrupt, true);
    assert.equal(g.frames.length, full.frames.length);

    // A reserved block type (3) is structural corruption.
    const badBlock = Buffer.from(rawFrame('{"a":1}\n'));
    badBlock[6] |= 0x06;
    assert.equal(scanFrames(Buffer.concat([src, badBlock])).corrupt, true);
    // Bytes cut inside a skippable frame are "incomplete", not a crash.
    const skip = skippableFrame(Buffer.alloc(40));
    assert.equal(scanFrames(Buffer.concat([src, skip.subarray(0, 20)])).incomplete, true);
  });
});

test('8 MiB decode limit, 64 MiB size limit and the no-zstd fallback', async () => {
  await withTmp(async (dir) => {
    const file = join(dir, 'session.v4.jsonl.zstd');
    await copyFile(FIXTURE, file);
    const small = createColdLog({ maxDecodedBytes: 600 });
    const limited = await small.readTail(file, { untilTurnStart: false });
    assert.equal(limited.reachedHead, false);
    assert.ok(limited.decodedBytes >= 600 && limited.decodedBytes < 600 + 2000);

    const big = createColdLog({ maxCompressedBytes: 1000 });
    const tooLarge = await big.readTail(file);
    assert.equal(tooLarge.tooLarge, true);
    assert.deepEqual(tooLarge.events, []);
    assert.equal((await big.findToolResult(file, 'call_1')).unavailable, true);

    const none = createColdLog({ zstdDecompress: null });
    assert.equal(none.available, false);
    assert.equal(await none.readTail(file), null);
    assert.equal(await none.readHeader(file), null);
  });
});

test('findToolResult locates the result for a call id; decode LRU stays within 6 files', async () => {
  await withTmp(async (dir) => {
    const cold = createColdLog();
    const files = [];
    for (let i = 0; i < 8; i += 1) {
      const f = join(dir, `s${i}.zstd`);
      await copyFile(FIXTURE, f);
      files.push(f);
    }
    const hit = await cold.findToolResult(files[0], 'call_3');
    assert.equal(hit.found, true);
    assert.match(hit.event.data.message.content[0].text, /# pass 55/);
    assert.equal((await cold.findToolResult(files[0], 'call_missing')).found, false);
    for (const f of files) await cold.readTail(f);
    assert.ok(cold.cacheSizes().decodedFiles <= 6);
  });
});
