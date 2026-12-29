// SPEC §4.9.1: floating save bar of the settings page (same bar as DSH-Mem0).
// The page is a client-only fragment, so it runs here the way scripts/build.mjs bundles it,
// on a small stand-in for React (state + effects, one level deep).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createTranslator } from '../src/i18n/index.js';

const ROOT = resolve(import.meta.dirname, '..');
const read = (rel) => readFile(join(ROOT, 'src', rel), 'utf8');
const stripEsm = (source) =>
  source
    .replace(/^\s*import\s+[^;]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .replace(/^\s*export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '');
const PAGE_SOURCE = (await Promise.all(['settings.js', 'settings-page.js'].map(read))).map(stripEsm).join('\n');

const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) });
const tick = () => new Promise((done) => setImmediate(done));

/** Mount the page over a fake `configForms` form; `mutate` answers each save. */
function mount({ locale = 'en', value = {}, writable = true, mutate = async () => true, callRpc = async () => ({}), snapshot = null } = {}) {
  const hooks = [];
  let at = 0;
  let changed = false;
  let queue = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const React = {
    useState(init) {
      const i = at++;
      if (!hooks[i]) {
        const hook = { value: typeof init === 'function' ? init() : init };
        hook.set = (next) => {
          const to = typeof next === 'function' ? next(hook.value) : next;
          if (!Object.is(to, hook.value)) {
            hook.value = to;
            changed = true;
          }
        };
        hooks[i] = hook;
      }
      return [hooks[i].value, hooks[i].set];
    },
    useMemo(fn, deps) {
      const i = at++;
      if (!hooks[i] || !same(hooks[i].deps, deps)) hooks[i] = { value: fn(), deps };
      return hooks[i].value;
    },
    useEffect(fn, deps) {
      const i = at++;
      if (hooks[i] && same(hooks[i].deps, deps)) return;
      const previous = hooks[i];
      hooks[i] = { deps };
      queue.push(() => {
        previous?.cleanup?.();
        hooks[i].cleanup = fn();
      });
    },
  };
  const calls = [];
  const form = {
    getSnapshot: () => ({ status: 'ready', value, writable, revision: 7 }),
    subscribe: () => () => {},
    mutate: (ops, revision) => {
      calls.push({ ops, revision });
      return mutate(ops);
    },
  };
  const feed = { getState: () => ({ snapshot }), subscribe: () => () => {} };
  const { SlateSettingsPage, SlateSaveBar } = new Function(
    'React', 'h', 'SLATE_I18N', 'useDockLocale', 'useDockReducedMotion',
    `${PAGE_SOURCE}\nreturn { SlateSettingsPage, SlateSaveBar };`
  )(React, h, { createTranslator }, () => locale, () => true);
  const props = { ctx: { configForms: { get: () => form } }, feed, callRpc, api: {}, openSession: () => {} };
  const render = () => {
    let tree;
    for (let i = 0; i < 20; i += 1) {
      changed = false;
      at = 0;
      tree = SlateSettingsPage(props);
      const run = queue;
      queue = [];
      for (const effect of run) effect();
      if (!changed) return tree;
    }
    throw new Error('the page never settles');
  };
  const find = (node, match) => {
    if (!node || typeof node !== 'object') return null;
    if (match(node)) return node;
    for (const child of node.children || []) {
      const hit = find(child, match);
      if (hit) return hit;
    }
    return null;
  };
  const text = (node) => (node && typeof node === 'object' ? node.children.map(text).join('') : String(node ?? ''));
  const part = (name) => find(render(), (n) => typeof n.type === 'function' && n.type.name === name);
  const bar = () => SlateSaveBar(part('SlateSaveBar').props);
  const inBar = (attr) => find(bar(), (n) => n.props[attr] === 'true');
  return {
    calls,
    part,
    bar,
    inBar,
    text,
    /** The 边聊边记 card, rendered with its own state (its hooks follow the page's). */
    ledger() {
      const node = part('SlateLedgerCard');
      const tree = node.type(node.props);
      const byAttr = (attr, value = 'true') => find(tree, (n) => n.props?.[attr] === value);
      const findAll = (node, match, out = []) => {
        if (!node || typeof node !== 'object') return out;
        if (match(node)) out.push(node);
        for (const child of node.children || []) findAll(child, match, out);
        return out;
      };
      return {
        input: (key, value) => byAttr('data-slate-decision-input', key).props.onChange({ target: { value } }),
        select: () => byAttr('data-slate-decision-select'),
        rescanButton: () => byAttr('data-slate-decision-rescan'),
        probeMessage: () => text(byAttr('data-slate-decision-probe-msg')),
        needsKeyBanner: (id) => (id ? byAttr('data-slate-decision-needs-key', id) : find(tree, (n) => Boolean(n.props?.['data-slate-decision-needs-key']))),
        fillUrlButton: (id) => (id ? byAttr('data-slate-decision-fill-url', id) : find(tree, (n) => Boolean(n.props?.['data-slate-decision-fill-url']))),
        fetchModelsButton: () => byAttr('data-slate-decision-fetch-models'),
        fetchMessage: () => text(byAttr('data-slate-decision-fetch-msg')),
        modelChips: () => findAll(tree, (n) => Boolean(n.props?.['data-slate-decision-model-chip'])),
        usingText: () => text(find(tree, (n) => Boolean(n.props?.['data-slate-decision-using']))),
        usingKind: () => find(tree, (n) => Boolean(n.props?.['data-slate-decision-using']))?.props?.['data-slate-decision-using'],
        testButton: () => byAttr('data-slate-decision-test'),
        message: () => text(byAttr('data-slate-decision-test-msg')),
        pausedBanner: () => byAttr('data-slate-decision-paused'),
        resumeButton: () => byAttr('data-slate-decision-resume'),
      };
    },
    actions: () => find(render(), (n) => n.props?.className === 'slate-actions'),
    reset: () => find(render(), (n) => n.props?.['data-slate-reset'] === 'true'),
    page: () => render(),
    /** The first-turn handoff switch, inside its own card. */
    handoff: () => find(find(render(), (n) => n.props?.['data-slate-handoff'] === 'true'), (n) => n.type?.name === 'SlateToggle'),
    /** One change in each card: status bar, 边聊边记 (决策模型). */
    editAll() {
      find(render(), (n) => n.type?.name === 'SlateToggle' && !n.props.hint).props.onChange(false);
      const ledger = part('SlateLedgerCard').props;
      ledger.setD({ ...ledger.ddraft, learnDecisionModel: 'decision-1' });
    },
    drafts() {
      return {
        dock: find(render(), (n) => n.type?.name === 'SlateToggle' && !n.props.hint).props.checked,
        decision: part('SlateLedgerCard').props.ddraft.learnDecisionModel,
      };
    },
    unmount() {
      for (const hook of hooks) hook?.cleanup?.();
    },
  };
}

