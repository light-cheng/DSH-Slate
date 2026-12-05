/**
 * Inside double quotes `\"` normally escapes the quote. A Windows path ending in a backslash
 * (`cd "C:\proj\" && npm test`) would then swallow the rest of the line, so when `\"` is
 * followed by whitespace, the end, or a shell operator, the backslash is literal and the
 * quote closes (§2.7.3 rule 8). Only when the quoted text so far looks like a Windows path
 * (starts with a drive `C:` or already holds a `\` separator), so `"a \"b\" c"` keeps its
 * escaped quotes.
 * @param {string} text
 * @param {number} i index of the backslash
 * @param {number} quoteStart index of the opening quote
 */
export function isWindowsPathQuoteEnd(text, i, quoteStart) {
  if (text[i + 1] !== '"') return false;
  const after = text[i + 2];
  if (!(after === undefined || /[\s&|;)]/.test(after))) return false;
  const inside = text.slice(quoteStart + 1, i);
  return /^[A-Za-z]:/.test(inside) || /\\[^"]/.test(inside);
}

export const DIRECTORY_COMMANDS = new Set([
  'cd',
  'chdir',
  'pushd',
  'popd',
  'set-location',
  'sl',
  'push-location',
  'pop-location',
]);

const GROUP_REDIRECT_RE = /^(?:[ \t]*(?:\d*>>?&\d+|\d*>>?[ \t]*[^\s;&|()]+|&>>?[ \t]*[^\s;&|()]+|<[ \t]*[^\s;&|()]+))+/;

/**
 * Index of the `)` closing the command substitution `$(` at `i` (or of the closing backtick
 * when `text[i]` is one), quote-aware and nested; the last index when it never closes.
 */
function substitutionEnd(text, i) {
  if (text[i] === '`') {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === '\\') j += 1;
      else if (text[j] === '`') return j;
    }
    return text.length - 1;
  }
  let depth = 1;
  let quote = '';
  for (let j = i + 1; j < text.length; j++) {
    const ch = text[j];
    if (quote) {
      if (ch === '\\' && quote === '"') j += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '\\') {
      j += 1;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return text.length - 1;
}

/**
 * Read simple commands and their separator offsets. Runner analysis opens shell groups
 * after removing heredoc bodies. Display only reads leading segments at the top level.
 */
export function* scanShellSegments(command, { flattenGroups = true } = {}) {
  let current = '';
  let quote = '';
  let quoteStart = -1;
  let escaped = false;
  let groups = 0;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      current += ch;
      if (!(quote === '"' && isWindowsPathQuoteEnd(command, i, quoteStart))) escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
      else if (quote === '"' && ch === '$' && command[i + 1] === '(') {
        const end = substitutionEnd(command, i + 1);
        current += command.slice(i, end + 1);
        i = end;
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      quoteStart = i;
      current += ch;
      continue;
    }
    if ((ch === '$' && command[i + 1] === '(') || ch === '`') {
      const end = substitutionEnd(command, ch === '$' ? i + 1 : i);
      current += command.slice(i, end + 1);
      i = end;
      continue;
    }
    if (!flattenGroups && ch === '#' && (i === 0 || /[ \t\n]/.test(command[i - 1]))) {
      const end = command.indexOf('\n', i);
      if (!current.trim() || end === -1) break;
      i = end - 1;
      continue;
    }
    if (!current.trim() && (ch === '(' || (ch === '{' && /\s/.test(command[i + 1] || '')))) {
      if (!flattenGroups) return;
      groups += 1;
      continue;
    }
    if (groups > 0 && (ch === ')' || (ch === '}' && !current.trim()))) {
      groups -= 1;
      if (current.trim()) yield { text: current.trim() };
      current = '';
      // Redirections of the whole group (`( … ) 2>&1`, `{ …; } > log`) are not a command.
      const tail = command.slice(i + 1).match(GROUP_REDIRECT_RE);
      if (tail) i += tail[0].length;
      continue;
    }
    if (ch === '\n' || ch === ';' || ch === '|' || (ch === '&' && command[i + 1] === '&')) {
      const repeated = (ch === '&' || ch === '|') && command[i + 1] === ch;
      const nextStart = i + (repeated ? 2 : 1);
      if (current.trim()) yield { text: current.trim(), separator: command.slice(i, nextStart), nextStart };
      i = nextStart - 1;
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) yield { text: current.trim() };
}

export function tokenizeSegment(segment) {
  const tokens = [];
  let current = '';
  let quote = '';
  let quoteStart = -1;
  let escaped = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      if (quote === '"' && isWindowsPathQuoteEnd(segment, i, quoteStart)) {
        current += ch;
        continue;
      }
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else if (quote === '"' && ch === '$' && segment[i + 1] === '(') {
        const end = substitutionEnd(segment, i + 1);
        current += segment.slice(i, end + 1);
        i = end;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      quoteStart = i;
      continue;
    }
    if ((ch === '$' && segment[i + 1] === '(') || ch === '`') {
      // A substitution is one word, whatever spaces or quotes it holds.
      const end = substitutionEnd(segment, ch === '$' ? i + 1 : i);
      current += segment.slice(i, end + 1);
      i = end;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    if (!current && ch === '#') {
      break;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

/**
 * Keep the raw command suffix for display after sequential directory changes. The
 * caller shortens that suffix; a command made entirely of directory changes stays intact.
 */
export function stripLeadingDirectoryCommands(command) {
  let next = 0;
  for (const { text, separator, nextStart } of scanShellSegments(command, { flattenGroups: false })) {
    const [exe] = tokenizeSegment(text);
    if (!DIRECTORY_COMMANDS.has(exe?.toLowerCase())) break;
    if (!separator) return command;
    if (separator === '|' || separator === '||') break;
    next = nextStart;
  }
  const rest = command.slice(next);
  return rest.trim() ? rest : command;
}
