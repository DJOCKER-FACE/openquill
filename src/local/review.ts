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
import {
  guessLanguage,
  languageSentences,
  type LanguageRange,
} from './language';
import type { LocalRequest, LocalResponse } from './messages';

/**
 * Nothing runs while keys are going down. A short stop checks the words and every finished
 * sentence. The sentence being written waits for a longer one, because it is about to change.
 */
const pauses = { load: 120, short: 400, long: 1200 };
/** Somebody who types without stopping still gets finished sentences checked this often. */
const patience = 4000;
const sentenceLimit = 40;
const cacheLimit = 400;

type SentenceCheck = { suggestions: SuggestionCandidate[]; uncertain: boolean };
type Shown = Record<'words' | 'sentences', SuggestionCandidate[]>;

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

/** Whether the writer is in the middle of this sentence. */
export function isOpen(
  { text, selection }: Pick<FieldSnapshot, 'text' | 'selection'>,
  { start, end }: TextRange,
) {
  if (!selection || selection.start !== selection.end) return false;
  const caret = selection.end;
  if (caret < start) return false;
  if (caret < end) return true;
  return (
    !/[.!?…]["'”’)\]]*$/u.test(text.slice(start, end)) &&
    /^[^\S\n]*$/u.test(text.slice(end, caret))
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
  const languages = new Map<string, ReturnType<typeof guessLanguage>>();
  let preferences: LocalPreferences | undefined;
  let target: FieldSnapshot | undefined;
  let generation = 0;
  let anchor = 0;
  let checkedAt = 0;
  /** The latest suggestions, kept in place while their sentence waits for a new check. */
  let shown: Shown = { words: [], sentences: [] };

  /** Check neighbouring sentences with one request and remember the result of each. */
  const wordKey = (text: string, range: LanguageRange) =>
    range.language + text.slice(range.start, range.end);

  async function checkWords(text: string, group: readonly LanguageRange[]) {
    const { start, language } = group[0]!;
    const result = await requestLocal({
      version: 1,
      type: 'local-check',
      payload: { text: text.slice(start, group.at(-1)!.end), language },
    });
    if (result?.type !== 'local-result') return false;
    const found = move(result.payload, start);
    for (const range of group)
      remember(
        wordCache,
        cacheLimit,
        wordKey(text, range),
        move(
          found.filter(
            (item) => range.start <= item.start && item.end <= range.end,
          ),
          -range.start,
        ),
      );
    return true;
  }

  async function checkSentence(text: string) {
    const result = await requestLocal({
      version: 1,
      type: 'grammar-check',
      payload: { text, language: 'en' },
    });
    if (result?.type !== 'grammar-result') return false;
    const { suggestions, uncertain } = result.payload;
    remember(sentenceCache, cacheLimit, text, {
      suggestions,
      uncertain: uncertain.length > 0,
    });
    return true;
  }

  async function run(snapshot: FieldSnapshot, typing: boolean) {
    const revision = generation;
    const started = performance.now();
    const current = () => !signal.aborted && revision === generation;
    const pause = (length: number) =>
      new Promise((resolve) =>
        setTimeout(resolve, length - (performance.now() - started)),
      );
    const { text } = snapshot;
    const read = (range: TextRange) => text.slice(range.start, range.end);
    const overdue = checkedAt + patience - started;
    const hurried = typing && overdue < pauses.short;
    let settled = !typing;
    let held = false;

    await pause(
      !typing ? pauses.load : hurried ? Math.max(0, overdue) : pauses.short,
    );
    if (!current()) return;
    checkedAt = performance.now();
    const groups = nearbyLocalChunks(snapshot, anchor).map((chunk) =>
      languageSentences(text, chunk, (sentence) => {
        if (languages.has(sentence)) return languages.get(sentence);
        const language = guessLanguage(sentence);
        remember(languages, cacheLimit, sentence, language);
        return language;
      }),
    );
    const ranges = groups.flat().slice(0, sentenceLimit);
    const open = typing
      ? ranges.find((range) => isOpen(snapshot, range))
      : undefined;

    function publish() {
      const recall = (
        kind: keyof Shown,
        known: (range: LanguageRange) => SuggestionCandidate[] | undefined,
      ) =>
        ranges.flatMap((range) => {
          const found = known(range);
          return found
            ? move(found, range.start)
            : range.language === 'other'
              ? []
              : shown[kind].filter(
                  ({ start, end }) => range.start <= start && end <= range.end,
                );
        });
      shown = {
        words: recall('words', (range) => wordCache.get(wordKey(text, range))),
        sentences: recall('sentences', (range) =>
          range.language === 'en'
            ? sentenceCache.get(read(range))?.suggestions
            : [],
        ),
      };
      // Read the surroundings from the whole draft, so a repeated check yields an identical
      // suggestion and an open card stays open.
      const candidates = combineSuggestions(shown.sentences, shown.words).map(
        (item) => ({
          ...item,
          leftContext: text.slice(Math.max(0, item.start - 24), item.start),
          rightContext: text.slice(item.end, item.end + 24),
        }),
      );
      const ready = settled
        ? candidates
        : candidates.filter((item) => !atCaret(snapshot, item));
      held = ready.length < candidates.length;
      present(snapshot, ready);
    }

    for (const group of groups) {
      let waiting: LanguageRange[] = [];
      for (const range of [...group, undefined]) {
        const needsCheck =
          range &&
          ranges.includes(range) &&
          range.language !== 'other' &&
          !wordCache.has(wordKey(text, range)) &&
          !(hurried && range === open);
        if (
          waiting.length &&
          (!needsCheck || range.language !== waiting[0]!.language)
        ) {
          if (!(await checkWords(text, waiting)) || !current()) return;
          waiting = [];
        }
        if (needsCheck) waiting.push(range);
      }
    }
    publish();

    async function checkSentences(waiting: readonly LanguageRange[]) {
      for (const range of waiting) {
        if (range.language !== 'en' || sentenceCache.has(read(range))) continue;
        const available = await checkSentence(read(range)).catch(() => false);
        if (!current()) return false;
        if (!available) {
          onSettled(snapshot);
          return false;
        }
        publish();
      }
      return true;
    }

    if (!(await checkSentences(ranges.filter((range) => range !== open))))
      return;
    if (
      held ||
      (open &&
        open.language !== 'other' &&
        (!wordCache.has(wordKey(text, open)) ||
          (open.language === 'en' && !sentenceCache.has(read(open)))))
    ) {
      await pause(pauses.long);
      if (!current()) return;
      settled = true;
      // A long stop also ends a hurried check, which left the open sentence out.
      if (
        open &&
        open.language !== 'other' &&
        !wordCache.has(wordKey(text, open))
      ) {
        if (!(await checkWords(text, [open])) || !current()) return;
      }
      publish();
      if (open && !(await checkSentences([open]))) return;
    }
    onSettled(
      snapshot,
      ranges.filter(
        (range) =>
          range.language === 'en' && sentenceCache.get(read(range))?.uncertain,
      ),
    );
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
      languages.clear();
    },
    { once: true },
  );
  return {
    setSnapshot(next: FieldSnapshot | undefined) {
      if ((!next && !target) || (next && target && sameTarget(target, next)))
        return;
      const change = next && target && textChange(target.text, next.text);
      anchor = change?.start ?? next?.selection?.end ?? 0;
      const follow = (items: readonly SuggestionCandidate[]) =>
        change && next ? followCandidates(items, change, next.text) : [];
      shown = {
        words: follow(shown.words),
        sentences: follow(shown.sentences),
      };
      target = next;
      schedule(Boolean(change));
    },
    setPreferences(next: LocalPreferences) {
      if (JSON.stringify(preferences) === JSON.stringify(next)) return;
      preferences = next;
      wordCache.clear();
      sentenceCache.clear();
      shown = { words: [], sentences: [] };
      schedule();
    },
  };
}
