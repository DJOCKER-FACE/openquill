import type { WritingStyle } from '../settings/style';
import type { GrammarResult } from './engine';

export type GrammarInput = { text: string; style: WritingStyle };
export type GrammarJob = GrammarInput & { id: number };
export type GrammarReply = { id: number; result?: GrammarResult };

const idleLimit = 5 * 60_000;

/** Start the model worker on first use and free its memory after a quiet period. */
export function createGrammarWorker(onIdle: () => void = () => {}) {
  const pending = new Map<number, (result?: GrammarResult) => void>();
  let worker: Worker | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;

  function stop() {
    clearTimeout(idle);
    worker?.terminate();
    worker = undefined;
    for (const resolve of pending.values()) resolve();
    pending.clear();
  }

  function start() {
    const next = new Worker('/grammar-worker.js');
    next.addEventListener(
      'message',
      ({ data: { id, result } }: MessageEvent<GrammarReply>) => {
        pending.get(id)?.(result);
        pending.delete(id);
        // Reload the model next time instead of keeping a worker that failed.
        if (!result) stop();
      },
    );
    next.addEventListener('error', stop);
    return next;
  }

  return ({ text, style }: GrammarInput) =>
    new Promise<GrammarResult | undefined>((resolve) => {
      worker ??= start();
      const id = ++sequence;
      pending.set(id, resolve);
      worker.postMessage({ id, text, style } satisfies GrammarJob);
      clearTimeout(idle);
      idle = setTimeout(() => {
        stop();
        onIdle();
      }, idleLimit);
    });
}
