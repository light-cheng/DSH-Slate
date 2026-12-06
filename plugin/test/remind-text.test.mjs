// SPEC §2.11.2 rules 1–3, §2.11.7, gate X16, §3.6.1 M1 (FR-24): every template × zh / en ×
// longest placeholders stays ≤ 120 tokens (Strata countTokens and the fallback estimate),
// starts with the fixed declaration, carries no absolute path, is redacted, and has no
// preference-like wording. The notice shape is `role: user`, `dsh-slate`, `notice`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import {
  buildNotice, DECLARATION, detectLang, fallbackTokens, hasAbsolutePath, KIND_NAMES, noticeOwner,
  REMINDER_MAX_TOKENS, renderReminder, renderSummary, RESPONSE_TEXTS, responseText, TEMPLATES, tokenCounter,
} from '../src/remind/text.js';
import { REMIND_KINDS } from '../src/settings.js';

const LONG = 'x'.repeat(400);
const longest = {
  cmd: `npm run test:integration -- --grep "${'very long filter '.repeat(20)}" --reporter spec`,
  runner: `pnpm run ${'a'.repeat(300)}`,
  time: Date.UTC(2026, 10, 29, 23, 59),
  files: Array.from({ length: 12 }, (_, i) => `packages/module-${i}/src/${'deep/'.repeat(12)}file-${i}-${LONG.slice(0, 60)}.ts`),
  file: `docs/${'nested/'.repeat(30)}PROGRESS.md`,
  other: `「${'超长的会话标题'.repeat(40)}」`,
  n: 999,
};
// Strata's counter is stricter than chars/3 for CJK; a 2-chars-per-token stand-in forces more cutting.
const strict = tokenCounter((t) => Math.ceil(Array.from(t).length / 2));
const PREFERENCE = /用户希望|用户想要|总是|以后都|以后每次|the user (?:wants|prefers|likes)|\balways\b|from now on|in the future/i;

test('X16: every template × zh / en × longest placeholders ≤ 120 tokens, declaration first', () => {
  for (const lang of ['zh', 'en']) {
    for (const kind of REMIND_KINDS) {
      for (const [label, count] of [['fallback', fallbackTokens], ['strict', strict]]) {
        const text = renderReminder(kind, longest, lang, count);
        assert.ok(count(text) <= REMINDER_MAX_TOKENS, `${lang}/${kind}/${label}: ${count(text)} tokens`);
        assert.equal(text.split('\n')[0], DECLARATION[lang], `${lang}/${kind}: first line is the declaration`);
        assert.equal(hasAbsolutePath(text), false, `${lang}/${kind}: no absolute path`);
      }
      const plain = renderReminder(kind, { cmd: 'npm test', runner: 'npm test', time: Date.now(), files: ['src/a.js'], file: 'PROGRESS.md', other: 'Docs', n: 3 }, lang);
      assert.ok(plain.length > DECLARATION[lang].length + 10, 'normal placeholders keep the whole sentence');
      assert.equal(plain.includes('…'), false, `${lang}/${kind}: short placeholders are not cut`);
    }
  }
});

test('absolute paths in placeholders never reach the text; secrets are redacted', () => {
  const abs = { cmd: 'npm test --token=ghp_abcdefghijklmnopqrstuvwxyz0123456789', files: ['/etc/passwd', `${homedir()}/secret/a.js`, 'C:\\Users\\me\\b.js'], file: '/tmp/x.md', other: '/Users/me/work', runner: 'sk-abcdefghijklmnopqrstuvwxyz012345' };
  for (const lang of ['zh', 'en']) {
    for (const kind of REMIND_KINDS) {
      const text = renderReminder(kind, abs, lang);
      assert.equal(hasAbsolutePath(text), false, `${lang}/${kind}: ${text}`);
      assert.equal(/ghp_[A-Za-z0-9]{20}|sk-[A-Za-z0-9]{20}/.test(text), false, `${lang}/${kind}: redacted`);
      const summary = renderSummary(kind, abs, lang);
      assert.ok(Array.from(summary).length <= 80, 'summary ≤ 80');
      assert.equal(hasAbsolutePath(summary), false);
    }
  }
  assert.equal(hasAbsolutePath('see /etc/hosts'), true, 'the detector itself fires');
  assert.equal(hasAbsolutePath('see src/a.js'), false);
});

