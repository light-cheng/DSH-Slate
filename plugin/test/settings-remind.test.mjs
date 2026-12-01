// SPEC §4.9.2–§4.9.4 / §2.11.3 / AC-18 (unit part), M10: reminder level presets,
// custom overrides (unset = follow the level), save ops, level line copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createTranslator } from '../src/i18n/index.js';
import zhDict from '../src/i18n/zh.js';
import enDict from '../src/i18n/en.js';
import * as R from '../src/settings-remind.js';
import { REMIND_LEVELS, REMIND_KINDS, OTHER_SESSION_ACTIONS } from '../src/settings.js';

const ROOT = resolve(import.meta.dirname, '..');
const tz = createTranslator('zh');
const te = createTranslator('en');

test('presets follow §2.11.3', () => {
  assert.deepEqual(REMIND_LEVELS, ['off', 'restrained', 'standard', 'active']);
  assert.deepEqual(R.REMIND_DISPLAY_KINDS, ['stale', 'gap', 'loop', 'conflict', 'regress', 'relay', 'recon']);
  assert.deepEqual([...R.REMIND_DISPLAY_KINDS].sort(), [...REMIND_KINDS].sort(), 'same seven kinds as M8');
  const on = (level) => R.REMIND_DISPLAY_KINDS.filter((kind) => R.remindPreset(level).types[kind]);
  assert.deepEqual(on('off'), []);
  assert.deepEqual(on('restrained'), ['stale', 'gap', 'loop', 'conflict']);
  assert.deepEqual(on('standard'), ['stale', 'gap', 'loop', 'conflict', 'regress', 'relay']);
  assert.deepEqual(on('active'), R.REMIND_DISPLAY_KINDS);
  assert.deepEqual([R.remindPreset('restrained').loopThreshold, R.remindPreset('restrained').maxRepeats], [3, 2]);
  assert.deepEqual([R.remindPreset('standard').loopThreshold, R.remindPreset('standard').maxRepeats], [3, 2]);
  assert.deepEqual([R.remindPreset('active').loopThreshold, R.remindPreset('active').maxRepeats], [2, 3]);
  assert.deepEqual(R.REMIND_DEFAULTS, { remindEnabled: true, remindLevel: 'restrained', otherSessionAction: 'send', awaySummary: true });
});

test('resolve: defaults, invalid values fall back, overrides equal to the preset are dropped', () => {
  assert.deepEqual(R.resolveRemindDraft({}), R.remindDefaultDraft());
  assert.deepEqual(R.resolveRemindDraft({ remindLevel: 'loud', otherSessionAction: 'x', remindEnabled: 'yes', remindLoopThreshold: 9 }), R.remindDefaultDraft());
  const d = R.resolveRemindDraft({ remindLevel: 'standard', remindTypes: { stale: true, recon: true, relay: false }, remindLoopThreshold: 3, remindMaxRepeats: 1 });
  assert.deepEqual(d.overrides, { types: { recon: true, relay: false }, maxRepeats: 1 });
  assert.equal(R.remindIsCustom(d), true);
  assert.equal(R.remindIsCustom(R.resolveRemindDraft({ remindLevel: 'active', remindTypes: { recon: true }, remindLoopThreshold: 2 })), false, 'same as the preset → back to the level');
  assert.deepEqual(R.resolveRemindDraft({ get: () => ({ awaySummary: false }) }).awaySummary, false, 'volatile reference');
});

test('custom edits normalise; picking a level or "back to preset" clears overrides', () => {
  let d = R.remindDefaultDraft();
  d = R.remindSetType(d, 'regress', true);
  assert.equal(R.remindIsCustom(d), true);
  d = R.remindSetType(d, 'regress', false);
  assert.equal(R.remindIsCustom(d), false, 'toggled back → not custom');
  d = R.remindSetNumber(R.remindSetType(d, 'gap', false), 'loopThreshold', 4);
  assert.deepEqual(R.remindEffective(d), { types: { stale: true, gap: false, loop: true, conflict: true, regress: false, relay: false, recon: false }, loopThreshold: 4, maxRepeats: 2 });
  const switched = R.remindSetLevel(d, 'active');
  assert.equal(switched.remindLevel, 'active');
  assert.equal(R.remindIsCustom(switched), false);
});

