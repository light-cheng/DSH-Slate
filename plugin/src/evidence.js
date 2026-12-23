/**
 * Shell evidence helpers (0 Token): command analysis, exit-code / masking
 * detection, output summaries and pure tool/call <-> tool/result pairing.
 */

import { isWindowsPathQuoteEnd } from './shell-command.js';
import { redactSecrets, stripHostTempPaths } from './redact.js';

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

const HEREDOC_WORD_RE = /^[A-Za-z_][A-Za-z0-9_.-]*/;

/**
 * Remove here-document bodies (`<<EOF`, `<<'EOF'`, `<<"EOF"`, `<<-EOF`, `<<\EOF`) and
 * PowerShell here-strings (`@'…'@`, `@"…"@`) from a shell line, keeping the marker. A body is
 * file content, not commands: `npm test` written into a script must never read as a check
 * (§2.7.3 rule 8). The line that ends the body is dropped with it; the newline after it stays
 * as a statement separator. A body with no end line runs to the end of the command.
 * @param {string} command
 * @returns {string}
 */
export function stripHeredocBodies(command) {
  const src = String(command || '');
  if (!src.includes('<<') && !/@['"][ \t]*\r?\n/.test(src)) return src;
  let out = '';
  let quote = '';
  let quoteStart = -1;
  let atWordStart = true;
  const pending = [];

  /**
   * From line start `from`, the first line `matches` accepts: `{ start, stop }` (stop = its
   * newline or the end), or `{ start: -1, stop: src.length }` when no line closes the body.
   */
  const skipBody = (from, matches) => {
    let j = from;
    while (j < src.length) {
      const nl = src.indexOf('\n', j);
      const stop = nl < 0 ? src.length : nl;
      if (matches(src.slice(j, stop).replace(/\r$/, ''))) return { start: j, stop };
      if (nl < 0) break;
      j = nl + 1;
    }
    return { start: -1, stop: src.length };
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && quote === '"' && i + 1 < src.length && !isWindowsPathQuoteEnd(src, i, quoteStart)) {
        out += src[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
      atWordStart = false;
      continue;
    }
    if (ch === '\\' && i + 1 < src.length) {
      out += ch + src[i + 1];
      i += 1;
      atWordStart = false;
      continue;
    }
    if (ch === '#' && atWordStart) {
      // A comment runs to the end of the line; a `<<` inside it starts nothing.
      while (i < src.length && src[i] !== '\n') out += src[i++];
      i -= 1;
      continue;
    }
    if ((ch === "'" || ch === '"') && src[i - 1] === '@' && /^[ \t]*\r?\n/.test(src.slice(i + 1))) {
      // PowerShell here-string: body until a line starting with `'@` / `"@`.
      const close = `${ch}@`;
      const bodyStart = src.indexOf('\n', i) + 1;
      const { start } = skipBody(bodyStart, (line) => line.trimStart().startsWith(close));
      out += `${ch}${close}`;
      i = start >= 0 ? src.indexOf(close, start) + 1 : src.length - 1;
      atWordStart = false;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      quoteStart = i;
      out += ch;
      atWordStart = false;
      continue;
    }
    if (ch === '<' && src[i + 1] === '<') {
      if (src[i + 2] === '<') {
        out += '<<<';
        i += 2;
        atWordStart = false;
        continue;
      }
      let j = i + 2;
      const dash = src[j] === '-';
      if (dash) j += 1;
      while (src[j] === ' ' || src[j] === '\t') j += 1;
      let delim = '';
      let end = j;
      const q = src[j];
      if (q === "'" || q === '"') {
        const close = src.indexOf(q, j + 1);
        if (close > j + 1) {
          delim = src.slice(j + 1, close);
          end = close + 1;
        }
      } else {
        const m = src.slice(src[j] === '\\' ? j + 1 : j).match(HEREDOC_WORD_RE);
        if (m) {
          delim = m[0];
          end = (src[j] === '\\' ? j + 1 : j) + delim.length;
        }
      }
      if (delim) {
        pending.push({ delim, dash });
        out += src.slice(i, end);
        i = end - 1;
        atWordStart = false;
        continue;
      }
    }
    if (ch === '\n' && pending.length) {
      out += ch;
      let next = i + 1;
      for (const { delim, dash } of pending.splice(0)) {
        const { stop } = skipBody(next, (line) => (dash ? line.replace(/^\t+/, '') : line).trim() === delim);
        next = stop + 1;
      }
      // Resume on the newline that ended the last body, so it still separates statements.
      i = next - 2;
      atWordStart = true;
      continue;
    }
    out += ch;
    atWordStart = /[\s;|&(\n{]/.test(ch);
  }
  return out;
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
  // `VAR=$(…)` / ``VAR=`…` ``: an assignment, not the check (§2.7.3 rule 8)
  /^[A-Za-z_][A-Za-z0-9_]*=(?:"?\$\([\s\S]*\)"?|"?`[^`]*`"?)$/,
  // Writing a file from a here-document (`cat > x.mjs <<'EOF'`, body already removed)
  /^cat\s+(?:-[A-Za-z]+\s+)*(?:\d?>>?\s*\S+\s+<<-?\s*\S+|<<-?\s*\S+\s+\d?>>?\s*\S+)$/,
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

// Keep the top-level operators so callers can distinguish a pipeline from a logical chain.
function splitShellStatements(command) {
  const src = stripShellComments(stripHeredocBodies(String(command || ''))).trim();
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
  return statements;
}

/**
 * Analyze top-level shell statements and nested groups or shell invocations for exit masking.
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
  const statements = splitShellStatements(command);
  const depth = Number(opts.depth || 0);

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

export function hasMaskedExitCode(command) {
  return analyzeShellCommand(command).masked;
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A trailing echo can report the previous statement's status (`$?`) or a segment
 * of the preceding pipeline (Bash `PIPESTATUS` or Zsh `pipestatus`). The pattern
 * matches its output with one capture group for the exit code.
 * @param {string} command
 * @returns {{ rest: string, pattern: RegExp, reportedCommand?: string } | null}
 */
export function trailingExitEcho(command) {
  const src = String(command || '').replace(/\s+$/, '').replace(/;$/, '').replace(/\s+$/, '');
  const m = /(^|[;\n])[ \t]*echo[ \t]+(?:-[neE]+[ \t]+)?((?:"[^"]*"|[^\s;&|<>'"`]+)(?:[ \t]+(?:"[^"]*"|[^\s;&|<>'"`]+))*)$/.exec(src);
  if (!m || !m[1]) return null;
  const arg = m[2];
  const rest = src.slice(0, m.index).trim();
  if (!rest) return null;
  const words = [...arg.matchAll(/"([^"]*)"|([^\s"]+)/g)].map((w) => (w[1] !== undefined ? w[1] : w[2]));
  const text = words.join(' ').trim().replace(/\s+/g, ' ');
  const reference = /\$(?:\?|\{\?\}|\{PIPESTATUS\[(0|[1-9]\d*)\]\}|\{pipestatus\[(0|[1-9]\d*)\]\}|pipestatus\[(0|[1-9]\d*)\])/.exec(text);
  if (!reference) return null;
  const before = text.slice(0, reference.index);
  const after = text.slice(reference.index + reference[0].length);
  // Other expansions (`$x`, `$(…)`) make the printed text unpredictable.
  if (/[$`\\]/.test(before + after)) return null;
  const lit = (s) => escapeRegExp(s).replace(/ /g, '\\s+');
  const pattern = new RegExp(`^${lit(before)}(-?\\d+)${lit(after)}$`);
  const statements = splitShellStatements(src);
  const last = statements.at(-1) || [];
  const [, bashIndex, zshBracedIndex, zshIndex] = reference;
  if (bashIndex === undefined && zshBracedIndex === undefined && zshIndex === undefined) {
    const lastStmt = last.filter((part) => part.kind === 'seg').map((part) => part.text).join(' ');
    if (!/^echo\b/.test(lastStmt) || !/\$(?:\?|\{\?\})/.test(lastStmt)) return null;
    return { rest, pattern };
  }

  if (last.length !== 1 || last[0].text !== src.slice(m.index + 1).trim()) return null;
  const pipeline = statements.at(-2);
  // A logical chain can skip the pipeline or mask a failure. Read only a standalone pipeline.
  if (!pipeline || pipeline.length < 3 || pipeline.length % 2 === 0 || !pipeline.every(
    (part, i) => i % 2 === 0 ? part.kind === 'seg' : part.op === '|'
  )) return null;
  const index = bashIndex !== undefined ? Number(bashIndex) : Number(zshBracedIndex ?? zshIndex) - 1;
  const reportedCommand = pipeline[index * 2]?.text;
  if (!reportedCommand || hasMaskedExitCode(reportedCommand)) return null;
  return { rest, pattern, reportedCommand };
}

/**
 * Read a trailing echo's number from the end of the command's stdout (see `matchExitEcho`).
 * @param {string} text
 * @param {string} command
 * @returns {number | null}
 */
export function echoedExitCode(text, command) {
  return matchExitEcho(text, trailingExitEcho(command));
}

// Host formats (DSH 0.2.2-rc.5). `dsh-tool-bash` `src/render.ts` `renderResult`: stdout,
// then — only when stderr is not empty — a `[stderr]` line and stderr; each stream that
// overflowed keeps its TAIL and ends with `[output truncated; full output: <path>]`
// (`streamText`); then `[exit code: N]` only when N is not 0 (and no signal). Around that,
// `dsh-spill-policy` keeps a head and a tail of an over-long result joined by a `[...]`
// line and ends it with `(Omitted N bytes. Full formatted result stored at: <path>. …)`
// (`src/index.ts` `GAP`, `src/notice.ts` `formatSpillNotice`). Slate's redaction may
// already have turned the paths into `[temp path]` / `[host temp file]`.
const SPILL_NOTICE = /^\((?:Omitted [\d,]+ bytes\.|More bytes were omitted\.)?(?: Omitted \d+ images\.)?\s*Full formatted result stored at:.*\)$/;
const STREAM_TRUNCATED = /^\[output truncated; full output: .*\]$/;
const SPILL_GAP = '[...]';
const STDERR_SEPARATOR = '[stderr]';
const NPM_ERROR_LINE = /^npm (?:error|ERR!)(?:\s|$)/;

/**
 * The echo writes to stdout, and the host prints stdout before its `[stderr]` section, so
 * the echo is the last line of the stdout section. Read only that line:
 * 1. drop the spill notice, then a non-zero `[exit code: N]` (the host never prints 0, so
 *    an `[exit code: 0]` line is the command's own echo);
 * 2. cut at the host's `[stderr]` line (more than one such line: unclear, nothing read);
 * 3. drop stdout's own truncation notice; the line left must match the echo.
 * When the spill cut the middle (`[...]`) and no `[stderr]` line is left, the cut may have
 * taken the separator and the tail may be stderr: only a non-zero code is read then. An
 * echoed 0 with `npm error` / `npm ERR!` in the stderr section is not read either.
 * @param {string} text
 * @param {{ pattern: RegExp, rest: string, reportedCommand?: string } | null} echo
 * @returns {number | null}
 */
function matchExitEcho(text, echo) {
  // For `$?`, the whole preceding command must preserve its exit code.
  if (!echo || (!echo.reportedCommand && hasMaskedExitCode(echo.rest))) return null;
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
  const dropBlank = (list) => {
    while (list.length && !list[list.length - 1]) list.pop();
  };
  dropBlank(lines);
  if (lines.length && SPILL_NOTICE.test(lines[lines.length - 1])) {
    lines.pop();
    dropBlank(lines);
  }
  const last = lines[lines.length - 1] || '';
  const marker = /^\[exit code:\s*(-?\d+)\]$/.exec(last);
  // The host prints no `[exit code: 0]`, so a last `[exit code: 0]` that matches the echo
  // is the echo's own line. Any other marker is read as the host's when the line above it
  // is the echo (a `[exit code: 0]` that is not the echo: an older host format); failing
  // that, the marker line itself may be what the echo printed.
  if (marker && !(Number(marker[1]) === 0 && echo.pattern.test(last))) {
    const code = readStdoutEcho(lines.slice(0, -1), echo);
    if (code !== null) return code;
  }
  return readStdoutEcho(lines, echo);
}

function readStdoutEcho(lines, echo) {
  const separators = lines.reduce((n, l) => n + (l === STDERR_SEPARATOR ? 1 : 0), 0);
  if (separators > 1) return null;
  const at = lines.indexOf(STDERR_SEPARATOR);
  const stdout = at < 0 ? lines.slice() : lines.slice(0, at);
  const stderr = at < 0 ? [] : lines.slice(at + 1);
  const dropBlank = () => {
    while (stdout.length && !stdout[stdout.length - 1]) stdout.pop();
  };
  dropBlank();
  if (stdout.length && STREAM_TRUNCATED.test(stdout[stdout.length - 1])) {
    stdout.pop();
    dropBlank();
  }
  const last = stdout[stdout.length - 1];
  if (last === undefined) return null;
  const hit = echo.pattern.exec(last);
  if (!hit) return null;
  const code = Number(hit[1]);
  if (code === 0) {
    if (at < 0 && lines.includes(SPILL_GAP)) return null;
    // npm prints `npm error` only when it failed; with an echoed 0 the two disagree.
    if (stderr.some((l) => NPM_ERROR_LINE.test(l))) return null;
  }
  return code;
}

/**
 * Parse rendered bash/pwsh tool output markers produced by `dsh-tool-bash`.
 * @param {string} text
 * @param {boolean} isError
 * @param {string} [command]
 * @returns {{ status: 'passed' | 'failed' | 'running' | 'masked', exitCode: number | null, reportedCommand?: string }}
 */
export function parseShellOutputStatus(text, isError, command = '') {
  // dsh-tool-bash appends its marker after the command's own output, so the host's
  // marker is the LAST one. A command can print look-alike markers itself (for example
  // `npm test; echo "[exit code: $?]"`); reading the first one made a masked command
  // count as failed when its tests failed but never as passed after a fix (M5).
  const exitMatches = [...text.matchAll(/\[exit code:\s*(-?\d+)\]/gm)];
  const parsedExitCode = exitMatches.length ? Number(exitMatches[exitMatches.length - 1][1]) : null;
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
  const echo = trailingExitEcho(command);
  const lastMarker = /(?:^|\n)[ \t]*(\[exit code:\s*-?\d+\])$/.exec(text.trimEnd());
  // A pipeline echo shaped like the host marker (`echo "[exit code: ${PIPESTATUS[0]}]"`)
  // prints that last line itself: read it as the echo, with its reported command (0.2.4).
  const echoIsMarker = Boolean(
    echo?.reportedCommand && lastMarker && echo.pattern.test(lastMarker[1]) && matchExitEcho(text, echo) !== null
  );
  // With a pipeline echo, a marker earlier in unwrapped output belongs to the command's log.
  if (parsedExitCode !== null && parsedExitCode !== 0 && !echoIsMarker && (!echo?.reportedCommand || lastMarker)) {
    return { status: 'failed', exitCode: parsedExitCode };
  }
  if (echo?.reportedCommand || hasMaskedExitCode(command)) {
    const code = matchExitEcho(text, echo);
    if (code !== null) {
      return {
        status: code === 0 ? 'passed' : 'failed',
        exitCode: code,
        ...(echo.reportedCommand ? { reportedCommand: echo.reportedCommand } : {}),
      };
    }
    // No echo line (output cut short): a command that keeps its own exit code anyway
    // (`set -o pipefail`) reads as before; anything else stays masked.
    if (hasMaskedExitCode(command)) return { status: 'masked', exitCode: null };
  }
  return { status: 'passed', exitCode: 0 };
}

/**
 * Create a compact single-screen summary for sidebar display without flooding the panel.
 * @param {string} text
 * @returns {string}
 */
export function summarizeOutput(text) {
  // Host temp paths go before the cut (SPEC §5.6): cut first, the host's truncation notice
  // may lose its `)` and the path its tail, and no longer read as one.
  // So do secrets: a multi-line one may lose its end.
  const clean = stripHostTempPaths(redactSecrets(text || '')).trim().replace(/\r\n/g, '\n');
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
 * Pair shell `tool/call` and `tool/result` events from a plain event array.
 * Pure function: never touches a live Session or `session.events` (cold-log and
 * tracker callers pass the events they already hold).
 * @param {Array<object>} events
 * @returns {Array<{
 *   callId: string,
 *   seq: number,
 *   toolName: string,
 *   command: string,
 *   cwd: string | undefined,
 *   status: 'passed' | 'failed' | 'running' | 'masked',
 *   exitCode: number | null,
 *   outputText: string,
 *   outputSummary: string
 * }>}
 */
export function extractShellPairs(events) {
  if (!Array.isArray(events)) return [];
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
        command: parsed.reportedCommand ?? call.command,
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

export function normalizeCommand(cmd) {
  return String(cmd || '').trim().replace(/\s+/g, ' ');
}

export function normalizeCommandLoose(cmd) {
  return normalizeCommand(cmd)
    .replace(/\\+/g, '/')
    .replace(/['"`]/g, '')
    .toLowerCase();
}