test('hidden temp path (§5.6, 0.2.3): a reminder naming such a command adds the short note once, still ≤ 120 tokens; others unchanged', () => {
  const NOTE = { zh: '命令里的临时路径已隐去，请用你实际跑过的原命令。', en: 'Its temp path is hidden; use the command you actually ran.' };
  const base = { time: Date.now(), files: ['src/a.js'], file: 'PROGRESS.md', other: 'Docs', n: 3, code: 1 };
  for (const lang of ['zh', 'en']) {
    for (const kind of REMIND_KINDS) {
      const named = TEMPLATES[lang][kind].includes('{cmd}') || TEMPLATES[lang][kind].includes('{runner}');
      // The whole temp path becomes the placeholder; a command already stored with it stays as is.
      for (const [cmd, plainCmd] of [['node /tmp/dsh-x/check.test.mjs', 'node X'], ['node [temp path]/check.test.mjs', 'node X/check.test.mjs']]) {
        const text = renderReminder(kind, { ...base, cmd, runner: cmd }, lang);
        assert.equal(text.split(NOTE[lang]).length - 1, named ? 1 : 0, `${lang}/${kind}: ${text}`);
        assert.equal(text.includes('/tmp/'), false, text);
        if (named) assert.ok(text.endsWith(NOTE[lang]), `${lang}/${kind}: the note ends the body`);
        const plain = renderReminder(kind, { ...base, cmd: plainCmd, runner: plainCmd }, lang);
        assert.equal(text.replace(lang === 'zh' ? NOTE.zh : ` ${NOTE.en}`, '').replace('[temp path]', 'X'), plain);
      }
      for (const [label, count] of [['fallback', fallbackTokens], ['strict', strict]]) {
        const text = renderReminder(kind, { ...longest, cmd: `node /tmp/${'d/'.repeat(80)}t.mjs ${longest.cmd}`, runner: `node /tmp/x/t.mjs ${longest.runner}` }, lang, count);
        assert.ok(count(text) <= REMINDER_MAX_TOKENS, `${lang}/${kind}/${label}: ${count(text)} tokens`);
        assert.equal(text.split('\n')[0], DECLARATION[lang]);
      }
    }
  }
});

test('M1: no preference-like wording, no orders to delete / revert / push, no internal terms (user-facing kind names only)', () => {
  const all = [...Object.values(TEMPLATES.zh), ...Object.values(TEMPLATES.en), ...Object.values(RESPONSE_TEXTS.zh), ...Object.values(RESPONSE_TEXTS.en)];
  for (const t of all) {
    assert.equal(PREFERENCE.test(t), false, t);
    assert.equal(/删除|回滚|推送|\b(?:delete|revert|push)\b/i.test(t), false, t);
    assert.equal(/状态机|快照|证据|snapshot|reconcil|causeId|escalat/i.test(t), false, t);
  }
});

