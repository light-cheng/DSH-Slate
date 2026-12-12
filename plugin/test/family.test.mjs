// Family spec §1 (2026-12-03): src/family.js is shared with DSH-Strata and DSH-Mem0 (copied whole).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checkContract, familyFromChecks, familyState, siblingInstalled } from '../src/family.js';

const ctxWith = (services) => ({ get: (n) => services[n] });
const loaderOf = (entries) => ({ entries: function* () { yield* entries; } });
const entry = (name, disabled = false) => ({ options: { name }, disabled });

test('family.js stays copyable: no imports, header says it is shared', async () => {
  const src = await readFile(new URL('../src/family.js', import.meta.url), 'utf8');
  assert.equal(/^\s*import\b/m.test(src), false, 'no imports');
  assert.match(src, /三边共用，改动要同步/);
});

test('siblingInstalled: name or scoped name, on; turned off, missing or throwing loader → false', () => {
  assert.equal(siblingInstalled(ctxWith({ loader: loaderOf([entry('@x/dsh-strata')]) }), 'dsh-strata'), true);
  assert.equal(siblingInstalled(ctxWith({ loader: loaderOf([entry('dsh-strata', true)]) }), 'dsh-strata'), false, 'turned off = not installed');
  assert.equal(siblingInstalled(ctxWith({ loader: { entries: 1 } }), 'dsh-strata'), false);
  assert.equal(siblingInstalled({ get() { throw new Error('boom'); } }, 'dsh-strata'), false);
  assert.equal(siblingInstalled(null, 'dsh-strata'), false);
});

const consumer = { service: 'svc', versions: [1, 2], shapeOk: (s) => typeof s.read === 'function', available: (s) => s.available() };
const read = () => 1;

test('checkContract (consumer side): linked, old, new, off, error', () => {
  const check = (svc) => checkContract(ctxWith({ svc }), consumer);
  assert.deepEqual({ ...check({ version: 2, read, available: () => true }), svc: undefined }, { ok: true, version: 2, svc: undefined });
  assert.deepEqual(check(undefined), { ok: false, why: 'old' }, 'missing');
  assert.deepEqual(check('x'), { ok: false, why: 'old' }, 'not an object');
  assert.deepEqual(check({ version: 0, read, available: () => true }), { ok: false, why: 'old' }, 'older');
  assert.deepEqual(check({ read, available: () => true }), { ok: false, why: 'old' }, 'no version');
  assert.deepEqual(check({ version: '3', read, available: () => true }), { ok: false, why: 'old' }, 'a non-number version is not "newer"');
  // newer (user 2026-12-12): links while it still serves readers of the highest known version
  assert.deepEqual({ ...check({ version: 3, read, available: () => true }), svc: undefined }, { ok: true, version: 3, svc: undefined }, 'newer, no compat (= 1)');
  assert.equal(check({ version: 7, compat: 2, read, available: () => true }).ok, true, 'newer, compat 2 serves a reader of v2');
  assert.deepEqual(check({ version: 3, compat: 3, read, available: () => true }), { ok: false, why: 'new' }, 'newer, compat above what I know');
  assert.deepEqual(check({ version: 3, available: () => true }), { ok: false, why: 'new' }, 'newer without the method I need');
  for (const compat of [0, 1.5, '1', null]) assert.deepEqual(check({ version: 3, compat, read, available: () => true }), { ok: false, why: 'new' }, `bad compat ${compat}`);
  assert.deepEqual(check({ version: 3, get compat() { throw new Error('x'); }, read, available: () => true }), { ok: false, why: 'new' }, 'compat getter throws');
  assert.deepEqual(check({ version: 2.5, read, available: () => true }), { ok: false, why: 'old' }, 'a fraction is not a version');
  assert.deepEqual(check({ version: 3, read, available: () => false }), { ok: false, why: 'off' }, 'newer still honours available()');
  assert.deepEqual(check({ version: 1, available: () => true }), { ok: false, why: 'old' }, 'bad shape');
  assert.deepEqual(check({ version: 1, read, available: () => false }), { ok: false, why: 'off' });
  assert.deepEqual(check({ version: 1, read, available() { throw new Error('x'); } }), { ok: false, why: 'error' });
  assert.deepEqual(checkContract({ get() { throw new Error('x'); } }, consumer), { ok: false, why: 'error' }, 'ctx.get throws');
  // no versions list (Mem0 → Strata reads any version with allowance()): version defaults to 1
  const any = checkContract(ctxWith({ s: { allowance() {} } }), { service: 's', shapeOk: (s) => typeof s.allowance === 'function' });
  assert.equal(any.ok, true);
  assert.equal(any.version, 1);
});

test('checkContract (provider side): installed sibling + self provides → linked at my version', () => {
  const c = (provides, version = 2) => ({ kind: 'provider-side', pkg: 'dsh-slate', selfProvides: () => provides, selfVersion: () => version });
  const withSlate = ctxWith({ loader: loaderOf([entry('@x/dsh-slate')]) });
  assert.deepEqual(checkContract(withSlate, c(true)), { ok: true, version: 2 });
  assert.deepEqual(checkContract(withSlate, c(false)), { ok: false, why: 'off' });
  assert.deepEqual(checkContract(ctxWith({}), c(true)), { ok: false, why: 'old' });
  assert.deepEqual(checkContract(withSlate, { ...c(true), selfProvides() { throw new Error('x'); } }), { ok: false, why: 'error' });
});

test('familyState: contracts first, then the loader; the most telling reason wins (error > off > new > old)', () => {
  const on = loaderOf([entry('dsh-mem0')]);
  const sib = { pkg: 'dsh-mem0', contracts: [consumer] };
  assert.deepEqual(familyState(ctxWith({ loader: on, svc: { version: 1, read, available: () => true } }), sib), { state: 'linked', detail: 'v1' });
  assert.deepEqual(familyState(ctxWith({ svc: { version: 1, read, available: () => true } }), sib), { state: 'linked', detail: 'v1' }, 'linked without a loader');
  assert.deepEqual(familyState(ctxWith({ loader: on }), sib), { state: 'installed', detail: 'old' });
  assert.deepEqual(familyState(ctxWith({}), sib), { state: 'absent' });
  assert.deepEqual(familyState(ctxWith({ loader: loaderOf([entry('dsh-mem0', true)]), svc: { version: 1, read, available: () => false } }), sib), { state: 'absent' }, 'turned off in DSH');
  const r = (why) => ({ ok: false, why });
  const ctx = ctxWith({ loader: on });
  assert.deepEqual(familyFromChecks(ctx, 'dsh-mem0', [r('old'), r('new')]), { state: 'installed', detail: 'new' });
  assert.deepEqual(familyFromChecks(ctx, 'dsh-mem0', [r('new'), r('off'), r('old')]), { state: 'installed', detail: 'off' });
  assert.deepEqual(familyFromChecks(ctx, 'dsh-mem0', [r('off'), r('error')]), { state: 'installed', detail: 'error' });
  assert.deepEqual(familyFromChecks(ctx, 'dsh-mem0', [r('old'), { ok: true, version: 2 }]), { state: 'linked', detail: 'v2' });
  assert.deepEqual(familyFromChecks(ctx, 'dsh-mem0', []), { state: 'installed', detail: 'old' });
});
