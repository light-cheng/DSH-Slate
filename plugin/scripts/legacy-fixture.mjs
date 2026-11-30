// Settings-card fixture for 「旧版记录」 (SPEC §2.9.4, confirmed 2026-11-30), used by dock-ui.
//
// Mirrors the shape of a real 0.1.x upgrade under a temporary DSH_HOME (no real paths):
// seven legacy files (one empty), git projects whose names are lower-cased remotes,
// two cwd projects left behind by a folder that moved (each holding the same migrated
// goal as its git twin), and a v3 project with no goal. Expected card: 6 rows.

import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalizeWorkspacePath, createSlateStore, workspaceKey } from '../src/store.js';

const pid = (prefix, text) => `p${createHash('sha256').update(`${prefix}:${text}`).digest('hex').slice(0, 16)}`;

const task = (i, extra = {}) => ({ id: `task-${i}`, title: `Task ${i}`, priority: 'P1', workStatus: 'done', sessionIds: [], createdAt: '2026-11-20T01:00:00.000Z', ...extra });
const issue = (i) => ({ id: `iss-${i}`, severity: 'P2', title: `Issue ${i}`, status: i % 2 ? 'open' : 'resolved' });

export const LEGACY_ROWS = [
  'anydrag-win · 1 old task · 0 issues · has a goal',
  'DSH-Mem0 · 1 old task · 0 issues · has a goal',
  'EasyRight · 1 old task · 3 issues · has a goal',
  'pocket-ledger · 5 old tasks · 1 issue · has a goal',
  'skills-3rdParty · 1 old task · 0 issues · has a goal',
  'slate-playground · 2 old tasks · 4 issues · has a goal',
];

/**
 * Write the fixture into `<dshHome>/storages/dsh-slate`; returns a cleanup function.
 * @param {string} dshHome
 * @param {string} workRoot folder that stands in for the user's projects
 */
export async function seedLegacy(dshHome, workRoot) {
  const store = createSlateStore({ dshHome });
  await mkdir(store.paths.legacyProjectsDir, { recursive: true });
  const written = [];
  const legacy = async (rel, { goal = '', criteria = [], tasks = 0, issues = 0, updatedAt = '2026-11-22T02:00:00.000Z' } = {}) => {
    const ws = join(workRoot, ...rel.split('/'));
    await mkdir(ws, { recursive: true });
    const canonical = canonicalizeWorkspacePath(ws);
    const key = workspaceKey(canonical);
    const file = join(store.paths.legacyProjectsDir, `${key}.json`);
    await writeFile(file, `${JSON.stringify({
      schemaVersion: 1, id: `proj-${key.slice(0, 16)}`, workspacePath: ws, goal, acceptanceCriteria: criteria,
      manualOverrides: { goal: Boolean(goal), acceptanceCriteria: false }, sessionGoal: goal, sessionAcceptanceCriteria: criteria,
      tasks: Array.from({ length: tasks }, (_, i) => task(i + 1)), checks: [], issues: Array.from({ length: issues }, (_, i) => issue(i + 1)),
      reportEvents: [], activity: [], revision: 2, createdAt: '2026-11-21T00:00:00.000Z', updatedAt,
    }, null, 2)}\n`);
    written.push(file);
    return { key, canonical };
  };
  const known = {};
  const v3 = async (projectId, name, kind, goal, migratedFrom, aliases = []) => {
    known[projectId] = { name, kind, aliases };
    await store.mutateProject(projectId, () => ({ name, kind, aliases, goal: goal ? { text: goal.text, criteria: goal.criteria, source: 'legacy', updatedAt: null } : null, migratedFrom: migratedFrom ? [{ legacyKey: migratedFrom, schemaVersion: 1, at: '2026-11-29T07:16:37.968Z' }] : [] }));
    written.push(join(store.paths.projectsDir, `${projectId}.json`));
  };

  // A repo that moved from Configurations/ to Agent/: git project (lower-cased remote name)
  // plus a cwd project for the old, now missing folder; both got the same migrated goal.
  for (const [name, remote, g] of [
    ['DSH-Mem0', 'github.com/example/dsh-mem0', { text: 'Long-term memory plugin for DeepSeek Harness', criteria: ['npm run check exits 0', 'npm test passes'] }],
    ['skills-3rdParty', 'github.com/example/skills-3rdparty', { text: 'Pinned mirror of third-party skills', criteria: ['every skill pinned'] }],
  ]) {
    const { key, canonical } = await legacy(`Agent/${name}`, { goal: g.text, criteria: g.criteria, tasks: 1 });
    await v3(pid('git', remote), remote.split('/').at(-1), 'git', g, key, [pid('cwd', canonical)]);
    await v3(pid('cwd', join(workRoot, 'Configurations', name)), name, 'cwd', g, key);
  }
  {
    const g = { text: 'Native Finder context menu tool', criteria: ['menu shows', 'signed build'] };
    const { key, canonical } = await legacy('Configurations/EasyRight', { goal: g.text, criteria: g.criteria, tasks: 1, issues: 3, updatedAt: '2026-11-28T01:36:21.022Z' });
    await v3(pid('git', 'github.com/example/easyright'), 'easyright', 'git', g, key, [pid('cwd', canonical)]);
  }
  {
    const g = { text: 'Windows tray gesture tool', criteria: ['Alt-drag moves windows'] };
    const { key, canonical } = await legacy('Configurations/anydrag-win', { goal: g.text, criteria: g.criteria, tasks: 1 });
    await v3(pid('git', 'github.com/example/anydrag-win'), 'anydrag-win', 'git', g, key, [pid('cwd', canonical)]);
  }
  {
    const g = { text: 'Pickup ordering core module', criteria: ['orders persist', 'tests green', 'no lost orders'] };
    const { key, canonical } = await legacy('slate-playground', { goal: g.text, criteria: g.criteria, tasks: 2, issues: 4, updatedAt: '2026-11-28T02:41:30.852Z' });
    await v3(pid('cwd', canonical), 'slate-playground', 'cwd', g, key);
  }
  await legacy('Desktop/pocket-ledger', { goal: 'Pocket ledger demo', criteria: ['export works'], tasks: 5, issues: 1 });
  // Empty: no task, no issue, no goal — not listed.
  await legacy('Temporary-items');
  // A project with no goal and no legacy file — not listed.
  await v3(pid('cwd', join(workRoot, 'Desktop')), 'Desktop', 'cwd', null, null);

  await store.mutateKnownProjects((current) => ({ ...(current || {}), projects: { ...(current?.projects || {}), ...known } }));
  return async () => {
    for (const file of written) await rm(file, { force: true });
    await store.mutateKnownProjects((current) => {
      const projects = { ...(current?.projects || {}) };
      for (const id of Object.keys(known)) delete projects[id];
      return { ...(current || {}), projects };
    });
  };
}
