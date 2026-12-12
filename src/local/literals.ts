import type { TextRange } from '../fields/adapter';

const patterns = [
  /`[^`\n]+`/gu,
  /\b(?:https?|ftp|file):\/\/\S+/giu,
  /\bwww\.\S+/giu,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu,
  /(?<![\w.])[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|app|ai|js|ts|tsx|jsx|json|css|html|md|py|rs|go|sh|yml|yaml|toml|txt|pdf|png|csv)\b(?:\/\S*)?/giu,
  /(?<!\S)(?:[~.]{0,2}\/|[A-Za-z]:\\)[^\s]+/gu,
  /(?<!\S)--?[a-z][\w-]*(?:=\S+)?/giu,
  /(?<![\w&])[@#][\p{L}\p{N}_-]+/gu,
  /\b[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+\b/gu,
  /\b\p{Ll}+(?:\p{Lu}\p{Ll}*)+\b/gu,
  /\{[^{}\n]*\}/gu,
];

/** Locate links, code, paths, handles and identifiers that a checker must leave alone. */
export function literalRanges(text: string): TextRange[] {
  return patterns.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
  );
}

export function overlapsAny(
  ranges: readonly TextRange[],
  { start, end }: TextRange,
) {
  return ranges.some(
    (range) =>
      (start < range.end && range.start < end) ||
      (start === end && range.start < start && start < range.end),
  );
}
