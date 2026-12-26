/**
 * Per-session file changes (SPEC §2.8.1, P25): who changed which file, when.
 *
 * Three sources, by reliability:
 * - `write` / `edit` tools: exact path and time. `tool/call.arguments.file_path` (as the
 *   model wrote it) at call time; the host's after-execute hook later gives the normalized absolute
 *   `path`. A failed call removes its touch again.
 * - `workspace/changes` (per-turn git diff): exact paths incl. bash edits, at turn end, web /
 *   desktop live sessions only (`via: 'turn-diff'`).
 * - bash command text: best effort (`sed -i`, `>` / `>>`, `mv`, `cp`, `tee`), `via: 'bash-guess'`.
 *   Never used for conflict warnings, only as a helper for stale checks.
 *
 * Paths are stored relative to the project (worktree) root; an absolute path outside the
 * root is dropped. Ignored: `node_modules/`, `.git/` and entries of the root `.gitignore`.
 * Everything here is synchronous and does no I/O except the lazy, cached root / .gitignore
 * lookups (`createRootResolver`), which run off the hook path.
 */

import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const MAX_FILE_TOUCHES = 200;
export const FILE_TOOL_NAMES = Object.freeze(new Set(['write', 'edit']));
const DOC_EXT = /\.(?:md|mdx|txt|rst|adoc|mdc)$/i;
export const NON_CODE_EXT = /\.(?:pdf|png|jpg|jpeg|gif|webp|bmp|tiff|tif|ico|svg|psd|ai|fig|sketch|pptx|ppt|docx|doc|xlsx|xls|csv|tsv|zip|tar|gz|tgz|bz2|xz|7z|rar|mp4|mov|avi|mkv|mp3|wav|flac|ogg|ttf|otf|woff|woff2|eot|bin|exe|dll|so|dylib|dmg|pkg|wasm|parquet|feather|arrow)$/i;

/**
 * Built-in ignored directories (AI agent / IDE config, scratch/temp dirs, vendor & standard
 * build/cache outputs). Evaluated after `ruleClassify` so declarative rules can still override.
 */
export const BUILTIN_IGNORE_DIRS = Object.freeze(
  new Set([
    // AI Agent / IDE config & temp/scratch dirs
    '.claude',
    '.cursor',
    '.codex',
    '.windsurf',
    '.roo',
    '.cline',
    '.kiro',
    '.gemini',
    '.dsh',
    '.vscode',
    '.idea',
    'tmp',
    'temp',
    '.tmp',
    '.scratch',
    'scratch',
    'test-results',
    'playwright-report',
    // Vendor & standard build/cache dirs
    'Pods',
    'bower_components',
    '.venv',
    'venv',
    '__pycache__',
    '.pytest_cache',
    '.mypy_cache',
    '.ruff_cache',
    '.tox',
    '.nox',
    'dist',
    'build',
    'out',
    'coverage',
    '.next',
    '.nuxt',
    '.vite',
    '.turbo',
    '.cache',
  ]),
);

/** Built-in ignored generated / log / temp / backup / swap extensions (evaluated after `ruleClassify`). */
export const BUILTIN_IGNORE_EXT = /(?:\.min\.(?:js|css)|\.(?:map|log|bak|tmp|swp|swo|orig|pid))$/i;

/** Built-in ignored OS metadata filenames (lowercase). */
const BUILTIN_IGNORE_FILES = Object.freeze(new Set(['.ds_store']));

/** Built-in non-code doc, agent-rule, and ignore/editor config basenames (lowercase). */
export const BUILTIN_DOC_FILES = Object.freeze(
  new Set([
    // Non-.md AI agent rule files
    '.cursorrules',
    '.windsurfrules',
    '.roorules',
    '.clinerules',
    // Extensionless pure documentation files
    'license',
    'licence',
    'notice',
    'authors',
    'changelog',
    // Ignore & editor config files
    '.gitignore',
    '.gitattributes',
    '.editorconfig',
    '.prettierignore',
    '.eslintignore',
  ]),
);

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Forward-slash form, no leading `./`, no trailing slash. */
export function cleanRel(p) {
  let s = String(p || '').replace(/\\/g, '/').trim();
  while (s.startsWith('./')) s = s.slice(2);
  return s.replace(/\/+$/, '');
}

/**
 * A path as given by a tool (absolute, or relative to the session's cwd), made relative
 * to the project root. Returns '' when it is outside the root or unusable.
 * @param {string} raw
 * @param {{ cwd?: string, root?: string }} where
 */
