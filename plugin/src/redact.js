/**
 * Redaction applied before anything is kept in memory (SPEC §5.6).
 *
 * `SECRET_PATTERNS` below start with a byte-for-byte copy of the pattern list in
 * DSH-Mem0 `lib/redact.js` (`redactSecrets`), commit 945584923dd143380b83a8c4ad6246fe4247a0e7,
 * file sha256 9bd6eb9bf0e350918033279f3a37f72a6d29c3a357a1a1cebad8f97cd62f3d9c.
 * Slate adds the §5.6 shapes Mem0 does not cover (`--password=` / `--token=` flags,
 * `*_KEY=` / `*_TOKEN=` / `*_SECRET=` env assignments, `xoxa-`), after the copied block.
 */

import os from 'node:os';

const MEM0_SECRET_PATTERNS = [
  [/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[REDACTED]'],
  [/(authorization\s*[:=]\s*(?:bearer|token)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  [/(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  [/((?:密码|口令)\s*(?:[:：]\s*|(?:是|为)\s*(?=[!-~])))[^\s，。,；;、！？]+/g, '$1[REDACTED]'],
  [
    /((?:api[_-]?key|secret(?:[_-]?access[_-]?key)?|access[_-]?token|refresh[_-]?token|session[_-]?token|password|passwd|credential)\s*[:=]\s*)[^\s"'`]+/gi,
    '$1[REDACTED]',
  ],
  [/\b(?:sk-|m0sk_|mem0_sk_|psk-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  [/\b(?:ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[REDACTED]'],
  [/\btvly-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED]'],
];

const SLATE_SECRET_PATTERNS = [
  // `--password=x`, `--token x`, `--api-key=x`, `--secret=x`
  [/(--(?:password|passwd|token|api[-_]?key|secret|auth[-_]?token)(?:=|\s+))(?!\[REDACTED\])[^\s"'`]+/gi, '$1[REDACTED]'],
  // `NPM_TOKEN=x`, `OPENAI_API_KEY=x`, `AWS_SECRET=x`, `export GH_TOKEN="x"`
  [/(\b[A-Za-z][A-Za-z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*)(?!\[REDACTED\])("[^"]*"|'[^']*'|[^\s"'`]+)/g, '$1[REDACTED]'],
  [/\bxoxa-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
];

export const SECRET_PATTERNS = Object.freeze([...MEM0_SECRET_PATTERNS, ...SLATE_SECRET_PATTERNS]);

/**
 * Redact credential shapes from a value. Never throws.
 * @param {unknown} value
 * @returns {string}
 */
export function redactSecrets(value) {
  let text;
  if (typeof value === 'string') text = value;
  else if (value === null || value === undefined) text = '';
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  try {
    for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
  } catch {
    return '';
  }
  return text;
}

let HOME_DIR = '';
try {
  HOME_DIR = os.homedir() || '';
} catch {
  HOME_DIR = '';
}

/**
 * Replace the home directory with `~` wherever it appears in free text.
 * @param {string} text
 * @param {string} [homeDir]
 */
export function homeToTilde(text, homeDir = HOME_DIR) {
  const value = String(text ?? '');
  const home = String(homeDir || '').replace(/[\\/]+$/, '');
  if (!home || home.length < 2 || !value.includes(home)) return value;
  return value.split(home).join('~');
}

/** Placeholder for the file named by a host truncation notice (SPEC §5.6). Not translated. */
export const HOST_TEMP_FILE = '[host temp file]';
/** Placeholder for any other host / system temp-directory path (SPEC §5.6). Not translated. */
export const TEMP_PATH = '[temp path]';

// The host's note at the end of a cut tool result:
// `(Omitted 14512 bytes. Full formatted result stored at: /var/folders/…/T/….txt)`.
// The byte count stays; the path runs to the end of the line, or to a `)` followed by a
// space, another `)` or the end (so `C:\Program Files (x86)\…` stays whole). One line only:
// the next line (exit code, more output) is never touched.
const HOST_NOTICE = /(Omitted[ \t]+[\d,]+[ \t]+bytes\.[ \t]*Full formatted result stored at:)[ \t]*(?:[^\r\n)]|\)(?=[^\s)]))*/g;
// Rest of a Windows path after its temp root: segments without spaces, so the words that
// follow the path on the line survive (a space inside a path is only taken whole in the
// host notice above, and in the user-name segment below).
const WIN_REST = String.raw`(?:[\\/][^\s\\/"'\x60<>|:*?()]*)*`;
const TEMP_PATH_PATTERNS = [
  // POSIX: macOS per-user temp (`/var/folders`, `/private/var/folders`), `/tmp`, `/private/tmp`,
  // `/var/tmp`. Must start a token: `a/tmp/x`, `./tmp`, `~/tmp`, URLs (`http://h/tmp/x`,
  // `file:///tmp/x`) are left alone. Stops at `:` so `/tmp/x.js:12:3` keeps its line number,
  // and leaves a sentence's closing `.`.
  /(?<![\w.~/\\-])(?:\/private)?\/(?:var\/folders|var\/tmp|tmp)\/(?:[^\s"'`()<>[\]{}|;&,:]*[^\s"'`()<>[\]{}|;&,:.])?/g,
  // Windows: `C:\Users\<name, spaces allowed>\AppData\Local\Temp\…`, `~\AppData\Local\Temp\…`,
  // `C:\Windows\Temp\…`, either slash.
  new RegExp(String.raw`(?<![\w\\/])(?:(?:[A-Za-z]:[\\/]Users[\\/][^\\/\r\n"'\x60<>|:*?]+|~)[\\/]AppData[\\/]Local[\\/]Temp|[A-Za-z]:[\\/]Windows[\\/]Temp)(?![\w.-])${WIN_REST}`, 'gi'),
  // Literal temp variables followed by a path: `%TEMP%\…`, `%TMP%\…`, `$env:TEMP\…`, `$TMPDIR/…`.
  new RegExp(String.raw`(?:%(?:TEMP|TMP)%|\$env:(?:TEMP|TMP)\b|\$\{?TMPDIR\}?)(?=[\\/])${WIN_REST}`, 'gi'),
  // UNC: `\\server\share\…`.
  new RegExp(String.raw`(?<![\w\\])\\\\[A-Za-z0-9][\w.$-]*\\[^\\/\s"'\x60<>|:*?()]+${WIN_REST}`, 'g'),
];

/**
 * Remove host / system temp-directory paths from free text (SPEC §5.6): the host's
 * truncation notice keeps its byte count and names `[host temp file]`; any other temp path
 * becomes `[temp path]`. The rest of the line is kept. Never throws.
 * @param {unknown} text
 * @returns {string}
 */
export function stripHostTempPaths(text) {
  const value = String(text ?? '');
  if (!value) return value;
  try {
    let s = value.replace(HOST_NOTICE, `$1 ${HOST_TEMP_FILE}`);
    for (const pattern of TEMP_PATH_PATTERNS) s = s.replace(pattern, TEMP_PATH);
    return s;
  } catch {
    return value;
  }
}

/** Collapse whitespace and clamp to `max` characters (code points), adding `…` when cut. */
export function clampLine(text, max) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  if (chars.length <= max) return flat;
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`;
}

/**
 * Redact, drop host temp paths, replace home with `~`, collapse whitespace and clamp: the one entry point for
 * any short text (command, progress sentence, error message, Strata topic) kept in memory.
 * @param {unknown} text
 * @param {number} max
 */
export function redactLine(text, max) {
  return clampLine(homeToTilde(stripHostTempPaths(redactSecrets(text))), max);
}

/**
 * Redact a multi-line block (tool output) and drop host temp paths, keeping newlines, clamped to `maxBytes` UTF-8 bytes.
 * @param {unknown} text
 * @param {number} maxBytes
 * @returns {{ content: string, bytes: number, truncated: boolean }}
 */
export function redactBlock(text, maxBytes) {
  const clean = homeToTilde(stripHostTempPaths(redactSecrets(text)));
  const buf = Buffer.from(clean, 'utf8');
  if (buf.length <= maxBytes) return { content: clean, bytes: buf.length, truncated: false };
  // Cut on a UTF-8 boundary.
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return { content: buf.subarray(0, end).toString('utf8'), bytes: buf.length, truncated: true };
}
