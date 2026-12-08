/**
 * Declarative rules schema, safe glob compiler (regex-free), and validator
 * (SPEC 0.2.x FR-35, FR-39 X24, AC-44).
 *
 * All glob matching runs in pure JS using linear-time wildmat segment/character
 * scanning — zero dynamic regular expressions, provably immune to ReDoS.
 */

import { createHash } from 'node:crypto';

export const RULES_SCHEMA = 'dsh-slate.rules/1';
export const RULE_TYPES = Object.freeze([
  'verifyCommand',
  'probeCommand',
  'pathClass',
  'runnerCoverage',
  'fileDependency',
  'projectMode',
]);
export const RULES_MAX_BYTES = 256 * 1024;
export const RULES_MAX_COUNT = 500;
export const EVIDENCE_MAX_ITEMS = 5;
export const EVIDENCE_QUOTE_MAX = 200;
export const NOTE_MAX_CHARS = 200;

const RULE_TYPE_SET = new Set(RULE_TYPES);
const VERIFY_TIERS = new Set(['A', 'B', 'none']);
const PATH_CLASSES = new Set(['code', 'doc', 'ignore']);
const PROJECT_MODES = new Set(['general', 'code']);
const SOURCE_KINDS = new Set(['user', 'learned', 'repo', 'builtin']);
const FORBIDDEN_REGEX_KEYS = new Set(['regex', 'regexp', 'pattern']);

const GLOB_MAX_LEN = 512;
const GLOB_MAX_BRANCHES = 64;
const RULE_ID_MAX_LEN = 128;

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function hasControlChars(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isDrivePrefixed(str) {
  if (str.length < 2 || str[1] !== ':') return false;
  const c = str.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isValidRuleId(id) {
  if (typeof id !== 'string' || !id || id.length > RULE_ID_MAX_LEN) return false;
  for (let i = 0; i < id.length; i++) {
    const c = id.charCodeAt(i);
    const ok =
      (c >= 48 && c <= 57) || // 0-9
      (c >= 65 && c <= 90) || // A-Z
      (c >= 97 && c <= 122) || // a-z
      c === 46 || // .
      c === 95 || // _
      c === 45 || // -
      c === 58 || // :
      c === 47 || // /
      c === 64; // @
    if (!ok) return false;
  }
  return true;
}

/**
 * Normalize a runtime project-relative path to forward slashes without leading `./`.
 * Returns '' for empty, absolute, or traversing paths.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeRelPath(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  if (hasControlChars(raw)) return '';
  let s = raw.trim().replaceAll('\\', '/');
  while (s.startsWith('./')) s = s.slice(2);
  if (!s || s === '.' || s.startsWith('/') || isDrivePrefixed(s)) return '';
  const segs = s.split('/');
  for (const seg of segs) {
    if (!seg || seg === '.' || seg === '..') return '';
  }
  return s;
}

/**
 * Expand non-nested `{a,b}` brace groups in a glob pattern, bounded to
 * `GLOB_MAX_BRANCHES` total branches.
 * @param {string} pattern
 * @returns {string[]}
 */
function expandBraces(pattern) {
  let branches = [''];
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '}') {
      throw new Error(`Unmatched closing brace in glob: ${pattern}`);
    }
    if (ch === '{') {
      let close = -1;
      for (let j = i + 1; j < pattern.length; j++) {
        if (pattern[j] === '{') {
          throw new Error(`Nested braces are not allowed in glob: ${pattern}`);
        }
        if (pattern[j] === '}') {
          close = j;
          break;
        }
      }
      if (close < 0) {
        throw new Error(`Unclosed brace in glob: ${pattern}`);
      }
      const inside = pattern.slice(i + 1, close);
      if (!inside) {
        throw new Error(`Empty brace group in glob: ${pattern}`);
      }
      const alts = inside.split(',');
      if (alts.some((a) => a.length === 0)) {
        throw new Error(`Empty brace alternative in glob: ${pattern}`);
      }
      if (branches.length * alts.length > GLOB_MAX_BRANCHES) {
        throw new Error(`Glob brace expansion exceeds limit (${GLOB_MAX_BRANCHES}): ${pattern}`);
      }
      const next = [];
      for (const prefix of branches) {
        for (const alt of alts) {
          next.push(prefix + alt);
        }
      }
      branches = next;
      i = close + 1;
      continue;
    }
    for (let k = 0; k < branches.length; k++) {
      branches[k] += ch;
    }
    i += 1;
  }
  return branches;
}

