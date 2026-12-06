// M3 sidebar view model (SPEC §4.2–§4.7). Pure functions, fixture snapshot only.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createTranslator } from '../src/i18n/index.js';
import zhDict from '../src/i18n/zh.js';
import enDict from '../src/i18n/en.js';
import {
  sbCanEditHere,
  sbEditHereText,
  sbInsertIntoComposer,
  sbAllView,
  sbBranch,
  sbCanDispatch,
  sbCanFix,
  sbBackground,
  sbCanSaveToMemory,
  sbCompactCommand,
  sbCurrentView,
  sbEvidenceText,
  sbFeedStamp,
  sbOutputAfterError,
  sbOutputPayload,
  SB_OUTPUT_WAIT_MS,
  SB_OUTPUT_RATE_DELAY_MS,
  SB_OUTPUT_RATE_RETRIES,
  sbFormatTime,
  sbLine2,
  sbNormalizeDetail,
  sbPlural,
  sbRatio,
  sbRatioLabel,
  sbSnapshotUpdatedAt,
  sbChecklistMode,
  sbChecklistRatio,
  sbReminderLine,
  sbReminderLog,
  sbReminderGroups,
  sbReminderLayout,
  sbReminderSubject,
  sbReminderTimes,
  sbFormatLogTime,
  sbRemindOn,
  sbReminderWording,
  sbPartsText,
  sbReminderDone,
  sbReminderStatus,
  sbCanAcknowledge,
  sbReminderDoneTag,
  sbSubjectParts,
  sbSummaryParts,
  sbReminderOutputId,
  sbReminderOutputKey,
  sbReminderOutputNext,
  SB_REMIND_KINDS,
} from '../src/ui/model.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/snapshot-v3.json', import.meta.url), 'utf8'));
const zh = createTranslator('zh');
const en = createTranslator('en');

test('current view (P4): needs-you / running / done are disjoint; idle is not shown', () => {
  const v = sbCurrentView(fixture, 'ses_fx06running');
  assert.equal(v.projectId, 'p3f9a1c0d2e4b6a8c');
  assert.equal(v.unassigned, false);
  // ses_fx06running is escalated in the fixture (M8): it is in needs-you, after the attention states.
  assert.deepEqual(v.need.map((s) => s.id), ['ses_fx01error', 'ses_fx02approval', 'ses_fx04failing', 'ses_fx06running']);
  assert.deepEqual(v.running.map((s) => s.state), []);
  assert.deepEqual(v.done.map((s) => s.state), ['done']);
  const ids = [...v.need, ...v.running, ...v.done].map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.includes('ses_fx11idle'), false);
  assert.equal(v.mine.id, 'ses_fx06running');
});

test('escalated sessions join needs-you (after interrupted) and leave running / done, in both views', () => {
  const snap = JSON.parse(JSON.stringify(fixture));
  assert.equal(snap.sessions.find((s) => s.id === 'ses_fx06running').escalated, true, 'fixture: an escalated running session');
  const done = snap.sessions.find((s) => s.id === 'ses_fx08done');
  done.escalated = true;
  const v = sbCurrentView(snap, 'ses_fx06running');
  // Escalated non-attention sessions come after the attention states, newest state first.
  assert.deepEqual(v.need.map((s) => s.id), ['ses_fx01error', 'ses_fx02approval', 'ses_fx04failing', 'ses_fx06running', 'ses_fx08done']);
  assert.deepEqual([v.running.length, v.done.length], [0, 0]);
  const all = sbAllView(snap);
  assert.ok(all.attention.some((s) => s.id === 'ses_fx06running'));
  assert.equal(all.running.some((s) => s.id === 'ses_fx06running'), false);
});

test('current view: unassigned project shows no checklist; unknown session resolves to nothing', () => {
  const unassigned = fixture.sessions.find((s) => s.projectId === 'unassigned');
  const v = sbCurrentView(fixture, unassigned.id);
  assert.equal(v.unassigned, true);
  assert.equal(sbChecklistMode(v.project, v.unassigned), '');
  assert.equal(sbCurrentView(fixture, 'ses_missing').projectId, '');
});

test('checklist mode and bar ratio come from the checklist counts only', () => {
  const [p0, p1] = fixture.projects;
  assert.equal(sbChecklistMode(p0, false), 'list');
  assert.equal(sbChecklistRatio(p0.checklist), 12 / 30);
  assert.equal(sbChecklistMode(p1, false), 'nofile');
  assert.equal(sbChecklistMode({ checklist: { ...p1.checklist, hint: null } }, false), '', 'dismissed hint hides the block');
  assert.equal(sbChecklistRatio({ done: 3, total: 0 }), 0);
});

test('reminder line (§4.3): newest only, response / delivery text, hidden when off or expired > 1 h', () => {
  const now = Date.parse('2026-11-29T15:00:00Z');
  const at = (min) => new Date(now - min * 60_000).toISOString();
  const s = (reminder) => ({ id: 'a', state: 'running', reminder });
  const ok = sbReminderLine(zh, s({ at: at(5), kind: 'stale', delivery: 'delivered', response: 'ok', responseCode: 'rerun-pass', responseText: '已重跑，通过 ✓', summary: '改了 store.js' }), {}, now);
  assert.deepEqual([ok.kind, ok.resp.text, ok.resp.tone], ['改后没重测', '已重跑，通过 ✓', 'ok']);
  assert.match(ok.title, /改了 store\.js$/);
  // M8 sends a locale-neutral responseCode: an English UI never shows the Host's Chinese text.
  assert.equal(sbReminderLine(en, s({ at: at(5), kind: 'gap', response: 'ok', responseCode: 'check-pass', responseText: '已补跑，通过 ✓' }), {}, now).resp.text, 'Checked, passed ✓');
  assert.deepEqual(sbReminderLine(en, s({ at: at(5), kind: 'gap', response: 'none', responseCode: 'none' }), {}, now).resp, { text: "Model didn't respond", tone: 'none' });
  // 0.2.1: handed to you says what happened, then 「请你看一下」.
  assert.deepEqual(sbReminderLine(zh, s({ at: at(5), kind: 'loop', response: 'escalated', responseCode: 'escalated', attempt: 2, summary: 'npm test 换了参数仍失败 2 次' }), {}, now).resp, { text: '提醒 2 次模型还在重试 npm test → 请你看一下', tone: 'escalated' });
  assert.deepEqual(sbReminderLine(en, s({ at: at(5), kind: 'gap', response: 'escalated', responseCode: 'escalated', attempt: 3 }), {}, now).resp, { text: 'Reminded 3×, model didn\'t run a check → take a look', tone: 'escalated' });
  const titles = (id) => ({ a: '修复登录', 'ses-new': '接手：修复登录' })[id] || '';
  assert.equal(sbReminderLine(zh, s({ at: at(5), kind: 'conflict', delivery: 'sent', response: 'pending' }), {}, now, titles).resp.text, '已发给「修复登录」', 'sent names the reminded session');
  assert.equal(sbReminderLine(zh, s({ at: at(5), kind: 'gap', delivery: 'spawned', response: 'pending', spawnedSessionId: 'ses-new' }), {}, now, titles).resp.text, '已开新会话「接手：修复登录」');
  assert.equal(sbReminderLine(zh, s({ at: at(5), kind: 'gap', delivery: 'spawned', response: 'pending', spawnedSessionId: 'gone' }), {}, now, titles).resp.text, '已开新会话', 'unknown child → bare text');
  assert.equal(sbReminderLine(zh, s({ at: at(5), kind: 'conflict', delivery: 'queued', response: 'pending' }), {}, now).resp.text, '排队中');
  assert.equal(sbReminderLine(zh, s({ at: at(30), kind: 'gap', delivery: 'expired', response: 'pending' }), {}, now).resp.text, '已失效');
  assert.equal(sbReminderLine(zh, s({ at: at(61), kind: 'gap', delivery: 'expired', response: 'pending' }), {}, now), null);
  assert.equal(sbReminderLine(zh, s({ at: at(5), kind: 'gap', response: 'none' }), { remind: { enabled: true, level: 'off' } }, now), null);
  assert.equal(sbReminderLine(zh, s({ at: at(5), kind: 'gap', response: 'none' }), { remind: { enabled: false, level: 'standard' } }, now), null);
  assert.equal(sbReminderLine(zh, s(null), {}, now), null);
  assert.equal(sbRemindOn({}), true, 'no remind settings yet (before M8) → on');
});