test('save bar: hidden while nothing changed, shown on a change in any card', () => {
  assert.equal(mount().bar(), null);
  const edits = {
    dock: (p) => p.part('SlateToggle').props.onChange(false),
    decision: (p) => p.part('SlateLedgerCard').props.setD({ ...p.part('SlateLedgerCard').props.ddraft, learnDecisionModel: 'decision-1' }),
  };
  for (const [name, edit] of Object.entries(edits)) {
    const p = mount();
    edit(p);
    assert.equal(p.bar()?.props['data-slate-savebar'], 'warn', name);
    assert.equal(p.bar().props.role, 'status');
    assert.deepEqual([p.inBar('data-slate-discard').type, p.inBar('data-slate-save').type], ['button', 'button']);
  }
});

test('save bar: wording is DSH-Mem0’s in both languages', () => {
  for (const [locale, words] of Object.entries({ zh: '有未保存的修改放弃保存设置', en: 'Unsaved changesDiscardSave settings' })) {
    const p = mount({ locale });
    p.editAll();
    assert.equal(p.text(p.bar()), words);
  }
});

test('save bar: Discard restores the saved values without saving', () => {
  const p = mount({ value: { dockEnabled: true } });
  const before = p.drafts();
  p.editAll();
  assert.deepEqual(p.drafts(), { dock: false, decision: 'decision-1' });
  p.inBar('data-slate-discard').props.onClick();
  assert.deepEqual(p.drafts(), before);
  assert.equal(p.bar(), null);
  assert.deepEqual(p.calls, []);
});

