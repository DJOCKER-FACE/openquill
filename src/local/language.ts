import { francAll } from 'franc-min';
import type { TextRange } from '../fields/adapter';
import { literalRanges } from './literals';

export type LocalLanguage = 'en' | 'fr' | 'other';
export type LanguageRange = TextRange & { language: LocalLanguage };

const segmenter = new Intl.Segmenter('fr', { granularity: 'sentence' });
const frenchCues = new Set(
  'je j tu il elle nous vous ils elles est sont sommes suis était étaient les la des du aux une ces ce cette cet ses mes tes nos vos leur leurs très tres dans avec sans chez donc parce pour pas ne sur sous ont ainsi aussi quand alors tout tous toute toutes que qui qu si notre votre même encore demain hier bien faire aller ça où bonjour bonsoir merci salut beaucoup bientôt cordialement'.split(
    ' ',
  ),
);
const englishCues = new Set(
  'i you he she we they it the a an to is are am were was have has had will would could should my your our their his her me them this that these those with without not just and but of for from how when what which where why there then here do does did please thank thanks hello yes first last draft paragraph'.split(
    ' ',
  ),
);
const distinctlyFrench =
  /\b(?:bonjour|bonsoir|merci|salut|cordialement|bonjor|merc[iy]s|au revoir|bonne journée)\b|[œù]|(?:^|\s)(?:[cjl]|qu)['’]/iu;

/** Short drafts need lexical cues alongside the trigram model. */
export function guessLanguage(text: string): LocalLanguage | undefined {
  let prose = text.slice(0, 1200);
  for (const range of literalRanges(prose).sort((a, b) => b.start - a.start))
    prose =
      prose.slice(0, range.start) +
      ' '.repeat(range.end - range.start) +
      prose.slice(range.end);
  prose = prose.normalize('NFC').toLowerCase();
  const words = prose.match(/\p{L}+/gu) ?? [];
  if (words.length === 0) return;
  if (!/\p{Script=Latin}/u.test(prose)) return 'other';
  const fr = new Set(words.filter((word) => frenchCues.has(word))).size;
  const en = new Set(words.filter((word) => englishCues.has(word))).size;
  if (fr - en >= 2 || (en === 0 && distinctlyFrench.test(prose))) return 'fr';
  if (en - fr >= 2 || (en > 0 && fr === 0)) return 'en';
  if (words.length < 3) return;
  const ranking = francAll(prose, {
    only: ['eng', 'fra', 'spa', 'deu', 'ita', 'por'],
    minLength: 10,
  });
  const score = (code: string) =>
    ranking.find(([language]) => language === code)?.[1] ?? 0;
  const [first, second] = ranking;
  if (first?.[0] === 'fra' && (fr > en || 1 - score('eng') > 0.15)) return 'fr';
  if (first?.[0] === 'eng' && (en > fr || 1 - score('fra') > 0.1)) return 'en';
  if (
    words.length >= 6 &&
    fr === 0 &&
    en === 0 &&
    first?.[0] !== 'und' &&
    first?.[0] !== 'fra' &&
    first?.[0] !== 'eng' &&
    (second?.[1] ?? 1) < 0.85
  )
    return 'other';
}

/** Unclear fragments can borrow the language of a nearby sentence. */
export function languageSentences(
  text: string,
  range: TextRange = { start: 0, end: text.length },
  guess = guessLanguage,
): LanguageRange[] {
  const sentences = [
    ...segmenter.segment(text.slice(range.start, range.end)),
  ].flatMap(({ segment, index }) => {
    const sentence = segment.trim();
    const start = range.start + index + segment.indexOf(sentence);
    return sentence
      ? [{ start, end: start + sentence.length, language: guess(sentence) }]
      : [];
  });
  let previous: LocalLanguage | undefined;
  const firstKnown = sentences.find((item) => item.language)?.language;
  return sentences.map(({ start, end, language }) => {
    if (language) previous = language;
    return {
      start,
      end,
      language: language ?? previous ?? firstKnown ?? 'en',
    };
  });
}
