// The latest-operation strip of the project overlay, and what a reopened overlay still shows.
// The overlay is a client-only fragment, so it runs here the way scripts/build.mjs bundles it,
// on a small stand-in for React (state + refs + effects, one level deep).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createTranslator } from '../src/i18n/index.js';

const ROOT = resolve(import.meta.dirname, '..');
const stripEsm = (source) =>
  source
    .replace(/^\s*import\s+[^;]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^\s*export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '');
const SOURCE = (await Promise.all(['ui/overlay-model.js', 'ui/overlay.js'].map((f) => readFile(join(ROOT, 'src', f), 'utf8')))).map(stripEsm).join('\n');
const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) });
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((done) => setImmediate(done)); };
const P1 = 'p0123456789abcdef';
const P2 = 'pfedcba9876543210';

function mountOverlay({ api, props = {} }) {
  const hooks = [];
  let at = 0;
  let changed = false;
  let queue = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const effect = (fn, deps) => {
    const i = at++;
    if (hooks[i] && same(hooks[i].deps, deps)) return;
    const previous = hooks[i];
    hooks[i] = { deps };
    queue.push(() => { previous?.cleanup?.(); hooks[i].cleanup = fn(); });
  };
  const React = {
    Fragment: 'fragment',
    useState(init) {
      const i = at++;
      if (!hooks[i]) {
        const hook = { value: typeof init === 'function' ? init() : init };
        hook.set = (next) => {
          const to = typeof next === 'function' ? next(hook.value) : next;
          if (!Object.is(to, hook.value)) { hook.value = to; changed = true; }
        };
        hooks[i] = hook;
      }
      return [hooks[i].value, hooks[i].set];
    },
    useRef(init) { const i = at++; hooks[i] ||= { current: init }; return hooks[i]; },
    useCallback(fn, deps) { const i = at++; if (!hooks[i] || !same(hooks[i].deps, deps)) hooks[i] = { value: fn, deps }; return hooks[i].value; },
    useEffect: effect,
    useLayoutEffect: effect,
  };
  // The strip's own 3-second timer, run by hand.
  const timers = [];
  const setTimer = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  const clearTimer = (id) => { if (id) timers[id - 1] = null; };
  const Overlay = new Function('React', 'h', 'renderInBodyPortal', 'setTimeout', 'clearTimeout', `${SOURCE}\nreturn SlateStatusOverlay;`)(React, h, (node) => node, setTimer, clearTimer);
  const current = { open: true, onClose() {}, onJumpSession() {}, sessionId: 's1', feedState: { snapshot: null }, api, locale: 'en', t: createTranslator('en'), anchorRef: { current: null }, ...props };
  const render = (next = {}) => {
    Object.assign(current, next);
    for (let i = 0; i < 30; i += 1) {
      changed = false;
      at = 0;
      const tree = Overlay(current);
      const run = queue;
      queue = [];
      for (const fn of run) fn();
      if (!changed) return tree;
    }
    throw new Error('the overlay never settles');
  };
  const find = (node, match) => {
    if (!node || typeof node !== 'object') return null;
    if (match(node)) return node;
    for (const child of node.children || []) { const hit = find(child, match); if (hit) return hit; }
    return null;
  };
  const byAttr = (name) => find(render(), (n) => n.props?.[name] !== undefined);
  const text = (node) => (node && typeof node === 'object' ? (node.children || []).map(text).join('') : String(node ?? ''));
  return {
    render,
    byAttr,
    find: (match) => find(render(), match),
    strip: () => text(byAttr('data-slate-undo-bar')),
    canUndo: () => Boolean(byAttr('data-slate-undo-btn')),
    async click(match) { await find(render(), match).props.onClick({ stopPropagation() {}, preventDefault() {} }); await settle(); render(); },
    async open() { render(); await settle(); render(); },
    infoOver() { const last = timers.findLastIndex((x) => x && x.ms === 3000); const { fn } = timers[last]; timers[last] = null; fn(); render(); },
  };
}

const memory = (id, text) => ({ id, text, digest: `d-${id}`, sourceKind: 'rule', canPromote: true, promoted: false });
const stateOf = (projectId, memories, extra = {}) => ({
  projectId,
  projects: [{ projectId: P1, name: 'one' }, { projectId: P2, name: 'two' }],
  v3Ledger: { trioActive: true, memories, todos: [], strataFolds: [], autoLedger: { enabled: true, seq: 1, latest: null }, ...extra },
});
const hasClass = (name) => (n) => typeof n.props?.className === 'string' && n.props.className.split(' ').includes(name);

