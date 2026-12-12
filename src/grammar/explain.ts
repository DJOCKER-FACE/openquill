import type { SuggestionCategory } from '../suggestions/model';

export type Explanation = { category: SuggestionCategory; reason: string };

const articles = /^(?:an?|the)$/iu;
const agreement = new Set(
  "is are was were has have does do doesn't don't".split(' '),
);
const prepositions =
  /^(?:about|at|by|during|for|from|in|into|of|on|onto|over|through|to|under|until|with|within)$/iu;

const grammar = (reason: string): Explanation => ({
  category: 'grammar',
  reason,
});

/** Explain a word-level correction in one short sentence. */
export function explainEdit(
  original: string,
  replacement: string,
): Explanation {
  const from = original.trim();
  const to = replacement.trim();
  const before = from.toLowerCase();
  const after = to.toLowerCase();
  if (!to)
    return grammar(
      prepositions.test(from)
        ? `“${from}” isn’t needed here.`
        : `“${from}” is unnecessary or repeated.`,
    );
  if (/^[^\p{L}\p{N}]+$/u.test(to)) {
    const reason =
      to === ','
        ? 'A comma makes this sentence easier to follow.'
        : to === '?'
          ? 'This reads as a question, so end it with a question mark.'
          : 'This punctuation mark fits the sentence better.';
    return { category: 'punctuation', reason };
  }
  if (!from)
    return grammar(
      articles.test(to)
        ? `This noun needs “${to}” before it.`
        : `The word “${to}” seems to be missing.`,
    );
  if (before === after)
    return {
      category: 'punctuation',
      reason:
        to.charAt(0) === from.charAt(0)
          ? 'This word uses different capitalization.'
          : to.charAt(0) === to.charAt(0).toUpperCase()
            ? 'Capitalize this word.'
            : 'This word doesn’t need a capital letter.',
    };
  if (articles.test(from) && articles.test(to))
    return grammar(
      after === 'an'
        ? 'Use “an” before a vowel sound.'
        : after === 'a' && before === 'an'
          ? 'Use “a” before a consonant sound.'
          : `“${to}” fits this noun better.`,
    );
  if (prepositions.test(from) && prepositions.test(to))
    return grammar(`“${to}” is the usual preposition here.`);
  if (agreement.has(before) && agreement.has(after))
    return grammar(`Use “${to}” so the verb agrees with its subject.`);
  const bare = (word: string) => word.replace(/[-'’\s]/gu, '');
  if (bare(before) === bare(after))
    return { category: 'spelling', reason: `The standard form is “${to}”.` };
  const stem = /(?:ies|es|s)$/u;
  if (after.replace(stem, '') === before.replace(stem, ''))
    return grammar(`Use “${to}” to match the rest of the sentence.`);
  if (/(?:ed|ing|en)$/u.test(before) || /(?:ed|ing|en)$/u.test(after))
    return grammar(`The verb form “${to}” fits this sentence.`);
  return grammar(`“${to}” is the right form here.`);
}
