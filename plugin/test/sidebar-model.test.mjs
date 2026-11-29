// M3 sidebar view model (SPEC §4.2–§4.7). Pure functions, fixture snapshot only.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createTranslator } from '../src/i18n/index.js';
import zhDict from '../src/i18n/zh.js';
import enDict from '../src/i18n/en.js';
import {
  sbAllView,
  sbBranch,
  sbCanDispatch,
  sbCanFix,
  sbCanSaveToMemory,
  sbCompactCommand,
  sbCurrentView,
  sbEvidenceText,
  sbFormatTime,
  sbLine2,
  sbNormalizeDetail,
  sbNormalizeGoalInput,
  sbPlural,
  sbRatio,
  sbRatioLabel,
  sbSnapshotUpdatedAt,
} from '../src/ui/model.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/snapshot-v3.json', import.meta.url), 'utf8'));
const zh = createTranslator('zh');
const en = createTranslator('en');

test('current view: attention and list are disjoint, ordered by priority then activity', () => {
  const v = sbCurrentView(fixture, 'ses_fx06running');
  assert.equal(v.projectId, 'p3f9a1c0d2e4b6a8c');
  assert.equal(v.unassigned, false);
  assert.deepEqual(v.attention.map((s) => s.state), ['error', 'approval', 'failing']);
  assert.deepEqual(v.rest.map((s) => s.state), ['running', 'done', 'idle']);
  const ids = [...v.attention, ...v.rest].map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('current view: unassigned project hides the goal; unknown session resolves to nothing', () => {
  const unassigned = fixture.sessions.find((s) => s.projectId === 'unassigned');
  assert.equal(sbCurrentView(fixture, unassigned.id).unassigned, true);
  assert.equal(sbCurrentView(fixture, 'ses_missing').projectId, '');
});

test('all view: three groups, idle excluded', () => {
  const v = sbAllView(fixture);
  assert.equal(v.attention.length, 5);
  assert.ok(v.running.every((s) => s.state === 'running'));
  assert.ok(v.done.every((s) => s.state === 'done'));
  const all = [...v.attention, ...v.running, ...v.done];
  assert.equal(all.some((s) => s.state === 'idle'), false);
});

test('ratio: hidden < 0.65, warning >= 0.65, error >= 0.75, never on the current row, off without Strata', () => {
  const opts = { currentSessionId: 'ses_cur', settings: { showContextLevel: true }, capabilities: { strata: true } };
  assert.equal(sbRatio({ id: 'a', ratio: 0.6 }, opts), null);
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.68 }, opts), { pct: 68, tone: 'warning', at: null });
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.8 }, opts), { pct: 80, tone: 'error', at: null });
  assert.deepEqual(sbRatio({ id: 'a', ratio: 0.749 }, opts), { pct: 75, tone: 'warning', at: null }, 'threshold uses ratio, not the rounded number');
  assert.equal(sbRatio({ id: 'ses_cur', ratio: 0.9 }, opts), null);
  assert.equal(sbRatio({ id: 'a', ratio: 0.9 }, { ...opts, capabilities: { strata: false } }), null);
  assert.equal(sbRatio({ id: 'a', ratio: 0.9 }, { ...opts, settings: { showContextLevel: false } }), null);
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

test('goal input limits: 120 chars, 10 criteria, list markers stripped', () => {
  const out = sbNormalizeGoalInput('x'.repeat(200), Array.from({ length: 14 }, (_, i) => `- item ${i}`).join('\n'));
  assert.equal(out.text.length, 120);
  assert.equal(out.criteria.length, 10);
  assert.equal(out.criteria[0], 'item 0');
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
  assert.equal(sbPlural(en, 'sidebar.showEarlier', 1), 'Show 1 earlier session');
  assert.equal(sbPlural(en, 'sidebar.showEarlier', 3), 'Show 3 earlier sessions');
  assert.equal(sbPlural(zh, 'sidebar.showEarlier', 3), '显示更早的 3 个会话');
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
