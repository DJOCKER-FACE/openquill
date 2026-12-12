export type TokenizerData = {
  vocabulary: Record<string, number>;
  /** Merge rules in priority order, as `left right`. */
  merges: string[];
};

const pattern =
  /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+/gu;
const cacheLimit = 4096;
const encoder = new TextEncoder();

/** The printable stand-in for each byte used by GPT-2 style vocabularies. */
function byteAlphabet() {
  const alphabet: string[] = [];
  let spare = 256;
  for (let byte = 0; byte < 256; byte++) {
    const printable =
      (byte >= 33 && byte <= 126) ||
      (byte >= 161 && byte <= 172) ||
      byte >= 174;
    alphabet.push(String.fromCharCode(printable ? byte : spare++));
  }
  return alphabet;
}

/** Byte-pair encoder that remembers recent words, since drafts repeat most of them. */
export function createBytePairEncoder({ vocabulary, merges }: TokenizerData) {
  const ids = new Map(Object.entries(vocabulary));
  const ranks = new Map(merges.map((merge, rank) => [merge, rank]));
  const alphabet = byteAlphabet();
  const unknown = ids.get('<unk>') ?? 3;
  const cache = new Map<string, number[]>();

  function merge(symbols: string[]) {
    while (symbols.length > 1) {
      let best = Infinity;
      let at = -1;
      for (let index = 0; index < symbols.length - 1; index++) {
        const rank = ranks.get(`${symbols[index]} ${symbols[index + 1]}`);
        if (rank !== undefined && rank < best) {
          best = rank;
          at = index;
        }
      }
      if (at < 0) break;
      symbols.splice(at, 2, symbols[at]! + symbols[at + 1]!);
    }
    return symbols;
  }

  return (word: string): number[] => {
    const known = cache.get(word);
    if (known) return known;
    const result: number[] = [];
    for (const [part] of ` ${word}`.matchAll(pattern)) {
      const symbols = Array.from(
        encoder.encode(part),
        (byte) => alphabet[byte]!,
      );
      for (const symbol of merge(symbols))
        result.push(ids.get(symbol) ?? unknown);
    }
    if (cache.size >= cacheLimit) cache.clear();
    cache.set(word, result);
    return result;
  };
}