test('reminder log: newest first, ≤ 50, unanswered / escalated counts', () => {
  const entries = Array.from({ length: 60 }, (_, i) => ({ at: new Date(Date.UTC(2026, 10, 29, 10, i)).toISOString(), kind: 'gap', response: i % 10 === 0 ? 'escalated' : i % 3 === 0 ? 'none' : 'ok' }));
  const log = sbReminderLog({ reminderLog: entries });
  assert.equal(log.entries.length, 50);
  assert.equal(log.entries[0].at, entries[59].at);
  assert.equal(log.escalated, log.entries.filter((e) => e.response === 'escalated').length);
  assert.equal(log.unanswered, log.entries.filter((e) => e.response === 'none').length);
  assert.deepEqual(sbReminderLog({}).entries, []);
});

test('reminder log, one row per problem: 3 reminders of the same cause fold into 1 row, handed to you (user 2026-12-03)', () => {
  const day = (h, m) => new Date(2026, 11, 2, h, m).toISOString();
  const base = { sessionId: 's1', kind: 'gap', causeId: 'cA', summary: '改了 delete-qdrant-collection.ps1，之后没有跑验证' };
  const log = sbReminderGroups({
    reminderLog: [
      { ...base, at: day(13, 30), attempt: 3, delivery: 'delivered', response: 'escalated', responseCode: 'escalated', responseText: '提醒未回应（3 次）→ 已升级给你' },
      { ...base, at: day(11, 20), attempt: 2, delivery: 'delivered', response: 'pending' },
      { ...base, at: day(10, 50), attempt: 1, delivery: 'delivered', response: 'pending' },
    ],
  });
  assert.equal(log.groups.length, 1);
  const g = log.groups[0];
  assert.equal(g.entries.length, 3);
  assert.deepEqual(g.entries.map((e) => e.attempt), [1, 2, 3], 'oldest first inside the row');
  assert.equal(g.status, 'handed');
  assert.equal(g.count, 3);
  assert.equal(g.subject, 'delete-qdrant-collection.ps1');
  const w = sbReminderWording(zh, { ...g.latest, attempt: g.count }, { status: g.status });
  assert.equal(sbPartsText(w.lead), '提醒 3 次模型没补跑 →');
  assert.equal(sbPartsText(w.ask), '让它补跑测试或构建', 'no 「或点知道了」: the button sits next to it (user 2026-12-04)');
  assert.equal(sbPartsText(w.hint), '模型补跑测试或构建，或你在那个会话里回复，都会自动消失');
  const we = sbReminderWording(en, { ...g.latest, attempt: g.count }, { status: g.status });
  assert.equal(`${sbPartsText(we.lead)} ${sbPartsText(we.ask)}`, 'Reminded 3×, model didn\'t run a check → ask it to run a test or build');
  assert.equal(log.forYou, 1);
  assert.equal(log.waiting, 0);
  assert.equal(zh('board.remindLog.sub', { e: log.forYou, u: log.waiting }), '1 件要你看 · 0 件在等模型');
  assert.equal(en('board.remindLog.sub', { e: log.forYou, u: log.waiting }), '1 for you · 0 waiting on the model');
  // Today: times only; another day: the date once, in front.
  assert.equal(sbReminderTimes(g.entries, new Date(2026, 11, 2, 18, 0).getTime()), '10:50 / 11:20 / 13:30');
  assert.equal(sbReminderTimes(g.entries, new Date(2026, 11, 3, 9, 0).getTime()), '12-02 10:50 / 11:20 / 13:30');
});

test('reminder log 「查看输出」 (0.2.3): a button only with its own session\'s evidenceId; waiting / handed / done alike; old entries none', () => {
  const at = (m) => new Date(Date.UTC(2026, 11, 6, 2, m)).toISOString();
  const ID1 = 'e0123456789abcdef';
  const ID2 = 'efedcba9876543210';
  const log = sbReminderGroups({
    reminderLog: [
      // handed to you, two reminders with ids
      { at: at(1), sessionId: 's1', kind: 'failing', causeId: 'cF', attempt: 1, delivery: 'delivered', response: 'pending', evidenceId: ID1 },
      { at: at(2), sessionId: 's1', kind: 'failing', causeId: 'cF', attempt: 2, delivery: 'delivered', response: 'escalated', responseCode: 'escalated', evidenceId: ID2 },
      // waiting on the model
      { at: at(3), sessionId: 's2', kind: 'stale', causeId: 'cS', attempt: 1, delivery: 'delivered', response: 'pending', evidenceId: ID1 },
      // done
      { at: at(4), sessionId: 's3', kind: 'loop', causeId: 'cL', attempt: 1, delivery: 'delivered', response: 'ok', responseCode: 'fixed', evidenceId: ID2 },
      // written before 0.2.3: no field
      { at: at(5), sessionId: 's4', kind: 'failing', causeId: 'cO', attempt: 1, delivery: 'delivered', response: 'ok', responseCode: 'fixed' },
      // a kind without a command
      { at: at(6), sessionId: 's5', kind: 'gap', causeId: 'cG', attempt: 1, delivery: 'delivered', response: 'pending' },
    ],
  });
  const ids = Object.fromEntries(log.groups.map((g) => [g.status === 'handed' ? 'handed' : g.sessionId, g.entries.map((e) => sbReminderOutputId(e, g.sessionId))]));
  assert.deepEqual(ids.handed, [ID1, ID2], 'handed to you: each reminder its own check');
  assert.deepEqual(ids.s2, [ID1], 'waiting on the model: shown too');
  assert.deepEqual(ids.s3, [ID2], 'done: shown');
  assert.deepEqual(ids.s4, [''], 'old entry: no button');
  assert.deepEqual(ids.s5, [''], 'gap: no button');
  // Another session's entry, or a malformed id, never opens anything.
  assert.equal(sbReminderOutputId({ sessionId: 's9', evidenceId: ID1 }, 's1'), '');
  assert.equal(sbReminderOutputId({ sessionId: 's1', evidenceId: '../x' }, 's1'), '');
  assert.equal(sbReminderOutputId({ sessionId: 's1', evidenceId: ID1 }, ''), '');
  assert.equal(sbReminderOutputId(null, 's1'), '');
  // The labels are the detail's own keys (Hide in English, as the detail).
  assert.deepEqual([zh('sidebar.detail.viewOutput'), zh('sidebar.detail.collapse')], ['查看输出', '收起']);
  assert.deepEqual([en('sidebar.detail.viewOutput'), en('sidebar.detail.collapse')], ['View output', 'Hide']);
});

