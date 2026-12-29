/**
 * Local decision-model service probing and OpenAI-compatible model listing.
 * Probes run ONLY on explicit user action ("Check again"), never at startup or idle.
 */

import { isInsecureDecisionBaseUrl, isLoopbackHost, sanitizeDecisionBaseUrl } from '../settings.js';

export const LOCAL_PROBE_TIMEOUT_MS = 1_500;
export const LIST_MODELS_TIMEOUT_MS = 6_000;
export const MAX_MODELS_PER_SERVICE = 100;
export const MAX_LISTED_MODELS = 200;

const ENV_VAR_NAME_RE = /^\$?([A-Z][A-Z0-9_]{1,63})$/;
const EMBEDDING_MODEL_RE = /embed|bge|\be5\b|e5-|gte|minilm|nomic|mxbai|jina|arctic|snowflake/i;
const TRUTHY_ENV_RE = /^(?:1|true|yes|on)$/i;

const EXTRA_KINDS = Object.freeze({
  ollama: Object.freeze({ label: 'Ollama', isOllama: true }),
  omlx: Object.freeze({ label: 'oMLX', isOllama: false }),
  lmstudio: Object.freeze({ label: 'LM Studio', isOllama: false }),
  openai: Object.freeze({ label: 'OpenAI-compatible', isOllama: false }),
});

/**
 * Resolve a custom API key string: either an environment variable reference
 * (`DECISION_API_KEY` or `$DECISION_API_KEY`) or a literal secret. Never log the token.
 * @param {unknown} rawKey
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ token: string, kind: 'env' | 'inline' | 'none', envName?: string }}
 */
export function resolveDecisionApiKey(rawKey, env = process.env) {
  const raw = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!raw) return { token: '', kind: 'none' };
  const m = raw.match(ENV_VAR_NAME_RE);
  if (m) {
    const envName = m[1];
    const fromEnv = typeof env?.[envName] === 'string' ? env[envName].trim() : '';
    if (fromEnv) return { token: fromEnv, kind: 'env', envName };
    if (raw.startsWith('$')) return { token: '', kind: 'env', envName };
  }
  return { token: raw, kind: 'inline' };
}

/**
 * Whether a model name looks like an embedding model rather than a chat/text model.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isLikelyEmbeddingModel(name) {
  return EMBEDDING_MODEL_RE.test(String(name ?? ''));
}

/**
 * Built-in local model server candidates on loopback for this platform.
 * oMLX (port 8000) is macOS-only.
 * @param {string} [platform]
 */
export function localServiceCandidates(platform = process.platform) {
  const list = [
    {
      id: 'ollama',
      kind: 'ollama',
      label: 'Ollama',
      port: 11434,
      baseUrl: 'http://127.0.0.1:11434/v1',
      probeUrl: 'http://127.0.0.1:11434/api/tags',
    },
    {
      id: 'ollama-15434',
      kind: 'ollama',
      label: 'Ollama',
      port: 15434,
      baseUrl: 'http://127.0.0.1:15434/v1',
      probeUrl: 'http://127.0.0.1:15434/api/tags',
    },
    {
      id: 'lmstudio',
      kind: 'lmstudio',
      label: 'LM Studio',
      port: 1234,
      baseUrl: 'http://127.0.0.1:1234/v1',
      probeUrl: 'http://127.0.0.1:1234/v1/models',
    },
  ];
  if (platform === 'darwin') {
    list.push({
      id: 'omlx',
      kind: 'omlx',
      label: 'oMLX',
      port: 8000,
      baseUrl: 'http://127.0.0.1:8000/v1',
      probeUrl: 'http://127.0.0.1:8000/v1/models',
    });
  }
  return list;
}

/**
 * Parse `DSH_SLATE_PROBE_CANDIDATES` (`kind=url` separated by commas, semicolons, or whitespace).
 * Only plain `http://127.0.0.1:<port>` or `http://localhost:<port>` (optionally `/v1`) without
 * credentials, query params, or hash fragments are accepted.
 * @param {unknown} value
 * @returns {{ candidates: Array<object>, rejected: Array<{ entry: string, reason: string }> }}
 */