/**
 * Parse and validate a glob pattern into normalized branch segment arrays.
 * Throws `Error` on any invalid or unsafe pattern.
 * @param {string} pattern
 * @returns {string[][]}
 */
export function parseGlobBranches(pattern) {
  if (typeof pattern !== 'string') {
    throw new Error('Glob pattern must be a string');
  }
  const trimmed = pattern.trim();
  if (!trimmed) {
    throw new Error('Glob pattern must not be empty');
  }
  if (trimmed.length > GLOB_MAX_LEN) {
    throw new Error(`Glob pattern exceeds max length (${GLOB_MAX_LEN})`);
  }
  if (hasControlChars(trimmed)) {
    throw new Error('Glob pattern must not contain null bytes or control characters');
  }
  if (trimmed.includes('\\')) {
    throw new Error('Glob pattern must not contain backslashes');
  }
  if (trimmed.startsWith('/')) {
    throw new Error('Glob pattern must be project-relative (cannot start with /)');
  }
  if (isDrivePrefixed(trimmed)) {
    throw new Error('Glob pattern must be project-relative (cannot include drive letter)');
  }
  if (trimmed.includes('(?')) {
    throw new Error('Regex syntax flags are not allowed in glob pattern');
  }

  const expanded = expandBraces(trimmed);
  const parsedBranches = [];
  for (let branch of expanded) {
    while (branch.startsWith('./')) branch = branch.slice(2);
    if (!branch || branch === '.') {
      throw new Error(`Invalid glob branch: ${pattern}`);
    }
    if (branch.startsWith('/') || isDrivePrefixed(branch)) {
      throw new Error(`Glob pattern must be project-relative: ${pattern}`);
    }
    const rawSegs = branch.split('/');
    const segs = [];
    for (const seg of rawSegs) {
      if (!seg) {
        throw new Error(`Empty path segment in glob: ${pattern}`);
      }
      if (seg === '..' || seg === '.') {
        throw new Error(`Path traversal is not allowed in glob: ${pattern}`);
      }
      if (seg === '**') {
        if (segs[segs.length - 1] !== '**') segs.push('**');
      } else {
        // Collapse consecutive `*` within a single segment so wildmat stays minimal.
        let collapsed = '';
        for (let i = 0; i < seg.length; i++) {
          if (seg[i] === '*' && collapsed.endsWith('*')) continue;
          collapsed += seg[i];
        }
        segs.push(collapsed);
      }
    }
    if (segs.length === 0) {
      throw new Error(`Empty glob pattern: ${pattern}`);
    }
    parsedBranches.push(segs);
  }
  return parsedBranches;
}

/** Linear-time wildmat matcher for a single path segment (`*`, `?`). */
function matchSegment(pat, str) {
  let pi = 0;
  let si = 0;
  let starP = -1;
  let starS = 0;
  const plen = pat.length;
  const slen = str.length;
  while (si < slen) {
    if (pi < plen && (pat[pi] === '?' || pat[pi] === str[si])) {
      pi += 1;
      si += 1;
    } else if (pi < plen && pat[pi] === '*') {
      starP = pi;
      starS = si;
      pi += 1;
    } else if (starP !== -1) {
      pi = starP + 1;
      starS += 1;
      si = starS;
    } else {
      return false;
    }
  }
  while (pi < plen && pat[pi] === '*') pi += 1;
  return pi === plen;
}

/** Linear-time wildmat matcher over path segments (`**` + segment wildcards). */
function matchSegments(pSegs, sSegs) {
  let pi = 0;
  let si = 0;
  let starP = -1;
  let starS = 0;
  const plen = pSegs.length;
  const slen = sSegs.length;
  while (si < slen) {
    if (pi < plen && pSegs[pi] === '**') {
      starP = pi;
      starS = si;
      pi += 1;
    } else if (pi < plen && matchSegment(pSegs[pi], sSegs[si])) {
      pi += 1;
      si += 1;
    } else if (starP !== -1) {
      pi = starP + 1;
      starS += 1;
      si = starS;
    } else {
      return false;
    }
  }
  while (pi < plen && pSegs[pi] === '**') pi += 1;
  return pi === plen;
}

