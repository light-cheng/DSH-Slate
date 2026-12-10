/**
 * Replay labeling, model-output validation, safety gates (G1/G2/G5/G6),
 * and dual-track routing for DSH-Slate optional rule learning (FR-37, AC-46, AC-47).
 *
 * Key fix (AC-46):
 *   Only `rerun-fail` and `fixed` are labeled `hard-positive` (P_L).
 *   `rerun-pass` and `check-pass` are labeled `neutral` so G2 never deadlocks
 *   on false alarms where the model simply complied and reran a passing check.
 */

import { BUILTIN_IGNORE_DIRS, classifyPath, cleanRel } from '../files.js';
import { isPureInspectionCommand, shellCheckTier } from '../observer.js';
import { verifyMissEvidence } from './extract.js';

export const ALLOWED_RULE_TYPES = Object.freeze([
  'verifyCommand',
  'probeCommand',
  'pathClass',
  'runnerCoverage',
  'fileDependency',
  'projectMode',
]);

const ALLOWED_RULE_TYPE_SET = new Set(ALLOWED_RULE_TYPES);
const CODE_REMIND_KINDS = new Set(['failing', 'gap', 'stale', 'regress']);
const RUNNER_REMIND_KINDS = new Set(['failing', 'stale', 'regress', 'loop']);
const HARD_POSITIVE_CODES = new Set(['rerun-fail', 'fixed']);
const CATCH_ALL_GLOBS = new Set(['*', '**', '**/*', '*/**', '**/**', './**', './*']);
const MAX_QUOTE_CHARS = 200;
const MAX_GLOB_LEN = 200;

const GOLDEN_CODE_PATHS = Object.freeze([
  'src/index.js',
  'src/app.ts',
  'app/main.py',
  'pkg/main.go',
  'src/lib.rs',
]);

const GOLDEN_VERIFY_COMMANDS = Object.freeze([
  { exe: 'npm', args: ['test'], cmd: 'npm test' },
  { exe: 'pytest', args: [], cmd: 'pytest' },
  { exe: 'cargo', args: ['test'], cmd: 'cargo test' },
  { exe: 'go', args: ['test', './...'], cmd: 'go test ./...' },
  { exe: 'tsc', args: ['--noEmit'], cmd: 'tsc --noEmit' },
]);

