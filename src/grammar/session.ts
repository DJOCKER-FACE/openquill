import * as ort from 'onnxruntime-web/wasm';
import type { RunModel } from './tagger';

/** Load the model into the WebAssembly runtime and expose it as a plain function. */
export async function createModelRunner(
  model: Uint8Array,
  { runtime, threads = 1 }: { runtime?: string; threads?: number } = {},
): Promise<RunModel> {
  ort.env.logLevel = 'error';
  ort.env.wasm.numThreads = threads;
  if (runtime)
    ort.env.wasm.wasmPaths = {
      mjs: `${runtime}.mjs`,
      wasm: `${runtime}.wasm`,
    };
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  });
  return async (tokens) => {
    const shape = [1, tokens.length];
    const { logits } = await session.run({
      input_ids: new ort.Tensor(
        'int64',
        BigInt64Array.from(tokens, BigInt),
        shape,
      ),
      attention_mask: new ort.Tensor(
        'int64',
        new BigInt64Array(tokens.length).fill(1n),
        shape,
      ),
    });
    return logits!.data as Float32Array;
  };
}
