/**
 * Session shell-execution extraction and FR-05 automatic evidence verification
 * for DeepSeek Harness 0.2.2-rc.5.
 */

import { createHash } from 'node:crypto';

const SHELL_TOOL_NAMES = new Set([
  'bash',
  'pwsh',
  'shell',
  'powershell',
  'cmd',
  'ops_bash',
  'ops_pwsh',
  'ops_shell',
]);
const MAX_SUMMARY_CHARS = 360;

/**
 * Iterate session events regardless of whether the session exposes `eventAt(seq)`
 * (real DSH Session) or an `events` array (unit-test fixture).
 * @param {object | undefined} session
 * @returns {Array<object>}
 */
function readSessionEvents(session) {
  if (!session) return [];
  if (typeof session.seq === 'number' && typeof session.eventAt === 'function') {
    const out = [];
    for (let seq = 0; seq < session.seq; seq++) {
      const event = session.eventAt(seq);
      if (event) out.push(event);
    }
    return out;
  }
  if (Array.isArray(session.events)) {
    return session.events;
  }
  return [];
}

/**
 * Safely parse JSON tool arguments into a plain object.
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Extract plain text from tool result message content blocks.
 * @param {unknown} content
 * @returns {string}
 */
function extractResultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

const PURE_SETUP_PATTERNS = [
  /^cd(?:\s|$)/i,
  /^pushd(?:\s|$)/i,
  /^set-location(?:\s|$)/i,
  /^export\s+[A-Za-z_][A-Za-z0-9_]*=/,
  /^unset\s+[A-Za-z_][A-Za-z0-9_]*/,
  /^umask(?:\s|$)/,
  /^set\s+(?:-[a-zA-Z]+|-o\s+[a-zA-Z0-9_-]+)/,
  /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"])*"|'[^']*'|\S*)$/,
  /^\$env:[A-Za-z_][A-Za-z0-9_]*\s*=/i,
  /^\$erroractionpreference\s*=/i,
];

