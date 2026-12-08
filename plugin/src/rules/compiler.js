/**
 * 6-layer rule merger, fast in-memory compiler, synchronous query engine,
 * and deterministic quick-rule draft generator (SPEC 0.2.x FR-35, FR-36, AC-43..45).
 *
 * Layer merge order (latter overrides former):
 *   0. builtin          (optional passed-in builtin rules, plus pass-through fallback)
 *   1. global.learned   (skipped when `disableLearned()` is true)
 *   2. global.user
 *   3. project.learned  (skipped when `disableLearned()` is true)
 *   4. project.repo     (read-only `<root>/.dsh/slate-rules.json`)
 *   5. project.user
 *
 * Zero dynamic regular expressions (X24). Compiled lookup tables keep 500-rule queries < 0.5 ms.
 */

import { stripHeredocBodies } from '../evidence.js';
import { scanShellSegments, tokenizeSegment } from '../shell-command.js';
import {
  compileGlob,
  isOverbroadPathGlob,
  normalizeRelPath,
  parseGlobBranches,
  userRuleId,
  validateRule,
} from './schema.js';

const LAYER_BUILTIN = 0;
const LAYER_GLOBAL_LEARNED = 1;
const LAYER_GLOBAL_USER = 2;
const LAYER_PROJECT_LEARNED = 3;
const LAYER_PROJECT_REPO = 4;
const LAYER_PROJECT_USER = 5;

const CODE_REMIND_KINDS = new Set(['stale', 'gap', 'failing', 'regress']);

const SCRIPT_RUNNERS = new Set([
  'node',
  'python',
  'python3',
  'py',
  'bash',
  'sh',
  'zsh',
  'dash',
  'ash',
  'ksh',
  'pwsh',
  'powershell',
  'deno',
  'bun',
  'tsx',
  'ts-node',
  'ruby',
  'php',
  'perl',
]);

const JS_PM_EXES = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const JS_PM_VALUE_FLAGS = new Set([
  '-C',
  '--cwd',
  '--prefix',
  '--filter',
  '-F',
  '--workspace',
  '-w',
  '--dir',
  '--loglevel',
]);
const TASK_RUNNER_EXES = new Set(['make', 'gmake', 'nmake', 'just', 'task', 'composer', 'rake']);
const TASK_VALUE_FLAGS = new Set(['-C', '-f', '-j', '-I', '-o', '-W', '--directory', '--file', '-d', '--working-dir']);

function normalizeExeName(rawToken) {
  const normalized = String(rawToken || '').replaceAll('\\', '/');
  const slash = normalized.lastIndexOf('/');
  const base = (slash >= 0 ? normalized.slice(slash + 1) : normalized).toLowerCase();
  for (const suffix of ['.exe', '.cmd', '.bat', '.ps1']) {
    if (base.endsWith(suffix)) return base.slice(0, -suffix.length);
  }
  return base;
}

function isEnvAssign(tok) {
  const eq = tok.indexOf('=');
  if (eq <= 0) return false;
  const c0 = tok.charCodeAt(0);
  const firstOk = (c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122) || c0 === 95;
  if (!firstOk) return false;
  for (let i = 1; i < eq; i++) {
    const c = tok.charCodeAt(i);
    const ok = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
    if (!ok) return false;
  }
  return true;
}

