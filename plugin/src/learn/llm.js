/**
 * Out-of-session LLM client for DSH-Slate optional rule learning (FR-37, X22).
 *
 * This module is the ONLY file in the plugin permitted to touch `ctx.llm` or `.stream(`.
 * Contract matches DSH 0.2.2 (`@deepseek-ai/dsh-llm`):
 * - Uses `services.llm` and `services.agentDefaultModel`.
 * - NEVER passes `sessionId` (so no session log or title generation is triggered).
 * - ALWAYS sets `purpose: LEARN_PURPOSE` (`'dsh-slate/rule-learning'`).
 * - Applies `leastEffort` via `llm.prepareCall` when available.
 * - Callers MUST redact all prompts before invoking `completeLearningJson`.
 */

export const LEARN_PURPOSE = 'dsh-slate/rule-learning';
export const DEFAULT_LEARN_TIMEOUT_MS = 120_000;

function isAbortError(error) {
  if (!error || typeof error !== 'object') return false;
  const name = typeof error.name === 'string' ? error.name : '';
  const code = typeof error.code === 'string' ? error.code : '';
  const msg = typeof error.message === 'string' ? error.message : '';
  return (
    name === 'AbortError'
    || code === 'ABORT_ERR'
    || code === 'ABORTED'
    || /\bAbortError\b/i.test(msg)
  );
}

/**
 * Preferred reasoning-effort ids in ascending cost order (explicit disable / minimal first).
 * Only ever selects an id advertised in `model.reasoning.efforts` so `dsh-llm` validation
 * never rejects with `UNSUPPORTED_REASONING_EFFORT`.
 */
const LOWEST_REASONING_EFFORT_PRIORITY = Object.freeze([
  'none',
  'off',
  'disabled',
  'false',
  '0',
  'minimal',
  'min',
  'low',
]);

/**
 * Pick the lowest / disabled reasoning effort advertised by the exact model,
 * falling back to `efforts[0].id` (the `@deepseek-ai/dsh-llm` least-effort convention).
 * @param {Array<{ id?: string }> | null | undefined} efforts
 * @returns {string | undefined}
 */
export function pickLowestReasoningEffort(efforts) {
  if (!Array.isArray(efforts) || efforts.length === 0) return undefined;
  const byNormalized = new Map();
  for (const effort of efforts) {
    if (typeof effort?.id !== 'string' || !effort.id) continue;
    const norm = effort.id.trim().toLowerCase();
    if (norm && !byNormalized.has(norm)) byNormalized.set(norm, effort.id);
  }
  for (const preferred of LOWEST_REASONING_EFFORT_PRIORITY) {
    if (byNormalized.has(preferred)) return byNormalized.get(preferred);
  }
  const firstId = efforts[0]?.id;
  return typeof firstId === 'string' && firstId ? firstId : undefined;
}

/**
 * Total billed input tokens for one `@deepseek-ai/dsh-llm` usage record.
 * `dsh-llm` keeps `inputTokens` (uncached), `cacheReadTokens`, and `cacheWriteTokens` disjoint.
 * @param {object | null | undefined} usage
 * @returns {number}
 */
export function totalInputTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  let sum = 0;
  for (const key of ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
    const value = Number(usage[key]);
    if (Number.isFinite(value) && value > 0) sum += value;
  }
  return sum;
}

export class DshLlmError extends Error {
  constructor(message, { code = 'LLM_FAILED', finish, usage, rawText } = {}) {
    super(message);
    this.name = 'DshLlmError';
    this.code = code;
    this.component = 'llm';
    if (finish !== undefined) this.finish = finish;
    if (usage !== undefined) this.usage = usage;
    if (rawText !== undefined) this.rawText = rawText;
  }
}

/**
 * `{ provider, model, reasoningEffort? }` of DSH's background default model, or null.
 * @param {object | null | undefined} selectionService
 */
export function defaultModel(selectionService) {
  try {
    const selected = selectionService?.currentSelection?.();
    if (selected?.provider && selected?.model) {
      const out = { provider: String(selected.provider), model: String(selected.model) };
      if (typeof selected.reasoningEffort === 'string' && selected.reasoningEffort) {
        out.reasoningEffort = selected.reasoningEffort;
      }
      return out;
    }
  } catch {
    // No selection is a normal fallback path.
  }
  return null;
}

/**
 * Whether `provider` is registered with `llm` (true when the service cannot list them).
 * @param {object | null | undefined} llm
 * @param {string} provider
 */
export function providerListed(llm, provider) {
  try {
    const listed = llm?.listProviders?.();
    if (!Array.isArray(listed)) return true;
    return listed.some((item) => (typeof item === 'string' ? item : item?.id ?? item?.provider ?? item?.name) === provider);
  } catch {
    return true;
  }
}

