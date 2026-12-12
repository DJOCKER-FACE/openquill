import type { SuggestionCandidate } from '../suggestions/model';

const correctness = new Set(['spelling', 'grammar', 'punctuation']);

/**
 * Join suggestion lists, most trusted first, keeping one suggestion per stretch of text.
 * Corrections always win over style advice.
 */
export function combineSuggestions(
  ...lists: readonly (readonly SuggestionCandidate[])[]
): SuggestionCandidate[] {
  const kept: SuggestionCandidate[] = [];
  const rank = (item: SuggestionCandidate) =>
    correctness.has(item.category) ? 0 : 1;
  for (const item of lists.flat().sort((a, b) => rank(a) - rank(b))) {
    const twin = kept.findIndex(
      ({ start, end, replacement }) =>
        start === item.start &&
        end === item.end &&
        replacement === item.replacement,
    );
    // Two checkers agree. The spelling card explains it better and offers the dictionary.
    if (twin >= 0 && item.category === 'spelling') kept[twin] = item;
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