test('reminder log 「查看输出」: one panel at a time in the whole log; folding its problem closes it', () => {
  const g1 = 's1\u0000cF@x';
  const g2 = 's2\u0000cS@y';
  const k10 = sbReminderOutputKey(g1, 0);
  const k11 = sbReminderOutputKey(g1, 1);
  const k20 = sbReminderOutputKey(g2, 0);
  assert.notEqual(k10, k11);
  let open = '';
  open = sbReminderOutputNext(open, { toggle: k10 });
  assert.equal(open, k10);
  open = sbReminderOutputNext(open, { toggle: k11 });
  assert.equal(open, k11, 'opening the 2nd reminder closes the 1st');
  open = sbReminderOutputNext(open, { toggle: k20 });
  assert.equal(open, k20, 'another problem: still one panel');
  assert.equal(sbReminderOutputNext(open, { closeGroup: g1 }), k20, 'folding another problem keeps it');
  assert.equal(sbReminderOutputNext(open, { closeGroup: g2 }), '', 'folding its problem closes it');
  assert.equal(sbReminderOutputNext(k20, { toggle: k20 }), '', 'Hide closes it');
  assert.equal(sbReminderOutputNext(k10, {}), k10);
});

test('reminder log: "replied" (the user wrote to the session) is handled, grey; counts in neither footer number (0.2.1)', () => {
  const day = (h, m) => new Date(2026, 11, 4, h, m).toISOString();
  const base = { sessionId: 's1', kind: 'stale', causeId: 'cS', summary: '`npm test` 通过后又改了 src/start.js' };
  const log = sbReminderGroups({
    reminderLog: [
      { ...base, at: day(17, 28), attempt: 2, delivery: 'delivered', response: 'replied', responseCode: 'replied', responseText: '你已在会话里回应' },
      { ...base, at: day(17, 11), attempt: 1, delivery: 'delivered', response: 'pending' },
    ],
  });
  assert.equal(log.groups[0].status, 'handled');
  assert.deepEqual([log.forYou, log.waiting], [0, 0]);
  assert.equal(zh('remind.response.replied'), '你已在会话里回应');
  assert.equal(en('remind.response.replied'), 'You replied in the session');
});

test('reminder log: different problems stay apart; an answered cause that comes back starts a new row; old entries without causeId still group', () => {
  const at = (m) => new Date(Date.UTC(2026, 11, 3, 2, m)).toISOString();
  const log = sbReminderGroups({
    reminderLog: [
      { at: at(1), sessionId: 's1', kind: 'gap', causeId: 'cA', summary: '改了 a.js，之后没有跑验证', attempt: 1, response: 'ok', responseCode: 'check-pass' },
      { at: at(2), sessionId: 's1', kind: 'gap', causeId: 'cB', summary: '改了 b.js，之后没有跑验证', attempt: 1, response: 'pending', delivery: 'delivered' },
      { at: at(3), sessionId: 's2', kind: 'gap', causeId: 'cC', summary: '改了 a.js，之后没有跑验证', attempt: 1, response: 'pending', delivery: 'queued' },
      { at: at(4), sessionId: 's1', kind: 'stale', causeId: 'cD', summary: '改了 a.js，还在用改动前 npm test 的通过结果', attempt: 1, response: 'pending', delivery: 'delivered' },
      { at: at(5), sessionId: 's1', kind: 'gap', causeId: 'cA', summary: '改了 a.js，之后没有跑验证', attempt: 1, response: 'pending', delivery: 'delivered' },
      // written before causeId existed in the log: session + kind + summary
      { at: at(6), sessionId: 's3', kind: 'loop', summary: 'npm test 换了参数仍失败 3 次', attempt: 1, response: 'pending', delivery: 'delivered' },
      { at: at(7), sessionId: 's3', kind: 'loop', summary: 'npm test 换了参数仍失败 3 次', attempt: 2, response: 'none', responseCode: 'none' },
    ],
  });
  assert.equal(log.groups.length, 6);
  // 0.2.1 (user 2026-12-04): open ones first, done ones last; newest first in each.
  assert.deepEqual(log.groups.map((g) => g.entries.length), [1, 1, 1, 1, 2, 1]);
  assert.deepEqual(log.groups.map((g) => g.status), ['waiting', 'waiting', 'waiting', 'waiting', 'handled', 'handled']);
  assert.deepEqual(log.groups.map((g) => g.subject), ['a.js', 'a.js', 'a.js', 'b.js', 'npm test', 'a.js']);
  assert.equal(log.waiting, 4);
  assert.equal(log.forYou, 0);
  assert.equal(log.done, 2);
  assert.equal(zh('remind.tag.handled'), '已处理');
  assert.equal(zh('remind.tag.waiting'), '在等模型');
  assert.equal(zh('board.remindLog.done', { n: log.done }), '已处理 2');
});

