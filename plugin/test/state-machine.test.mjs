// SPEC §2.7 / §6.3.1: every §2.7.2 transition and the §2.7.3 false-positive rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEvent,
  applyPending,
  createRecord,
  effectiveState,
  finalizeCold,
  isMachineSession,
  replayEvents,
  STATE_PRIORITY,
  STATES,
  turnIsFailing,
} from '../src/state-machine.js';
import { createShellPairer } from '../src/observer.js';
import { ev } from './helpers/session-log.mjs';

const T = 1795852668000;
const run = (events, rec = createRecord('session-a'), pairer = createShellPairer()) => {
  for (const e of events) applyEvent(rec, e, { now: T, pairer });
  return rec;
};

test('8 states in SPEC priority order', () => {
  assert.deepEqual(STATES, ['error', 'approval', 'question', 'failing', 'interrupted', 'running', 'done', 'idle']);
  assert.equal(STATE_PRIORITY.error, 1);
  assert.equal(STATE_PRIORITY.idle, 8);
});

test('AC-02 sequence: running → approval → running → failing', () => {
  const rec = createRecord('s');
  const pairer = createShellPairer();
  const step = (e) => applyEvent(rec, e, { now: T, pairer });
  step(ev.turnStart(1, T));
  assert.equal(rec.state, 'running');
  step(ev.bash('c1', 'touch approved.txt', T + 1));
  step(ev.asked('ap1', 'c1', 'bash', T + 2));
  assert.equal(rec.state, 'approval');
  assert.equal(rec.approval.command, 'touch approved.txt');
  step(ev.decided('ap1', 'allowed-once', T + 3));
  assert.equal(rec.state, 'running');
  step(ev.result('c1', '[exit code: 0]', { time: T + 4 }));
  step(ev.bash('c2', 'npm test', T + 5));
  step(ev.result('c2', '[stderr]\nnot ok 1\n[exit code: 1]', { time: T + 6 }));
  step(ev.turnEnd({ kind: 'completed' }, T + 7));
  assert.equal(rec.state, 'failing');
  assert.equal(rec.evidence.at(-1).exitCode, 1);
});

test('approval also ends on the tool/result of the same callId', () => {
  const rec = run([ev.turnStart(), ev.bash('c1', 'npm publish'), ev.asked('ap', 'c1')]);
  assert.equal(rec.state, 'approval');
  run([ev.result('c1', '[exit code: 0]')], rec);
  assert.equal(rec.state, 'running');
  // decided for another id does not end it
  run([ev.bash('c2', 'rm -rf build'), ev.asked('ap2', 'c2'), ev.decided('other')], rec);
  assert.equal(rec.state, 'approval');
});

test('question: ask_user_question tool/call enters, its tool/result leaves; pending list drives the plan-review path', () => {
  const rec = run([ev.turnStart(), ev.call('q1', 'ask_user_question', { questions: [{ id: 'c', question: 'Which color?', options: [] }] })]);
  assert.equal(rec.state, 'question');
  assert.equal(rec.question.text, 'Which color?');
  run([ev.result('q1', 'Red')], rec);
  assert.equal(rec.state, 'running');

  assert.equal(applyPending(rec, { question: true, approval: false }, T), true);
  assert.equal(rec.state, 'question');
  assert.equal(applyPending(rec, { question: true, approval: false }, T), false, 'no change while still pending');
  applyPending(rec, { question: false, approval: false }, T);
  assert.equal(rec.state, 'running');

  // approval fallback through the pending list
  applyPending(rec, { question: false, approval: true }, T);
  assert.equal(rec.state, 'approval');
  applyPending(rec, { question: false, approval: false }, T);
  assert.equal(rec.state, 'running');

  // a tool/call question is not cleared by an empty pending list (no live client)
  run([ev.call('q2', 'ask_user_question', { question: 'Go?' })], rec);
  applyPending(rec, { question: false, approval: false }, T);
  assert.equal(rec.state, 'question');
  // and pending entries never touch a session that is not running
  const idle = createRecord('i');
  assert.equal(applyPending(idle, { question: true, approval: true }, T), false);
  assert.equal(idle.state, 'idle');
});