/**
 * Compile a safe project-relative glob into a deterministic pure-JS matcher.
 * Supports `*`, `**`, `?`, `{a,b}`. Rejects unsafe paths and regex syntax.
 * @param {string} pattern
 * @returns {(rel: string) => boolean}
 */
export function compileGlob(pattern) {
  const branches = parseGlobBranches(pattern);
  const fn = (rel) => {
    const norm = normalizeRelPath(rel);
    if (!norm) return false;
    const sSegs = norm.split('/');
    for (let i = 0; i < branches.length; i++) {
      if (matchSegments(branches[i], sSegs)) return true;
    }
    return false;
  };
  fn.pattern = pattern.trim();
  fn.branches = branches;
  return fn;
}

function isPureWildcardSegment(seg) {
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (ch !== '*' && ch !== '?' && ch !== '.') return false;
  }
  return true;
}

/**
 * Whether a glob is overbroad for `pathClass` (AC-44 G6):
 * matches wildcard-only patterns such as `**`, `*`, `**` + `/*`, `./**`, etc.
 * @param {string} glob
 * @returns {boolean}
 */
export function isOverbroadPathGlob(glob) {
  if (typeof glob !== 'string') return false;
  let branches;
  try {
    branches = parseGlobBranches(glob);
  } catch {
    return false;
  }
  return branches.some((segs) => segs.every(isPureWildcardSegment));
}

function findForbiddenRegexKey(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenRegexKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_REGEX_KEYS.has(key.toLowerCase())) return key;
    const hit = findForbiddenRegexKey(value[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

function assertAllowedKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      return `Unexpected key "${key}" in ${label}`;
    }
  }
  return null;
}

function validateSource(source) {
  if (source === undefined) return { ok: true, value: undefined };
  if (!isPlainObject(source)) return { ok: false, error: 'source must be an object' };
  const out = {};
  if (source.kind !== undefined) {
    if (typeof source.kind !== 'string' || !SOURCE_KINDS.has(source.kind)) {
      return { ok: false, error: `Invalid source.kind: ${String(source.kind)}` };
    }
    out.kind = source.kind;
  }
  for (const field of ['createdAt', 'updatedAt', 'revokedAt', 'runId', 'by', 'reason']) {
    if (source[field] !== undefined && source[field] !== null) {
      if (typeof source[field] !== 'string' || source[field].length > 200 || hasControlChars(source[field])) {
        return { ok: false, error: `Invalid source.${field}` };
      }
      out[field] = source[field];
    }
  }
  return { ok: true, value: out };
}

function validateEvidence(evidence) {
  if (evidence === undefined) return { ok: true, value: undefined };
  if (!Array.isArray(evidence)) return { ok: false, error: 'evidence must be an array' };
  if (evidence.length > EVIDENCE_MAX_ITEMS) {
    return { ok: false, error: `evidence cannot exceed ${EVIDENCE_MAX_ITEMS} items` };
  }
  const out = [];
  for (let i = 0; i < evidence.length; i++) {
    const item = evidence[i];
    if (typeof item === 'string') {
      if (item.length > EVIDENCE_QUOTE_MAX) {
        return { ok: false, error: `evidence[${i}] exceeds ${EVIDENCE_QUOTE_MAX} chars` };
      }
      out.push(item);
      continue;
    }
    if (!isPlainObject(item)) {
      return { ok: false, error: `evidence[${i}] must be a string or object` };
    }
    if (item.quote !== undefined) {
      if (typeof item.quote !== 'string' || item.quote.length > EVIDENCE_QUOTE_MAX) {
        return { ok: false, error: `evidence[${i}].quote must be a string <= ${EVIDENCE_QUOTE_MAX} chars` };
      }
    }
    const clean = {};
    for (const k of ['quote', 'sessionId', 'causeId', 'kind', 'at', 'feedbackId']) {
      if (item[k] !== undefined && item[k] !== null) {
        if (k === 'at' && typeof item[k] === 'number' && Number.isFinite(item[k])) {
          clean.at = item[k];
        } else if (typeof item[k] === 'string' && item[k].length <= EVIDENCE_QUOTE_MAX) {
          clean[k] = item[k];
        } else {
          return { ok: false, error: `Invalid evidence[${i}].${k}` };
        }
      }
    }
    out.push(clean);
  }
  return { ok: true, value: out };
}