test('save bar: Save writes once, shows saving then saved, and goes away by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let accept;
  const p = mount({ mutate: () => new Promise((done) => { accept = done; }) });
  p.editAll();
  p.inBar('data-slate-save').props.onClick();
  assert.equal(p.text(p.inBar('data-slate-save')), 'Saving…');
  assert.equal(p.inBar('data-slate-save').props.disabled, true);
  assert.equal(p.inBar('data-slate-discard').props.disabled, true, 'no discard while the save is on its way');
  accept(true);
  await tick();
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].revision, 7);
  assert.deepEqual(p.calls[0].ops.map((op) => op.path[0]).sort(), ['dockEnabled', 'learnDecisionModel']);
  assert.equal(p.bar().props['data-slate-savebar'], 'ok');
  assert.equal(p.text(p.bar()), 'Saved', 'no buttons left');
  t.mock.timers.tick(2600);
  assert.equal(p.bar(), null);
});

test('save: stored keys of the removed reminder card are unset with the first save; the page has no reminder card', async () => {
  const p = mount({ value: { refreshSeconds: 60, remindEnabled: true, remindLevel: 'active', remindTypes: { failing: true }, remindWakeMax: 9 } });
  assert.equal(p.part('SlateRemindCard'), null, 'no 「提醒模型」 card');
  assert.equal(/提醒模型|Remind the model|remindLevel/.test(p.text(p.page())), false);
  p.part('SlateToggle').props.onChange(false);
  p.inBar('data-slate-save').props.onClick();
  await tick();
  assert.equal(p.calls.length, 1);
  assert.deepEqual(p.calls[0].ops, [
    { op: 'set', path: ['dockEnabled'], value: false },
    { op: 'unset', path: ['remindEnabled'] },
    { op: 'unset', path: ['remindLevel'] },
    { op: 'unset', path: ['remindTypes'] },
    { op: 'unset', path: ['remindWakeMax'] },
    { op: 'unset', path: ['refreshSeconds'] },
  ]);
  p.unmount();
});

test('save: old rule-learning keys are ignored, unset with the first save, and the page has no rule-learning card', async () => {
  const p = mount({ value: { refreshSeconds: 60, learnEnabled: true, learnFrequency: 'weekly', learnMonthlyCap: 5, learnDecisionModel: 'decision-1' } });
  assert.equal(p.part('SlateLearnCard'), null);
  assert.equal(p.part('SlateAssistDialog'), null);
  assert.equal(/整理频率|现在整理|Slate 学到了什么|先不用学到的规则/.test(p.text(p.page())), false);
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionModel, 'decision-1', '决策模型 is read back');
  p.part('SlateToggle').props.onChange(false);
  p.inBar('data-slate-save').props.onClick();
  await tick();
  assert.deepEqual(p.calls[0].ops, [
    { op: 'set', path: ['dockEnabled'], value: false },
    { op: 'unset', path: ['learnEnabled'] },
    { op: 'unset', path: ['learnFrequency'] },
    { op: 'unset', path: ['learnMonthlyCap'] },
    { op: 'unset', path: ['refreshSeconds'] },
  ]);
  p.unmount();
});

