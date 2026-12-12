import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { ensureModel, modelAssets, modelPath } from '../scripts/model';
import { createGrammarEngine } from '../src/grammar/engine';
import { createModelRunner } from '../src/grammar/session';

/** Load the same on-device grammar model the extension ships. */
export async function loadGrammarEngine() {
  await ensureModel();
  const [model, data] = await Promise.all([
    readFile(modelPath('grammar-model.onnx')),
    readFile(modelAssets['grammar-data.json.gz']!),
  ]);
  return createGrammarEngine(
    JSON.parse(gunzipSync(data).toString()),
    await createModelRunner(model),
  );
}
