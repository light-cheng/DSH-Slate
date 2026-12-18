// SPEC §2.11.4 (P21 – P23): the deliverer behind the reminder hooks — hand-over on a
// finishing turn, idle waits, followup fallback, token counting — and the never-steer rule.
// The guess-based reminder kinds whose delivery matrix this file used to drive were removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { remindHost } from './helpers/remind-host.mjs';

async function turn(h, s, actions = [], { user } = {}) {
  s.turnStart();
  if (user) s.user(user);
  const steps = [await s.step()];
  for (const act of actions) {
    await act();
    h.advance(1000);
    steps.push(await s.step());
  }
  s.turnEnd();
  return steps;
}

test('never steer, never send(next-turn): failing checks over several turns leave the agent spies at 0', async () => {
  const h = await remindHost();
  try {
    const s = h.session('session-a', { title: 'Cart' });
    await turn(h, s, [() => s.edit('src/a.js'), () => s.bash('npm test', 1)], { user: '修购物车' });
    for (let i = 0; i < 4; i += 1) await turn(h, s, [() => s.bash('npm test', 1)]);
    assert.equal(h.calls.steer, 0);
    assert.equal(h.calls.send, 0);
  } finally {
    await h.close();
  }
});

test('deliverer: a finishing turn (agent still running, inbox calls throw) is handed over on its agent/status idle', async () => {
  const { createDeliverer, IDLE_WAIT_MS } = await import('../src/remind/deliver.js');
  const timers = [];
  const agent = {
    status: 'running',
    session: { id: 's' },
    got: [],
    inject(n) {
      if (this.status !== 'idle') throw new Error('agent is busy');
      this.got.push(n);
    },
  };
  const d = createDeliverer({ get: (n) => (n === 'agents' ? { get: () => agent } : undefined) }, { setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} });
  let outcome = null;
  assert.equal(d.queue('s', { id: 'n1' }, { whenIdle: true, done: (ok, info) => (outcome = { ok, ...info }) }), true, 'waiting');
  assert.deepEqual(timers.map((x) => x.ms), [IDLE_WAIT_MS], 'no polling: only the fallback timer');
  d.onStatus(agent, 'running');
  assert.equal(agent.got.length, 0, 'still running: wait');
  agent.status = 'idle';
  d.onStatus(agent, 'idle');
  assert.deepEqual(agent.got.map((n) => n.id), ['n1'], 'inject runs inside the idle callback');
  assert.deepEqual(outcome, { ok: true, reason: 'idle', method: 'inject' });
  // a synchronous call while running fails cleanly (reported, not thrown)
  agent.status = 'running';
  assert.equal(d.queue('s', { id: 'n2' }), false);
  assert.equal(d.stats.failed, 1);
  // no idle within IDLE_WAIT_MS: the fallback tries once and says so
  let late = null;
  timers.length = 0;
  d.queue('s', { id: 'n3' }, { whenIdle: true, done: (ok, info) => (late = { ok, ...info }) });
  timers.find((x) => x.ms === IDLE_WAIT_MS).fn();
  assert.deepEqual(late, { ok: false, reason: 'idle-timeout', method: 'inject' }, 'still busy after the wait: reported, the entry goes back to queued');
  assert.equal(d.stats.idleTimeouts, 1);
  assert.equal(d.waitingCount(), 0);
});

