import { beforeAll, expect, test } from 'bun:test';
import { gunzipSync } from 'node:zlib';
import { createFrenchChecker } from '../../src/local/french';
import { guessLanguage, languageSentences } from '../../src/local/language';

let check: ReturnType<typeof createFrenchChecker>;

beforeAll(async () => {
  const [data, aff, dic] = await Promise.all([
    Bun.file('public/french-lexicon.tsv.gz').arrayBuffer(),
    Bun.file('node_modules/dictionary-fr/index.aff').text(),
    Bun.file('node_modules/dictionary-fr/index.dic').text(),
  ]);
  check = createFrenchChecker(gunzipSync(data).toString('utf8'), aff, dic);
}, 20_000);

test('detects a switch between English and French at sentence boundaries', () => {
  const text =
    'She go to school every day. Merci beaucoup. Les enfant joue dehors.';
  expect(
    languageSentences(text).map(({ start, end, language }) => [
      text.slice(start, end),
      language,
    ]),
  ).toEqual([
    ['She go to school every day.', 'en'],
    ['Merci beaucoup.', 'fr'],
    ['Les enfant joue dehors.', 'fr'],
  ]);
  expect(guessLanguage('We are gonna ship it on Monday.')).toBe('en');
  expect(guessLanguage('A dependable draft.')).toBe('en');
  expect(guessLanguage('Tu est où ?')).toBe('fr');
});

test.each([
  [
    'Les enfant joue dehors.',
    [
      ['enfant', 'enfants'],
      ['joue', 'jouent'],
    ],
  ],
  [
    'Ma sœur sont très content.',
    [
      ['sont', 'est'],
      ['content', 'contente'],
    ],
  ],
  ['Elles sont arrivés en retard.', [['arrivés', 'arrivées']]],
  ['Je veux acheté du pain.', [['acheté', 'acheter']]],
  ['Elle a manger une pomme.', [['manger', 'mangé']]],
  ['Je vais à le marché demain.', [['à le', 'au']]],
  ['🥐 Je mange à la cafetaria.', [['cafetaria', 'cafétéria']]],
  ['J’aime la programation.', [['programation', 'programmation']]],
  ['Je vois la école.', [['la ', "l'"]]],
  ['Bonjour tout le monde!', [['!', '\u202f!']]],
])(
  'proposes French edits with grounded UTF-16 offsets for %s',
  (text, edits) => {
    const suggestions = check(text, []);
    expect(
      suggestions.map(({ original, replacement }) => [original, replacement]),
    ).toEqual(edits);
    for (const { start, end, original } of suggestions)
      expect(text.slice(start, end)).toBe(original);
  },
);

test.each([
  'Avez-vous reçu le message ?',
  'Les chats noirs dorment et les enfants jouent.',
  'Il a la clé et je suis content de le voir.',
  'Elles sont arrivées en retard.',
  'Nous ne sommes pas encore partis.',
  'Il nous avait prévenus.',
  'Bonjour, je m’appelle François et je travaille à Montréal.',
  'Je vais ouvrir https://exemple.fr/programation.',
])('keeps valid French unchanged for %s', (text) => {
  expect(check(text, [])).toEqual([]);
});

test('uses the existing local personal dictionary in French', () => {
  expect(check('J’aime la programation.', ['programation'])).toEqual([]);
});
