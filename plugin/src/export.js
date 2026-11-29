import { createTranslator, normalizeLocale } from './i18n/index.js';

export function sanitizeLocalPaths(text) {
  return String(text ?? '')
    .replace(/(^|[\s"'`(=,:;[\]]|file:\/\/)\/(?:Users|home)\/[^/\s"'`),;:\]]+/g, '$1~')
    .replace(/(^|[\s"'`(=,:;[\]]|file:\/\/\/?)[A-Za-z]:\\Users\\[^\\\s"'`),;:\]]+/gi, '$1~')
    .replace(/(^|[\s"'`(=,:;[\]]|file:\/\/\/?)[A-Za-z]:\/Users\/[^/\s"'`),;:\]]+/gi, '$1~');
}

export function safeWorkspaceName(workspacePath, fallback) {
  const raw = String(workspacePath || '').trim().replace(/[/\\]+$/, '');
  if (!raw) return fallback;
  if (/^\/(?:Users|home)\/[^/]+$/i.test(raw) || /^[A-Za-z]:[/\\]Users[/\\][^/\\]+$/i.test(raw)) {
    return '~';
  }
  const parts = raw.split(/[/\\]/).filter(Boolean);
  return parts.at(-1) || fallback;
}

function escapeTableCell(value) {
  return sanitizeLocalPaths(value)
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatUpdatedTimestamp(updatedAt, notUpdatedText) {
  if (!updatedAt) return notUpdatedText;
  const parsed = new Date(updatedAt);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
  return sanitizeLocalPaths(String(updatedAt)).trim() || notUpdatedText;
}

function deriveTaskState(task, taskChecks) {
  const hasFailedCheck = typeof task.hasFailedCheck === 'boolean'
    ? task.hasFailedCheck
    : taskChecks.some((check) => check.state === 'failed');
  const hasEvidencePass = taskChecks.some(
    (check) => check.state === 'passed' && check.verifiedBy === 'evidence'
  );
  const verified = typeof task.verified === 'boolean'
    ? task.verified
    : Boolean(task.userVerified || (hasEvidencePass && !hasFailedCheck));
  const verifiedBy = task.verifiedBy !== undefined
    ? task.verifiedBy
    : (task.userVerified ? 'user' : (hasEvidencePass && !hasFailedCheck ? 'evidence' : null));
  return { verified, verifiedBy, hasFailedCheck };
}

function formatTaskStatus(task, state, t) {
  if (state.verified) return t('task.status.verified');
  if (state.hasFailedCheck) return t('task.status.failed');
  if (task.workStatus === 'done') return t('task.status.awaitingAcceptance');
  if (task.workStatus === 'blocked') return t('task.status.blocked');
  if (task.workStatus === 'planned') return t('task.status.planned');
  return t('task.status.inProgress');
}

function formatTaskEvidence(state, taskChecks, t) {
  const passedEvidenceChecks = taskChecks.filter(
    (check) => check.state === 'passed' && check.verifiedBy === 'evidence'
  );
  const latestEvidencePass = passedEvidenceChecks.at(-1) || null;
  const latestPassedAny = taskChecks.filter((check) => check.state === 'passed').at(-1) || null;
  const latestFailed = taskChecks.filter((check) => check.state === 'failed').at(-1) || null;
  const latestRunning = taskChecks.filter((check) => check.state === 'running').at(-1) || null;

  if (state.verified) {
    if (state.verifiedBy === 'user') {
      return t('export.evidence.manualConfirmed');
    }
    const check = latestEvidencePass || latestPassedAny;
    if (check?.command) {
      const exitCode = check.exitCode !== undefined && check.exitCode !== null ? check.exitCode : 0;
      return t('export.evidence.verifiedWithCmd', {
        command: sanitizeLocalPaths(check.command).trim(),
        exitCode,
      });
    }
    return t('export.evidence.verifiedNoCmd');
  }

  if (state.hasFailedCheck || latestFailed) {
    if (latestFailed?.command) {
      const exitCode =
        latestFailed.exitCode !== undefined && latestFailed.exitCode !== null
          ? latestFailed.exitCode
          : '?';
      return t('export.evidence.failedWithCmd', {
        command: sanitizeLocalPaths(latestFailed.command).trim(),
        exitCode,
      });
    }
    return t('export.evidence.failedNoCmd');
  }

  if (latestRunning) {
    return t('export.evidence.running');
  }

  return t('export.evidence.awaiting');
}

function collectOrderedTasks(view) {
  const source = Array.isArray(view?.tasks)
    ? view.tasks
    : [...(Array.isArray(view?.activeTasks) ? view.activeTasks : []), ...(Array.isArray(view?.archivedTasks) ? view.archivedTasks : [])];

  const active = [];
  const archived = [];
  for (const task of source) {
    if (!task || typeof task !== 'object') continue;
    if (task.archived) {
      archived.push(task);
    } else {
      active.push(task);
    }
  }
  return [...active, ...archived];
}

/**
 * Format a project view into a clean, trustworthy Markdown delivery summary.
 * Zero Node dependencies so it can be shared directly between Host/tests and Client bundle.
 *
 * Hard constraints (FR-16 / AC-15):
 * - Never includes project total completion percentage.
 * - Never leaks local user home directory absolute paths.
 * - Clearly distinguishes shell-verified evidence (`exit 0`) vs manual confirmation vs failed vs awaiting acceptance.
 *
 * Used only for the legacy (0.1.2 / v2) read-only export (SPEC §2.9.4).
 *
 * @param {object} view normalized legacy project record
 * @param {string} [locale]
 * @param {{ extraPaths?: string[] }} [options] more absolute paths (e.g. the canonical
 *   workspace path) to replace with the folder name before the final scrub
 * @returns {string}
 */
export function formatDeliveryMarkdown(view, locale = 'zh', options = {}) {
  const lang = normalizeLocale(locale) || 'zh';
  const t = createTranslator(lang);
  const safeView = view && typeof view === 'object' ? view : {};

  const workspaceName = safeWorkspaceName(safeView.workspacePath, t('workspace.fallbackName'));
  const updatedText = formatUpdatedTimestamp(safeView.updatedAt, t('export.notUpdated'));
  const goalText = typeof safeView.goal === 'string' && safeView.goal.trim()
    ? sanitizeLocalPaths(safeView.goal).trim()
    : t('export.goalEmpty');
  const criteria = Array.isArray(safeView.acceptanceCriteria)
    ? safeView.acceptanceCriteria.map((item) => sanitizeLocalPaths(item).trim()).filter(Boolean)
    : [];
  const tasks = collectOrderedTasks(safeView);
  const checks = Array.isArray(safeView.checks) ? safeView.checks : [];
  const issues = Array.isArray(safeView.issues) ? safeView.issues : [];

  const lines = [];
  lines.push(`# ${t('export.title')} · ${workspaceName}`);
  lines.push('');
  lines.push(`- **${t('export.workspaceLabel')}**: ${workspaceName}`);
  lines.push(`- **${t('export.updatedAtLabel')}**: ${updatedText}`);
  lines.push('');

  lines.push(`## ${t('export.section.goal')}`);
  lines.push('');
  lines.push(goalText);
  lines.push('');

  lines.push(`## ${t('export.section.criteria')}`);
  lines.push('');
  if (criteria.length > 0) {
    for (const item of criteria) {
      lines.push(`- ${item}`);
    }
  } else {
    lines.push(t('export.criteriaEmpty'));
  }
  lines.push('');

  lines.push(`## ${t('export.section.tasks')}`);
  lines.push('');
  if (tasks.length > 0) {
    lines.push(
      `| ${t('export.col.task')} | ${t('export.col.priority')} | ${t('export.col.status')} | ${t('export.col.evidence')} |`
    );
    lines.push('| --- | --- | --- | --- |');
    for (const task of tasks) {
      const taskChecks = checks.filter((check) => check && check.taskId === task.id);
      const state = deriveTaskState(task, taskChecks);
      const rawTitle = task.title || t('common.tbd');
      const displayTitle = task.archived
        ? `${rawTitle} (${t('export.archivedTag')})`
        : rawTitle;
      const priority = task.priority || 'P1';
      const statusText = formatTaskStatus(task, state, t);
      const evidenceText = formatTaskEvidence(state, taskChecks, t);
      lines.push(
        `| ${escapeTableCell(displayTitle)} | ${escapeTableCell(priority)} | ${escapeTableCell(statusText)} | ${escapeTableCell(evidenceText)} |`
      );
    }
  } else {
    lines.push(t('export.tasksEmpty'));
  }
  lines.push('');

  lines.push(`## ${t('export.section.issues')}`);
  lines.push('');
  if (issues.length === 0) {
    lines.push(t('export.issuesEmpty'));
  } else {
    const openIssues = issues.filter((issue) => issue && issue.status !== 'resolved');
    const resolvedIssues = issues.filter((issue) => issue && issue.status === 'resolved');

    lines.push(`### ${t('export.issuesOpenHeading')} (${openIssues.length})`);
    lines.push('');
    if (openIssues.length === 0) {
      lines.push(`- ${t('export.issuesNoneOpen')}`);
    } else {
      for (const issue of openIssues) {
        const sev = issue.severity || 'P1';
        const title = sanitizeLocalPaths(issue.title || t('common.tbd')).replace(/\r?\n+/g, ' ').trim();
        const detail = sanitizeLocalPaths(issue.detail || '').replace(/\r?\n+/g, ' ').trim();
        lines.push(`- [${sev}] ${title}${detail ? ` — ${detail}` : ''}`);
      }
    }
    lines.push('');

    lines.push(`### ${t('export.issuesResolvedHeading')} (${resolvedIssues.length})`);
    lines.push('');
    if (resolvedIssues.length === 0) {
      lines.push(`- ${t('export.issuesNoneResolved')}`);
    } else {
      for (const issue of resolvedIssues) {
        const sev = issue.severity || 'P1';
        const title = sanitizeLocalPaths(issue.title || t('common.tbd')).replace(/\r?\n+/g, ' ').trim();
        const detail = sanitizeLocalPaths(issue.detail || '').replace(/\r?\n+/g, ' ').trim();
        lines.push(`- [${sev}] ${title}${detail ? ` — ${detail}` : ''}`);
      }
    }
  }

  lines.push('');
  return scrubAbsolutePaths(lines.join('\n'), [safeView.workspacePath, ...(options?.extraPaths || [])], workspaceName);
}

function scrubAbsolutePaths(text, paths, replacement) {
  let out = String(text);
  const unique = [...new Set(
    (paths || [])
      .map((p) => String(p || '').trim().replace(/[/\\]+$/, ''))
      .filter((p) => p.length > 1)
  )].sort((a, b) => b.length - a.length);
  for (const p of unique) {
    out = out.split(p).join(replacement);
  }
  return sanitizeLocalPaths(out);
}

/**
 * M9 (SPEC §2.9.6): read-only export of a retired project goal — one line of goal text,
 * then the acceptance criteria as a list. Local paths are replaced with `~`.
 * @param {{ name?: string, goal: { text: string, criteria?: string[] } }} input
 * @param {string} [locale]
 * @param {{ extraPaths?: string[] }} [options]
 * @returns {string}
 */
export function formatGoalMarkdown(input, locale = 'zh', options = {}) {
  const t = createTranslator(normalizeLocale(locale) || 'zh');
  const extra = Array.isArray(options.extraPaths) ? options.extraPaths.filter((p) => typeof p === 'string' && p.length > 1) : [];
  const clean = (value) => {
    let s = sanitizeLocalPaths(String(value ?? ''));
    for (const p of extra) s = s.split(p).join('~');
    return s.replace(/\s+/g, ' ').trim();
  };
  const name = clean(input?.name) || t('workspace.fallbackName');
  const criteria = (Array.isArray(input?.goal?.criteria) ? input.goal.criteria : []).map(clean).filter(Boolean);
  const lines = [`# ${t('export.goalTitle')} · ${name}`, '', clean(input?.goal?.text) || t('export.goalEmpty'), ''];
  lines.push(`## ${t('export.section.criteria')}`, '');
  if (criteria.length) for (const c of criteria) lines.push(`- ${c}`);
  else lines.push(t('export.criteriaEmpty'));
  lines.push('');
  return lines.join('\n');
}