function unwrapCommandTokens(tokens) {
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (!tok || isEnvAssign(tok)) {
      idx += 1;
      continue;
    }
    const exe = normalizeExeName(tok);
    if (exe === 'env') {
      idx += 1;
      while (idx < tokens.length) {
        const arg = tokens[idx];
        if (isEnvAssign(arg) || arg === '-i' || arg === '-0' || arg === '--') {
          idx += 1;
          continue;
        }
        if (arg === '-u' || arg === '-C' || arg === '-S') {
          idx += 2;
          continue;
        }
        if (arg.startsWith('-')) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }
    if (exe === 'cross-env') {
      idx += 1;
      while (idx < tokens.length && isEnvAssign(tokens[idx])) idx += 1;
      continue;
    }
    if (exe === 'timeout') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        const flag = tokens[idx];
        idx += flag === '-k' || flag === '-s' ? 2 : 1;
      }
      if (idx < tokens.length) idx += 1;
      continue;
    }
    if (exe === 'nice') {
      idx += 1;
      if (tokens[idx] === '-n') idx += 2;
      continue;
    }
    if (exe === 'time' || exe === 'nohup' || exe === 'command' || exe === 'exec' || exe === 'sudo') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) idx += 1;
      continue;
    }
    if (exe === 'npx' || exe === 'pnpx' || exe === 'bunx') {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        const flag = tokens[idx];
        idx += flag === '-p' || flag === '--package' ? 2 : 1;
      }
      continue;
    }
    if (
      (exe === 'uv' || exe === 'poetry' || exe === 'pipenv' || exe === 'pdm' || exe === 'hatch' || exe === 'rye') &&
      tokens[idx + 1] === 'run'
    ) {
      idx += 2;
      while (idx < tokens.length && tokens[idx].startsWith('-')) {
        const flag = tokens[idx];
        idx += flag === '--with' || flag === '--group' || flag === '--python' || flag === '-p' ? 2 : 1;
      }
      continue;
    }
    if (exe === 'bundle' && tokens[idx + 1] === 'exec') {
      idx += 2;
      continue;
    }
    if ((exe === 'npm' || exe === 'pnpm' || exe === 'yarn') && (tokens[idx + 1] === 'exec' || tokens[idx + 1] === 'dlx')) {
      idx += 2;
      while (idx < tokens.length && (tokens[idx].startsWith('-') || tokens[idx] === '--')) idx += 1;
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

function collectPositionalArgs(args, flagsWithValue) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      out.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('-')) {
      if (flagsWithValue.has(arg)) i += 1;
      continue;
    }
    out.push(arg);
  }
  return out;
}

function hasShellMetachars(cmd) {
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (
      ch === '|' ||
      ch === '&' ||
      ch === ';' ||
      ch === '\n' ||
      ch === '\r' ||
      ch === '<' ||
      ch === '`' ||
      ch === '(' ||
      ch === '{'
    ) {
      return true;
    }
  }
  return false;
}

function splitSegmentsFast(command) {
  const trimmed = String(command || '').trim();
  if (!trimmed) return [];
  if (!hasShellMetachars(trimmed)) return [trimmed];
  return Array.from(scanShellSegments(stripHeredocBodies(trimmed)), ({ text }) => text);
}

function extractSegmentFeatures(segment) {
  const rawTokens = tokenizeSegment(segment);
  const tokens = unwrapCommandTokens(rawTokens);
  if (tokens.length === 0) return null;

  const rawExe = tokens[0];
  const exe = normalizeExeName(rawExe);
  const args = tokens.slice(1);

  let script = '';
  if (JS_PM_EXES.has(exe)) {
    const pos = collectPositionalArgs(args, JS_PM_VALUE_FLAGS);
    const sub = (pos[0] || '').toLowerCase();
    if ((sub === 'run' || sub === 'run-script') && pos[1]) {
      script = pos[1].toLowerCase();
    } else if (sub) {
      script = sub;
    }
  } else if (exe === 'deno') {
    const pos = collectPositionalArgs(args, new Set());
    if ((pos[0] || '').toLowerCase() === 'task' && pos[1]) {
      script = pos[1].toLowerCase();
    }
  } else if (TASK_RUNNER_EXES.has(exe)) {
    const pos = collectPositionalArgs(args, TASK_VALUE_FLAGS).filter((t) => !isEnvAssign(t));
    if (pos[0]) script = pos[0].toLowerCase();
  }

  const paths = [];
  if (rawExe.includes('/') || rawExe.includes('\\')) {
    const norm = normalizeRelPath(rawExe);
    if (norm) paths.push(norm);
  }
  for (let i = 0; i < args.length && paths.length < 8; i++) {
    const arg = args[i];
    if (!arg || arg.startsWith('-')) continue;
    const norm = normalizeRelPath(arg);
    if (norm) paths.push(norm);
  }

  return { rawExe, exe, args, script, paths };
}

function isSimpleExtSegment(seg) {
  if (!seg.startsWith('*.') || seg.length <= 2) return null;
  const ext = seg.slice(1); // includes leading dot
  for (let i = 1; i < ext.length; i++) {
    const ch = ext[i];
    if (ch === '*' || ch === '?' || ch === '.') return null;
  }
  return ext.toLowerCase();
}

