import { slimBinaryInlined } from 'harper.js/slimBinaryInlined';
import { chunkPriority, contextualChunks } from '../src/contextual/chunks';
import type { TextRange } from '../src/fields/adapter';
import { planFieldEdit } from '../src/fields/field-edit';
import { nearbyLocalChunks } from '../src/local/chunks';
import { combineSuggestions } from '../src/local/combine';
import { createHarperChecker } from '../src/local/harper';
import { checkStyle } from '../src/local/style';
import { createProvider } from '../src/providers/transport';
import type { WritingStyle } from '../src/settings/style';
import type { ProviderError } from '../src/providers/provider';
import {
  suggestionCategories,
  type SuggestionCandidate,
} from '../src/suggestions/model';
import { mergeReview } from '../src/suggestions/review';
import type { Profile } from '../src/providers/profiles';
import { snapshotFor, type Item } from './corpus';
import type { loadGrammarEngine } from './grammar';
import type { createLanguageTool } from './languagetool';
import {
  candidateOffsets,
  correctnessCategories,
  matchEdits,
  type OffsetCounts,
} from './metrics';
import { cachedFetcher, summarizeExchanges } from './network';

type SourcedCandidate = SuggestionCandidate & { source: TextRange };
export type Target = {
  profile: Pick<Profile, 'baseUrl' | 'apiFormat' | 'model' | 'format'>;
  key?: string;
};

const checkLocal = createHarperChecker(() => slimBinaryInlined);
const signal = new AbortController().signal;

type LocalCheck = (
  text: string,
  preferences: { dialect: Item['dialect']; dictionary: string[] },
) => Promise<SuggestionCandidate[]>;

async function runRules(item: Item, check: LocalCheck) {
  const start = performance.now();
  const snapshot = snapshotFor(item);
  const candidates = [];
  for (const range of nearbyLocalChunks(snapshot, item.text.length)) {
    const found = await check(item.text.slice(range.start, range.end), {
      dialect: item.dialect,
      dictionary: [],
    });
    candidates.push(...shift(found, range));
  }
  return { candidates, ms: performance.now() - start };
}

export function runHarper(item: Item) {
  return runRules(item, checkLocal);
}

/** The checks a new install runs: phrase rules, Harper and the bundled sentence model. */
export async function runOnDevice(
  item: Item,
  grammar: Awaited<ReturnType<typeof loadGrammarEngine>>,
  style: WritingStyle,
) {
  const uncertain: string[] = [];
  const result = await runRules(item, async (text, preferences) => {
    const sentences = await grammar(text, style);
    uncertain.push(
      ...sentences.uncertain.map(({ start, end }) => text.slice(start, end)),
    );
    return combineSuggestions(
      sentences.suggestions,
      checkStyle(text, style),
      await checkLocal(text, preferences),
    );
  });
  return { ...result, uncertain };
}

export function runLanguageTool(
  item: Item,
  server: ReturnType<typeof createLanguageTool>,
) {
  return runRules(item, (text, preferences) =>
    server.check(text, preferences.dialect),
  );
}

function shift(
  candidates: readonly SuggestionCandidate[],
  { start, end }: TextRange,
): SourcedCandidate[] {
  return candidates.map((candidate) => ({
    ...candidate,
    start: candidate.start + start,
    end: candidate.end + start,
    source: { start, end },
  }));
}

export async function runModel(
  item: Item,
  target: Target,
  round: number,
  style: WritingStyle,
) {
  const start = performance.now();
  const snapshot = snapshotFor(item);
  const exchanges: Parameters<typeof summarizeExchanges>[0][number][] = [];
  const errors: ProviderError[] = [];
  const rawOffsets: OffsetCounts[] = [];
  const repairedOffsets: OffsetCounts[] = [];
  const candidates: SourcedCandidate[] = [];
  let attempts = 0;
  let error: ProviderError | undefined;
  let rewrite: { replacement: string; usable: boolean } | undefined;
  const provider = createProvider(target.profile, target.key, 12_000, {
    fetch: cachedFetcher(round, target.key, exchanges),
    onAttempt(_operation, failure) {
      attempts++;
      if (failure) errors.push(failure);
    },
    onCheckOutput(input, raw, grounded) {
      rawOffsets.push(candidateOffsets(input.text, raw.suggestions));
      repairedOffsets.push(candidateOffsets(input.text, grounded.suggestions));
    },
  });
  if (item.rewrite) {
    const { selection, operation, tone } = item.rewrite;
    const original = item.text.slice(selection.start, selection.end);
    const result = await provider.rewrite(
      {
        text: original,
        dialect: item.dialect,
        ...(operation !== 'change-tone' && { style }),
        operation,
        tone,
      },
      signal,
    );
    if (result.ok) {
      rewrite = {
        replacement: result.value.replacement,
        usable: Boolean(
          planFieldEdit(snapshot, {
            ...selection,
            original,
            replacement: result.value.replacement,
            fieldId: snapshot.fieldId,
            revision: snapshot.revision,
          }),
        ),
      };
    } else error = result.error;
  } else {
    const chunks = chunkPriority(
      contextualChunks(snapshot),
      item.text.length,
      () => true,
    );
    for (const chunk of chunks) {
      const result = await provider.check(
        {
          text: chunk.text,
          before: chunk.before,
          after: chunk.after,
          dialect: item.dialect,
          style,
          categories: suggestionCategories,
        },
        signal,
      );
      if (!result.ok) {
        error = result.error;
        break;
      }
      candidates.push(...shift(result.value.suggestions, chunk));
    }
  }
  const ms = performance.now() - start;
  return {
    candidates,
    ms,
    error,
    attempts,
    invalid: errors.filter((failure) => failure === 'malformed-output').length,
    errors,
    rawOffsets,
    repairedOffsets,
    usage: summarizeExchanges(exchanges),
    rewrite,
  };
}

export function scoreInline(
  item: Item,
  local: readonly SourcedCandidate[],
  model: readonly SourcedCandidate[],
) {
  const cards = mergeReview(snapshotFor(item), local, model);
  const predictions = cards.flatMap((card) => [
    card,
    ...(card.alternatives ?? []),
  ]);
  const correctness = predictions.filter((edit) =>
    correctnessCategories.includes(edit.category),
  );
  const contextual = predictions.filter(
    (edit) => !correctnessCategories.includes(edit.category),
  );
  const goldCorrectness = item.kind === 'correctness' ? item.gold : [];
  const goldContextual = item.kind === 'contextual' ? item.gold : [];
  return {
    correctness: matchEdits(item.text, correctness, goldCorrectness),
    lenient: matchEdits(item.text, correctness, goldCorrectness, true),
    contextual: matchEdits(item.text, contextual, goldContextual, true),
    displayed: predictions.map((prediction) => {
      // Review cards retain fields from the engine candidate when copied or grouped.
      const { source } = prediction as SourcedCandidate;
      return candidateOffsets(item.text.slice(source.start, source.end), [
        {
          ...prediction,
          start: prediction.start - source.start,
          end: prediction.end - source.start,
        },
      ]);
    }),
    cleanFlagged: item.kind === 'clean' && predictions.length > 0,
    predictions,
  };
}
