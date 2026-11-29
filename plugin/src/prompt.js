export const PROMPT_SECTION_NAME = 'dsh-slate:project-progress';

export const STATIC_PROMPT_SECTION = [
  '# Project Progress Panel (DSH-Slate)',
  '',
  'This workspace has the shared Project Progress sidebar enabled, backed by `project_progress_get` and `project_progress_report`.',
  '',
  '## Rules',
  '- **Auto-initialize on project kickoff or review**: Whenever a turn inspects workspace files, specs, or design docs, discusses architecture/planning, edits code/docs, or runs tests, call `project_progress_get` first. If the workspace has no `projectGoal` yet, automatically initialize it via `project_progress_report` before replying (concise `projectGoal`, 2-5 `acceptanceCriteria`, initial planned/active task, and key risks/issues found).',
  '- **Skip only trivial turns**: Do NOT call `project_progress_get` or `project_progress_report` for casual chat or general Q&A unrelated to this workspace.',
  '- **Report progress and pivots**: After code/doc edits, test/build runs, concrete issues, or project direction changes, call `project_progress_report` once before replying.',
  '- **Reuse existing IDs**: Pass existing `taskId`, `checkId`, and `issueId` when continuing work, updating checks, or resolving issues so entries never duplicate.',
  '- **Keep scope current**: Omit `projectGoal` and `acceptanceCriteria` on routine subtask updates once set, and update them whenever project direction changes.',
  '- **Evidence-based verification**: Mark a check `passed` ONLY when this session ran the command and exited `0`; mark unexecuted checks `todo`.',
  '- **Match user language**: Write titles, deliverables, summaries, checks, and issues in the user\'s current conversation language.',
].join('\n');

/**
 * Return the completely static, KV-Cache-friendly system prompt section for DSH-Slate.
 * Accepts an optional argument for backward signature compatibility and intentionally
 * ignores any dynamic project state so the prompt prefix stays byte-for-byte identical.
 *
 * @param {unknown} [_project]
 * @returns {string}
 */
export function formatSlatePromptSection(_project) {
  return STATIC_PROMPT_SECTION;
}

/**
 * Resolve the workspace cwd for the active agent turn inside `systemPrompt.section`.
 * Retained as a pure helper for callers that inspect prompt context.
 * @param {object} ctx
 * @param {object | undefined} context
 * @returns {string}
 */
export function resolvePromptWorkspace(ctx, context) {
  const agent = context?.agent ?? context?.scope;
  const headerCwd = agent?.session?.header?.cwd;
  if (typeof headerCwd === 'string' && headerCwd.trim()) {
    return headerCwd.trim();
  }

  const contextCwd = context?.cwd;
  if (typeof contextCwd === 'string' && contextCwd.trim()) {
    return contextCwd.trim();
  }

  const sessionId = agent?.id || agent?.session?.id || agent?.session?.header?.id;
  if (typeof sessionId === 'string' && sessionId) {
    const workspaces = ctx.get?.('workspaceRegistry')?.list?.();
    if (Array.isArray(workspaces)) {
      const owner = workspaces.find(
        (ws) => Array.isArray(ws?.sessionIds) && ws.sessionIds.includes(sessionId)
      );
      if (owner?.path && typeof owner.path === 'string' && owner.path.trim()) {
        return owner.path.trim();
      }
    }

    const liveCwd = ctx.get?.('sessions')?.get?.(sessionId)?.header?.cwd;
    if (typeof liveCwd === 'string' && liveCwd.trim()) {
      return liveCwd.trim();
    }
  }

  return '';
}

/**
 * Conditionally register DSH's static `systemPrompt.section` without blocking plugin
 * startup in minimal/Headless hosts that omit `systemPrompt`.
 * Never reads dynamic project state inside `text()` to preserve model KV-Cache.
 *
 * @param {object} ctx
 * @param {unknown} [_store]
 */
export function registerPromptGuidance(ctx, _store) {
  if (typeof ctx?.inject !== 'function') return;

  ctx.inject(['systemPrompt'], (promptCtx) => {
    const sp = promptCtx.systemPrompt;
    if (!sp || typeof sp.section !== 'function') return;

    let order = 520;
    try {
      const base = sp.getSectionOrder?.('TOOL_BASH');
      if (typeof base === 'number' && Number.isFinite(base)) {
        order = base + 20;
      }
    } catch {
      // Keep default section order when host API does not expose TOOL_BASH order.
    }

    promptCtx.effect(
      () =>
        sp.section({
          name: PROMPT_SECTION_NAME,
          order,
          interpolate: false,
          text: (context) => {
            const agent = context?.agent ?? context?.scope;
            const tools = promptCtx.get?.('tools');
            if (agent && tools && typeof tools.get === 'function') {
              try {
                if (!tools.get('project_progress_report', agent)) {
                  return '';
                }
              } catch {
                // Fail-open when a partial host/test context cannot evaluate tool filters.
              }
            }
            return STATIC_PROMPT_SECTION;
          },
        }),
      'dsh-slate: systemPrompt static progress guidance'
    );
  });
}
