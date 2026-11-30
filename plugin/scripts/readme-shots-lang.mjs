// README screenshot language gate (run by scripts/verify.mjs).
// - English READMEs show only `-en-` screenshots, Chinese READMEs only `-zh-` ones.
// - The two READMEs of a pair show the same scenes in the same order (the file names match
//   once the language tag is swapped), so count, order and light / dark stay aligned.
// - Every file in assets/screenshots/ carries a language tag, exists when referenced, and is
//   referenced by a README or screenshots.json (no orphans); the two screenshots.json agree.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SHOT = /!\[[^\]]*\]\(([^)\s]*assets\/screenshots\/[^)\s]+)\)/g;

/** Screenshot paths referenced by a README, in order. */
export function readmeShots(text) {
  return [...String(text).matchAll(SHOT)].map((m) => m[1]);
}

/** Problems for one README pair: `{ en: text, zh: text }` → list of messages (empty = pass). */
export function checkPair(name, en, zh) {
  const out = [];
  const enShots = readmeShots(en);
  const zhShots = readmeShots(zh);
  if (!enShots.length) out.push(`${name}: the English README shows no screenshots`);
  for (const p of enShots) if (!p.includes('-en-')) out.push(`${name} (English): ${p} is not an -en- screenshot`);
  for (const p of zhShots) if (!p.includes('-zh-')) out.push(`${name} (Chinese): ${p} is not a -zh- screenshot`);
  const swapped = zhShots.map((p) => p.replace('-zh-', '-en-'));
  if (JSON.stringify(swapped) !== JSON.stringify(enShots)) {
    out.push(`${name}: the two languages show different screenshots\n  en: ${enShots.join(', ')}\n  zh: ${zhShots.join(', ')}`);
  }
  return out;
}

/** Full check from the plugin root (the repository root is its parent). */
export function checkReadmeShots(pluginRoot) {
  const repoRoot = join(pluginRoot, '..');
  const read = (p) => readFileSync(p, 'utf8');
  const out = [];
  const pairs = [
    ['repository README', repoRoot, join(repoRoot, 'README.md'), join(repoRoot, 'README.zh-CN.md')],
    ['plugin README', pluginRoot, join(pluginRoot, 'README.md'), join(pluginRoot, 'README.zh-CN.md')],
  ];
  const used = new Set();
  for (const [name, base, enPath, zhPath] of pairs) {
    const en = read(enPath);
    const zh = read(zhPath);
    out.push(...checkPair(name, en, zh));
    for (const p of [...readmeShots(en), ...readmeShots(zh)]) {
      const abs = join(base, p);
      if (!existsSync(abs)) out.push(`${name}: ${p} does not exist`);
      used.add(abs);
    }
  }
  const manifests = [
    [join(repoRoot, 'screenshots.json'), repoRoot],
    [join(pluginRoot, 'screenshots.json'), pluginRoot],
  ];
  const listed = [];
  for (const [file, base] of manifests) {
    const shots = JSON.parse(read(file)).screenshots.map((s) => s.path);
    listed.push(shots.map((p) => join(base, p)));
    for (const p of shots) {
      if (!existsSync(join(base, p))) out.push(`${file}: ${p} does not exist`);
      used.add(join(base, p));
    }
  }
  if (JSON.stringify(listed[0]) !== JSON.stringify(listed[1])) out.push('screenshots.json at the repository root and in plugin/ list different images');
  const dir = join(pluginRoot, 'assets', 'screenshots');
  for (const f of readdirSync(dir)) {
    if (!/-(?:zh|en)-/.test(f)) out.push(`assets/screenshots/${f}: file name has no -zh- / -en- tag`);
    if (!used.has(join(dir, f))) out.push(`assets/screenshots/${f}: not used by any README or screenshots.json`);
  }
  return out;
}
