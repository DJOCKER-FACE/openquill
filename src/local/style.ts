import { overlapsAny, literalRanges } from './literals';
import { styleRules } from './style-rules';
import type { TextRange } from '../fields/adapter';
import type { WritingStyle } from '../settings/style';
import type { SuggestionCandidate } from '../suggestions/model';

const quoted = /“[^”\n]*”|"[^"\n]*"/gu;

function matchCase(original: string, replacement: string) {
  const first = original.match(/\p{L}/u)?.[0];
  if (!first || !replacement || first !== first.toUpperCase())
    return replacement;
  const word = original.match(/\p{L}+/u)![0];
  if (word.length > 1 && word === word.toUpperCase() && /\p{Lu}{2}/u.test(word))
    return replacement;
  return replacement.charAt(0).toUpperCase() + replacement.slice(1);
}

/** Apply the bundled phrase rules for a writing style. Runs in well under a millisecond per paragraph. */
export function checkStyle(
  text: string,
  style: WritingStyle,
): SuggestionCandidate[] {
  const blocked = [
    ...literalRanges(text),
    ...[...text.matchAll(quoted)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
  ];
  const results: SuggestionCandidate[] = [];
  for (const rule of styleRules) {
    if (rule.styles && !rule.styles.includes(style)) continue;
    for (const match of text.matchAll(rule.pattern)) {
      let start = match.index;
      let end = start + match[0].length;
      if (overlapsAny(blocked, { start, end })) continue;
      let replacement =
        typeof rule.replace === 'string'
          ? rule.replace.replace(/\$(\d)/gu, (_, index) => match[index] ?? '')
          : (rule.replace(match) ?? '');
      const opensSentence = /(?:^|[.!?]\s+|\n\s*)$/u.test(text.slice(0, start));
      if (rule.sentence && !opensSentence) continue;
      if (!replacement) {
        // Take the following space along, and capitalize the word that now leads.
        if (text[end] === ' ') end++;
        const next = text[end] ?? '';
        if (opensSentence && /\p{Ll}/u.test(next)) {
          replacement = next.toUpperCase();
          end++;
        } else if (end === text.length && text[start - 1] === ' ') start--;
      } else if (opensSentence || !/^i\b/iu.test(match[0]))
        replacement = matchCase(match[0], replacement);
      const original = text.slice(start, end);
      if (original === replacement || overlapsAny(results, { start, end }))
        continue;
      results.push({
        start,
        end,
        original,
        replacement,
        category: rule.category,
        reason: rule.reason,
        leftContext: text.slice(Math.max(0, start - 24), start),
        rightContext: text.slice(end, end + 24),
      });
    }
  }
  return results.sort((a, b) => a.start - b.start);
}

/** Polish complete phrases inside the selection using their surrounding context. */
export function polishSelection(
  text: string,
  range: TextRange,
  style: WritingStyle,
) {
  const { start, end } = range;
  const lineStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const nextLine = text.indexOf('\n', end);
  const lineEnd = nextLine === -1 ? text.length : nextLine;
  const context = text.slice(lineStart, lineEnd);
  const left = start - lineStart;
  const right = end - lineStart;
  const original = context.slice(left, right);
  return checkStyle(context, style)
    .filter(
      (item) =>
        item.start >= left &&
        item.end <= right &&
        (item.category === 'clarity' ||
          item.category === 'delivery' ||
          item.category === 'tone'),
    )
    .reduceRight(
      (draft, item) =>
        draft.slice(0, item.start - left) +
        item.replacement +
        draft.slice(item.end - left),
      original,
    );
}