test('turn/end reason kinds (P3)', () => {
  const end = (reason) => run([ev.turnStart(), ev.turnEnd(reason, T + 10)]);
  assert.equal(end({ kind: 'completed' }).state, 'done');
  assert.equal(end({ kind: 'completed' }).doneAt, T + 10);
  assert.equal(end({ kind: 'max-tokens' }).state, 'done');
  for (const why of ['user', 'parent', 'hook']) assert.equal(end({ kind: 'aborted', reason: { kind: why } }).state, 'idle', why);
  assert.equal(end({ kind: 'aborted', reason: { kind: 'disposed' } }).state, 'interrupted');
  const err = end({ kind: 'error', error: { message: '400: bad request sk-abcdefghijklmnop', code: 'INVALID_REQUEST' } });
  assert.equal(err.state, 'error');
  assert.equal(err.error.code, 'INVALID_REQUEST');
  assert.equal(err.error.message.includes('sk-abcdefghijklmnop'), false, 'error text is redacted');
  const blocked = end({ kind: 'blocked' });
  assert.equal(blocked.state, 'error');
  assert.equal(blocked.error.code, 'blocked');
  assert.equal(end({ kind: 'interrupted' }).state, 'interrupted');
  const forked = run([ev.turnStart(), ev.turnEnd({ kind: 'forked' })]);
  assert.equal(forked.state, 'running', 'forked is ignored');
});

test('turn/start clears approval, question and error, keeps evidence', () => {
  const rec = run([ev.turnStart(), ev.bash('c', 'npm test'), ev.result('c', '[exit code: 0]'), ev.turnEnd({ kind: 'error', error: { message: 'x', code: 'E' } })]);
  assert.equal(rec.state, 'error');
  run([ev.turnStart(2)], rec);
  assert.equal(rec.state, 'running');
  assert.equal(rec.error, null);
  assert.equal(rec.evidence.length, 1);
});

test('AC-08: retries are not errors, user abort is idle, || true masks, ls failures are no evidence, fail-then-pass is done', () => {
  assert.equal(run([ev.turnStart(), ev.retry(), ev.retry(), ev.retry(), ev.turnEnd()]).state, 'done');
  assert.equal(run([ev.turnStart(), ev.retry()]).retryCount, 1);
  assert.equal(run([ev.turnStart(), ev.turnEnd({ kind: 'aborted', reason: { kind: 'user' } })]).state, 'idle');

  const masked = run([ev.turnStart(), ev.bash('m', 'npm test || true'), ev.result('m', 'failing\n[exit code: 0]'), ev.turnEnd()]);
  assert.equal(masked.state, 'done');
  assert.equal(masked.evidence.length, 0);

  const ls = run([ev.turnStart(), ev.bash('l', 'ls missing-dir'), ev.result('l', 'ls: missing-dir: No such file\n[exit code: 1]'), ev.turnEnd()]);
  assert.equal(ls.state, 'done');
  assert.equal(ls.evidence.length, 0);

  const healed = run([
    ev.turnStart(),
    ev.bash('a', 'npm test'), ev.result('a', '[exit code: 1]'),
    ev.bash('b', 'npm test -- --watch=false'), ev.result('b', '# pass 3\n# fail 0\n[exit code: 0]'),
    ev.turnEnd(),
  ]);
  assert.equal(healed.state, 'done');
  assert.deepEqual(healed.evidence.at(-1).counts, { passed: 3, total: 3 });

  // only interesting commands can fail a turn: a failed `npm publish` is evidence but not failing
  const touch = run([ev.turnStart(), ev.bash('t', 'npm publish'), ev.result('t', '[exit code: 1]'), ev.turnEnd()]);
  assert.equal(touch.evidence.length, 1);
  assert.equal(touch.state, 'done');
  // a different runner passing does not cover a failed one
  const other = run([ev.turnStart(), ev.bash('a', 'npm test'), ev.result('a', '[exit code: 1]'), ev.bash('b', 'npm run build'), ev.result('b', '[exit code: 0]'), ev.turnEnd()]);
  assert.equal(other.state, 'failing');
  assert.equal(turnIsFailing([]), false);
  // aborted tool calls produce no evidence
  const aborted = run([ev.turnStart(), ev.bash('x', 'npm test'), ev.result('x', 'Error: tool call aborted', { isError: true })]);
  assert.equal(aborted.evidence.length, 0);
});

