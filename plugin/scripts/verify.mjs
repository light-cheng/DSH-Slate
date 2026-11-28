import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import zh from '../src/i18n/zh.js';
import en from '../src/i18n/en.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function extractPlaceholders(template) {
  return [...new Set(Array.from(String(template).matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]))].sort();
}

// 1. Build lib/client.js
execFileSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { stdio: 'inherit' });

// 2. Validate built client bundle syntax, release metadata, monochrome rules, i18n parity & icons
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
assert.equal(pkg.icon, './icon.png', 'package.json must declare icon');
assert.equal(pkg.private, false, 'package.json must set private: false for npm publishing');
assert.equal(pkg.license, 'MIT', 'package.json must declare MIT license');
assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.includes('dsh-plugin'), 'package.json keywords must include dsh-plugin');
assert.equal(pkg.publishConfig?.access, 'public', 'package.json publishConfig.access must be public');
assert.equal(pkg.exports?.['./locale/*.json'], './locale/*.json', 'package.json must export ./locale/*.json');

const cordisPatch = await readFile(join(root, 'cordis.patch.yml'), 'utf8');
assert.ok(cordisPatch.includes(pkg.name), `cordis.patch.yml must reference ${pkg.name}`);

for (const localeRel of ['locale/en.json', 'locale/zh.json']) {
  const loc = JSON.parse(await readFile(join(root, localeRel), 'utf8'));
  assert.ok(typeof loc?.meta?.title === 'string' && loc.meta.title.trim(), `${localeRel} must define meta.title`);
  assert.ok(typeof loc?.meta?.description === 'string' && loc.meta.description.trim(), `${localeRel} must define meta.description`);
  assert.ok(typeof loc?.meta?.detail === 'string' && loc.meta.detail.trim(), `${localeRel} must define meta.detail`);
  const detailText = await readFile(join(root, loc.meta.detail), 'utf8');
  assert.ok(detailText.trim().length > 0, `${loc.meta.detail} must be non-empty`);
  assert.equal(/README(?:\.zh-CN)?\.md/i.test(detailText), false, `${loc.meta.detail} must not rely on broken relative README links`);
}

// Strict i18n dictionary alignment gate (FR-15 / AC-14)
assert.ok(zh && typeof zh === 'object' && !Array.isArray(zh), 'src/i18n/zh.js must export a dictionary object');
assert.ok(en && typeof en === 'object' && !Array.isArray(en), 'src/i18n/en.js must export a dictionary object');
const zhKeys = Object.keys(zh).sort();
const enKeys = Object.keys(en).sort();
assert.ok(zhKeys.length > 0, 'src/i18n/zh.js must not be empty');
const missingInEn = zhKeys.filter((k) => !Object.prototype.hasOwnProperty.call(en, k));
const missingInZh = enKeys.filter((k) => !Object.prototype.hasOwnProperty.call(zh, k));
assert.deepEqual(missingInEn, [], `src/i18n/en.js is missing keys: ${missingInEn.join(', ')}`);
assert.deepEqual(missingInZh, [], `src/i18n/zh.js is missing keys: ${missingInZh.join(', ')}`);
for (const key of zhKeys) {
  assert.ok(typeof zh[key] === 'string' && zh[key].trim().length > 0, `zh['${key}'] must be a non-empty string`);
  assert.ok(typeof en[key] === 'string' && en[key].trim().length > 0, `en['${key}'] must be a non-empty string`);
  assert.deepEqual(
    extractPlaceholders(zh[key]),
    extractPlaceholders(en[key]),
    `i18n placeholders mismatch for key '${key}'`
  );
}

const screenshotsManifest = JSON.parse(await readFile(join(root, 'screenshots.json'), 'utf8'));
assert.ok(Array.isArray(screenshotsManifest.screenshots) && screenshotsManifest.screenshots.length > 0 && screenshotsManifest.screenshots.length <= 6, 'screenshots.json must list 1..6 screenshots');
for (const entry of screenshotsManifest.screenshots) {
  assert.ok(typeof entry.path === 'string' && entry.path.trim(), 'screenshot entry must define path');
  const shotBuf = await readFile(join(root, entry.path));
  assert.equal(shotBuf.subarray(0, 4).toString('hex'), '89504e47', `${entry.path} must be a valid PNG file`);
}