function hasWildcardChars(seg) {
  return seg.includes('*') || seg.includes('?');
}

function globLiteralScore(pattern) {
  let score = 0;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch !== '*' && ch !== '?' && ch !== '/' && ch !== '{' && ch !== '}' && ch !== ',') {
      score += 1;
    }
  }
  return score;
}

function addToMapList(map, key, item) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(item);
}

/**
 * Build an O(1)-bucketed lookup index over rules containing glob arrays.
 */
function buildGlobIndex(entries) {
  const byExt = new Map();
  const byTopDir = new Map();
  const byBasename = new Map();
  const general = [];

  for (const entry of entries) {
    for (const { pattern, fn } of entry.globs) {
      const branches = parseGlobBranches(pattern);
      const spec = globLiteralScore(pattern);
      const record = { entry, fn, specificity: spec };

      // Classify each branch into the narrowest O(1) bucket.
      const seenBuckets = new Set();
      for (const segs of branches) {
        const last = segs[segs.length - 1];
        const ext = (segs.length === 1 || (segs.length === 2 && segs[0] === '**')) ? isSimpleExtSegment(last) : null;
        if (ext) {
          const bk = `ext:${ext}`;
          if (!seenBuckets.has(bk)) {
            seenBuckets.add(bk);
            addToMapList(byExt, ext, record);
          }
          continue;
        }
        if (segs.length >= 2 && !hasWildcardChars(segs[0]) && segs[0] !== '**') {
          const bk = `dir:${segs[0]}`;
          if (!seenBuckets.has(bk)) {
            seenBuckets.add(bk);
            addToMapList(byTopDir, segs[0], record);
          }
          continue;
        }
        if ((segs.length === 1 || (segs.length === 2 && segs[0] === '**')) && !hasWildcardChars(last)) {
          const bk = `base:${last}`;
          if (!seenBuckets.has(bk)) {
            seenBuckets.add(bk);
            addToMapList(byBasename, last, record);
          }
          continue;
        }
        if (!seenBuckets.has('general')) {
          seenBuckets.add('general');
          general.push(record);
        }
      }
    }
  }

  return { byExt, byTopDir, byBasename, general };
}

function isBetterPriority(candLayer, candSpec, candOrder, bestLayer, bestSpec, bestOrder) {
  if (candLayer !== bestLayer) return candLayer > bestLayer;
  if (candSpec !== bestSpec) return candSpec > bestSpec;
  return candOrder > bestOrder;
}

function queryGlobIndex(index, normRel) {
  const firstSlash = normRel.indexOf('/');
  const topDir = firstSlash > 0 ? normRel.slice(0, firstSlash) : '';
  const lastSlash = normRel.lastIndexOf('/');
  const base = lastSlash >= 0 ? normRel.slice(lastSlash + 1) : normRel;
  const lastDot = base.lastIndexOf('.');
  const ext = lastDot > 0 ? base.slice(lastDot).toLowerCase() : '';

  let best = null;
  let bestSpec = -1;

  const scan = (bucket) => {
    if (!bucket) return;
    for (let i = 0; i < bucket.length; i++) {
      const rec = bucket[i];
      const e = rec.entry;
      if (best && !isBetterPriority(e._layer, rec.specificity, e._order, best._layer, bestSpec, best._order)) {
        continue;
      }
      if (rec.fn(normRel)) {
        best = e;
        bestSpec = rec.specificity;
      }
    }
  };

  if (ext) scan(index.byExt.get(ext));
  if (topDir) scan(index.byTopDir.get(topDir));
  scan(index.byBasename.get(base));
  scan(index.general);
  return best;
}

function stripInternalMeta(rule) {
  const clean = {};
  for (const [k, v] of Object.entries(rule)) {
    if (!k.startsWith('_')) clean[k] = v;
  }
  return clean;
}

function normalizeRunnerKey(sig) {
  const s = String(sig || '').trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('python3 ')) return `python ${s.slice(8)}`;
  if (s.startsWith('py ')) return `python ${s.slice(3)}`;
  if (s === 'python3' || s === 'py') return 'python';
  return s;
}

