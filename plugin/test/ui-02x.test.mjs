// DSH-Slate 0.2.x UI, Settings Page & Bilingual Dictionary tests (FR-33, FR-36, FR-38, AC-45, AC-50).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { en, zh } from '../src/i18n/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function extractPlaceholders(template) {
  return [...new Set(Array.from(String(template).matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]))].sort();
}

test('0.2.x i18n keys exist in both zh and en with exact placeholder parity', () => {
  const required = [
    'project.mode.general',
    'project.mode.code',
    'project.mode.switchToGeneral',
    'project.mode.switchToCode',
    'project.mode.resetAuto',
    'project.rules.undo',
    'project.rules.restore',
    'settings.learn.title',
    'settings.learn.hint',
    'settings.learn.enabled',
    'settings.learn.model',
    'settings.learn.modelDefault',
    'settings.learn.modelNone',
    'settings.learn.frequency',
    'settings.learn.freq.daily',
    'settings.learn.freq.3days',
    'settings.learn.freq.weekly',
    'settings.learn.freq.manual',
    'settings.learn.caps',
    'settings.learn.lastRun',
    'settings.learn.neverRun',
    'settings.learn.monthUsed',
    'settings.learn.runNow',
    'settings.learn.running',
    'settings.learn.disableApplied',
    'settings.learn.learnedHeader',
    'settings.learn.summary',
    'settings.learn.bugs',
    'settings.learn.copyBugs',
    'settings.learn.copied',
    'settings.learn.mem0Note',
    'settings.learn.empty',
  ];
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of required) {
    assert.equal(typeof zh[key], 'string', `missing zh['${key}']`);
    assert.equal(typeof en[key], 'string', `missing en['${key}']`);
    assert.ok(zh[key].trim().length > 0, `empty zh['${key}']`);
    assert.ok(en[key].trim().length > 0, `empty en['${key}']`);
    assert.deepEqual(extractPlaceholders(zh[key]), extractPlaceholders(en[key]), `placeholder mismatch on ${key}`);
  }
});

test('client.js exposes all 12 new 0.2.x RPC helpers', async () => {
  const clientSrc = await readFile(join(root, 'src', 'client.js'), 'utf8');
  const endpoints = [
    'setProjectMode',
    'reportWrongReminder',
    'getQuickRules',
    'applyQuickRule',
    'getRules',
    'revokeRule',
    'restoreRule',
    'revertRules',
    'acceptSuggestion',
    'dismissSuggestion',
    'learnNow',
    'getLearnState',
  ];
  for (const ep of endpoints) {
    assert.ok(clientSrc.includes(`${ep}:`), `client.js missing helper ${ep}`);
    assert.ok(clientSrc.includes(`'${ep}'`), `client.js missing RPC endpoint '${ep}'`);
  }
});

