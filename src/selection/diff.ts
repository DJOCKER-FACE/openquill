const graphemes = new Intl.Segmenter();

export function selectionDiff(original: string, replacement: string) {
  const parts = (text: string) =>
    Array.from(graphemes.segment(text), ({ segment }) => segment);
  const before = parts(original);
  const after = parts(replacement);
  const limit = Math.min(before.length, after.length);
  let head = 0;
  while (head < limit && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < limit - head &&
    before[before.length - tail - 1] === after[after.length - tail - 1]
  )
    tail++;
  return {
    prefix: before.slice(0, head).join(''),
    removed: before.slice(head, before.length - tail).join(''),
    added: after.slice(head, after.length - tail).join(''),
    suffix: before.slice(before.length - tail).join(''),
  };
}