function clampChars(text, max) {
  const chars = Array.from(String(text ?? '').replace(/\s+/g, ' ').trim());
  if (chars.length <= max) return chars.join('');
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`;
}

/**
 * Validate and compile a safe relative glob (no regex, no leading `/`, no `..`, no Windows drive).
 * Supports `*`, `**`, `?`, `{a,b}`.
 * @param {unknown} pattern
 * @returns {(relPath: string) => boolean}
 */
export function compileSafeGlob(pattern) {
  if (typeof pattern !== 'string') throw new Error('glob must be a string');
  const raw = pattern.trim();
  if (!raw || raw.length > MAX_GLOB_LEN) throw new Error('glob length out of bounds');
  if (raw.includes('\0') || raw.includes('\\')) throw new Error('unsafe glob characters');
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) throw new Error('absolute glob not allowed');
  const segments = raw.split('/');
  if (segments.some((s) => s === '..')) throw new Error('parent traversal not allowed in glob');

  // Expand single-level `{a,b}` braces (reject nested braces).
  let depth = 0;
  for (const ch of raw) {
    if (ch === '{') {
      depth += 1;
      if (depth > 1) throw new Error('nested braces not allowed in glob');
    } else if (ch === '}') {
      depth -= 1;
      if (depth < 0) throw new Error('unbalanced braces in glob');
    }
  }
  if (depth !== 0) throw new Error('unbalanced braces in glob');

  let regexBody = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '*') {
      if (raw[i + 1] === '*') {
        if (raw[i + 2] === '/') {
          regexBody += '(?:.*/)?';
          i += 3;
        } else {
          regexBody += '.*';
          i += 2;
        }
      } else {
        regexBody += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      regexBody += '[^/]';
      i += 1;
    } else if (ch === '{') {
      const close = raw.indexOf('}', i + 1);
      const alts = raw.slice(i + 1, close).split(',').map((s) => s.trim());
      if (alts.length === 0 || alts.some((a) => !a || a.includes('/') || a.includes('*') || a.includes('?'))) {
        throw new Error('invalid brace group in glob');
      }
      regexBody += `(?:${alts.map((a) => a.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`;
      i = close + 1;
    } else {
      regexBody += ch.replace(/[.+^$()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }

  const re = new RegExp(`^${regexBody}$`);
  return (relPath) => {
    const p = cleanRel(relPath);
    if (!p || p.startsWith('../')) return false;
    return re.test(p);
  };
}

function hasRegexField(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return false;
  if (obj instanceof RegExp) return true;
  if (Array.isArray(obj)) return obj.some((item) => hasRegexField(item, depth + 1));
  for (const [k, v] of Object.entries(obj)) {
    if (/regex|regexp/i.test(k)) return true;
    if (hasRegexField(v, depth + 1)) return true;
  }
  return false;
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function validateGlobArray(arr, { forbidCatchAll = false } = {}) {
  if (!Array.isArray(arr) || arr.length === 0 || arr.length > 50) {
    return { ok: false, error: 'glob list must be a non-empty array' };
  }
  const matchers = [];
  for (const item of arr) {
    if (!isNonEmptyString(item)) return { ok: false, error: 'glob item must be a non-empty string' };
    const trimmed = item.trim();
    if (forbidCatchAll && CATCH_ALL_GLOBS.has(trimmed)) {
      return { ok: false, error: `catch-all glob forbidden: ${trimmed}` };
    }
    try {
      matchers.push(compileSafeGlob(trimmed));
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'invalid glob' };
    }
  }
  return { ok: true, matchers };
}

/**
 * Deterministic G6 shape check for a rule candidate.
 * @param {object} candidate
 * @returns {{ ok: boolean, error?: string }}
 */
export function validateCandidateShape(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, error: 'candidate must be an object' };
  }
  if (hasRegexField(candidate)) {
    return { ok: false, error: 'regex fields are forbidden' };
  }
  const scope = candidate.scope || 'project';
  if (scope !== 'project' && scope !== 'global') {
    return { ok: false, error: `invalid scope: ${scope}` };
  }
  const type = candidate.type;
  if (!ALLOWED_RULE_TYPE_SET.has(type)) {
    return { ok: false, error: `unsupported rule type: ${type}` };
  }
  const match = candidate.match;
  const effect = candidate.effect;
  if (!match || typeof match !== 'object' || Array.isArray(match)) {
    return { ok: false, error: 'match must be an object' };
  }
  if (!effect || typeof effect !== 'object' || Array.isArray(effect)) {
    return { ok: false, error: 'effect must be an object' };
  }

  if (type === 'verifyCommand') {
    if (!isNonEmptyString(match.exe) && !isNonEmptyString(match.script) && !isNonEmptyString(match.path)) {
      return { ok: false, error: 'verifyCommand requires match.exe, match.script, or match.path' };
    }
    if (match.args !== undefined) {
      const validArgs = typeof match.args === 'string'
        || (Array.isArray(match.args) && match.args.every((a) => typeof a === 'string'));
      if (!validArgs) return { ok: false, error: 'verifyCommand match.args must be string or string[]' };
    }
    if (!['A', 'B', 'none'].includes(effect.tier)) {
      return { ok: false, error: `invalid verifyCommand tier: ${effect.tier}` };
    }
    if (scope === 'global' && effect.tier === 'none') {
      return { ok: false, error: 'global verifyCommand tier cannot be none' };
    }
    return { ok: true };
  }

  if (type === 'probeCommand') {
    if (!isNonEmptyString(match.exe) && !isNonEmptyString(match.path)) {
      return { ok: false, error: 'probeCommand requires match.exe or match.path' };
    }
    if (effect.probe !== true) {
      return { ok: false, error: 'probeCommand effect.probe must be true' };
    }
    return { ok: true };
  }

  if (type === 'pathClass') {
    const globs = validateGlobArray(match.glob, { forbidCatchAll: true });
    if (!globs.ok) return globs;
    if (!['code', 'doc', 'ignore'].includes(effect.class)) {
      return { ok: false, error: `invalid pathClass effect.class: ${effect.class}` };
    }
    return { ok: true };
  }

  if (type === 'runnerCoverage') {
    if (!isNonEmptyString(match.runner)) {
      return { ok: false, error: 'runnerCoverage requires match.runner' };
    }
    const covers = validateGlobArray(effect.covers, { forbidCatchAll: false });
    if (!covers.ok) return { ok: false, error: `invalid runnerCoverage.covers: ${covers.error}` };
    return { ok: true };
  }

  if (type === 'fileDependency') {
    const fromCheck = validateGlobArray(match.from, { forbidCatchAll: true });
    if (!fromCheck.ok) return { ok: false, error: `invalid fileDependency.from: ${fromCheck.error}` };
    const readByCheck = validateGlobArray(effect.readBy, { forbidCatchAll: false });
    if (!readByCheck.ok) return { ok: false, error: `invalid fileDependency.readBy: ${readByCheck.error}` };
    return { ok: true };
  }

  if (type === 'projectMode') {
    if (scope === 'global') {
      return { ok: false, error: 'projectMode is only allowed at project scope' };
    }
    if (match.project !== true) {
      return { ok: false, error: 'projectMode requires match.project === true' };
    }
    if (effect.mode !== 'general' && effect.mode !== 'code') {
      return { ok: false, error: `invalid projectMode effect.mode: ${effect.mode}` };
    }
    return { ok: true };
  }

  return { ok: false, error: 'unknown rule type' };
}

/**
 * Deterministic deduplication key for a candidate rule (matches FR-35 schema convention).
 * @param {object} candidate
 * @returns {string}
 */
export function candidateDedupeKey(candidate) {
  const type = String(candidate?.type || '');
  const m = candidate?.match || {};
  if (type === 'pathClass') {
    const globs = Array.isArray(m.glob) ? [...new Set(m.glob.map((g) => String(g).trim()))].sort() : [];
    return `pathClass:${globs.join(',')}`;
  }
  if (type === 'verifyCommand') {
    const args = Array.isArray(m.args) ? m.args.join(' ') : String(m.args || '');
    return `verifyCommand:${String(m.exe || '').trim()}:${args.trim()}:${String(m.script || '').trim()}:${String(m.path || '').trim()}`;
  }
  if (type === 'probeCommand') {
    return `probeCommand:${String(m.exe || '').trim()}:${String(m.path || '').trim()}`;
  }
  if (type === 'runnerCoverage') {
    return `runnerCoverage:${String(m.runner || '').trim()}`;
  }
  if (type === 'fileDependency') {
    const from = Array.isArray(m.from) ? [...new Set(m.from.map((g) => String(g).trim()))].sort() : [];
    return `fileDependency:${from.join(',')}`;
  }
  if (type === 'projectMode') {
    return 'projectMode:project';
  }
  return `${type}:unknown`;
}

function keySetHasCandidate(keys, candidate) {
  if (!keys) return false;
  const set = keys instanceof Set ? keys : new Set(Array.isArray(keys) ? keys : []);
  if (set.size === 0) return false;
  const scope = candidate.scope || 'project';
  const baseKey = candidateDedupeKey(candidate);
  const probes = [
    baseKey,
    `${scope}:${baseKey}`,
    candidate.dedupeKey,
    candidate.key,
    candidate.id,
  ].filter((k) => typeof k === 'string' && k);

  for (const k of probes) {
    if (set.has(k)) return true;
  }

  // Also detect per-glob overlap for pathClass (e.g. user defined pathClass:**/*.pdf).
  if (candidate.type === 'pathClass' && Array.isArray(candidate.match?.glob)) {
    for (const g of candidate.match.glob) {
      const single = `pathClass:${String(g).trim()}`;
      if (set.has(single) || set.has(`${scope}:${single}`)) return true;
    }
  }
  return false;
}

function hasFeedbackForEntry(entry, feedbackByCauseId) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.wrong === true || entry.userWrong === true || entry.feedback === 'wrong') return true;
  if (!feedbackByCauseId) return false;
  const causeId = entry.causeId;
  const id = entry.id;
  if (feedbackByCauseId instanceof Map) {
    return (Boolean(causeId) && feedbackByCauseId.has(causeId)) || (Boolean(id) && feedbackByCauseId.has(id));
  }
  if (feedbackByCauseId instanceof Set) {
    return (Boolean(causeId) && feedbackByCauseId.has(causeId)) || (Boolean(id) && feedbackByCauseId.has(id));
  }
  if (Array.isArray(feedbackByCauseId)) {
    return feedbackByCauseId.some((f) => (causeId && f?.causeId === causeId) || (id && f?.reminderId === id));
  }
  if (typeof feedbackByCauseId === 'object') {
    return (Boolean(causeId) && Boolean(feedbackByCauseId[causeId])) || (Boolean(id) && Boolean(feedbackByCauseId[id]));
  }
  return false;
}

/**
 * Label one historical reminder log entry for replay (AC-46):
 * - `'false-alarm'` if backed by wrong feedback;
 * - `'hard-positive'` ONLY if `responseCode === 'rerun-fail' || responseCode === 'fixed'`;
 * - `'neutral'` for everything else (`rerun-pass`, `check-pass`, `acknowledged`, `replied`,
 *   `none`, `model-replied`, `pending`, etc.).
 *
 * @param {object} entry
 * @param {Map<string, object> | Set<string> | object[] | Record<string, object>} [feedbackByCauseId]
 * @returns {'false-alarm' | 'hard-positive' | 'neutral'}
 */
export function labelReminderEntry(entry, feedbackByCauseId = new Map()) {
  if (hasFeedbackForEntry(entry, feedbackByCauseId)) return 'false-alarm';
  const code = String(entry?.responseCode || '');
  if (HARD_POSITIVE_CODES.has(code)) return 'hard-positive';
  return 'neutral';
}

function lookupRef(container, ref) {
  if (!container || !ref) return null;
  if (container instanceof Map) return container.get(ref) || null;
  if (typeof container === 'object' && Object.prototype.hasOwnProperty.call(container, ref)) {
    return container[ref] || null;
  }
  return null;
}

/**
 * Validate and sanitize raw JSON returned by the learning LLM.
 * Drops invalid candidates and fabricated `evidence.ref` entries, separates
 * `assistant/message` refs (context-only, never auto-apply hard evidence),
 * clamps quotes to <= 200 chars, and collects verified missEvidence & bugReports.
 *
 * @param {unknown} rawJson
 * @param {{
 *   anchorEvents?: Map<string, object> | Record<string, object>,
 *   feedbackMap?: Map<string, object> | Record<string, object>,
 *   allowedTypes?: readonly string[] | Set<string>,
 * }} [opts]
 */
export function validateModelOutput(
  rawJson,
  {
    anchorEvents = new Map(),
    feedbackMap = new Map(),
    allowedTypes = ALLOWED_RULE_TYPES,
  } = {},
) {
  const allowed = allowedTypes instanceof Set ? allowedTypes : new Set(allowedTypes);
  const candidates = [];
  const dropped = [];
  const missEvidence = [];
  const bugReports = [];

  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    return { candidates, dropped, missEvidence, bugReports };
  }

  for (const raw of Array.isArray(rawJson.candidates) ? rawJson.candidates : []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      dropped.push({ raw, reason: 'not-an-object' });
      continue;
    }
    const scope = raw.scope === 'global' ? 'global' : 'project';
    if (!allowed.has(raw.type)) {
      dropped.push({ raw, reason: 'disallowed-type' });
      continue;
    }
    const normalized = {
      scope,
      type: raw.type,
      match: raw.match,
      effect: raw.effect,
      reason: typeof raw.reason === 'string' ? clampChars(raw.reason, MAX_QUOTE_CHARS) : '',
    };
    const shape = validateCandidateShape(normalized);
    if (!shape.ok) {
      dropped.push({ raw, reason: `invalid-shape:${shape.error}` });
      continue;
    }

    const hardEvidence = [];
    const contextRefs = [];
    let hasFeedbackEvidence = false;

    for (const evItem of Array.isArray(raw.evidence) ? raw.evidence : []) {
      const ref = typeof evItem?.ref === 'string' ? evItem.ref.trim() : '';
      if (!ref) continue;
      const quote = typeof evItem?.quote === 'string' ? clampChars(evItem.quote, MAX_QUOTE_CHARS) : '';

      const fb = lookupRef(feedbackMap, ref);
      if (fb) {
        hasFeedbackEvidence = true;
        hardEvidence.push({ ref, kind: 'feedback', quote });
        continue;
      }

      const ev = lookupRef(anchorEvents, ref);
      if (!ev) continue; // Fabricated ref: drop silently.

      if (ev.type === 'assistant/message' || ev.contextOnly === true) {
        // AC-48: assistant replies are context-only hints, never persisted as hard evidence.
        if (!contextRefs.includes(ref)) contextRefs.push(ref);
      } else {
        hardEvidence.push({ ref, kind: ev.type || 'event', quote });
      }
    }

    if (hardEvidence.length === 0 && contextRefs.length === 0) {
      dropped.push({ raw, reason: 'no-valid-evidence' });
      continue;
    }

    candidates.push({
      ...normalized,
      dedupeKey: candidateDedupeKey(normalized),
      evidence: hardEvidence,
      contextRefs,
      hasFeedbackEvidence,
      contextOnlyEvidence: hardEvidence.length === 0 && contextRefs.length > 0,
    });
  }

  for (const rawMiss of Array.isArray(rawJson.missEvidence) ? rawJson.missEvidence : []) {
    const check = verifyMissEvidence(rawMiss, anchorEvents);
    if (check.ok) {
      missEvidence.push({
        anchorId: check.event.anchorId || (typeof rawMiss.anchorId === 'string' ? rawMiss.anchorId : ''),
        ref: check.ref,
        quote: clampChars(rawMiss.quote, MAX_QUOTE_CHARS),
        note: typeof rawMiss.note === 'string' ? clampChars(rawMiss.note, MAX_QUOTE_CHARS) : '',
      });
    }
  }

  for (const rawBug of Array.isArray(rawJson.bugReports) ? rawJson.bugReports : []) {
    if (!rawBug || typeof rawBug !== 'object') continue;
    const title = typeof rawBug.title === 'string' ? clampChars(rawBug.title, 120) : '';
    const detail = typeof rawBug.detail === 'string' ? clampChars(rawBug.detail, 500) : '';
    if (!title) continue;
    const validEvidence = [];
    for (const evItem of Array.isArray(rawBug.evidence) ? rawBug.evidence : []) {
      const ref = typeof evItem?.ref === 'string' ? evItem.ref.trim() : '';
      if (!ref) continue;
      const fb = lookupRef(feedbackMap, ref);
      const ev = fb ? null : lookupRef(anchorEvents, ref);
      if (!fb && !ev) continue;
      if (ev && (ev.type === 'assistant/message' || ev.contextOnly === true)) {
        validEvidence.push({ ref, quote: '' });
      } else {
        validEvidence.push({
          ref,
          quote: typeof evItem?.quote === 'string' ? clampChars(evItem.quote, MAX_QUOTE_CHARS) : '',
        });
      }
    }
    if (validEvidence.length === 0) continue;
    bugReports.push({ title, detail, evidence: validEvidence });
  }

  return { candidates, dropped, missEvidence, bugReports };
}

function commandMatchesSpec(commandText, match) {
  const cmd = String(commandText || '').trim();
  if (!cmd) return false;
  const tokens = cmd.split(/\s+/).filter(Boolean);
  const first = tokens[0] || '';
  const firstBase = first.split('/').pop() || first;

  if (isNonEmptyString(match.exe)) {
    const wantExe = match.exe.trim();
    if (first !== wantExe && firstBase !== wantExe && !tokens.includes(wantExe)) return false;
  }
  if (match.args !== undefined) {
    const wantArgs = Array.isArray(match.args)
      ? match.args.map((a) => String(a).trim()).filter(Boolean)
      : String(match.args).trim().split(/\s+/).filter(Boolean);
    for (const arg of wantArgs) {
      if (!cmd.includes(arg)) return false;
    }
  }
  if (isNonEmptyString(match.script) && !cmd.includes(match.script.trim())) return false;
  if (isNonEmptyString(match.path) && !cmd.includes(match.path.trim())) return false;
  return true;
}

function entryFiles(entry) {
  const files = [];
  if (Array.isArray(entry?.params?.files)) {
    for (const f of entry.params.files) {
      const rel = cleanRel(f);
      if (rel) files.push(rel);
    }
  }
  if (typeof entry?.params?.file === 'string') {
    const rel = cleanRel(entry.params.file);
    if (rel && !files.includes(rel)) files.push(rel);
  }
  if (files.length === 0 && (entry?.kind === 'gap' || entry?.kind === 'stale') && typeof entry?.key === 'string') {
    const parts = entry.key.split(/[,\s]+/).map(cleanRel).filter((p) => p.includes('.') || p.includes('/'));
    for (const p of parts) if (!files.includes(p)) files.push(p);
  }
  return files;
}

function runnerMatchesEntry(entry, wantRunner) {
  const target = String(wantRunner || '').trim().toLowerCase();
  if (!target) return false;
  const fields = [entry?.params?.runner, entry?.params?.cmd, entry?.key]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim().toLowerCase());
  return fields.some((f) => f === target || f.startsWith(`${target} `) || f.includes(target));
}

/**
 * Determine whether applying `candidate` would suppress reminder log `entry`.
 * @param {object} candidate
 * @param {object} entry
 * @returns {boolean}
 */
function wouldSuppressEntry(candidate, entry) {
  if (!entry || typeof entry !== 'object') return false;
  const kind = String(entry.kind || '');
  const type = candidate.type;
  const match = candidate.match || {};
  const effect = candidate.effect || {};

  if (type === 'projectMode') {
    return effect.mode === 'general' && CODE_REMIND_KINDS.has(kind);
  }

  if (type === 'pathClass') {
    if (effect.class !== 'doc' && effect.class !== 'ignore') return false;
    if (kind !== 'stale' && kind !== 'gap') return false;
    const files = entryFiles(entry);
    if (files.length === 0) return false;
    const matchers = (match.glob || []).map((g) => compileSafeGlob(g));
    return files.every((f) => matchers.some((fn) => fn(f)));
  }

  if (type === 'verifyCommand') {
    if (effect.tier === 'none') {
      if (!RUNNER_REMIND_KINDS.has(kind)) return false;
      return commandMatchesSpec(entry?.params?.cmd || entry?.params?.runner || entry?.key || '', match);
    }
    if (effect.tier === 'B' && (kind === 'stale' || kind === 'failing')) {
      return commandMatchesSpec(entry?.params?.cmd || entry?.params?.runner || entry?.key || '', match);
    }
    if ((effect.tier === 'A' || effect.tier === 'B') && kind === 'gap') {
      return commandMatchesSpec(entry?.params?.cmd || entry?.params?.runner || '', match);
    }
    return false;
  }

  if (type === 'probeCommand') {
    if (effect.probe !== true) return false;
    if (!RUNNER_REMIND_KINDS.has(kind)) return false;
    return commandMatchesSpec(entry?.params?.cmd || entry?.params?.runner || entry?.key || '', match);
  }

  if (type === 'runnerCoverage') {
    if (kind !== 'stale') return false;
    if (!runnerMatchesEntry(entry, match.runner)) return false;
    const files = entryFiles(entry);
    if (files.length === 0) return false;
    const coverMatchers = (effect.covers || []).map((g) => compileSafeGlob(g));
    // Suppresses stale when NONE of the changed files fall under this runner's coverage.
    return files.every((f) => !coverMatchers.some((fn) => fn(f)));
  }

  return false;
}

/**
 * Built-in G5 golden check: standard software paths and standard test runners
 * must not be broken on a clean reference project.
 */
function passesBuiltinGolden(candidate) {
  const type = candidate.type;
  const scope = candidate.scope || 'project';
  const match = candidate.match || {};
  const effect = candidate.effect || {};

  if (type === 'pathClass' && (effect.class === 'doc' || effect.class === 'ignore')) {
    const matchers = (match.glob || []).map((g) => compileSafeGlob(g));
    for (const p of GOLDEN_CODE_PATHS) {
      if (matchers.some((fn) => fn(p))) return false;
    }
  }

  if (scope === 'global' && (type === 'probeCommand' || (type === 'verifyCommand' && effect.tier !== 'A'))) {
    for (const g of GOLDEN_VERIFY_COMMANDS) {
      if (commandMatchesSpec(g.cmd, match)) return false;
    }
  }

  return true;
}

function isTighteningRule(candidate) {
  if (candidate.type === 'pathClass' && candidate.effect?.class === 'code') return true;
  if (candidate.type === 'fileDependency') return true;
  if (candidate.type === 'projectMode' && candidate.effect?.mode === 'code') return true;
  return false;
}

/**
 * Run deterministic safety gates (user-conflict, revocation cooldown, G6, G5, G2)
 * and dual-track routing (`auto-apply` vs `suggestion` vs `watch` vs `reject`).
 *
 * @param {{
 *   candidate: object,
 *   projectId?: string,
 *   reminderLog?: object[],
 *   feedback?: object[],
 *   revokedKeys?: Set<string> | string[],
 *   userKeys?: Set<string> | string[],
 *   goldenCheck?: (candidate: object) => boolean | { ok: boolean },
 * }} params
 * @returns {{
 *   verdict: 'auto-apply' | 'suggestion' | 'watch' | 'reject',
 *   reason: string,
 *   replay: {
 *     fpBefore: number,
 *     fpAfter: number,
 *     hardPosBefore: number,
 *     hardPosAfter: number,
 *     neutralRemoved: number,
 *     sessions: string[],
 *   },
 * }}
 */
export function evaluateCandidate({
  candidate,
  projectId = '',
  reminderLog = [],
  feedback = [],
  revokedKeys = new Set(),
  userKeys = new Set(),
  goldenCheck,
} = {}) {
  const emptyReplay = {
    fpBefore: 0,
    fpAfter: 0,
    hardPosBefore: 0,
    hardPosAfter: 0,
    neutralRemoved: 0,
    sessions: [],
  };

  // G6 shape check must run cleanly before key matching if candidate is malformed,
  // but check user-conflict and revoked-keys right away when candidate has a valid shape.
  const shape = validateCandidateShape(candidate);

  if (candidate && typeof candidate === 'object' && keySetHasCandidate(userKeys, candidate)) {
    return { verdict: 'reject', reason: 'user-rule-conflict', replay: emptyReplay };
  }

  if (candidate && typeof candidate === 'object' && keySetHasCandidate(revokedKeys, candidate)) {
    return { verdict: 'reject', reason: 'recently-revoked', replay: emptyReplay };
  }

  if (!shape.ok) {
    return { verdict: 'reject', reason: 'invalid-shape', replay: emptyReplay };
  }

  // G5 golden check
  if (!passesBuiltinGolden(candidate)) {
    return { verdict: 'reject', reason: 'golden-regression', replay: emptyReplay };
  }
  if (typeof goldenCheck === 'function') {
    const res = goldenCheck(candidate);
    const ok = typeof res === 'boolean' ? res : Boolean(res?.ok);
    if (!ok) {
      return { verdict: 'reject', reason: 'golden-regression', replay: emptyReplay };
    }
  }

  // Build feedback lookup for this project.
  const feedbackByCauseId = new Map();
  for (const fb of Array.isArray(feedback) ? feedback : []) {
    if (!fb || typeof fb !== 'object') continue;
    if (projectId && fb.projectId && fb.projectId !== projectId) continue;
    if (fb.causeId) feedbackByCauseId.set(fb.causeId, fb);
    if (fb.reminderId) feedbackByCauseId.set(fb.reminderId, fb);
  }

  const scopedLog = (Array.isArray(reminderLog) ? reminderLog : []).filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    if (projectId && entry.projectId && entry.projectId !== projectId) return false;
    return true;
  });

  let fpBefore = 0;
  let fpAfter = 0;
  let fpRemoved = 0;
  let hardPosBefore = 0;
  let hardPosAfter = 0;
  let hardPosRemoved = 0;
  let neutralRemoved = 0;
  const sessionsMatched = new Set();

  for (const entry of scopedLog) {
    const label = labelReminderEntry(entry, feedbackByCauseId);
    const suppressed = wouldSuppressEntry(candidate, entry);

    if (label === 'false-alarm') {
      fpBefore += 1;
      if (suppressed) {
        fpRemoved += 1;
        if (entry.sessionId) sessionsMatched.add(entry.sessionId);
      } else {
        fpAfter += 1;
      }
    } else if (label === 'hard-positive') {
      hardPosBefore += 1;
      if (suppressed) {
        hardPosRemoved += 1;
      } else {
        hardPosAfter += 1;
      }
    } else if (suppressed) {
      neutralRemoved += 1;
      if (entry.sessionId) sessionsMatched.add(entry.sessionId);
    }
  }

  const replay = {
    fpBefore,
    fpAfter,
    hardPosBefore,
    hardPosAfter,
    neutralRemoved,
    sessions: [...sessionsMatched],
  };

  // G2: hard positives ONLY (rerun-fail, fixed). Neutral entries (including rerun-pass) do NOT fail G2.
  if (hardPosRemoved > 0) {
    return { verdict: 'reject', reason: 'removes-hard-positive', replay };
  }

  const scope = candidate.scope || 'project';
  const highImpact = candidate.type === 'projectMode' || scope === 'global' || isTighteningRule(candidate);
  const hasFeedbackRef = candidate.hasFeedbackEvidence === true
    || (Array.isArray(candidate.evidence) && candidate.evidence.some((e) => e?.kind === 'feedback' || /^F\d+$/.test(String(e?.ref || ''))));
  const backedByFeedback = fpRemoved >= 1 || hasFeedbackRef;
  const hasAnyEvidence = (Array.isArray(candidate.evidence) && candidate.evidence.length > 0)
    || (Array.isArray(candidate.contextRefs) && candidate.contextRefs.length > 0);
  const contextOnly = candidate.contextOnlyEvidence === true;

  // Dual-track routing (AC-47):
  // 1. High-impact types (projectMode, global scope, tightening) -> always `suggestion` (never auto-apply).
  if (highImpact) {
    if (backedByFeedback || neutralRemoved >= 1 || hasAnyEvidence) {
      return { verdict: 'suggestion', reason: 'high-impact-needs-approval', replay };
    }
    return { verdict: 'watch', reason: 'insufficient-evidence', replay };
  }

  // 2. Safe local project facts:
  if (!contextOnly && fpRemoved >= 1 && (backedByFeedback || sessionsMatched.size >= 2)) {
    return { verdict: 'auto-apply', reason: 'verified-false-alarm-fix', replay };
  }

  if (fpRemoved >= 1 || neutralRemoved >= 1 || contextOnly || (Array.isArray(candidate.contextRefs) && candidate.contextRefs.length > 0)) {
    return { verdict: 'suggestion', reason: 'needs-user-confirmation', replay };
  }

  return { verdict: 'watch', reason: 'no-replay-match', replay };
}

function expandSimpleBraces(pattern) {
  const raw = String(pattern || '').trim();
  if (!raw) return [];
  const open = raw.indexOf('{');
  if (open < 0) return [raw];
  const close = raw.indexOf('}', open + 1);
  if (close < 0) return [raw];
  const prefix = raw.slice(0, open);
  const suffix = raw.slice(close + 1);
  const alts = raw.slice(open + 1, close).split(',').map((s) => s.trim()).filter(Boolean);
  if (alts.length === 0) return [raw];
  return alts.map((alt) => `${prefix}${alt}${suffix}`);
}

function isBuiltinNonCodeGlob(pattern) {
  const branches = expandSimpleBraces(pattern);
  if (branches.length === 0) return false;
  return branches.every((branch) => {
    const raw = String(branch || '').trim();
    const clean = cleanRel(raw);
    if (!clean) return false;
    const segs = clean.split('/');
    if (segs.includes('node_modules') || segs.includes('.git')) return true;
    if (segs[0] === 'docs') return true;
    if (segs.length > 1 && segs.slice(0, -1).some((seg) => BUILTIN_IGNORE_DIRS.has(seg))) return true;
    if (raw.endsWith('/') && BUILTIN_IGNORE_DIRS.has(segs[segs.length - 1])) return true;
    const leaf = segs[segs.length - 1] || '';
    if (!leaf || leaf === '*' || leaf === '**' || leaf.includes('**')) return false;
    const probe = leaf.replace(/\*/g, 'sample').replace(/\?/g, 'a');
    if (probe && !/[*?{}]/.test(probe)) {
      return classifyPath(probe) !== 'code';
    }
    return false;
  });
}

function representativeCommand(match) {
  if (!match || typeof match !== 'object') return '';
  const exe = typeof match.exe === 'string' ? match.exe.trim() : '';
  const args = Array.isArray(match.args)
    ? match.args.map((a) => String(a || '').trim()).filter(Boolean).join(' ')
    : (typeof match.args === 'string' ? match.args.trim() : '');
  const script = typeof match.script === 'string' ? match.script.trim() : '';
  const path = typeof match.path === 'string' ? match.path.trim() : '';
  return [exe, args, script, path].filter(Boolean).join(' ').trim();
}

/**
 * Filter out redundant commonsense rules already covered by built-in defaults:
 * - `verifyCommand` with `tier: 'none'` when `shellCheckTier` does not treat it as a check (e.g. `mkdir`, `ls`, `cd`, `echo`);
 * - `pathClass` with `class: 'doc' | 'ignore'` when built-in `classifyPath` already classifies every glob as non-code/ignored (e.g. `.pdf`, `.pptx`, `.png`, `.md`);
 * - `probeCommand` when the command is already in built-in read-only probes (`INSPECTION_COMMANDS`).
 *
 * @param {object} candidate
 * @returns {boolean}
 */
export function isBuiltinRedundantCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object') return false;
  const type = candidate.type;
  const match = candidate.match && typeof candidate.match === 'object' ? candidate.match : {};
  const effect = candidate.effect && typeof candidate.effect === 'object' ? candidate.effect : {};

  if (type === 'verifyCommand' && effect.tier === 'none') {
    const exe = typeof match.exe === 'string' ? match.exe.trim() : '';
    const script = typeof match.script === 'string' ? match.script.trim() : '';
    const path = typeof match.path === 'string' ? match.path.trim() : '';
    if (exe) {
      const cmd = representativeCommand(match);
      return shellCheckTier(cmd) === '';
    }
    if (script) {
      return shellCheckTier(`npm run ${script}`) === '';
    }
    if (path) {
      const probe = path.includes('/') || path.includes('\\') ? path : `./${path}`;
      return shellCheckTier(probe) === '';
    }
    return false;
  }

  if (type === 'pathClass' && (effect.class === 'doc' || effect.class === 'ignore')) {
    return Array.isArray(match.glob) && match.glob.length > 0 && match.glob.every(isBuiltinNonCodeGlob);
  }

  if (type === 'probeCommand' && effect.probe === true) {
    const cmd = representativeCommand(match);
    return Boolean(cmd) && isPureInspectionCommand(cmd);
  }

  return false;
}

function singleGlobSubsumes(broader, narrower) {
  const b = cleanRel(broader);
  const n = cleanRel(narrower);
  if (!b || !n) return false;
  if (b === n) return true;

  // `dir/**` subsumes anything under `dir/` (e.g. `tmp/**` subsumes `tmp/*.ps1`, `tmp/a/b.py`).
  if (b.endsWith('/**')) {
    const prefix = b.slice(0, -2); // includes trailing `/`
    if (n.startsWith(prefix)) return true;
  }

  // `dir/*` subsumes any single-segment entry under `dir/` without nested `/` or `**`.
  if (b.endsWith('/*')) {
    const prefix = b.slice(0, -1); // includes trailing `/`
    if (n.startsWith(prefix)) {
      const rest = n.slice(prefix.length);
      if (rest && !rest.includes('/') && !rest.includes('**')) return true;
    }
  }

  // `**/tail` subsumes `tail`, `dir/tail`, and for `**/*.ext` any path ending in `.ext`.
  if (b.startsWith('**/')) {
    const tail = b.slice(3);
    if (n === tail || n.endsWith(`/${tail}`)) return true;
    if (tail.startsWith('*.') && !tail.includes('/')) {
      const ext = tail.slice(1); // `.ext`
      if (n.endsWith(ext) && !ext.includes('*') && !ext.includes('?')) return true;
    }
  }

  return false;
}

/**
 * Whether glob `broader` safely subsumes every path matched by glob `narrower`.
 * @param {string} broader
 * @param {string} narrower
 * @returns {boolean}
 */
export function globSubsumes(broader, narrower) {
  const bBranches = expandSimpleBraces(broader);
  const nBranches = expandSimpleBraces(narrower);
  if (bBranches.length === 0 || nBranches.length === 0) return false;
  return nBranches.every((nb) => bBranches.some((bb) => singleGlobSubsumes(bb, nb)));
}

function normalizeArgsList(args) {
  if (Array.isArray(args)) return args.map((a) => String(a || '').trim()).filter(Boolean);
  if (typeof args === 'string' && args.trim()) return args.trim().split(/\s+/).filter(Boolean);
  return [];
}

/**
 * Whether `broader` rule/candidate safely subsumes `narrower` within the same (or wider) scope.
 * @param {object} broader
 * @param {object} narrower
 * @returns {boolean}
 */
export function ruleSubsumes(broader, narrower) {
  if (!broader || !narrower || typeof broader !== 'object' || typeof narrower !== 'object') return false;
  if (broader.type !== narrower.type) return false;

  const bScope = broader.scope === 'global' ? 'global' : 'project';
  const nScope = narrower.scope === 'global' ? 'global' : 'project';
  if (bScope === 'project' && nScope === 'global') return false;
  if (bScope === 'project' && nScope === 'project' && broader.projectId && narrower.projectId && broader.projectId !== narrower.projectId) {
    return false;
  }

  const bm = broader.match && typeof broader.match === 'object' ? broader.match : {};
  const nm = narrower.match && typeof narrower.match === 'object' ? narrower.match : {};
  const be = broader.effect && typeof broader.effect === 'object' ? broader.effect : {};
  const ne = narrower.effect && typeof narrower.effect === 'object' ? narrower.effect : {};

  if (broader.type === 'pathClass') {
    if (be.class !== ne.class) return false;
    const bGlobs = Array.isArray(bm.glob) ? bm.glob : [];
    const nGlobs = Array.isArray(nm.glob) ? nm.glob : [];
    if (bGlobs.length === 0 || nGlobs.length === 0) return false;
    return nGlobs.every((ng) => bGlobs.some((bg) => globSubsumes(bg, ng)));
  }

  if (broader.type === 'verifyCommand') {
    if (be.tier !== ne.tier) return false;
    const bExe = typeof bm.exe === 'string' ? bm.exe.trim().toLowerCase() : '';
    const nExe = typeof nm.exe === 'string' ? nm.exe.trim().toLowerCase() : '';
    if (bExe && bExe !== nExe) return false;
    const bArgs = normalizeArgsList(bm.args);
    const nArgs = normalizeArgsList(nm.args);
    if (bArgs.length > 0 && !bArgs.every((a) => nArgs.includes(a))) return false;
    const bScript = typeof bm.script === 'string' ? bm.script.trim() : '';
    const nScript = typeof nm.script === 'string' ? nm.script.trim() : '';
    if (bScript && bScript !== nScript) return false;
    const bPath = typeof bm.path === 'string' ? bm.path.trim() : '';
    const nPath = typeof nm.path === 'string' ? nm.path.trim() : '';
    if (bPath && nPath !== bPath) return false;
    return Boolean(bExe || bArgs.length || bScript || bPath);
  }

  if (broader.type === 'probeCommand') {
    if (be.probe !== true || ne.probe !== true) return false;
    const bExe = typeof bm.exe === 'string' ? bm.exe.trim().toLowerCase() : '';
    const nExe = typeof nm.exe === 'string' ? nm.exe.trim().toLowerCase() : '';
    if (bExe && bExe !== nExe) return false;
    const bPath = typeof bm.path === 'string' ? bm.path.trim() : '';
    const nPath = typeof nm.path === 'string' ? nm.path.trim() : '';
    if (bPath && nPath !== bPath) return false;
    return Boolean(bExe || bPath);
  }

  if (broader.type === 'projectMode') {
    return be.mode === ne.mode;
  }

  return candidateDedupeKey(broader) === candidateDedupeKey(narrower)
    && JSON.stringify(be) === JSON.stringify(ne);
}

/**
 * Filter out candidates subsumed by `existingRules` or by a broader candidate in the same batch.
 * @param {object[]} candidates
 * @param {object[]} [existingRules]
 * @returns {object[]}
 */
export function dedupeSubsumedCandidates(candidates, existingRules = []) {
  const list = Array.isArray(candidates) ? candidates : [];
  const activeExisting = (Array.isArray(existingRules) ? existingRules : []).filter((r) => r && r.enabled !== false);

  const notCoveredByExisting = list.filter(
    (cand) => !activeExisting.some((existing) => ruleSubsumes(existing, cand)),
  );

  const kept = [];
  for (let i = 0; i < notCoveredByExisting.length; i += 1) {
    const cand = notCoveredByExisting[i];
    let dropped = false;
    for (let j = 0; j < notCoveredByExisting.length; j += 1) {
      if (i === j) continue;
      const other = notCoveredByExisting[j];
      if (!ruleSubsumes(other, cand)) continue;
      const mutual = ruleSubsumes(cand, other);
      if (!mutual || j < i) {
        dropped = true;
        break;
      }
    }
    if (!dropped) kept.push(cand);
  }
  return kept;
}
