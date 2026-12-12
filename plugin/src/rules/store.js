/**
 * Persistent declarative rules store (SPEC 0.2.x FR-35, FR-39 X23, AC-43, AC-44).
 *
 * Storage layout (strictly under `${DSH_HOME}/storages/dsh-slate/v3/rules/`):
 *   global.json               global user + learned rules
 *   projects/<projectId>.json per-project user + learned rules
 *   history.jsonl             append-only audit & revert log (capped at 2000 lines; trimmed
 *                             lines become one `checkpoint` line per scope)
 *
 * Repository rules (`<projectRoot>/.dsh/slate-rules.json`) are strictly read-only.
 */

import { appendFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { acquireFileLock, resolveStorageRoot, writeAtomicJson } from '../store.js';
import {
  RULES_MAX_BYTES,
  RULES_MAX_COUNT,
  RULES_SCHEMA,
  ruleDedupeKey,
  validateRule,
  validateRulesFile,
} from './schema.js';

export const HISTORY_MAX_LINES = 2000;
export const DEFAULT_REVOKE_WINDOW_MS = 30 * 86400_000;

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isSafeProjectId(projectId) {
  if (typeof projectId !== 'string' || !projectId || projectId.length > 128) return false;
  if (projectId === '.' || projectId === '..' || projectId.includes('..')) return false;
  for (let i = 0; i < projectId.length; i++) {
    const c = projectId.charCodeAt(i);
    const ok =
      (c >= 48 && c <= 57) ||
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      c === 46 || // .
      c === 95 || // _
      c === 45; // -
    if (!ok) return false;
  }
  return true;
}

function emptyDoc() {
  return {
    schema: RULES_SCHEMA,
    version: 0,
    updatedAt: null,
    rules: [],
    invalid: [],
    fileError: false,
  };
}

function cloneDoc(doc, extra = {}) {
  return {
    schema: RULES_SCHEMA,
    version: doc.version ?? 0,
    updatedAt: doc.updatedAt ?? null,
    rules: structuredClone(doc.rules || []),
    invalid: structuredClone(doc.invalid || []),
    fileError: false,
    ...extra,
  };
}

function historyScopeKey(entry) {
  return entry.scope === 'global' ? 'global' : `project:${entry.projectId || ''}`;
}

function isSnapshotEntry(entry) {
  return (entry.action === 'revert-to' || entry.action === 'checkpoint') && Array.isArray(entry.learnedRules);
}

/**
 * Replay one scope's history entries (file order) into the learned-rule map.
 * `revert-to` and `checkpoint` entries carry a full learned-rule snapshot and reset the map.
 * @param {object[]} entries
 * @returns {Map<string, object>}
 */
function replayLearned(entries) {
  let learnedMap = new Map();
  for (const ev of entries) {
    if (ev.action === 'add' || ev.action === 'replace') {
      if (ev.rule && typeof ev.rule === 'object') {
        if (ev.rule.source?.kind === 'learned') {
          learnedMap.set(ev.rule.id, structuredClone(ev.rule));
        } else {
          learnedMap.delete(ev.rule.id);
        }
      }
    } else if (ev.action === 'disable') {
      const existing = learnedMap.get(ev.ruleId);
      if (existing) {
        existing.enabled = false;
        existing.source = {
          ...(existing.source || {}),
          updatedAt: ev.at || existing.source?.updatedAt,
          ...(ev.by === 'user' && ev.at ? { revokedAt: ev.at } : {}),
        };
      }
    } else if (ev.action === 'enable') {
      const existing = learnedMap.get(ev.ruleId);
      if (existing) {
        existing.enabled = true;
        if (existing.source) {
          const { revokedAt: _drop, ...rest } = existing.source;
          existing.source = { ...rest, updatedAt: ev.at || rest.updatedAt };
        }
      }
    } else if (isSnapshotEntry(ev)) {
      learnedMap = new Map();
      for (const lr of ev.learnedRules) {
        if (lr && typeof lr.id === 'string') {
          learnedMap.set(lr.id, structuredClone(lr));
        }
      }
    }
  }
  return learnedMap;
}

/**
 * True when one scope's entries can rebuild the learned rules at `targetVersion`:
 * from the newest complete snapshot at or below it (or from version 0), every
 * version up to the target must have its own entry. A gap means older lines were
 * trimmed or a write never reached the log, so a replay would silently drop rules.
 * @param {object[]} entries one scope's entries, file order
 * @param {number} targetVersion
 */
function historyCovers(entries, targetVersion) {
  if (targetVersion === 0) return true;
  const upTo = entries.filter((e) => typeof e.version === 'number' && e.version <= targetVersion);
  let base = null;
  for (const e of upTo) {
    if (isSnapshotEntry(e) && (base === null || e.version >= base.version)) base = e;
  }
  if (base && base.action === 'checkpoint' && base.complete === false) return false;
  const from = base ? base.version : 0;
  const seen = new Set(upTo.map((e) => e.version));
  for (let v = from + 1; v <= targetVersion; v++) {
    if (!seen.has(v)) return false;
  }
  return true;
}

/**
 * User revocations still active at the end of one scope's entries (for checkpoints).
 * @param {object[]} entries
 * @returns {Array<{ dedupeKey: string, ts: number }>}
 */
function activeRevocations(entries) {
  const active = new Map();
  for (const ev of entries) {
    if (ev.action === 'checkpoint' && Array.isArray(ev.revoked)) {
      for (const r of ev.revoked) {
        if (r && typeof r.dedupeKey === 'string' && typeof r.ts === 'number') active.set(r.dedupeKey, r.ts);
      }
      continue;
    }
    if (!ev.dedupeKey || typeof ev.ts !== 'number' || ev.by !== 'user') continue;
    if (ev.action === 'disable') active.set(ev.dedupeKey, ev.ts);
    else if (ev.action === 'enable') active.delete(ev.dedupeKey);
    else if ((ev.action === 'add' || ev.action === 'replace') && ev.rule?.enabled !== false) active.delete(ev.dedupeKey);
  }
  return [...active].map(([dedupeKey, ts]) => ({ dedupeKey, ts }));
}

/**
 * Trim history lines to `max`, replacing each scope's dropped lines with one
 * `checkpoint` line (learned-rule snapshot + active user revocations) so revert and
 * the 30-day revoke window keep working after old lines roll off.
 * @param {string[]} lines
 * @param {number} max
 * @param {number} ts
 * @returns {string[]}
 */
export function trimHistoryLines(lines, max, ts) {
  if (lines.length <= max) return lines;
  let dropCount = lines.length - max;
  for (let attempt = 0; attempt < 8; attempt++) {
    const dropped = parseJsonlLines(lines.slice(0, dropCount).join('\n'));
    const kept = lines.slice(dropCount);
    const groups = new Map();
    for (const e of dropped) {
      if (e.scope !== 'global' && e.scope !== 'project') continue;
      const key = historyScopeKey(e);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(e);
    }
    const checkpoints = [];
    for (const entries of groups.values()) {
      const versions = entries.map((e) => e.version).filter((v) => typeof v === 'number');
      if (versions.length === 0) continue;
      const version = Math.max(...versions);
      const first = entries[0];
      checkpoints.push(JSON.stringify({
        ts,
        at: new Date(ts).toISOString(),
        scope: first.scope,
        projectId: first.scope === 'project' ? first.projectId : null,
        action: 'checkpoint',
        version,
        complete: historyCovers(entries, version),
        learnedRules: [...replayLearned(entries).values()],
        revoked: activeRevocations(entries),
      }));
    }
    const next = [...checkpoints, ...kept];
    if (next.length <= max || dropCount >= lines.length) return next;
    dropCount = Math.min(lines.length, dropCount + (next.length - max));
  }
  return lines.slice(-max);
}

function parseJsonlLines(text) {
  const entries = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        entries.push(parsed);
      }
    } catch {
      // Skip torn or corrupt line.
    }
  }
  return entries;
}