function validateNonEmptyString(value, maxLen = 128) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen && !hasControlChars(value);
}

function validateGlobList(list, label, { disallowOverbroad = false } = {}) {
  if (!Array.isArray(list) || list.length === 0 || list.length > 64) {
    return { ok: false, error: `${label} must be a non-empty array of globs (1..64)` };
  }
  const out = [];
  for (const g of list) {
    if (typeof g !== 'string') return { ok: false, error: `${label} entries must be strings` };
    try {
      compileGlob(g);
    } catch (err) {
      return { ok: false, error: `Invalid glob in ${label}: ${err.message}` };
    }
    if (disallowOverbroad && isOverbroadPathGlob(g)) {
      return { ok: false, error: `Overbroad glob not allowed in ${label}: ${g}` };
    }
    out.push(g.trim());
  }
  return { ok: true, value: out };
}

/**
 * Validate a single rule (typed rule or override-only disable entry).
 * @param {unknown} rule
 * @param {{ scope?: 'project' | 'global' }} [options]
 * @returns {{ ok: boolean, rule?: object, error?: string }}
 */
export function validateRule(rule, { scope = 'project' } = {}) {
  if (!isPlainObject(rule)) {
    return { ok: false, error: 'Rule must be an object' };
  }
  const regexKey = findForbiddenRegexKey(rule);
  if (regexKey) {
    return { ok: false, error: `Regex fields are forbidden in rules (found "${regexKey}")` };
  }
  if (!isValidRuleId(rule.id)) {
    return { ok: false, error: 'Rule id must be a valid non-empty identifier' };
  }
  if (rule.enabled !== undefined && typeof rule.enabled !== 'boolean') {
    return { ok: false, error: 'Rule enabled must be a boolean' };
  }
  const enabled = rule.enabled !== undefined ? rule.enabled : true;

  if (rule.note !== undefined) {
    if (typeof rule.note !== 'string' || rule.note.length > NOTE_MAX_CHARS) {
      return { ok: false, error: `Rule note must be a string <= ${NOTE_MAX_CHARS} chars` };
    }
  }
  const sourceRes = validateSource(rule.source);
  if (!sourceRes.ok) return { ok: false, error: sourceRes.error };

  const evidenceRes = validateEvidence(rule.evidence);
  if (!evidenceRes.ok) return { ok: false, error: evidenceRes.error };

  // Override-only entry: `{ id, enabled: false, source?, note? }`
  if (rule.type === undefined && rule.match === undefined && rule.effect === undefined) {
    if (enabled !== false) {
      return { ok: false, error: 'Override-only rule must have enabled: false' };
    }
    const clean = {
      id: rule.id,
      enabled: false,
      ...(sourceRes.value ? { source: sourceRes.value } : {}),
      ...(evidenceRes.value ? { evidence: evidenceRes.value } : {}),
      ...(rule.note !== undefined ? { note: rule.note } : {}),
    };
    return { ok: true, rule: clean };
  }

  if (typeof rule.type !== 'string' || !RULE_TYPE_SET.has(rule.type)) {
    return { ok: false, error: `Unsupported rule type: ${String(rule.type)}` };
  }
  if (!isPlainObject(rule.match)) {
    return { ok: false, error: 'Rule match must be an object' };
  }
  if (!isPlainObject(rule.effect)) {
    return { ok: false, error: 'Rule effect must be an object' };
  }

  const { type, match, effect } = rule;
  let cleanMatch;
  let cleanEffect;

  if (type === 'verifyCommand') {
    const keyErr =
      assertAllowedKeys(match, new Set(['exe', 'args', 'script', 'path']), 'verifyCommand.match') ||
      assertAllowedKeys(effect, new Set(['tier']), 'verifyCommand.effect');
    if (keyErr) return { ok: false, error: keyErr };

    cleanMatch = {};
    if (match.exe !== undefined) {
      if (!validateNonEmptyString(match.exe, 128)) {
        return { ok: false, error: 'verifyCommand.match.exe must be a non-empty string' };
      }
      cleanMatch.exe = match.exe.trim();
    }
    if (match.args !== undefined) {
      if (!Array.isArray(match.args) || match.args.length === 0 || match.args.length > 32) {
        return { ok: false, error: 'verifyCommand.match.args must be a non-empty string array' };
      }
      const cleanArgs = [];
      for (const arg of match.args) {
        if (!validateNonEmptyString(arg, 200)) {
          return { ok: false, error: 'verifyCommand.match.args items must be non-empty strings' };
        }
        cleanArgs.push(arg);
      }
      cleanMatch.args = cleanArgs;
    }
    if (match.script !== undefined) {
      if (!validateNonEmptyString(match.script, 128)) {
        return { ok: false, error: 'verifyCommand.match.script must be a non-empty string' };
      }
      cleanMatch.script = match.script.trim();
    }
    if (match.path !== undefined) {
      if (typeof match.path !== 'string') {
        return { ok: false, error: 'verifyCommand.match.path must be a string glob' };
      }
      try {
        compileGlob(match.path);
      } catch (err) {
        return { ok: false, error: `Invalid verifyCommand.match.path: ${err.message}` };
      }
      cleanMatch.path = match.path.trim();
    }
    if (!cleanMatch.exe && !cleanMatch.script && !cleanMatch.path) {
      return { ok: false, error: 'verifyCommand.match requires exe, script, or path' };
    }

    if (typeof effect.tier !== 'string' || !VERIFY_TIERS.has(effect.tier)) {
      return { ok: false, error: 'verifyCommand.effect.tier must be "A", "B", or "none"' };
    }
    if (scope === 'global' && effect.tier === 'none') {
      return { ok: false, error: 'verifyCommand with tier "none" is not allowed in global scope' };
    }
    cleanEffect = { tier: effect.tier };
  } else if (type === 'probeCommand') {
    const keyErr =
      assertAllowedKeys(match, new Set(['exe', 'args', 'path']), 'probeCommand.match') ||
      assertAllowedKeys(effect, new Set(['probe']), 'probeCommand.effect');
    if (keyErr) return { ok: false, error: keyErr };

    cleanMatch = {};
    if (match.exe !== undefined) {
      if (!validateNonEmptyString(match.exe, 128)) {
        return { ok: false, error: 'probeCommand.match.exe must be a non-empty string' };
      }
      cleanMatch.exe = match.exe.trim();
    }
    if (match.args !== undefined) {
      if (!Array.isArray(match.args) || match.args.length === 0 || match.args.length > 32) {
        return { ok: false, error: 'probeCommand.match.args must be a non-empty string array' };
      }
      const cleanArgs = [];
      for (const arg of match.args) {
        if (!validateNonEmptyString(arg, 200)) {
          return { ok: false, error: 'probeCommand.match.args items must be non-empty strings' };
        }
        cleanArgs.push(arg);
      }
      cleanMatch.args = cleanArgs;
    }
    if (match.path !== undefined) {
      if (typeof match.path !== 'string') {
        return { ok: false, error: 'probeCommand.match.path must be a string glob' };
      }
      try {
        compileGlob(match.path);
      } catch (err) {
        return { ok: false, error: `Invalid probeCommand.match.path: ${err.message}` };
      }
      cleanMatch.path = match.path.trim();
    }
    if (!cleanMatch.exe && !cleanMatch.path) {
      return { ok: false, error: 'probeCommand.match requires exe or path' };
    }
    if (effect.probe !== true) {
      return { ok: false, error: 'probeCommand.effect.probe must be true' };
    }
    cleanEffect = { probe: true };
  } else if (type === 'pathClass') {
    const keyErr =
      assertAllowedKeys(match, new Set(['glob']), 'pathClass.match') ||
      assertAllowedKeys(effect, new Set(['class']), 'pathClass.effect');
    if (keyErr) return { ok: false, error: keyErr };

    const globs = validateGlobList(match.glob, 'pathClass.match.glob', { disallowOverbroad: true });
    if (!globs.ok) return { ok: false, error: globs.error };
    if (typeof effect.class !== 'string' || !PATH_CLASSES.has(effect.class)) {
      return { ok: false, error: 'pathClass.effect.class must be "code", "doc", or "ignore"' };
    }
    cleanMatch = { glob: globs.value };
    cleanEffect = { class: effect.class };
  } else if (type === 'runnerCoverage') {
    const keyErr =
      assertAllowedKeys(match, new Set(['runner']), 'runnerCoverage.match') ||
      assertAllowedKeys(effect, new Set(['covers']), 'runnerCoverage.effect');
    if (keyErr) return { ok: false, error: keyErr };

    if (!validateNonEmptyString(match.runner, 128)) {
      return { ok: false, error: 'runnerCoverage.match.runner must be a non-empty string' };
    }
    const covers = validateGlobList(effect.covers, 'runnerCoverage.effect.covers');
    if (!covers.ok) return { ok: false, error: covers.error };
    cleanMatch = { runner: match.runner.trim() };
    cleanEffect = { covers: covers.value };
  } else if (type === 'fileDependency') {
    const keyErr =
      assertAllowedKeys(match, new Set(['from']), 'fileDependency.match') ||
      assertAllowedKeys(effect, new Set(['readBy']), 'fileDependency.effect');
    if (keyErr) return { ok: false, error: keyErr };

    const from = validateGlobList(match.from, 'fileDependency.match.from');
    if (!from.ok) return { ok: false, error: from.error };
    if (!Array.isArray(effect.readBy) || effect.readBy.length > 64) {
      return { ok: false, error: 'fileDependency.effect.readBy must be an array (<= 64 items)' };
    }
    const cleanReadBy = [];
    for (const r of effect.readBy) {
      if (!validateNonEmptyString(r, 128)) {
        return { ok: false, error: 'fileDependency.effect.readBy entries must be non-empty strings' };
      }
      cleanReadBy.push(r.trim());
    }
    cleanMatch = { from: from.value };
    cleanEffect = { readBy: cleanReadBy };
  } else if (type === 'projectMode') {
    if (scope === 'global') {
      return { ok: false, error: 'projectMode rule is not allowed in global scope' };
    }
    const keyErr =
      assertAllowedKeys(match, new Set(['project']), 'projectMode.match') ||
      assertAllowedKeys(effect, new Set(['mode']), 'projectMode.effect');
    if (keyErr) return { ok: false, error: keyErr };

    if (match.project !== true) {
      return { ok: false, error: 'projectMode.match.project must be true' };
    }
    if (typeof effect.mode !== 'string' || !PROJECT_MODES.has(effect.mode)) {
      return { ok: false, error: 'projectMode.effect.mode must be "general" or "code"' };
    }
    cleanMatch = { project: true };
    cleanEffect = { mode: effect.mode };
  }

  const clean = {
    id: rule.id,
    enabled,
    type,
    match: cleanMatch,
    effect: cleanEffect,
    ...(sourceRes.value ? { source: sourceRes.value } : {}),
    ...(evidenceRes.value ? { evidence: evidenceRes.value } : {}),
    ...(rule.note !== undefined ? { note: rule.note } : {}),
  };
  return { ok: true, rule: clean };
}

