// M11 Host-side pieces: snapshot `escalatedAt` (additive) and the Dock reconnect rule it feeds
// (§4.8.1, §2.7.3 rule 5), `elsewhere`, and the host version used to pin src/inbox.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSnapshotBody } from '../src/snapshot.js';
import { createRecord, setEscalated } from '../src/state-machine.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { createTranslator } from '../src/i18n/index.js';
import { findHostVersion } from '../src/host-version.js';
import * as M from '../src/dock-model.js';

const tz = createTranslator('zh');
const T0 = Date.parse('2026-11-30T06:00:00.000Z');

function rec(id, { state = 'running', at = T0, ...extra } = {}) {
  const r = createRecord(id);
  Object.assign(r, { projectId: 'p1', state, stateAt: at, lastEventAt: at, updatedAt: at, live: true, title: `Session ${id}`, ...extra });
  return r;
}

function build(records, now, reminders) {
  const body = buildSnapshotBody({
    records,
    projects: new Map([['p1', { name: 'app', kind: 'cwd', revision: 0 }]]),
    settings: DEFAULT_SETTINGS,
    capabilities: { strata: false, strataLines: false, mem0Context: false, mem0Milestone: false, coldHistory: true, dispatch: true, remind: true, hostVersion: '0.2.2-rc.5' },
    now,
    reconciledAt: now,
    eventAt: now,
    reminders,
  });
  return { v: 3, revision: 1, ...body };
}

test('snapshot: escalatedAt is the time the mark went up (live flag), null otherwise; elsewhere only for a non-live session running in another process', () => {
  const a = rec('a');
  const b = rec('b');
  const c = rec('c', { state: 'interrupted', live: false, runningElsewhere: true });
  setEscalated(a, true, T0 + 1000);
  const snap = build([a, b, c], T0 + 5000);
  const byId = Object.fromEntries(snap.sessions.map((s) => [s.id, s]));
  assert.equal(byId.a.escalated, true);
  assert.equal(byId.a.escalatedAt, new Date(T0 + 1000).toISOString());
  assert.equal(byId.b.escalatedAt, null);
  assert.equal(byId.c.elsewhere, true);
  assert.equal('elsewhere' in byId.a, false);
  assert.equal(snap.capabilities.hostVersion, '0.2.2-rc.5');
});

test('snapshot: an escalation restored after a restart carries the logged time through reminders.escalatedAt', () => {
  const a = rec('a');
  const restoredAt = T0 - 3_600_000;
  const reminders = {
    escalated: (r) => r.id === 'a',
    escalatedAt: (r) => (r.id === 'a' ? restoredAt : 0),
    verified: () => false,
    sessionReminder: () => null,
    projectLog: () => [],
    takenOverBy: () => null,
  };
  const snap = build([a], T0, reminders);
  assert.equal(snap.sessions[0].escalatedAt, new Date(restoredAt).toISOString());
});

test('Dock after a reconnect: an old escalation from the snapshot is recorded silently and never gets the 8 s full sentence; a fresh one does', () => {
  // Before the disconnect the dock saw two running sessions.
  const before = M.dockObserve(null, build([rec('a'), rec('b')], T0), { t: tz, now: T0 });
  assert.equal(before.trigger, null, 'first load never animates');

  // Reconnect 2 minutes later: `a` escalated 90 s ago while the stream was down.
  const now = T0 + 120_000;
  const a = rec('a');
  setEscalated(a, true, now - 90_000);
  const stale = M.dockObserve(before.memo, build([a, rec('b')], now), { t: tz, now });
  assert.equal(stale.trigger, null, 'older than 15 s: no trigger');
  assert.equal(stale.motion, null, 'and no motion');
  const dwell = M.dockNextDwell(null, stale.trigger, now);
  assert.equal(M.dockDwellActive(dwell, now), false, 'nothing stays on show');
  const view = M.dockView(tz, { snapshot: build([a, rec('b')], now), now, dwell });
  assert.equal(view.dwelling, false, 'the full sentence does not stay on show');
  assert.equal(view.label, view.short, 'the dock shows its short line');

  // A reconnect right after the mark went up (5 s): still fresh, so it is announced.
  const a2 = rec('a');
  setEscalated(a2, true, now - 5_000);
  const fresh = M.dockObserve(before.memo, build([a2, rec('b')], now), { t: tz, now });
  assert.equal(fresh.trigger?.kind, 'unanswered');
  const dwell2 = M.dockNextDwell(null, fresh.trigger, now);
  assert.equal(M.dockDwellActive(dwell2, now + 7_999), true);
  assert.equal(M.dockDwellActive(dwell2, now + 8_001), false);
});

test('host version: read from the nearest @deepseek-ai/dsh* manifest above the launcher, or the bundle dsh package; null when absent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-slate-hostver-'));
  try {
    const host = join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host');
    await mkdir(join(host, 'lib'), { recursive: true });
    await writeFile(join(host, 'lib', 'cli.js'), '');
    assert.equal(findHostVersion([join(host, 'lib', 'cli.js')]), null, 'no manifest yet');
    await writeFile(join(root, 'dsh', 'node_modules', '@deepseek-ai', 'unrelated.json'), '{}');
    await mkdir(join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh'), { recursive: true });
    await writeFile(join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.2-rc.5' }));
    assert.equal(findHostVersion([join(host, 'lib', 'cli.js')]), '0.2.2-rc.5', 'bundle dsh package found from the launcher');
    await writeFile(join(host, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-desktop-host', version: '0.2.3' }));
    assert.equal(findHostVersion([join(host, 'lib', 'cli.js')]), '0.2.3', 'the nearest DSH manifest wins');
    await writeFile(join(host, 'package.json'), JSON.stringify({ name: 'not-dsh', version: '9.9.9' }));
    assert.equal(findHostVersion([join(host, 'lib', 'cli.js')]), '0.2.2-rc.5', 'other packages are ignored');
    assert.equal(findHostVersion([]), null);
    assert.equal(findHostVersion([undefined, '']), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
