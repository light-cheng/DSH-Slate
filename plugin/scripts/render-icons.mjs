// Renders the S1 icon assets (SPEC §4.10) from their SVG sources with headless
// Chromium: icon.png (256), assets/icon-{light,dark}.png (512) from icon.svg, and
// assets/tab-icon-{light,dark}.png (48) from the 18px monochrome glyph.
// Dev-only (not part of `npm run build`); re-run after changing the geometry.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLAYWRIGHT_ENTRY = process.env.PLAYWRIGHT_ENTRY || '/Users/light/.npm/_npx/41b79885fbdb2a18/node_modules/playwright/index.mjs';
const executablePath = [
  join(homedir(), 'Library', 'Caches', 'ms-playwright', 'chromium_headless_shell-1234', 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => existsSync(p));

// Same geometry as SlateGlyph in src/dock.js.
const GLYPH = (ink) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="${ink}">
  <rect x="5" y="7" width="22" height="3.2" rx="1.6" opacity="0.34"/>
  <rect x="5" y="14.4" width="14" height="3.2" rx="1.6" opacity="0.72"/>
  <circle cx="24.5" cy="16" r="2.4"/>
  <rect x="5" y="21.8" width="18" height="3.2" rx="1.6"/>
</svg>`;

const card = await readFile(join(root, 'icon.svg'), 'utf8');
const jobs = [
  ['icon.png', card, 256],
  ['assets/icon-light.png', card, 512],
  ['assets/icon-dark.png', card, 512],
  // Tab icons: dark ink on the light theme, light ink on the dark theme (host label-primary tones).
  ['assets/tab-icon-light.png', GLYPH('#1f2328'), 48],
  ['assets/tab-icon-dark.png', GLYPH('#e6edf3'), 48],
];

const { chromium } = await import(pathToFileURL(PLAYWRIGHT_ENTRY).href);
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [rel, svg, size] of jobs) {
    await page.setViewportSize({ width: size, height: size });
    const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
    const buf = await page.locator('svg').screenshot({ omitBackground: true });
    await writeFile(join(root, rel), buf);
    console.log(`[render-icons] ${rel} ${size}x${size} (${buf.length} bytes)`);
  }
} finally {
  await browser.close();
}
