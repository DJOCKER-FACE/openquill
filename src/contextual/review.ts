import type { FieldSnapshot, TextRange } from '../fields/adapter';
import { languageSentences } from '../local/language';
import { providerErrorMessage, runFrameJob } from '../providers/client';
import type { FrameProviderState } from '../providers/messages';
import { checkSchemaVersion } from '../providers/output';
import { checkPromptVersion } from '../providers/prompts/check';
import { dictionaryWord, type LocalPreferences } from '../settings/local';
import {
  suggestionCategories,
  type SuggestionCandidate,
} from '../suggestions/model';
import { sameTarget, type ReviewCandidate } from '../suggestions/review';
import type { createContextCache } from './cache';
import {
  chunkPriority,
  contextualChunks,
  sentenceChunks,
  editedOffset,
  type ContextChunk,
} from './chunks';

/** A focused check waits for a longer pause, so it rarely runs on a sentence still being written. */
const pauses = { all: 650, uncertain: 1200 };

export function createContextReview(
  cache: ReturnType<typeof createContextCache>,
  visible: (snapshot: FieldSnapshot) => (range: TextRange) => boolean,
  publish: (
    snapshot: FieldSnapshot,
    results: ReviewCandidate[],
    status: string,
  ) => void,
  signal: AbortSignal,
) {
  let snapshot: FieldSnapshot | undefined;
  let preferences: LocalPreferences | undefined;
  let provider: FrameProviderState | undefined;
  let anchor = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: AbortController | undefined;
  let paused = false;
  /** What the bundled model said about the current draft. */
  let localVerdict:
    { snapshot: FieldSnapshot; uncertain?: TextRange[] } | undefined;

  function schedule() {
    clearTimeout(timer);
    running?.abort();
    if (
      !snapshot ||
      !preferences ||
      !provider?.live ||
      !provider.profile ||
      paused ||
      signal.aborted
    )
      return;
    const target = snapshot;
    const settings = preferences;
    const focused = settings.modelChecks === 'uncertain';
    // The bundled model goes first. Without its verdict there is nothing to ask about yet.
    if (focused && localVerdict?.snapshot !== target) return;
    const uncertain = focused ? localVerdict?.uncertain : undefined;
    const { token, profile } = provider;
    const controller = new AbortController();
    running = controller;
    const current = () => !controller.signal.aborted && !signal.aborted;
    const chunks = uncertain
      ? sentenceChunks(target, uncertain)
      : contextualChunks(target);
    const prioritized = chunkPriority(
      chunks,
      anchor,
      visible(target),
      target.selection?.end,
    ).filter((chunk) =>
      languageSentences(
        [chunk.before, chunk.text, chunk.after].join('\n'),
      ).every(({ language }) => language === 'en'),
    );
    const results: ReviewCandidate[] = [];
    function append(chunk: ContextChunk, relative: SuggestionCandidate[]) {
      results.push(
        ...relative.flatMap((item) =>
          item.category === 'spelling' &&
          settings.dictionary.includes(dictionaryWord(item.original) ?? '')
            ? []
            : [
                {
                  ...item,
                  providerToken: token,
                  start: item.start + chunk.start,
                  end: item.end + chunk.start,
                  fingerprint: JSON.stringify([
                    chunk.text,
                    item.start,
                    item.end,
                    item.original,
                    item.replacement,
                  ]),
                },
              ],
        ),
      );
    }
    const queue = prioritized.flatMap((chunk) => {
      const key = JSON.stringify([
        profile.id,
        profile.baseUrl,
        profile.model,
        token,
        settings.dialect,
        suggestionCategories,
        settings.dictionary,
        checkSchemaVersion,
        checkPromptVersion,
        settings.style,
        chunk.text,
        // A sentence check keeps its answer when only the text around it changes.
        ...(uncertain
          ? []
          : [
              chunk.before,
              chunk.after,
              chunk.leftBoundary,
              chunk.rightBoundary,
            ]),
      ]);
      const cached = cache.get(key);
      if (!cached) return [{ chunk, key }];
      append(chunk, cached);
      return [];
    });
    publish(
      target,
      results,
      queue.length ? 'Checking contextual suggestions…' : '',
    );
    if (queue.length)
      timer = setTimeout(() => void run(), pauses[settings.modelChecks]);

    async function run() {
      for (const { chunk, key } of queue) {
        if (!current()) return;
        const reused = cache.get(key);
        if (reused) {
          append(chunk, reused);
          continue;
        }
        const deadline = AbortSignal.timeout(12_000);
        const requestSignal = AbortSignal.any([controller.signal, deadline]);
        let disconnects = 0;
        while (current() && !deadline.aborted) {
          try {
            const response = await runFrameJob(
              (jobId) => ({
                version: 1,
                type: 'provider-check',
                payload: {
                  jobId,
                  fieldId: target.fieldId,
                  token,
                  input: {
                    text: chunk.text,
                    before: chunk.before,
                    after: chunk.after,
                    dialect: settings.dialect,
                    style: settings.style,
                    categories: suggestionCategories,
                  },
                },
              }),
              requestSignal,
            );
            if (!current() || deadline.aborted) break;
            if (response?.type !== 'provider-check') return;
            const result = response.payload;
            if (result.ok) {
              cache.set(key, result.value.suggestions);
              append(chunk, result.value.suggestions);
              publish(target, results, 'Checking contextual suggestions…');
              break;
            }
            if (result.error === 'busy') {
              await new Promise((resolve) => setTimeout(resolve, 150));
              continue;
            }
            publish(
              target,
              results,
              ['cancelled', 'consent'].includes(result.error)
                ? ''
                : providerErrorMessage[result.error],
            );
            return;
          } catch {
            if (!current()) return;
            if (disconnects++ === 0) {
              await new Promise((resolve) => setTimeout(resolve, 200));
              continue;
            }
            publish(target, results, providerErrorMessage.connectivity);
            return;
          }
        }
        if (deadline.aborted && current()) {
          publish(target, results, providerErrorMessage.timeout);
          return;
        }
      }
      if (current()) publish(target, results, '');
    }
  }

  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      running?.abort();
    },
    { once: true },
  );

  return {
    setPaused(next: boolean) {
      if (next === paused) return;
      paused = next;
      schedule();
    },
    setSnapshot(next: FieldSnapshot | undefined) {
      if (
        (!snapshot && !next) ||
        (snapshot && next && sameTarget(snapshot, next))
      )
        return;
      anchor = next?.selection?.end ?? 0;
      if (snapshot && next)
        anchor = editedOffset(snapshot.text, next.text, anchor);
      snapshot = next;
      schedule();
    },
    setUncertain(target: FieldSnapshot, uncertain?: TextRange[]) {
      if (!snapshot || !sameTarget(snapshot, target)) return;
      localVerdict = { snapshot, uncertain };
      if (preferences?.modelChecks === 'uncertain') schedule();
    },
    setPreferences(next: LocalPreferences) {
      if (JSON.stringify(preferences) === JSON.stringify(next)) return;
      preferences = next;
      schedule();
    },
    setProvider(next: FrameProviderState) {
      if (JSON.stringify(provider) === JSON.stringify(next)) return;
      provider = next;
      if (snapshot) publish(snapshot, [], '');
      schedule();
    },
  };
}