/**
 * Wait (bounded) until `provider` is registered with the llm service.
 * @param {object | null | undefined} llm
 * @param {string} provider
 * @param {{ timeoutMs?: number, intervalMs?: number, signal?: AbortSignal }} [opts]
 */
export async function waitForProvider(llm, provider, { timeoutMs = 1_000, intervalMs = 50, signal } = {}) {
  if (typeof llm?.listProviders !== 'function') return true;
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  while (!providerListed(llm, provider)) {
    if (signal?.aborted) return false;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return true;
}

/**
 * Sum two usage records (`{ inputTokens, outputTokens, totalTokens }`).
 * @param {object | null | undefined} total
 * @param {object | null | undefined} usage
 */
export function addUsage(total, usage) {
  const out = { inputTokens: 0, outputTokens: 0, totalTokens: 0, ...(total ?? {}) };
  if (!usage || typeof usage !== 'object') return out;
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
    const value = Number(usage[key]);
    if (Number.isFinite(value) && value > 0) out[key] = (out[key] ?? 0) + value;
  }
  if (!(Number(usage.totalTokens) > 0)) {
    const outTok = Number(usage.outputTokens);
    const sum = totalInputTokens(usage) + (Number.isFinite(outTok) && outTok > 0 ? outTok : 0);
    if (sum > 0) out.totalTokens += sum;
  }
  return out;
}

/**
 * Extract a balanced top-level `{ ... }` JSON object substring from text.
 * @param {string} text
 * @returns {string | null}
 */
function findBalancedJsonObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function tryParseJsonObject(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Parse a single JSON object from raw model output (handles optional ```json ... ``` fences).
 * @param {string} rawText
 * @returns {object | null}
 */
function parseJsonObjectFromText(rawText) {
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) return null;

  const direct = tryParseJsonObject(trimmed);
  if (direct) return direct;

  // Fenced code block (```json ... ``` or ``` ... ```)
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRe.exec(trimmed)) !== null) {
    const inner = match[1].trim();
    const parsed = tryParseJsonObject(inner);
    if (parsed) return parsed;
    const balancedInner = findBalancedJsonObject(inner);
    if (balancedInner) {
      const parsedBalanced = tryParseJsonObject(balancedInner);
      if (parsedBalanced) return parsedBalanced;
    }
  }

  // Fallback: first balanced `{ ... }` object in text
  const balanced = findBalancedJsonObject(trimmed);
  if (balanced) {
    const parsed = tryParseJsonObject(balanced);
    if (parsed) return parsed;
  }

  return null;
}

