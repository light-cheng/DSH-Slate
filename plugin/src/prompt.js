export const PROMPT_SECTION_NAME = 'dsh-slate:project-progress';

export const STATIC_PROMPT_SECTION = [
  '# Project Progress Panel (DSH-Slate)',
  '',
  'This workspace has the shared Project Progress sidebar enabled, backed by two tools: `project_progress_get` and `project_progress_report`.',
  '',
  '## Rules',
  '- **Skip for read-only turns**: Do NOT call `project_progress_get` or `project_progress_report` for pure Q&A, casual chat, or read-only lookups with no material workspace change.',
  '- **Read before acting or reporting**: Before multi-step implementation, fixing existing failures/issues, or your first progress report in this session, call `project_progress_get` once to fetch active `taskId`, `checkId`, `issueId`, and project `acceptanceCriteria`.',
  '- **Report real progress**: After completing substantive code/doc edits, running tests or builds, or uncovering concrete blockers/issues, call `project_progress_report` once before your final reply.',
  '- **Reuse existing IDs**: When continuing, renaming, or turning a failing task green, pass its existing `taskId` (and existing `checkId` / `issueId` when updating checks or resolving issues) to avoid duplicate entries.',
  '- **Preserve project scope**: If the project already has a goal and `acceptanceCriteria`, omit `projectGoal` and `acceptanceCriteria` during subtask reports; only set them on initial setup or when overall project scope changes (keep `projectGoal` to one concise sentence, and `acceptanceCriteria` to 2-5 verifiable items).',
  '- **Evidence-based verification**: Mark a check `passed` ONLY when this session actually ran the command and exited with code `0`; mark unexecuted checks `todo`.',
  '- **Match user language**: Write task titles, deliverables, summaries, check titles, and issues in the user\'s current conversation language.',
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
