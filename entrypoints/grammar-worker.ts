import { createGrammarEngine } from '../src/grammar/engine';
import { modelParts } from '../src/grammar/model-parts';
import { createModelRunner } from '../src/grammar/session';
import type { GrammarJob, GrammarReply } from '../src/grammar/worker-client';

/** Runs the sentence model away from every page and extension thread. */
export default defineUnlistedScript(() => {
  async function load() {
    const [data, model] = await Promise.all([
      fetch('/grammar-data.json.gz').then((file) =>
        new Response(
          file.body!.pipeThrough(new DecompressionStream('gzip')),
        ).json(),
      ),
      Promise.all(
        modelParts.map((name) => fetch(`/${name}`).then((file) => file.blob())),
      ).then((parts) => new Blob(parts).arrayBuffer()),
    ]);
    const run = await createModelRunner(new Uint8Array(model), {
      runtime: new URL('/ort-wasm-simd-threaded', location.href).href,
    });
    return createGrammarEngine(data, run);
  }
  const engine = load();
  let queue: Promise<unknown> = engine.catch(() => {});

  self.addEventListener(
    'message',
    ({ data: { id, text, style } }: MessageEvent<GrammarJob>) => {
      const reply = (message: GrammarReply) => self.postMessage(message);
      queue = queue
        .then(async () =>
          reply({ id, result: await (await engine)(text, style) }),
        )
        .catch(() => reply({ id }));
    },
  );
});