function deleteApi(overrides = {}) {
  const undone = [];
  const state = stateOf(P1, [memory('m2', 'Use pnpm')]);
  return {
    undone,
    getOverlayState: async () => stateOf(P1, [memory('m1', 'Use npm'), memory('m2', 'Use pnpm')]),
    deleteLedgerMemory: async () => ({ ok: true, mem0Superseded: false, undo: { projectId: P1, memoryId: 'm1' }, overlayState: state }),
    restoreLedgerMemory: async (payload) => { undone.push(payload); return { ok: true, overlayState: state }; },
    promoteLedgerMemory: async () => ({ ok: true, event: 'DEDUP', overlayState: state }),
    setAutoLedger: async ({ enabled }) => ({ ok: true, enabled }),
    ...overrides,
  };
}

test('undo strip: a message about something else does not take the undo of a delete away', async () => {
  for (const [name, attr] of [['auto-ledger switch', 'data-slate-auto-ledger-toggle'], ['already in global memory', 'data-slate-mem-promote']]) {
    const api = deleteApi();
    const ui = mountOverlay({ api });
    await ui.open();
    await ui.click((n) => n.props?.['data-slate-mem-del'] !== undefined);
    assert.match(ui.strip(), /Deleted "Use npm"/, name);
    assert.equal(ui.canUndo(), true);
    await ui.click((n) => n.props?.[attr] !== undefined);
    assert.doesNotMatch(ui.strip(), /Deleted/, `${name}: the message shows`);
    ui.infoOver();
    assert.match(ui.strip(), /Deleted "Use npm"/, `${name}: the undo is back`);
    await ui.click((n) => n.props?.['data-slate-undo-btn'] !== undefined);
    assert.equal(api.undone.length, 1);
    ui.infoOver();
    assert.equal(ui.byAttr('data-slate-undo-bar'), null, 'an undo that was used does not come back');
  }
});

test('undo strip: the whole text of a long memory stays reachable, and the line is bounded', async () => {
  const long = `Keep ${'every single word '.repeat(16)}end`;
  const ui = mountOverlay({ api: deleteApi({ getOverlayState: async () => stateOf(P1, [memory('m1', long)]) }) });
  await ui.open();
  await ui.click((n) => n.props?.['data-slate-mem-del'] !== undefined);
  const line = ui.find(hasClass('sl-v3-undo-text'));
  assert.ok(line.props.title.includes(long));
  const css = await readFile(join(ROOT, 'src', 'styles.css'), 'utf8');
  const rule = /\.sl-v3-undo-text \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /-webkit-line-clamp: 3;/);
  assert.match(rule, /overflow: hidden;/);
  assert.match(/\.sl-v3-undo-btn \{([^}]*)\}/.exec(css)[1], /flex(-shrink)?: (none|0)/, 'the button keeps its place');
});

test('reopened for another project: nothing of the last one is left, neither the undo nor what was typed', async () => {
  const ui = mountOverlay({
    api: deleteApi({ getOverlayState: async ({ projectId }) => (projectId === P2 ? stateOf(P2, [memory('m9', 'Tabs')]) : stateOf(P1, [memory('m1', 'Use npm')])) }),
    props: { initialProjectId: P1 },
  });
  await ui.open();
  await ui.click((n) => n.props?.['data-slate-mem-del'] !== undefined);
  const input = () => ui.find((n) => n.type === 'input' && n.props['data-slate-memory-input'] !== undefined);
  input().props.onChange({ target: { value: 'half a memory' } });
  assert.equal(input().props.value, 'half a memory');
  ui.render({ open: false });
  ui.render({ open: true, initialProjectId: P2 });
  await settle();
  assert.equal(ui.byAttr('data-slate-undo-bar'), null, 'the undo belonged to the other project');
  assert.equal(input().props.value, '');
  // The same project again: the undo is still good.
  await ui.click((n) => n.props?.['data-slate-mem-del'] !== undefined);
  ui.render({ open: false });
  ui.render({ open: true, initialProjectId: P2 });
  await settle();
  assert.equal(ui.canUndo(), true);
});

test('undo strip: Mem0 was told, not "is marked": it may still be queued or refused', () => {
  for (const key of ['ledger.auto.replaceTrio', 'ledger.undo.deletedTrio']) {
    const [en, zh] = ['en', 'zh'].map((l) => createTranslator(l)(key, { old: 'A', text: 'A' }));
    assert.match(en, /Mem0 was asked/);
    assert.doesNotMatch(en, /is marked/);
    assert.match(zh, /已通知 Mem0/);
    assert.doesNotMatch(zh, /已标为过期/);
  }
});
