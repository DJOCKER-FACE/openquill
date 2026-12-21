import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

// Lexique 3.83, CC BY-SA 4.0. See public/licenses/NOTICE.txt for attribution and source.
const source = process.argv[2];
if (!source) throw new Error('Pass the path to Lexique383.tsv.');
const [header, ...lines] = (await readFile(source, 'utf8')).split(/\r?\n/u);
const columns = header!.split('\t');
const names = [
  'ortho',
  'lemme',
  'cgram',
  'genre',
  'nombre',
  'infover',
  'freqfilms2',
  'freqlivres',
];
const offsets = names.map((name) => columns.indexOf(name));
if (offsets.includes(-1)) throw new Error('Unexpected Lexique 3.83 columns.');
const entries = new Map<string, number>();
for (const line of lines) {
  const fields = line.split('\t');
  const [form, lemma, category, gender, number, verbs, film, books] =
    offsets.map((index) => fields[index]);
  if (!form || !lemma || !category || !/^[\p{L}\p{M}-]+$/u.test(form)) continue;
  const pos = { NOM: 'n', ADJ: 'a', VER: 'v', AUX: 'v' }[category] ?? '-';
  const key = [
    form,
    pos === '-' ? form : lemma,
    pos,
    gender,
    number,
    verbs,
  ].join('\t');
  entries.set(
    key,
    Math.max(entries.get(key) ?? 0, Number(film) || 0, Number(books) || 0),
  );
}
const compact = [...entries]
  .map(([key, frequency]) => `${key}\t${frequency}`)
  .join('\n');
await writeFile(
  new URL('../public/french-lexicon.tsv.gz', import.meta.url),
  gzipSync(compact),
);