test('reminder log layout: the come-back split runs once over the open ones, 要你看 before 在等模型 in each part; done last, unsplit (user 2026-12-04)', () => {
  const at = (h) => new Date(Date.UTC(2026, 11, 4, h, 0)).toISOString();
  const cid = (c) => `c${c.repeat(16)}`;
  const e = (h, c, response, extra = {}) => ({ at: at(h), sessionId: `s${c}`, kind: 'gap', causeId: cid(c), summary: `改了 ${c}.js，之后没有跑验证`, attempt: 1, response, delivery: 'delivered', ...extra });
  const log = sbReminderGroups({
    reminderLog: [
      e(1, '1', 'pending'), // earlier, waiting
      e(2, '2', 'escalated', { responseCode: 'escalated' }), // earlier, handed
      e(3, '3', 'ok', { responseCode: 'check-pass' }), // done (inside the absence)
      e(4, '4', 'pending'), // away, waiting
      e(5, '5', 'escalated', { responseCode: 'escalated' }), // away, handed
      e(6, '6', 'pending'), // away, waiting
      e(9, '7', 'pending'), // after coming back, waiting
      e(9, '8', 'acknowledged', { responseCode: 'acknowledged' }), // done
    ],
  });
  const away = { sinceMs: Date.parse(at(3)), untilMs: Date.parse(at(8)), durationText: '5 小时' };
  const show = (items) => items.map((x) => (x.type === 'row' ? `${x.g.status}:${x.g.sessionId}` : x.type === 'div' ? `--${x.mode}` : '==done'));
  assert.deepEqual(show(sbReminderLayout(log.groups, away)), [
    'waiting:s7',
    '--away', 'handed:s5', 'waiting:s6', 'waiting:s4',
    '--earlier', 'handed:s2', 'waiting:s1',
    '==done', 'acked:s8', 'handled:s3',
  ]);
  // Without the banner: no split, same status order.
  assert.deepEqual(show(sbReminderLayout(log.groups, null)), ['handed:s5', 'handed:s2', 'waiting:s7', 'waiting:s6', 'waiting:s4', 'waiting:s1', '==done', 'acked:s8', 'handled:s3']);
  // An empty part has no line; nothing open → no line at all.
  const awayOnly = { sinceMs: Date.parse(at(0)), untilMs: Date.parse(at(8)) };
  assert.deepEqual(show(sbReminderLayout(log.groups, awayOnly)).filter((x) => x.startsWith('--')), ['--away']);
  const doneOnly = log.groups.filter((g) => sbReminderDone(g.status));
  assert.deepEqual(show(sbReminderLayout(doneOnly, away)), ['==done', 'acked:s8', 'handled:s3']);
});

test('reminder log (0.2.1): 知道了 → acked, counted with the done ones; order 要你看 → 在等模型 → 已处理', () => {
  const at = (m) => new Date(2026, 11, 4, 17, m).toISOString();
  const cid = (c) => `c${c.repeat(16)}`;
  const log = sbReminderGroups({
    reminderLog: [
      { at: at(1), sessionId: 's1', kind: 'loop', causeId: cid('1'), summary: 'pytest 换了参数仍失败 2 次', attempt: 1, response: 'ok', responseCode: 'fixed' },
      { at: at(11), sessionId: 's2', kind: 'stale', causeId: cid('2'), summary: '改了 a/启动.bat、b/gui.py，还在用改动前 python -m pytest -q 的通过结果', attempt: 1, response: 'acknowledged', responseCode: 'acknowledged', respondedAt: at(52), delivery: 'delivered' },
      { at: at(20), sessionId: 's3', kind: 'gap', causeId: cid('3'), summary: '改了 x/weekly_report.py，之后没有跑验证', attempt: 2, response: 'escalated', responseCode: 'escalated' },
      { at: at(30), sessionId: 's4', kind: 'gap', causeId: cid('4'), summary: '改了 y.py，之后没有跑验证', attempt: 1, response: 'pending', delivery: 'delivered' },
    ],
  });
  assert.deepEqual(log.groups.map((g) => g.status), ['handed', 'waiting', 'acked', 'handled']);
  assert.deepEqual([log.forYou, log.waiting, log.done], [1, 1, 2]);
  assert.equal(sbReminderDone('acked'), true);
  assert.equal(sbReminderStatus({ response: 'acknowledged' }), 'acked');
  const acked = log.groups[2].latest;
  assert.equal(sbCanAcknowledge(acked), false, 'no 知道了 on a done row');
  assert.equal(sbCanAcknowledge(log.groups[0].latest), true);
  assert.equal(sbCanAcknowledge(log.groups[1].latest), true);
  assert.equal(sbCanAcknowledge({ response: 'pending', causeId: 'cA' }), false, 'no cause id the Host knows');
  const now = new Date(2026, 11, 4, 18, 30).getTime();
  assert.deepEqual(sbReminderDoneTag(zh, acked, now), { icon: '✓', text: '你已确认 · 17:52', kind: 'acked' });
  assert.deepEqual(sbReminderDoneTag(zh, { response: 'replied', respondedAt: at(49) }, now), { icon: '↩︎', text: '你已在会话里回应 · 17:49', kind: 'replied' });
  assert.deepEqual(sbReminderDoneTag(en, { response: 'ok' }, now), { icon: '✓', text: 'Handled', kind: 'handled' });
  // response none (user 2026-12-04): grey ○ 模型未回应 in the done group, same wording as the session row.
  assert.deepEqual(sbReminderDoneTag(zh, { response: 'none' }, now), { icon: '○', text: '模型未回应', kind: 'none' });
  assert.deepEqual(sbReminderDoneTag(en, { response: 'none' }, now), { icon: '○', text: "Model didn't respond", kind: 'none' });
  assert.equal(sbReminderStatus({ response: 'none' }), 'handled');
  assert.equal(sbReminderDone(sbReminderStatus({ response: 'none' })), true);
  // Subject and details: file base names, full path on hover; commands as chips.
  assert.deepEqual(sbSubjectParts(acked), [
    { type: 'file', text: '启动.bat', title: 'a/启动.bat' },
    { type: 'text', text: '、' },
    { type: 'file', text: 'gui.py', title: 'b/gui.py' },
  ]);
  assert.deepEqual(sbSummaryParts(acked).filter((p) => p.type === 'code'), [{ type: 'code', text: 'python -m pytest -q', title: 'python -m pytest -q' }]);
  assert.deepEqual(sbSummaryParts({ kind: 'gap', summary: '改了 一个很长的名字…' }), [{ type: 'text', text: '改了 一个很长的名字…' }], 'clipped: as it is');
});

