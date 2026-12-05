#!/usr/bin/env node
/**
 * Replay recorded shell commands through two versions of the check classifier (SPEC §2.7.3
 * rules 2 and 8) and list where they disagree. Read-only: it only reads the data paths given.
 *
 *   node scripts/replay-classifier.mjs --old <src dir> --new <src dir> --out <dir> <data path>…
 *
 * `--old` / `--new`: folders holding `observer.js` and `evidence.js` (for example the current
 *   `plugin/src`, and a copy of an older one taken with `git show <rev>:plugin/src/observer.js`).
 * data paths: files or folders; every `.json` / `.jsonl` file under them is read, and every
 *   object with a string `command` (evidence items, legacy checks) or `params.cmd` (reminder
 *   log rows) is one recorded command, with its `status` / `state` when the record has one.
 * `--out`: writes `replay.json` (every command, both verdicts) and `report.md` (counts, the
 *   commands judged failing / loop / regress material, and every difference). Nothing else.
 *
 * Verdicts for a failed run: `check` (a check failure: can make failing / loop / regress),
 * `record` (kept as non-check evidence), `none` (no evidence). For a passed run: `check` / `none`.
 * The output holds raw commands: keep it out of the repository.
 */
import { readdir, readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

function parseCli(argv) {
  const opts = { paths: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--old' || a === '--new' || a === '--out') opts[a.slice(2)] = argv[++i];
    else if (a === '-h' || a === '--help') opts.help = true;
    else opts.paths.push(a);
  }
  return opts;
}

async function* walk(path) {
  const s = await stat(path);
  if (s.isFile()) {
    yield path;
    return;
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const p = join(path, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else if (entry.isFile()) yield p;
  }
}

function collect(value, out, file) {
  if (Array.isArray(value)) {
    for (const v of value) collect(v, out, file);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const cmd = typeof value.command === 'string' ? value.command : typeof value.params?.cmd === 'string' ? value.params.cmd : '';
  if (cmd.trim()) {
    // `status` (evidence items) or `state` (legacy checks)
    const raw = value.status ?? value.state;
    const status = raw === 'passed' || raw === 'failed' ? raw : '';
    out.push({ command: cmd, status, file });
  }
  for (const v of Object.values(value)) if (v && typeof v === 'object') collect(v, out, file);
}

async function readRecords(paths) {
  const records = [];
  for (const root of paths) {
    for await (const file of walk(resolve(root))) {
      const ext = extname(file);
      if (ext !== '.json' && ext !== '.jsonl') continue;
      const text = await readFile(file, 'utf8');
      const docs = ext === '.jsonl' ? text.split('\n').filter((l) => l.trim()) : [text];
      for (const doc of docs) {
        try {
          collect(JSON.parse(doc), records, file);
        } catch {
          // not JSON: skip
        }
      }
    }
  }
  return records;
}

async function loadClassifier(dir) {
  const base = pathToFileURL(resolve(dir) + '/').href;
  const obs = await import(new URL('observer.js', base).href);
  const ev = await import(new URL('evidence.js', base).href);
  const sigOf = obs.runnerSigOf || ((c) => ev.runnerSignature(ev.normalizeCommandLoose(c)));
  const counts = obs.countsAsCheck || ((e) => Boolean(e?.interesting));
  return (command, status) => {
    const v = obs.classifyExecution(command, { status });
    const isCheck = v ? counts({ ...v, status }) : false;
    const verdict = !v ? 'none' : isCheck ? 'check' : 'record';
    return { verdict, tier: v?.tier || (isCheck ? 'A' : ''), sig: sigOf(command) };
  };
}

const oneLine = (s, n = 160) => {
  const t = String(s).replace(/\s*\n\s*/g, ' ⏎ ');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

async function main() {
  const opts = parseCli(process.argv.slice(2));
  if (opts.help || !opts.old || !opts.new || !opts.out || !opts.paths.length) {
    console.error('usage: replay-classifier.mjs --old <src dir> --new <src dir> --out <dir> <data path>…');
    process.exit(opts.help ? 0 : 2);
  }
  const [oldC, newC] = [await loadClassifier(opts.old), await loadClassifier(opts.new)];
  const records = await readRecords(opts.paths);

  const seen = new Map();
  for (const r of records) {
    const statuses = r.status ? [r.status] : ['failed', 'passed'];
    for (const status of statuses) {
      const key = `${status}\u0000${r.command}`;
      if (seen.has(key)) {
        seen.get(key).occurrences += 1;
        continue;
      }
      seen.set(key, { command: r.command, status, statusKnown: Boolean(r.status), occurrences: 1, old: oldC(r.command, status), new: newC(r.command, status) });
    }
  }
  const rows = [...seen.values()];
  const tally = (side) => {
    const t = {};
    for (const r of rows) t[`${r.status}:${r[side].verdict}`] = (t[`${r.status}:${r[side].verdict}`] || 0) + 1;
    return t;
  };
  const diffs = rows.filter((r) => r.old.verdict !== r.new.verdict || r.old.sig !== r.new.sig);
  const failingNew = rows.filter((r) => r.status === 'failed' && r.new.verdict === 'check');
  const failingOld = rows.filter((r) => r.status === 'failed' && r.old.verdict === 'check');

  await mkdir(opts.out, { recursive: true });
  await writeFile(join(opts.out, 'replay.json'), `${JSON.stringify({ records: records.length, commands: rows.length, rows }, null, 2)}\n`);

  const md = [];
  md.push('# Classifier replay', '');
  md.push(`- recorded commands read: ${records.length} (unique command × status: ${rows.length}; status unknown → both evaluated)`);
  md.push(`- old: ${JSON.stringify(tally('old'))}`);
  md.push(`- new: ${JSON.stringify(tally('new'))}`);
  md.push(`- differences (verdict or runner signature): ${diffs.length}`, '');
  const table = (list, title) => {
    md.push(`## ${title} (${list.length})`, '', '| status | old | new | old sig | new sig | command |', '|---|---|---|---|---|---|');
    for (const r of list) {
      md.push(`| ${r.status}${r.statusKnown ? '' : '?'} | ${r.old.verdict}${r.old.tier ? `/${r.old.tier}` : ''} | ${r.new.verdict}${r.new.tier ? `/${r.new.tier}` : ''} | \`${r.old.sig}\` | \`${r.new.sig}\` | \`${oneLine(r.command).replace(/\|/g, '\\|').replace(/`/g, "'")}\` |`);
    }
    md.push('');
  };
  table(failingNew, 'New: failed runs that count as check failures (failing / loop / regress material)');
  table(failingOld, 'Old: failed runs that counted as check failures');
  table(diffs, 'Differences');
  await writeFile(join(opts.out, 'report.md'), `${md.join('\n')}\n`);

  console.log(`replay: ${records.length} records, ${rows.length} unique, ${diffs.length} differences → ${opts.out}`);
  console.log(`old ${JSON.stringify(tally('old'))}`);
  console.log(`new ${JSON.stringify(tally('new'))}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
