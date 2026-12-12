import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { modelParts } from '../src/grammar/model-parts';

// GECToR, "Tag, Not Rewrite" (Omelianchuk et al., 2020), Apache-2.0, as an int8 ONNX export.
const model =
  'https://huggingface.co/Meyssa/gector-base-2020/resolve/ff9abe8a0dd5a1972bb3e56b1acda6c3e4588204/';
const source =
  'https://raw.githubusercontent.com/grammarly/gector/3d41d2841512d2690cffce1b5ac6795fe9a0a5dd/';

const files = {
  'grammar-model.onnx': {
    url: `${model}onnx/model_quantized.onnx`,
    sha256: 'f3ced3d80b1e06d610ff83104b2f4b8a3919f21b8e70120556526de314658426',
  },
  'labels.json': {
    url: `${model}id2label.json`,
    sha256: '9f525b43885139d9e9c785b914b0198d0455fdc6bb8d83947b5be8eb1feda952',
  },
  'tokenizer.json': {
    url: `${model}tokenizer.json`,
    sha256: '727009a8214ddfa5af1deedf1006d4d06e8e51e54aa5f03566263d4e19bfcdce',
  },
  'verb-forms.txt': {
    url: `${source}data/verb-form-vocab.txt`,
    sha256: '5906804ec8a1acd8cbfc2918522bf429ce5edded8bbc46ffc2be861d280d3abf',
  },
};

const directory = new URL('../.model/', import.meta.url);
export const modelPath = (name: string) =>
  fileURLToPath(new URL(name, directory));
const dataVersion = 1;
const dataName = `grammar-data-v${dataVersion}.json.gz`;

/** Files the extension serves at its root. Firefox tooling rejects files over 100 MB, so the model ships in parts. */
export const modelAssets = {
  ...Object.fromEntries(modelParts.map((name) => [name, modelPath(name)])),
  'grammar-data.json.gz': modelPath(dataName),
};

async function download(name: string, url: string, sha256: string) {
  const path = modelPath(name);
  if (existsSync(path)) return;
  console.log(`Downloading ${name}…`);
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Could not download ${name} (HTTP ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw new Error(`${name} does not match its pinned checksum.`);
  await writeFile(`${path}.part`, bytes);
  await rename(`${path}.part`, path);
}

async function writeParts() {
  if (modelParts.every((name) => existsSync(modelPath(name)))) return;
  const model = await readFile(modelPath('grammar-model.onnx'));
  const size = Math.ceil(model.length / modelParts.length);
  for (const [index, name] of modelParts.entries())
    await writeFile(
      modelPath(name),
      model.subarray(index * size, (index + 1) * size),
    );
}

async function readJson(name: string) {
  return JSON.parse(await readFile(modelPath(name), 'utf8'));
}

/** Keep only the labels, tokenizer tables and verb forms that the extension reads. */
async function writeData() {
  if (existsSync(modelPath(dataName))) return;
  const byId: Record<string, string> = await readJson('labels.json');
  const labels = Object.keys(byId)
    .sort((a, b) => Number(a) - Number(b))
    .map((id) => byId[id]!);
  const prefix = '$TRANSFORM_VERB_';
  const pairs = new Set(
    labels
      .filter((label) => label.startsWith(prefix))
      .map((label) => label.slice(prefix.length)),
  );
  const verbs: Record<string, Record<string, string>> = {};
  for (const line of (
    await readFile(modelPath('verb-forms.txt'), 'utf8')
  ).split(/\r?\n/u)) {
    const [words, pair] = line.split(':');
    const [from, to] = words?.split('_') ?? [];
    if (!from || !to || !pair || !pairs.has(pair)) continue;
    if (!Object.hasOwn(verbs, from)) verbs[from] = {};
    verbs[from]![pair] ??= to;
  }
  const { model: tokenizer } = await readJson('tokenizer.json');
  const merges = tokenizer.merges.map((merge: string | string[]) =>
    Array.isArray(merge) ? merge.join(' ') : merge,
  );
  const data = {
    labels,
    vocabulary: tokenizer.vocab,
    merges,
    verbs,
    startToken: 50265,
  };
  await writeFile(modelPath(dataName), gzipSync(JSON.stringify(data)));
}

export async function ensureModel() {
  await mkdir(directory, { recursive: true });
  for (const [name, { url, sha256 }] of Object.entries(files))
    await download(name, url, sha256);
  await writeParts();
  await writeData();
}

if (import.meta.main) await ensureModel();