function compileLayers(layers, { fileError, version }) {
  const byId = new Map();
  let seq = 0;

  for (const { layer, rules } of layers) {
    if (!Array.isArray(rules)) continue;
    for (const rawRule of rules) {
      if (!rawRule || typeof rawRule.id !== 'string') continue;
      if (!rawRule.type && rawRule.enabled === false) {
        const prev = byId.get(rawRule.id);
        if (prev) {
          byId.set(rawRule.id, { ...prev, enabled: false, _layer: layer, _order: seq++ });
        } else {
          byId.set(rawRule.id, { ...rawRule, enabled: false, _layer: layer, _order: seq++ });
        }
        continue;
      }
      byId.set(rawRule.id, { ...rawRule, _layer: layer, _order: seq++ });
    }
  }

  const activeInternal = [];
  const disabledIds = new Set();
  for (const r of byId.values()) {
    if (r.enabled === false) {
      disabledIds.add(r.id);
    } else if (r.type) {
      activeInternal.push(r);
    }
  }

  const cmdByExe = new Map();
  const cmdByScript = new Map();
  const cmdPathOnly = [];
  const pathEntries = [];
  const runnerCoverageMap = new Map();
  const fileDepEntries = [];
  let projectModeRule = null;

  for (const r of activeInternal) {
    if (r.type === 'verifyCommand' || r.type === 'probeCommand') {
      const m = r.match || {};
      const exeLower = m.exe ? normalizeExeName(m.exe) : '';
      const scriptLower = m.script ? String(m.script).trim().toLowerCase() : '';
      const args = Array.isArray(m.args) ? m.args : null;
      let pathFn = null;
      if (m.path) {
        try {
          pathFn = compileGlob(m.path);
        } catch {
          continue;
        }
      }
      const specificity =
        (exeLower ? 1 : 0) +
        (args ? 2 + args.length : 0) +
        (scriptLower ? 2 : 0) +
        (pathFn ? 2 : 0);

      const compiled = {
        ...r,
        _exeLower: exeLower,
        _scriptLower: scriptLower,
        _args: args,
        _pathFn: pathFn,
        _specificity: specificity,
      };
      if (exeLower) addToMapList(cmdByExe, exeLower, compiled);
      else if (scriptLower) addToMapList(cmdByScript, scriptLower, compiled);
      else cmdPathOnly.push(compiled);
    } else if (r.type === 'pathClass') {
      const globs = [];
      for (const g of r.match?.glob || []) {
        try {
          globs.push({ pattern: g, fn: compileGlob(g) });
        } catch {
          // Skip invalid glob.
        }
      }
      if (globs.length > 0) {
        pathEntries.push({ ...r, globs });
      }
    } else if (r.type === 'runnerCoverage') {
      const key = normalizeRunnerKey(r.match?.runner);
      if (!key) continue;
      const compiledCovers = [];
      for (const g of r.effect?.covers || []) {
        try {
          compiledCovers.push(compileGlob(g));
        } catch {
          // Skip invalid glob.
        }
      }
      if (compiledCovers.length === 0) continue;
      const prev = runnerCoverageMap.get(key);
      if (!prev || isBetterPriority(r._layer, 0, r._order, prev._layer, 0, prev._order)) {
        runnerCoverageMap.set(key, { ...r, compiledCovers });
      }
    } else if (r.type === 'fileDependency') {
      const globs = [];
      for (const g of r.match?.from || []) {
        try {
          globs.push({ pattern: g, fn: compileGlob(g) });
        } catch {
          // Skip invalid glob.
        }
      }
      if (globs.length > 0) {
        const readBySet = new Set((r.effect?.readBy || []).map(normalizeRunnerKey).filter(Boolean));
        fileDepEntries.push({ ...r, globs, readBySet });
      }
    } else if (r.type === 'projectMode') {
      if (!projectModeRule || isBetterPriority(r._layer, 0, r._order, projectModeRule._layer, 0, projectModeRule._order)) {
        projectModeRule = r;
      }
    }
  }

  const pathIndex = buildGlobIndex(pathEntries);
  const fileDepIndex = buildGlobIndex(fileDepEntries);
  const activeRules = activeInternal.map(stripInternalMeta);

  function matchesCommandRule(rule, feat) {
    if (rule._exeLower) {
      const exeMatch =
        feat.exe === rule._exeLower ||
        (rule._exeLower === 'python' && (feat.exe === 'python3' || feat.exe === 'py'));
      if (!exeMatch) return false;
    }
    if (rule._args) {
      if (feat.args.length < rule._args.length) return false;
      for (let i = 0; i < rule._args.length; i++) {
        if (feat.args[i] !== rule._args[i]) return false;
      }
    }
    if (rule._scriptLower && feat.script !== rule._scriptLower) {
      return false;
    }
    if (rule._pathFn) {
      let anyPath = false;
      for (let i = 0; i < feat.paths.length; i++) {
        if (rule._pathFn(feat.paths[i])) {
          anyPath = true;
          break;
        }
      }
      if (!anyPath) return false;
    }
    return true;
  }

  function classifyCommand(command, builtinFn) {
    try {
      if (typeof command !== 'string' || !command.trim()) {
        return typeof builtinFn === 'function' ? builtinFn(command) : null;
      }
      const segments = splitSegmentsFast(command);
      let best = null;

      const checkList = (list, feat) => {
        if (!list) return;
        for (let i = 0; i < list.length; i++) {
          const rule = list[i];
          if (best && !isBetterPriority(rule._layer, rule._specificity, rule._order, best._layer, best._specificity, best._order)) {
            continue;
          }
          if (matchesCommandRule(rule, feat)) {
            best = rule;
          }
        }
      };

      for (let s = 0; s < segments.length; s++) {
        const feat = extractSegmentFeatures(segments[s]);
        if (!feat) continue;
        checkList(cmdByExe.get(feat.exe), feat);
        if (feat.exe === 'python3' || feat.exe === 'py') {
          checkList(cmdByExe.get('python'), feat);
        }
        if (feat.script) {
          checkList(cmdByScript.get(feat.script), feat);
        }
        if (cmdPathOnly.length > 0) {
          checkList(cmdPathOnly, feat);
        }
      }

      if (best) {
        if (best.type === 'verifyCommand') {
          const tier = best.effect.tier === 'none' ? '' : best.effect.tier;
          return { tier, probe: false, matchedRuleId: best.id };
        }
        return { tier: '', probe: true, matchedRuleId: best.id };
      }

      return typeof builtinFn === 'function' ? builtinFn(command) : null;
    } catch {
      try {
        return typeof builtinFn === 'function' ? builtinFn(command) : null;
      } catch {
        return null;
      }
    }
  }

  function classifyPath(rel, builtinFn) {
    try {
      const norm = normalizeRelPath(rel);
      if (!norm) return typeof builtinFn === 'function' ? builtinFn(rel) : null;
      const hit = queryGlobIndex(pathIndex, norm);
      if (hit) return hit.effect.class;
      return typeof builtinFn === 'function' ? builtinFn(rel) : null;
    } catch {
      try {
        return typeof builtinFn === 'function' ? builtinFn(rel) : null;
      } catch {
        return null;
      }
    }
  }

  function runnerCovers(sig, rel) {
    try {
      const sigNorm = normalizeRunnerKey(sig);
      const relNorm = normalizeRelPath(rel);
      if (!sigNorm || !relNorm) return null;

      const depRule = queryGlobIndex(fileDepIndex, relNorm);
      const covRule = runnerCoverageMap.get(sigNorm) || null;

      if (!depRule && !covRule) return null;

      const depVerdict = depRule ? depRule.readBySet.has(sigNorm) : null;
      const covVerdict = covRule ? covRule.compiledCovers.some((fn) => fn(relNorm)) : null;

      if (depRule && covRule) {
        if (depRule._layer > covRule._layer) return depVerdict;
        if (covRule._layer > depRule._layer) return covVerdict;
        // Same layer: explicit non-reader exclusion wins, else coverage decides.
        if (depVerdict === false) return false;
        return covVerdict;
      }
      if (depRule) return depVerdict;
      return covVerdict;
    } catch {
      return null;
    }
  }

  function projectMode() {
    return projectModeRule ? projectModeRule.effect.mode : null;
  }

  return {
    classifyCommand,
    classifyPath,
    runnerCovers,
    projectMode,
    fileError: Boolean(fileError),
    rules: activeRules,
    disabledIds,
    version: version || 0,
  };
}

