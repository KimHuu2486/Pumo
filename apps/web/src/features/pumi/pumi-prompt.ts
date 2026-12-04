/** Purpose: Rewrite an ambiguous Pumi prompt with a user-selected candidate entity name without auto-sending. */

/** Escapes special regular-expression characters in a literal token.
 * @param value Raw text token.
 * @returns Regex-safe literal string.
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Computes the longest shared leading word prefix (case-insensitive) across candidate names.
 * @param candidates Candidate display names in the same group.
 * @returns Shared word-aligned prefix token, or an empty string when none exists.
 */
function sharedWordPrefix(candidates: string[]): string {
  const cleaned = candidates
    .map(
      /** Splits a candidate name into non-empty words. @param item Candidate name. @returns Word list. */ (
        item,
      ) => item.trim().split(/\s+/).filter(Boolean),
    )
    .filter(
      /** Drops empty candidate lists. @param words Word list. @returns Non-empty flag. */ (
        words,
      ) => words.length > 0,
    );
  if (cleaned.length < 2) {
    return '';
  }

  const first = cleaned[0]!;
  const shared: string[] = [];
  for (let i = 0; i < first.length; i += 1) {
    const word = first[i]!;
    const lowerWord = word.toLocaleLowerCase('vi');
    const allMatch = cleaned.every(
      /** Checks whether every candidate shares the word at index i. @param words Candidate words. @returns Match flag. */ (
        words,
      ) => i < words.length && words[i]!.toLocaleLowerCase('vi') === lowerWord,
    );
    if (!allMatch) {
      break;
    }
    shared.push(word);
  }

  return shared.join(' ');
}

/** Rewrites an ambiguous Pumi prompt by replacing the shared candidate prefix or appending the chosen name.
 * @param prompt Original user prompt text.
 * @param candidates Candidate display names belonging to the same entity group.
 * @param chosen Full display name chosen by the user.
 * @returns Rewritten prompt ready for editing in the composer.
 */
export function rewritePromptWithChoice(
  prompt: string,
  candidates: string[],
  chosen: string,
): string {
  const trimmedPrompt = prompt.trim();
  const trimmedChosen = chosen.trim();
  if (!trimmedChosen) {
    return trimmedPrompt;
  }

  const token = sharedWordPrefix(candidates);
  if (token) {
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegExp(token)}(?![\\p{L}\\p{N}])`,
      'iu',
    );
    if (pattern.test(trimmedPrompt)) {
      return trimmedPrompt.replace(pattern, trimmedChosen);
    }
  }

  return trimmedPrompt ? `${trimmedPrompt} ${trimmedChosen}` : trimmedChosen;
}