function isPureSetupSegment(segment) {
  const trimmed = String(segment || '').trim();
  if (!trimmed) return true;
  return PURE_SETUP_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function enablesErrexit(segment) {
  const trimmed = String(segment || '').trim();
  return (
    /^set\s+(?:-[a-zA-Z]*e[a-zA-Z]*(?:\s|$)|[^;|\n]*-o\s+errexit\b)/i.test(trimmed) ||
    /^\$erroractionpreference\s*=\s*['"]?stop['"]?$/i.test(trimmed)
  );
}

function disablesErrexit(segment) {
  const trimmed = String(segment || '').trim();
  return (
    /^set\s+(?:\+[a-zA-Z]*e[a-zA-Z]*(?:\s|$)|[^;|\n]*\+o\s+errexit\b)/i.test(trimmed) ||
    /^\$erroractionpreference\s*=\s*['"]?(?:continue|silentlycontinue|ignore|inquire)['"]?$/i.test(trimmed)
  );
}

function enablesPipefail(segment) {
  const trimmed = String(segment || '').trim();
  return /^set\b[^;|\n]*-o\s+pipefail\b/i.test(trimmed);
}

function disablesPipefail(segment) {
  const trimmed = String(segment || '').trim();
  return /^set\b[^;|\n]*\+o\s+pipefail\b/i.test(trimmed);
}

function isControlFlowOrNegation(segment) {
  const trimmed = String(segment || '').trim();
  if (!trimmed) return false;
  return (
    /^!\s+/.test(trimmed) ||
    /^(?:if|while|until|case|eval)\b/i.test(trimmed) ||
    /\btrap\s+.*(?:\bERR\b|\bEXIT\b)/i.test(trimmed)
  );
}

function stripShellComments(src) {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let atWordStart = true;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1] || '';

    if (inSingle) {
      out += ch;
      if (ch === "'") inSingle = false;
      atWordStart = false;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '\\' && (next === '"' || next === '\\')) {
        out += next;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      atWordStart = false;
      continue;
    }

    if (ch === '\\' && next) {
      out += ch + next;
      i += 1;
      atWordStart = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
      atWordStart = false;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      atWordStart = false;
      continue;
    }

    if (ch === '#' && atWordStart) {
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') {
        i += 1;
      }
      if (i < src.length) {
        out += src[i];
      }
      atWordStart = true;
      continue;
    }

    out += ch;
    atWordStart = /[\s;|&(\n\r{]/.test(ch);
  }
  return out;
}

function extractWrappedGroupBody(segment) {
  let trimmed = String(segment || '').trim();
  // Strip trailing shell redirections like `2>&1`, `>/dev/null`, `>> out.log`, `< in.txt`
  while (/(?:\s+(?:\d*>>?|\d*<&|\d*>&|&>>?|<)\s*(?:\S+)|\s+\d*>&\d+)$/.test(trimmed)) {
    const next = trimmed.replace(/(?:\s+(?:\d*>>?|\d*<&|\d*>&|&>>?|<)\s*(?:\S+)|\s+\d*>&\d+)$/, '').trim();
    if (next === trimmed) break;
    trimmed = next;
  }
  if (trimmed.length >= 2 && trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed.slice(1, -1).trim();
  }
  if (trimmed.length >= 2 && trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed.slice(1, -1).trim();
  }
  return null;
}

function extractNestedShellCommand(segment) {
  const trimmed = String(segment || '').trim();
  // Match `bash -c "..."`, `sh -c '...'`, `zsh -c "..."`, `pwsh -Command "..."`
  const posix = trimmed.match(/^(?:bash|sh|zsh|dash|ksh)\s+((?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c)\s+(['"])([\s\S]+)\2$/i);
  if (posix) {
    const flags = posix[1];
    const hasErrexitFlag = /(?:^|\s)-[a-zA-Z]*e[a-zA-Z]*(?:\s|$)/.test(flags);
    return { inner: posix[3], errexit: hasErrexitFlag };
  }
  const pwsh = trimmed.match(/^(?:pwsh|powershell)(?:\.exe)?\s+(?:-c|-command)\s+(['"])([\s\S]+)\1$/i);
  if (pwsh) {
    return { inner: pwsh[2], errexit: false };
  }
  return null;
}

/**
 * Quote-aware top-level shell tokenizer that strips unquoted comments and splits
 * sequential statements (`;`, `\n`), fail-fast chains (`&&`), pipes (`|`, `|&`),
 * logical fallbacks (`||`), background `&`, subshells `(...)`, brace groups `{...}`,
 * and nested `bash -c` / `pwsh -Command` invocations.
 *
 * @param {string} command
 * @param {{ depth?: number, initialErrexit?: boolean, initialPipefail?: boolean }} [opts]
 * @returns {{
 *   masked: boolean,
 *   statements: Array<string>,
 *   exitCodeSegments: Array<string>,
 *   allSegments: Array<string>
 * }}
 */
export function analyzeShellCommand(command, opts = {}) {
  const src = stripShellComments(String(command || '')).trim();
  const depth = Number(opts.depth || 0);
  if (!src) {
    return { masked: false, statements: [], exitCodeSegments: [], allSegments: [] };
  }

  const statements = [];
  let currentParts = [];
  let buf = '';
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let braceDepth = 0;

  const flushToken = (op = null) => {
    const trimmed = buf.trim();
    if (trimmed) {
      currentParts.push({ kind: 'seg', text: trimmed });
    }
    buf = '';
    if (op) {
      currentParts.push({ kind: 'op', op });
    }
  };

  const flushStatement = () => {
    flushToken();
    if (currentParts.length > 0) {
      statements.push(currentParts);
      currentParts = [];
    }
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1] || '';

    if (inSingle) {
      buf += ch;
      if (ch === "'") inSingle = false;
      continue;
    }

    if (inDouble) {
      buf += ch;
      if (ch === '\\' && (next === '"' || next === '\\')) {
        buf += next;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '\\' && next) {
      buf += ch + next;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      buf += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      buf += ch;
      continue;
    }
    if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
      buf += ch;
      continue;
    }
    if (ch === '{' && parenDepth === 0 && (!buf.trim() || /[\s;|&(]$/.test(buf))) {
      braceDepth += 1;
      buf += ch;
      continue;
    }
    if (ch === '}' && parenDepth === 0 && braceDepth > 0) {
      braceDepth -= 1;
      buf += ch;
      continue;
    }

    if (parenDepth === 0 && braceDepth === 0) {
      if (ch === ';' || ch === '\n' || ch === '\r') {
        if (ch === ';' && next === ';') {
          flushToken(';;');
          i += 1;
        } else {
          flushStatement();
        }
        continue;
      }
      if (ch === '|' && next === '|') {
        flushToken('||');
        i += 1;
        continue;
      }
      if (ch === '&' && next === '&') {
        flushToken('&&');
        i += 1;
        continue;
      }
      if (ch === '|' && next === '&') {
        flushToken('|');
        i += 1;
        continue;
      }
      if (ch === '|') {
        flushToken('|');
        continue;
      }
      if (ch === '&') {
        const prev = src[i - 1] || '';
        // Preserve redirections like `2>&1`, `&>`, `<&0`, `>&2`
        if (prev === '>' || prev === '<' || next === '>') {
          buf += ch;
          continue;
        }
        flushToken('&');
        continue;
      }
    }

    buf += ch;
  }
  flushStatement();

  let masked = false;
  let errexitActive = Boolean(opts.initialErrexit);
  let pipefailActive = Boolean(opts.initialPipefail);
  const statementTexts = [];
  const allSegments = [];
  const perStatementSegments = [];

  for (let idx = 0; idx < statements.length; idx++) {
    const parts = statements[idx];
    const segs = parts.filter((p) => p.kind === 'seg').map((p) => p.text);
    const ops = parts.filter((p) => p.kind === 'op').map((p) => p.op);
    const stmtText = segs.join(' ');
    statementTexts.push(stmtText);
    allSegments.push(...segs);

    if (ops.includes('||') || ops.includes('&') || ops.includes(';;')) {
      masked = true;
    }
    if (ops.includes('|') && !pipefailActive) {
      masked = true;
    }
    if (segs.some(isControlFlowOrNegation)) {
      masked = true;
    }

    const expandedSegs = [];
    for (const seg of segs) {
      expandedSegs.push(seg);
      if (depth < 3) {
        const groupBody = extractWrappedGroupBody(seg);
        if (groupBody) {
          const innerAnalysis = analyzeShellCommand(groupBody, {
            depth: depth + 1,
            initialErrexit: errexitActive,
            initialPipefail: pipefailActive,
          });
          allSegments.push(...innerAnalysis.allSegments);
          if (innerAnalysis.masked) {
            masked = true;
          } else {
            expandedSegs.push(...innerAnalysis.exitCodeSegments);
          }
          continue;
        }
        const nested = extractNestedShellCommand(seg);
        if (nested) {
          const innerAnalysis = analyzeShellCommand(nested.inner, {
            depth: depth + 1,
            initialErrexit: nested.errexit,
            initialPipefail: false,
          });
          allSegments.push(...innerAnalysis.allSegments);
          if (innerAnalysis.masked) {
            masked = true;
          }
        }
      }
    }

    // Track `set -e` / `set +e` and `set -o pipefail` / `set +o pipefail` transitions accurately.
    const setsErrexit = segs.some(enablesErrexit);
    const unsetsErrexit = segs.some(disablesErrexit);
    const setsPipefail = segs.some(enablesPipefail);
    const unsetsPipefail = segs.some(disablesPipefail);

    if (unsetsErrexit) errexitActive = false;
    else if (setsErrexit) errexitActive = true;

    if (unsetsPipefail) pipefailActive = false;
    else if (setsPipefail) pipefailActive = true;

    const isLast = idx === statements.length - 1;
    perStatementSegments.push({ segs: expandedSegs, errexitActive });

    if (!isLast) {
      const allSetupOrOption = segs.every(
        (s) =>
          isPureSetupSegment(s) ||
          enablesErrexit(s) ||
          disablesErrexit(s) ||
          enablesPipefail(s) ||
          disablesPipefail(s)
      );
      if (!errexitActive && !allSetupOrOption) {
        // Sequential statement before `;` / newline without active `set -e` discards its exit code.
        masked = true;
      }
    }
  }

  let exitCodeSegments = [];
  if (!masked && perStatementSegments.length > 0) {
    for (let i = 0; i < perStatementSegments.length; i++) {
      const entry = perStatementSegments[i];
      if (entry.errexitActive || i === perStatementSegments.length - 1) {
        exitCodeSegments.push(...entry.segs);
      }
    }
  }

  return {
    masked,
    statements: statementTexts,
    exitCodeSegments,
    allSegments,
  };
}

function hasMaskedExitCode(command) {
  return analyzeShellCommand(command).masked;
}

/**
 * Parse rendered bash/pwsh tool output markers produced by `dsh-tool-bash`.
 * @param {string} text
 * @param {boolean} isError
 * @param {string} [command]
 * @returns {{ status: 'passed' | 'failed' | 'running' | 'masked', exitCode: number | null }}
 */
export function parseShellOutputStatus(text, isError, command = '') {
  const exitMatch = text.match(/\[exit code:\s*(-?\d+)\]/m);
  const parsedExitCode = exitMatch ? Number(exitMatch[1]) : null;
  if (isError) {
    return { status: 'failed', exitCode: parsedExitCode };
  }
  if (/^started background job /m.test(text) || /\[still running after \d+ms\b[^\]]*\]/m.test(text)) {
    return { status: 'running', exitCode: null };
  }
  const hasFailureMarker =
    /\[timed out after \d+ms\]/m.test(text) ||
    /\[(?:killed by )?signal:\s*[^\]]+\]/m.test(text) ||
    /\[stopped:\s*[^\]]+\]/m.test(text) ||
    /\[cancelled\]/m.test(text) ||
    /\[error:\s*[^\]]+\]/m.test(text) ||
    /\[[A-Z][A-Z0-9_]+;\s*effects:\s*(?:none|unknown);\s*retry:\s*[^\]]+\]/m.test(text) ||
    /\[(?:POLICY_DENIED|EXECUTION_RESTRICTED|AUTHORITY_CHANGED|INVALID_BASH_ARGUMENT|STATUS_DLL_INIT_FAILED|PERMISSION_DENIED):[^\]]*\]/m.test(text) ||
    /\[(?:workspace-write|read-only|sandbox)[^\]]*denied/im.test(text);
  if (hasFailureMarker) {
    return {
      status: 'failed',
      exitCode: parsedExitCode !== null && parsedExitCode !== 0 ? parsedExitCode : null,
    };
  }
  if (parsedExitCode !== null) {
    if (parsedExitCode === 0 && hasMaskedExitCode(command)) {
      return { status: 'masked', exitCode: null };
    }
    return { status: parsedExitCode === 0 ? 'passed' : 'failed', exitCode: parsedExitCode };
  }
  if (hasMaskedExitCode(command)) {
    return { status: 'masked', exitCode: null };
  }
  return { status: 'passed', exitCode: 0 };
}

/**
 * Create a compact single-screen summary for sidebar display without flooding the panel.
 * @param {string} text
 * @returns {string}
 */
export function summarizeOutput(text) {
  const clean = String(text || '').trim().replace(/\r\n/g, '\n');
  if (!clean) return '(无输出)';
  if (clean.length <= MAX_SUMMARY_CHARS) return clean;
  const lines = clean.split('\n').filter((line) => line.trim().length > 0);
  const head = lines.slice(0, 3).join('\n');
  const tail = lines.slice(-4).join('\n');
  const combined = lines.length <= 7 ? clean : `${head}\n...\n${tail}`;
  if (combined.length <= MAX_SUMMARY_CHARS) return combined;
  return `${combined.slice(0, MAX_SUMMARY_CHARS - 3)}...`;
}

/**
 * Extract ordered shell executions from a DSH Session object.
 * @param {object | undefined} session
 * @returns {Array<{
 *   callId: string,
 *   seq: number,
 *   toolName: string,
 *   command: string,
 *   cwd: string | undefined,
 *   status: 'passed' | 'failed' | 'running',
 *   exitCode: number | null,
 *   outputText: string,
 *   outputSummary: string
 * }>}
 */
export function extractShellExecutions(session) {
  const events = readSessionEvents(session);
  const pendingCalls = new Map();
  const executions = [];

  for (const event of events) {
    if (event.type === 'tool/call' && event.data && SHELL_TOOL_NAMES.has(event.data.name)) {
      const args = parseArgs(event.data.arguments);
      const rawCommand = typeof args.command === 'string' ? args.command.trim() : '';
      const rawScriptPath = typeof args.script_path === 'string' ? args.script_path.trim() : '';
      const command = rawCommand || (rawScriptPath ? `bash ${rawScriptPath}` : '');
      const workdir = typeof args.workdir === 'string' && args.workdir.trim() ? args.workdir.trim() : undefined;
      if (event.data.callId && command) {
        pendingCalls.set(event.data.callId, {
          callId: event.data.callId,
          seq: event.seq ?? executions.length,
          toolName: event.data.name,
          command,
          workdir,
        });
      }
      continue;
    }

    const resultCallId =
      event.data?.message?.toolCallId ||
      event.data?.message?.source?.callId ||
      event.data?.message?.callId;

    if (event.type === 'tool/result' && resultCallId) {
      const call = pendingCalls.get(resultCallId);
      if (!call) continue;
      pendingCalls.delete(resultCallId);

      const outputText = extractResultText(event.data.message.content);
      const isError = Boolean(event.data.message.isError);
      const parsed = parseShellOutputStatus(outputText, isError, call.command);
      executions.push({
        callId: call.callId,
        seq: event.seq ?? call.seq,
        toolName: call.toolName,
        command: call.command,
        cwd: typeof event.data.meta?.cwd === 'string' ? event.data.meta.cwd : call.workdir,
        status: parsed.status,
        exitCode: parsed.exitCode,
        outputText,
        outputSummary: summarizeOutput(outputText),
      });
    }
  }

  return executions;
}

function normalizeCommand(cmd) {
  return String(cmd || '').trim().replace(/\s+/g, ' ');
}

function normalizeCommandLoose(cmd) {
  return normalizeCommand(cmd)
    .replace(/\\+/g, '/')
    .replace(/['"`]/g, '')
    .toLowerCase();
}

function extractTestPathTokens(cmd) {
  const matches = normalizeCommand(cmd)
    .replace(/\\+/g, '/')
    .toLowerCase()
    .match(/[a-z0-9_./-]+\.(?:test|spec)\.[a-z0-9]+/g);
  return matches ? [...new Set(matches)] : [];
}

function runnerSignature(looseCmd) {
  const tokens = String(looseCmd || '').trim().split(/\s+/).filter(Boolean);
  let idx = 0;
  while (idx < tokens.length && (/^[a-z_][a-z0-9_]*=/.test(tokens[idx]) || tokens[idx] === 'env')) {
    idx += 1;
  }
  const rawHead = tokens[idx] || '';
  if (!rawHead) return '';
  const head = (rawHead.split('/').pop() || rawHead).replace(/\.(?:exe|cmd|bat|ps1)$/i, '');
  const arg1 = tokens[idx + 1] || '';
  const arg2 = tokens[idx + 2] || '';

  if (head === 'node') {
    if (arg1 === '--test') return 'node --test';
    if (arg1 === '-e' || arg1 === '--eval' || arg1 === '-p' || arg1 === '--print') return `node ${arg1}`;
    return 'node';
  }
  if (head === 'python' || head === 'python3' || head === 'py') {
    if (arg1 === '-m' && arg2) return `python -m ${arg2}`;
    if (arg1 === '-c') return 'python -c';
    return 'python';
  }
  if (head === 'npm' || head === 'pnpm' || head === 'yarn' || head === 'bun') {
    if (arg1 === 'run' && arg2) return `${head} run ${arg2}`;
    if (arg1 === 't') return `${head} test`;
    return arg1 ? `${head} ${arg1}` : head;
  }
  if (head === 'cargo' || head === 'go' || head === 'dotnet' || head === 'npx') {
    return arg1 ? `${head} ${arg1}` : head;
  }
  return head;
}

function extractCoreReportedCommand(command) {
  const norm = normalizeCommand(command);
  if (!norm) return '';
  const analysis = analyzeShellCommand(norm);
  const segs = analysis.exitCodeSegments.length > 0 ? analysis.exitCodeSegments : analysis.allSegments;
  if (segs.length <= 1) return norm;
  const nonSetup = segs.filter((seg) => !isPureSetupSegment(seg));
  if (nonSetup.length === 1) return normalizeCommand(nonSetup[0]);
  return norm;
}

const NON_EXEC_INFO_FLAGS = new Set([
  '--help',
  '-h',
  '--version',
  '--dry-run',
  '--collect-only',
  '--list',
  '--list-tests',
  '--listtests',
  '--no-run',
  '--show-config',
  '--check',
]);

function extractNonExecFlags(rawCmd) {
  const tokens = String(rawCmd || '').trim().split(/\s+/).filter(Boolean);
  const found = [];
  for (const tok of tokens) {
    const clean = tok.replace(/['"`]/g, '');
    if (clean === '-V' || NON_EXEC_INFO_FLAGS.has(clean.toLowerCase())) {
      found.push(clean === '-V' ? '-V' : clean.toLowerCase());
    }
  }
  return found;
}

function segmentMatchesReported(segmentText, repNorm, repCore) {
  const segClean = stripShellComments(segmentText);
  const segNorm = normalizeCommand(segClean);
  if (!segNorm) return false;
  const repClean = stripShellComments(repNorm);
  const repCoreClean = stripShellComments(repCore);
  const repLoose = normalizeCommandLoose(repClean);
  const repCoreLoose = normalizeCommandLoose(repCoreClean);
  const segLoose = normalizeCommandLoose(segNorm);

  // Never let a `--help` / `--version` / `-V` / `--dry-run` / `--no-run` / `--collect-only` invocation
  // certify a reported test command that did not explicitly ask for that flag (while allowing `-v` verbose).
  const segInfoFlags = extractNonExecFlags(segNorm);
  if (segInfoFlags.length > 0) {
    const repInfoFlags = new Set(extractNonExecFlags(repCoreClean || repClean));
    if (segInfoFlags.some((flag) => !repInfoFlags.has(flag))) {
      return false;
    }
  }

  if (segNorm === repNorm || segLoose === repLoose) return true;
  if (repCore && (segNorm === repCore || segLoose === repCoreLoose)) return true;

  // Support `script_path` synthesized as `bash <path>` / `sh <path>` / `pwsh <path>`.
  for (const runner of ['bash ', 'sh ', 'pwsh ']) {
    if (segLoose === runner + repLoose || (repCoreLoose && segLoose === runner + repCoreLoose)) {
      return true;
    }
  }

  // Allow an execution that ran a broader invocation of the SAME command (e.g. extra test files/flags),
  // strictly anchored at the start token boundary (NEVER reverse `repLoose.includes(segLoose)`).
  if (repLoose.length >= 4 && segLoose.startsWith(`${repLoose} `)) return true;
  if (repCoreLoose.length >= 4 && segLoose.startsWith(`${repCoreLoose} `)) return true;

  // Allow matching test-file paths only when the runner signature matches
  // (blocks `cat test/a.test.js` AND `node -e "console.log('test/a.test.js')"` spoofing `node --test test/a.test.js`).
  const targetForHead = repCoreLoose || repLoose;
  const sigSeg = runnerSignature(segLoose);
  const sigRep = runnerSignature(targetForHead);
  const tokens = extractTestPathTokens(repCore || repNorm);
  if (sigSeg && sigSeg === sigRep && tokens.length > 0 && tokens.every((tok) => segLoose.includes(tok))) {
    return true;
  }

  return false;
}

/**
 * Find the most recent shell execution matching a reported command.
 * - For `requireCommand: true` (mandatory when verifying `passed`), an omitted command NEVER matches.
 * - For passing executions, only non-masked exit-code-determining segments are eligible.
 * - For failed executions, any executed segment may match so real failures override false `passed` claims.
 *
 * @param {string} command
 * @param {Array<ReturnType<typeof extractShellExecutions>[number]>} executions
 * @param {{ requireCommand?: boolean, failedOnlyFallback?: boolean }} [options]
 */
function findMatchingExecution(command, executions, options = {}) {
  const norm = normalizeCommand(command);
  const requireCommand = Boolean(options.requireCommand);
  const failedOnlyFallback = Boolean(options.failedOnlyFallback);

  if (!norm) {
    if (requireCommand) return null;
    if (failedOnlyFallback) {
      for (let i = executions.length - 1; i >= 0; i--) {
        if (executions[i].status === 'failed') return executions[i];
      }
      return null;
    }
    return null;
  }

  const repCore = extractCoreReportedCommand(norm);

  for (let i = executions.length - 1; i >= 0; i--) {
    const exec = executions[i];
    const analysis = analyzeShellCommand(exec.command);
    if (exec.status === 'passed') {
      if (analysis.masked) continue;
      if (
        (analysis.statements.length <= 1 &&
          !extractWrappedGroupBody(stripShellComments(exec.command)) &&
          segmentMatchesReported(exec.command, norm, repCore)) ||
        analysis.exitCodeSegments.some((seg) => segmentMatchesReported(seg, norm, repCore))
      ) {
        return exec;
      }
      continue;
    }

    // Failed / masked / running executions: match across full command or any executed segment
    // so a real failure or masked run is accurately detected.
    if (
      segmentMatchesReported(exec.command, norm, repCore) ||
      analysis.allSegments.some((seg) => segmentMatchesReported(seg, norm, repCore))
    ) {
      return exec;
    }
  }
  return null;
}

/**
 * Enforce FR-05 automatic evidence verification on model-reported verification checks.
 * Model claims of `passed` require an explicit command AND a matching real shell execution
 * in the session with exitCode === 0 and no exit-code masking.
 *
 * @param {Array<object>} reportedChecks
 * @param {Array<ReturnType<typeof extractShellExecutions>[number]>} shellExecutions
 * @param {{ writeOutput?: (checkId: string, text: string) => Promise<string | undefined>, now?: string, taskId?: string, sessionId?: string }} [options]
 * @returns {Promise<{ checks: Array<object>, downgradedCount: number, mismatchedCount: number }>}
 */
export async function verifyReportedChecks(reportedChecks, shellExecutions, options = {}) {
  const checks = [];
  let downgradedCount = 0;
  let mismatchedCount = 0;
  const now = options.now || new Date().toISOString();

  for (let i = 0; i < (reportedChecks || []).length; i++) {
    const raw = reportedChecks[i] || {};
    const title = String(raw.title || `检查 ${i + 1}`).trim();
    const reportedState = raw.state === 'passed' || raw.state === 'failed' || raw.state === 'running' ? raw.state : 'todo';
    const reportedCommand = typeof raw.command === 'string' ? raw.command.trim() : '';
    const note = typeof raw.note === 'string' ? raw.note.trim() : '';
    const matched =
      reportedState === 'passed'
        ? findMatchingExecution(reportedCommand, shellExecutions, { requireCommand: true })
        : reportedState === 'failed'
          ? findMatchingExecution(reportedCommand, shellExecutions, { failedOnlyFallback: true })
          : reportedCommand
            ? findMatchingExecution(reportedCommand, shellExecutions, { requireCommand: true })
            : null;
    const stableSeed = `${options.sessionId || ''}::${options.taskId || ''}::${title}::${i}`;
    const checkIdHint = raw.id
      ? String(raw.id)
      : `chk-${createHash('sha256').update(stableSeed).digest('hex').slice(0, 10)}`;

    let outputRef;
    if (matched && matched.outputText.length > 320 && typeof options.writeOutput === 'function') {
      outputRef = await options.writeOutput(checkIdHint, matched.outputText);
    }

    if (reportedState === 'passed') {
      if (!reportedCommand) {
        downgradedCount += 1;
        const detail = note ? `；原汇报：${note}` : '';
        checks.push({
          id: raw.id ? String(raw.id) : undefined,
          title,
          state: 'todo',
          exitCode: null,
          outputSummary: `声明已通过但未提供实际执行的命令（已降级为未验收）${detail}`,
          verifiedBy: undefined,
          evidenceMatched: false,
          startedAt: now,
          finishedAt: null,
        });
        continue;
      }

      if (matched && matched.status === 'passed' && matched.exitCode === 0) {
        checks.push({
          id: raw.id ? String(raw.id) : undefined,
          title,
          state: 'passed',
          command: reportedCommand || matched.command,
          exitCode: 0,
          outputSummary: note || matched.outputSummary,
          ...(outputRef ? { outputRef } : {}),
          verifiedBy: 'evidence',
          evidenceMatched: true,
          startedAt: now,
          finishedAt: now,
        });
      } else if (matched && matched.status === 'failed') {
        mismatchedCount += 1;
        const codeLabel = matched.exitCode === null ? '异常' : String(matched.exitCode);
        checks.push({
          id: raw.id ? String(raw.id) : undefined,
          title,
          state: 'failed',
          command: reportedCommand || matched.command,
          exitCode: matched.exitCode,
          outputSummary: `宿主核对未通过（实际退出码 ${codeLabel}）：${matched.outputSummary}`,
          ...(outputRef ? { outputRef } : {}),
          verifiedBy: undefined,
          evidenceMatched: true,
          startedAt: now,
          finishedAt: now,
        });
      } else {
        downgradedCount += 1;
        const detail = note ? `；原汇报：${note}` : '';
        checks.push({
          id: raw.id ? String(raw.id) : undefined,
          title,
          state: 'todo',
          ...(reportedCommand ? { command: reportedCommand } : {}),
          exitCode: null,
          outputSummary: `未在当前会话找到真实通过的测试执行记录（已降级为未验收）${detail}`,
          verifiedBy: undefined,
          evidenceMatched: false,
          startedAt: now,
          finishedAt: null,
        });
      }
      continue;
    }

    if (reportedState === 'failed') {
      const failedExitCode =
        matched && matched.status === 'failed'
          ? matched.exitCode
          : (typeof raw.exitCode === 'number' && raw.exitCode !== 0 ? raw.exitCode : null);
      checks.push({
        id: raw.id ? String(raw.id) : undefined,
        title,
        state: 'failed',
        ...(reportedCommand || matched?.command ? { command: reportedCommand || matched.command } : {}),
        exitCode: failedExitCode,
        outputSummary: note || matched?.outputSummary || '检查失败',
        ...(outputRef ? { outputRef } : {}),
        verifiedBy: undefined,
        evidenceMatched: Boolean(matched),
        startedAt: now,
        finishedAt: now,
      });
      continue;
    }

    checks.push({
      id: raw.id ? String(raw.id) : undefined,
      title,
      state: reportedState,
      ...(reportedCommand || matched?.command ? { command: reportedCommand || matched.command } : {}),
      exitCode: null,
      outputSummary: note || matched?.outputSummary || (reportedState === 'running' ? '执行中' : '待检查'),
      ...(outputRef ? { outputRef } : {}),
      verifiedBy: undefined,
      evidenceMatched: Boolean(matched),
      startedAt: now,
      finishedAt: null,
    });
  }

  return { checks, downgradedCount, mismatchedCount };
}