for (const rel of [
  'icon.png',
  'assets/icon-dark.png',
  'assets/icon-light.png',
  'assets/tab-icon-dark.png',
  'assets/tab-icon-light.png',
]) {
  const buf = await readFile(join(root, rel));
  assert.equal(
    buf.subarray(0, 4).toString('hex'),
    '89504e47',
    `${rel} must be a valid PNG file`
  );
}

const builtClient = await readFile(join(root, 'lib', 'client.js'), 'utf8');
assert.ok(builtClient.includes('window.__ModuleLoader__.load'), 'client bundle must use __ModuleLoader__');
assert.ok(builtClient.includes('ICON_DARK_DATA_URL'), 'client bundle must embed ICON_DARK_DATA_URL');
assert.ok(builtClient.includes('ICON_LIGHT_DATA_URL'), 'client bundle must embed ICON_LIGHT_DATA_URL');
assert.ok(builtClient.includes('SLATE_I18N'), 'client bundle must embed SLATE_I18N');
assert.ok(builtClient.includes('data:image/png;base64,'), 'client bundle must embed PNG data URLs');
new Function('window', builtClient);

const css = await readFile(join(root, 'src', 'styles.css'), 'utf8');
assert.equal(/#(?:338a65|4e745d|4176e6|5268c7|f5f1e9)/i.test(css), false, 'styles.css must not retain prototype green, blue, or paper colors');

// SPEC §4.12 static anti-regression gates. Scope: index.js, src/, lib/ (incl. the built
// client), locale/. X5, X7, X8 and the runtime halves land with M3/M4 (test:ui-stress).
async function listFiles(rel) {
  const out = [];
  for (const ent of await readdir(join(root, rel), { withFileTypes: true })) {
    const childRel = join(rel, ent.name);
    if (ent.isDirectory()) out.push(...(await listFiles(childRel)));
    else if (/\.(?:m?js|css|json)$/.test(ent.name)) out.push(childRel);
  }
  return out;
}
const gateFiles = ['index.js', ...(await listFiles('src')), ...(await listFiles('lib')), ...(await listFiles('locale'))];
const gateSources = await Promise.all(gateFiles.map(async (rel) => [rel, await readFile(join(root, rel), 'utf8')]));
const gateFailures = [];
for (const [rel, text] of gateSources) {
  // X1: retired tool names
  if (/project_progress_(?:report|get)/.test(text)) gateFailures.push(`X1 ${rel}: retired tool name`);
  // X2: tool / system-prompt registration, prompt assembly hooks, followups
  if (/tools\.register|systemPrompt|system-prompt\/assemble|agent\.followup/.test(text)) gateFailures.push(`X2 ${rel}: tools / systemPrompt / assemble / followup`);
  // X3: session/prompt only in src/dispatch.js (the built client must not contain it either)
  if (text.includes('session/prompt') && relative('.', rel) !== join('src', 'dispatch.js')) gateFailures.push(`X3 ${rel}: session/prompt outside src/dispatch.js`);
  // X6: word-break: break-all
  if (/word-break\s*:\s*break-all/i.test(text)) gateFailures.push(`X6 ${rel}: word-break: break-all`);
}
// X4 (dictionary part): banned UI words in zh/en dictionaries and locale metadata.
// M4: add the one settings-page note key that may say "Token" to X4_TOKEN_ALLOWED_KEYS.
const X4_TOKEN_ALLOWED_KEYS = new Set();
const X4_BANNED = [/0\s*Token/i, /零\s*Token/i, /\btight\b/i, /\bcritical\b/i, /紧/, /危/, /自动状态机/, /本日省/, /已省/, /倒计时/];
const x4Entries = [
  ...Object.entries(zh).map(([k, v]) => [`zh:${k}`, k, v]),
  ...Object.entries(en).map(([k, v]) => [`en:${k}`, k, v]),
];
for (const localeRel of ['locale/en.json', 'locale/zh.json']) {
  const meta = JSON.parse(await readFile(join(root, localeRel), 'utf8')).meta || {};
  for (const [k, v] of Object.entries(meta)) x4Entries.push([`${localeRel}:${k}`, `meta.${k}`, String(v)]);
}
for (const [label, key, value] of x4Entries) {
  for (const re of X4_BANNED) if (re.test(value)) gateFailures.push(`X4 ${label}: matches ${re}`);
  if (/Token/i.test(value) && !X4_TOKEN_ALLOWED_KEYS.has(key)) gateFailures.push(`X4 ${label}: mentions Token`);
}
assert.deepEqual(gateFailures, [], `SPEC §4.12 static gates failed:\n${gateFailures.join('\n')}`);

// ---- M3 block: SPEC §4.12 static gates X5 / X7 / X8 (same file scope as above).
{
  const m3Failures = [];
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
  for (const [rel, text] of gateSources) {
    const isCss = rel.endsWith('.css');
    const isBuilt = rel.startsWith(`lib${'/'}`) || rel.startsWith('lib\\');
    if (isCss) {
      // X5: parse flat / @media-nested rules; colours are checked per declaration block.
      const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim();
        for (const lit of m[2].match(COLOR_LITERAL) || []) {
          if (ICE_BLUE.test(lit)) {
            if (!/\.slate-glyph\.is-success\b/.test(selector) || selector.split(',').some((part) => !/\.slate-glyph\.is-success\b/.test(part))) {
              m3Failures.push(`X5 ${rel}: ${lit} outside .slate-glyph.is-success (${selector})`);
            }
            continue;
          }
          const rgb = parseColor(lit);
          const hue = rgb ? hueOf(rgb) : '';
          if (hue) m3Failures.push(`X5 ${rel}: ${hue} colour ${lit} in ${selector}`);
        }
        // X7: no progress / meter / bar-fill styling.
        const bareSelector = selector.replace(/\[[^\]]*\]/g, '');
        if (/(?:^|[\s>+~,.#(])[\w-]*(?:progress|meter|bar-fill)/i.test(bareSelector)) m3Failures.push(`X7 ${rel}: progress-like selector ${selector}`);
      }
    } else if (!isBuilt && /\.m?js$/.test(rel)) {
      // X5 (source JS): no ice blue and no blue / green literal outside CSS files.
      for (const m of text.matchAll(/['"`](#[0-9a-f]{6})\b/gi)) {
        const rgb = parseColor(m[1]);
        if (ICE_BLUE.test(m[1]) || (rgb && hueOf(rgb))) m3Failures.push(`X5 ${rel}: colour literal ${m[1]}`);
      }
    }
    if (/\.m?js$/.test(rel)) {
      // X7: progress elements / roles.
      if (/<progress\b|createElement\(\s*['"]progress['"]|\bh\(\s*['"](?:progress|meter)['"]|progressbar|aria-valuenow/.test(text)) {
        m3Failures.push(`X7 ${rel}: progress element or role`);
      }
      // X8: no left navigation, standalone page, message or session-header slots.
      // Slot names are matched as string literals; `session.header` as a data field is fine.
      if (/['"`](?:conversation\.message|conversation\.header|session\.header|sidebar\.left)[\w.]*['"`]|\bsidebarLeft\w*|\b(?:pages|routes|navigation)\.register\b/.test(text)) {
        m3Failures.push(`X8 ${rel}: left navigation / page / message / header slot`);
      }
    }
  }
  assert.deepEqual(m3Failures, [], `SPEC §4.12 static gates (M3: X5/X7/X8) failed:\n${m3Failures.join('\n')}`);
}

// 3. Dynamically discover and execute all unit & multi-process integration tests
const testFiles = (await readdir(join(root, 'test')))
  .filter((file) => file.endsWith('.test.mjs'))
  .sort();
assert.ok(testFiles.length > 0, 'test/ must contain at least one *.test.mjs file');

execFileSync(
  process.execPath,
  ['--test', ...testFiles.map((file) => join('test', file))],
  {
    cwd: root,
    stdio: 'inherit',
  }
);

console.log(`[dsh-slate verify] build, syntax, i18n (${zhKeys.length} keys), gates X1/X2/X3/X4-dict/X5/X6/X7/X8 over ${gateFiles.length} files, and ${testFiles.length} test suites PASSED`);
