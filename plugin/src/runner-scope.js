/**
 * Built-in single-language checker path coverage (FR-34 / AC-41).
 *
 * Prevents language-specific checkers (e.g. `python -m py_compile`, `tsc`, `cargo`, `go`)
 * from being marked stale by unrelated edits (such as generated charts or other languages).
 * Unknown runners default to covering all code paths. Synchronous and zero-I/O.
 */

import { cleanRel } from './files.js';

function basenameOf(rel) {
  const idx = rel.lastIndexOf('/');
  return idx >= 0 ? rel.slice(idx + 1) : rel;
}

function matchPythonPath(rel) {
  const base = basenameOf(rel).toLowerCase();
  return (
    /\.(?:py|pyi)$/.test(base) ||
    base === 'pyproject.toml' ||
    base === 'setup.cfg' ||
    base === 'setup.py' ||
    /^requirements[^/]*\.txt$/.test(base)
  );
}

function matchTypeScriptPath(rel) {
  const base = basenameOf(rel).toLowerCase();
  return (
    /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(base) ||
    base === 'package.json' ||
    /^tsconfig[^/]*\.json$/.test(base)
  );
}

function matchRustPath(rel) {
  const base = basenameOf(rel).toLowerCase();
  return /\.rs$/.test(base) || base === 'cargo.toml' || base === 'cargo.lock' || base === 'build.rs';
}

function matchGoPath(rel) {
  const base = basenameOf(rel).toLowerCase();
  return /\.go$/.test(base) || base === 'go.mod' || base === 'go.sum';
}

export const BUILTIN_RUNNER_COVERS = Object.freeze({
  python: Object.freeze({
    runners: Object.freeze([
      'python -m py_compile',
      'python3 -m py_compile',
      'py_compile',
      'compileall',
      'ruff',
      'mypy',
      'flake8',
      'pylint',
      'pyright',
      'basedpyright',
      'ty',
      'pyrefly',
      'bandit',
      'pytest',
      'unittest',
    ]),
    extensions: Object.freeze(['.py', '.pyi']),
    files: Object.freeze(['pyproject.toml', 'setup.cfg', 'setup.py', 'requirements*.txt']),
    match: matchPythonPath,
  }),
  typescript: Object.freeze({
    runners: Object.freeze(['tsc', 'tsgo', 'tsgolint', 'oxfmt', 'dprint', 'knip']),
    extensions: Object.freeze(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']),
    files: Object.freeze(['tsconfig*.json', 'package.json']),
    match: matchTypeScriptPath,
  }),
  rust: Object.freeze({
    runners: Object.freeze(['cargo', 'clippy']),
    extensions: Object.freeze(['.rs']),
    files: Object.freeze(['Cargo.toml', 'Cargo.lock', 'build.rs']),
    match: matchRustPath,
  }),
  go: Object.freeze({
    runners: Object.freeze(['go', 'gotestsum', 'golangci-lint', 'staticcheck']),
    extensions: Object.freeze(['.go']),
    files: Object.freeze(['go.mod', 'go.sum']),
    match: matchGoPath,
  }),
});

const PYTHON_CHECKER_MODULES = new Set([
  'py_compile',
  'compileall',
  'ruff',
  'mypy',
  'flake8',
  'pylint',
  'pyright',
  'basedpyright',
  'ty',
  'pyrefly',
  'bandit',
  'pytest',
  'unittest',
]);

const TS_JS_CHECKER_EXES = new Set([
  'tsc',
  'tsgo',
  'tsgolint',
  'oxfmt',
  'dprint',
  'knip',
]);

function normalizeExe(tok) {
  const base = String(tok || '').replace(/\\/g, '/').split('/').pop() || '';
  return base.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '');
}

function isPythonExe(exe) {
  return exe === 'py' || /^python(?:\d+(?:\.\d+)*)?$/.test(exe);
}

function resolveBuiltinScope(runnerSig) {
  const raw = String(runnerSig || '').trim();
  if (!raw) return null;
  const tokens = raw.split(/\s+/).filter(Boolean);
  let idx = 0;
  while (
    idx < tokens.length &&
    (/^[a-zA-Z_][a-zA-Z0-9_]*=/.test(tokens[idx]) || /^\$env:/i.test(tokens[idx]) || tokens[idx].toLowerCase() === 'env')
  ) {
    idx += 1;
  }
  if (idx >= tokens.length) return null;

  const head = normalizeExe(tokens[idx]);
  const arg1 = (tokens[idx + 1] || '').toLowerCase();
  const arg2 = (tokens[idx + 2] || '').toLowerCase();

  if (PYTHON_CHECKER_MODULES.has(head)) return BUILTIN_RUNNER_COVERS.python;
  if (isPythonExe(head) && arg1 === '-m' && arg2) {
    const modRoot = arg2.split('.')[0];
    if (PYTHON_CHECKER_MODULES.has(modRoot)) return BUILTIN_RUNNER_COVERS.python;
  }

  if (TS_JS_CHECKER_EXES.has(head)) return BUILTIN_RUNNER_COVERS.typescript;
  if ((head === 'npx' || head === 'bunx' || head === 'pnpx') && TS_JS_CHECKER_EXES.has(normalizeExe(arg1))) {
    return BUILTIN_RUNNER_COVERS.typescript;
  }
  if ((head === 'pnpm' || head === 'yarn' || head === 'bun') && TS_JS_CHECKER_EXES.has(normalizeExe(arg1))) {
    return BUILTIN_RUNNER_COVERS.typescript;
  }
  if ((head === 'npm' || head === 'pnpm' || head === 'yarn') && arg1 === 'exec' && TS_JS_CHECKER_EXES.has(normalizeExe(arg2))) {
    return BUILTIN_RUNNER_COVERS.typescript;
  }

  if (head === 'cargo' || head === 'clippy' || head === 'cargo-clippy' || head === 'clippy-driver') {
    return BUILTIN_RUNNER_COVERS.rust;
  }

  if (head === 'go' || head === 'gotestsum' || head === 'golangci-lint' || head === 'staticcheck') {
    return BUILTIN_RUNNER_COVERS.go;
  }

  return null;
}

/**
 * Determine whether `runnerSig` covers `relPath`.
 * - Normalizes `relPath`; empty paths return `false`.
 * - If `ruleCheck(runnerSig, normalizedRelPath)` returns a boolean, it takes precedence.
 * - Built-in single-language checkers match only their language/config files.
 * - Unknown runners default to `true` (covers all code paths).
 * @param {string} runnerSig
 * @param {string} relPath
 * @param {(sig: string, rel: string) => (boolean | null | undefined)} [ruleCheck]
 * @returns {boolean}
 */
export function runnerCoversPath(runnerSig, relPath, ruleCheck) {
  const p = cleanRel(relPath);
  if (!p) return false;
  if (typeof ruleCheck === 'function') {
    try {
      const ruled = ruleCheck(runnerSig, p);
      if (typeof ruled === 'boolean') return ruled;
    } catch {
      // Fall back to built-in matching if rule evaluation throws.
    }
  }
  const scope = resolveBuiltinScope(runnerSig);
  if (!scope) return true;
  return scope.match(p);
}
