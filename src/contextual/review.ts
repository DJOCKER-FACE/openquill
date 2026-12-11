import type { FieldSnapshot, TextRange } from '../fields/adapter';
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
  editedOffset,
  type ContextChunk,
} from './chunks';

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
    const { token, profile } = provider;
    const controller = new AbortController();
    running = controller;
    const current = () => !controller.signal.aborted && !signal.aborted;
    const chunks = contextualChunks(target);
    const prioritized = chunkPriority(
      chunks,
      anchor,
      visible(target),
      target.selection?.end,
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
        chunk.text,
        chunk.before,
        chunk.after,
        chunk.leftBoundary,
        chunk.rightBoundary,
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
    if (queue.length) timer = setTimeout(() => void run(), 650);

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