test('reminder wording (0.2.1): the seven kinds, waiting and handed, zh / en', () => {
  const sum = {
    stale: '改了 src/a.js，还在用改动前 npm test 的通过结果',
    gap: '改了 src/a.js，之后没有跑验证',
    loop: 'pytest 换了参数仍失败 3 次',
    conflict: '和「整理文档」同时改了 src/a.js',
    regress: 'npm test 在「整理文档」通过，这里失败',
    relay: '上下文快到折叠线，提醒写交接',
    recon: '验证通过，提醒勾选 PROGRESS.md',
  };
  const text = (kind, status, tr = zh) => {
    const w = sbReminderWording(tr, { kind, summary: sum[kind], attempt: 2 }, { status });
    return status === 'waiting' ? [sbPartsText(w.sentence) + (w.cmd ? ` ${w.cmd}` : ''), sbPartsText(w.hint)] : [`${sbPartsText(w.lead)} ${sbPartsText(w.ask)}`, sbPartsText(w.hint)];
  };
  assert.deepEqual(text('stale', 'waiting'), ['已提醒模型，等它重跑 npm test', '模型重跑这条命令后自动消失；你在那个会话里回复，或点「知道了」，也会消掉']);
  assert.deepEqual(text('stale', 'handed'), ['提醒 2 次模型没重跑 → 让它重跑 npm test', '模型重跑这条命令，或你在那个会话里回复，都会自动消失']);
  assert.deepEqual(text('gap', 'waiting'), ['已提醒模型，等它补跑测试或构建', '模型补跑测试或构建后自动消失；你在那个会话里回复，或点「知道了」，也会消掉']);
  assert.deepEqual(text('loop', 'handed'), ['提醒 2 次模型还在重试 pytest → 让它停下来换个思路', '模型停止重试，或 pytest 通过，或你在那个会话里回复，都会自动消失']);
  assert.deepEqual(text('conflict', 'waiting'), ['已提醒模型，等它先看「整理文档」的改动', '模型不再改 a.js，或对方停手 30 分钟后自动消失；你在那个会话里回复，或点「知道了」，也会消掉']);
  assert.deepEqual(text('regress', 'handed'), ['提醒 2 次模型没查 → 让它确认是不是本会话改坏的', 'npm test 在这里重新通过，或你在那个会话里回复，都会自动消失']);
  assert.deepEqual(text('relay', 'waiting'), ['已提醒模型，等它写交接', '模型写了交接，或上下文已经折叠后自动消失；你在那个会话里回复，或点「知道了」，也会消掉']);
  assert.deepEqual(text('recon', 'handed'), ['提醒 2 次模型没勾 → 让它勾掉做完的项', '模型改了 PROGRESS.md，或你在那个会话里回复，都会自动消失']);
  assert.deepEqual(text('stale', 'waiting', en), ['Model reminded, waiting for it to rerun npm test', 'Clears once the model reruns this command; a reply from you in that session, or Got it, also clears it']);
  assert.deepEqual(text('gap', 'handed', en), ['Reminded 2×, model didn\'t run a check → ask it to run a test or build', 'Clears once the model runs a test or build, or when you reply in that session']);
  // No command known (a clipped summary): the bare wording.
  assert.deepEqual(text('stale', 'waiting').slice(0, 1), ['已提醒模型，等它重跑 npm test']);
  const bare = sbReminderWording(zh, { kind: 'stale', summary: '改了很多…', attempt: 1 }, { status: 'waiting' });
  assert.equal(sbPartsText(bare.sentence), '已提醒模型，等它重跑测试');
  assert.equal(bare.cmd, '');
  // Every kind has its keys in both languages.
  for (const kind of SB_REMIND_KINDS) {
    for (const tr of [zh, en]) {
      for (const k of [`remind.wait.${kind}`, `remind.lead.${kind}`, `remind.ask.${kind}`, `remind.when.${kind}`]) assert.notEqual(tr(k), k, k);
    }
  }
  // The needs-you inbox has its own, shorter hint.
  assert.equal(sbPartsText(sbReminderWording(zh, { kind: 'gap', summary: sum.gap, attempt: 2 }, { status: 'handed', where: 'inbox' }).hint), '模型补跑测试或构建，或你在会话里回复，都会自动消失');
});

test('reminder subject: read back from the summary in either language; falls back to the summary', () => {
  assert.equal(sbReminderSubject({ kind: 'conflict', summary: '和「整理文档」同时改了 src/a.js' }), 'src/a.js');
  assert.equal(sbReminderSubject({ kind: 'gap', summary: 'Changed a.js, b.js, no check afterwards' }), 'a.js, b.js');
  assert.equal(sbReminderSubject({ kind: 'regress', summary: 'npm test passed in "Other", fails here' }), 'npm test');
  assert.equal(sbReminderSubject({ kind: 'recon', summary: '验证通过，提醒勾选 PROGRESS.md' }), 'PROGRESS.md');
  assert.equal(sbReminderSubject({ kind: 'relay', summary: '上下文快到折叠线，提醒写交接' }), '');
  assert.equal(sbReminderSubject({ kind: 'gap', summary: '改了 一个很长的名字…' }), '改了 一个很长的名字…');
});

test('all view: three groups, idle excluded', () => {
  const v = sbAllView(fixture);
  assert.equal(v.attention.length, 6, '5 attention states + 1 escalated running session');
  assert.ok(v.running.every((s) => s.state === 'running'));
  assert.ok(v.done.every((s) => s.state === 'done'));
  const all = [...v.attention, ...v.running, ...v.done];
  assert.equal(all.some((s) => s.state === 'idle'), false);
});

test('ratio: hidden < 0.65, warning >= 0.65, error >= 0.75, never on the current row, off without Strata', () => {
  const opts = { currentSessionId: 'ses_cur', capabilities: { strata: true } };
  assert.equal(sbRatio({ id: 'a', ratio: 0.6 }, opts), null);
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.68 }, opts), { pct: 68, tone: 'warning', at: null });
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.8 }, opts), { pct: 80, tone: 'error', at: null });
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.749 }, opts), { pct: 75, tone: 'warning', at: null }, 'threshold uses ratio, not the rounded number');
  assert.equal(sbRatio({ id: 'ses_cur', ratio: 0.9 }, opts), null);
  assert.equal(sbRatio({ id: 'a', ratio: 0.9 }, { ...opts, capabilities: { strata: false } }), null);
});

// S5 (§4.6): Strata v2 lines carried in the snapshot move the thresholds; the badge stays the same.
test('ratio with Strata v2 thresholds: show from ratioShowMin, red from ratioRedMin; bad or missing pair → 0.65 / 0.75', () => {
  const opts = { currentSessionId: 'ses_cur', capabilities: { strata: true } };
  const v2 = { ratioShowMin: 0.45, ratioRedMin: 0.6 };
  assert.equal(sbRatio({ id: 'a', ratio: 0.44, ...v2 }, opts), null);
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.45, ...v2 }, opts), { pct: 45, tone: 'warning', at: null });
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.6, ...v2 }, opts), { pct: 60, tone: 'error', at: null }, 'red line');
  // Small window: Strata lowered the lines; the hand-off line floors at 0.
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.02, ratioShowMin: 0, ratioRedMin: 0.04 }, opts), { pct: 2, tone: 'warning', at: null });
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.05, ratioShowMin: 0, ratioRedMin: 0.04 }, opts), { pct: 5, tone: 'error', at: null });
  // Same rules as before for the current row and without Strata.
  assert.equal(sbRatio({ id: 'ses_cur', ratio: 0.9, ...v2 }, opts), null);
  assert.equal(sbRatio({ id: 'a', ratio: 0.9, ...v2 }, { ...opts, capabilities: { strata: false } }), null);
  // No thresholds (other process, cold, Strata v1, lines() failed) or a bad pair → fixed 0.65 / 0.75.
  for (const bad of [{}, { ratioShowMin: 0.45 }, { ratioShowMin: 'x', ratioRedMin: 0.6 }, { ratioShowMin: 0.7, ratioRedMin: 0.5 }, { ratioShowMin: -1, ratioRedMin: 0.6 }, { ratioShowMin: 0.45, ratioRedMin: 2 }]) {
    assert.equal(sbRatio({ id: 'a', ratio: 0.5, ...bad }, opts), null, JSON.stringify(bad));
    assert.deepEqual(sbRatio({ id: 'a', ratio: 0.7, ...bad }, opts), { pct: 70, tone: 'warning', at: null }, JSON.stringify(bad));
    assert.deepEqual(sbRatio({ id: 'a', ratio: 0.75, ...bad }, opts), { pct: 75, tone: 'error', at: null }, JSON.stringify(bad));
  }
});

