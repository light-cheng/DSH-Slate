import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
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
assert.ok(builtClient.includes('SLATE_EXPORT'), 'client bundle must embed SLATE_EXPORT');
assert.ok(builtClient.includes('data:image/png;base64,'), 'client bundle must embed PNG data URLs');
new Function('window', builtClient);

const css = await readFile(join(root, 'src', 'styles.css'), 'utf8');
assert.equal(/#(?:338a65|4e745d|4176e6|5268c7|f5f1e9)/i.test(css), false, 'styles.css must not retain prototype green, blue, or paper colors');
assert.equal(/word-break\s*:\s*break-all/i.test(css), false, 'styles.css must not use word-break: break-all (use overflow-wrap: break-word; word-break: normal)');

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

console.log(`[dsh-slate verify] build, syntax, i18n (${zhKeys.length} keys), monochrome check, and ${testFiles.length} test suites PASSED`);
