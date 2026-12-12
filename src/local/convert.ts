import type { TextRange } from '../fields/adapter';
import { isUtf16Range } from '../fields/utf16';
import { dictionaryWord } from '../settings/local';
import type {
  SuggestionCandidate,
  SuggestionCategory,
} from '../suggestions/model';

export type HarperFinding = TextRange & {
  kind: string;
  original: string;
  reason: string;
  replacement: string;
  insertAfter?: boolean;
};

const categories: Partial<Record<string, SuggestionCategory>> = {
  Spelling: 'spelling',
  Punctuation: 'punctuation',
  Formatting: 'punctuation',
  Readability: 'clarity',
  Redundancy: 'clarity',
  WordChoice: 'clarity',
  Style: 'clarity',
  Tone: 'tone',
};

const titleWord = /^\p{Lu}[\p{Ll}\p{M}]+(?:[-'’]\p{L}[\p{Ll}\p{M}]*)*$/u;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

function preserveSpelling(text: string, start: number, end: number) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const original = text.slice(start, end);
  const identifier =
    (before.match(/[\p{ID_Continue}$]+$/u)?.[0] ?? '') +
    original +
    (after.match(/^[\p{ID_Continue}$]+/u)?.[0] ?? '');
  if (
    /^[$\p{ID_Start}][$\p{ID_Continue}]*$/u.test(identifier) &&
    (/[_$]/u.test(identifier) || /\p{Ll}\p{Lu}/u.test(identifier))
  )
    return true;
  if (!titleWord.test(original)) return false;
  const sentence = sentences.segment(text).containing(start);
  const firstWord =
    sentence && !/\p{L}/u.test(text.slice(sentence.index, start));
  const nextWord = after.match(/^\s+([\p{L}\p{M}]+)/u)?.[1] ?? '';
  return !firstWord || titleWord.test(nextWord);
}

export function convertHarperFindings(
  text: string,
  findings: readonly HarperFinding[],
  dictionary: readonly string[],
): SuggestionCandidate[] {
  const offsets = [0];
  let offset = 0;
  for (const character of text) offsets.push((offset += character.length));
  const words = new Set(dictionary);
  const graphemes = new Set(
    [...new Intl.Segmenter().segment(text)].map(({ index }) => index),
  );
  graphemes.add(text.length);
  return findings.flatMap((finding) => {
    let start = offsets[finding.start];
    const end = offsets[finding.end];
    if (
      start === undefined ||
      end === undefined ||
      !isUtf16Range(text, { start, end }) ||
      text.slice(start, end) !== finding.original
    )
      return [];
    if (finding.insertAfter) start = end;
    const original = text.slice(start, end);
    const category = categories[finding.kind] ?? 'grammar';
    const word = category === 'spelling' ? dictionaryWord(original) : undefined;
    // Splitting an unknown word in two ("adress" to "a dress") is nearly always a bad guess.
    const split =
      finding.kind === 'Typo' &&
      finding.replacement.replace(' ', '') === original;
    if (
      original === finding.replacement ||
      split ||
      !graphemes.has(start) ||
      !graphemes.has(end) ||
      (category === 'spelling' &&
        ((word && words.has(word)) || preserveSpelling(text, start, end)))
    )
      return [];
    return [
      {
        start,
        end,
        original,
        replacement: finding.replacement,
        category,
        reason:
          finding.kind === 'Spelling'
            ? 'This word looks misspelled.'
            : finding.reason.replace(/`([^`]*)`/gu, '“$1”'),
        leftContext: text.slice(Math.max(0, start - 24), start),
        rightContext: text.slice(end, end + 24),
      },
    ];
  });
}