test('边聊边记 card: only the switch and 决策模型; the switch writes at once, an emptied field is unset', async () => {
  for (const [locale, desc] of [['zh', '边聊边记用哪个模型判断约定和待办；不填就用默认模型。'], ['en', 'The model Note as you chat uses to judge agreements and todos; leave it empty to use the default model.']]) {
    const p = mount({ locale, value: { learnDecisionModel: 'decision-1', learnDecisionBaseUrl: 'https://api.example.com/v1' } });
    const card = p.part('SlateLedgerCard');
    const tree = card.type(card.props);
    const kids = tree.children.filter((n) => typeof n === 'object');
    assert.equal(kids[0].children[0].children[0], locale === 'zh' ? '边聊边记' : 'Note as you chat');
    assert.equal(kids[0].children[1].type.name, 'SlateSwitch');
    const decision = kids.find((n) => n.props['data-slate-decision-model'] === 'true');
    assert.ok(decision, '决策模型 item');
    assert.ok(p.text(decision).includes(desc));
    assert.equal(kids.filter((n) => n.props.className === 'slate-decision' || n.type?.name === 'SlateSwitch').length, 1, 'one 决策模型 block; the switch sits in the head');
    p.unmount();
  }
  const p = mount({ value: { learnDecisionModel: 'decision-1' } });
  const card = p.part('SlateLedgerCard').props;
  card.setD({ ...card.ddraft, learnDecisionModel: '' });
  p.inBar('data-slate-save').props.onClick();
  await tick();
  assert.deepEqual(p.calls[0].ops, [
    { op: 'unset', path: ['learnDecisionModel'] },
    { op: 'unset', path: ['learnDecisionEnabled'] },
  ]);
  p.unmount();
});

test('save bar: a change right after saving goes back to "Unsaved changes"', async () => {
  const p = mount();
  p.editAll();
  p.inBar('data-slate-save').props.onClick();
  await tick();
  assert.equal(p.bar().props['data-slate-savebar'], 'ok');
  p.part('SlateToggle').props.onChange(true);
  assert.equal(p.bar().props['data-slate-savebar'], 'warn');
  p.unmount();
});

test('save bar: a refused or failed save shows the error in the bar, keeps the edits and can be retried', async () => {
  for (const mutate of [async () => false, async () => { throw new Error('offline'); }]) {
    const p = mount({ mutate });
    p.editAll();
    p.inBar('data-slate-save').props.onClick();
    await tick();
    assert.equal(p.bar().props['data-slate-savebar'], 'error');
    assert.match(p.text(p.bar()), /^Could not save settings\./);
    assert.deepEqual(p.drafts(), { dock: false, decision: 'decision-1' });
    assert.equal(p.inBar('data-slate-save').props.disabled, false);
    assert.equal(p.text(p.actions()), 'Restore defaults', 'no save status in the bottom row');
  }
});

test('save bar: never on a read-only page', () => {
  const p = mount({ writable: false });
  p.editAll();
  assert.equal(p.bar(), null);
  assert.match(p.text(p.page()), /This configuration is read-only here\./);
});

test('Reset stays in the bottom row: two clicks, its own status, no save bar', async () => {
  const p = mount({ value: { dockDetails: true } });
  assert.equal(p.actions().children.length, 1, 'only Reset is left in the row');
  p.reset().props.onClick();
  assert.equal(p.text(p.reset()), 'Restore all defaults?');
  assert.equal(p.calls.length, 0);
  p.reset().props.onClick();
  await tick();
  assert.equal(p.calls.length, 1);
  assert.ok(p.calls[0].ops.every((op) => op.op === 'unset'));
  assert.equal(p.text(p.actions()), 'Restore defaultsDefaults restored');
  assert.equal(p.bar(), null);

  const failing = mount({ mutate: async () => false });
  failing.reset().props.onClick();
  failing.reset().props.onClick();
  await tick();
  assert.equal(failing.text(failing.actions()), 'Restore defaultsCould not save settings.');
  assert.equal(failing.bar(), null);
});

