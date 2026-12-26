/**
 * Plain text for everything Slate shows or copies (summaries, the progress recap, the recap
 * capsule, relay notes): Markdown is removed before any truncation, so a cut never lands inside
 * a backtick, a `**` pair or a link. Pure; shared by the server and the Client bundle.
 */

const CREDENTIAL_NAME_RE = /token|key|sig|secret|auth|credential|passw|code|session/i;

/** A link's address for a copy that leaves Slate: no user info, and no query or fragment that carries a credential. */
function linkAddress(url) {
  const bare = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#\s]*@/i, '$1');
  // One pass over each parameter name (what is before a `=`): linear however long the query is.
  const names = bare.split('=').slice(0, -1).map((part) => part.slice((part.search(/[?#&]/) + 1) || part.length));
  return names.some((name) => CREDENTIAL_NAME_RE.test(name)) ? bare.replace(/[?#].*$/, '') : bare;
}

/**
 * `links: true` keeps where a link points, as `label (address)`: for a copy that is stored somewhere
 * else, where the address is part of what was decided. Everything shown keeps only the label.
 */
export function stripInlineMarkdown(text, { links = false } = {}) {
  let s = String(text ?? '');
  if (!/[`*_~#>\[\]]|^\s*(?:[-+]|\d+[.)])\s/m.test(s)) return s;
  // What is inside code is literal (`__init__.py`, `src/**`): set aside, put back at the end.
  const code = [];
  const keep = (inner) => `\uE000${code.push(inner) - 1}\uE001`;
  s = s
    // Fenced code: keep the words inside, drop the fences and the language tag.
    .replace(/```[^\n`]*\n?([\s\S]*?)(?:```|$)/g, (_, inner) => ` ${keep(inner)} `)
    .replace(/(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\1(?!`)/g, (_, _ticks, inner) => keep(inner));
  // Images and links: keep the label. Without a `](` there is none, and a run of `[` would cost n².
  if (s.includes('](')) s = s
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g, (_, label, url) => {
      const address = links ? linkAddress(url) : '';
      return address && address !== label ? `${label} (${keep(address)})` : label;
    });
  s = s
    // Line starts: headings, quotes, list markers, task boxes.
    .replace(/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?)/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(?=\S)/gm, '')
    // Emphasis pairs.
    .replace(/(?<!\/)\*\*(?![\s/])([\s\S]*?[^\s/])\*\*(?!\/)/g, '$1')
    .replace(/(?<![\w/.])__(?=\S)([\s\S]*?\S)__(?!\w|\.\w|\/)/g, '$1')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/(^|[^\w*/])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w])/g, '$1$2')
    // What is left of code spans and unpaired markers.
    .replace(/`+/g, '')
    .replace(/(?<!\/)\*{2,}(?!\/)|~{2,}/g, '')
    .replace(/\uE000(\d+)\uE001/g, (whole, i) => code[i] ?? whole);
  return s.replace(/[ \t]{2,}/g, ' ').trim();
}

/** Remove a placeholder or marker cut in half at the end of a truncated line (`[pa…`, `{{ACC…`). */
export function trimCutMarker(text) {
  return String(text ?? '').replace(/\s*(?:\[[^\]\n]{0,24}|\{\{[^}\s]{0,40}|\{[^}\s]{0,8}|<[a-z/][^>\s]{0,16})$/i, '').trimEnd();
}

/** Plain text clipped to `max` characters with `…`, never inside Markdown or a marker. */
export function plainClip(text, max) {
  const s = stripInlineMarkdown(text).replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  if (!max || chars.length <= max) return s;
  return `${trimCutMarker(chars.slice(0, Math.max(1, max - 1)).join('').trimEnd())}…`;
}
