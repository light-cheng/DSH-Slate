/**
 * Redaction applied before anything is kept in memory (SPEC §5.6).
 *
 * The named-value and YAML-block scanner (`YAML_BLOCK_HEAD`..`redactNamedValues`) is synced
 * with DSH-Mem0 `lib/redact.js`. Slate adds shell flags (`--password=` / `--token=`),
 * uppercase env assignments (`*_TOKEN=`), URL credentials & query params, vendor prefixes,
 * Basic/Digest/NTLM auth, cookies, `curl -u`, `mysql -p`, and Azure keys.
 */

import os from 'node:os';

// ---- secrets by the name of their key (synced with DSH-Mem0 `lib/redact.js`) ----

const SECRET_KEY = 'api[_-]?key|apikey|secret|client[_-]?secret|secret[_-]?key|private[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|auth[_-]?token|id[_-]?token|token|password|passwd|pwd|credentials?';
const LATIN_KEY = '(?:(?<![A-Za-z0-9])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]))'
  + `(?:${SECRET_KEY.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)})`;
const CHINESE_KEY = '(?:密码|口令)';

/** `password: |` and the deeper-indented block below it (YAML block scalars). */
const YAML_BLOCK_HEAD = new RegExp(
  String.raw`((?:${SECRET_KEY}|${CHINESE_KEY})["']?[ \t]*(?:[:：]|=(?=[ \t]*\|))[ \t]*(?:\r?\n[ \t]+)?)`
  + String.raw`(?:[!&][^\s]*[ \t]+){0,2}[|>](?:[+-][1-9]?|[1-9][+-]?)?([ \t]+#[^\r\n]*)?[ \t]*(?=\r?\n)`,
  'gi',
);

const columnsOf = (text) => {
  let col = 0;
  for (const ch of text) col = ch === '\t' ? col - (col % 8) + 8 : col + 1;
  return col;
};

