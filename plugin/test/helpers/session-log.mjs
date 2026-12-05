// Test helpers: real multi-frame zstd session logs and a fake DSH host context.
// Not a *.test.mjs file, so verify.mjs does not run it on its own.
import zlib from 'node:zlib';
import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';

export const zstdAvailable = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function';

export function compressFrame(text) {
  return zlib.zstdCompressSync(Buffer.from(text, 'utf8'));
}

/** A hand-built zstd frame with one Raw block (single segment, 1-byte content size). */
export function rawFrame(content) {
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  if (body.length > 255) throw new Error('rawFrame: content must be < 256 bytes');
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const fhd = Buffer.from([0x20, body.length]); // single segment, FCS 1 byte
  const h = 1 | (0 << 1) | (body.length << 3);
  const block = Buffer.from([h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff]);
  return Buffer.concat([magic, fhd, block, body]);
}

/** A skippable frame (magic 0x184D2A5x) carrying `payload`. */
export function skippableFrame(payload, nibble = 0) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const head = Buffer.alloc(8);
  head.writeUInt32LE(0x184d2a50 + nibble, 0);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

export const jsonl = (events) => events.map((e) => JSON.stringify(e)).join('\n') + '\n';

/** Encode `events` as header frame + one frame per `perFrame` events. */
export function encodeLog(header, events, perFrame = 3) {
  const frames = [compressFrame(jsonl([header]))];
  for (let i = 0; i < events.length; i += perFrame) frames.push(compressFrame(jsonl(events.slice(i, i + perFrame))));
  return Buffer.concat(frames);
}

export function escapedDir(cwd) {
  // `\` and `:` too, so a Windows cwd (C:\Users\…) yields a single valid dir name.
  return `--${String(cwd).replace(/[/\\.:]/g, '-')}--`;
}

/** `headerCwd: null` writes a header without `cwd` (the log is still filed under `cwd`). */
export async function writeSessionLog(dshHome, cwd, id, events, { perFrame = 3, createdAt = 1795852668274, headerCwd = cwd } = {}) {
  const dir = join(dshHome, 'sessions', escapedDir(cwd), id);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'session.v4.jsonl.zstd');
  const header = { type: 'session', version: 4, id, createdAt, ...(headerCwd === null ? {} : { cwd: headerCwd }), isSeeded: false, delegationDepth: 0 };
  await writeFile(file, encodeLog(header, events, perFrame));
  return file;
}

export async function appendSessionEvents(file, events) {
  await appendFile(file, compressFrame(jsonl(events)));
}

export async function writeProjcache(dshHome, id, { cwd, title = null, todos = null, turnOutline = null, seq = 10 } = {}) {
  const dir = join(dshHome, 'storages', 'session_projcache', 'sessions');
  await mkdir(dir, { recursive: true });
  const rows = { title: { ver: 1, seq, val: title } };
  if (todos) rows.todos = { ver: 2, seq, val: todos };
  if (turnOutline) rows.turnOutline = { ver: 1, seq, val: turnOutline };
  await writeFile(join(dir, `${id}.json`), JSON.stringify({ version: 7, record: { identity: { formatVersion: 4, createdAt: 1, cwd, isSeeded: false, inheritedEventCount: 0 }, rows } }));
}

let seqCounter = 0;
/** Event factory with M0-shaped payloads. */
export const ev = {
  turnStart: (turn = 1, time) => ({ type: 'turn/start', seq: ++seqCounter, time, data: { turn } }),
  turnEnd: (reason = { kind: 'completed' }, time, turn = 1) => ({ type: 'turn/end', seq: ++seqCounter, time, data: { turn, reason } }),
  bash: (callId, command, time) => ({ type: 'tool/call', seq: ++seqCounter, time, data: { turn: 1, step: 1, callId, name: 'bash', arguments: JSON.stringify({ command }) } }),
  call: (callId, name, args = {}, time) => ({ type: 'tool/call', seq: ++seqCounter, time, data: { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) } }),
  result: (callId, text, { isError = false, time } = {}) => ({
    type: 'tool/result',
    seq: ++seqCounter,
    time,
    data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text }], isError } },
  }),
  asked: (id, callId, toolName = 'bash', time) => ({ type: 'approval/asked', seq: ++seqCounter, time, data: { id, toolName, callId, reason: 'escalate' } }),
  decided: (id, outcome = 'allowed-once', time) => ({ type: 'approval/decided', seq: ++seqCounter, time, data: { id, outcome } }),
  todo: (todos, time) => ({ type: 'todo/write', seq: ++seqCounter, time, data: { todos } }),
  retry: (time) => ({ type: 'llm/retry', seq: ++seqCounter, time, data: { retry: 1, failure: { code: 'RATE_LIMIT' } } }),
  assistant: (text, time) => ({ type: 'assistant/message', seq: ++seqCounter, time, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text }] } } }),
  user: (text, kind = 'user', time) => ({ type: 'user/message', seq: ++seqCounter, time, data: { content: [{ type: 'text', text }], source: { kind }, role: 'user' } }),
  changes: (turn = 1, time) => ({ type: 'workspace/changes', seq: ++seqCounter, time, data: { turn } }),
  chunk: (time) => ({ type: 'assistant/delta', seq: ++seqCounter, time, data: { text: 'x' } }),
};

/**
 * Fake host context: registry, gateway (`session/list`, pending events), live sessions.
 */
export function fakeHost({ workspaces = [], list = [], live = [], pending = [], archived = [], defaultWorkspaceId, services = {} } = {}) {
  const liveMap = new Map(live.map((s) => [s.id, s]));
  const state = { workspaces, list, pending, archived, invokes: [] };
  const registry = {
    list: () => state.workspaces,
    get archivedSessionIds() {
      return new Set(state.archived);
    },
    state: { defaultWorkspaceId },
  };
  const gateway = {
    async invoke(req) {
      state.invokes.push(req);
      if (req.namespace === 'session' && req.method === 'list') return { items: state.list };
      if (req.method === 'create') return { sessionId: 'session-created-1' };
      return {};
    },
    getPendingRemoteEvents: () => state.pending,
  };
  const sessions = { get: (id) => liveMap.get(id), list: () => [...liveMap.values()] };
  const all = { workspaceRegistry: registry, typertGateway: gateway, sessions, ...services };
  return {
    state,
    liveMap,
    ctx: { get: (name) => all[name] },
  };
}