export function toProjectRelative(raw, { cwd = '', root = '' } = {}) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.includes('\0')) return '';
  const base = root || cwd;
  if (!base) return isAbsolute(text) || text.startsWith('~') ? '' : cleanRel(text);
  if (text.startsWith('~')) return '';
  const abs = isAbsolute(text) ? resolve(text) : resolve(cwd || base, text);
  const rel = relative(resolve(base), abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return '';
  return cleanRel(rel.split(sep).join('/'));
}

/**
 * `doc` (prose & non-code output artifacts), `code` (everything else) or null (ignored / unusable).
 * An optional `ruleClassify(rel)` callback can return `'code' | 'doc' | 'ignore'` to override builtins.
 * @param {string} rel
 * @param {(rel: string) => boolean} [isIgnored]
 * @param {(rel: string) => ('code' | 'doc' | 'ignore' | null | undefined)} [ruleClassify]
 * @returns {'code' | 'doc' | null}
 */
export function classifyPath(rel, isIgnored, ruleClassify) {
  const p = cleanRel(rel);
  if (!p || p === '..' || p.startsWith('../')) return null;
  const parts = p.split('/');
  if (parts.includes('node_modules') || parts.includes('.git')) return null;
  if (typeof isIgnored === 'function' && isIgnored(p)) return null;
  if (typeof ruleClassify === 'function') {
    let ruled;
    try {
      ruled = ruleClassify(p);
    } catch {
      ruled = null;
    }
    if (ruled === 'ignore') return null;
    if (ruled === 'doc') return 'doc';
    if (ruled === 'code') return 'code';
  }
  if (parts.length > 1 && parts.slice(0, -1).some((seg) => BUILTIN_IGNORE_DIRS.has(seg))) return null;
  const base = parts[parts.length - 1] || '';
  const baseLower = base.toLowerCase();
  if (BUILTIN_IGNORE_FILES.has(baseLower) || BUILTIN_IGNORE_EXT.test(base)) return null;
  if (
    DOC_EXT.test(p) ||
    NON_CODE_EXT.test(p) ||
    parts[0] === 'docs' ||
    BUILTIN_DOC_FILES.has(baseLower) ||
    baseLower.startsWith('.aider')
  ) {
    return 'doc';
  }
  return 'code';
}

/** Whether a relative path is a hand-off doc (project root or `docs/`, `.md`) — relay response. */
export function isHandoffDoc(rel) {
  const p = cleanRel(rel);
  if (!/\.md$/i.test(p)) return false;
  const parts = p.split('/');
  return parts.length === 1 || (parts.length === 2 && parts[0] === 'docs');
}

/** The `file_path` of a `write` / `edit` tool call, or ''. */
export function fileToolPathOf(data) {
  if (!data || !FILE_TOOL_NAMES.has(data.name)) return '';
  const args = parseArgs(data.arguments);
  const p = typeof args.file_path === 'string' ? args.file_path : (typeof args.path === 'string' ? args.path : '');
  return p.trim();
}

