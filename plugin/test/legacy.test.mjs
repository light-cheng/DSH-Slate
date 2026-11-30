import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectLegacyRecords,
  compactCommandTitle,
  ensureProjectState,
  exportLegacy,
  listLegacy,
  migrateProjects,
  normalizeAcceptanceCriteria,
  normalizeProject,
  planProjectMigration,
  readLegacyRecord,
  selectLegacyGoal,
  sessionLabel,
  shortHash,
} from '../src/legacy.js';
import { canonicalizeWorkspacePath, createSlateStore, workspaceKey } from '../src/store.js';

const PID = 'p0123456789abcdef';

function v1Project(workspacePath, overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'proj-legacy001',
    workspacePath,
    goal: 'v1 遗留项目',
    acceptanceCriteria: ['兼容读取'],
    manualOverrides: { goal: false, acceptanceCriteria: false },
    sessionGoal: 'v1 遗留项目',
    sessionAcceptanceCriteria: ['兼容读取'],
    tasks: [
      {
        id: 'task-v1-1',
        title: '旧任务标题',
        priority: 'P1',
        workStatus: 'in_progress',
        progressEstimate: 50,
        nextDeliverable: '升级存储',
        sessionIds: ['session-v1legacy'],
        primarySessionId: 'session-v1legacy',
        userVerified: false,
        manualOverrides: { priority: false, progressEstimate: false, nextDeliverable: false },
        createdAt: '2026-11-20T01:00:00.000Z',
        updatedAt: '2026-11-20T01:00:00.000Z',
      },
      {
        id: 'task-v1-2',
        title: '已验收任务',
        priority: 'P0',
        workStatus: 'done',
        sessionIds: ['session-v1legacy'],
        createdAt: '2026-11-20T01:00:00.000Z',
      },
    ],
    checks: [
      { id: 'chk-1', taskId: 'task-v1-2', title: 'unit', state: 'passed', verifiedBy: 'evidence', command: `cd ${workspacePath} && npm test`, exitCode: 0 },
      { id: 'chk-2', taskId: 'task-v1-1', title: 'e2e', state: 'failed', command: `node ${workspacePath}/scripts/e2e.mjs`, exitCode: 1 },
    ],
    issues: [
      { id: 'iss-1', severity: 'P1', title: '移动端布局错位', detail: `见 ${workspacePath}/src/app.css`, status: 'open' },
      { id: 'iss-2', severity: 'P2', title: '旧问题', status: 'resolved' },
    ],
    reportEvents: [],
    activity: ['你更新了项目目标与验收标准'],
    revision: 4,
    createdAt: '2026-11-20T01:00:00.000Z',
    updatedAt: '2026-11-20T01:00:00.000Z',
    ...overrides,
  };
}

