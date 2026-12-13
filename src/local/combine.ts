import type { SuggestionCandidate } from '../suggestions/model';
import { typoCost } from './spelling';

/** How much nearer to the typed word a spelling must be to replace a guess from context. */
const nearer = 0.5;
const correctness = new Set(['spelling', 'grammar', 'punctuation']);

/**
 * Join suggestion lists, most trusted first, keeping one suggestion per stretch of text.
 * Corrections always win over style advice. For a misspelled word, a spelling that is
 * clearly nearer to what was typed wins ("carr" is "car", not "career").
 */
export function combineSuggestions(
  ...lists: readonly (readonly SuggestionCandidate[])[]
): SuggestionCandidate[] {
  const kept: SuggestionCandidate[] = [];
  const rank = (item: SuggestionCandidate) =>
    correctness.has(item.category) ? 0 : 1;
  for (const item of lists.flat().sort((a, b) => rank(a) - rank(b))) {
    const twin = kept.findIndex(
      ({ start, end }) => start === item.start && end === item.end,
    );
    const other = kept[twin];
    // When two checkers agree, the spelling card explains it better and offers the dictionary.
    if (
      other &&
      item.category === 'spelling' &&
      (other.replacement === item.replacement ||
        typoCost(item.original, item.replacement) + nearer <=
          typoCost(item.original, other.replacement))
    )
      kept[twin] = item;
    const insertion = item.start === item.end;
    const overlaps = kept.some(({ start, end }) =>
      insertion || start === end
        ? item.start <= end && start <= item.end
        : item.start < end && start < item.end,
    );
    if (!overlaps) kept.push(item);
  }
  return kept.sort((a, b) => a.start - b.start);
}
