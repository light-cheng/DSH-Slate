/**
 * Redaction applied before anything is kept in memory (SPEC §5.6).
 *
 * `MEM0_SECRET_PATTERNS` below has the rules of DSH-Mem0 `lib/redact.js` (`redactSecrets`,
 * commit 945584923dd143380b83a8c4ad6246fe4247a0e7) in their order, but for:
 *  - the key block, URL and JWT rules, which take linear time as of Mem0 f7cfec8, and the vendor
 *    prefixes added since;
 *  - the rules for `密码：x` and `password: x`: `redact-named.js` stands in for both. That file
 *    imports nothing and is shared as a whole.
 * Slate adds the §5.6 shapes Mem0 does not cover (`--password=` / `--token=` flags,
 * `*_KEY=` / `*_TOKEN=` / `*_SECRET=` env assignments, `xoxa-`, values by the name of their key,
 * vendor prefixes such as `sk_live_` / `glpat-` / `npm_` / `hf_` / `gho_`, Basic auth,
 * cookies, `curl -u`, `mysql -p`, Azure keys), after the copied block.
 */

import os from 'node:os';
import { beforeNextKey, escapedQuoteEnd, firstKeyIn, redactAfterEscapes, redactInStrings, redactNamedValues, redactYamlBlocks } from './redact-named.js';

export { redactNamedValues };