const EMPTY_QUERY = compileLayers([], { fileError: false, version: 0 });

function parseEntryFiles(params) {
  const raw = [];
  if (Array.isArray(params?.files)) {
    for (const f of params.files) {
      if (typeof f === 'string') raw.push(f);
    }
  } else if (typeof params?.files === 'string' && params.files.trim()) {
    for (const part of params.files.split(/[,、]/)) {
      const t = part.trim();
      if (t) raw.push(t);
    }
  }
  if (typeof params?.file === 'string' && params.file.trim()) {
    raw.push(params.file.trim());
  }
  const clean = [];
  const seen = new Set();
  for (const item of raw) {
    const norm = normalizeRelPath(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      clean.push(norm);
    }
  }
  return clean;
}

function isSimpleCleanExt(ext) {
  if (!ext || ext.length < 2 || ext.length > 13 || ext[0] !== '.') return false;
  for (let i = 1; i < ext.length; i++) {
    const c = ext.charCodeAt(i);
    const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    if (!ok) return false;
  }
  return true;
}

function commonParentDirectory(files) {
  const dirs = [];
  for (const f of files) {
    const slash = f.lastIndexOf('/');
    if (slash > 0) dirs.push(f.slice(0, slash).split('/'));
  }
  if (dirs.length === 0) return '';
  let prefix = dirs[0].slice();
  for (let i = 1; i < dirs.length; i++) {
    let k = 0;
    while (k < prefix.length && k < dirs[i].length && prefix[k] === dirs[i][k]) k += 1;
    prefix = prefix.slice(0, k);
    if (prefix.length === 0) return '';
  }
  return prefix.join('/');
}

