import zh from './zh.js';
import en from './en.js';

export const DICTIONARIES = { zh, en };
export { zh, en };

/**
 * Normalize a BCP-47 / POSIX locale tag to `'zh'`, `'en'`, or `''` (when empty/missing).
 * Maps `zh`, `zh-CN`, `zh-TW`, `zh-Hans`, `zh-Hant`, `zh_CN`, etc. to `'zh'`,
 * and any other non-empty locale string to `'en'`.
 *
 * @param {unknown} raw
 * @returns {'zh' | 'en' | ''}
 */
export function normalizeLocale(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim();
  if (!clean) return '';
  if (/^zh(?:[-_]|$)/i.test(clean)) return 'zh';
  return 'en';
}

/**
 * Resolve active UI locale strictly following priority:
 * `storedLocale -> hostLocale -> docLang -> navLang -> 'zh'`.
 *
 * @param {{ storedLocale?: string, hostLocale?: string, docLang?: string, navLang?: string }} [sources]
 * @returns {'zh' | 'en'}
 */
export function detectLocale(sources = {}) {
  const input = sources && typeof sources === 'object' ? sources : {};
  return (
    normalizeLocale(input.storedLocale) ||
    normalizeLocale(input.hostLocale) ||
    normalizeLocale(input.docLang) ||
    normalizeLocale(input.navLang) ||
    'zh'
  );
}

/**
 * Create a translator function `t(key, vars)` for the given locale.
 * Supports `{name}` placeholder interpolation and falls back from target locale -> `'en'` -> `key`.
 *
 * @param {string} [locale]
 * @returns {(key: string, vars?: Record<string, unknown>) => string}
 */
export function createTranslator(locale = 'zh') {
  const lang = normalizeLocale(locale) || 'zh';
  const primary = DICTIONARIES[lang] || en;

  return function t(key, vars) {
    const keyStr = String(key);
    const template = Object.prototype.hasOwnProperty.call(primary, keyStr)
      ? primary[keyStr]
      : Object.prototype.hasOwnProperty.call(en, keyStr)
        ? en[keyStr]
        : keyStr;

    if (!vars || typeof vars !== 'object') {
      return template;
    }

    return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
      if (!Object.prototype.hasOwnProperty.call(vars, name)) return match;
      const value = vars[name];
      return value === undefined || value === null ? '' : String(value);
    });
  };
}