export function probeCandidatesFromEnv(value) {
  const candidates = [];
  const rejected = [];
  for (const entry of String(value ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const at = entry.indexOf('=');
    const kind = at > 0 ? entry.slice(0, at).trim().toLowerCase() : '';
    const spec = Object.hasOwn(EXTRA_KINDS, kind) ? EXTRA_KINDS[kind] : null;
    if (!spec) {
      rejected.push({ entry, reason: 'kind' });
      continue;
    }
    let url;
    try {
      url = new URL(entry.slice(at + 1).trim());
    } catch {
      rejected.push({ entry, reason: 'url' });
      continue;
    }
    const host = url.hostname.toLowerCase();
    const pathName = url.pathname.replace(/\/+$/, '');
    const port = Number(url.port);
    if (url.protocol !== 'http:' || (host !== '127.0.0.1' && host !== 'localhost')) {
      rejected.push({ entry, reason: 'not-local' });
      continue;
    }
    if (
      !Number.isInteger(port)
      || port < 1
      || port > 65535
      || url.username
      || url.password
      || url.search
      || url.hash
      || (pathName !== '' && pathName !== '/v1')
    ) {
      rejected.push({ entry, reason: 'url' });
      continue;
    }
    const origin = `http://${host}:${port}`;
    const baseUrl = `${origin}/v1`;
    const probeUrl = spec.isOllama ? `${origin}/api/tags` : `${baseUrl}/models`;
    if (candidates.some((item) => item.baseUrl === baseUrl)) continue;
    candidates.push({
      id: `env-${kind}-${port}`,
      kind,
      label: spec.label,
      port,
      baseUrl,
      probeUrl,
    });
  }
  return { candidates, rejected };
}

function extractChatModels(kind, body, maxCount) {
  const isOllama = kind === 'ollama';
  const rawList = isOllama
    ? (Array.isArray(body?.models) ? body.models.map((item) => item?.name ?? item?.model) : [])
    : (Array.isArray(body?.data) ? body.data.map((item) => item?.id) : (Array.isArray(body?.models) ? body.models.map((item) => item?.name ?? item?.model) : []));
  const seen = new Set();
  const out = [];
  for (const raw of rawList) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id) || isLikelyEmbeddingModel(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= maxCount) break;
  }
  return out;
}

function redactToken(text, token) {
  const msg = String(text ?? '');
  if (!token) return msg;
  return msg.split(token).join('[REDACTED]');
}

function isTimeoutError(error) {
  if (!error || typeof error !== 'object') return false;
  return (
    error.name === 'TimeoutError'
    || error.code === 'ETIMEDOUT'
    || /timed?\s*out|timeout/i.test(String(error.message ?? ''))
  );
}

/**
 * Probe local model services in parallel. Never sends keys, never follows redirects,
 * and filters out embedding models.
 * @param {{ platform?: string, fetchImpl?: typeof fetch, timeoutMs?: number, env?: Record<string, string | undefined> }} [opts]
 */