const KEY_GAP = /(?:[\s>|]|\\+[nr])*/y;
const KEY_HEADER = /(?:Proc-Type|DEK-Info): ?[\w,-]*/y;
const KEY_LINE = /[A-Za-z0-9+/]{16,}=*/y;
const KEY_LAST_LINE = /[A-Za-z0-9+/]+=*(?=\s*$|\r?\n|\\+[nr]|["'])/y;

/** Where the lines of a key that has no END stop; `at` when none follows. */
function endOfOpenKey(text, at) {
  const take = (re, from) => {
    re.lastIndex = from;
    return re.test(text) ? re.lastIndex : -1;
  };
  let end = at;
  for (let lines = 0; ; ) {
    const from = take(KEY_GAP, end);
    const header = take(KEY_HEADER, from);
    const line = header < 0 ? take(KEY_LINE, from) : -1;
    if (line >= 0) lines += 1;
    const next = Math.max(header, line);
    if (next < 0) {
      // The last line of a key is short, or was cut short.
      const last = lines > 0 && (/[\d+/=]/.test(text.slice(from, from + 16).split(/\s/)[0])) ? take(KEY_LAST_LINE, from) : -1;
      return last < 0 ? end : last;
    }
    end = next;
  }
}

/** Key blocks, also one whose END is missing because the text was cut in it. */
function redactPrivateKeys(text) {
  const begin = /-----BEGIN [^-]*PRIVATE KEY-----/g;
  const end = /-----END [^-]*PRIVATE KEY-----/g;
  let out = '';
  let done = 0;
  let closed = true; // The first BEGIN with no END after it: no later one has.
  for (let m = begin.exec(text); m; m = begin.exec(text)) {
    end.lastIndex = begin.lastIndex;
    closed = closed && end.test(text);
    const stop = closed ? end.lastIndex : endOfOpenKey(text, begin.lastIndex);
    if (stop === begin.lastIndex) continue;
    out += `${text.slice(done, m.index)}[REDACTED]`;
    done = stop;
    begin.lastIndex = done;
  }
  return done ? out + text.slice(done) : text;
}

const MEM0_SECRET_PATTERNS = [
  redactPrivateKeys,
  [/(authorization\s*[:=]\s*(?:bearer|token|basic)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  [/(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  // Found by its `://`: looking for the scheme first is quadratic in a long name with dots.
  [/(:\/\/(?<=\b[a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  // Values by the name of their key: the whole of `redact-named.js`, instead of the two patterns
  // for `密码：x` and `password: x`.
  redactNamedValues,
  [/\b(?:sk-|m0sk_|mem0_sk_|psk-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  [/\b(?:ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, '[REDACTED]'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/\b(?:gsk|hf)_[A-Za-z0-9]{20,}\b/g, '[REDACTED]'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[REDACTED]'],
  [/\btvly-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, '[REDACTED]'],
  // The whole first segment goes at once, whether the rest follows or not: a later start in it
  // meets the same end.
  (text) => text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}(\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})?/g,
    (match, rest) => (rest ? '[REDACTED]' : match),
  ),
];

/** As for the arguments of a call: a digit, and 20 characters or 8 with letters of both cases. */
const looksRandom = (part) => /\d/.test(part) && (part.length >= 20 || (part.length >= 8 && /[a-z]/.test(part) && /[A-Z]/.test(part)));
/** `3000`, or a stand-in for it: `${PORT}`, `{{port}}`, `$port`, `%PORT%`, `<port>`, `port`, `xxxx`. */
const PORT = /^(?:(\d{1,5})(?!\d)|\$?\{\{?([^{}]*)\}?\}|\$(\w+)|%([^%]*)%|<([^<>]*)>|:?port(?![A-Za-z\d])|端口|x{2,5}(?![A-Za-z\d])|n{2,5}(?![A-Za-z\d]))/i;
const CHINESE = /^[\p{Script=Han}\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65—·]/u;

/** Whether what follows `scheme://name:` is a port and what may come after one, not a password. */
function isPort(value) {
  if (/^\*[^\p{L}\p{N}]*$/u.test(value)) return true;
  const port = PORT.exec(value);
  if (!port) return false;
  const name = port[2] ?? port[3] ?? port[4] ?? port[5];
  if (name !== undefined && (!/port|端口/i.test(name) || looksRandom(name))) return false;
  const rest = value.slice(port[0].length);
  // `3000**`, `3000-3005`, `3000即可`
  if (!/[A-Za-z]/.test(rest) && !(port[1] ? /\d{6}/ : /\d/).test(rest)) return true;
  // `3000，打开Chrome即可`
  if (CHINESE.test(rest)) return !(rest.match(/[A-Za-z\d]+/g) ?? []).some((run) => /\d/.test(run) && /[A-Za-z]/.test(run));
  // `3306;databaseName=x`, `3000#top`
  if (/^(?:[?;][\w.-]+=|#)/.test(rest)) return !rest.split(/[?#&=.;]/).some(looksRandom);
  // `h1:6379,h2:6379`, `a:3000,http`
  return rest[0] === ',' && rest.slice(1).split(',').every((host) => {
    const [read] = /^[\w.-]*(?::\d{0,5}(?!\d))?/.exec(host);
    return !/[A-Za-z\d]/.test(host.slice(read.length)) && !(/\d/.test(read) && /[a-z]/.test(read) && /[A-Z]/.test(read));
  });
}

/** Where `word` ends without `…`, `...` and line breaks as they are written in a string. */
function withoutCutMarks(word) {
  let end = word.length;
  for (;;) {
    if (word.endsWith('…', end)) end -= 1;
    else if (word.endsWith('...', end)) end -= 3;
    else if (end > 1 && word[end - 2] === '\\' && 'nrt'.includes(word[end - 1])) {
      end -= 2;
      while (end > 0 && word[end - 1] === '\\') end -= 1;
    } else return word.slice(0, end);
  }
}

/** Nothing but space and a mark that the text was cut, then the end or the closing quote of a value in JSON. */
const TEXT_ENDS = /\s*(?:(?:…|\.\.\.)\s*)?(?:$|"\s*(?:[,}\]]|$))/y;

/**
 * `postgres://u:pa` where the text ends, or a string in JSON: cut before the `@` that the rules for URLs
 * need. A password that is 1 to 5 digits so far looks like a port and stays. Every character is
 * looked at once: what follows a `://` ends at the next slash.
 */
function redactCutUrls(text) {
  let out = '';
  let done = 0;
  for (let at = text.indexOf('://'); at >= 0; at = text.indexOf('://', at + 3)) {
    const from = at + 3;
    let end = from;
    while (end < text.length && !/[\s/@"'\x60“”‘’「」『』]/.test(text[end])) end += 1;
    TEXT_ENDS.lastIndex = end;
    if (!TEXT_ENDS.test(text)) continue;
    if (text[end] === '"') while (end > from && text[end - 1] === '\\') end -= 1;
    const word = withoutCutMarks(text.slice(from, end));
    const colon = word.indexOf(':');
    const value = word.slice(colon + 1);
    if (colon < 0 || value === '' || /^\[REDACTED\]\\*$/.test(value) || !/[a-z\d+.-]/i.test(text[at - 1] ?? '')) continue;
    // `http://h?t=12:30`, `http://[::1]:3000`, `file://C:\x`
    if (/[?#]/.test(word.slice(0, colon)) || /^\[[\da-f:.]*(?:\]|$)/i.test(word) || /(?<![a-z\d+.-])file$/i.test(text.slice(Math.max(0, at - 5), at)) || isPort(value)) continue;
    out += `${text.slice(done, from + colon + 1)}[REDACTED]`;
    done = from + word.length;
  }
  return done ? out + text.slice(done) : text;
}

/** The value of a shell assignment, up to the next key: `A_KEY=x|token="y"`. */
function redactShellValue(match, head, at, text) {
  const start = at + head.length;
  // A name inside the quotes belongs to the value, one after them does not.
  const quoted = /^(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|(?<=[A-Za-z])'(?=[A-Za-z]))*'(?![A-Za-z])|'[^']*')?/.exec(match.slice(head.length))[0].length;
  const end = beforeNextKey(text, start, firstKeyIn(text, start + quoted, at + match.length));
  return `${head}[REDACTED]${text.slice(end, at + match.length)}`;
}

function redactEscapedQuotes(text) {
  const head = /(?<![A-Za-z0-9_])[A-Za-z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*(\\+["'])(?!\[REDACTED\]|["'])/g;
  let out = '';
  let done = 0;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const from = head.lastIndex;
    const end = escapedQuoteEnd(text, from, m[1]);
    if (end <= from) continue;
    out += `${text.slice(done, from)}[REDACTED]`;
    done = end;
    head.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}

const MARK_ENDS = { '(': ')', '[': ']', '{': '}', '<': '>', '（': '）', '【': '】' };
const QUOTE_ENDS = { '“': '”', '‘': '’', '「': '」', '『': '』' };

/** `DB_PASSWORD=**"a x"**`, `--password=["a x"]`: all of what the quotes and the marks close together. */
function redactMarkedQuotes(text) {
  const head = /(?:(?<![A-Za-z0-9_])(?:[A-Za-z0-9_]*_(?:TOKEN|SECRET|PASSWORD)|(?:[A-Za-z0-9_]*_)?(?:API|ACCESS|PRIVATE|SECRET)_KEY)\s*=\s*|(?<![A-Za-z0-9_])[A-Z0-9_]*_KEY=(?:\r?\n\s*)?|--(?:password|passwd|token|api[-_]?key|secret|auth[-_]?token)(?:=\s*|\s+))(\*{1,3}|_{1,2}|~~|[([{<（【][ \t]*|<([a-z][a-z1-6]*)(?:[ \t][^<>\r\n]{0,200})?>)(["'`]{1,3}|[“‘「『]|\\+["'])(?!\[REDACTED\]|["'`])/gi;
  let out = '';
  let done = 0;
  for (let m = head.exec(text); m; m = head.exec(text)) {
    const from = head.lastIndex;
    const mark = m[1].trim();
    const quote = QUOTE_ENDS[m[3]] ?? (m[3][0] === '\\' ? m[3] : [...m[3]].reverse().join(''));
    const close = m[2] ? `</${m[2]}>` : MARK_ENDS[mark] ?? mark;
    const near = text.slice(from, from + 4096);
    const line = /[\r\n]/.exec(near)?.index ?? near.length;
    let at = -1;
    let other = false;
    for (let i = near.indexOf(quote); i >= 0; i = near.indexOf(quote, i + 1)) {
      if (i > line && at >= 0) break;
      const rest = near.slice(i + quote.length, i + quote.length + close.length + 9).trimStart();
      if (rest.startsWith(close) && !/^[\w$@#%^+!-]/.test(rest.slice(close.length))) { at = i; break; }
      // `isn't`
      if (quote === "'" && /[A-Za-z]'[A-Za-z]/.test(near.slice(Math.max(0, i - 1), i + 2))) continue;
      other = true;
      if (i > line) break;
      if (!rest || /^[\s;]/.test(near.slice(i + quote.length))) at = i;
    }
    // Never closed: to the end of the line, or the next name.
    if (at < 0 && !other) at = firstKeyIn(near, 0, line);
    if (at <= 0) continue;
    out += `${text.slice(done, from)}[REDACTED]`;
    done = from + at;
    head.lastIndex = done;
  }
  return done ? out + text.slice(done) : text;
}

const SLATE_SHELL_PRE_PATTERNS = [
  redactMarkedQuotes,
  // Run before MEM0_SECRET_PATTERNS so backslash escapes (`\ `, `\;`, `\<newline>`) and quoted segments are consumed as a single shell value.
  // `--password=x`, `--token x`, `--token="x"`, `--token="abc"SecretSuffix`, `--api-key=x`, `--secret=x`
  [/(--(?:password|passwd|token|api[-_]?key|secret|auth[-_]?token)(?:=|\s+))(?!(?:(?:[-*+•]|\d{1,2}[.)、])[ \t]|>)(?<=\n[ \t]*(?:(?:[-*+•]|\d{1,2}[.)、])[ \t]|>)))(?![=:＝：“‘「『]|\\+["']|bearer\s|(?:\*{1,3}|_{1,2}|~~|[([{<（【][ \t]*|<[a-z][a-z1-6]*(?:[ \t][^<>\r\n]{0,200})?>)(?:["'`]{1,3}|[“‘「『]|\\+["'])\[REDACTED\]|(?:`{3,20}|~{3,20})[\w+-]{0,20}[ \t]*\r?\n|<pre(?:[ \t][^<>\r\n]{0,200})?>[ \t]*\r?\n|(?<==[ \t]*)(?:[-*+•]|\d{1,2}[.)、]|[|#>])[ \t])(?!["']?\[REDACTED\]["']?(?![A-Za-z0-9_$]|\\[^"']))(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|(?<=[A-Za-z])'(?=[A-Za-z]))*'(?![A-Za-z])|'[^']*'|\\[\s\S]|[^\s"'`;])(?:\\[\s\S]|[^\s"'`;]|"(?:[^"\\\s]|\\[\s\S])*"|'[^'\s]*'|(?<=[A-Za-z0-9])'(?=[A-Za-z0-9])|(?<=[\w$@#%^+!])["`](?=[\w$@#%^+])(?!["`][\w.-]{1,40}["`][ \t]*:))*/gi, redactShellValue],
  // `API_KEY=\"x\"` in a string: up to the quote with the same backslashes.
  [/((?<![A-Za-z0-9_])[A-Za-z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*)(\\+["'])(?!\[REDACTED\])((?:(?!\2)[^\r\n]){1,4096})\2/g, '$1$2[REDACTED]$2'],
  // The same over several lines, or never closed.
  redactEscapedQuotes,
  // `MY_KEY=""x""`, `MY_KEY=| x`, `MY_KEY=**"x"**`, `MY_KEY=<pre>` with the value below: the rules for names know `API_KEY` and the like only.
  [/((?<![A-Za-z0-9_])[A-Za-z0-9_]*_KEY\s*=\s*)""(?!\[REDACTED\])[^\s"][^"\r\n]{0,200}""(?![A-Za-z0-9_])/g, '$1[REDACTED]'],
  [/((?<![A-Za-z0-9_])[A-Za-z0-9_]*_KEY\s*=\s*(?:(?:[|#*+•-]|\d{1,2}[.)、])[ \t]+|(?:\*{1,3}|_{1,2}|~~|\([ \t]*|<[a-z][a-z1-6]*(?:[ \t][^<>\r\n]{0,200})?>)["'`“‘「『]|(?:(?:`{3,20}|~{3,20})[\w+-]{0,20}|<pre(?:[ \t][^<>\r\n]{0,200})?>)[ \t]*\r?\n[ \t]*))(?=[^\s"'`|<>”’」』]{0,200}\d)(?=[^\s"'`|<>”’」』]{0,200}[A-Za-z])[^\s"'`|<>[\]\\”’」』]{8,200}(?=[\s|<"'`\\”’」』]|$)(?!\\*["'`”’」』][,:])/g, '$1[REDACTED]'],
  // `NPM_TOKEN=x`, `_TOKEN=x`, `_API_TOKEN="x"`, `GH_TOKEN='abc\'`, `export GH_TOKEN="x"`
  [/((?<![A-Za-z0-9_])[A-Za-z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*)(?!(?:(?:[-*+•]|\d{1,2}[.)、])[ \t]|>)(?<=\n[ \t]*(?:(?:[-*+•]|\d{1,2}[.)、])[ \t]|>)))(?![=“‘「『]|""[^\s"](?<=(?:TOKEN|SECRET|PASSWORD|(?:API|ACCESS|PRIVATE|SECRET)_KEY)\s*=\s*""[^\s"])|(?:(?:[-*+•]|\d{1,2}[.)、])[ \t]+|(?:\*{1,3}|_{1,2}|~~|[([{<（【][ \t]*|<[a-z][a-z1-6]*(?:[ \t][^<>\r\n]{0,200})?>)(?:["'`]{1,3}|[“‘「『]|\\+["']))\[REDACTED\]|(?<=(?:TOKEN|SECRET|PASSWORD|(?:API|ACCESS|PRIVATE|SECRET)_KEY)\s*=\s*)(?:[-*+•]|\d{1,2}[.)、])[ \t]|[|#][ \t]|>\s|(?:`{3,20}|~{3,20})[\w+-]{0,20}[ \t]*\r?\n|<pre(?:[ \t][^<>\r\n]{0,200})?>[ \t]*\r?\n|[Bb]earer\s)(?!\\*["']?\[REDACTED\]\\*["']?(?![A-Za-z0-9_$]|\\[^"']))(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|(?<=[A-Za-z])'(?=[A-Za-z]))*'(?![A-Za-z])|'[^']*'|\\[\s\S]|[^\s"'`;])(?:\\[\s\S]|[^\s"'`;]|"(?:[^"\\\s]|\\[\s\S])*"|'[^'\s]*'|(?<=[A-Za-z0-9])'(?=[A-Za-z0-9])|(?<=[\w$@#%^+!])["`](?=[\w$@#%^+])(?!["`][\w.-]{1,40}["`][ \t]*:))*/g, redactShellValue],
];

const SLATE_SECRET_PATTERNS = [
  // URL credentials including empty-username (`redis://:pass@host`), empty-password (`https://token:@host`), token-only userinfo (`https://token@github.com`), and underscore-prefixed (`demo_https://...`) forms.
  [/(?<![A-Za-z0-9])([a-z][a-z0-9+.-]{0,40}:\/\/(?:[^\s:/@]+)?:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  [/(?<![A-Za-z0-9])([a-z][a-z0-9+.-]{0,40}:\/\/)(?!(?:[^\s/@]*:)?\[REDACTED\]@)[^\s/@]+(@)/gi, '$1[REDACTED]$2'],
  redactCutUrls,
  // URL query-parameter secrets (`?token=...`, `&api_key=...`, including quoted values with spaces and `[REDACTED]+suffix`).
  [/([?&](?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|key|credential)=)(?!\[REDACTED\](?:[&\s"#]|$))(?:"(?:[^"\\]|\\[\s\S])*"|[^&\s"#]+)(?:"[^"\s&#]*"|[^&\s"#])*/gi, '$1[REDACTED]'],
  // Underscore-boundary (`_token` / `token_`) counterparts where `\b` fails around `_`.
  [/(?<![A-Za-z0-9])(?:sk-|m0sk_|mem0_sk_|psk-)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{12,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])tvly-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9])/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9])/g, '[REDACTED]'],
  (text) => text.replace(
    /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}(\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9]))?/g,
    (match, rest) => (rest ? '[REDACTED]' : match),
  ),
  [/(?<![A-Za-z0-9])xoxa-[A-Za-z0-9_-]{8,}(?![A-Za-z0-9])/g, '[REDACTED]'],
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
  [/(\b(?:set-)?cookie\s*:(?!\s*\[REDACTED\]\s*(?:$|[\r\n"'\\]))\s*)[^\r\n"']+/gi, '$1[REDACTED]'],
  // `curl -u user:pass`, `--user=user:pass`: the user stays, the password goes.
  [/(\b(?:curl|wget)\b(?:(?!\b(?:curl|wget)\b)[^\r\n])*?\s(?:-u|--user|--http-user)(?:\s+|=)(["']?)[^\s:"']+:)(?!\[REDACTED\])[^\s"']+/g, '$1[REDACTED]'],
  // `mysql -pPass` (a bare `-p` prompts and is left alone).
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b(?:(?!\b(?:mysql|mysqldump|mysqladmin|mariadb)\b)[^\r\n])*?\s-p)(?!\[REDACTED\])([^\s"']+)/g, '$1[REDACTED]'],
  // Azure connection strings.
  [/(\b(?:AccountKey|SharedAccessKey)=)(?!\[REDACTED\])[^;\s"']+/g, '$1[REDACTED]'],
];

/** In order: `[pattern, replacement]`, or a function from text to text. */
export const SECRET_PATTERNS = Object.freeze([...SLATE_SHELL_PRE_PATTERNS, ...MEM0_SECRET_PATTERNS, ...SLATE_SECRET_PATTERNS]);

const runRules = (rules, text) => rules.reduce((s, rule) => (typeof rule === 'function' ? rule(s) : s.replace(...rule)), text);
/** By the shape of the value: these also apply right after a written-out `\n`. */
const SHAPES = SECRET_PATTERNS.filter((rule) => !SLATE_SHELL_PRE_PATTERNS.includes(rule) && rule !== redactNamedValues && rule !== redactPrivateKeys);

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
    return redactInStrings(text, applyRules);
  } catch {
    return '';
  }
}

function applyRules(text) {
  return redactAfterEscapes(runRules(SECRET_PATTERNS, redactYamlBlocks(text)), (marked) => runRules(SHAPES, marked));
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

const SECRET_NAME = String.raw`(?:api[_-]?key|secret|private[_-]?key|access[_-]?key|token|password|passwd|pwd|credentials?|密码|口令|密钥|令牌)\\*["']?\s*(?:[:=：＝是为]|is\b)\s*`;
const CUT_ENDS = [
  // A quote that is open to the end. An opening quote never runs over the next one: linear.
  new RegExp(`(${SECRET_NAME}\\\\*(["'\`]))(?:(?!\\2)[\\s\\S])+$`, 'i'),
  new RegExp(`(${SECRET_NAME}[“‘「『])[^“”‘’「」『』]+$`, 'i'),
  /()-----BEGIN [^-]*PRIVATE KEY-----[\sA-Za-z0-9+/=]*$/,
  /(:\/\/[^\s:/@]+:)(?!\d+$)[^\s/@]+$/,
  /(\bbearer\s+)[A-Za-z0-9._~+/=-]+$/i,
  /()\b(?:(?:ghp_|github_pat_|xox[baprs]-|m0sk_|mem0_sk_)[A-Za-z0-9_-]+|(?:sk|psk)-(?=\S*\d)[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,2})$/,
];

/**
 * For a text that was cut before Slate got it, ahead of `redactSecrets` (which would take the open
 * quote for part of a first word): a secret that runs into the cut and lacks its end.
 * @param {string} text
 */
export function redactCutEnd(text) {
  return CUT_ENDS.reduce((s, re) => s.replace(re, '$1[REDACTED]'), text);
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