test('Static gates X4, X5, X6, X7, X11 and M5 pass across all T-E UI files', async () => {
  const uiFiles = [
    'src/i18n/zh.js',
    'src/i18n/en.js',
    'src/client.js',
    'src/settings-page.js',
    'src/styles.css',
  ];
  const sources = await Promise.all(uiFiles.map(async (rel) => [rel, await readFile(join(root, rel), 'utf8')]));
  const failures = [];

  // ---- X4: banned words + 6-key token allowlist ----
  const X4_TOKEN_ALLOWED = new Set([
    'settings.refreshHint',
    'settings.wake.warn',
    'settings.learn.caps',
    'settings.learn.lastRun',
    'settings.learn.monthUsed',
    'settings.learn.hint',
    'overlay.initModal.estimatedChars',
  ]);
  const X4_BANNED = [/0\s*Token/i, /零\s*Token/i, /\btight\b/i, /\bcritical\b/i, /紧/, /危/, /自动状态机/, /本日省/, /已省/, /倒计时/];
  for (const [lang, dict] of [['zh', zh], ['en', en]]) {
    for (const [key, value] of Object.entries(dict)) {
      for (const re of X4_BANNED) if (re.test(value)) failures.push(`X4 ${lang}:${key} matches ${re}`);
      if (/token/i.test(value) && !X4_TOKEN_ALLOWED.has(key)) failures.push(`X4 ${lang}:${key} mentions token outside allowlist`);
    }
  }

  // ---- X5 / X6 / X7 / M5 ----
  const hostVars = new Set(JSON.parse(await readFile(join(root, 'scripts', 'host-css-vars.json'), 'utf8')).names);
  const parseColor = (lit) => {
    let m = lit.match(/^#([0-9a-f]{3,8})$/i);
    if (m) {
      let hex = m[1];
      if (hex.length === 3 || hex.length === 4) hex = hex.slice(0, 3).split('').map((c) => c + c).join('');
      if (hex.length !== 6 && hex.length !== 8) return null;
      return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    }
    m = lit.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const hueOf = ([r, g, b]) => (g > r + 14 && g > b + 14 ? 'green' : b > r + 14 && b > g + 10 ? 'blue' : '');
  const ICE_BLUE = /#(?:7dd3fc|38bdf8)\b/i;
  const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi;

  for (const [rel, text] of sources) {
    if (/word-break\s*:\s*break-all/i.test(text)) failures.push(`X6 ${rel}: word-break: break-all`);
    for (const m of text.matchAll(/var\(\s*(--dsw-[a-z0-9-]+)/gi)) {
      if (!hostVars.has(m[1])) failures.push(`M5 ${rel}: unknown host CSS var ${m[1]}`);
    }
    if (rel.endsWith('.css')) {
      const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim();
        for (const lit of m[2].match(COLOR_LITERAL) || []) {
          if (ICE_BLUE.test(lit)) {
            if (!/\.slate-glyph\.is-success\b/.test(selector)) failures.push(`X5 ${rel}: ice blue outside .slate-glyph.is-success (${selector})`);
            continue;
          }
          const rgb = parseColor(lit);
          const hue = rgb ? hueOf(rgb) : '';
          if (hue) failures.push(`X5 ${rel}: ${hue} literal ${lit} in ${selector}`);
        }
        const bareSelector = selector.replace(/\[[^\]]*\]/g, '');
        if (/(?:^|[\s>+~,.#(])[\w-]*(?:progress|meter|bar-fill)/i.test(bareSelector)) {
          failures.push(`X7 ${rel}: progress-like selector ${selector}`);
        }
      }
    } else if (/\.m?js$/.test(rel)) {
      for (const m of text.matchAll(/['"`](#[0-9a-f]{6})\b/gi)) {
        const rgb = parseColor(m[1]);
        if (ICE_BLUE.test(m[1]) || (rgb && hueOf(rgb))) failures.push(`X5 ${rel}: color literal ${m[1]}`);
      }
      if (/<progress\b|createElement\(\s*['"]progress['"]|\bh\(\s*['"](?:progress|meter)['"]|progressbar|aria-valuenow/.test(text)) {
        failures.push(`X7 ${rel}: progress element or role`);
      }
    }
  }

  // ---- X11: settings-page.js & settings.* copy ----
  const page = sources.find(([rel]) => rel === 'src/settings-page.js')[1];
  if (/h\(\s*['"]img['"]|h\(\s*['"]svg['"]|SlateGlyph|ICON_(?:DARK|LIGHT)_DATA_URL/.test(page)) {
    failures.push('X11 settings-page.js: image/svg/icon in settings page');
  }
  if (/hero|gradient/i.test(page)) failures.push('X11 settings-page.js: hero or gradient');
  if (/pkg\.version|\.version\b|rightbar|Width/i.test(page)) failures.push('X11 settings-page.js: version, rightbar, or Width');

  const internalKeys = ['refreshSeconds', 'recentDoneHours', 'dockEnabled', 'dockDetails', 'offerSaveToMemory'];
  const jargon = [/状态机/, /对账/, /投影/, /快照/, /指纹/, /证据/, /\bSSE\b/, /\bRPC\b/, /snapshot/i, /reconcil/i];
  for (const [lang, dict] of [['zh', zh], ['en', en]]) {
    for (const [key, value] of Object.entries(dict)) {
      if (!key.startsWith('settings.') && !key.startsWith('dock.')) continue;
      if (internalKeys.some((k) => value.includes(k))) failures.push(`X11 ${lang}:${key} exposes internal key name`);
      if (/\b\d+\.\d+\.\d+\b|\bv\d/.test(value)) failures.push(`X11 ${lang}:${key} shows a version`);
      for (const re of jargon) if (re.test(value)) failures.push(`§4.11 ${lang}:${key} matches ${re}`);
    }
  }

  assert.deepEqual(failures, [], `Static gates failed:\n${failures.join('\n')}`);
});

test('Learn error codes have bilingual zh/en copy and settings-page filters learned rules strictly', async () => {
  const codes = ['MAX_TOKENS', 'TIMEOUT', 'BAD_JSON', 'ABORTED', 'NO_MODEL', 'NO_SERVICE', 'MONTHLY_CAP', 'TOKEN_CAP', 'LLM_FAILED', 'INSECURE_URL'];
  for (const code of codes) {
    const key = `settings.learn.err.${code}`;
    assert.equal(typeof zh[key], 'string', `missing zh key ${key}`);
    assert.equal(typeof en[key], 'string', `missing en key ${key}`);
    assert.ok(zh[key].trim().length > 0, `empty zh key ${key}`);
    assert.ok(en[key].trim().length > 0, `empty en key ${key}`);
  }
  assert.match(zh['settings.learn.err.MAX_TOKENS'], /思考|推理/);
  assert.match(en['settings.learn.err.MAX_TOKENS'], /reasoning|thinking/i);
  assert.match(zh['settings.learn.err.MAX_TOKENS'], /插件配置文件/);
  assert.match(en['settings.learn.err.MAX_TOKENS'], /plugin config file/i);
  assert.equal(zh['settings.learn.err.MAX_TOKENS'].includes('learnRunOutputCap'), false);
  assert.equal(en['settings.learn.err.MAX_TOKENS'].includes('learnRunOutputCap'), false);
  assert.ok(zh['settings.learn.runPartial'] && en['settings.learn.runPartial']);
  assert.ok(zh['settings.learn.scopeGlobal'] && en['settings.learn.scopeGlobal']);

  const pageSrc = await readFile(join(root, 'src', 'settings-page.js'), 'utf8');
  assert.ok(
    pageSrc.includes(".filter((r) => r?.source?.kind === 'learned')"),
    'settings-page.js must filter learned list to source.kind === learned',
  );
  assert.ok(
    pageSrc.includes("r.enabled !== false && r.source?.kind === 'learned'"),
    'appliedCount fallback must only count enabled learned rules',
  );
  assert.ok(
    pageSrc.includes('settingsFormatLearnError(t, res.errorCode, res.error)'),
    'runNow must format structured errorCode via settingsFormatLearnError',
  );
});