test('templates match §2.11.7 word for word (zh / en); the head is the kind name (user 2026-12-03)', () => {
  assert.equal(TEMPLATES.zh.stale, '改后没重测：`{cmd}` 在 {time} 通过后，你又改了 {files}。之前的结果可能不再成立；如果改动影响行为，请重跑后再报告。');
  assert.equal(TEMPLATES.en.gap, 'No tests run: {files} changed {turn} and nothing was tested or built afterwards. Run the relevant check before reporting done, or say why none is needed.');
  assert.equal(TEMPLATES.zh.recon, '该勾清单了：{turn}验证通过了。如果完成了 {file} 里的某一项，请把它改成 `- [x]`。Slate 只读，不会替你改。');
  for (const L of ['zh', 'en']) {
    for (const kind of REMIND_KINDS) assert.ok(TEMPLATES[L][kind].startsWith(`${KIND_NAMES[L][kind]}${L === 'zh' ? '：' : ': '}`), `${L} ${kind}`);
  }
  assert.equal(TEMPLATES.zh.failing, '测试未通过：`{runner}` {time} 失败（exit {code}），之后没有再通过。请先看失败原因，修好后重跑；如果这次失败在预期之内，请直接说明。');
  assert.equal(TEMPLATES.en.failing, 'Tests not passing: `{runner}` failed at {time} (exit {code}) and has not passed since. Read the failure, fix it and rerun; if the failure is expected, say so.');
  assert.equal(KIND_NAMES.en.failing, 'Tests not passing');
  assert.deepEqual(KIND_NAMES.zh, { failing: '测试未通过', stale: '改后没重测', gap: '没跑测试', loop: '反复重试', conflict: '多个会话改同一文件', regress: '测试又失败', relay: '该写交接了', recon: '该勾清单了' });
  assert.deepEqual(Object.keys(TEMPLATES.zh).sort(), [...REMIND_KINDS].sort());
  assert.deepEqual(Object.keys(TEMPLATES.en).sort(), [...REMIND_KINDS].sort());
  assert.equal(DECLARATION.zh, '【Slate 自动提醒，不是用户发的】');
  assert.equal(DECLARATION.en, '[Slate auto-reminder, not from the user]');
});

test('「这一轮」 at the end-of-turn gate, 「上一轮」 when delivered with a later turn (user 2026-12-03)', () => {
  const files = ['src/a.js'];
  assert.match(renderReminder('gap', { files, turn: 'this' }, 'zh'), /没跑测试：这一轮改了 src\/a\.js/);
  assert.match(renderReminder('gap', { files }, 'zh'), /没跑测试：上一轮改了 src\/a\.js/, 'default: a later turn');
  assert.match(renderReminder('recon', { file: 'PROGRESS.md', turn: 'this' }, 'zh'), /该勾清单了：这一轮验证通过了/);
  assert.match(renderReminder('recon', { file: 'PROGRESS.md', turn: 'last' }, 'zh'), /该勾清单了：上一轮验证通过了/);
  assert.match(renderReminder('gap', { files, turn: 'this' }, 'en'), /src\/a\.js changed this turn/);
  assert.match(renderReminder('recon', { file: 'PROGRESS.md', turn: 'last' }, 'en'), /checks passed last turn\./);
  // Only gap and recon speak of a turn; no other template has a fixed "this turn".
  for (const L of ['zh', 'en']) {
    for (const kind of REMIND_KINDS) {
      const t = TEMPLATES[L][kind];
      assert.equal(/这一轮|上一轮|this turn|last turn/.test(t), false, `${L} ${kind} has no fixed turn word`);
      assert.equal(t.includes('{turn}'), kind === 'gap' || kind === 'recon', `${L} ${kind}`);
    }
  }
});

test('gap afterCheck (user 2026-12-05): "after the last check" body and summary, same head; other kinds ignore it', async () => {
  const files = ['templates/c.json'];
  assert.equal(renderReminder('gap', { files, turn: 'last', afterCheck: true }, 'zh').split('\n')[1], '没跑测试：上一轮最后一次验证之后又改了 templates/c.json，之后没有再跑测试或构建。报告完成前请先跑相关验证；确实不需要的话请说明原因。');
  assert.equal(renderReminder('gap', { files, turn: 'last', afterCheck: true }, 'en').split('\n')[1], 'No tests run: templates/c.json changed last turn after the last check, and nothing was tested or built since. Run the relevant check before reporting done, or say why none is needed.');
  assert.equal(renderSummary('gap', { files, afterCheck: true }, 'zh'), '最后一次验证之后又改了 templates/c.json');
  assert.equal(renderSummary('gap', { files, afterCheck: true }, 'en'), 'Changed templates/c.json after the last check');
  assert.equal(renderReminder('stale', { cmd: 'npm test', files, afterCheck: true }, 'en'), renderReminder('stale', { cmd: 'npm test', files }, 'en'));
  const { AFTER_CHECK_TEMPLATES } = await import('../src/remind/text.js');
  for (const L of ['zh', 'en']) assert.ok(AFTER_CHECK_TEMPLATES[L].gap.startsWith(`${KIND_NAMES[L].gap}${L === 'zh' ? '：' : ': '}`));
  const { sbSummaryParse, sbSubjectParts } = await import('../src/ui/model.js');
  for (const summary of ['最后一次验证之后又改了 templates/c.json', 'Changed templates/c.json after the last check']) {
    assert.equal(sbSummaryParse({ kind: 'gap', summary })?.values.files, 'templates/c.json', summary);
    assert.equal(sbSubjectParts({ kind: 'gap', summary })[0].text, 'c.json');
  }
});

