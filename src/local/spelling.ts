const vowels = /[aeiouy]/u;

/** Words that are not in the dictionary but are normal in everyday writing. */
const familiar = new Set(
  'ok thx thanx pls plz lol btw imo imho tbh idk fyi asap omg brb afaik signup login logout config repo admin app dev dm eta rsvp wifi async backend frontend changelog webhook onboarding'.split(
    ' ',
  ),
);

const shortIs = /^(?:that|what|who|where|there|here|how|he|she|it)'s$/iu;

/** Estimate how likely a typo is: dropped, doubled and swapped letters are the common slips. */
export function typoCost(typed: string, word: string) {
  const a = typed.toLowerCase();
  const b = word.toLowerCase();
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const [x, y] = [a[i - 1]!, b[j - 1]!];
      const omitted = y === b[j - 2] ? 0.7 : y === "'" ? 0.3 : 0.95;
      const extra = x === a[i - 2] ? 0.7 : 1;
      const swapped = vowels.test(x) && vowels.test(y) ? 1 : 1.7;
      let cost = Math.min(
        row[j - 1]! + omitted,
        rows[i - 1]![j]! + extra,
        rows[i - 1]![j - 1]! + (x === y ? 0 : swapped),
      );
      if (i > 1 && j > 1 && x === b[j - 2] && y === a[i - 2])
        cost = Math.min(cost, rows[i - 2]![j - 2]! + 0.8);
      row.push(cost);
    }
    rows.push(row);
  }
  // Writers rarely miss the first letter, except by swapping it with the second.
  const start = a[0] === b[0] ? 0 : a[0] === b[1] && a[1] === b[0] ? 0.1 : 0.5;
  return rows[a.length]![b.length]! + start;
}

/** Undo the slips the dictionary lookup often misses. Not every result is a word. */
export function commonSlips(typed: string): string[] {
  const slips: string[] = [];
  for (let i = 1; i < typed.length; i++) {
    const [before, a, b, after] = [
      typed.slice(0, i - 1),
      typed[i - 1]!,
      typed[i]!,
      typed.slice(i + 1),
    ];
    if (a === b) slips.push(before + b + after);
    else slips.push(before + b + a + after, before + a + a + b + after);
  }
  if (/nt$/iu.test(typed))
    slips.push(typed.slice(0, -1) + "'" + typed.slice(-1));
  return slips;
}

/** Shortened forms of "I am" and "I have" typed without the apostrophe. */
export const contractions: Partial<Record<string, string>> = {
  im: "I'm",
  ive: "I've",
};

/** Pick the most plausible spelling, or nothing when every option is a guess. */
export function chooseSpelling(original: string, options: readonly string[]) {
  if (
    familiar.has(original.toLowerCase()) ||
    /^\p{Lu}[\p{Lu}\p{N}]+s?$/u.test(original)
  )
    return;
  const ranked = options
    .filter(
      (option) =>
        original.includes("'") || !/'s$/u.test(option) || shortIs.test(option),
    )
    .map((option) => ({ option, cost: typoCost(original, option) }))
    .sort((a, b) => a.cost - b.cost);
  const best = ranked[0];
  if (best && best.cost <= (original.length <= 4 ? 1.2 : 2.6))
    return best.option;
}