function buildVerifyNoneDraft(rawCmd, lang) {
  const text = String(rawCmd || '').trim();
  if (!text) return null;

  const segments = splitSegmentsFast(text);
  // Pick the last non-empty command segment that isn't a directory-change prefix.
  let feat = null;
  for (const seg of segments) {
    const f = extractSegmentFeatures(seg);
    if (!f) continue;
    if (f.exe === 'cd' || f.exe === 'pushd' || f.exe === 'export' || f.exe === 'set') continue;
    feat = f;
    break;
  }
  if (!feat) return null;

  const normExe = feat.exe === 'python3' || feat.exe === 'py' ? 'python' : feat.exe;
  let match = null;
  let display = '';

  if (normExe === 'python' && feat.args[0] === '-m' && feat.args[1]) {
    match = { exe: 'python', args: ['-m', feat.args[1]] };
    display = `python -m ${feat.args[1]}`;
  } else if (JS_PM_EXES.has(normExe) && feat.script) {
    match = { exe: normExe, script: feat.script };
    display = `${normExe} ${feat.script}`;
  } else if (SCRIPT_RUNNERS.has(feat.exe) && feat.paths.length > 0) {
    const scriptPath = feat.paths[0];
    match = { exe: normExe, path: scriptPath };
    display = scriptPath;
  } else if (feat.rawExe.includes('/') || feat.rawExe.includes('\\')) {
    const directPath = normalizeRelPath(feat.rawExe);
    if (directPath) {
      match = { path: directPath };
      display = directPath;
    }
  } else if (normExe === 'node' && feat.args[0] === '--test') {
    match = { exe: 'node', args: ['--test'] };
    display = 'node --test';
  } else if ((normExe === 'cargo' || normExe === 'go' || normExe === 'dotnet') && feat.args[0] && !feat.args[0].startsWith('-')) {
    match = { exe: normExe, args: [feat.args[0]] };
    display = `${normExe} ${feat.args[0]}`;
  } else if (normExe) {
    match = { exe: normExe };
    display = normExe;
  }

  if (!match) return null;
  const baseRule = {
    enabled: true,
    type: 'verifyCommand',
    match,
    effect: { tier: 'none' },
    source: { kind: 'user' },
  };
  const rule = { id: userRuleId(baseRule), ...baseRule };
  const checked = validateRule(rule, { scope: 'project' });
  if (!checked.ok) return null;

  const zh = lang !== 'en';
  return {
    id: checked.rule.id,
    label: zh ? `不再将 ${display} 视为验证` : `Stop treating ${display} as a check`,
    rule: checked.rule,
  };
}