test('line 2: localized prefixes, milestone prefix normalized, empty renders a dash', () => {
  assert.equal(sbLine2(zh, { state: 'approval', line2: { kind: 'approval', text: 'npm publish' } }).text, '待审批：npm publish');
  assert.equal(sbLine2(en, { state: 'error', line2: { kind: 'error', text: 'boom' } }).text, 'Error: boom');
  assert.equal(sbLine2(en, { state: 'interrupted', line2: { kind: 'interrupted', text: '' } }).text, 'Last run did not finish');
  assert.equal(sbLine2(en, { state: 'done', line2: { kind: 'milestone', text: '阶段：存储迁移方案' } }).text, 'Phase: 存储迁移方案');
  assert.equal(sbLine2(zh, { state: 'failing', line2: { kind: 'failing', text: 'exit 1 · npm test' } }).text, 'exit 1 · npm test');
  assert.deepEqual(sbLine2(zh, { state: 'idle', line2: { kind: 'none', text: '' } }), { text: '—', empty: true });
});

test('time labels follow §4.2', () => {
  const now = Date.parse('2026-11-28T12:00:00');
  assert.equal(sbFormatTime(zh, new Date(now - 30_000).toISOString(), now), '刚刚');
  assert.equal(sbFormatTime(en, new Date(now - 5 * 60_000).toISOString(), now), '5 min ago');
  assert.equal(sbFormatTime(en, new Date(Date.parse('2026-11-28T09:07:00')).toISOString(), now), '09:07');
  assert.equal(sbFormatTime(en, new Date(Date.parse('2026-11-26T09:07:00')).toISOString(), now), '11-26');
  assert.equal(sbSnapshotUpdatedAt(fixture), fixture.eventAt);
});

test('branch hides main / master / detached', () => {
  assert.equal(sbBranch({ branch: 'main' }), '');
  assert.equal(sbBranch({ branch: 'master' }), '');
  assert.equal(sbBranch({ branch: 'HEAD' }), '');
  assert.equal(sbBranch({ branch: null }), '');
  assert.equal(sbBranch({ branch: 'feat/x' }), 'feat/x');
});

test('fix / dispatch / save-to-memory visibility', () => {
  const caps = { dispatch: true };
  assert.equal(sbCanFix({ state: 'failing' }, { protocol: 'http:', capabilities: caps }), true);
  assert.equal(sbCanFix({ state: 'error' }, { protocol: 'dsh-app:', capabilities: caps }), true);
  assert.equal(sbCanFix({ state: 'failing' }, { protocol: 'file:', capabilities: caps }), false);
  assert.equal(sbCanFix({ state: 'failing' }, { protocol: 'https:', capabilities: { dispatch: false } }), false);
  assert.equal(sbCanFix({ state: 'done' }, { protocol: 'https:', capabilities: caps }), false);
  assert.equal(sbCanDispatch({ state: 'idle' }, { protocol: 'https:', capabilities: caps }), true);
  assert.equal(sbCanDispatch({ state: 'done' }, { protocol: 'https:', capabilities: caps }), true);
  assert.equal(sbCanDispatch({ state: 'running' }, { protocol: 'https:', capabilities: caps }), false);
  const full = { settings: { offerSaveToMemory: true }, capabilities: { mem0Context: true, mem0Milestone: true } };
  const project = { projectId: 'p0000000000000001', kind: 'git' };
  assert.equal(sbCanSaveToMemory({ state: 'done' }, project, full), false, 'Phase 1 never shows it');
  assert.equal(sbCanSaveToMemory({ state: 'done' }, project, { ...full, phase2: true }), true);
  assert.equal(sbCanSaveToMemory({ state: 'done' }, { projectId: 'unassigned', kind: 'unassigned' }, { ...full, phase2: true }), false);
});

test('detail normalization caps sections and formats evidence', () => {
  const d = sbNormalizeDetail({
    evidence: Array.from({ length: 7 }, (_, i) => ({ id: `e${i}`, status: i ? 'passed' : 'failed', exitCode: i ? 0 : 1, command: 'npm test' })),
    changes: { count: 4, added: 120, removed: 8, paths: ['a', 'b', 'c', 'd', 'e', 'f'] },
    todo: Array.from({ length: 10 }, (_, i) => ({ text: `t${i}`, status: 'pending' })),
    folds: ['one', { topic: 'two' }, 'three', 'four'],
  });
  assert.equal(d.evidence.length, 5);
  assert.equal(d.changes.paths.length, 5);
  assert.equal(d.todo.length, 8);
  assert.deepEqual(d.folds, ['one', 'two', 'three']);
  assert.match(sbEvidenceText({ ...d.evidence[0], at: '' }), /^exit 1 · npm test$/);
  assert.equal(sbEvidenceText({ status: 'passed', counts: { passed: 55, total: 55 }, exitCode: 0, command: 'npm test', at: '' }), '55/55 PASS · npm test');
  assert.deepEqual(sbNormalizeDetail(null), { evidence: [], changes: null, todo: [], folds: [] });
});

test('plural and command compaction', () => {
  assert.equal(sbPlural(en, 'project.sessions', 1), '1 session');
  assert.equal(sbPlural(en, 'project.sessions', 3), '3 sessions');
  assert.equal(sbPlural(zh, 'project.sessions', 3), '3 个会话');
  const long = `cd /tmp/x && ${'npm run test -- --grep something '.repeat(4)}`;
  const c = sbCompactCommand(long, 48);
  assert.ok(c.length <= 48 && c.endsWith('…') && !c.startsWith('cd '));
});

test('expanded Checks strips only leading directory changes', () => {
  const cases = [
    [`cd /${'很长/路径/'.repeat(12)} && npm test`, 'npm test'],
    ['cd a && cd b && npm test -- --x', 'npm test -- --x'],
    ['pushd a && npm test', 'npm test'],
    ['Set-Location "C:\\dir; name"; npm test && npm run lint', 'npm test && npm run lint'],
    ['cd "dir && name"; CI=1 bash -c "npm test"', 'CI=1 bash -c "npm test"'],
    ['npm test && cd a && npm run lint', 'npm test && cd a && npm run lint'],
    ['cd a && cd b', 'cd a && cd b'],
    ['cd a || npm test', 'cd a || npm test'],
    ['cd a # && npm test', 'cd a # && npm test'],
    ['CI=1 && cd a && npm test', 'CI=1 && cd a && npm test'],
    ['WORK=/tmp/cd && npm test', 'WORK=/tmp/cd && npm test'],
    ['npm test -- --test-name-pattern "cart totals round half up"', 'npm test -- --test-name-pattern "cart totals ro…'],
  ];

  for (const [command, shown] of cases) {
    assert.equal(sbEvidenceText({ command, status: 'passed', exitCode: 0 }), `exit 0 · ${shown}`, command);
  }
});

