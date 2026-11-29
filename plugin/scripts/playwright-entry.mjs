// Loads Playwright for the browser checks. PLAYWRIGHT_ENTRY may point at a Playwright
// entry file (for example an npx cache copy); otherwise the `playwright` package is
// imported normally. No machine-specific path is kept in the repository.
import { pathToFileURL } from 'node:url';

export async function loadPlaywright() {
  const entry = process.env.PLAYWRIGHT_ENTRY;
  if (entry) return import(pathToFileURL(entry).href);
  try {
    return await import('playwright');
  } catch (error) {
    throw new Error(
      'Playwright not found. Install it (npm i -D playwright, then npx playwright install chromium) ' +
        'or set PLAYWRIGHT_ENTRY to the path of playwright/index.mjs.',
      { cause: error }
    );
  }
}