/**
 * Create the rules store rooted at `${DSH_HOME}/storages/dsh-slate/v3/rules/`.
 * @param {{ dshHome?: string, now?: () => number }} [options]
 */
export function createRulesStore(options = {}) {
  const nowFn = typeof options.now === 'function' ? options.now : Date.now;
  const storageRoot = resolveStorageRoot(options.dshHome);
  const rulesDir = join(storageRoot, 'v3', 'rules');
  const projectsDir = join(rulesDir, 'projects');
  const globalPath = join(rulesDir, 'global.json');
  const globalLockPath = join(rulesDir, 'global.lock');
  const historyPath = join(rulesDir, 'history.jsonl');
  const historyLockPath = join(rulesDir, 'history.lock');

  const lastGood = new Map();
  const inProcessTails = new Map();

  function enqueue(key, fn) {
    const prev = inProcessTails.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = () => {
      if (inProcessTails.get(key) === settled) inProcessTails.delete(key);
    };
    const settled = next.then(cleanup, cleanup);
    inProcessTails.set(key, settled);
    return next;
  }

  function resolveTarget(scope, projectId) {
    if (scope === 'global') {
      return {
        scope: 'global',
        projectId: null,
        cacheKey: 'global',
        filePath: globalPath,
        lockPath: globalLockPath,
      };
    }
    if (scope === 'project') {
      if (!isSafeProjectId(projectId)) {
        throw makeError('slate/invalid-project', `Invalid projectId: ${String(projectId)}`);
      }
      return {
        scope: 'project',
        projectId,
        cacheKey: `project:${projectId}`,
        filePath: join(projectsDir, `${projectId}.json`),
        lockPath: join(projectsDir, `${projectId}.lock`),
      };
    }
    throw makeError('slate/invalid-scope', `Invalid rules scope: ${String(scope)}`);
  }

  async function readScoped(scope, projectId) {
    const target = resolveTarget(scope, projectId);
    let st;
    try {
      st = await stat(target.filePath);
    } catch (err) {
      if (err?.code === 'ENOENT') return emptyDoc();
      const fallback = lastGood.get(target.cacheKey);
      return cloneDoc(fallback || emptyDoc(), { fileError: true, error: err?.message || 'Read failed' });
    }

    if (st.size > RULES_MAX_BYTES) {
      const fallback = lastGood.get(target.cacheKey);
      return cloneDoc(fallback || emptyDoc(), {
        fileError: true,
        error: `Rules file exceeds ${RULES_MAX_BYTES} bytes`,
      });
    }

    let raw;
    try {
      raw = await readFile(target.filePath, 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return emptyDoc();
      const fallback = lastGood.get(target.cacheKey);
      return cloneDoc(fallback || emptyDoc(), { fileError: true, error: err?.message || 'Read failed' });
    }

    const res = validateRulesFile(raw, { scope: target.scope });
    if (!res.ok) {
      const fallback = lastGood.get(target.cacheKey);
      return cloneDoc(fallback || emptyDoc(), { fileError: true, error: res.error });
    }

    const good = {
      schema: RULES_SCHEMA,
      version: res.version,
      updatedAt: res.updatedAt,
      rules: res.rules,
      invalid: res.invalid,
    };
    lastGood.set(target.cacheKey, structuredClone(good));
    return cloneDoc(good);
  }

  async function readGlobal() {
    return readScoped('global', null);
  }

  async function readProject(projectId) {
    return readScoped('project', projectId);
  }

  function getLastGood(scope, projectId) {
    const target = resolveTarget(scope, projectId);
    const cached = lastGood.get(target.cacheKey);
    return cloneDoc(cached || emptyDoc());
  }

  /**
   * Read `<projectRoot>/.dsh/slate-rules.json` strictly read-only.
   * Never writes, creates, or locks anything inside `projectRoot`.
   * @param {string} projectRoot
   */
  async function readRepoReadonly(projectRoot) {
    if (typeof projectRoot !== 'string' || !projectRoot.trim()) {
      return { ok: true, exists: false, version: 0, updatedAt: null, rules: [], invalid: [], fileError: false };
    }
    const filePath = join(projectRoot, '.dsh', 'slate-rules.json');
    let st;
    try {
      st = await stat(filePath);
    } catch {
      return { ok: true, exists: false, version: 0, updatedAt: null, rules: [], invalid: [], fileError: false };
    }
    if (!st.isFile()) {
      return { ok: true, exists: false, version: 0, updatedAt: null, rules: [], invalid: [], fileError: false };
    }
    if (st.size > RULES_MAX_BYTES) {
      return {
        ok: false,
        exists: true,
        version: 0,
        updatedAt: null,
        rules: [],
        invalid: [],
        fileError: true,
        error: `Repo rules file exceeds ${RULES_MAX_BYTES} bytes`,
      };
    }
    let raw;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch (err) {
      return {
        ok: false,
        exists: true,
        version: 0,
        updatedAt: null,
        rules: [],
        invalid: [],
        fileError: true,
        error: err?.message || 'Unable to read repo rules file',
      };
    }
    const res = validateRulesFile(raw, { scope: 'project' });
    if (!res.ok) {
      return {
        ok: false,
        exists: true,
        version: 0,
        updatedAt: null,
        rules: [],
        invalid: [],
        fileError: true,
        error: res.error,
      };
    }
    return {
      ok: true,
      exists: true,
      version: res.version,
      updatedAt: res.updatedAt,
      rules: res.rules,
      invalid: res.invalid,
      fileError: false,
    };
  }

  async function appendHistoryLocked(entry) {
    await mkdir(dirname(historyPath), { recursive: true });
    let existingLines = [];
    try {
      const raw = await readFile(historyPath, 'utf8');
      existingLines = raw.split('\n').filter((l) => l.trim().length > 0);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    const serialized = JSON.stringify(entry);
    if (existingLines.length + 1 <= HISTORY_MAX_LINES) {
      await appendFile(historyPath, `${serialized}\n`, 'utf8');
    } else {
      const kept = trimHistoryLines([...existingLines, serialized], HISTORY_MAX_LINES, nowFn());
      await writeAtomicJson(historyPath, null, { payload: `${kept.join('\n')}\n` });
    }
  }

  function appendHistory(entry) {
    return enqueue('history', async () => {
      const release = await acquireFileLock(historyLockPath);
      try {
        await appendHistoryLocked(entry);
      } finally {
        await release();
      }
    });
  }

  async function readAllHistory() {
    try {
      const raw = await readFile(historyPath, 'utf8');
      return parseJsonlLines(raw);
    } catch (err) {
      if (err?.code === 'ENOENT') return [];
      throw err;
    }
  }

  async function persistDoc(target, nextDoc) {
    const payload = `${JSON.stringify(nextDoc, null, 2)}\n`;
    if (Buffer.byteLength(payload, 'utf8') > RULES_MAX_BYTES) {
      throw makeError('slate/rules-too-large', `Rules file exceeds ${RULES_MAX_BYTES} bytes`);
    }
    if (nextDoc.rules.length > RULES_MAX_COUNT) {
      throw makeError('slate/rules-too-many', `Rules count exceeds max (${RULES_MAX_COUNT})`);
    }
    await writeAtomicJson(target.filePath, null, { payload });
    lastGood.set(target.cacheKey, {
      schema: RULES_SCHEMA,
      version: nextDoc.version,
      updatedAt: nextDoc.updatedAt,
      rules: structuredClone(nextDoc.rules),
      invalid: [],
    });
  }

  /**
   * Read the current document for a write. A file that exists but cannot be read
   * (corrupt JSON, unknown schema, oversized, I/O error) is never written over: the
   * in-memory fallback may be empty or stale, and writing it back would wipe rules.
   */
  async function readForWrite(target) {
    const current = await readScoped(target.scope, target.projectId);
    if (current.fileError) {
      throw makeError(
        'slate/rules-file-unreadable',
        `Rules file cannot be read (${current.error || 'unknown error'}); fix or remove ${target.filePath} before changing rules`
      );
    }
    return current;
  }

  /**
   * Write the rules file, then its history line. When the history line cannot be
   * written, the file goes back to its previous content so the log and the file
   * never disagree (a missing version would break revert).
   */
  async function commitDoc(target, nextDoc, historyEntry) {
    let previousPayload = null;
    try {
      previousPayload = await readFile(target.filePath, 'utf8');
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    const previousGood = lastGood.get(target.cacheKey);
    await persistDoc(target, nextDoc);
    try {
      await appendHistory(historyEntry);
    } catch (err) {
      try {
        if (previousPayload === null) await rm(target.filePath, { force: true });
        else await writeAtomicJson(target.filePath, null, { payload: previousPayload });
        if (previousGood) lastGood.set(target.cacheKey, previousGood);
        else lastGood.delete(target.cacheKey);
      } catch {
        // Rollback failed too: the history coverage check keeps revert from guessing.
      }
      throw err;
    }
  }

  /**
   * Add or replace a rule in global or project rules file.
   */
  async function writeRule(scope, projectId, rule, meta = {}) {
    const target = resolveTarget(scope, projectId);
    const checked = validateRule(rule, { scope: target.scope });
    if (!checked.ok) {
      throw makeError('slate/invalid-rule', checked.error);
    }

    const by = meta.by || (checked.rule.source?.kind === 'learned' ? 'learned' : 'user');
    const kind = by === 'learned' ? 'learned' : 'user';

    return enqueue(target.cacheKey, async () => {
      const release = await acquireFileLock(target.lockPath);
      try {
        const current = await readForWrite(target);
        const ts = nowFn();
        const iso = new Date(ts).toISOString();

        const rules = structuredClone(current.rules || []);
        const idx = rules.findIndex((r) => r.id === checked.rule.id);
        const existing = idx >= 0 ? rules[idx] : null;
        const action = existing ? 'replace' : 'add';

        const savedRule = {
          ...checked.rule,
          source: {
            ...(checked.rule.source || {}),
            kind,
            createdAt: existing?.source?.createdAt || checked.rule.source?.createdAt || iso,
            updatedAt: iso,
            ...(meta.runId ? { runId: String(meta.runId) } : {}),
          },
        };
        // Strip revokedAt when writing an enabled rule.
        if (savedRule.enabled !== false && savedRule.source.revokedAt) {
          delete savedRule.source.revokedAt;
        }

        if (idx >= 0) rules[idx] = savedRule;
        else rules.push(savedRule);

        const nextDoc = {
          schema: RULES_SCHEMA,
          version: (current.version || 0) + 1,
          updatedAt: iso,
          rules,
        };
        await commitDoc(target, nextDoc, {
          ts,
          at: iso,
          scope: target.scope,
          projectId: target.projectId,
          action,
          version: nextDoc.version,
          ruleId: savedRule.id,
          dedupeKey: ruleDedupeKey(savedRule),
          by,
          ...(meta.runId ? { runId: String(meta.runId) } : {}),
          ...(meta.replay ? { replay: meta.replay } : {}),
          rule: savedRule,
        });

        return { rule: structuredClone(savedRule), version: nextDoc.version, action };
      } finally {
        await release();
      }
    });
  }

  /**
   * Disable an existing rule (or insert an override-only `{ id, enabled: false }` entry
   * to disable a lower-layer / builtin rule).
   */
  async function disableRule(scope, projectId, ruleId, meta = {}) {
    const target = resolveTarget(scope, projectId);
    const by = meta.by || 'user';

    return enqueue(target.cacheKey, async () => {
      const release = await acquireFileLock(target.lockPath);
      try {
        const current = await readForWrite(target);
        const ts = nowFn();
        const iso = new Date(ts).toISOString();

        const rules = structuredClone(current.rules || []);
        const idx = rules.findIndex((r) => r.id === ruleId);
        let targetRule;

        if (idx >= 0) {
          const prev = rules[idx];
          targetRule = {
            ...prev,
            enabled: false,
            source: {
              ...(prev.source || {}),
              updatedAt: iso,
              ...(by === 'user' ? { revokedAt: iso } : {}),
            },
          };
          rules[idx] = targetRule;
        } else {
          const overrideCheck = validateRule({ id: ruleId, enabled: false }, { scope: target.scope });
          if (!overrideCheck.ok) {
            throw makeError('slate/invalid-rule', overrideCheck.error);
          }
          targetRule = {
            id: ruleId,
            enabled: false,
            source: {
              kind: by === 'learned' ? 'learned' : 'user',
              createdAt: iso,
              updatedAt: iso,
              ...(by === 'user' ? { revokedAt: iso } : {}),
            },
          };
          rules.push(targetRule);
        }

        const nextDoc = {
          schema: RULES_SCHEMA,
          version: (current.version || 0) + 1,
          updatedAt: iso,
          rules,
        };
        await commitDoc(target, nextDoc, {
          ts,
          at: iso,
          scope: target.scope,
          projectId: target.projectId,
          action: 'disable',
          version: nextDoc.version,
          ruleId: targetRule.id,
          dedupeKey: ruleDedupeKey(targetRule),
          by,
        });

        return { rule: structuredClone(targetRule), version: nextDoc.version };
      } finally {
        await release();
      }
    });
  }

  /**
   * Re-enable a disabled rule (clears `revokedAt`). For an override-only disable entry,
   * removes the override so the lower-layer / builtin rule takes effect again.
   */
  async function enableRule(scope, projectId, ruleId, meta = {}) {
    const target = resolveTarget(scope, projectId);
    const by = meta.by || 'user';

    return enqueue(target.cacheKey, async () => {
      const release = await acquireFileLock(target.lockPath);
      try {
        const current = await readForWrite(target);
        const ts = nowFn();
        const iso = new Date(ts).toISOString();

        const rules = structuredClone(current.rules || []);
        const idx = rules.findIndex((r) => r.id === ruleId);
        if (idx < 0) {
          throw makeError('slate/rule-not-found', `Rule not found: ${String(ruleId)}`);
        }

        const prev = rules[idx];
        const dedupeKey = ruleDedupeKey(prev);
        let targetRule;

        if (!prev.type) {
          // Override-only disable entry: removing it re-enables the underlying rule.
          rules.splice(idx, 1);
          const nextSource = { ...(prev.source || {}), updatedAt: iso };
          delete nextSource.revokedAt;
          targetRule = { id: prev.id, enabled: true, source: nextSource };
        } else {
          const nextSource = { ...(prev.source || {}), updatedAt: iso };
          delete nextSource.revokedAt;
          targetRule = {
            ...prev,
            enabled: true,
            source: nextSource,
          };
          rules[idx] = targetRule;
        }

        const nextDoc = {
          schema: RULES_SCHEMA,
          version: (current.version || 0) + 1,
          updatedAt: iso,
          rules,
        };
        await commitDoc(target, nextDoc, {
          ts,
          at: iso,
          scope: target.scope,
          projectId: target.projectId,
          action: 'enable',
          version: nextDoc.version,
          ruleId: prev.id,
          dedupeKey,
          by,
        });

        return { rule: structuredClone(targetRule), version: nextDoc.version };
      } finally {
        await release();
      }
    });
  }

  /**
   * Reconstruct learned rules at `targetVersion` from `history.jsonl` while keeping
   * all current `source.kind === 'user'` rules completely untouched.
   */
  async function revertTo(scope, projectId, targetVersion, meta = {}) {
    const target = resolveTarget(scope, projectId);
    if (!Number.isInteger(targetVersion) || targetVersion < 0) {
      throw makeError('slate/invalid-version', `Invalid targetVersion: ${String(targetVersion)}`);
    }
    const by = meta.by || 'user';

    return enqueue(target.cacheKey, async () => {
      const release = await acquireFileLock(target.lockPath);
      try {
        const current = await readForWrite(target);
        if (targetVersion > (current.version || 0)) {
          throw makeError(
            'slate/invalid-version',
            `targetVersion (${targetVersion}) exceeds current version (${current.version || 0})`
          );
        }

        const allHistory = await readAllHistory();
        const scoped = allHistory.filter(
          (e) =>
            e.scope === target.scope &&
            (target.scope === 'global' ? !e.projectId : e.projectId === target.projectId) &&
            typeof e.version === 'number'
        );
        if (!historyCovers(scoped, targetVersion)) {
          throw makeError(
            'slate/history-incomplete',
            `Rule history no longer covers version ${targetVersion}; cannot revert without losing rules`
          );
        }
        const learnedMap = replayLearned(scoped.filter((e) => e.version <= targetVersion));

        // Preserve all current user rules untouched.
        const currentUserRules = (current.rules || []).filter((r) => r.source?.kind !== 'learned');
        const userIds = new Set(currentUserRules.map((r) => r.id));
        const restoredLearned = [...learnedMap.values()].filter((r) => !userIds.has(r.id));
        const nextRules = [...restoredLearned, ...currentUserRules];

        const ts = nowFn();
        const iso = new Date(ts).toISOString();
        const nextDoc = {
          schema: RULES_SCHEMA,
          version: (current.version || 0) + 1,
          updatedAt: iso,
          rules: nextRules,
        };
        await commitDoc(target, nextDoc, {
          ts,
          at: iso,
          scope: target.scope,
          projectId: target.projectId,
          action: 'revert-to',
          targetVersion,
          version: nextDoc.version,
          by,
          learnedRules: restoredLearned,
        });

        return {
          version: nextDoc.version,
          targetVersion,
          rules: structuredClone(nextRules),
        };
      } finally {
        await release();
      }
    });
  }

  /**
   * Read audit history entries, optionally filtered by scope/projectId and limited.
   * @param {{ scope?: 'global' | 'project', projectId?: string, limit?: number }} [filter]
   */
  async function readHistory(filter = {}) {
    const entries = await readAllHistory();
    const filtered = entries.filter((e) => {
      if (filter.scope && e.scope !== filter.scope) return false;
      if (filter.projectId !== undefined && filter.projectId !== null) {
        if (e.projectId !== filter.projectId) return false;
      }
      return true;
    });
    const limit = filter.limit ?? 200;
    if (limit > 0 && filtered.length > limit) {
      return filtered.slice(-limit);
    }
    return filtered;
  }

  /**
   * Return the set of rule dedupe keys revoked by the user within `windowMs`
   * (default 30 days) and not subsequently re-enabled.
   * @param {string | null | undefined} projectId
   * @param {number} [windowMs]
   * @returns {Promise<Set<string>>}
   */
  async function revokedKeysInWindow(projectId, windowMs = DEFAULT_REVOKE_WINDOW_MS) {
    const entries = await readAllHistory();
    const now = nowFn();
    const cutoff = now - windowMs;
    const active = new Map();

    for (const ev of entries) {
      const matchesScope =
        ev.scope === 'global' ||
        (projectId && ev.scope === 'project' && ev.projectId === projectId);
      if (!matchesScope) continue;
      if (ev.action === 'checkpoint' && Array.isArray(ev.revoked)) {
        // Revocations carried over from trimmed history lines.
        for (const r of ev.revoked) {
          if (!r || typeof r.dedupeKey !== 'string' || typeof r.ts !== 'number') continue;
          if (r.ts >= cutoff && r.ts <= now + 60_000) active.set(r.dedupeKey, r.ts);
        }
        continue;
      }
      if (!ev.dedupeKey) continue;
      if (typeof ev.ts !== 'number') continue;

      if (ev.action === 'disable' && ev.by === 'user') {
        if (ev.ts >= cutoff && ev.ts <= now + 60_000) {
          active.set(ev.dedupeKey, ev.ts);
        }
      } else if (ev.action === 'enable' && ev.by === 'user') {
        active.delete(ev.dedupeKey);
      } else if ((ev.action === 'add' || ev.action === 'replace') && ev.by === 'user') {
        if (ev.rule?.enabled !== false) {
          active.delete(ev.dedupeKey);
        }
      }
    }

    return new Set(active.keys());
  }

  return {
    paths: {
      rulesDir,
      globalPath,
      projectsDir,
      historyPath,
    },
    readGlobal,
    readProject,
    readRepoReadonly,
    writeRule,
    disableRule,
    enableRule,
    revertTo,
    readHistory,
    getLastGood,
    revokedKeysInWindow,
  };
}
