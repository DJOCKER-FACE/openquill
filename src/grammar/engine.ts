import type { TextRange } from '../fields/adapter';
import { literalRanges, overlapsAny } from '../local/literals';
import type { WritingStyle } from '../settings/style';
import type { SuggestionCandidate } from '../suggestions/model';
import { explainEdit } from './explain';
import {
  createTagger,
  type GrammarData,
  type RunModel,
  type SentenceResult,
} from './tagger';

export type GrammarResult = {
  suggestions: SuggestionCandidate[];
  /** Sentences the model suspects but could not fix. */
  uncertain: TextRange[];
};

const cacheLimit = 256;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

function isEnglishProse(sentence: string) {
  const letters = sentence.match(/\p{L}/gu)?.length ?? 0;
  const latin = sentence.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return (
    letters > 1 && latin / letters > 0.8 && /\p{L}\s+\p{L}/u.test(sentence)
  );
}

/** Check text sentence by sentence, so an edit only rechecks the sentence it touched. */
export function createGrammarEngine(data: GrammarData, run: RunModel) {
  const tag = createTagger(data, run);
  const cache = new Map<string, SentenceResult>();

  async function check(sentence: string) {
    const known = cache.get(sentence);
    if (known) {
      cache.delete(sentence);
      cache.set(sentence, known);
      return known;
    }
    const result = await tag(sentence);
    cache.set(sentence, result);
    if (cache.size > cacheLimit) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return result;
  }

  return async (text: string, style: WritingStyle): Promise<GrammarResult> => {
    const blocked = literalRanges(text);
    const result: GrammarResult = { suggestions: [], uncertain: [] };
    for (const { segment, index } of sentences.segment(text)) {
      const sentence = segment.trim();
      if (!isEnglishProse(sentence)) continue;
      const offset = index + segment.indexOf(sentence);
      const { edits, uncertain } = await check(sentence);
      const range = { start: offset, end: offset + sentence.length };
      const words = sentence.split(/\s+/u).length;
      if (edits.length > Math.max(3, words / 2)) {
        // A sentence that needs this much change is probably not English prose.
        result.uncertain.push(range);
        continue;
      }
      if (uncertain) result.uncertain.push(range);
      for (const edit of edits) {
        const start = edit.start + offset;
        const end = edit.end + offset;
        const original = text.slice(start, end);
        const { replacement } = edit;
        const casual =
          original.toLowerCase() === replacement.toLowerCase() ||
          replacement === ',';
        if (
          original === replacement ||
          (style === 'friendly' && casual) ||
          overlapsAny(blocked, { start, end })
        )
          continue;
        result.suggestions.push({
          start,
          end,
          original,
          replacement,
          ...explainEdit(original, replacement),
          leftContext: text.slice(Math.max(0, start - 24), start),
          rightContext: text.slice(end, end + 24),
        });
      }
    }
    return result;
  };
}