test('first-turn handoff switch: shown in both languages, saved as handoffEnabled and read back', async () => {
  const words = {
    zh: ['新对话首轮静默交接', '默认关闭，普通新对话不会自动注入交接内容，只有点「带着进度开新对话」才会带上进度；手动打开后仍可恢复自动首轮交接。'],
    en: ['Quiet first-turn handoff', 'Off by default: ordinary new chats stay clean with no automatic handoff; only “New chat with progress” carries progress over. Turn it on to restore automatic first-turn handoff.'],
  };
  for (const [locale, [label, hint]] of Object.entries(words)) {
    const stored = {};
    const mutate = async (ops) => {
      for (const op of ops) {
        if (op.op === 'set') stored[op.path[0]] = op.value;
        else delete stored[op.path[0]];
      }
      return true;
    };
    const p = mount({ locale, value: stored, mutate });
    assert.ok(p.handoff(), `${locale}: the page has the switch`);
    assert.deepEqual([p.handoff().props.label, p.handoff().props.hint, p.handoff().props.checked], [label, hint, false]);
    assert.equal(p.bar(), null);

    // On → save bar → saved as `true`; a page opened afterwards reads it back.
    p.handoff().props.onChange(true);
    assert.equal(p.handoff().props.checked, true);
    assert.equal(p.bar().props['data-slate-savebar'], 'warn');
    p.inBar('data-slate-save').props.onClick();
    await tick();
    assert.deepEqual(p.calls[0].ops, [{ op: 'set', path: ['handoffEnabled'], value: true }]);
    assert.equal(p.bar().props['data-slate-savebar'], 'ok');
    p.unmount();
    const on = mount({ locale, value: stored, mutate });
    assert.equal(on.handoff().props.checked, true, `${locale}: read back as on`);

    // Discard keeps the saved value; back off is the default, so the key is unset.
    on.handoff().props.onChange(false);
    on.inBar('data-slate-discard').props.onClick();
    assert.equal(on.handoff().props.checked, true);
    assert.equal(on.bar(), null);
    on.handoff().props.onChange(false);
    on.inBar('data-slate-save').props.onClick();
    await tick();
    assert.deepEqual(on.calls[0].ops, [{ op: 'unset', path: ['handoffEnabled'] }]);
    on.unmount();
    const off = mount({ locale, value: stored, mutate });
    assert.equal(off.handoff().props.checked, false, `${locale}: read back as off`);
    off.unmount();
  }
});

test('first-turn handoff switch: read-only page disables it, Restore defaults unsets it', async () => {
  const locked = mount({ writable: false });
  assert.equal(locked.handoff()?.props.disabled, true);
  locked.unmount();
  const p = mount({ value: { handoffEnabled: true } });
  p.reset().props.onClick();
  p.reset().props.onClick();
  await tick();
  assert.ok(p.calls[0].ops.some((op) => op.op === 'unset' && op.path[0] === 'handoffEnabled'));
  assert.equal(p.handoff().props.checked, false);
  p.unmount();
});

test('test connection: an answer is only shown beside the values it tested', async () => {
  const pending = [];
  const callRpc = (name, payload) => (name === 'testDecisionModel' ? new Promise((done, fail) => pending.push({ payload, done, fail })) : Promise.resolve({}));
  const p = mount({ callRpc, value: { learnDecisionBaseUrl: 'https://a.example.com/v1', learnDecisionModel: 'decision-1' } });
  p.ledger();
  p.ledger().testButton().props.onClick();
  assert.equal(p.ledger().message(), 'Testing…');
  p.ledger().input('learnDecisionBaseUrl', 'https://b.example.com/v1');
  assert.equal(p.ledger().message(), '', 'the running test is about the old address');
  assert.equal(p.ledger().testButton().props.disabled, false, 'the new address can be tested right away');
  pending[0].done({ ok: true, latencyMs: 5 });
  await tick();
  assert.equal(p.ledger().message(), '', 'no success beside an untested address');

  // Two tests at once: the older answer never replaces the newer one.
  p.ledger().testButton().props.onClick();
  p.ledger().input('learnDecisionBaseUrl', 'https://c.example.com/v1');
  p.ledger().testButton().props.onClick();
  pending[2].done({ ok: true, latencyMs: 7 });
  await tick();
  pending[1].fail(new Error('old address failed'));
  await tick();
  assert.equal(pending[2].payload.baseUrl, 'https://c.example.com/v1');
  assert.match(p.ledger().message(), /7/);
  assert.doesNotMatch(p.ledger().message(), /old address/);
  // Discard goes back to the saved address, which that answer was not about.
  p.inBar('data-slate-discard').props.onClick();
  assert.equal(p.ledger().message(), '');
  p.unmount();
});

