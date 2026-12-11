import type { FieldSnapshot } from '../fields/adapter';
import type { LocalPreferences } from '../settings/local';
import type { SuggestionCandidate } from '../suggestions/model';
import { sameTarget } from '../suggestions/review';
import { nearbyLocalChunks } from './chunks';
import type { LocalRequest, LocalResponse } from './messages';
import { sendExtensionMessage } from '../sites/frame-messages';

export async function requestLocal(
  request: LocalRequest,
): Promise<LocalResponse | undefined> {
  return sendExtensionMessage<LocalResponse>(request);
}

export function createLocalReview(
  present: (
    snapshot: FieldSnapshot,
    candidates: SuggestionCandidate[],
  ) => boolean,
  signal: AbortSignal,
) {
  const cache = new Map<string, SuggestionCandidate[]>();
  let preferences: LocalPreferences | undefined;
  let target: FieldSnapshot | undefined;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let queued = false;
  let anchor = 0;

  async function run() {
    timer = undefined;
    if (running || !queued || !target || !preferences) return;
    running = true;
    queued = false;
    const revision = generation;
    const snapshot = target;
    const current = () => !signal.aborted && revision === generation;
    const candidates: SuggestionCandidate[] = [];
    try {
      for (const range of nearbyLocalChunks(snapshot, anchor)) {
        if (!current()) break;
        const text = snapshot.text.slice(range.start, range.end);
        let found = cache.get(text);
        if (!found) {
          const result = await requestLocal({
            version: 1,
            type: 'local-check',
            payload: { text },
          });
          if (!current()) break;
          if (result?.type !== 'local-result') return;
          found = result.payload;
          if (cache.size >= 32) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
          cache.set(text, found);
        }
        candidates.push(
          ...found.map((candidate) => ({
            ...candidate,
            start: candidate.start + range.start,
            end: candidate.end + range.start,
          })),
        );
      }
      if (current()) present(snapshot, candidates);
    } catch {
      // A failed or restarted worker leaves the editor and any existing review usable.
    } finally {
      running = false;
      if (queued && timer === undefined && !signal.aborted) void run();
    }
  }

  function schedule() {
    clearTimeout(timer);
    generation++;
    queued = !!target && !!preferences && !signal.aborted;
    timer = queued ? setTimeout(() => void run(), 120) : undefined;
  }

  signal.addEventListener(
    'abort',
    () => {
      target = undefined;
      cache.clear();
      schedule();
    },
    { once: true },
  );
  return {
    setSnapshot(next: FieldSnapshot | undefined) {
      if ((!next && !target) || (next && target && sameTarget(target, next)))
        return;
      anchor = next?.selection?.end ?? 0;
      if (target && next) {
        const limit = Math.min(next.text.length, target.text.length);
        let firstChange = 0;
        while (
          firstChange < limit &&
          next.text[firstChange] === target.text[firstChange]
        )
          firstChange++;
        if (firstChange < limit || next.text.length !== target.text.length)
          anchor = firstChange;
      }
      target = next;
      schedule();
    },
    setPreferences(next: LocalPreferences) {
      if (JSON.stringify(preferences) === JSON.stringify(next)) return;
      preferences = next;
      cache.clear();
      schedule();
    },
  };
}
