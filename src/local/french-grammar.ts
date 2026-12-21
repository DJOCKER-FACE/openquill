import type { SuggestionCategory } from '../suggestions/model';
import type { Analysis, FrenchLexicon } from './french-lexicon';

type Agreement = { gender?: string; number: string };
type Token = {
  raw: string;
  word: string;
  start: number;
  end: number;
  analyses: Analysis[];
};
export type FrenchFinding = {
  start: number;
  end: number;
  replacement: string;
  reason: string;
  category: SuggestionCategory;
};

const articles: Record<string, Agreement> = {
  le: { gender: 'm', number: 's' },
  la: { gender: 'f', number: 's' },
  un: { gender: 'm', number: 's' },
  une: { gender: 'f', number: 's' },
  ce: { gender: 'm', number: 's' },
  cet: { gender: 'm', number: 's' },
  cette: { gender: 'f', number: 's' },
  mon: { number: 's' },
  ma: { number: 's' },
  ton: { number: 's' },
  ta: { number: 's' },
  son: { number: 's' },
  sa: { number: 's' },
  notre: { number: 's' },
  votre: { number: 's' },
  leur: { number: 's' },
  "l'": { number: 's' },
  les: { number: 'p' },
  des: { number: 'p' },
  ces: { number: 'p' },
  mes: { number: 'p' },
  tes: { number: 'p' },
  ses: { number: 'p' },
  nos: { number: 'p' },
  vos: { number: 'p' },
  leurs: { number: 'p' },
};
const articlePairs: Record<string, string> = {
  le: 'la',
  la: 'le',
  un: 'une',
  une: 'un',
  ce: 'cette',
  cet: 'cette',
  cette: 'ce',
};
const subjects: Record<string, string> = {
  je: '1s',
  "j'": '1s',
  tu: '2s',
  il: '3s',
  elle: '3s',
  on: '3s',
  nous: '1p',
  vous: '2p',
  ils: '3p',
  elles: '3p',
};
const present = [
  ['suis', 'es', 'est', 'sommes', 'êtes', 'sont'],
  ['ai', 'as', 'a', 'avons', 'avez', 'ont'],
];
const persons = ['1s', '2s', '3s', '1p', '2p', '3p'];
const être =
  /^(?:suis|es|est|sommes|êtes|sont|étais|était|étions|étiez|étaient|serai|seras|sera|serons|serez|seront)$/u;
const avoir = /^(?:ai|as|a|avons|avez|ont|avais|avait|avions|aviez|avaient)$/u;
const modal =
  /^(?:peux|peut|pouvons|pouvez|peuvent|dois|doit|devons|devez|doivent|veux|veut|voulons|voulez|veulent|vais|vas|va|allons|allez|vont)$/u;
const êtreVerbs = new Set(
  'aller arriver entrer rentrer rester retourner tomber monter passer'.split(
    ' ',
  ),
);
const adverbs =
  /^(?:très|trop|bien|assez|si|plutôt|vraiment|toujours|déjà|pas|encore)$/u;
const nominal = (entry: Analysis) => entry.pos === 'n';
const adjectival = (entry: Analysis) => entry.pos === 'a';
const participle = (entry: Analysis) => entry.verbs.startsWith('par:pas');
const infinitive = (entry: Analysis) => entry.verbs.includes('inf;');
const predicative = (entry: Analysis) => adjectival(entry) || participle(entry);
const agrees = (entry: Analysis, expected: Agreement) =>
  (!entry.number || entry.number === 'i' || entry.number === expected.number) &&
  (!expected.gender ||
    !entry.gender ||
    entry.gender === 'i' ||
    entry.gender === expected.gender);
const agreementForm = (entry: Analysis, expected: Agreement) =>
  !!entry.number &&
  (!expected.gender || !!entry.gender) &&
  agrees(entry, expected);

