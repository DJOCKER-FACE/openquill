import nspell from 'nspell';
import type { SuggestionCandidate } from '../suggestions/model';
import { dictionaryWord } from '../settings/local';
import { combineSuggestions } from './combine';
import { frenchGrammar, type FrenchFinding } from './french-grammar';
import { frenchLexicon, unaccent } from './french-lexicon';
import { literalRanges, overlapsAny } from './literals';
import { commonSlips, typoCost } from './spelling';

const words =
  /(?<![\p{L}\p{M}\p{N}_])\p{L}[\p{L}\p{M}]*(?:[-'’]\p{L}[\p{L}\p{M}]*)*/gu;
const elision = /^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu|quoiqu|presqu)['’]/iu;

export function createFrenchChecker(
  lexicalData: string,
  aff: string,
  dic: string,
) {
  const lexicon = frenchLexicon(lexicalData);
  const spell = nspell(aff, dic);
  const corrections = new Map<string, string | undefined>();

  function suggest(word: string): string | undefined {
    if (corrections.has(word)) return corrections.get(word);
    const accent = [...lexicon.accents(word)].filter((form) =>
      spell.correct(form),
    );
    const slips = new Set(commonSlips(word));
    for (let index = 0; index < word.length; index++)
      slips.add(word.slice(0, index) + word.slice(index + 1));
    const near = [...slips].filter((form) => spell.correct(form));
    const rawCandidates = accent.length
      ? accent
      : near.length
        ? near
        : spell.suggest(word);
    const candidates = new Set(
      rawCandidates.flatMap((item) => [
        item,
        ...[...lexicon.accents(item)].filter((form) => spell.correct(form)),
      ]),
    );
    const ranked = [...candidates]
      .filter((item) => /^[\p{L}\p{M}'’-]+$/u.test(item))
      .map((item) => ({
        item,
        cost: typoCost(unaccent(word), unaccent(item)),
        frequency: lexicon.frequency(item),
      }))
      .sort(
        (a, b) =>
          a.cost -
          0.08 * Math.log1p(a.frequency) -
          (b.cost - 0.08 * Math.log1p(b.frequency)),
      );
    const best = ranked[0];
    const replacement =
      best && best.cost <= (word.length <= 4 ? 1.1 : 2.4)
        ? best.item
        : undefined;
    if (corrections.size >= 500) corrections.clear();
    corrections.set(word, replacement);
    return replacement;
  }

  return (
    text: string,
    dictionary: readonly string[],
  ): SuggestionCandidate[] => {
    const blocked = literalRanges(text);
    const custom = new Set(dictionary);
    const candidates = (findings: FrenchFinding[]) =>
      findings
        .filter((item) => !overlapsAny(blocked, item))
        .map((item) => ({
          ...item,
          original: text.slice(item.start, item.end),
          leftContext: text.slice(Math.max(0, item.start - 24), item.start),
          rightContext: text.slice(item.end, item.end + 24),
        }));
    const grammar = candidates(frenchGrammar(text, lexicon));
    const spelling: FrenchFinding[] = [];
    let lookups = 0;
    for (const match of text.matchAll(words)) {
      const raw = match[0];
      // The elided part belongs to the next word. Preserve it when fixing the stem.
      const prefix = raw.match(elision)?.[0] ?? '';
      const original = raw.slice(prefix.length);
      const start = match.index + prefix.length;
      const end = match.index + raw.length;
      const word = dictionaryWord(original);
      if (
        !word ||
        original.length < 3 ||
        original.length > 32 ||
        custom.has(word) ||
        custom.has(dictionaryWord(raw) ?? '') ||
        overlapsAny(blocked, { start, end }) ||
        overlapsAny(grammar, { start, end }) ||
        /\p{Lu}.*\p{Lu}/u.test(original) ||
        (/^\p{Lu}/u.test(original) &&
          /\p{L}[^.!?\n]*$/u.test(text.slice(0, match.index)) &&
          !prefix) ||
        spell.correct(raw.normalize('NFC')) ||
        spell.correct(word) ||
        lexicon.word(word).length ||
        (/-/u.test(word) &&
          word.split('-').every((part) => spell.correct(part)))
      )
        continue;
      if (!corrections.has(word) && ++lookups > 8) continue;
      const fixed = suggest(word);
      if (!fixed || fixed === word) continue;
      const replacement = /^\p{Lu}/u.test(original)
        ? fixed[0]!.toUpperCase() + fixed.slice(1)
        : fixed;
      spelling.push({
        start,
        end,
        replacement,
        category: 'spelling',
        reason: 'Vérifiez l’orthographe de ce mot.',
      });
    }
    return combineSuggestions(grammar, candidates(spelling)).slice(0, 12);
  };
}

let checker: Promise<ReturnType<typeof createFrenchChecker>> | undefined;

async function asset(name: string) {
  const response = await fetch(chrome.runtime.getURL(name));
  if (!response.ok) throw new Error(`Failed to load ${name}.`);
  return response;
}

export function checkFrench(text: string, dictionary: readonly string[]) {
  checker ??= Promise.all([
    asset('french-lexicon.tsv.gz').then((response) =>
      new Response(
        response.body!.pipeThrough(new DecompressionStream('gzip')),
      ).text(),
    ),
    asset('french.aff').then((response) => response.text()),
    asset('french.dic').then((response) => response.text()),
  ])
    .then(([lexicon, aff, dic]) => createFrenchChecker(lexicon, aff, dic))
    .catch((error: unknown) => {
      checker = undefined;
      throw error;
    });
  return checker.then((check) => check(text, dictionary));
}