/**
 * Deterministically generate 1–3 concrete, ready-to-apply project user rule drafts
 * from a reminder log entry (SPEC 0.2.x FR-36, AC-45).
 * Every returned draft passes `validateRule(draft.rule, { scope: 'project' })`.
 *
 * @param {{ kind?: string, causeKey?: string, params?: { files?: string[] | string, file?: string, cmd?: string, runner?: string } }} entry
 * @param {'zh' | 'en'} [lang]
 * @returns {Array<{ id: string, label: string, rule: object }>}
 */
export function quickRulesForReminder(entry, lang = 'zh') {
  if (!entry || typeof entry !== 'object' || !CODE_REMIND_KINDS.has(entry.kind)) {
    return [];
  }
  const zh = lang !== 'en';
  const params = entry.params && typeof entry.params === 'object' ? entry.params : {};
  const files = parseEntryFiles(params);

  let extDraft = null;
  let dirDraft = null;
  let runnerDraft = null;
  let modeDraft = null;

  if (files.length > 0) {
    // 1. Common extension pathClass -> doc
    const exts = [];
    const seenExt = new Set();
    for (const f of files) {
      const slash = f.lastIndexOf('/');
      const base = slash >= 0 ? f.slice(slash + 1) : f;
      const dot = base.lastIndexOf('.');
      if (dot > 0) {
        const ext = base.slice(dot).toLowerCase();
        if (isSimpleCleanExt(ext) && !seenExt.has(ext)) {
          seenExt.add(ext);
          exts.push(ext);
        }
      }
    }
    if (exts.length >= 1 && exts.length <= 3) {
      const globs = exts.map((ext) => `**/*${ext}`);
      const baseRule = {
        enabled: true,
        type: 'pathClass',
        match: { glob: globs },
        effect: { class: 'doc' },
        source: { kind: 'user' },
      };
      const rule = { id: userRuleId(baseRule), ...baseRule };
      const checked = validateRule(rule, { scope: 'project' });
      if (checked.ok) {
        const extDisplay = exts.map((ext) => `*${ext}`).join(' / ');
        extDraft = {
          id: checked.rule.id,
          label: zh ? `忽略 ${extDisplay} 改动` : `Ignore ${extDisplay} changes`,
          rule: checked.rule,
        };
      }
    }

    // 2. Common parent directory pathClass -> doc
    const dir = commonParentDirectory(files);
    if (dir) {
      const dirGlob = `${dir}/**`;
      if (!isOverbroadPathGlob(dirGlob)) {
        const baseRule = {
          enabled: true,
          type: 'pathClass',
          match: { glob: [dirGlob] },
          effect: { class: 'doc' },
          source: { kind: 'user' },
        };
        const rule = { id: userRuleId(baseRule), ...baseRule };
        const checked = validateRule(rule, { scope: 'project' });
        if (checked.ok) {
          dirDraft = {
            id: checked.rule.id,
            label: zh ? `忽略 ${dirGlob} 改动` : `Ignore ${dirGlob} changes`,
            rule: checked.rule,
          };
        }
      }
    }
  }

  // 3. Runner / command verifyCommand -> tier: 'none' (stale / failing)
  if (entry.kind === 'stale' || entry.kind === 'failing') {
    const rawCmd = params.cmd || params.runner || entry.causeKey || '';
    runnerDraft = buildVerifyNoneDraft(rawCmd, lang);
  }

  // 4. Switch project to general mode
  {
    const baseRule = {
      enabled: true,
      type: 'projectMode',
      match: { project: true },
      effect: { mode: 'general' },
      source: { kind: 'user' },
    };
    const rule = { id: userRuleId(baseRule), ...baseRule };
    const checked = validateRule(rule, { scope: 'project' });
    if (checked.ok) {
      modeDraft = {
        id: checked.rule.id,
        label: zh ? '切本项目为通用任务' : 'Switch project to general mode',
        rule: checked.rule,
      };
    }
  }

  const out = [];
  const seenIds = new Set();
  const push = (draft) => {
    if (!draft || seenIds.has(draft.id) || out.length >= 3) return;
    seenIds.add(draft.id);
    out.push(draft);
  };

  // Prioritize the most concrete file rule, then runner rule (or directory rule), then projectMode.
  if (extDraft) push(extDraft);
  else if (dirDraft) push(dirDraft);

  if (runnerDraft) push(runnerDraft);
  else if (dirDraft) push(dirDraft);

  push(modeDraft);

  // Fill remaining slot up to 3 if directory draft wasn't included yet.
  if (dirDraft) push(dirDraft);

  return out;
}