export function frenchGrammar(
  text: string,
  lexicon: FrenchLexicon,
): FrenchFinding[] {
  const findings: FrenchFinding[] = [];
  const tokens = [...text.matchAll(/[\p{L}][\p{L}\p{M}]*['’]?/gu)].map<Token>(
    (match) => {
      const raw = match[0];
      const word = raw.normalize('NFC').toLowerCase().replaceAll('’', "'");
      return {
        raw,
        word,
        start: match.index,
        end: match.index + raw.length,
        analyses: lexicon.word(word),
      };
    },
  );
  const gap = (left: Token, right: Token) => text.slice(left.end, right.start);
  const adjacent = (left?: Token, right?: Token): right is Token =>
    !!left && !!right && /^[^\S\r\n]*$/u.test(gap(left, right));
  function propose(
    start: number,
    end: number,
    replacement: string,
    reason: string,
    category: SuggestionCategory = 'grammar',
  ) {
    const original = text.slice(start, end);
    if (/^\p{Lu}/u.test(original))
      replacement = replacement.charAt(0).toUpperCase() + replacement.slice(1);
    if (original !== replacement)
      findings.push({ start, end, replacement, reason, category });
  }
  function inflect(
    token: Token,
    analyses: Analysis[],
    matches: (entry: Analysis) => boolean,
    reason: string,
    target = matches,
  ) {
    if (!analyses.length || analyses.some(matches)) return;
    const replacements = new Set(
      analyses.flatMap((item) =>
        lexicon
          .forms(item)
          .filter(target)
          .map((entry) => entry.form),
      ),
    );
    if (replacements.size === 1) {
      const form = [...replacements][0]!;
      propose(
        token.start,
        token.end,
        token.word.includes('œ') ? form.replaceAll('oe', 'œ') : form,
        reason,
      );
    }
  }
  function conjugate(token: Token, person: string) {
    const reason = 'Accordez le verbe avec son sujet.';
    if (person === '1p' && token.word === 'somme') {
      propose(token.start, token.end, 'sommes', reason);
      return;
    }
    const paradigm = present.find((forms) => forms.includes(token.word));
    if (paradigm && token.word !== 'suis') {
      propose(
        token.start,
        token.end,
        paradigm[persons.indexOf(person)]!,
        reason,
      );
      return;
    }
    // Keep the tense and mood. Ambiguous lemmas or forms with competing corrections are skipped.
    const verbs = token.analyses.filter((item) =>
      /(?:^|;)ind:[^:;]+:[123][sp];/u.test(item.verbs),
    );
    const tags = (item: Analysis) =>
      item.verbs.match(/ind:[^:;]+:[123][sp](?=;)/gu) ?? [];
    if (verbs.some((item) => tags(item).some((tag) => tag.endsWith(person))))
      return;
    const replacements = new Set(
      verbs.flatMap((item) => {
        const expected = new Set(
          tags(item).map((tag) => tag.slice(0, -2) + person),
        );
        return lexicon
          .forms(item)
          .filter((form) => tags(form).some((tag) => expected.has(tag)))
          .map((form) => form.form);
      }),
    );
    if (replacements.size === 1)
      propose(token.start, token.end, [...replacements][0]!, reason);
  }
  function predicate(verb: Token, index: number, agreement: Agreement) {
    if (!être.test(verb.word)) return;
    let after = tokens[index + 1];
    if (adjacent(verb, after) && adverbs.test(after.word)) {
      const adverb = after;
      after = tokens[index + 2];
      if (!adjacent(adverb, after)) return;
    } else if (!adjacent(verb, after)) return;
    if (after.raw !== after.raw.toLowerCase()) return;
    inflect(
      after,
      after.analyses.filter(predicative),
      (entry) => predicative(entry) && agrees(entry, agreement),
      'Accordez le mot avec le sujet.',
      (entry) => predicative(entry) && agreementForm(entry, agreement),
    );
    if (agreement.gender && êtreVerbs.has(after.word))
      inflect(
        after,
        after.analyses.filter(infinitive),
        (entry) => participle(entry) && agrees(entry, agreement),
        'Après « être », accordez le participe passé avec le sujet.',
      );
  }
  for (const [index, token] of tokens.entries()) {
    const next = tokens[index + 1];
    if (!adjacent(token, next)) continue;
    const previous = tokens[index - 1];
    const lowerNext = next.raw === next.raw.toLowerCase();
    const initial = !previous || /[.!?;:\n]/u.test(gap(previous, token));
    const det = articles[token.word];
    const nouns = next.analyses.filter(nominal);
    const adjectives = next.analyses.filter(adjectival);
    const vowel = /^[aàâäæeéèêëiîïoôöœuùûü]/u.test(next.word);
    if (
      lowerNext &&
      /^(?:le|la)$/u.test(token.word) &&
      vowel &&
      nouns.length &&
      !/^(?:onze|onzième|un|une|oui|ouïe|ultra|énième)$/u.test(next.word)
    )
      propose(
        token.start,
        next.start,
        text.includes('’') ? 'l’' : "l'",
        'Élidez l’article devant la voyelle.',
      );
    if (token.word === 'si' && /^(?:il|ils)$/u.test(next.word))
      propose(
        token.start,
        next.start,
        text.includes('’') ? 's’' : "s'",
        'Écrivez « s’il » ou « s’ils ».',
      );
    if (initial && token.word === 'sa' && next.word === 'va')
      propose(token.start, token.end, 'ça', 'Ici, « ça » veut dire « cela ».');
    if (
      token.word === 'j' &&
      /^(?:ai|avais|aurai|aurais|aime|espère|étais)$/u.test(next.word)
    )
      propose(
        token.start,
        next.start,
        text.includes('’') ? 'j’' : "j'",
        'Ajoutez l’apostrophe après « j ».',
      );
    if (/^(?:à|de)$/u.test(token.word) && /^(?:le|les)$/u.test(next.word)) {
      const noun = tokens[index + 2];
      if (
        adjacent(next, noun) &&
        noun.analyses.some(nominal) &&
        !noun.analyses.some((item) => item.pos === 'v' && !participle(item))
      )
        propose(
          token.start,
          next.end,
          token.word === 'à'
            ? next.word === 'le'
              ? 'au'
              : 'aux'
            : next.word === 'le'
              ? 'du'
              : 'des',
          'Contractez la préposition et l’article.',
        );
    }
    const person =
      token.word === 'j' && avoir.test(next.word) ? '1s' : subjects[token.word];
    if (
      person &&
      (initial || !/^(?:nous|vous)$/u.test(token.word)) &&
      previous?.word !== 'et'
    ) {
      let verb = next;
      let at = index + 1;
      if (
        /^(?:ne|n'|me|m'|te|t'|se|s')$/u.test(verb.word) &&
        adjacent(verb, tokens[at + 1])
      )
        verb = tokens[++at]!;
      conjugate(verb, person);
      const gender = /^(?:elle|elles)$/u.test(token.word)
        ? 'f'
        : /^(?:il|ils)$/u.test(token.word)
          ? 'm'
          : undefined;
      if (gender) predicate(verb, at, { gender, number: person[1]! });
      if (avoir.test(verb.word) && adjacent(verb, tokens[at + 1])) {
        const following = tokens[at + 1]!;
        const infinitives = following.analyses.filter(infinitive);
        if (following.word.endsWith('er'))
          inflect(
            following,
            infinitives,
            (entry) =>
              participle(entry) && agrees(entry, { gender: 'm', number: 's' }),
            'Après « avoir », employez le participe passé.',
          );
      }
    }
    if (modal.test(token.word) && lowerNext && /és?$/u.test(next.word))
      inflect(
        next,
        next.analyses.filter(participle),
        infinitive,
        'Employez l’infinitif après ce verbe.',
      );
    if (!det || !lowerNext) continue;
    const following = tokens[index + 2];
    const preposed =
      adjectives.length &&
      adjacent(next, following) &&
      following.raw === following.raw.toLowerCase() &&
      following.analyses.some(nominal);
    const noun = preposed ? following : next;
    const nounForms = preposed ? noun.analyses.filter(nominal) : nouns;
    if (!nounForms.length) continue;
    // Keep the noun's gender. Some nouns have several genders or lack singular/plural features.
    const genders = new Set(
      nounForms.map((item) => item.gender).filter(Boolean),
    );
    const gender = genders.size === 1 ? [...genders][0] : det.gender;
    if (
      gender &&
      gender !== 'i' &&
      det.gender &&
      gender !== det.gender &&
      articlePairs[token.word] &&
      !(vowel && ['le', 'la'].includes(token.word))
    )
      propose(
        token.start,
        token.end,
        token.word === 'cette' && vowel ? 'cet' : articlePairs[token.word]!,
        'Accordez le déterminant avec le nom.',
      );
    const agreement = { gender, number: det.number };
    if (!noun.analyses.some((item) => item.pos === 'v' && !participle(item)))
      inflect(
        noun,
        nounForms,
        (entry) => agrees(entry, agreement),
        'Accordez le nom avec son déterminant.',
        (entry) => agreementForm(entry, agreement),
      );
    if (
      preposed &&
      /^(?:nouveau|beau|vieux)$/u.test(next.word) &&
      /^[aàâäæeéèêëiîïoôöœuùûü]/u.test(noun.word) &&
      gender === 'm' &&
      det.number === 's'
    )
      propose(
        next.start,
        next.end,
        { nouveau: 'nouvel', beau: 'bel', vieux: 'vieil' }[next.word]!,
        'Employez la forme de l’adjectif qui précède une voyelle.',
      );
    const nounAt = preposed ? index + 2 : index + 1;
    const after = tokens[nounAt + 1];
    if (adjacent(noun, after) && after.raw === after.raw.toLowerCase()) {
      if (!after.analyses.some((item) => item.pos === 'v' && !participle(item)))
        inflect(
          after,
          after.analyses.filter(adjectival),
          (entry) => agrees(entry, agreement),
          'Accordez l’adjectif avec le nom.',
          (entry) => agreementForm(entry, agreement),
        );
      if (initial) {
        const verbAt =
          after.analyses.some(adjectival) && !être.test(after.word)
            ? nounAt + 2
            : nounAt + 1;
        const verb = tokens[verbAt];
        if (adjacent(tokens[verbAt - 1], verb)) {
          conjugate(verb, `3${det.number}`);
          predicate(verb, verbAt, agreement);
        }
      }
    }
    if (preposed)
      inflect(
        next,
        adjectives,
        (entry) => agrees(entry, agreement),
        'Accordez l’adjectif avec le nom.',
        (entry) => agreementForm(entry, agreement),
      );
  }
  for (const match of text.matchAll(/\p{L}[\p{L}\p{M}]*([?!;:])(?=\s|$)/gu)) {
    const start = match.index + match[0].length - 1;
    propose(
      start,
      start + 1,
      (match[1] === ':' ? '\u00a0' : '\u202f') + match[1],
      'Ajoutez une espace insécable avant ce signe.',
      'punctuation',
    );
  }
  return findings;
}
