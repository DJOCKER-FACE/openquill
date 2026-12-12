import type { FieldSnapshot, TextRange } from '../fields/adapter';
import type { LocalPreferences } from '../settings/local';
import type { SuggestionCandidate } from '../suggestions/model';
import {
  followCandidates,
  sameTarget,
  textChange,
} from '../suggestions/review';
import { sendExtensionMessage } from '../sites/frame-messages';
import { nearbyLocalChunks } from './chunks';
import { combineSuggestions } from './combine';
import type { LocalRequest, LocalResponse } from './messages';

/** Pauses after the last change: first the word checks, then the sentence model, then the word at the caret. */
const pauses = { words: 120, sentences: 450, caret: 1000 };
const sentenceLimit = 40;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

type SentenceCheck = { suggestions: SuggestionCandidate[]; uncertain: boolean };

export async function requestLocal(
  request: LocalRequest,
): Promise<LocalResponse | undefined> {
  return sendExtensionMessage<LocalResponse>(request);
}

function remember<T>(
  cache: Map<string, T>,
  limit: number,
  key: string,
  value: T,
) {
  cache.delete(key);
  cache.set(key, value);
  const oldest = cache.keys().next().value;
  if (cache.size > limit && oldest !== undefined) cache.delete(oldest);
}

function move<T extends TextRange>(items: readonly T[], offset: number): T[] {
  return items.map((item) => ({
    ...item,
    start: item.start + offset,
    end: item.end + offset,
  }));
}

function sentenceRanges(text: string, range: TextRange): TextRange[] {
  return [...sentences.segment(text.slice(range.start, range.end))].flatMap(
    ({ segment, index }) => {
      const sentence = segment.trim();
      const start = range.start + index + segment.indexOf(sentence);
      return sentence ? [{ start, end: start + sentence.length }] : [];
    },
  );
}

/** Whether a suggestion touches the word the writer is still typing. */
function atCaret(snapshot: FieldSnapshot, { start, end }: TextRange) {
  const caret = snapshot.selection;
  return (
    !!caret &&
    caret.start === caret.end &&
    start <= caret.end &&
    caret.end <= end &&
    /[\p{L}\p{N}'’]$/u.test(snapshot.text.slice(0, caret.end))
  );
}

export function createLocalReview(
  present: (
    snapshot: FieldSnapshot,
    candidates: SuggestionCandidate[],
  ) => boolean,
  /** Receives the sentences the bundled model could not settle, or nothing if it cannot run. */
  onSettled: (snapshot: FieldSnapshot, uncertain?: TextRange[]) => void,
  signal: AbortSignal,
) {
  const wordCache = new Map<string, SuggestionCandidate[]>();
  const sentenceCache = new Map<string, SentenceCheck>();
  let preferences: LocalPreferences | undefined;
  let target: FieldSnapshot | undefined;
  let generation = 0;
  let anchor = 0;
  /** The latest sentence suggestions, kept in place while their sentence waits for a new check. */
  let shown: SuggestionCandidate[] = [];

  async function checkWords(text: string) {
    const known = wordCache.get(text);
    if (known) return known;
    const result = await requestLocal({
      version: 1,
      type: 'local-check',
      payload: { text },
    });
    if (result?.type !== 'local-result') return;
    remember(wordCache, 32, text, result.payload);
    return result.payload;
  }

  async function checkSentence(text: string) {
    const result = await requestLocal({
      version: 1,
      type: 'grammar-check',
      payload: { text },
    });
    if (result?.type !== 'grammar-result') return false;
    const { suggestions, uncertain } = result.payload;
    remember(sentenceCache, 400, text, {
      suggestions,
      uncertain: uncertain.length > 0,
    });
    return true;
  }

  async function run(snapshot: FieldSnapshot, typing: boolean) {
    const revision = generation;
    const started = performance.now();
    const current = () => !signal.aborted && revision === generation;
    const pause = (until: number) =>
      new Promise((resolve) =>
        setTimeout(resolve, until - (performance.now() - started)),
      );
    const { text } = snapshot;
    const read = (range: TextRange) => text.slice(range.start, range.end);
    const words: SuggestionCandidate[] = [];
    let settled = !typing;
    let held = false;

    await pause(pauses.words);
    if (!current()) return;
    const chunks = nearbyLocalChunks(snapshot, anchor);
    const ranges = chunks
      .flatMap((chunk) => sentenceRanges(text, chunk))
      .slice(0, sentenceLimit);

    function publish() {
      shown = ranges.flatMap((range) => {
        const known = sentenceCache.get(read(range));
        return known
          ? move(known.suggestions, range.start)
          : shown.filter(
              ({ start, end }) => range.start <= start && end <= range.end,
            );
      });
      // Read the surroundings from the whole draft, so a repeated check yields an identical
      // suggestion and an open card stays open.
      const candidates = combineSuggestions(shown, words).map((item) => ({
        ...item,
        leftContext: text.slice(Math.max(0, item.start - 24), item.start),
        rightContext: text.slice(item.end, item.end + 24),
      }));
      const ready = settled
        ? candidates
        : candidates.filter((item) => !atCaret(snapshot, item));
      held = ready.length < candidates.length;
      present(snapshot, ready);
    }

    for (const chunk of chunks) {
      const found = await checkWords(read(chunk));
      if (!current() || !found) return;
      words.push(...move(found, chunk.start));
    }
    publish();

    const waiting = ranges.filter((range) => !sentenceCache.has(read(range)));
    let available = true;
    if (waiting.length) await pause(pauses.sentences);
    for (const range of waiting) {
      if (!current()) return;
      available = await checkSentence(read(range)).catch(() => false);
      if (!current()) return;
      if (!available) break;
      publish();
    }
    if (!current()) return;
    onSettled(
      snapshot,
      available
        ? ranges.filter((range) => sentenceCache.get(read(range))?.uncertain)
        : undefined,
    );
    if (!held) return;
    await pause(pauses.caret);
    if (!current()) return;
    settled = true;
    publish();
  }

  function schedule(typing = false) {
    generation++;
    if (!target || !preferences || signal.aborted) return;
    // A failed or restarted background leaves the editor and any existing review usable.
    void run(target, typing).catch(() => {});
  }

  signal.addEventListener(
    'abort',
    () => {
      target = undefined;
      wordCache.clear();
      sentenceCache.clear();
    },
    { once: true },
  );
  return {
    setSnapshot(next: FieldSnapshot | undefined) {
      if ((!next && !target) || (next && target && sameTarget(target, next)))
        return;
      const change = next && target && textChange(target.text, next.text);
      anchor = change?.start ?? next?.selection?.end ?? 0;
      shown = change && next ? followCandidates(shown, change, next.text) : [];
      target = next;
      schedule(Boolean(change));
    },
    setPreferences(next: LocalPreferences) {
      if (JSON.stringify(preferences) === JSON.stringify(next)) return;
      preferences = next;
      wordCache.clear();
      sentenceCache.clear();
      shown = [];
      schedule();
    },
  };
}