/**
 * Create the 6-layer rule compiler backed by a rules store.
 * @param {{ store?: object, disableLearned?: () => boolean, builtins?: object[] }} [options]
 */
export function createRuleCompiler(options = {}) {
  const store = options.store || null;
  const disableLearnedFn = typeof options.disableLearned === 'function' ? options.disableLearned : () => false;
  const builtins = Array.isArray(options.builtins) ? options.builtins : [];

  /** @type {Map<string, { raw: object, withLearned: object | null, withoutLearned: object | null }>} */
  const cache = new Map();

  function buildView(raw, skipLearned) {
    const layers = [
      { layer: LAYER_BUILTIN, rules: builtins },
      ...(skipLearned ? [] : [{ layer: LAYER_GLOBAL_LEARNED, rules: raw.globalLearned }]),
      { layer: LAYER_GLOBAL_USER, rules: raw.globalUser },
      ...(skipLearned ? [] : [{ layer: LAYER_PROJECT_LEARNED, rules: raw.projectLearned }]),
      { layer: LAYER_PROJECT_REPO, rules: raw.repoRules },
      { layer: LAYER_PROJECT_USER, rules: raw.projectUser },
    ];
    return compileLayers(layers, { fileError: raw.fileError, version: raw.version });
  }

  /**
   * Load all layers for `projectId` (and optional `repoRoots`), compile lookup
   * tables, cache them, and return the active synchronous query object.
   * @param {string} projectId
   * @param {string[]} [repoRoots]
   */
  async function compile(projectId, repoRoots = []) {
    const globalDoc = store ? await store.readGlobal() : { rules: [], fileError: false, version: 0 };
    const projectDoc = store && projectId ? await store.readProject(projectId) : { rules: [], fileError: false, version: 0 };

    const repoRules = [];
    let repoError = false;
    if (store && Array.isArray(repoRoots)) {
      for (const root of repoRoots) {
        if (typeof root !== 'string' || !root.trim()) continue;
        const repoDoc = await store.readRepoReadonly(root);
        if (repoDoc.fileError) repoError = true;
        if (Array.isArray(repoDoc.rules)) {
          for (const r of repoDoc.rules) repoRules.push(r);
        }
      }
    }

    const splitByKind = (rules) => {
      const learned = [];
      const user = [];
      for (const r of rules || []) {
        if (r.source?.kind === 'learned') learned.push(r);
        else user.push(r);
      }
      return { learned, user };
    };

    const g = splitByKind(globalDoc.rules);
    const p = splitByKind(projectDoc.rules);
    const raw = {
      globalLearned: g.learned,
      globalUser: g.user,
      projectLearned: p.learned,
      projectUser: p.user,
      repoRules,
      fileError: Boolean(globalDoc.fileError || projectDoc.fileError || repoError),
      version: projectDoc.version || 0,
    };

    const skipLearned = Boolean(disableLearnedFn());
    const entry = {
      raw,
      withLearned: skipLearned ? null : buildView(raw, false),
      withoutLearned: skipLearned ? buildView(raw, true) : null,
    };
    cache.set(projectId, entry);
    return skipLearned ? entry.withoutLearned : entry.withLearned;
  }

  /**
   * Synchronous query accessor for `projectId`. Reflects `disableLearned()` immediately.
   * @param {string} projectId
   */
  function queryFor(projectId) {
    const entry = cache.get(projectId);
    if (!entry) return EMPTY_QUERY;
    const skipLearned = Boolean(disableLearnedFn());
    if (skipLearned) {
      if (!entry.withoutLearned) entry.withoutLearned = buildView(entry.raw, true);
      return entry.withoutLearned;
    }
    if (!entry.withLearned) entry.withLearned = buildView(entry.raw, false);
    return entry.withLearned;
  }

  return {
    compile,
    queryFor,
    quickRulesForReminder,
  };
}
