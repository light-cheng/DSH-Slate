// Regenerates test/fixtures/coldlog-60frames.jsonl.zstd (SPEC AC-05: a ≥ 50-frame log).
// Synthetic events, no paths of this machine. Layout: header frame, 58 compressed event
// frames, one skippable frame whose payload holds the zstd magic bytes, and one
// hand-built Raw-block frame whose content holds them too (an unparsable line).
// Run: node test/fixtures/make-coldlog-fixture.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const frame = (events) => zlib.zstdCompressSync(Buffer.from(events.map((e) => JSON.stringify(e)).join('\n') + '\n'));
const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const skippable = (payload) => {
  const head = Buffer.alloc(8);
  head.writeUInt32LE(0x184d2a53, 0);
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([head, payload]);
};
const rawFrame = (body) => {
  const h = 1 | (body.length << 3);
  return Buffer.concat([magic, Buffer.from([0x20, body.length, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff]), body]);
};

const T0 = 1795852668000;
let seq = 0;
const e = (type, data) => ({ type, seq: ++seq, time: T0 + seq * 1000, data });
const parts = [frame([{ type: 'session', version: 4, id: 'session-fixture-60', createdAt: T0, cwd: '/work/fixture-repo', isSeeded: false, delegationDepth: 0 }])];
for (let turn = 1; turn <= 29; turn += 1) {
  const callId = `call_${turn}`;
  const fail = turn === 29;
  parts.push(frame([
    e('turn/start', { turn }),
    e('user/message', { content: [{ type: 'text', text: `step ${turn}` }], source: { kind: 'user' } }),
    e('tool/call', { turn, step: 1, callId, name: 'bash', arguments: JSON.stringify({ command: 'npm test' }) }),
  ]));
  if (turn === 15) parts.push(skippable(Buffer.concat([magic, Buffer.from('skip me'), magic])));
  if (turn === 20) parts.push(rawFrame(Buffer.concat([Buffer.from('{"type":"noise","b":"'), magic, Buffer.from('"}\n')])));
  parts.push(frame([
    e('tool/result', { turn, step: 1, message: { role: 'tool', toolCallId: callId, source: { kind: 'tool', callId }, isError: false,
      content: [{ type: 'text', text: fail ? '# pass 54\n# fail 1\n[stderr]\nnot ok 55\n[exit code: 1]' : `# pass 55\n# fail 0\n[exit code: 0]` }] } }),
    e('assistant/message', { turn, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: `Turn ${turn} finished. More text.` }] } }),
    e('turn/end', { turn, reason: { kind: 'completed' } }),
  ]));
}
const out = Buffer.concat(parts);
writeFileSync(fileURLToPath(new URL('./coldlog-60frames.jsonl.zstd', import.meta.url)), out);
console.log(`frames: ${parts.length}, bytes: ${out.length}`);