test('custom decision model: saving sets learnDecisionEnabled, clearing unsets it, and Resume using unpauses legacy config', async () => {
  // 1. Default (empty URL/model): paused banner is never rendered even if modelEnv says paused.
  const empty = mount({
    snapshot: { decisionModel: { modelEnv: { activeSource: 'host-default', activeModel: { model: 'chat' }, customDecision: { configured: false, paused: true } } } },
  });
  assert.equal(empty.ledger().pausedBanner(), null);
  assert.equal(empty.ledger().resumeButton(), null);
  empty.unmount();

  // 2. Saving both custom URL and model sets learnDecisionEnabled: true.
  const saveNew = mount();
  saveNew.ledger().input('learnDecisionBaseUrl', 'https://api.example.com/v1');
  saveNew.ledger().input('learnDecisionModel', 'decision-1');
  saveNew.inBar('data-slate-save').props.onClick();
  await tick();
  assert.deepEqual(saveNew.calls[0].ops, [
    { op: 'set', path: ['learnDecisionBaseUrl'], value: 'https://api.example.com/v1' },
    { op: 'set', path: ['learnDecisionModel'], value: 'decision-1' },
    { op: 'set', path: ['learnDecisionEnabled'], value: true },
  ]);
  saveNew.unmount();

  // 3. Clearing URL or model unsets learnDecisionEnabled.
  const clearUrl = mount({ value: { learnDecisionBaseUrl: 'https://api.example.com/v1', learnDecisionModel: 'decision-1', learnDecisionEnabled: true } });
  clearUrl.ledger().input('learnDecisionBaseUrl', '');
  clearUrl.inBar('data-slate-save').props.onClick();
  await tick();
  assert.deepEqual(clearUrl.calls[0].ops, [
    { op: 'unset', path: ['learnDecisionBaseUrl'] },
    { op: 'unset', path: ['learnDecisionEnabled'] },
  ]);
  clearUrl.unmount();

  // 4. Paused custom config shows hint + Resume using button; clicking writes learnDecisionEnabled + drops legacy keys and shows Saved.
  for (const [locale, expectedBtn] of [['zh', '继续使用'], ['en', 'Resume using']]) {
    const paused = mount({
      locale,
      value: {
        learnModelMode: 'auto',
        learnDecisionBaseUrl: 'https://api.example.com/v1',
        learnDecisionModel: 'decision-1',
      },
      snapshot: {
        decisionModel: {
          modelEnv: {
            mode: 'auto',
            activeSource: 'host-default',
            activeModel: { model: 'chat' },
            customDecision: { configured: true, paused: true, baseUrl: 'https://api.example.com/v1', model: 'decision-1' },
          },
        },
      },
    });
    const btn = paused.ledger().resumeButton();
    assert.ok(btn, `${locale}: resume button shown`);
    assert.equal(paused.text(btn), expectedBtn);
    // Clearing URL in draft hides the paused prompt.
    paused.ledger().input('learnDecisionBaseUrl', '');
    assert.equal(paused.ledger().resumeButton(), null);
    paused.inBar('data-slate-discard').props.onClick();
    assert.ok(paused.ledger().resumeButton());

    paused.ledger().resumeButton().props.onClick();
    await tick();
    assert.equal(paused.calls.length, 1);
    assert.equal(paused.calls[0].revision, 7);
    assert.deepEqual(paused.calls[0].ops, [
      { op: 'set', path: ['learnDecisionEnabled'], value: true },
      { op: 'unset', path: ['learnModelMode'] },
    ]);
    assert.equal(paused.bar()?.props['data-slate-savebar'], 'ok');
    assert.equal(paused.ledger().resumeButton(), null, 'paused prompt hides once resumed');
    paused.unmount();
  }
});

