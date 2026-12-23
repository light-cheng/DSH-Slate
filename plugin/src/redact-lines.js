/**
 * Redaction for text that is read line by line (SPEC §5.6): the whole text is redacted, then laid
 * out over the original lines. A secret over several lines would show its later lines otherwise.
 * Every line returned comes from the redacted text, so a line at the wrong place cannot leak.
 */
import { createHash } from 'node:crypto';
import { redactSecrets } from './redact.js';

const MARK = '[REDACTED]';
const MAX_SPAN = 5000;
const LOOK_AHEAD = 3;

/** Whether `out`, a redacted line, can start where the original `line` starts. */
function startsAt(out, line) {
  if (line === undefined) return false;
  const at = out.indexOf(MARK);
  return at < 0 ? out === line : line.startsWith(out.slice(0, at));
}

/** How many more original lines the redacted line `out[j]` stands for, or -1. */
function spanOf(lines, out, i, j, lost) {
  const tail = out[j].slice(out[j].lastIndexOf(MARK) + MARK.length);
  for (let extra = 0; extra <= Math.min(lost, MAX_SPAN); extra += 1) {
    if (!lines[i + extra].endsWith(tail)) continue;
    let fits = true;
    for (let n = 1; n <= LOOK_AHEAD && fits; n += 1) {
      if (j + n >= out.length) {
        fits = i + extra + n >= lines.length;
        break;
      }
      fits = startsAt(out[j + n], lines[i + extra + n]);
      if (out[j + n].includes(MARK)) break; // it may stand for several lines itself
    }
    if (fits) return extra;
  }
  return -1;
}

function layOut(lines, out) {
  const result = [];
  let i = 0;
  for (let j = 0; j < out.length; j += 1) {
    const lost = lines.length - i - (out.length - j);
    if (lost < 0) return null;
    if (out[j] === lines[i]) {
      result.push(out[j]);
      i += 1;
      continue;
    }
    const at = out[j].lastIndexOf(MARK);
    if (at < 0) return null;
    const extra = lost === 0 ? 0 : spanOf(lines, out, i, j, lost);
    if (extra < 0) return null;
    if (extra === 0) result.push(out[j]);
    else {
      result.push(out[j].slice(0, at + MARK.length));
      for (let n = 1; n < extra; n += 1) result.push(MARK);
      result.push(out[j].slice(at));
    }
    i += extra + 1;
  }
  return i === lines.length ? result : null;
}

// The same file is parsed again and again. Kept by hash: the text itself may hold secrets.
const recent = new Map();

/**
 * @param {string} text
 * @returns {string[]} as many lines as `text.split(/\r?\n/)`
 */
export function redactLines(text) {
  const src = String(text ?? '');
  const id = createHash('sha256').update(src).digest('hex');
  const hit = recent.get(id);
  if (hit) return hit;
  const lines = src.split(/\r?\n/);
  const redacted = redactSecrets(src);
  let result = lines;
  if (redacted !== src) {
    const out = redacted.split(/\r?\n/);
    result = layOut(lines, out);
    if (!result) {
      // No clear layout: only the lines that are in the redacted text as they are.
      const shown = new Set(out);
      result = lines.map((line) => (shown.has(line) ? line : MARK));
    }
  }
  Object.freeze(result);
  recent.set(id, result);
  while (recent.size > 32) recent.delete(recent.keys().next().value);
  return result;
}

/**
 * What a pattern reads from a redacted line; the mark when the redaction took the line's form.
 * @param {string} line
 * @param {string} redacted
 * @param {RegExp} pattern
 * @param {number} group
 */
export function groupOfLine(line, redacted, pattern, group) {
  const own = pattern.exec(line)?.[group] ?? '';
  if (redacted === line) return own;
  return pattern.exec(redacted)?.[group] ?? MARK;
}
