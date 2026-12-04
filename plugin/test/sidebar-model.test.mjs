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
  sbReminderSubject,
  sbReminderTimes,
  sbFormatLogTime,
  sbRemindOn,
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
  assert.deepEqual([ok.kind, ok.resp.text, ok.resp.tone], ['测过又改', '已重跑，通过 ✓', 'ok']);
  assert.match(ok.title, /改了 store\.js$/);
  // M8 sends a locale-neutral responseCode: an English UI never shows the Host's Chinese text.
  assert.equal(sbReminderLine(en, s({ at: at(5), kind: 'gap', response: 'ok', responseCode: 'check-pass', responseText: '已补跑，通过 ✓' }), {}, now).resp.text, 'Checked, passed ✓');
  assert.deepEqual(sbReminderLine(en, s({ at: at(5), kind: 'gap', response: 'none', responseCode: 'none' }), {}, now).resp, { text: 'No response', tone: 'none' });
  assert.deepEqual(sbReminderLine(zh, s({ at: at(5), kind: 'loop', response: 'escalated', responseCode: 'escalated', attempt: 2 }), {}, now).resp, { text: '提醒 2 次没回应 → 转给你了', tone: 'escalated' });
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
  assert.equal(zh('remind.status.handed', { n: g.count }), '提醒 3 次没回应 → 转给你了');
  assert.equal(en('remind.status.handed', { n: g.count }), 'Reminded 3×, no response → handed to you');
  assert.equal(log.forYou, 1);
  assert.equal(log.waiting, 0);
  assert.equal(zh('board.remindLog.sub', { e: log.forYou, u: log.waiting }), '1 件要你看 · 0 件在等回应');
  // Today: times only; another day: the date once, in front.
  assert.equal(sbReminderTimes(g.entries, new Date(2026, 11, 2, 18, 0).getTime()), '10:50 / 11:20 / 13:30');
  assert.equal(sbReminderTimes(g.entries, new Date(2026, 11, 3, 9, 0).getTime()), '12-02 10:50 / 11:20 / 13:30');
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
  assert.deepEqual(log.groups.map((g) => g.entries.length), [2, 1, 1, 1, 1, 1], 'newest first');
  assert.deepEqual(log.groups.map((g) => g.status), ['handled', 'waiting', 'waiting', 'waiting', 'waiting', 'handled']);
  assert.deepEqual(log.groups.map((g) => g.subject), ['npm test', 'a.js', 'a.js', 'a.js', 'b.js', 'a.js']);
  assert.equal(log.waiting, 4);
  assert.equal(log.forYou, 0);
  assert.equal(zh(`remind.status.${log.groups[0].status}`), '已处理');
  assert.equal(zh(`remind.status.${log.groups[1].status}`), '已提醒，等回应');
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