function v2Project(workspacePath, overrides = {}) {
  return {
    ...v1Project(workspacePath),
    schemaVersion: 2,
    observedExecutions: [{ id: 'obs-1', sessionId: 's', command: 'npm test', status: 'passed', exitCode: 0, outputRef: 'outputs/x/y.txt' }],
    activityEntries: [{ text: 'x', kind: 'goal_updated', params: {} }],
    ...overrides,
  };
}

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function setup(prefix) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const dshHome = join(root, 'home');
  const store = createSlateStore({ dshHome });
  await mkdir(store.paths.legacyProjectsDir, { recursive: true });
  const writeLegacy = async (ws, body) => {
    await mkdir(ws, { recursive: true });
    const key = workspaceKey(canonicalizeWorkspacePath(ws));
    const file = join(store.paths.legacyProjectsDir, `${key}.json`);
    await writeFile(file, typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`);
    return { key, file };
  };
  return { root, store, writeLegacy, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('retained helpers moved verbatim: shortHash, sessionLabel, normalizeAcceptanceCriteria, compactCommandTitle', () => {
  assert.match(shortHash('abc'), /^[0-9a-f]{12}$/);
  assert.equal(sessionLabel('session-1234567890'), '#12345678');
  assert.equal(sessionLabel(''), '');
  assert.deepEqual(normalizeAcceptanceCriteria('- 一\n2. 二；三'), ['一', '二', '三']);
  assert.deepEqual(normalizeAcceptanceCriteria([' a ', '', 'b']), ['a', 'b']);
  assert.equal(compactCommandTitle('short'), 'short');
  assert.ok(compactCommandTitle('npm run test -- '.repeat(10)).endsWith('…'));
});

test('v1 and v2 records read losslessly without mutating input; unreadable shapes return null', () => {
  const raw1 = v1Project('/tmp/legacy-v1');
  const before = JSON.stringify(raw1);
  const n1 = readLegacyRecord(raw1);
  assert.equal(n1.schemaVersion, 1);
  assert.equal(n1.goal, 'v1 遗留项目');
  assert.deepEqual(n1.observedExecutions, []);
  assert.equal(n1.tasks[0].origin, 'session');
  assert.equal(n1.activityEntries[0].kind, 'goal_updated');
  assert.equal(JSON.stringify(raw1), before, 'input must not be mutated');

  const n2 = readLegacyRecord(v2Project('/tmp/legacy-v2'));
  assert.equal(n2.schemaVersion, 2);
  assert.equal(n2.observedExecutions.length, 1);

  assert.equal(normalizeProject(raw1, { upgradeSchema: true }).schemaVersion, 2);
  for (const bad of [null, [], 'x', 42, {}, { workspacePath: '' }, { workspacePath: 5 }]) {
    assert.equal(readLegacyRecord(bad), null);
  }
  // Odd but parseable fields never throw
  assert.ok(readLegacyRecord({ workspacePath: '/x', tasks: 'nope', checks: null, revision: 'NaN' }));
});

test('selectLegacyGoal: manual-override files win (newest updatedAt), else newest non-empty goal; criteria follow the file', () => {
  const rec = (key, goal, updatedAt, manual, criteria = []) => ({
    key,
    project: readLegacyRecord({ schemaVersion: 1, workspacePath: `/w/${key}`, goal, acceptanceCriteria: criteria, manualOverrides: { goal: manual }, updatedAt }),
  });
  assert.equal(selectLegacyGoal([]), null);
  assert.equal(selectLegacyGoal([rec('a', '', '2026-11-27T00:00:00Z', true)]), null);

  const picked = selectLegacyGoal([
    rec('a', '自动新', '2026-11-27T00:00:00Z', false, ['auto']),
    rec('b', '手工旧', '2026-11-01T00:00:00Z', true, ['m-old']),
    rec('c', '手工新', '2026-11-10T00:00:00Z', true, ['m-new', '  ']),
    rec('d', '', '2026-11-28T00:00:00Z', true),
  ]);
  assert.deepEqual(picked, { key: 'c', schemaVersion: 1, text: '手工新', criteria: ['m-new'] });

  const auto = selectLegacyGoal([
    rec('a', '较旧', '2026-11-01T00:00:00Z', false, ['x']),
    rec('b', '较新', '2026-11-20T00:00:00Z', false, ['y']),
  ]);
  assert.equal(auto.text, '较新');
  assert.deepEqual(auto.criteria, ['y']);

  const long = selectLegacyGoal([rec('z', 'g'.repeat(400), '2026-11-01T00:00:00Z', true, Array.from({ length: 20 }, () => 'c'.repeat(300)))]);
  assert.equal(long.text.length, 120);
  assert.equal(long.criteria.length, 10);
  assert.ok(long.criteria.every((c) => c.length === 120));
});

test('planProjectMigration is pure and marks source: legacy with migratedFrom', () => {
  const records = [{ key: 'k'.repeat(24), project: readLegacyRecord(v1Project('/w/a', { manualOverrides: { goal: true } })) }];
  const now = '2026-11-28T00:00:00.000Z';
  const plan = planProjectMigration({ projectId: PID, records, meta: { name: 'dsh-slate', kind: 'git' }, now });
  assert.deepEqual(plan.goal, { text: 'v1 遗留项目', criteria: ['兼容读取'], source: 'legacy', updatedAt: now });
  assert.deepEqual(plan.migratedFrom, [{ legacyKey: 'k'.repeat(24), schemaVersion: 1, at: now }]);
  assert.equal(plan.name, 'dsh-slate');
  assert.equal(plan.kind, 'git');
  const empty = planProjectMigration({ projectId: PID, records: [], now });
  assert.equal(empty.goal, null);
  assert.deepEqual(empty.migratedFrom, []);
});

test('AC-10: ensureProjectState migrates v1+v2 across worktrees, leaves legacy files byte-identical, and runs once', async () => {
  const { root, store, writeLegacy, cleanup } = await setup('dsh-slate-legacy-migrate-');
  try {
    const wtMain = join(root, 'repo');
    const wtFeature = join(root, 'repo-feature');
    const wtLink = join(root, 'repo-link');
    const a = await writeLegacy(wtMain, v1Project(wtMain, { goal: '主仓目标', acceptanceCriteria: ['A1'], manualOverrides: { goal: true }, updatedAt: '2026-11-01T00:00:00.000Z' }));
    const b = await writeLegacy(wtFeature, v2Project(wtFeature, { goal: '分支目标（自动）', acceptanceCriteria: ['B1'], manualOverrides: { goal: false }, updatedAt: '2026-11-25T00:00:00.000Z' }));
    await symlink(wtMain, wtLink);
    await writeFile(join(store.paths.legacyProjectsDir, `${'f'.repeat(24)}.json`), '{corrupt');
    const legacyOutputs = join(store.paths.root, 'outputs', a.key);
    await mkdir(legacyOutputs, { recursive: true });
    await writeFile(join(legacyOutputs, 'chk-1.txt'), 'old output');

    const hashes = { a: await sha256(a.file), b: await sha256(b.file) };
    const mtimes = { a: (await stat(a.file)).mtimeMs, b: (await stat(b.file)).mtimeMs };
    const debug = [];

    const first = await ensureProjectState(
      store,
      { projectId: PID, workspacePaths: [wtLink, wtFeature, join(root, 'never-existed')], name: 'repo', kind: 'git' },
      { logger: { debug: (m) => debug.push(m) } }
    );
    assert.equal(first.created, true);
    assert.equal(first.migrated, true);
    assert.equal(first.project.goal.text, '主仓目标', 'manual override wins over a newer automatic goal');
    assert.deepEqual(first.project.goal.criteria, ['A1']);
    assert.equal(first.project.goal.source, 'legacy');
    assert.equal(first.project.migratedFrom[0].legacyKey, a.key);
    assert.equal(first.project.migratedFrom[0].schemaVersion, 1);
    assert.equal(first.project.revision, 1);
    assert.equal(first.project.name, 'repo');

    // Legacy files untouched: same bytes, same mtime, nothing moved or deleted
    assert.equal(await sha256(a.file), hashes.a);
    assert.equal(await sha256(b.file), hashes.b);
    assert.equal((await stat(a.file)).mtimeMs, mtimes.a);
    assert.equal((await stat(b.file)).mtimeMs, mtimes.b);
    assert.equal(await readFile(join(legacyOutputs, 'chk-1.txt'), 'utf8'), 'old output');
    assert.equal((await readdir(store.paths.legacyProjectsDir)).length, 3);

    // Once only: a later user goal is never replaced by a second migration
    await store.setGoal(PID, { text: '用户新目标' }, { expectedRevision: 1 });
    const again = await ensureProjectState(store, { projectId: PID, workspacePaths: [wtMain, wtFeature] });
    assert.equal(again.created, false);
    assert.equal(again.project.goal.text, '用户新目标');
    assert.equal(again.project.goal.source, 'user');
    assert.equal(await sha256(a.file), hashes.a);

    // Concurrent first-time creation still writes exactly once
    const PID2 = 'pabcdefabcdefabcd';
    const racers = await Promise.all(Array.from({ length: 8 }, () => ensureProjectState(store, { projectId: PID2, workspacePaths: [wtFeature] })));
    assert.equal(racers.filter((r) => r.created).length, 1);
    assert.equal((await store.readProject(PID2)).revision, 1);
    assert.equal((await store.readProject(PID2)).goal.text, '分支目标（自动）');
  } finally {
    await cleanup();
  }
});

test('migration without legacy files creates an empty state; corrupt legacy file is skipped with a debug line', async () => {
  const { root, store, writeLegacy, cleanup } = await setup('dsh-slate-legacy-empty-');
  try {
    const ws = join(root, 'broken');
    const { key } = await writeLegacy(ws, '{"workspacePath": ');
    const debug = [];
    const records = await collectLegacyRecords(store, [ws], { logger: { debug: (m) => debug.push(m) } });
    assert.deepEqual(records, []);
    assert.equal(debug.length, 1, 'JSON parse failure logs one debug line');
    await writeFile(join(store.paths.legacyProjectsDir, `${key}.json`), '{"foo": 1}');
    await collectLegacyRecords(store, [ws], { logger: { debug: (m) => debug.push(m) } });
    assert.equal(debug.length, 2, 'shape failure logs one debug line');
    assert.ok(debug.every((m) => !m.includes(root)), 'debug lines carry no absolute path');

    const res = await migrateProjects(store, new Map([[PID, [ws]], ['bad-id', [ws]]]));
    assert.equal(res[PID].created, true);
    assert.equal(res[PID].migrated, false);
    assert.equal(res[PID].project.goal, null);
    assert.equal(res['bad-id'].error, 'slate/invalid-project');
  } finally {
    await cleanup();
  }
});

test('AC-10: listLegacy groups by project (same folder name, any case, without an identity); exports carry no absolute paths', async () => {
  const { root, store, writeLegacy, cleanup } = await setup('dsh-slate-legacy-export-');
  try {
    const ws = join(root, 'Users-like', 'bookstore');
    const { key, file } = await writeLegacy(ws, v1Project(ws));
    const hash = await sha256(file);
    const homeLike = '/Users/someone/projects/BookStore';
    const { key: key2 } = await writeLegacy(join(root, 'second'), v2Project(homeLike));
    await writeFile(join(store.paths.legacyProjectsDir, `${'e'.repeat(24)}.json`), '[]');

    const list = await listLegacy(store);
    assert.equal(list.length, 1, 'two files of one folder name are one row');
    assert.match(list[0].key, /^group:[0-9a-f]{16}$/);
    assert.match(list[0].name, /^bookstore$/i);
    assert.deepEqual({ ...list[0], key: '', name: '' }, { key: '', name: '', tasks: 4, issues: 4, goal: true });
    assert.ok(!JSON.stringify(list).includes(root));
    assert.ok(!JSON.stringify(list).includes('/Users/'));
    const group = await exportLegacy(store, list[0].key, 'zh');
    assert.equal(group.markdown.split(/# 项目交付摘要 · bookstore/i).length - 1, 2, 'one delivery summary per file');
    assert.ok(!group.markdown.includes(root) && !/\/Users\/[^/\s]+/.test(group.markdown), 'group export has no paths');

    for (const locale of ['zh', 'en']) {
      for (const k of [key, key2]) {
        const { markdown } = await exportLegacy(store, k, locale);
        assert.ok(/bookstore/i.test(markdown));
        assert.ok(!markdown.includes(root), `${locale}: no temp absolute path`);
        assert.ok(!markdown.includes(canonicalizeWorkspacePath(ws)), `${locale}: no canonical workspace path`);
        assert.ok(!/\/Users\/[^/\s]+/.test(markdown), `${locale}: no /Users/<name>`);
        assert.ok(!markdown.includes('%'), `${locale}: no completion percentage`);
        assert.ok(!markdown.includes('project_progress'));
      }
    }
    const { markdown: zh } = await exportLegacy(store, key, 'zh');
    assert.match(zh, /npm test · exit 0/);
    assert.match(zh, /移动端布局错位/);

    await assert.rejects(() => exportLegacy(store, 'b'.repeat(24)), { code: 'slate/legacy-not-found' });
    await assert.rejects(() => exportLegacy(store, '../../etc/passwd'), { code: 'slate/invalid-params' });
    await assert.rejects(() => exportLegacy(store, 'e'.repeat(24)), { code: 'slate/legacy-not-found' });
    assert.equal(await sha256(file), hash, 'listing and export never modify the legacy file');
  } finally {
    await cleanup();
  }
});

/* ------------------------------------------------------------------ settings card rework (2026-11-30) */

const pidOf = (prefix, text) => `p${createHash('sha256').update(`${prefix}:${text}`).digest('hex').slice(0, 16)}`;

test('listLegacy (2026-11-30): one row per v3 project — identity first, then migratedFrom; empty projects and empty cards hidden', async () => {
  const { root, store, writeLegacy, cleanup } = await setup('dsh-slate-legacy-groups-');
  try {
    assert.deepEqual(await listLegacy(store), [], 'nothing at all: no rows, the card hides');

    // A git project at <root>/Agent/Mem-Repo (known-projects lists the folder's cwd hash as an alias),
    // and an old cwd project from before the folder moved, whose goal was migrated from the same file.
    const ws = join(root, 'Agent', 'Mem-Repo');
    const { key, file } = await writeLegacy(ws, v1Project(ws, { goal: '记忆插件', acceptanceCriteria: ['npm test 通过'] }));
    const hash = await sha256(file);
    const canonical = canonicalizeWorkspacePath(ws);
    const gitPid = pidOf('git', 'github.com/someone/mem-repo');
    const movedPid = pidOf('cwd', join(root, 'Configurations', 'Mem-Repo'));
    await store.mutateKnownProjects((current) => ({
      ...(current || {}),
      projects: { [gitPid]: { name: 'mem-repo', kind: 'git', aliases: [pidOf('cwd', canonical)] }, [movedPid]: { name: 'Mem-Repo', kind: 'cwd', aliases: [] } },
    }));
    const migrated = [{ legacyKey: key, schemaVersion: 1, at: '2026-11-29T00:00:00.000Z' }];
    await store.mutateProject(gitPid, () => ({ name: 'mem-repo', kind: 'git', goal: { text: '记忆插件', criteria: ['npm test 通过'], source: 'legacy', updatedAt: null }, migratedFrom: migrated }));
    await store.mutateProject(movedPid, () => ({ name: 'Mem-Repo', kind: 'cwd', goal: { text: '记忆插件', criteria: ['npm test 通过'], source: 'legacy', updatedAt: null }, migratedFrom: migrated }));
    // A goal the user typed in 0.2.0 on a project with no legacy file.
    const userPid = pidOf('git', 'github.com/someone/solo');
    await store.mutateProject(userPid, () => ({ name: 'solo', kind: 'git', goal: { text: 'Ship from /Users/someone/solo', criteria: ['see /Users/someone/solo/x'], source: 'user', updatedAt: null } }));
    // An empty file: no task, no issue, no goal → not listed.
    await writeLegacy(join(root, 'empty-one'), { schemaVersion: 1, workspacePath: join(root, 'empty-one'), tasks: [], issues: [] });
    // A v3 project without a goal is not a row either.
    await store.mutateProject(pidOf('git', 'github.com/someone/nogoal'), () => ({ name: 'nogoal', kind: 'git' }));

    const rows = await listLegacy(store);
    assert.deepEqual(rows.map((r) => r.name), ['Mem-Repo', 'solo'], 'file + git project + moved cwd project are one row; the empty file is skipped');
    assert.deepEqual({ ...rows[0], key: '' }, { key: '', name: 'Mem-Repo', tasks: 2, issues: 2, goal: true });
    assert.deepEqual({ ...rows[1], key: '' }, { key: '', name: 'solo', tasks: 0, issues: 0, goal: true });
    assert.deepEqual(await listLegacy(store), rows, 'keys are stable');

    for (const locale of ['zh', 'en']) {
      const md = (await exportLegacy(store, rows[0].key, locale)).markdown;
      assert.equal((md.match(/记忆插件/g) || []).length, 1, `${locale}: a goal carried by the file is not repeated`);
      assert.ok(md.includes('npm test 通过'));
      assert.ok(!md.includes(root) && !/\/Users\/[^/\s]+/.test(md), `${locale}: no absolute paths`);
      const solo = (await exportLegacy(store, rows[1].key, locale)).markdown;
      assert.match(solo, locale === 'zh' ? /^# 项目目标 · solo/ : /^# Project goal · solo/);
      assert.ok(!/\/Users\/[^/\s]+/.test(solo), `${locale}: user goal export has no paths`);
    }

    // A different goal on the same project is exported before the delivery summary.
    await store.mutateProject(gitPid, (cur) => ({ ...cur, goal: { text: '新目标', criteria: ['覆盖率 80%'], source: 'user', updatedAt: null } }));
    const both = (await exportLegacy(store, (await listLegacy(store))[0].key, 'zh')).markdown;
    assert.ok(both.indexOf('新目标') >= 0 && both.indexOf('新目标') < both.indexOf('# 项目交付摘要'), 'goal first, then the delivery summary');
    assert.match(both, /\n---\n/);

    await assert.rejects(() => exportLegacy(store, 'group:0000000000000000'), { code: 'slate/legacy-not-found' });
    await assert.rejects(() => exportLegacy(store, 'group:../../x'), { code: 'slate/invalid-params' });
    assert.equal(await sha256(file), hash, 'legacy files are never modified');
  } finally {
    await cleanup();
  }
});