test('file lists: at most 3 shown, the rest as "等 N 个文件" / "and N more"', () => {
  const files = ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'];
  assert.match(renderReminder('gap', { files }, 'zh'), /a\.js、b\.js、c\.js 等 5 个文件/);
  assert.match(renderReminder('gap', { files }, 'en'), /a\.js, b\.js, c\.js and 2 more/);
});

test('notice shape (P21): role user, source.kind dsh-slate, form notice, one-line summary; frozen', () => {
  const n = buildNotice({ kind: 'stale', text: 'x', lang: 'zh' });
  assert.equal(n.role, 'user');
  assert.deepEqual(n.source, { kind: 'dsh-slate', form: 'notice', summary: `Slate · ${KIND_NAMES.zh.stale}` });
  assert.deepEqual(n.content, [{ type: 'text', text: 'x' }]);
  assert.equal(typeof n.id, 'string');
  assert.ok(Object.isFrozen(n) && Object.isFrozen(n.source) && Object.isFrozen(n.content));
  assert.equal(buildNotice({ kind: 'gap', text: 'y', lang: 'en' }).source.summary, 'Slate · No tests run');
  assert.equal(noticeOwner(n), 'slate');
  assert.equal(noticeOwner({ source: { kind: 'strata', form: 'notice' } }), 'other');
  assert.equal(noticeOwner({ source: { kind: 'user' } }), null);
});

test('language follows the latest user message: any CJK → zh, else en (§2.11.7)', () => {
  assert.equal(detectLang('修一下 cart'), 'zh');
  assert.equal(detectLang('fix the cart'), 'en');
  assert.equal(detectLang(''), 'en');
  assert.equal(responseText('escalated', 'zh', 2), '提醒 2 次没回应 → 转给你了');
  assert.equal(responseText('rerun-pass', 'zh'), '已重跑，通过 ✓');
  assert.equal(responseText('check-pass', 'zh'), '已补跑，通过 ✓');
  assert.equal(responseText('fixed', 'zh'), '已修复，通过 ✓');
  assert.equal(responseText('stopped', 'zh'), '已停手');
  assert.equal(responseText('handoff', 'zh'), '已写交接 ✓');
  assert.equal(responseText('ticked', 'zh'), '已勾选 ✓');
});

test('a throwing or odd Strata counter falls back to ceil(chars / 3)', () => {
  assert.equal(tokenCounter(() => { throw new Error('x'); })('abcdef'), 2);
  assert.equal(tokenCounter(() => NaN)('abcdefg'), 3);
  assert.equal(tokenCounter(null)('abc'), 1);
  assert.equal(tokenCounter(() => 7)('whatever'), 7);
});

test('client dictionaries carry the same kind names and result texts as the Host (remind.kind.* / remind.response.<code>)', async () => {
  const zh = (await import('../src/i18n/zh.js')).default;
  const en = (await import('../src/i18n/en.js')).default;
  for (const [lang, dict] of [['zh', zh], ['en', en]]) {
    for (const [code, text] of Object.entries(RESPONSE_TEXTS[lang])) assert.equal(dict[`remind.response.${code}`], text, `${lang} ${code}`);
    for (const [kind, name] of Object.entries(KIND_NAMES[lang])) assert.equal(dict[`remind.kind.${kind}`], name, `${lang} ${kind}`);
    for (const d of ['queued', 'delivered', 'board', 'sent', 'spawned', 'expired']) assert.ok(dict[`remind.delivery.${d}`], `${lang} delivery ${d}`);
  }
});
