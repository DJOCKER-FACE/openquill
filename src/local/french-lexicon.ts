export type Analysis = {
  form: string;
  lemma: string;
  pos: string;
  gender: string;
  number: string;
  verbs: string;
  frequency: number;
};

export const unaccent = (word: string) =>
  word.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('œ', 'oe');

export function frenchLexicon(source: string) {
  const words = new Map<string, Analysis[]>();
  const lemmas = new Map<string, Analysis[]>();
  const accents = new Map<string, Set<string>>();
  function add(map: Map<string, Analysis[]>, key: string, item: Analysis) {
    const known = map.get(key);
    if (known) known.push(item);
    else map.set(key, [item]);
  }
  for (const line of source.split('\n')) {
    const [form, lemma, pos, gender, number, verbs, frequency] =
      line.split('\t');
    if (!form || !lemma || !pos) continue;
    const item = {
      form,
      lemma,
      pos,
      gender: gender ?? '',
      number: number ?? '',
      verbs: verbs ?? '',
      frequency: Number(frequency) || 0,
    };
    add(words, form, item);
    if (pos !== '-') add(lemmas, `${pos}:${lemma}`, item);
    const plain = unaccent(form);
    if (plain !== form) {
      const alternatives = accents.get(plain) ?? new Set<string>();
      alternatives.add(form);
      accents.set(plain, alternatives);
    }
  }
  return {
    word: (form: string) =>
      words.get(form) ?? words.get(form.replaceAll('œ', 'oe')) ?? [],
    forms: ({ pos, lemma }: Analysis) => lemmas.get(`${pos}:${lemma}`) ?? [],
    accents: (word: string) => accents.get(unaccent(word)) ?? [],
    frequency: (word: string) =>
      Math.max(0, ...(words.get(word) ?? []).map((item) => item.frequency)),
  };
}

export type FrenchLexicon = ReturnType<typeof frenchLexicon>;
