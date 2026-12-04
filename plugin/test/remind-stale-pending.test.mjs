// User report 2026-12-04 (0.2.0): a 测过又改 (stale) problem reminded twice, both delivered;
// the model never reran the check and said it was done; the user chatted two more turns
// without code changes. The board kept saying 已提醒，等回应 (1 未回应) for good.
import test from 'node:test';
import assert from 'node:assert/strict';
import { remindHost } from './helpers/remind-host.mjs';
import { sbReminderGroups } from '../src/ui/model.js';

const MIN = 60 * 1000;
const staleOf = (h) => h.log().filter((e) => e.kind === 'stale');
const groupsOf = (h) => sbReminderGroups({ reminderLog: h.log() });

/** A turn the user starts: steps, optional actions, the end-of-turn gate, the turn end. */
async function userTurn(h, s, text, actions = []) {
  s.turnStart();
  s.user(text);
  await s.step();
  for (const act of actions) {
    await act();
    h.advance(1000);
    await s.step();
  }
  const gated = s.turnStopping();
  if (gated.length) await s.step();
  s.turnEnd();
  return gated;
}

/** 17:11 and 17:28: stale held at the gate twice, both delivered, the model ends anyway. */
async function twoStaleReminders(h, s) {
  await userTurn(h, s, '打包修远项目', [() => s.bash('npm test', 0)]);
  h.advance(10 * MIN);
  // Changes code after the pass, then only lints (not the same runner): no gap, stale holds.
  const first = await userTurn(h, s, '再改一下启动脚本', [() => s.edit('src/start.js'), () => s.edit('src/gui.js'), () => s.bash('npm run lint', 0)]);
  assert.equal(first.length, 1, '17:11 stale held at the gate');
  h.advance(17 * MIN);
  const second = await userTurn(h, s, '好了吗', [() => s.bash('npm run lint', 0)]);
  assert.equal(second.length, 1, '17:28 stale held again (attempt 2)');
  const log = staleOf(h);
  assert.equal(log.length, 2);
  assert.deepEqual(log.map((e) => e.delivery), ['delivered', 'delivered'], 'both delivered');
  assert.equal(log[0].response, 'pending');
}

for (const level of ['standard', 'restrained']) {
  test(`stale (${level}): after the cap, the next turn without a rerun escalates (same process)`, async () => {
    const h = await remindHost({ settings: { remindLevel: level } });
    try {
      const s = h.session('session-pack');
      await twoStaleReminders(h, s);
      h.advance(21 * MIN);
      await userTurn(h, s, '帮我看一下说明');
      await userTurn(h, s, '谢谢');
      assert.equal(staleOf(h)[0].response, 'escalated', 'the third judging point hands it to the user');
      const g = groupsOf(h);
      assert.deepEqual([g.forYou, g.waiting], [1, 0]);
    } finally {
      await h.close();
    }
  });
}

test('stale: a host restart between the reminders and the next turns does not leave the record waiting forever', async () => {
  const a = await remindHost({ settings: { remindLevel: 'standard' } });
  const s1 = a.session('session-pack');
  await twoStaleReminders(a, s1);
  const at = a.now;
  await a.close({ keep: true });
  // DSH restarted (e.g. after installing the new version): same DSH_HOME, a new process.
  const h = await remindHost({ settings: { remindLevel: 'standard' }, dir: a.dir, startAt: at + 21 * MIN });
  try {
    await h.reminders.load();
    assert.equal(staleOf(h)[0].response, 'pending', 'read back as it was');
    const s = h.session('session-pack');
    await userTurn(h, s, '帮我看一下说明');
    assert.equal(h.reminders.escalated(s.rec), true, 'the first turn end after the restart escalates (需要确认)');
    await userTurn(h, s, '谢谢');
    assert.equal(h.reminders.escalated(s.rec), false, 'the user wrote to it again: the session flag goes (rule 7)');
    const latest = staleOf(h)[0];
    assert.equal(latest.response, 'escalated', `no longer 已提醒，等回应 (got ${latest.response})`);
    assert.match(latest.responseText, /2/, 'says how many times it was reminded');
    const g = groupsOf(h);
    assert.deepEqual([g.forYou, g.waiting], [1, 0], 'the footer no longer counts it as 未回应');
  } finally {
    await h.close();
  }
});

/** One stale reminder (attempt 1), then a restart. Returns the restarted host. */
async function oneStaleThenRestart(opts = {}) {
  const a = await remindHost({ settings: { remindLevel: 'standard' } });
  const s1 = a.session('session-pack');
  await userTurn(a, s1, '打包', [() => s1.bash('npm test', 0)]);
  const first = await userTurn(a, s1, '再改一下', [() => s1.edit('src/start.js'), () => s1.bash('npm run lint', 0)]);
  assert.equal(first.length, 1);
  await a.close({ keep: true });
  if (opts.legacy) {
    // An entry written by 0.2.0 (no logged placeholders).
    const { readFile, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const file = join(a.dir, 'dsh-home', 'storages', 'dsh-slate', 'v3', 'state', 'remind', 'log', 'p0123456789abcdef.jsonl');
    const rows = (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).map(({ params: _p, ...e }) => e);
    await writeFile(file, `${rows.map((e) => JSON.stringify(e)).join('\n')}\n`);
  }
  const h = await remindHost({ settings: { remindLevel: 'standard' }, dir: a.dir, startAt: a.now + 30 * MIN });
  await h.reminders.load();
  return h;
}

test('stale after a restart, below the cap: reminded again with the same facts, then escalated', async () => {
  const h = await oneStaleThenRestart();
  try {
    const s = h.session('session-pack');
    await userTurn(h, s, '说明写好了吗');
    const log = staleOf(h);
    assert.equal(log.length, 2, 'reminded again at the next turn end');
    assert.equal(log[0].attempt, 2);
    assert.equal(log[0].causeId, log[1].causeId, 'the same problem: one row on the board');
    const notice = s.agent.inbox.at(-1);
    assert.match(notice?.content?.[0]?.text || '', /测过又改：`npm test` 在 .* 通过后，你又改了 src\/start\.js/);
    await userTurn(h, s, '谢谢');
    assert.equal(staleOf(h)[0].response, 'escalated');
    assert.equal(h.log().some((e) => 'params' in e), false, 'placeholders stay out of the snapshot');
  } finally {
    await h.close();
  }
});

test('stale after a restart: a rerun of the same runner still answers it', async () => {
  const h = await oneStaleThenRestart();
  try {
    const s = h.session('session-pack');
    await userTurn(h, s, '重跑一下', [() => s.bash('npm test', 0)]);
    const latest = staleOf(h)[0];
    assert.equal(latest.response, 'ok');
    assert.equal(latest.responseCode, 'rerun-pass');
    assert.equal(groupsOf(h).waiting, 0);
  } finally {
    await h.close();
  }
});

test('stale after a restart, an entry from 0.2.0 (no placeholders): escalated at the next turn end', async () => {
  const h = await oneStaleThenRestart({ legacy: true });
  try {
    const s = h.session('session-pack');
    await userTurn(h, s, '好了');
    assert.equal(staleOf(h).length, 1, 'not worded again');
    assert.equal(staleOf(h)[0].response, 'escalated');
  } finally {
    await h.close();
  }
});

test('restart: a session with no further turn keeps its record waiting (no judging point yet)', async () => {
  const h = await oneStaleThenRestart();
  try {
    assert.equal(groupsOf(h).waiting, 1, 'no judging point yet');
    assert.equal(h.reminders.book.open('session-pack').length, 1);
  } finally {
    await h.close();
  }
});