test('save ops: plain keys unset at default; kinds one by one under remindTypes; preset values unset', () => {
  const initial = R.remindDefaultDraft();
  assert.deepEqual(R.remindSaveOps(initial, initial), []);
  const edited = R.remindSetNumber(R.remindSetType({ ...initial, remindLevel: 'standard', otherSessionAction: 'board', awaySummary: false }, 'recon', true), 'maxRepeats', 3);
  assert.deepEqual(R.remindSaveOps(edited, initial), [
    { op: 'set', path: ['remindLevel'], value: 'standard' },
    { op: 'set', path: ['otherSessionAction'], value: 'board' },
    { op: 'set', path: ['awaySummary'], value: false },
    { op: 'set', path: ['remindTypes', 'recon'], value: true },
    { op: 'set', path: ['remindMaxRepeats'], value: 3 },
  ]);
  const saved = R.normalizeRemindDraft(edited);
  // Back to the preset of the level: the overrides are unset, the level stays.
  assert.deepEqual(R.remindSaveOps(R.remindSetLevel(saved, 'standard'), saved), [
    { op: 'unset', path: ['remindTypes', 'recon'] },
    { op: 'unset', path: ['remindMaxRepeats'] },
  ]);
  assert.deepEqual(R.remindSaveOps(R.remindDefaultDraft(), { ...saved, overrides: { types: {} } }), [
    { op: 'unset', path: ['remindLevel'] },
    { op: 'unset', path: ['otherSessionAction'] },
    { op: 'unset', path: ['awaySummary'] },
  ]);
  assert.deepEqual(R.remindResetOps().map((op) => op.path[0]), ['remindEnabled', 'remindLevel', 'otherSessionAction', 'awaySummary', 'remindTypes', 'remindLoopThreshold', 'remindMaxRepeats']);
  assert.ok(R.remindResetOps().every((op) => op.op === 'unset'));
});

test('level line copy (§4.9.4), relay hidden without Strata v2, custom line', () => {
  const line = (draft, t = tz, hasRelay = false) => {
    const l = R.remindLevelLine(t, draft, { hasRelay });
    return `${l.name}${l.base}${t('settings.levelDesc.sep')}${l.body}`;
  };
  const at = (level) => ({ ...R.remindDefaultDraft(), remindLevel: level });
  assert.equal(line(at('off')), '关闭：不提醒模型，问题只在项目板显示。');
  assert.equal(line(at('restrained')), '克制：验证过期、验证缺口、原地打转、冲突预警 · 排队送达，不唤醒空闲会话 · 同一问题最多提醒 2 次。');
  assert.equal(line(at('standard'), tz, true), '标准：克制的全部，加回归哨兵、接力提醒 · 运行中的会话即时提醒 · 最多 2 次。');
  assert.equal(line(at('standard')), '标准：克制的全部，加回归哨兵 · 运行中的会话即时提醒 · 最多 2 次。', 'no hand-offs without v2');
  assert.equal(line(at('active')), '积极：标准的全部，加清单对账 · 报告完成前缺少验证时不让本轮结束 · 原地打转 2 次就提醒 · 最多 3 次 · 可在限额内唤醒空闲会话。');
  assert.equal(line(at('off'), te), 'Off: no reminders; problems only show on the board.');
  assert.equal(line(at('restrained'), te), 'Light: stale checks, missing checks, going in circles, conflicts · queued, never wakes an idle session · at most 2 reminders per problem.');
  const custom = R.remindSetNumber(R.remindSetType(at('restrained'), 'regress', true), 'loopThreshold', 4);
  assert.equal(line(custom), '自定义（基于克制）：验证过期、验证缺口、原地打转、冲突预警、回归哨兵 · 原地打转 4 次 · 最多 2 次。');
  assert.equal(line(custom, te), 'Custom (from Light): stale checks, missing checks, going in circles, conflicts, regressions · circles after 4 · at most 2.');
  assert.deepEqual(R.remindVisibleKinds(false), ['stale', 'gap', 'loop', 'conflict', 'regress', 'recon']);
  assert.deepEqual(R.remindVisibleKinds(true), R.REMIND_DISPLAY_KINDS);
  assert.equal(R.remindSnapshotEnvLevel({ remind: { envOverride: 'off' } }), 'off');
  assert.equal(R.remindSnapshotEnvLevel({ remind: { envOverride: null } }), null);
  assert.equal(R.remindSnapshotEnvLevel(undefined), null);
});

test('labels: English level names Off / Light / Standard / Active; "默认" under 克制; default suffix on "send"', () => {
  assert.deepEqual(REMIND_LEVELS.map((l) => te(`settings.level.${l}`)), ['Off', 'Light', 'Standard', 'Active']);
  assert.deepEqual(REMIND_LEVELS.map((l) => tz(`settings.level.${l}`)), ['关闭', '克制', '标准', '积极']);
  assert.deepEqual(OTHER_SESSION_ACTIONS.map((a) => tz(`settings.other.${a}`)), ['只标在项目板', '发给那个会话', '开新会话接手']);
  assert.deepEqual(OTHER_SESSION_ACTIONS.map((a) => te(`settings.other.${a}`)), ['Board only', 'Send to that session', 'Start a new session']);
  assert.equal(tz('remind.envOverride'), '已被环境变量 DSH_SLATE_REMINDERS 覆盖');
});