test('sidebar.* keys: same set and placeholders in zh and en, no implementation terms or product name', () => {
  const zk = Object.keys(zhDict).filter((k) => k.startsWith('sidebar.')).sort();
  const ek = Object.keys(enDict).filter((k) => k.startsWith('sidebar.')).sort();
  assert.deepEqual(zk, ek);
  const ph = (v) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const banned = /状态机|对账|投影|快照|指纹|证据|Token|SSE|RPC|Slate|snapshot|reconcil|evidence|tight|critical|紧|危/i;
  for (const k of zk) {
    assert.equal(ph(zhDict[k]), ph(enDict[k]), `placeholders differ for ${k}`);
    assert.equal(banned.test(zhDict[k]), false, `zh ${k}: ${zhDict[k]}`);
    assert.equal(banned.test(enDict[k]), false, `en ${k}: ${enDict[k]}`);
  }
});

test('ratio label: “上下文已用 {n}%（{time}读取）” / “Context {n}% (read {time})” with the §4.2 time format', () => {
  const now = Date.parse('2026-11-29T10:30:00');
  const opts = { currentSessionId: 'x', settings: {}, capabilities: { strata: true } };
  const r = sbRatio({ id: 'a', ratio: 0.81, ratioAt: new Date(now - 3 * 60_000).toISOString() }, opts);
  assert.equal(r.at !== null, true);
  assert.equal(sbRatioLabel(zh, r, now), '上下文已用 81%（3 分钟前读取）');
  assert.equal(sbRatioLabel(en, r, now), 'Context 81% (read 3 min ago)');
  assert.equal(sbRatioLabel(en, { ...r, at: new Date(now - 10_000).toISOString() }, now), 'Context 81% (read just now)');
  assert.equal(sbRatioLabel(en, { ...r, at: null }, now), 'Context 81%');
  assert.equal(sbRatioLabel(en, null, now), '');
});

test('reminder log time column: HH:mm today, MM-DD on another day', () => {
  const now = Date.parse('2026-11-30T10:00:00');
  assert.equal(sbFormatLogTime(new Date(Date.parse('2026-11-30T08:05:00')).toISOString(), now), '08:05');
  assert.equal(sbFormatLogTime(new Date(Date.parse('2026-11-29T23:12:00')).toISOString(), now), '11-29');
  assert.equal(sbFormatLogTime('', now), '');
});

test('project background (§4.2.3, user 2026-12-01): hidden without mem0Context even when a background is present', () => {
  const project = { background: { text: '网店前端：商品、购物车与结算。', items: 3 } };
  assert.equal(sbBackground(project, { capabilities: { mem0Context: false } }), null);
  assert.equal(sbBackground(project, { capabilities: {} }), null);
  assert.equal(sbBackground(project, {}), null);
  assert.deepEqual(sbBackground(project, { capabilities: { mem0Context: true } }), { text: '网店前端：商品、购物车与结算。', items: 3 });
});

// §2.12.4 "Edit in this session" (user 2026-12-02): fill the mounted session's composer, never send.
test('edit in this session: shown only on a session of this project with the Host composer actions', () => {
  const actions = { captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }), insertText: () => true, submit: () => { throw new Error('never send'); } };
  const base = { currentSessionId: 'ses_a', sessionProjectId: 'p1', projectId: 'p1', inputActions: actions };
  assert.equal(sbCanEditHere(base), true);
  assert.equal(sbCanEditHere({ ...base, currentSessionId: '' }), false, 'no current session');
  assert.equal(sbCanEditHere({ ...base, sessionProjectId: 'p2' }), false, 'current session is in another project');
  assert.equal(sbCanEditHere({ ...base, sessionProjectId: '' }), false, 'current session has no project');
  assert.equal(sbCanEditHere({ ...base, inputActions: null }), false, 'Host gave no composer (older Host)');
  assert.equal(sbCanEditHere({ ...base, inputActions: { insertText: () => true } }), false, 'missing captureInsertion');
  assert.equal(sbCanEditHere({}), false);
});

test('edit in this session: the text, zh and en, with the real checklist file name', () => {
  const tz = createTranslator('zh');
  const te = createTranslator('en');
  assert.equal(sbEditHereText(tz, 'PROGRESS.md', '确认转靶偏心方向（口述为「偏右」）'), '关于 PROGRESS.md 里这一项：「确认转靶偏心方向（口述为「偏右」）」——');
  assert.equal(sbEditHereText(tz, 'docs/MAINTENANCE.md', '  补上回滚步骤 '), '关于 docs/MAINTENANCE.md 里这一项：「补上回滚步骤」——');
  assert.equal(sbEditHereText(te, 'PROGRESS.md', 'Confirm the rotor offset direction'), 'About this item in PROGRESS.md: "Confirm the rotor offset direction" — ');
});

test('edit in this session: inserts at the caret through captureInsertion + insertText; never submits', () => {
  const calls = [];
  const span = { start: 3, end: 3, draftRev: 7 };
  const actions = {
    captureInsertion: () => { calls.push('capture'); return span; },
    insertText: (text, s) => { calls.push(['insert', text, s]); return true; },
    setDraft: () => calls.push('setDraft'),
    submit: () => calls.push('submit'),
  };
  assert.equal(sbInsertIntoComposer(actions, 'x'), true);
  assert.deepEqual(calls, ['capture', ['insert', 'x', span]], 'no setDraft (keeps what the user typed), no submit');
  assert.equal(sbInsertIntoComposer({ captureInsertion: () => span, insertText: () => false }, 'x'), false, 'draft changed / submitting');
  assert.equal(sbInsertIntoComposer({ captureInsertion: () => { throw new Error('gone'); }, insertText: () => true }, 'x'), false);
  // The page code only ever calls these two actions.
});