test('runtime-context snapshots and other non-user messages change nothing', () => {
  const rec = run([ev.turnStart()]);
  const before = JSON.stringify({ ...rec, toolCalls: [...rec.toolCalls] });
  assert.equal(applyEvent(rec, ev.user('Current working directory: "/x"', 'runtime-context'), { now: T }), false);
  assert.equal(applyEvent(rec, ev.user('AGENTS.md', 'agent-instructions'), { now: T }), false);
  assert.equal(applyEvent(rec, ev.chunk(), { now: T }), false, 'stream chunks are dropped at the first line');
  assert.equal(JSON.stringify({ ...rec, toolCalls: [...rec.toolCalls] }), before);
  applyEvent(rec, ev.user('[dsh-mem0:delegated review] tidy memories'), { now: T });
  assert.equal(isMachineSession({ firstUserText: rec.firstUserText }), true);
  assert.equal(isMachineSession({ title: '[dsh-mem0:delegated review]' }), true);
  assert.equal(isMachineSession({ title: 'Fix [dsh-mem0:delegated review] parser' }), false);
  assert.equal(isMachineSession({ title: 'Normal session' }), false);
});

test('todo/write, progress from assistant text, session title', () => {
  const rec = run([
    ev.turnStart(),
    ev.todo([{ content: 'write notes', status: 'completed' }, { content: 'run tests', status: 'in_progress' }, { content: 'sum', status: 'pending' }]),
    ev.assistant('Ran the tests. Two failed; fixing next.'),
    { type: 'session/title', seq: 99, data: { title: 'Fix the tests' } },
  ]);
  assert.deepEqual({ done: rec.todo.done, total: rec.todo.total, current: rec.todo.current }, { done: 1, total: 3, current: 'run tests' });
  assert.equal(rec.progress, 'Ran the tests.');
  assert.equal(rec.eventTitle, 'Fix the tests');
});

test('cold rules: unfinished turn older than 2 min, unresolved approval or question → interrupted', () => {
  const now = T + 10 * 60 * 1000;
  const killed = replayEvents('k', [ev.turnStart(1, T), ev.bash('c', 'npm test', T + 1)], { now });
  finalizeCold(killed, { live: false, now });
  assert.equal(killed.state, 'interrupted');

  const fresh = replayEvents('f', [ev.turnStart(1, now - 30 * 1000)], { now });
  finalizeCold(fresh, { live: false, now });
  assert.equal(fresh.state, 'running', 'a turn started 30 s ago in another process is still running');

  const elsewhere = replayEvents('e', [ev.turnStart(1, T)], { now });
  finalizeCold(elsewhere, { live: false, now, runningElsewhere: true });
  assert.equal(elsewhere.state, 'running', 'session/list says another process runs it');

  const waiting = replayEvents('w', [ev.turnStart(1, now - 1000), ev.bash('c', 'x'), ev.asked('a', 'c')], { now });
  finalizeCold(waiting, { live: false, now });
  assert.equal(waiting.state, 'interrupted');

  const asking = replayEvents('q', [ev.turnStart(1, now - 1000), ev.call('q', 'ask_user_question', {})], { now });
  finalizeCold(asking, { live: false, now });
  assert.equal(asking.state, 'interrupted');

  const live = replayEvents('l', [ev.turnStart(1, T)], { now });
  assert.equal(finalizeCold(live, { live: true, now }), false);
  assert.equal(live.state, 'running');

  const done = replayEvents('d', [ev.turnStart(1, T), ev.turnEnd({ kind: 'completed' }, T + 5)], { now });
  finalizeCold(done, { live: false, now });
  assert.equal(done.state, 'done');
});

test('time decay: done after recentDoneHours and attention after 7 days read as idle', () => {
  const rec = run([ev.turnStart(1, T), ev.turnEnd({ kind: 'completed' }, T)]);
  assert.equal(effectiveState(rec, T + 3600e3, 2), 'done');
  assert.equal(effectiveState(rec, T + 3 * 3600e3, 2), 'idle');
  const err = run([ev.turnStart(1, T), ev.turnEnd({ kind: 'error', error: { message: 'x' } }, T)]);
  assert.equal(effectiveState(err, T + 6 * 86400e3, 24), 'error');
  assert.equal(effectiveState(err, T + 8 * 86400e3, 24), 'idle');
});