function createLinkedAbort(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Execute one out-of-session learning JSON completion against DSH's LLM service.
 *
 * @param {{ llm?: object, agentDefaultModel?: object }} services
 * @param {{
 *   system?: string,
 *   prompt?: string,
 *   maxTokens?: number,
 *   temperature?: number,
 *   timeoutMs?: number,
 *   signal?: AbortSignal,
 *   selection?: { provider: string, model: string, reasoningEffort?: string },
 *   providerWaitMs?: number,
 * }} [req]
 * @returns {Promise<{ json: object, rawText: string, usage: object | null, model: { provider: string, model: string, reasoningEffort?: string }, finish: object | null }>}
 */
export async function completeLearningJson(
  services,
  {
    system,
    prompt,
    maxTokens = 16000,
    temperature = 0,
    timeoutMs = DEFAULT_LEARN_TIMEOUT_MS,
    signal,
    selection: explicitSelection,
    providerWaitMs = 1_000,
  } = {},
) {
  const llm = services?.llm;
  if (!llm || typeof llm.stream !== 'function') {
    throw new DshLlmError('LLM service is not available', { code: 'NO_SERVICE' });
  }
  const selection = explicitSelection?.provider && explicitSelection?.model
    ? {
        provider: String(explicitSelection.provider),
        model: String(explicitSelection.model),
        ...(typeof explicitSelection.reasoningEffort === 'string' && explicitSelection.reasoningEffort
          ? { reasoningEffort: explicitSelection.reasoningEffort }
          : {}),
      }
    : defaultModel(services?.agentDefaultModel);
  if (!selection) {
    throw new DshLlmError('No model is selected', { code: 'NO_MODEL' });
  }

  const abortCtx = createLinkedAbort(timeoutMs, signal);
  try {
    if (abortCtx.signal.aborted) {
      throw new DshLlmError(
        abortCtx.didTimeout() ? 'model call timed out' : 'model call aborted',
        { code: abortCtx.didTimeout() ? 'TIMEOUT' : 'ABORTED' },
      );
    }

    await waitForProvider(llm, selection.provider, {
      timeoutMs: providerWaitMs,
      signal: abortCtx.signal,
    });

    if (abortCtx.signal.aborted) {
      throw new DshLlmError(
        abortCtx.didTimeout() ? 'model call timed out' : 'model call aborted',
        { code: abortCtx.didTimeout() ? 'TIMEOUT' : 'ABORTED' },
      );
    }

    const controls = {};
    if (Number.isFinite(temperature)) controls.temperature = temperature;
    if (Number.isInteger(maxTokens) && maxTokens > 0) controls.maxTokens = maxTokens;

    let config = { provider: selection.provider, model: selection.model, ...controls };
    let streamOf = (options) => llm.stream(options);

    if (typeof llm.prepareCall === 'function') {
      let prepared;
      try {
        prepared = await llm.prepareCall(config, abortCtx.signal, (current, model) => {
          const effortId = pickLowestReasoningEffort(model?.reasoning?.efforts);
          const next = { ...current, ...controls };
          return effortId === undefined ? next : { ...next, reasoningEffort: effortId };
        });
      } catch (error) {
        if (abortCtx.didTimeout()) {
          throw new DshLlmError('model call timed out', { code: 'TIMEOUT' });
        }
        if (abortCtx.signal.aborted || isAbortError(error)) {
          throw new DshLlmError('model call aborted', { code: 'ABORTED' });
        }
        const code = typeof error?.code === 'string' ? error.code : 'LLM_FAILED';
        throw new DshLlmError(`${code}: ${error instanceof Error ? error.message : String(error)}`, { code });
      }
      config = { ...(prepared?.config ?? config) };
      if (typeof prepared?.stream === 'function') {
        streamOf = (options) => prepared.stream(options);
      }
    }

    // X22: never attach sessionId; always attach purpose = LEARN_PURPOSE.
    const { sessionId: _ignoredSessionId, ...safeConfig } = config;
    const options = {
      ...safeConfig,
      messages: [{ role: 'user', content: [{ type: 'text', text: String(prompt ?? '') }] }],
      purpose: LEARN_PURPOSE,
      signal: abortCtx.signal,
    };
    if (typeof system === 'string' && system) {
      options.system = system;
    }

    const parts = [];
    let usage = null;
    let finish = null;
    try {
      for await (const chunk of streamOf(options)) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
          parts.push(chunk.text);
        } else if (chunk?.type === 'usage' && chunk.usage && typeof chunk.usage === 'object') {
          usage = chunk.usage;
        } else if (chunk?.type === 'finish') {
          finish = chunk.reason ?? chunk.finish ?? null;
        }
      }
    } catch (error) {
      if (abortCtx.didTimeout()) {
        throw new DshLlmError('model call timed out', { code: 'TIMEOUT', usage });
      }
      if (abortCtx.signal.aborted || isAbortError(error)) {
        throw new DshLlmError('model call aborted', { code: 'ABORTED', usage });
      }
      throw new DshLlmError(error instanceof Error ? error.message : String(error), {
        code: typeof error?.code === 'string' ? error.code : 'LLM_FAILED',
        usage,
      });
    }

    const kind = finish?.kind;
    if (abortCtx.didTimeout()) {
      throw new DshLlmError('model call timed out', { code: 'TIMEOUT', finish, usage });
    }
    if (kind === 'aborted' || abortCtx.signal.aborted) {
      throw new DshLlmError('model call aborted', { code: 'ABORTED', finish, usage });
    }
    if (kind === 'error') {
      if (isAbortError(finish.failure)) {
        throw new DshLlmError('model call aborted', { code: 'ABORTED', finish, usage });
      }
      const code = typeof finish.failure?.code === 'string' ? finish.failure.code : 'LLM_FAILED';
      throw new DshLlmError(`${code}: ${finish.failure?.message ?? 'model call failed'}`, { code, finish, usage });
    }

    const rawText = parts.join('');
    if (kind === 'max-tokens') {
      const error = new DshLlmError('model answer was cut off (max tokens)', {
        code: 'MAX_TOKENS',
        finish,
        usage,
        rawText,
      });
      error.text = rawText;
      throw error;
    }

    const json = parseJsonObjectFromText(rawText);
    if (!json) {
      throw new DshLlmError('model answer was not a valid JSON object', {
        code: 'BAD_JSON',
        finish,
        usage,
        rawText,
      });
    }

    return {
      json,
      rawText,
      usage,
      model: selection,
      finish,
    };
  } finally {
    abortCtx.cleanup();
  }
}
