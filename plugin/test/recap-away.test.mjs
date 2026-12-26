// How long you were away, for the recap capsule: several pages of one browser on one shared store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecapTracker, recapDecide } from '../src/recap-away.js';

const MIN = 60_000;

/** A browser with a clock: pages open, hide, show, reload and close as Chrome reports it. */
function browser() {
  let now = 1_800_000_000_000;
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const timers = new Set();
  const setTimer = (fn, ms) => { const timer = { fn, ms, next: now + ms }; timers.add(timer); return timer; };
  const clearTimer = (timer) => timers.delete(timer);
  const wait = (ms) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter((x) => x.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      now = due.next;
      due.next += due.ms;
      due.fn();
    }
    now = end;
  };
  const open = ({ hidden = false } = {}) => {
    const page = { shown: [] };
    let doc;
    let win;
    page.timers = new Set();
    const load = (isHidden) => {
      doc = Object.assign(new EventTarget(), { hidden: isHidden });
      win = new EventTarget();
      page.tracker = createRecapTracker({ storage, doc, win, now: () => now, setTimer, clearTimer });
      page.stop = page.tracker.start();
      // The icon mounts after loading: it reads what is there, then listens.
      if (page.tracker.getAwayMinutes()) page.shown.push(page.tracker.getAwayMinutes());
      page.tracker.subscribe((m) => page.shown.push(m));
    };
    const turn = (isHidden) => { doc.hidden = isHidden; doc.dispatchEvent(new Event('visibilitychange')); };
    page.hide = () => turn(true);
    page.show = () => turn(false);
    page.crash = () => { for (const x of [...timers]) if (page.timers.has(x)) timers.delete(x); };
    page.close = () => {
      win.dispatchEvent(new Event('pagehide'));
      if (!doc.hidden) turn(true);
      for (const x of page.timers) timers.delete(x);
    };
    page.reload = () => { const was = doc.hidden; page.close(); wait(500); start(was); };
    const start = (isHidden) => { const before = new Set(timers); load(isHidden); page.timers = new Set([...timers].filter((x) => !before.has(x))); };
    start(hidden);
    return page;
  };
  return { open, wait, store };
}

test('after a reload, two minutes away shows nothing', () => {
  const b = browser();
  const p = b.open();
  p.reload();
  b.wait(30 * MIN);
  p.hide();
  b.wait(2 * MIN);
  p.show();
  assert.deepEqual(p.shown, []);
});

test('after a reload, three minutes away shows, counted from this absence', () => {
  const b = browser();
  const p = b.open();
  p.reload();
  b.wait(30 * MIN);
  p.hide();
  b.wait(3 * MIN);
  p.show();
  assert.deepEqual(p.shown, [3]);
});

test('closed and opened again: a long absence shows at once, a short one never, and neither leaks', () => {
  const b = browser();
  const p = b.open();
  p.close();
  b.wait(31 * MIN);
  const q = b.open();
  assert.deepEqual(q.shown, [31]);
  q.close();
  b.wait(2 * MIN);
  const r = b.open();
  assert.deepEqual(r.shown, []);
  b.wait(20 * MIN);
  r.hide();
  b.wait(2 * MIN);
  r.show();
  assert.deepEqual(r.shown, []);
});

test('hidden first, then closed: counted from when it was hidden', () => {
  const b = browser();
  const p = b.open();
  p.hide();
  b.wait(10 * MIN);
  p.close();
  b.wait(10 * MIN);
  assert.deepEqual(b.open().shown, [20]);
});

test('reloaded while away: the absence keeps its start', () => {
  const b = browser();
  const p = b.open();
  p.hide();
  b.wait(10 * MIN);
  p.reload();
  b.wait(5 * MIN);
  assert.deepEqual(p.shown, []);
  p.show();
  assert.deepEqual(p.shown, [15]);
});

test('open all the time, or reloaded again and again: nothing', () => {
  const b = browser();
  const p = b.open();
  for (let i = 0; i < 5; i += 1) { b.wait(20 * MIN); p.reload(); }
  assert.deepEqual(p.shown, []);
});

test('switching between tabs is not an absence, in either event order', () => {
  for (const showFirst of [false, true]) {
    const b = browser();
    const a = b.open();
    a.hide();
    const c = b.open();
    const swap = (from, to) => { if (showFirst) { to.show(); from.hide(); } else { from.hide(); to.show(); } };
    b.wait(20 * MIN);
    swap(c, a);
    b.wait(20 * MIN);
    swap(a, c);
    assert.deepEqual([a.shown, c.shown], [[], []], `showFirst ${showFirst}`);
    // Now really away, from the last tab hidden.
    c.hide();
    b.wait(4 * MIN);
    a.show();
    assert.deepEqual([a.shown, c.shown], [[4], []]);
  }
});

test('one window closed or hidden while another is in use does not count', () => {
  const b = browser();
  const a = b.open();
  const c = b.open();
  c.close();
  b.wait(30 * MIN);
  a.hide();
  b.wait(2 * MIN);
  a.show();
  assert.deepEqual(a.shown, []);
  const d = b.open();
  d.hide();
  b.wait(30 * MIN);
  d.show();
  assert.deepEqual(d.shown, []);
});

test('several windows hidden at different times: counted from the last one', () => {
  const b = browser();
  const a = b.open();
  const c = b.open();
  a.hide();
  b.wait(10 * MIN);
  c.hide();
  b.wait(5 * MIN);
  a.show();
  c.show();
  assert.deepEqual([a.shown, c.shown], [[5], []]);
});

test('a window that crashed stops counting as in use', () => {
  const b = browser();
  const a = b.open();
  const c = b.open();
  a.hide();
  b.wait(10 * MIN);
  c.crash();
  b.wait(10 * MIN);
  a.show();
  assert.deepEqual(a.shown, [10]);
});

test('a plugin reload in an open page is not an absence and leaves no window behind', () => {
  const b = browser();
  const p = b.open();
  p.stop();
  const q = b.open();
  q.hide();
  b.wait(3 * MIN);
  q.show();
  assert.deepEqual(q.shown, [3]);
});

test('what 0.3.5 left behind, and broken data, are ignored', () => {
  for (const raw of [JSON.stringify({ v: 1, hiddenAt: 1, awayMinutes: 0 }), '{', 'null', '{"v":2,"windows":[],"lastSeen":"x"}']) {
    const b = browser();
    b.store.set('dsh-slate:recap-away', raw);
    const p = b.open();
    p.hide();
    b.wait(2 * MIN);
    p.show();
    assert.deepEqual(p.shown, [], raw);
  }
});

test('closing the capsule clears the minutes', () => {
  const b = browser();
  const p = b.open();
  p.hide();
  b.wait(5 * MIN);
  p.show();
  assert.equal(p.tracker.getAwayMinutes(), 5);
  p.tracker.clearAway();
  assert.equal(p.tracker.getAwayMinutes(), 0);
});

test('recapDecide: waits for the first snapshot, then decides per chat', () => {
  const at = 1000;
  const sessions = [{ id: 's1', turn: 2 }, { id: 'blank', turn: 0 }];
  const decide = (snapshot, sessionId = 's1', now = at) => recapDecide({ snapshot, sessionId, at, now });
  assert.equal(decide(null), 'wait');
  assert.equal(decide({ sessions: [] }), 'wait');
  assert.equal(decide({ sessions }), 'show');
  assert.equal(decide({ sessions }, 'blank'), 'skip');
  assert.equal(decide({ sessions }, 'new'), 'skip');
  assert.equal(decide(null, 's1', at + 61_000), 'drop');
});