test('decision model picker: local probe, DSH registered models, needsKey fill-address, fetch models, and 5 using states', async () => {
  // 1. All 5 settingsDecisionUsing states
  for (const [activeSource, model, expectedKind, expectedText] of [
    ['custom-decision', 'custom-m', 'custom', '现在用：custom-m（下面填的模型）'],
    ['selected-host', 'qwen-fast', 'selected-host', '现在用：qwen-fast（已选 DSH 模型）'],
    ['host-decision', 'decision-1', 'host', '现在用：decision-1（DSH 的决策模型）'],
    ['host-default', 'chat-1', 'default', '现在用：chat-1（默认模型）'],
    ['none', '', 'none', '现在没有可用的模型，边聊边记只按关键词判断'],
  ]) {
    const p = mount({
      locale: 'zh',
      snapshot: { decisionModel: { modelEnv: { activeSource, activeModel: model ? { model, name: model } : null } } },
    });
    assert.equal(p.ledger().usingKind(), expectedKind);
    assert.equal(p.ledger().usingText(), expectedText);
    p.unmount();
  }

  // 2. Rescan probes local services, shows feedback, populates dropdown + needsKey banner, and fetch models fills input
  const rpcCalls = [];
  const callRpc = async (name, payload) => {
    rpcCalls.push({ name, payload });
    if (name === 'detectDecisionModels') {
      return {
        modelEnv: {
          activeSource: 'host-default',
          activeModel: { provider: 'deepseek', model: 'deepseek-chat', name: 'deepseek-chat' },
          registeredModels: [
            { provider: 'deepseek', model: 'deepseek-chat', name: 'DeepSeek Chat', value: 'deepseek::deepseek-chat' },
          ],
          localServices: [
            {
              id: 'ollama',
              kind: 'ollama',
              label: 'Ollama',
              port: 11434,
              baseUrl: 'http://127.0.0.1:11434/v1',
              ok: true,
              running: true,
              needsKey: false,
              models: ['qwen2.5:7b'],
            },
            {
              id: 'omlx',
              kind: 'omlx',
              label: 'oMLX',
              port: 8000,
              baseUrl: 'http://127.0.0.1:8000/v1',
              ok: false,
              running: true,
              needsKey: true,
              models: [],
            },
          ],
        },
      };
    }
    if (name === 'listDecisionModels') {
      return { ok: true, models: ['mlx-qwen-7b', 'mlx-llama-8b'] };
    }
    return {};
  };

  const p = mount({ locale: 'zh', callRpc });
  assert.equal(p.ledger().select().props.value, 'auto');

  await p.ledger().rescanButton().props.onClick();
  await tick();
  assert.deepEqual(rpcCalls[0], { name: 'detectDecisionModels', payload: { probeLocal: true } });
  assert.match(p.ledger().probeMessage(), /1 个对话模型/);

  // Selecting local probed model fills URL + model and clears host model
  const localValue = `local:${encodeURIComponent('http://127.0.0.1:11434/v1')}::qwen2.5:7b`;
  p.ledger().select().props.onChange({ target: { value: localValue } });
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionBaseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionModel, 'qwen2.5:7b');
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionHostModel, '');
  assert.equal(p.bar()?.props['data-slate-savebar'], 'warn');

  // Selecting registered DSH model sets learnDecisionHostModel and clears custom fields
  p.ledger().select().props.onChange({ target: { value: 'host:deepseek::deepseek-chat' } });
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionHostModel, 'deepseek::deepseek-chat');
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionBaseUrl, '');
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionModel, '');
  p.inBar('data-slate-save').props.onClick();
  await tick();
  assert.deepEqual(p.calls[0].ops, [{ op: 'set', path: ['learnDecisionHostModel'], value: 'deepseek::deepseek-chat' }]);

  // needsKey fill address + fetch models chip click
  assert.ok(p.ledger().needsKeyBanner('omlx'));
  p.ledger().fillUrlButton('omlx').props.onClick();
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionBaseUrl, 'http://127.0.0.1:8000/v1');
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionHostModel, '');

  await p.ledger().fetchModelsButton().props.onClick();
  await tick();
  assert.equal(rpcCalls.some((c) => c.name === 'listDecisionModels' && c.payload.baseUrl === 'http://127.0.0.1:8000/v1'), true);
  const chips = p.ledger().modelChips();
  assert.equal(chips.length, 2);
  chips[0].props.onClick();
  assert.equal(p.part('SlateLedgerCard').props.ddraft.learnDecisionModel, 'mlx-qwen-7b');
  p.unmount();
});
