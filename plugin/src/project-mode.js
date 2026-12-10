/**
 * Project work mode & per-project reminder policy (FR-33 / AC-40).
 *
 * Splits the 8 reminder kinds into general collaboration (`conflict`, `relay`, `recon`,
 * `loop`) and code verification (`failing`, `gap`, `stale`, `regress`). Projects without a
 * software manifest default to `'general'` mode in `'auto'`, silencing code verification
 * reminders while keeping collaboration reminders active.
 */

import { readdir } from 'node:fs/promises';

export const PROJECT_MODES = Object.freeze(['auto', 'code', 'general']);

export const CODE_REMIND_KINDS = Object.freeze(new Set(['failing', 'gap', 'stale', 'regress']));

export const GENERAL_REMIND_KINDS = Object.freeze(new Set(['conflict', 'relay', 'recon', 'loop']));

export const CODE_MANIFEST_FILES = Object.freeze(
  new Set([
    'package.json',
    'pyproject.toml',
    'setup.py',
    'setup.cfg',
    'requirements.txt',
    'Cargo.toml',
    'go.mod',
    'pom.xml',
    'build.gradle',
    'build.gradle.kts',
    'CMakeLists.txt',
    'Makefile',
    'justfile',
    'composer.json',
    'Gemfile',
    'deno.json',
    'deno.jsonc',
    'mix.exs',
    'Package.swift',
    'pubspec.yaml',
    'stack.yaml',
    'build.zig',
    'meson.build',
    'tsconfig.json',
    'flake.nix',
    'shell.nix',
    'MODULE.bazel',
    'WORKSPACE',
    'BUILD.bazel',
    'build.sbt',
    'deps.edn',
    'project.clj',
  ]),
);

const CODE_MANIFEST_LOWER = new Set([...CODE_MANIFEST_FILES].map((name) => name.toLowerCase()));

function isCodeManifestName(name) {
  if (typeof name !== 'string' || !name) return false;
  const lower = name.toLowerCase();
  if (CODE_MANIFEST_LOWER.has(lower)) return true;
  if (lower.length > 7 && (lower.endsWith('.csproj') || lower.endsWith('.fsproj') || lower.endsWith('.vbproj'))) {
    return true;
  }
  if (lower.length > 4 && lower.endsWith('.sln')) return true;
  return false;
}

function isCodeManifestDirName(name) {
  if (typeof name !== 'string' || !name) return false;
  const lower = name.toLowerCase();
  if (lower.length > 10 && lower.endsWith('.xcodeproj')) return true;
  if (lower.length > 12 && lower.endsWith('.xcworkspace')) return true;
  return false;
}

/**
 * 0-token local heuristic: inspects project root directories for software manifest files.
 * Never throws; inaccessible or missing roots are skipped.
 * @param {string | string[]} roots
 * @returns {Promise<'code' | 'general'>}
 */
export async function detectProjectMode(roots) {
  const list = Array.isArray(roots) ? roots : typeof roots === 'string' ? [roots] : [];
  for (const raw of list) {
    const dir = typeof raw === 'string' ? raw.trim() : '';
    if (!dir) continue;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry) continue;
      if (typeof entry.isDirectory === 'function' && entry.isDirectory()) {
        if (isCodeManifestDirName(entry.name)) return 'code';
        continue;
      }
      if (isCodeManifestName(entry.name)) return 'code';
    }
  }
  return 'general';
}

/**
 * Resolve effective project mode with strict precedence:
 * manual choice (`'code' | 'general'`) > rule mode > detected mode.
 * @param {string | null | undefined} manualMode
 * @param {string | null | undefined} detectedMode
 * @param {string | null | undefined} [ruleMode]
 * @returns {'code' | 'general'}
 */
export function effectiveProjectMode(manualMode, detectedMode, ruleMode) {
  if (manualMode === 'code' || manualMode === 'general') return manualMode;
  if (ruleMode === 'code' || ruleMode === 'general') return ruleMode;
  return detectedMode === 'code' ? 'code' : 'general';
}

/**
 * Apply the project's effective mode onto the global effective reminder configuration.
 * In `'general'` mode, disables every kind in `CODE_REMIND_KINDS` while keeping
 * `GENERAL_REMIND_KINDS` untouched (returns a shallow copy, never mutates input).
 * @template T
 * @param {T} globalRemind
 * @param {'code' | 'general' | string} effectiveMode
 * @returns {T}
 */
export function effectiveProjectRemind(globalRemind, effectiveMode) {
  if (!globalRemind || typeof globalRemind !== 'object') return globalRemind;
  if (effectiveMode === 'code') return globalRemind;
  if (effectiveMode === 'general') {
    const types = { ...(globalRemind.types || {}) };
    for (const kind of CODE_REMIND_KINDS) types[kind] = false;
    return { ...globalRemind, types };
  }
  return globalRemind;
}