test('edit in this session: no Slate code sends or replaces the draft through inputActions', async () => {
  for (const f of ['src/ui/sidebar.js', 'src/ui/model.js', 'src/client.js', 'src/dock.js']) {
    const src = await readFile(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.equal(/inputActions\??\.(submit|setDraft|insertQuote|persistDraft|addAttachments)\b/.test(src), false, f);
  }
});

// 0.2.3 查看输出 right after a restart (§4.2.1): the session may not be in the index yet.
// A tiny driver runs the panel's rule (sbOutputAfterError) the way SbOutput does.
function driveOutput(answers, snapshots) {
  const startedAt = 0;
  const shown = [];
  let snap = 0;
  let readAt = sbFeedStamp(snapshots[0]);
  let status = 'loading';
  let rateRetries = 0;
  for (const step of answers) {
    const now = step.at;
    while (snap + 1 < snapshots.length && snapshots[snap + 1].at <= now) snap += 1;
    const latest = sbFeedStamp(snapshots[snap]);
    if (step.content !== undefined) {
      status = 'ready';
      shown.push(status);
      break;
    }
    const next = sbOutputAfterError({ code: step.code }, { startedAt, now, readAt, latest, rateRetries });
    shown.push(next);
    if (next === 'later') rateRetries += 1;
    if (next === 'unavailable') {
      status = 'unavailable';
      break;
    }
    readAt = latest;
  }
  return { status, shown };
}

test('view output: session-not-found keeps loading and reads again once the session is listed', () => {
  const snapshots = [{ revision: 4, reconciledAt: 't0', at: 0 }, { revision: 5, reconciledAt: 't1', at: 9000 }];
  const err = { code: 'slate/session-not-found' };
  // First read (stamp 4|t0) fails, no new snapshot yet: keep loading.
  assert.equal(sbOutputAfterError(err, { startedAt: 0, now: 200, readAt: '4|t0', latest: '4|t0' }), 'wait');
  // A snapshot landed while the read was out: read again at once.
  assert.equal(sbOutputAfterError(err, { startedAt: 0, now: 9100, readAt: '4|t0', latest: '5|t1' }), 'retry');
  // A reconcile with the same revision still counts as a new snapshot.
  assert.equal(sbFeedStamp({ revision: 4, reconciledAt: 't0' }) === sbFeedStamp({ revision: 4, reconciledAt: 't9' }), false);
  assert.equal(sbFeedStamp(null), '');
  // Whole run: not found, not found, then the read after the reconcile returns content.
  const run = driveOutput([{ code: 'slate/session-not-found', at: 100 }, { code: 'slate/session-not-found', at: 9100 }, { content: 'out', at: 9200 }], snapshots);
  assert.deepEqual(run, { status: 'ready', shown: ['wait', 'retry', 'ready'] });
});

test('view output: still not listed after SB_OUTPUT_WAIT_MS shows 输出已不可用', () => {
  assert.equal(SB_OUTPUT_WAIT_MS, 30000);
  const err = { code: 'slate/session-not-found' };
  assert.equal(sbOutputAfterError(err, { startedAt: 1000, now: 1000 + SB_OUTPUT_WAIT_MS - 1, readAt: 'a', latest: 'a' }), 'wait');
  assert.equal(sbOutputAfterError(err, { startedAt: 1000, now: 1000 + SB_OUTPUT_WAIT_MS, readAt: 'a', latest: 'b' }), 'unavailable');
  const run = driveOutput([{ code: 'slate/session-not-found', at: 100 }, { code: 'slate/session-not-found', at: 20000 }, { code: 'slate/session-not-found', at: 31000 }], [{ revision: 1, at: 0 }, { revision: 2, at: 10000 }, { revision: 3, at: 30500 }]);
  assert.deepEqual(run, { status: 'unavailable', shown: ['wait', 'retry', 'unavailable'] });
});

test('view output: evidence-not-found and other errors show 输出已不可用 at once', () => {
  for (const code of ['slate/evidence-not-found', 'slate/internal', undefined]) {
    assert.equal(sbOutputAfterError({ code }, { startedAt: 0, now: 10, readAt: 'a', latest: 'b' }), 'unavailable', String(code));
  }
  assert.equal(sbOutputAfterError(new Error('network'), { startedAt: 0, now: 10 }), 'unavailable');
  assert.deepEqual(driveOutput([{ code: 'slate/evidence-not-found', at: 50 }], [{ revision: 1, at: 0 }]), { status: 'unavailable', shown: ['unavailable'] });
});

// 0.2.3 (Y2): the 2-a-second log lookup limit is per window, and a limited read is retried.
test('view output: the read carries this window\'s clientId; a malformed one is left out', () => {
  assert.deepEqual(sbOutputPayload('ses_a', 'e00000000000000a2', '6f1c2d3e-0000-4abc-8def-1234567890ab'), { sessionId: 'ses_a', evidenceId: 'e00000000000000a2', clientId: '6f1c2d3e-0000-4abc-8def-1234567890ab' });
  assert.deepEqual(sbOutputPayload('ses_a', 'e00000000000000a2', 'c-lx1-ab12'), { sessionId: 'ses_a', evidenceId: 'e00000000000000a2', clientId: 'c-lx1-ab12' });
  for (const bad of ['', undefined, '../x', 'a'.repeat(101), 42]) {
    assert.deepEqual(sbOutputPayload('ses_a', 'e00000000000000a2', bad), { sessionId: 'ses_a', evidenceId: 'e00000000000000a2' }, String(bad));
  }
  // Two windows send two different ids, so the Host counts them apart (rpc.test: w1 / w3).
  assert.notEqual(sbOutputPayload('s', 'e', 'win-a').clientId, sbOutputPayload('s', 'e', 'win-b').clientId);
});

test('view output: rate-limited keeps loading and reads again a second later', () => {
  assert.equal(SB_OUTPUT_RATE_DELAY_MS, 1000);
  assert.equal(SB_OUTPUT_RATE_RETRIES, 5);
  const err = { code: 'slate/rate-limited' };
  assert.equal(sbOutputAfterError(err, { startedAt: 0, now: 10, readAt: 'a', latest: 'a', rateRetries: 0 }), 'later');
  const run = driveOutput([{ code: 'slate/rate-limited', at: 10 }, { code: 'slate/rate-limited', at: 1010 }, { content: 'out', at: 2010 }], [{ revision: 1, at: 0 }]);
  assert.deepEqual(run, { status: 'ready', shown: ['later', 'later', 'ready'] });
});

test('view output: rate-limited past SB_OUTPUT_RATE_RETRIES (or 30 s) shows 输出已不可用', () => {
  const err = { code: 'slate/rate-limited' };
  assert.equal(sbOutputAfterError(err, { startedAt: 0, now: 10, rateRetries: SB_OUTPUT_RATE_RETRIES }), 'unavailable');
  assert.equal(sbOutputAfterError(err, { startedAt: 0, now: SB_OUTPUT_WAIT_MS, rateRetries: 0 }), 'unavailable');
  const answers = Array.from({ length: SB_OUTPUT_RATE_RETRIES + 1 }, (_, i) => ({ code: 'slate/rate-limited', at: 10 + i * 1000 }));
  const run = driveOutput(answers, [{ revision: 1, at: 0 }]);
  assert.deepEqual(run, { status: 'unavailable', shown: [...Array(SB_OUTPUT_RATE_RETRIES).fill('later'), 'unavailable'] });
  // output-unavailable (log unreadable, over the decode cap) is not retried.
  assert.equal(sbOutputAfterError({ code: 'slate/output-unavailable' }, { startedAt: 0, now: 10 }), 'unavailable');
});