/**
 * Validate a whole rules file (JSON string or parsed object).
 * File-level errors return `{ ok: false, error, rules: [], invalid: [] }`.
 * Per-rule errors are collected in `invalid` while valid rules remain in `rules`.
 * @param {string | object} rawTextOrObj
 * @param {{ scope?: 'project' | 'global' }} [options]
 */
export function validateRulesFile(rawTextOrObj, { scope = 'project' } = {}) {
  let doc;
  if (typeof rawTextOrObj === 'string') {
    if (Buffer.byteLength(rawTextOrObj, 'utf8') > RULES_MAX_BYTES) {
      return { ok: false, error: `Rules file exceeds ${RULES_MAX_BYTES} bytes`, rules: [], invalid: [] };
    }
    try {
      doc = JSON.parse(rawTextOrObj);
    } catch (err) {
      return { ok: false, error: `Invalid JSON: ${err.message}`, rules: [], invalid: [] };
    }
  } else {
    if (!isPlainObject(rawTextOrObj)) {
      return { ok: false, error: 'Rules document must be a JSON object', rules: [], invalid: [] };
    }
    let serialized;
    try {
      serialized = JSON.stringify(rawTextOrObj);
    } catch {
      return { ok: false, error: 'Rules document is not serializable', rules: [], invalid: [] };
    }
    if (Buffer.byteLength(serialized, 'utf8') > RULES_MAX_BYTES) {
      return { ok: false, error: `Rules file exceeds ${RULES_MAX_BYTES} bytes`, rules: [], invalid: [] };
    }
    doc = rawTextOrObj;
  }

  if (!isPlainObject(doc)) {
    return { ok: false, error: 'Rules document must be a JSON object', rules: [], invalid: [] };
  }
  if (doc.schema !== RULES_SCHEMA) {
    return { ok: false, error: `Unsupported rules schema: ${String(doc.schema)}`, rules: [], invalid: [] };
  }
  if (!Array.isArray(doc.rules)) {
    return { ok: false, error: 'Rules document must contain a rules array', rules: [], invalid: [] };
  }
  if (doc.rules.length > RULES_MAX_COUNT) {
    return { ok: false, error: `Rules count exceeds max (${RULES_MAX_COUNT})`, rules: [], invalid: [] };
  }

  const validRules = [];
  const invalid = [];
  for (let i = 0; i < doc.rules.length; i++) {
    const rawRule = doc.rules[i];
    const res = validateRule(rawRule, { scope });
    if (res.ok) {
      validRules.push(res.rule);
    } else {
      invalid.push({
        index: i,
        id: typeof rawRule?.id === 'string' ? rawRule.id : null,
        error: res.error,
      });
    }
  }

  const version = Number.isInteger(doc.version) && doc.version >= 0 ? doc.version : 0;
  const updatedAt = typeof doc.updatedAt === 'string' ? doc.updatedAt : null;

  return {
    ok: true,
    schema: RULES_SCHEMA,
    version,
    updatedAt,
    rules: validRules,
    invalid,
  };
}