function unquote(tok) {
  return tok.replace(/^['"]|['"]$/g, '');
}

/**
 * Best-effort paths a bash command writes (`via: 'bash-guess'`). Shell syntax is not
 * parsed; tokens that look like options, variables, globs or devices are skipped.
 * @param {string} command
 * @returns {string[]}
 */
export function guessBashWrites(command) {
  const out = new Set();
  const text = String(command || '');
  if (!text) return [];
  const usable = (t) => t && !t.startsWith('-') && !/[$*?`(){}|;&<>]/.test(t) && !t.startsWith('/dev/') && t !== '/dev/null';
  for (const m of text.matchAll(/(?:^|[^0-9&>])>>?\s*([^\s;&|<>]+)/g)) {
    const t = unquote(m[1]);
    if (usable(t)) out.add(t);
  }
  for (const segment of text.split(/&&|\|\||;|\|/)) {
    const tokens = segment.trim().split(/\s+/).map(unquote).filter(Boolean);
    const head = tokens[0] || '';
    const args = tokens.slice(1).filter((t) => !t.startsWith('-'));
    if (head === 'sed' && tokens.some((t) => /^-i/.test(t) || t === '--in-place')) {
      const files = args.slice(1);
      for (const t of files) if (usable(t)) out.add(t);
    } else if ((head === 'mv' || head === 'cp') && args.length >= 2) {
      const dest = args[args.length - 1];
      if (usable(dest)) out.add(dest);
      if (head === 'mv') for (const t of args.slice(0, -1)) if (usable(t)) out.add(t);
    } else if (head === 'tee') {
      for (const t of args) if (usable(t)) out.add(t);
    }
  }
  return [...out].slice(0, 10);
}

/**
 * Record one touch on a record's `files` list (sliding window of 200, newest last).
 * The same path in the same turn from the same call is merged.
 * @returns {object | null} the stored touch
 */
export function addTouch(list, touch, max = MAX_FILE_TOUCHES, onEvicted = null) {
  if (!touch?.path) return null;
  const existing = list.findIndex((t) => t.path === touch.path && t.turn === touch.turn && t.via === touch.via && (t.callId || '') === (touch.callId || ''));
  if (existing >= 0) list.splice(existing, 1);
  list.push(touch);
  if (list.length > max) {
    const evicted = list.splice(0, list.length - max);
    if (onEvicted) evicted.forEach(onEvicted);
  }
  return touch;
}

/** Drop the touches a failed `write` / `edit` call recorded. */
export function dropCallTouches(list, callId) {
  if (!callId) return false;
  let changed = false;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].callId === callId) {
      list.splice(i, 1);
      changed = true;
    }
  }
  return changed;
}

/**
 * Minimal `.gitignore` matcher for the root file: blank lines, comments and negations are
 * skipped; `dir/` matches that directory anywhere (or at the root when anchored); `*` and
 * `?` glob within one segment, `**` across segments.
 * @param {string} text
 * @returns {(rel: string) => boolean}
 */
export function compileGitignore(text) {
  const rules = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    let pat = line;
    const dirOnly = pat.endsWith('/');
    if (dirOnly) pat = pat.replace(/\/+$/, '');
    const anchored = pat.startsWith('/') || pat.includes('/');
    pat = pat.replace(/^\//, '');
    const body = pat
      .split('**')
      .map((piece) => piece.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
      .join('.*');
    const re = anchored ? new RegExp(`^${body}(?:/.*)?$`) : new RegExp(`(?:^|/)${body}(?:/.*)?$`);
    rules.push({ re, dirOnly });
  }
  if (rules.length === 0) return () => false;
  return (rel) => {
    const p = cleanRel(rel);
    return rules.some(({ re, dirOnly }) => {
      if (!re.test(p)) return false;
      // a directory rule must match a parent directory, not the file itself
      return !dirOnly || p.split('/').length > 1;
    });
  };
}

/**
 * Worktree roots and `.gitignore` matchers, resolved lazily and cached per directory.
 * `rootOf(cwd)` returns the cached root synchronously (cwd until resolved) and kicks off
 * the lookup; `ignoredFor(root)` returns the cached matcher (none until loaded).
 */
export function createRootResolver({ ttlMs = 10 * 60 * 1000, now = Date.now } = {}) {
  const roots = new Map();
  const ignores = new Map();

  async function findRoot(dir) {
    let cur = resolve(dir);
    for (let i = 0; i < 64; i += 1) {
      try {
        await stat(join(cur, '.git'));
        return cur;
      } catch {
        // keep walking up
      }
      const up = dirname(cur);
      if (up === cur) break;
      cur = up;
    }
    return resolve(dir);
  }

  async function loadIgnore(root) {
    try {
      const text = await readFile(join(root, '.gitignore'), 'utf8');
      ignores.set(root, { at: now(), match: compileGitignore(text.slice(0, 256 * 1024)) });
    } catch {
      ignores.set(root, { at: now(), match: () => false });
    }
  }

  function rootOf(cwd) {
    if (!cwd) return '';
    const hit = roots.get(cwd);
    if (hit && (hit.pending || now() - hit.at < ttlMs)) return hit.root || cwd;
    roots.set(cwd, { root: hit?.root || '', at: now(), pending: true });
    findRoot(cwd).then((root) => {
      roots.set(cwd, { root, at: now(), pending: false });
      if (!ignores.has(root)) loadIgnore(root);
    }, () => roots.set(cwd, { root: cwd, at: now(), pending: false }));
    while (roots.size > 512) roots.delete(roots.keys().next().value);
    return hit?.root || cwd;
  }

  function ignoredFor(root) {
    const hit = ignores.get(root);
    if (!hit) {
      if (root) {
        ignores.set(root, { at: now(), match: () => false });
        loadIgnore(root);
      }
      return () => false;
    }
    if (now() - hit.at > ttlMs) loadIgnore(root);
    return hit.match;
  }

  /** Test hook: resolve now (await before asserting). */
  async function prime(cwd) {
    const root = await findRoot(cwd);
    roots.set(cwd, { root, at: now(), pending: false });
    await loadIgnore(root);
    return root;
  }

  return { rootOf, ignoredFor, prime };
}