export async function probeLocalDecisionServices({
  platform = process.platform,
  fetchImpl = globalThis.fetch,
  timeoutMs = LOCAL_PROBE_TIMEOUT_MS,
  env = process.env,
} = {}) {
  const skipBuiltIn = TRUTHY_ENV_RE.test(String(env?.DSH_SLATE_NO_DEFAULT_PROBE ?? '').trim());
  const builtIn = skipBuiltIn ? [] : localServiceCandidates(platform);
  const extra = probeCandidatesFromEnv(env?.DSH_SLATE_PROBE_CANDIDATES).candidates
    .filter((item) => !builtIn.some((known) => known.baseUrl === item.baseUrl));
  const candidates = [...builtIn, ...extra];

  return Promise.all(candidates.map(async (candidate) => {
    const baseOut = {
      id: candidate.id,
      kind: candidate.kind,
      label: candidate.label,
      port: candidate.port,
      baseUrl: candidate.baseUrl,
      ok: false,
      running: false,
      needsKey: false,
      models: [],
    };
    if (typeof fetchImpl !== 'function') return baseOut;
    try {
      const response = await fetchImpl(candidate.probeUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
      if (!response.ok) {
        return {
          ...baseOut,
          running: true,
          needsKey: response.status === 401 || response.status === 403,
        };
      }
      const rawText = await response.text();
      let body;
      try {
        body = rawText ? JSON.parse(rawText) : null;
      } catch {
        return { ...baseOut, running: true };
      }
      if (!body || typeof body !== 'object') {
        return { ...baseOut, running: true };
      }
      return {
        ...baseOut,
        ok: true,
        running: true,
        models: extractChatModels(candidate.kind, body, MAX_MODELS_PER_SERVICE),
      };
    } catch {
      return baseOut;
    }
  }));
}

/**
 * Fetch available chat models from a user-provided OpenAI-compatible base URL.
 * Validates HTTPS (plain HTTP only on loopback), resolves API key references safely,
 * rejects redirects, and filters out embedding models.
 * @param {{ baseUrl?: string, apiKey?: string, fetchImpl?: typeof fetch, timeoutMs?: number, env?: Record<string, string | undefined> }} [opts]
 */
export async function listEndpointChatModels({
  baseUrl,
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = LIST_MODELS_TIMEOUT_MS,
  env = process.env,
} = {}) {
  if (isInsecureDecisionBaseUrl(baseUrl)) {
    return {
      ok: false,
      models: [],
      errorCode: 'INSECURE_URL',
      error: 'Base URL must use https (plain http only for localhost)',
    };
  }
  const cleanBase = sanitizeDecisionBaseUrl(baseUrl);
  if (!cleanBase) {
    return {
      ok: false,
      models: [],
      errorCode: 'INVALID_CONFIG',
      error: 'Base URL is required',
    };
  }
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      models: [],
      errorCode: 'NO_SERVICE',
      error: 'HTTP fetch is unavailable',
    };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(cleanBase);
  } catch {
    return {
      ok: false,
      models: [],
      errorCode: 'INVALID_CONFIG',
      error: 'Invalid Base URL',
    };
  }

  const pathName = parsedUrl.pathname.replace(/\/+$/, '');
  const port = Number(parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80));
  const isOllamaRoot = isLoopbackHost(parsedUrl.hostname) && (port === 11434 || port === 15434) && pathName === '';
  const suggestedBaseUrl = isOllamaRoot ? `${cleanBase}/v1` : undefined;
  let targetUrl;
  if (isOllamaRoot) {
    targetUrl = `${cleanBase}/api/tags`;
  } else if (cleanBase.endsWith('/chat/completions')) {
    targetUrl = `${cleanBase.slice(0, -'/chat/completions'.length)}/models`;
  } else {
    targetUrl = `${cleanBase}/models`;
  }

  const resolvedKey = resolveDecisionApiKey(apiKey, env);
  const headers = { accept: 'application/json' };
  if (resolvedKey.token) {
    headers.authorization = `Bearer ${resolvedKey.token}`;
  }

  try {
    const response = await fetchImpl(targetUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
    if (!response.ok) {
      const errorCode = response.status === 401 || response.status === 403
        ? 'AUTH'
        : (response.status === 429 ? 'RATE_LIMIT' : 'LLM_FAILED');
      const v1Hint = suggestedBaseUrl || (response.status === 404 && pathName === '' ? `${cleanBase}/v1` : undefined);
      return {
        ok: false,
        models: [],
        errorCode,
        error: `HTTP ${response.status}`,
        ...(v1Hint ? { suggestedBaseUrl: v1Hint } : {}),
      };
    }
    const rawText = await response.text();
    let body;
    try {
      body = rawText ? JSON.parse(rawText) : null;
    } catch {
      return {
        ok: false,
        models: [],
        errorCode: 'BAD_JSON',
        error: 'Endpoint response was not valid JSON',
      };
    }
    if (!body || typeof body !== 'object') {
      return {
        ok: false,
        models: [],
        errorCode: 'BAD_JSON',
        error: 'Endpoint response was not valid JSON',
      };
    }
    const models = extractChatModels(isOllamaRoot ? 'ollama' : 'openai', body, MAX_LISTED_MODELS);
    return {
      ok: true,
      models,
      ...(suggestedBaseUrl ? { suggestedBaseUrl } : {}),
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : 'Failed to list models';
    return {
      ok: false,
      models: [],
      errorCode: isTimeoutError(error) ? 'TIMEOUT' : 'LLM_FAILED',
      error: redactToken(rawMsg, resolvedKey.token).slice(0, 200),
    };
  }
}
