/** Purpose: Share text normalization and regular-expression escaping helpers across web features. */

/** Lowercases text, strips Vietnamese combining accents and folds đ to d for search and matching.
 * @param text Raw user or label text.
 * @returns Folded text without trimming so callers control whitespace handling.
 */
export function foldVietnamese(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd');
}

/** Escapes special regular-expression characters in a literal string.
 * @param value Raw text to embed inside a RegExp.
 * @returns Escaped regex source string.
 */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
