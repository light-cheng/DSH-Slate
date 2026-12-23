/**
 * Redaction applied before anything is kept in memory (SPEC §5.6).
 *
 * `SECRET_PATTERNS` below start with a byte-for-byte copy of the pattern list in
 * DSH-Mem0 `lib/redact.js` (`redactSecrets`), commit 945584923dd143380b83a8c4ad6246fe4247a0e7,
 * file sha256 9bd6eb9bf0e350918033279f3a37f72a6d29c3a357a1a1cebad8f97cd62f3d9c, but for the two
 * `密码` / `口令` patterns (0.3.6), which depend on nothing else here and can be copied back.
 * Slate adds the §5.6 shapes Mem0 does not cover (`--password=` / `--token=` flags,
 * `*_KEY=` / `*_TOKEN=` / `*_SECRET=` env assignments, `xoxa-`, values by the name of their key,
 * vendor prefixes such as `sk_live_` / `glpat-` / `npm_` / `hf_` / `gho_`, Basic auth,
 * cookies, `curl -u`, `mysql -p`, Azure keys), after the copied block.
 */

import os from 'node:os';

const MEM0_SECRET_PATTERNS = [
  [/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[REDACTED]'],
  [/(authorization\s*[:=]\s*(?:bearer|token)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  [/(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  // `密码: "aaa bbb"`: the whole quoted value, on one line. The pattern after it stops at the first
  // space or mark and would leave `bbb"`, so this one goes first, and that one skips its result.
  // Not a value: a quote that ends the text around the key (`{"label":"密码:","x":"y"}`), so none of
  // `,;:)]}>` may follow it. Not the end: a quote with a word right after it, or with other text
  // right after it and one more quote on the line (`密码: "aaa 然后他说"你好"`).
  // Fine right after it: closing Markdown (`**`), a table's `|`, a note `(old)`, `/` and the next key.
  // Longer values than 4096 characters are left to that one: without a limit, megabytes overflow the
  // stack of the regex engine.
  [
    /((?:密码|口令)\s*(?:[:：]|是|为)[^\S\r\n]*(["']))(?![\s,;:)\]}>，。；：、！？）】」]|\/>)(?:\\[^\r\n]|(?!\2)[^\\\r\n]|(?<=[A-Za-z])(?!")\2(?=[A-Za-z])){1,4096}\2(?=[\s,;，。；：、！？）】」』》]|$|\\[nrt'"\\]|<\/|<br|[)\]}>"'`.:!?](?!\w)|\||\([^()"'\r\n]{0,60}\)|\/[^\s"'/:：]{1,40}[:：]|[*~_]{1,3}(?![\w*~\u3400-\u9fff])|(?:[*~_]{1,3}|\/)?[^\x00-\x7f](?:(?!\2)[^\r\n])*(?:[\r\n]|$))/g,
    '$1[REDACTED]$2',
  ],
  [/((?:密码|口令)\s*(?:[:：]\s*|(?:是|为)\s*(?=[!-~])))(?!(["'])\[REDACTED\]\2(?!_*[A-Za-z0-9]))[^\s，。,；;、！？]+/g, '$1[REDACTED]'],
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

const SLATE_SHELL_PRE_PATTERNS = [
  // Run before MEM0_SECRET_PATTERNS so backslash escapes (`\ `, `\;`, `\<newline>`) and quoted segments are consumed as a single shell value.
  // `--password=x`, `--token x`, `--token="x"`, `--token="abc"SecretSuffix`, `--api-key=x`, `--secret=x`
  [/(--(?:password|passwd|token|api[-_]?key|secret|auth[-_]?token)(?:=|\s+))(?!(?:["']?)\[REDACTED\](?:["']?)(?:$|[\s;]))(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\\[\s\S]|[^\s"'`;])(?:\\[\s\S]|[^\s"'`;]|"(?:[^"\\\s]|\\[\s\S])*"|'[^'\s]*')*/gi, '$1[REDACTED]'],
  // `NPM_TOKEN=x`, `_TOKEN=x`, `_API_TOKEN="x"`, `GH_TOKEN='abc\'`, `export GH_TOKEN="x"`
  [/((?<![A-Za-z0-9])(?:[A-Za-z_][A-Za-z0-9_]*)?_(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*)(?!(?:["']?)\[REDACTED\](?:["']?)(?:$|[\s;]))(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\\[\s\S]|[^\s"'`;])(?:\\[\s\S]|[^\s"'`;]|"(?:[^"\\\s]|\\[\s\S])*"|'[^'\s]*')*/g, '$1[REDACTED]'],
];

// The one list of key names Slate adds: quoted, bare and escaped values, YAML blocks.
const SECRET_KEY = 'api[_-]?key|apikey|secret|client[_-]?secret|secret[_-]?key|private[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|auth[_-]?token|id[_-]?token|token|password|passwd|pwd|credentials?';

const SLATE_SECRET_PATTERNS = [
  // URL credentials including empty-username (`redis://:pass@host`), empty-password (`https://token:@host`), token-only userinfo (`https://token@github.com`), and underscore-prefixed (`demo_https://...`) forms.
  [/(?<![A-Za-z0-9])([a-z][a-z0-9+.-]*:\/\/(?:[^\s:/@]+)?:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  [/(?<![A-Za-z0-9])([a-z][a-z0-9+.-]*:\/\/)(?!(?:[^\s/@]*:)?\[REDACTED\]@)[^\s/@]+(@)/gi, '$1[REDACTED]$2'],
  // URL query-parameter secrets (`?token=...`, `&api_key=...`, including quoted values with spaces and `[REDACTED]+suffix`).
  [/([?&](?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|key|credential)=)(?!\[REDACTED\](?:[&\s"#]|$))(?:"(?:[^"\\]|\\[\s\S])*"|[^&\s"#]+)(?:"[^"\s&#]*"|[^&\s"#])*/gi, '$1[REDACTED]'],
  // Underscore-boundary (`_token` / `token_`) counterparts where `\b` fails around `_`.
  [/(?<![A-Za-z0-9])(?:sk-|m0sk_|mem0_sk_|psk-)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{12,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])tvly-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])xoxa-[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  // Values by the name of their key. Before the cookie pattern, which takes a line up to a quote.
  redactNamedValues,
  // Vendor token prefixes: Stripe, GitLab, npm, Hugging Face, GitHub OAuth / app / user / refresh.
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])whsec_[A-Za-z0-9]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])gh[osur]_[A-Za-z0-9]{20,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  // `Authorization: Basic x` (Mem0's copy covers Bearer / Token only).
  [/(\b(?:proxy-)?authorization\s*[:=]\s*(?:basic|digest|negotiate|ntlm)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  // `Cookie: a=b; c=d` / `Set-Cookie: ...`: the whole header value.
  [/(\b(?:set-)?cookie\s*:\s*)(?!\[REDACTED\])[^\r\n"']+/gi, '$1[REDACTED]'],
  // `curl -u user:pass`, `--user=user:pass`: the user stays, the password goes.
  [/(\b(?:curl|wget)\b[^\r\n]*?\s(?:-u|--user|--http-user)(?:\s+|=)(["']?)[^\s:"']+:)(?!\[REDACTED\])[^\s"']+/g, '$1[REDACTED]'],
  // `mysql -pPass` (a bare `-p` prompts and is left alone).
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\r\n]*?\s-p)(?!\[REDACTED\])([^\s"']+)/g, '$1[REDACTED]'],
  // Azure connection strings.
  [/(\b(?:AccountKey|SharedAccessKey)=)(?!\[REDACTED\])[^;\s"']+/g, '$1[REDACTED]'],
];

/**
 * `password: |` and the deeper-indented block below it (YAML block scalars).
 *
 * Runs before every pattern, the copied Mem0 ones included, which stay as they are: they take the
 * `|` for the value, and then `password: |` over a block and `password: hunter2` over indented
 * prose both read `password: [REDACTED]` over an indented line. Only here can the two be told
 * apart. A later sync back to Mem0 has to put this step before its patterns too.
 *
 * Any prefix of the key counts (`db_password`, `spring.datasource.password`), as it does for the
 * Mem0 patterns. `=` goes with `|` only: `password =>` is an arrow.
 */
const YAML_BLOCK_HEAD = new RegExp(
  String.raw`((?:${SECRET_KEY}|密码|口令)["']?[ \t]*(?:[:：]|=(?=[ \t]*\|))[ \t]*(?:\r?\n[ \t]+)?)`
  + String.raw`(?:[!&][^\s]*[ \t]+){0,2}[|>](?:[+-][1-9]?|[1-9][+-]?)?([ \t]+#[^\r\n]*)?[ \t]*(?=\r?\n)`,
  'gi',
);

/** Columns `text` takes up at the start of a line; a tab runs to the next multiple of 8. */
function columnsOf(text) {
  let columns = 0;
  for (const ch of text) columns = ch === '\t' ? columns - (columns % 8) + 8 : columns + 1;
  return columns;
}

function redactYamlBlocks(text) {
  let out = '';
  let done = 0;
  YAML_BLOCK_HEAD.lastIndex = 0;
  for (let m = YAML_BLOCK_HEAD.exec(text); m; m = YAML_BLOCK_HEAD.exec(text)) {
    const headEnd = YAML_BLOCK_HEAD.lastIndex;
    const before = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
    if (/^[ \t]*\|/.test(before)) continue; // a table row
    // The block is deeper than its key, not than its line: in `- password: |` the key starts at
    // column 2. After other words on the line, the line's own indentation counts.
    const base = columnsOf((/^[ \t]*(?:-[ \t]+)*(?=["']?[\w.-]*$)/.exec(before) || /^[ \t]*/.exec(before))[0]);
    // End of the last line of the block; blank lines belong to it only with more of it after them.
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

/**
 * A key and its separator; the value starts where the match ends.
 *
 * The word from the list ends the name (`token_count` is another one). It starts the name, or
 * follows a separator or a camel-case boundary: `db_password`, `dbPassword`, `DBPassword`, but not
 * `dbpassword`. That needs the case of the letters, so the list is spelled out in both cases
 * instead of an `i` flag. A quote after the name needs the same one right before it, so that
 * `"enter the password": "x"` is no key; the name stops at the next quote, which keeps the search
 * linear. In JSON inside a string quotes carry 1 backslash, one layer deeper 3, then 7.
 *
 * `密码` and `口令` end a name too (`密码强度` is another one), after any prefix: Chinese has no
 * boundaries between words. In quotes the prefix may have spaces (`"Wi-Fi 密码"`).
 */
const ANY_QUOTE = String.raw`(?:\\{7}|\\{3}|\\)?["']`;
const LATIN_KEY = '(?:(?<![A-Za-z0-9])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]))'
  + `(?:${SECRET_KEY.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)})`;
const CHINESE_KEY = '(?:密码|口令)';
const NAMED_VALUE_HEAD = new RegExp(
  String.raw`(?:(?<quote>${ANY_QUOTE})(?:[\w.-]*?(?=${LATIN_KEY})|[^"'\\\r\n]*?(?=${CHINESE_KEY})))?`
  + `(?<key>${LATIN_KEY}|${CHINESE_KEY})`
  + String.raw`\k<quote>(?<sep>\s*[:=]\s*)`,
  'g',
);
const VALUE_QUOTE = new RegExp(ANY_QUOTE, 'y');
/** A line break is allowed before a quoted value over several lines, but no blank line. */
const ONE_BREAK = /^[ \t]*[:=][ \t]*(?:\r?\n[ \t]*)?$/;

const BARE_VALUE = /[^\s"'`,;)}\]&，。；、！？）】」]+/y;
/** `getToken(`, `$(`: a call, not a value. */
const CALL = /[\w$.?]*\(/y;
/** `args.token`: a property, not a value. */
const PROPERTY = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/;
/** The whole value stands for another one: `null`, `$TOKEN`, `${TOKEN}`, `{token}`, `<token>`. */
const PLACEHOLDER = new RegExp(
  String.raw`(?:null|undefined|true|false|none|\$[a-z_]\w*|\$?\{[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*\}|<[a-z_][\w-]*>)`
  + String.raw`(?:(?<=\})(?=\/?>)|(?=\\+["'])|(?![^\s"'\x60,;)}\]&，。；、！？）】」]))`,
  'iy',
);
/** `PWD=/Users/x`, `pwd: ~/x`, `pwd=C:\x`: the working directory, not a password. */
const PATH_START = /(?:(?:~|\.{1,2})?\/|\.{1,2}\\|[A-Za-z]:[\\/])/y;
/** `密码=空`, `密码 = 无`: a word about the password. */
const CHINESE_ONLY = /^[\p{Script=Han}（《〈【「『“”‘’…—·]+$/u;
/** How much of a value after `: ` or ` = ` is looked at to tell whether it is a secret. */
const BARE_LOOK = 256;

/** Long names with digits are rather a part of a token than a name: `token=eyx.Cl2FMQ.ZnCjm1XVW7...`. */
const looksRandom = (name) => name.split('.').some((part) => part.length >= 20 && /\d/.test(part));

/** Whether a path starts at `start`; only for names that end in `pwd`. */
function isWorkingDir(text, start, key) {
  PATH_START.lastIndex = start;
  return /pwd$/i.test(key) && PATH_START.test(text);
}

/** `token: 1200`, `"token": "1,200"`: usage numbers. Only for names that end in `token`. */
const isTokenCount = (key, value) => /token$/i.test(key) && /^[\d,._]*\d[\d,._]*$/.test(value);

/**
 * Index where the value opened by a quote with `depth` backslashes ends on its line, else -1.
 * A quote with fewer backslashes ends the string around it. With more, unescaping `depth` layers
 * leaves an even number for a closing quote and an odd one for a quote inside the value.
 */
function quotedEnd(text, start, quote, depth) {
  let slashes = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      slashes += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === quote) {
      if (slashes < depth) return -1;
      if ((slashes - depth) % (2 * depth + 2) === 0) return i - depth;
    }
    slashes = 0;
  }
  return -1;
}

/**
 * Index where a value without quotes ends, else `start` when it is to stay. Right after `=` any
 * value counts (`token=x`); after `:` or with spaces it takes 8 characters with a letter and a
 * digit among them, since types, prose and code look the same. After a Chinese name and `=`, with
 * spaces or not, every value counts that is not in Chinese itself.
 */
function bareEnd(text, start, key, sep) {
  if (/[\r\n]/.test(sep) || /[=>:]/.test(text[start] ?? '')) return start;
  CALL.lastIndex = start;
  if (CALL.test(text) || isWorkingDir(text, start, key)) return start;
  PLACEHOLDER.lastIndex = start;
  const placeholder = PLACEHOLDER.exec(text)?.[0];
  if (placeholder && !looksRandom(placeholder)) return start;
  const chinese = /[码令]$/.test(key) && sep.trim() === '=';
  if (sep !== '=' && !chinese) {
    BARE_VALUE.lastIndex = 0;
    const look = BARE_VALUE.exec(text.slice(start, start + BARE_LOOK))?.[0] ?? '';
    if (look.length < 8 || !/[A-Za-z]/.test(look) || !/\d/.test(look)) return start;
  }
  BARE_VALUE.lastIndex = start;
  let value = BARE_VALUE.exec(text)?.[0] ?? '';
  // In JSON inside a string the backslash belongs to the quote after it.
  if (/["']/.test(text[start + value.length] ?? '')) value = value.replace(/(?<!\\)\\+$/, '');
  if (value.startsWith('[REDACTED') || isTokenCount(key, value)) return start;
  if (chinese && CHINESE_ONLY.test(value)) return start;
  if (PROPERTY.test(value) && !looksRandom(value)) return start;
  return start + value.length;
}

/**
 * Quoted values over several lines: `password="aaa⏎bbb"`. A quote may be missing or belong to
 * the words that follow, so the value ends at a blank line, after 64 lines or 4096 characters at
 * the latest; without a closing quote by then the text stays as it is.
 */
const QUOTED_MAX_LINES = 64;
const QUOTED_MAX_CHARS = 4096;

/** Whether the quote at `i` opens another quoted text: an odd number of them follows on its line. */
function opensQuote(text, i, quote) {
  if (/[\s,;)}\]]/.test(text[i + 1] ?? ' ')) return false;
  let odd = false;
  for (let j = i + 1; j < text.length && j < i + QUOTED_MAX_CHARS && text[j] !== '\n'; j += 1) {
    if (text[j] === '\\') j += 1;
    else if (text[j] === quote) odd = !odd;
  }
  return odd;
}

/** Index of the quote closing a value that starts at `start` and spans lines, else -1. */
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
      if (quote === "'" && /[A-Za-z]/.test(text[i - 1]) && /[A-Za-z]/.test(text[i + 1] ?? '')) continue;
      return lines > 0 && !opensQuote(text, i, quote) ? i : -1;
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
      blank = false;
      // An escaped character, unless it is the line break itself.
      if (ch === '\\' && text[i + 1] !== '\n' && text[i + 1] !== '\r') i += 1;
    }
  }
  return -1;
}

/** `password="x"`, `"dbPassword": "x"`, `{\"token\": \"x\"}`, `token=x`, `密码=x`: quotes stay, values go. */
export function redactNamedValues(text) {
  let out = '';
  let done = 0;
  NAMED_VALUE_HEAD.lastIndex = 0;
  for (let m = NAMED_VALUE_HEAD.exec(text); m; m = NAMED_VALUE_HEAD.exec(text)) {
    const { key, sep } = m.groups;
    let start = NAMED_VALUE_HEAD.lastIndex;
    let end;
    VALUE_QUOTE.lastIndex = start;
    const open = VALUE_QUOTE.exec(text)?.[0];
    if (open) {
      const quote = open.at(-1);
      start += open.length;
      end = quotedEnd(text, start, quote, open.length - 1);
      if (end >= 0) {
        const value = text.slice(start, end);
        if (value.startsWith('[REDACTED]') || isTokenCount(key, value) || isWorkingDir(text, start, key)) end = start;
      } else if (open.length === 1 && ONE_BREAK.test(sep)) {
        end = multilineQuoteEnd(text, start, quote);
      }
    } else {
      end = bareEnd(text, start, key, sep);
    }
    if (end <= start) continue;
    out += `${text.slice(done, start)}[REDACTED]`;
    done = end;
    NAMED_VALUE_HEAD.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}

/** In order: `[pattern, replacement]`, or a function from text to text. */
export const SECRET_PATTERNS = Object.freeze([...SLATE_SHELL_PRE_PATTERNS, ...MEM0_SECRET_PATTERNS, ...SLATE_SECRET_PATTERNS]);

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
// Rest of a path or file URI after its temp root: stops at `:` (line numbers stay) and leaves
// a sentence's closing `.`.
const POSIX_REST = String.raw`(?:[^\s"'\x60()<>[\]{}|;&,:]*[^\s"'\x60()<>[\]{}|;&,:.])?`;
const TEMP_PATH_PATTERNS = [
  // `file://` URIs naming a local temp directory (node:test prints `file:///private/var/folders/…/a.test.mjs:3:1`):
  // the whole URI, scheme included, becomes the placeholder. POSIX roots as below; Windows
  // `file:///C:/Users/<name>/AppData/Local/Temp/…` (`%20` in the name) and `file:///C:/Windows/Temp/…`.
  // Other schemes (`http://h/tmp/x`) are left alone.
  new RegExp(String.raw`(?<![\w.+-])file:\/\/(?:localhost)?(?:(?:\/private)?\/(?:var\/folders|var\/tmp|tmp)\/${POSIX_REST}|\/[A-Za-z]:\/(?:Users\/[^\s/\\"'\x60<>|:*?]+\/AppData\/Local\/Temp|Windows\/Temp)(?![\w.%-])(?:\/${POSIX_REST})?)`, 'gi'),
  // POSIX: macOS per-user temp (`/var/folders`, `/private/var/folders`), `/tmp`, `/private/tmp`,
  // `/var/tmp`. Must start a token: `a/tmp/x`, `./tmp`, `~/tmp`, URLs (`http://h/tmp/x`) are
  // left alone; `file://` URIs are taken whole above. Stops at `:` so `/tmp/x.js:12:3` keeps
  // its line number, and leaves a sentence's closing `.`.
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

/**
 * The sentence a prompt adds after a command whose temp path was hidden (SPEC §5.6, 0.2.3):
 * Slate keeps no original path, so the model is told the placeholder is not a real path.
 * '' when the command carries no placeholder (the prompt stays word for word).
 * - `fresh: false`: the model is in the session that ran it, so it has the original command.
 * - `fresh: true`: a new session has no original command; the temp path is likely gone.
 * - `short: true`: the in-session wording cut down for the 120-token reminder (§2.11.2).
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