function sortedUnique(list, mapFn = (x) => x) {
  return [...new Set((Array.isArray(list) ? list : []).map(mapFn))].sort();
}

/**
 * Deterministic semantic deduplication key for a rule (used for learned rule IDs
 * and 30-day revoke cooldown).
 * @param {object} rule
 * @returns {string}
 */
export function ruleDedupeKey(rule) {
  if (!rule || typeof rule !== 'object') return '';
  if (!rule.type) {
    return `override:${String(rule.id || '')}`;
  }
  const m = rule.match || {};
  const e = rule.effect || {};
  let canonical;
  if (rule.type === 'verifyCommand') {
    canonical = {
      type: 'verifyCommand',
      match: {
        ...(m.exe ? { exe: String(m.exe).trim().toLowerCase() } : {}),
        ...(Array.isArray(m.args) ? { args: m.args.map(String) } : {}),
        ...(m.script ? { script: String(m.script).trim().toLowerCase() } : {}),
        ...(m.path ? { path: String(m.path).trim() } : {}),
      },
      effect: { tier: String(e.tier || '') },
    };
  } else if (rule.type === 'probeCommand') {
    canonical = {
      type: 'probeCommand',
      match: {
        ...(m.exe ? { exe: String(m.exe).trim().toLowerCase() } : {}),
        ...(Array.isArray(m.args) ? { args: m.args.map(String) } : {}),
        ...(m.path ? { path: String(m.path).trim() } : {}),
      },
      effect: { probe: true },
    };
  } else if (rule.type === 'pathClass') {
    canonical = {
      type: 'pathClass',
      match: { glob: sortedUnique(m.glob, (g) => String(g).trim()) },
      effect: { class: String(e.class || '') },
    };
  } else if (rule.type === 'runnerCoverage') {
    canonical = {
      type: 'runnerCoverage',
      match: { runner: String(m.runner || '').trim().toLowerCase() },
      effect: { covers: sortedUnique(e.covers, (g) => String(g).trim()) },
    };
  } else if (rule.type === 'fileDependency') {
    canonical = {
      type: 'fileDependency',
      match: { from: sortedUnique(m.from, (g) => String(g).trim()) },
      effect: { readBy: sortedUnique(e.readBy, (r) => String(r).trim().toLowerCase()) },
    };
  } else if (rule.type === 'projectMode') {
    canonical = {
      type: 'projectMode',
      match: { project: true },
      effect: { mode: String(e.mode || '') },
    };
  } else {
    canonical = { type: String(rule.type), match: m, effect: e };
  }
  return JSON.stringify(canonical);
}

/**
 * Deterministic ID for a learned rule: `'l.' + sha256(key).slice(0, 12)`.
 * @param {object} rule
 * @returns {string}
 */
export function learnedRuleId(rule) {
  const key = ruleDedupeKey(rule);
  return `l.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}

/**
 * Deterministic ID for a user quick-rule draft: `'u.' + sha256(key).slice(0, 12)`.
 * @param {object} rule
 * @returns {string}
 */
export function userRuleId(rule) {
  const key = ruleDedupeKey(rule);
  return `u.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}
