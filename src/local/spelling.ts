const vowels = /[aeiouy]/u;

/** Words that are not in the dictionary but are normal in everyday writing. */
const familiar = new Set(
  'ok thx thanx pls plz lol btw imo imho tbh idk fyi asap omg brb afaik signup login logout config repo admin app dev dm eta rsvp wifi async backend frontend changelog webhook onboarding'.split(
    ' ',
  ),
);

/** Estimate how likely a typo is: dropped, doubled and swapped letters are the common slips. */
function typoCost(typed: string, word: string) {
  const a = typed.toLowerCase();
  const b = word.toLowerCase();
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const [x, y] = [a[i - 1]!, b[j - 1]!];
      const omitted = y === b[j - 2] ? 0.7 : y === "'" ? 1.5 : 0.95;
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
  return rows[a.length]![b.length]! + (a[0] === b[0] ? 0 : 0.5);
}

/** Pick the most plausible spelling, or nothing when every option is a guess. */
export function chooseSpelling(original: string, options: readonly string[]) {
  if (
    familiar.has(original.toLowerCase()) ||
    /^\p{Lu}[\p{Lu}\p{N}]+s?$/u.test(original)
  )
    return;
  const ranked = options
    .filter((option) => original.includes("'") || !/'s$/u.test(option))
    .map((option) => ({ option, cost: typoCost(original, option) }))
    .sort((a, b) => a.cost - b.cost);
  const best = ranked[0];
  if (best && best.cost <= (original.length <= 4 ? 1.2 : 2.6))
    return best.option;
}