test('settings page: card order, bar semantics, no bar width / svg / progress role', async () => {
  const page = await readFile(join(ROOT, 'src', 'settings-page.js'), 'utf8');
  const order = ['SlateRemindCard, {', 'SlateBoardCard, {', "'data-slate-refresh'", "'data-slate-dock'", "'data-slate-interop'"].map((needle) => page.lastIndexOf(needle));
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.equal(/SlateLegacyCard|listLegacy|exportLegacy|data-slate-legacy/.test(page), false, '旧版记录 card removed (SPEC §2.9.4, 2026-11-30)');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'remind → board → refresh → status bar → works with');
  assert.match(page, /role: 'radiogroup'/);
  assert.match(page, /tabIndex: i === index \? 0 : -1/);
  assert.match(page, /340 \+ 180 \* /);
  assert.match(page, /ArrowLeft[\s\S]*Home: 0, End: last/);
  assert.equal(/progressbar|aria-valuenow|h\(\s*'svg'/.test(page), false);
  assert.match(page, /\[\.\.\.settingsSaveOps\(draft, initial\), \.\.\.remindSaveOps\(rdraft, rinitial\)\]/);
});

test('works-with card (user 2026-12-01): family status only, no switches, never "not detected"', async () => {
  const page = await readFile(join(ROOT, 'src', 'settings-page.js'), 'utf8');
  for (const gone of ['settings.noStrata', 'settings.noMem0', 'settings.showContextLevel', 'settings.showProjectBackground', 'settings.offerSaveToMemory']) {
    assert.equal(gone in zhDict || gone in enDict, false, `${gone} removed`);
    assert.equal(page.includes(`'${gone}'`), false, `${gone} not used by the page`);
  }
  assert.equal(/set\('show(ContextLevel|ProjectBackground)'\)|set\('offerSaveToMemory'\)/.test(page), false, 'no interop switches on the page');
  assert.match(page, /h\(SlateFamilyRows, \{ t, caps \}\)/);
  const line = (tr, key, st) => `${tr(`settings.family.state.${st}`)} · ${tr(`settings.family.${key}.${st}`)}`;
  // The four cases the user signed off (2026-12-01), zh then en.
  const cases = {
    none: { strata: 'absent', mem0: 'absent' },
    strataOnly: { strata: 'linked', mem0: 'absent' },
    mem0NoContext: { strata: 'linked', mem0: 'installed' },
    both: { strata: 'linked', mem0: 'linked' },
  };
  const zh = Object.fromEntries(Object.entries(cases).map(([k, c]) => [k, [line(tz, 'strata', c.strata), line(tz, 'mem0', c.mem0)]]));
  assert.deepEqual(zh, {
    none: ['未安装 · 安装后显示每个会话的上下文用量', '未安装 · 安装后显示项目背景'],
    strataOnly: ['已联动 · 看板显示每个会话的上下文用量', '未安装 · 安装后显示项目背景'],
    mem0NoContext: ['已联动 · 看板显示每个会话的上下文用量', '已安装 · 项目背景等 Mem0 更新后自动显示'],
    both: ['已联动 · 看板显示每个会话的上下文用量', '已联动 · 看板显示项目背景'],
  });
  const en = Object.fromEntries(Object.entries(cases).map(([k, c]) => [k, [line(te, 'strata', c.strata), line(te, 'mem0', c.mem0)]]));
  assert.deepEqual(en, {
    none: ["Not installed · install it to show each session's context usage", 'Not installed · install it to show the project background'],
    strataOnly: ["Linked · the board shows each session's context usage", 'Not installed · install it to show the project background'],
    mem0NoContext: ["Linked · the board shows each session's context usage", 'Installed · the project background appears once Mem0 is updated'],
    both: ["Linked · the board shows each session's context usage", 'Linked · the board shows the project background'],
  });
  // Every state has copy in both languages; none of it says "not detected".
  for (const tr of [tz, te]) {
    for (const key of ['strata', 'mem0']) {
      for (const st of ['linked', 'installed', 'disabled', 'absent', 'unknown']) {
        const text = line(tr, key, st);
        assert.equal(text.includes('settings.'), false, `${key}.${st} has copy`);
        assert.equal(/未检测到|not detected/i.test(text), false, text);
      }
    }
  }
  // Unknown (Host loader unreadable) must not read as "not installed".
  assert.equal(/未安装|not installed/i.test(line(tz, 'mem0', 'unknown') + line(te, 'mem0', 'unknown')), false);
});