test('deliverer: idle of another session or a sub-agent is ignored; followup waits one macrotask and checks idle again', async () => {
  const { createDeliverer } = await import('../src/remind/deliver.js');
  const timers = [];
  const mk = (id) => ({ id, session: { id }, status: 'running', got: [], woke: [], inject(n) { this.got.push(n); }, followup(n) { this.woke.push(n); this.status = 'running'; } });
  const main = mk('s');
  const other = mk('t');
  const sub = mk('s');
  const map = new Map([['s', main], ['t', other]]);
  const d = createDeliverer({ get: (n) => (n === 'agents' ? { get: (id) => map.get(id) } : undefined) }, { setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} });
  let res = null;
  d.wake('s', { id: 'w1' }, { whenIdle: true, done: (ok, info) => (res = { ok, ...info }) });
  other.status = 'idle';
  d.onStatus(other, 'idle');
  sub.status = 'idle';
  d.onStatus(sub, 'idle');
  assert.equal(d.waitingCount(), 1, 'another session and a sub-agent with the same id do not count');
  main.status = 'idle';
  d.onStatus(main, 'idle');
  assert.equal(main.woke.length, 0, 'followup is never called inside the status dispatch');
  const soon = timers.filter((x) => x.ms === 0);
  assert.equal(soon.length, 1, 'setTimeout(0), not a microtask');
  main.status = 'running';
  soon[0].fn();
  assert.equal(main.woke.length, 0, 'running again by then: not called, waits for the next idle');
  assert.equal(d.waitingCount(), 1);
  main.status = 'idle';
  d.onStatus(main, 'idle');
  timers.filter((x) => x.ms === 0).pop().fn();
  assert.equal(main.woke.length, 1);
  assert.deepEqual(res, { ok: true, reason: 'idle', method: 'followup' });
  // the source never defers with a microtask
  const src = await readFile(new URL('../src/remind/deliver.js', import.meta.url), 'utf8');
  assert.equal(/queueMicrotask\(|Promise\.resolve\(\)\.then/.test(src), false);
  assert.equal(/IDLE_POLL_MS/.test(src), false, 'the 100 ms poll is gone');
});

test('deliverer: a followup still waiting when the fallback fires on a running session becomes a queued inject; agent gone drops the wait', async () => {
  const { createDeliverer, IDLE_WAIT_MS } = await import('../src/remind/deliver.js');
  const timers = [];
  const agent = { id: 's', session: { id: 's' }, status: 'running', got: [], woke: [], inject(n) { this.got.push(n); }, followup(n) { this.woke.push(n); } };
  let alive = true;
  const d = createDeliverer({ get: (n) => (n === 'agents' ? { get: () => (alive ? agent : undefined) } : undefined) }, { setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} });
  let res = null;
  d.wake('s', { id: 'w1' }, { whenIdle: true, done: (ok, info) => (res = { ok, ...info }) });
  timers.find((x) => x.ms === IDLE_WAIT_MS).fn();
  assert.deepEqual(res, { ok: true, reason: 'idle-timeout', method: 'inject' });
  assert.equal(agent.woke.length, 0);
  assert.equal(agent.got.length, 1);
  let gone = null;
  d.queue('s', { id: 'q2' }, { whenIdle: true, done: (ok, info) => (gone = { ok, ...info }) });
  d.onGone('s');
  assert.deepEqual(gone, { ok: false, reason: 'gone', method: 'inject' });
  assert.equal(d.waitingCount(), 0);
});

test('deliverer: a deferred hand-over without a done callback still runs', async () => {
  const { createDeliverer } = await import('../src/remind/deliver.js');
  const timers = [];
  const agent = { status: 'idle', got: [], inject(n) { this.got.push(n); } };
  const d = createDeliverer({ get: (n) => (n === 'agents' ? { get: () => agent } : undefined) }, { setTimer: (fn, ms) => { if (!ms) timers.push(fn); }, clearTimer: () => {} });
  d.queue('s', { id: 'n1' }, { whenIdle: true });
  while (timers.length) timers.shift()();
  assert.deepEqual(agent.got.map((n) => n.id), ['n1']);
});

test('deliverer.countTokens: Strata\'s counter on v1, v2 and a later version that still serves Slate; the estimate otherwise', async () => {
  const { createDeliverer } = await import('../src/remind/deliver.js');
  const count = (svc) => createDeliverer({ get: (n) => (n === 'strataBudget' ? svc : undefined), on() {} }).countTokens('abcdef');
  const strata = (extra) => ({ pressure: () => ({ ratio: 0 }), countTokens: () => 42, ...extra });
  assert.equal(count(strata({ version: 1 })), 42);
  assert.equal(count(strata({ version: 2 })), 42);
  assert.equal(count(strata({ version: 3 })), 42, 'a newer Strata keeps counting (user 2026-12-12)');
  const fallback = count(undefined);
  assert.notEqual(fallback, 42);
  assert.equal(count(strata({ version: 3, compat: 3 })), fallback, 'one that no longer serves this Slate is not used');
  assert.equal(count(strata({ version: 0 })), fallback);
});
