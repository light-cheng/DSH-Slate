/**
 * User-initiated dispatch (FR-13): the only place Slate creates sessions or
 * sends prompts (`session/prompt`, gate X3). Moved from the retired `bootstrap.js`;
 * prompts never mention any Slate tool.
 *
 * M1 keeps the transport (gateway create + queue prompt, workspace checks).
 * M2/M3 wire `dispatchFix` / `dispatchSession` RPCs onto these and add redaction.
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { archivedSessionIds, pathsEqual, resolveBrowserPeer, workspacePathOf, workspaceSessionIdsOf } from './discovery.js';
import { canonicalizeWorkspacePath } from './store.js';

export { resolveBrowserPeer } from './discovery.js';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 1500;
const GIT_MAX_BUFFER = 64 * 1024;
const DISPATCH_TIMEOUT_MS = 15000;
export const MAX_FIX_OUTPUT_EXCERPT_CHARS = 2000;
export const MAX_BRIEF_CHARS = 2000;

function dispatchError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function runGit(workspacePath, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd: workspacePath,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
  });
  return String(stdout || '').trim();
}

/**
 * Read the current branch (no shell interpolation). null when not a git repo.
 * @param {string} workspacePath
 * @returns {Promise<{ branch: string } | null>}
 */
export async function collectGitSnapshot(workspacePath) {
  if (!workspacePath || !existsSync(workspacePath)) return null;
  let branch = '';
  try {
    branch = await runGit(workspacePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch {
    try {
      branch = await runGit(workspacePath, ['symbolic-ref', '--short', 'HEAD']);
    } catch {
      return null;
    }
  }
  return { branch: branch || 'HEAD' };
}

/**
 * Registry workspace id owning `currentSessionId`, else the one at `canonicalWorkspacePath`.
 * @param {object} ctx
 * @param {string} canonicalWorkspacePath
 * @param {string} [currentSessionId]
 */
export function resolveWorkspaceId(ctx, canonicalWorkspacePath, currentSessionId = '') {
  const registry = ctx.get?.('workspaceRegistry');
  const workspaces = registry?.list?.();
  if (!Array.isArray(workspaces)) return '';
  const matched =
    (currentSessionId &&
      workspaces.find(
        (ws) => workspaceSessionIdsOf(ws).includes(currentSessionId)
      )) ||
    workspaces.find((ws) => pathsEqual(workspacePathOf(ws), canonicalWorkspacePath)) ||
    null;
  return typeof matched?.id === 'string' ? matched.id : '';
}

/**
 * Bound an output excerpt to head + tail around a truncation marker.
 * @param {string} text
 * @param {number} [maxChars]
 */
export function formatOutputExcerpt(text, maxChars = MAX_FIX_OUTPUT_EXCERPT_CHARS) {
  const clean = String(text || '').trim().replace(/\r\n/g, '\n');
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const separator = '\n...[output excerpt truncated]...\n';
  const budget = Math.max(200, maxChars - separator.length);
  const headLen = Math.floor(budget * 0.4);
  const tailLen = budget - headLen;
  return `${clean.slice(0, headLen).trimEnd()}${separator}${clean.slice(-tailLen).trimStart()}`;
}

/**
 * Fix prompt for one failed check (rewritten for 0.2.0: no Slate tools).
 * @param {{ command?: string, exitCode?: number | null, summary?: string, outputExcerpt?: string, goal?: string }} params
 * @returns {string}
 */
export function buildFixSessionPrompt({ command = '', exitCode = null, summary = '', outputExcerpt = '', goal = '' } = {}) {
  const cleanCommand = String(command || '').trim();
  const lines = [
    cleanCommand
      ? `请在当前工作区定位并修复这条失败的验证命令：\`${cleanCommand}\`。`
      : '请在当前工作区定位并修复最近一次失败的验证。',
    '',
    '## 现场',
  ];
  if (goal && String(goal).trim()) lines.push(`- 项目目标：${String(goal).trim()}`);
  if (cleanCommand) lines.push(`- 失败命令：\`${cleanCommand}\``);
  if (exitCode !== undefined && exitCode !== null) lines.push(`- 退出码：${exitCode}`);
  if (summary && String(summary).trim()) lines.push(`- 错误摘要：${String(summary).trim()}`);

  const excerpt = formatOutputExcerpt(outputExcerpt, MAX_FIX_OUTPUT_EXCERPT_CHARS);
  if (excerpt) lines.push('', '## 失败输出节选', '```', excerpt, '```');

  lines.push(
    '',
    '## 要求',
    '1. 只针对这次失败的根因修改，不做无关重构。',
    cleanCommand
      ? `2. 修改后重新运行 \`${cleanCommand}\`（以及必要的相关测试），直到退出码为 \`0\`。`
      : '2. 修改后重新运行对应的测试或验证命令，直到退出码为 `0`。',
    '3. 最后简要说明根因、改动和重跑结果。'
  );
  return lines.join('\n');
}

/**
 * Dispatch prompt for a user-written brief (rewritten for 0.2.0: no Slate tools).
 * @param {{ brief: string, goal?: string, criteria?: string[] }} params
 * @returns {string}
 */
export function buildTaskSessionPrompt({ brief = '', goal = '', criteria = [] } = {}) {
  const text = String(brief || '').trim().slice(0, MAX_BRIEF_CHARS);
  const lines = [text || '请继续推进当前工作区的工作。'];
  const context = [];
  if (goal && String(goal).trim()) context.push(`- 项目目标：${String(goal).trim()}`);
  const list = Array.isArray(criteria) ? criteria.map((c) => String(c || '').trim()).filter(Boolean) : [];
  if (list.length > 0) context.push(`- 验收标准：${list.join('；')}`);
  if (context.length > 0) lines.push('', '## 背景', ...context);
  lines.push('', '完成后运行必要的验证，并简要说明交付内容与验证结果。');
  return lines.join('\n');
}

/**
 * Reject archived or cross-workspace target sessions.
 * @param {object} ctx
 * @param {string} canonical
 * @param {string} targetSessionId
 * @param {string} currentSessionId
 */
export async function assertExistingSessionBelongsToWorkspace(ctx, canonical, targetSessionId, currentSessionId) {
  if (archivedSessionIds(ctx).has(targetSessionId)) {
    throw dispatchError('slate/session-unavailable', 'Target session is archived');
  }
  const mismatch = () => dispatchError('slate/session-workspace-mismatch', 'Target session belongs to another workspace');

  const workspaces = ctx.get?.('workspaceRegistry')?.list?.();
  if (Array.isArray(workspaces) && workspaces.length > 0) {
    const ownerWs = workspaces.find(
      (ws) => workspaceSessionIdsOf(ws).includes(targetSessionId)
    );
    if (ownerWs) {
      if (!pathsEqual(workspacePathOf(ownerWs), canonical)) throw mismatch();
      return;
    }
  }

  const live = ctx.get?.('sessions')?.get?.(targetSessionId);
  if (live?.header?.cwd) {
    if (!pathsEqual(live.header.cwd, canonical)) throw mismatch();
    return;
  }

  const persistence = ctx.get?.('sessionPersistence');
  if (typeof persistence?.readHeader === 'function') {
    let header = null;
    try {
      header = await persistence.readHeader(targetSessionId);
    } catch {
      header = null;
    }
    if (header?.cwd) {
      if (!pathsEqual(header.cwd, canonical)) throw mismatch();
      return;
    }
  }

  if (currentSessionId && targetSessionId === currentSessionId) return;

  if (Array.isArray(workspaces) && workspaces.length > 0) {
    throw dispatchError('slate/session-unavailable', 'Target session not found');
  }
}

function requireGateway(ctx) {
  const gateway = ctx.get?.('typertGateway');
  if (!gateway || typeof gateway.invoke !== 'function') {
    throw dispatchError('slate/dispatch-unavailable', 'Session gateway is not available');
  }
  return gateway;
}

async function createSessionIn(ctx, gateway, canonical, currentSessionId) {
  const peer = resolveBrowserPeer(ctx);
  const workspaceId = resolveWorkspaceId(ctx, canonical, currentSessionId);
  const created = await gateway.invoke({
    namespace: 'session',
    method: 'create',
    args: { request: workspaceId ? { workspaceId } : { cwd: canonical } },
    signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });
  const id =
    (typeof created?.sessionId === 'string' && created.sessionId) ||
    (typeof created?.id === 'string' && created.id) ||
    '';
  if (!id) throw dispatchError('slate/dispatch-failed', 'Host did not return a sessionId');
  return id;
}

async function queuePrompt(ctx, gateway, sessionId, text, prefix) {
  const peer = resolveBrowserPeer(ctx);
  await gateway.invoke({
    namespace: 'session',
    method: 'prompt',
    args: {
      request: {
        sessionId,
        content: [{ type: 'text', text }],
        mode: 'queue',
        requestId: `${prefix}-${randomUUID()}`,
      },
    },
    signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    ...(peer ? { peer } : {}),
  });
}

/**
 * Create a new session in the workspace and queue a fix prompt.
 * @param {object} ctx
 * @param {{ workspacePath: string, sessionId?: string, prompt: string }} input
 * @returns {Promise<{ sessionId: string }>}
 */
export async function triggerFixSession(ctx, { workspacePath, sessionId = '', prompt } = {}) {
  const gateway = requireGateway(ctx);
  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) throw dispatchError('slate/invalid-workspace', 'Unknown workspace');
  const text = String(prompt || '').trim();
  if (!text) throw dispatchError('slate/invalid-params', 'Empty prompt');
  const created = await createSessionIn(ctx, gateway, canonical, sessionId);
  await queuePrompt(ctx, gateway, created, text, 'slate-fix');
  return { sessionId: created };
}

/**
 * Rename a session (P24, verified on 0.2.2-rc.5): `session/rename { request: { sessionId, title } }`.
 * A failure leaves the host's own title; the dispatch still stands.
 */
async function renameSession(ctx, gateway, sessionId, title) {
  const clean = String(title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  const peer = resolveBrowserPeer(ctx);
  try {
    await gateway.invoke({
      namespace: 'session',
      method: 'rename',
      args: { request: { sessionId, title: clean } },
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
      ...(peer ? { peer } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Take over a session (§2.11.5): a new session in the same workspace (never a fork), the
 * Host-built brief queued as its prompt, then the title `接手：<original title>`.
 * @param {object} ctx
 * @param {{ workspacePath: string, sessionId?: string, prompt: string, title: string }} input
 * @returns {Promise<{ sessionId: string, renamed: boolean }>}
 */
export async function triggerTakeoverSession(ctx, { workspacePath, sessionId = '', prompt, title } = {}) {
  const gateway = requireGateway(ctx);
  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) throw dispatchError('slate/invalid-workspace', 'Unknown workspace');
  const text = String(prompt || '').trim();
  if (!text) throw dispatchError('slate/invalid-params', 'Empty prompt');
  const created = await createSessionIn(ctx, gateway, canonical, sessionId);
  await queuePrompt(ctx, gateway, created, text, 'slate-takeover');
  const renamed = await renameSession(ctx, gateway, created, title);
  return { sessionId: created, renamed };
}

/**
 * Queue a prompt into a new session, or into an existing same-workspace session.
 * @param {object} ctx
 * @param {{ workspacePath: string, sessionId?: string, prompt: string, targetSessionId?: string }} input
 * @returns {Promise<{ sessionId: string, reused: boolean }>}
 */
export async function triggerTaskSession(ctx, { workspacePath, sessionId = '', prompt, targetSessionId = '' } = {}) {
  const gateway = requireGateway(ctx);
  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) throw dispatchError('slate/invalid-workspace', 'Unknown workspace');
  const text = String(prompt || '').trim();
  if (!text) throw dispatchError('slate/invalid-params', 'Empty prompt');
  const target = typeof targetSessionId === 'string' ? targetSessionId.trim() : '';
  const reuse = Boolean(target && target !== '__new__');
  if (reuse) await assertExistingSessionBelongsToWorkspace(ctx, canonical, target, sessionId);
  const resolved = reuse ? target : await createSessionIn(ctx, gateway, canonical, sessionId);
  await queuePrompt(ctx, gateway, resolved, text, 'slate-task');
  return { sessionId: resolved, reused: reuse };
}

// ---- M11: "Resume" an interrupted session (SPEC §4.4, open question 14) ----

/** The fixed request "Resume" sends; the Chinese text is the SPEC wording, English follows it. */
export const RESUME_PROMPTS = Object.freeze({
  zh: '上次运行在中途断了。请先看看做到哪一步（工作区改动和最后的输出），再把没做完的做完，做完跑相关验证。',
  en: 'The last run stopped partway. First check how far it got (workspace changes and the last output), then finish what is left, and run the relevant checks when done.',
});

/**
 * Queue the fixed resume request to an existing session (`session/prompt`, `mode: 'queue'`).
 * A session that is not in memory is restored by the gateway (P23).
 * @param {object} ctx
 * @param {{ workspacePath: string, targetSessionId: string, locale?: string }} input
 * @returns {Promise<{ sessionId: string, reused: true }>}
 */
export async function triggerResumeSession(ctx, { workspacePath, targetSessionId, locale = 'zh' } = {}) {
  const gateway = requireGateway(ctx);
  const canonical = canonicalizeWorkspacePath(workspacePath);
  if (!canonical) throw dispatchError('slate/invalid-workspace', 'Unknown workspace');
  const target = typeof targetSessionId === 'string' ? targetSessionId.trim() : '';
  if (!target) throw dispatchError('slate/invalid-params', 'targetSessionId is required');
  await assertExistingSessionBelongsToWorkspace(ctx, canonical, target, target);
  await queuePrompt(ctx, gateway, target, locale === 'en' ? RESUME_PROMPTS.en : RESUME_PROMPTS.zh, 'slate-resume');
  return { sessionId: target, reused: true };
}

// ---- M9: title for a session dispatched from a checklist item (SPEC §2.12.4) ----

/**
 * Title of a session dispatched from a checklist item (≤ 40 characters), through M8's
 * `renameSession` (P24). Best effort: false on failure; the dispatch stands.
 * @param {object} ctx
 * @param {string} sessionId
 * @param {string} title
 */
export async function renameChecklistSession(ctx, sessionId, title) {
  const text = Array.from(String(title || '').replace(/\s+/g, ' ').trim()).slice(0, 40).join('').trim();
  if (!sessionId || !text) return false;
  return renameSession(ctx, requireGateway(ctx), sessionId, text);
}