test('evidence window keeps the last 5, counts recognised, commands redacted', () => {
  const events = [ev.turnStart()];
  for (let i = 0; i < 7; i += 1) events.push(ev.bash(`c${i}`, `NPM_TOKEN=abc123secret npm test -- --shard=${i}`), ev.result(`c${i}`, `Tests: ${i} passed, ${i} total\n[exit code: 0]`));
  const rec = run(events);
  assert.equal(rec.evidence.length, 5);
  assert.equal(rec.evidence[0].command.includes('abc123secret'), false);
  assert.deepEqual(rec.evidence.at(-1).counts, { passed: 6, total: 6 });
  assert.match(rec.evidence[0].id, /^e[0-9a-f]{16}$/);
});

// 0.2.3 (SPEC §5.6, probe Q): the host's truncation notice on the last line of a long
// output must not put its temp path into the evidence summary, live or cold.
test('host truncation notice at the end of a long output: evidence summary keeps the byte count, not the path', () => {
  const path = '/var/folders/aa/bb1234567890/T/dsh-tool-results/call_cf8f1ff00aa04862aeaf6b22.txt';
  const long = `${Array.from({ length: 80 }, (_, i) => `not ok ${i + 1} - case ${i + 1} failed with a long reason`).join('\n')}\n(Omitted 14512 bytes. Full formatted result stored at: ${path})\n[exit code: 1]`;
  const events = [ev.turnStart(), ev.bash('c1', 'npm test'), ev.result('c1', long), ev.turnEnd()];
  const short = [ev.turnStart(), ev.bash('c2', 'npm test'), ev.result('c2', `(Omitted 42 bytes. Full formatted result stored at: ${path})\n[exit code: 1]`), ev.turnEnd()];
  for (const [label, rec] of [['live', run(events)], ['cold', replayEvents('session-cold', events)], ['cold, short', replayEvents('session-cold-2', short)]]) {
    const [item] = rec.evidence;
    assert.equal(item.status, 'failed', label);
    assert.equal(item.exitCode, 1, label);
    assert.equal(item.summary.includes('/var/folders'), false, `${label}: ${item.summary}`);
    assert.match(item.summary, /Omitted (14512|42) bytes\. Full formatted result stored at: \[host temp file\]\) \[exit code: 1\]$/, `${label}: ${item.summary}`);
  }
});

test('host temp path in a turn/end error message: the error line carries the placeholder', () => {
  const rec = run([ev.turnStart(), ev.turnEnd({ kind: 'error', error: { code: 'tool_failed', message: 'Tool failed (Omitted 9 bytes. Full formatted result stored at: /private/var/folders/x/T/r.txt) see /tmp/dsh/log.txt' } })]);
  assert.equal(rec.state, 'error');
  assert.equal(rec.error.message, 'Tool failed (Omitted 9 bytes. Full formatted result stored at: [host temp file]) see [temp path]');
});

test('replayEvents & applyEvent ignore notices, non-user messages, and Slate handoff/relay noise for firstUserText & progress', () => {
  const rec = replayEvents('s-noise', [
    { type: 'user/message', seq: 1, time: T, data: { source: { kind: 'dsh-slate', form: 'notice' }, content: '【Slate 项目交接】\n- [当前阶段] x' } },
    { type: 'user/message', seq: 2, time: T + 1, data: { source: { kind: 'user', form: 'notice' }, content: 'notice marked user' } },
    { type: 'user/message', seq: 3, time: T + 2, data: { source: { kind: 'user' }, content: '【上个对话进度：「Orders」】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。' } },
    { type: 'user/message', seq: 4, time: T + 3, data: { source: { kind: 'user' }, content: '[Slate auto-handoff, not from the user] - [Current stage] old' } },
    { type: 'assistant/message', seq: 5, time: T + 4, data: { message: { content: '【Slate 自动交接，不是用户发的】 - [当前阶段] echo' } } },
    { type: 'user/message', seq: 6, time: T + 5, data: { source: { kind: 'user' }, content: '真实用户问题：修复分页' } },
    { type: 'assistant/message', seq: 7, time: T + 6, data: { message: { content: '已修复分页逻辑。' } } },
  ]);
  assert.equal(rec.firstUserText, '真实用户问题：修复分页');
  assert.equal(rec.progress, '已修复分页逻辑。');
  assert.equal(rec.recentUserMessages.length, 1);
  assert.equal(rec.recentUserMessages[0].text, '真实用户问题：修复分页');
});
