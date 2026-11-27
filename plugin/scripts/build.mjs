import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zh from '../src/i18n/zh.js';
import en from '../src/i18n/en.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const css = await readFile(join(root, 'src', 'styles.css'), 'utf8');
const body = await readFile(join(root, 'src', 'client.js'), 'utf8');
const i18nIndexSource = await readFile(join(root, 'src', 'i18n', 'index.js'), 'utf8');
const exportSource = await readFile(join(root, 'src', 'export.js'), 'utf8');
const iconDarkDataUrl = `data:image/png;base64,${(await readFile(join(root, 'assets', 'tab-icon-dark.png'))).toString('base64')}`;
const iconLightDataUrl = `data:image/png;base64,${(await readFile(join(root, 'assets', 'tab-icon-light.png'))).toString('base64')}`;

function stripEsmModuleSyntax(source) {
  return source
    .replace(/^\s*import\s+[^;]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .replace(/^\s*export\s+(?=(?:const|let|var|function)\b)/gm, '')
    .trim();
}

function indentBlock(text, spaces = 6) {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line ? `${pad}${line}` : ''))
    .join('\n');
}

const i18nHelperBlock = [
  '    const SLATE_I18N = (() => {',
  `      const zh = ${JSON.stringify(zh)};`,
  `      const en = ${JSON.stringify(en)};`,
  indentBlock(stripEsmModuleSyntax(i18nIndexSource), 6),
  '      return { zh, en, DICTIONARIES, normalizeLocale, detectLocale, createTranslator };',
  '    })();',
].join('\n');

const exportHelperBlock = [
  '    const SLATE_EXPORT = (() => {',
  '      const { createTranslator, normalizeLocale } = SLATE_I18N;',
  indentBlock(stripEsmModuleSyntax(exportSource), 6),
  '      return { formatDeliveryMarkdown };',
  '    })();',
].join('\n');

const artifact = [
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(pkg.name)},`,
  '  factory: (require) => {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  `    const STYLE_CSS = ${JSON.stringify(css)};`,
  `    const ICON_DARK_DATA_URL = ${JSON.stringify(iconDarkDataUrl)};`,
  `    const ICON_LIGHT_DATA_URL = ${JSON.stringify(iconLightDataUrl)};`,
  i18nHelperBlock,
  exportHelperBlock,
  body.replace(/\n$/, ''),
  '    return module.exports;',
  '  }',
  '});',
  '',
].join('\n');

await mkdir(join(root, 'lib'), { recursive: true });
await writeFile(join(root, 'lib', 'client.js'), artifact, 'utf8');
console.log(`[dsh-slate build] wrote lib/client.js (${artifact.length} bytes)`);