/**
 * Coarse runner identity (e.g. `npm test`, `node --test`, `python -m pytest`) for
 * "failed then passed with the same runner" comparisons. Takes one loose command; for a
 * compound shell line use `runnerSigOf` (observer.js), which first picks the real command.
 * @param {string} looseCmd
 * @returns {string}
 */
export function runnerSignature(looseCmd) {
  const tokens = String(looseCmd || '').trim().split(/\s+/).filter(Boolean);
  let idx = 0;
  while (idx < tokens.length && (/^[a-z_][a-z0-9_]*=/.test(tokens[idx]) || /^\$env:/.test(tokens[idx]) || tokens[idx] === 'env')) {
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

/**
 * Recognise common test-runner tallies in shell output (SPEC §2.8 `counts`).
 * Returns `{ passed, total }`, or null when no known format is found.
 * Formats: `N/M passed`, Jest/Vitest `Tests: … N passed … M total`, mocha `N passing` /
 * `M failing`, node --test `# pass N` / `# fail M` (or `ℹ pass N`), pytest `N passed, M failed`.
 * @param {string} text
 * @returns {{ passed: number, total: number } | null}
 */
export function parseTestCounts(text) {
  const src = String(text || '');
  if (!src) return null;
  const num = (m) => (m ? Number(m[1]) : null);
  let match = src.match(/(\d+)\s*\/\s*(\d+)\s+(?:tests?\s+)?pass(?:ed|ing)?\b/i);
  if (match) return { passed: Number(match[1]), total: Number(match[2]) };

  const jest = src.match(/^\s*Tests:\s+(.*)$/im);
  if (jest) {
    const passed = num(jest[1].match(/(\d+)\s+passed/i));
    const total = num(jest[1].match(/(\d+)\s+total/i));
    const failed = num(jest[1].match(/(\d+)\s+failed/i)) || 0;
    if (passed !== null) return { passed, total: total ?? passed + failed };
  }
  const vitest = src.match(/^\s*Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(\d+)\s+passed\s*\((\d+)\)/im);
  if (vitest) return { passed: Number(vitest[2]), total: Number(vitest[3]) };

  const nodePass = src.match(/^[#ℹ]\s*pass\s+(\d+)\s*$/im);
  if (nodePass) {
    const failed = num(src.match(/^[#ℹ]\s*fail\s+(\d+)\s*$/im)) || 0;
    const tests = num(src.match(/^[#ℹ]\s*tests\s+(\d+)\s*$/im));
    const passed = Number(nodePass[1]);
    return { passed, total: tests ?? passed + failed };
  }
  const mocha = src.match(/^\s*(\d+)\s+passing\b/im);
  if (mocha) {
    const failed = num(src.match(/^\s*(\d+)\s+failing\b/im)) || 0;
    const passed = Number(mocha[1]);
    return { passed, total: passed + failed };
  }
  const pytest = src.match(/=+\s*(?:(\d+)\s+failed,\s*)?(\d+)\s+passed(?:,\s*(\d+)\s+failed)?[^=\n]*=+/i);
  if (pytest) {
    const passed = Number(pytest[2]);
    const failed = Number(pytest[1] || pytest[3] || 0);
    return { passed, total: passed + failed };
  }
  match = src.match(/^\s*Tests:\s*(\d+)\s+passed\b/im);
  if (match) return { passed: Number(match[1]), total: Number(match[1]) };
  return null;
}