function redactYamlBlocks(text) {
  let out = '';
  let done = 0;
  YAML_BLOCK_HEAD.lastIndex = 0;
  for (let m = YAML_BLOCK_HEAD.exec(text); m; m = YAML_BLOCK_HEAD.exec(text)) {
    const headEnd = YAML_BLOCK_HEAD.lastIndex;
    const before = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
    if (/^[ \t]*\|/.test(before)) continue;
    const base = columnsOf((/^[ \t]*(?:-[ \t]+)*(?=["']?[\w.-]*$)/.exec(before) || /^[ \t]*/.exec(before))[0]);
    let end = headEnd;
    for (let at = text.indexOf('\n', headEnd) + 1; at > 0 && at < text.length;) {
      const next = text.indexOf('\n', at);
      const lineEnd = next < 0 ? text.length : next;
      let i = at;
      while (text[i] === ' ' || text[i] === '\t') i += 1;
      if (i < lineEnd && text[i] !== '\r') {
        if (columnsOf(text.slice(at, i)) <= base) break;
        end = text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
      }
      at = next + 1;
    }
    if (end === headEnd) continue;
    out += `${text.slice(done, m.index)}${m[1]}[REDACTED]${m[2] ? ` ${m[2].trim()}` : ''}`;
    done = end;
    YAML_BLOCK_HEAD.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}

const QUOTE_PAIRS = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’' };
const NAMED_VALUE_HEAD = new RegExp(
  String.raw`(?:(?<quote>\\?["'])(?:[\w.-]*?(?=${LATIN_KEY})|[^"'\\\r\n]*?(?=${CHINESE_KEY})))?`
  + `(?<key>${LATIN_KEY}|${CHINESE_KEY})`
  + String.raw`\k<quote>(?<sep>[ \t]*[:=：][ \t]*(?:\r?\n[ \t]*)?|(?<=[码令])[ \t]*[是为][ \t]*(?=[!-~]))`,
  'g',
);
const VALUE_QUOTE = /\\?["']|[`“‘]/y;
const BARE_VALUE = /(?:[^\s"'`,;)}\]&“”‘’，。；、！？）】」]|(?<=[A-Za-z0-9])['’](?=[A-Za-z0-9]))+/y;
const CALL = /[\w$.?]*\(/y;
const PATH_START = /(?:~?\/|\.{1,2}[\\/]|[A-Za-z]:[\\/])/y;
const PROPERTY = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/;
const PLACEHOLDER = /^(?:null|undefined|true|false|none|\$[a-z_]\w*|<[a-z_][\w-]*>)$/i;
const CHINESE_ONLY = /^[\p{Script=Han}（《〈【「『“”‘’…—·]+$/u;
const looksRandom = (name) => name.split('.').some((part) => part.length >= 20 && /\d/.test(part));
const isWorkingDir = (key, text, start = 0) => /pwd$/i.test(key) && ((PATH_START.lastIndex = start), PATH_START.test(text));
const isTokenCount = (key, value) => /token$/i.test(key) && /^[\d,._]*\d[\d,._]*$/.test(value);

/** Single-line quoted value end (normal quotes and single-layer `\"`/`\'`, plus unescaped EOF truncation). */
function quotedEnd(text, start, close, escaped) {
  const apostrophe = close === "'" || close === '’';
  let slashes = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      slashes += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') return { end: -1, lineBreak: true, failAt: i };
    if (ch === close) {
      if (apostrophe && slashes === 0 && /[A-Za-z]/.test(text[i - 1] ?? '') && /[A-Za-z]/.test(text[i + 1] ?? '')) {
        slashes = 0;
        continue;
      }
      if (!escaped) {
        if (slashes % 2 === 0) return { end: i, closeWith: '' };
      } else if (slashes % 2 === 0) {
        return { end: -1, lineBreak: false, failAt: i };
      } else if (slashes % 4 === 1) {
        return { end: i - 1, closeWith: '' };
      }
    }
    slashes = 0;
  }
  return escaped
    ? { end: -1, lineBreak: false, failAt: text.length }
    : { end: text.length, closeWith: close };
}

const QUOTED_MAX_LINES = 64;
const QUOTED_MAX_CHARS = 4096;

/** Bounded multi-line quote scan: stops at blank line, line/char limit, or closing quote. */
function multilineQuoteEnd(text, start, quote) {
  const limit = Math.min(text.length, start + QUOTED_MAX_CHARS);
  let lines = 0;
  let blank = false;
  for (let i = start; i < limit; i += 1) {
    const ch = text[i];
    if (ch === '\n') {
      if (blank || lines === QUOTED_MAX_LINES) return -1;
      lines += 1;
      blank = true;
    } else if (ch === quote) {
      if (quote === "'" && /[A-Za-z]/.test(text[i - 1] ?? '') && /[A-Za-z]/.test(text[i + 1] ?? '')) continue;
      return lines > 0 ? i : -1;
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
      blank = false;
      if (ch === '\\' && text[i + 1] !== '\n' && text[i + 1] !== '\r') i += 1;
    }
  }
  return -1;
}

const BARE_LOOK = 256;

function bareEnd(text, start, key, sep) {
  if (/[\r\n]/.test(sep) || /[=>:]/.test(text[start] ?? '')) return start;
  CALL.lastIndex = start;
  if (CALL.test(text) || isWorkingDir(key, text, start)) return start;
  const chinese = /[码令]$/.test(key);
  if (!chinese && sep !== '=') {
    BARE_VALUE.lastIndex = 0;
    const head = BARE_VALUE.exec(text.slice(start, start + BARE_LOOK))?.[0] ?? '';
    const ok = /passw(?:or)?d$/i.test(key) ? /[A-Za-z]/.test(head) : /[A-Za-z]/.test(head) && /\d/.test(head);
    if (head.length < 8 || !ok) return start;
  }
  BARE_VALUE.lastIndex = start;
  let value = BARE_VALUE.exec(text)?.[0] ?? '';
  if (/["']/.test(text[start + value.length] ?? '')) value = value.replace(/(?<!\\)\\+$/, '');
  if (!value || /^[“‘]?\[REDACTED/.test(value) || isTokenCount(key, value)) return start;
  if (PLACEHOLDER.test(value) && !looksRandom(value)) return start;
  if (/^\$?\{[A-Za-z_$][\w$.]*$/.test(value) && text[start + value.length] === '}' && !/[\w-]/.test(text[start + value.length + 1] ?? '')) return start;
  if (chinese && CHINESE_ONLY.test(value)) return start;
  if (PROPERTY.test(value) && !looksRandom(value)) return start;
  return start + value.length;
}

/** `password="x"`, `"dbPassword": "x"`, `{\"token\": \"x\"}`, `token=x`, `密码=x`: quotes stay, values go. */
export function redactNamedValues(text) {
  let out = '';
  let done = 0;
  const hopeless = {};
  NAMED_VALUE_HEAD.lastIndex = 0;
  for (let m = NAMED_VALUE_HEAD.exec(text); m; m = NAMED_VALUE_HEAD.exec(text)) {
    const { key, sep } = m.groups;
    let start = NAMED_VALUE_HEAD.lastIndex;
    let end = -1;
    let closeWith = '';
    VALUE_QUOTE.lastIndex = start;
    const open = VALUE_QUOTE.exec(text)?.[0];
    if (open) {
      const escaped = open.length === 2;
      const close = QUOTE_PAIRS[open.at(-1)];
      start += open.length;
      if (start >= (hopeless[open] ?? 0)) {
        const res = quotedEnd(text, start, close, escaped);
        if (res.end >= 0) {
          const value = text.slice(start, res.end);
          if (value.startsWith('[REDACTED]') || isTokenCount(key, value) || isWorkingDir(key, text, start)) end = start;
          else ({ end, closeWith } = res);
        } else {
          hopeless[open] = res.failAt;
          if (res.lineBreak && !escaped && (close === '"' || close === "'")) end = multilineQuoteEnd(text, start, close);
        }
      }
    } else {
      end = bareEnd(text, start, key, sep);
    }
    if (end <= start) continue;
    out += `${text.slice(done, start)}[REDACTED]${closeWith}`;
    done = end;
    NAMED_VALUE_HEAD.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}

// ---- Slate patterns (shell flags, env assignments, URLs, vendor tokens, headers, CLI) ----

function redactPrivateKeys(text) {
  const begin = /-----BEGIN [^-]*PRIVATE KEY-----/g;
  const end = /-----END [^-]*PRIVATE KEY-----/g;
  let out = '';
  let done = 0;
  for (let m = begin.exec(text); m; m = begin.exec(text)) {
    end.lastIndex = begin.lastIndex;
    if (!end.test(text)) break;
    out += `${text.slice(done, m.index)}[REDACTED]`;
    done = end.lastIndex;
    begin.lastIndex = done;
  }
  return done ? out + text.slice(done) : text;
}

const SHELL_VALUE = String.raw`(?!(?:["']?)\[REDACTED\](?:["']?)(?:$|[\s;]))(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\\[\s\S]|[^\s"'` + '`' + String.raw`;])(?:\\[\s\S]|[^\s"'` + '`' + String.raw`;]|"(?:[^"\\\s]|\\[\s\S])*"|'[^'\s]*')*`;

/** In order: `[pattern, replacement]`, or a function from text to text. */
export const SECRET_PATTERNS = Object.freeze([
  // Shell flags & uppercase env assignments before general patterns so backslash escapes and concatenated quotes stay whole.
  [new RegExp(`(--(?:password|passwd|token|api[-_]?key|secret|auth[-_]?token)(?:=|\\s+))${SHELL_VALUE}`, 'gi'), '$1[REDACTED]'],
  [new RegExp(`((?<![A-Za-z0-9])(?:[A-Za-z_][A-Za-z0-9_]*)?_(?:KEY|TOKEN|SECRET|PASSWORD)\\s*=\\s*)${SHELL_VALUE}`, 'g'), '$1[REDACTED]'],
  redactPrivateKeys,
  [/(\b(?:proxy-)?authorization\s*[:=]\s*(?:bearer|token|basic|digest|negotiate|ntlm)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  [/(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  // URL credentials (including empty user/pass, token-only userinfo, underscore-prefixed) and query params.
  [/(?<![A-Za-z0-9])([a-z][a-z0-9+.-]*:\/\/(?:[^\s:/@]+)?:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  [/(?<![A-Za-z0-9])([a-z][a-z0-9+.-]*:\/\/)(?!(?:[^\s/@]*:)?\[REDACTED\]@)[^\s/@]+(@)/gi, '$1[REDACTED]$2'],
  [/([?&](?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|key|credential)=)(?!\[REDACTED\](?:[&\s"#]|$))(?:"(?:[^"\\]|\\[\s\S])*"|[^&\s"#]+)(?:"[^"\s&#]*"|[^&\s"#])*/gi, '$1[REDACTED]'],
  // Vendor token prefixes (including underscore-prefixed `demo_ghp_...`).
  [/(?<![A-Za-z0-9])(?:sk-|m0sk_|mem0_sk_|psk-)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:ghp_|github_pat_|xox[abprs]-)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{12,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])tvly-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9])/g, '[REDACTED]'],
  (text) => text.replace(/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}(\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})?/g, (m, r) => (r ? '[REDACTED]' : m)),
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])whsec_[A-Za-z0-9]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:gsk|hf)_[A-Za-z0-9]{20,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])gh[osur]_[A-Za-z0-9]{20,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  // Values by key name (before cookies, which take a line up to a quote).
  redactNamedValues,
  [/(\b(?:set-)?cookie\s*:\s*)(?!\[REDACTED\])[^\r\n"']+/gi, '$1[REDACTED]'],
  [/(\b(?:curl|wget)\b[^\r\n]*?\s(?:-u|--user|--http-user)(?:\s+|=)(["']?)[^\s:"']+:)(?!\[REDACTED\])[^\s"']+/g, '$1[REDACTED]'],
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\r\n]*?\s-p)(?!\[REDACTED\])([^\s"']+)/g, '$1[REDACTED]'],
  [/(\b(?:AccountKey|SharedAccessKey)=)(?!\[REDACTED\])[^;\s"']+/g, '$1[REDACTED]'],
]);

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
    if (text.includes('\n')) text = redactYamlBlocks(text);
    for (const rule of SECRET_PATTERNS) text = typeof rule === 'function' ? rule(text) : text.replace(...rule);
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

const HOST_NOTICE = /(Omitted[ \t]+[\d,]+[ \t]+bytes\.[ \t]*Full formatted result stored at:)[ \t]*(?:[^\r\n)]|\)(?=[^\s)]))*/g;
const WIN_REST = String.raw`(?:[\\/][^\s\\/"'\x60<>|:*?()]*)*`;
const POSIX_REST = String.raw`(?:[^\s"'\x60()<>[\]{}|;&,:]*[^\s"'\x60()<>[\]{}|;&,:.])?`;
const TEMP_PATH_PATTERNS = [
  new RegExp(String.raw`(?<![\w.+-])file:\/\/(?:localhost)?(?:(?:\/private)?\/(?:var\/folders|var\/tmp|tmp)\/${POSIX_REST}|\/[A-Za-z]:\/(?:Users\/[^\s/\\"'\x60<>|:*?]+\/AppData\/Local\/Temp|Windows\/Temp)(?![\w.%-])(?:\/${POSIX_REST})?)`, 'gi'),
  /(?<![\w.~/\\-])(?:\/private)?\/(?:var\/folders|var\/tmp|tmp)\/(?:[^\s"'`()<>[\]{}|;&,:]*[^\s"'`()<>[\]{}|;&,:.])?/g,
  new RegExp(String.raw`(?<![\w\\/])(?:(?:[A-Za-z]:[\\/]Users[\\/][^\\/\r\n"'\x60<>|:*?]+|~)[\\/]AppData[\\/]Local[\\/]Temp|[A-Za-z]:[\\/]Windows[\\/]Temp)(?![\w.-])${WIN_REST}`, 'gi'),
  new RegExp(String.raw`(?:%(?:TEMP|TMP)%|\$env:(?:TEMP|TMP)\b|\$\{?TMPDIR\}?)(?=[\\/])${WIN_REST}`, 'gi'),
  new RegExp(String.raw`(?<![\w\\])\\\\[A-Za-z0-9][\w.$-]*\\[^\\/\s"'\x60<>|:*?()]+${WIN_REST}`, 'g'),
];

/**
 * Remove host / system temp-directory paths from free text (SPEC §5.6). Never throws.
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

/**
 * The sentence a prompt adds after a command whose temp path was hidden (SPEC §5.6, 0.2.3).
 * @param {unknown} command
 * @param {{ lang?: 'zh'|'en', fresh?: boolean, short?: boolean }} [options]
 */
export function hiddenTempPathNote(command, { lang = 'zh', fresh = false, short = false } = {}) {
  const s = String(command ?? '');
  const marker = s.includes(TEMP_PATH) ? TEMP_PATH : (s.includes(HOST_TEMP_FILE) ? HOST_TEMP_FILE : '');
  if (!marker) return '';
  const zh = lang !== 'en';
  if (short) return zh ? '命令里的临时路径已隐去，请用你实际跑过的原命令。' : 'Its temp path is hidden; use the command you actually ran.';
  if (fresh) {
    return zh
      ? `命令里的临时目录路径已隐去（显示为 ${marker}），这类临时路径通常已失效；请在项目里找到对应的测试命令，或按需新建临时目录后再跑。`
      : `The temp-directory path in this command is hidden (shown as ${marker}), and such temp paths are usually gone by now; find the matching test command in the project, or create a new temp directory if needed, then run it.`;
  }
  return zh
    ? `命令里的临时目录路径已隐去（显示为 ${marker}）；请用你在本会话里实际跑过的原命令。`
    : `The temp-directory path in this command is hidden (shown as ${marker}); use the original command you ran in this session.`;
}

/** Collapse whitespace and clamp to `max` characters (code points), adding `…` when cut. */
export function clampLine(text, max) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  if (chars.length <= max) return flat;
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`;
}

/**
 * Redact, drop host temp paths, replace home with `~`, collapse whitespace and clamp.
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
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return { content: buf.subarray(0, end).toString('utf8'), bytes: buf.length, truncated: true };
}
