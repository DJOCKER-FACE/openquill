import type { FieldSnapshot, TextRange } from '../fields/adapter';

const chunkLimit = 1200;
const contextLimit = 200;
const graphemes = new Intl.Segmenter();
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

export type ContextChunk = TextRange & {
  text: string;
  before: string;
  after: string;
  leftBoundary: boolean;
  rightBoundary: boolean;
};

export function contextualChunks({
  text,
  protectedSpans,
}: FieldSnapshot): ContextChunk[] {
  const chunks: ContextChunk[] = [];
  const segments = graphemes.segment(text);
  const floor = (offset: number) =>
    segments.containing(offset)?.index ?? offset;
  function ceil(offset: number) {
    const part = segments.containing(offset);
    return part && part.index !== offset
      ? part.index + part.segment.length
      : offset;
  }
  function eligible(from: number, to: number) {
    const left = ceil(from);
    const right = floor(to);
    const area = text.slice(left, right);
    const breaks = /\r\n|[\r\n\u2028\u2029]/gu;
    function paragraph(start: number, end: number) {
      while (start < end) {
        let boundary = end;
        if (end - start > chunkLimit) {
          const limit = start + chunkLimit;
          // Inspect past the limit so a truncated sentence does not count as complete.
          const slice = text.slice(start, Math.min(end, limit + 64));
          let sentenceEnd = 0;
          for (const part of sentences.segment(slice)) {
            const offset = part.index + part.segment.length;
            if (offset > chunkLimit) break;
            sentenceEnd = offset;
          }
          boundary = floor(sentenceEnd ? start + sentenceEnd : limit);
          if (boundary <= start) {
            start = ceil(limit);
            continue;
          }
        }
        const target = text.slice(start, boundary);
        if (target.trim()) {
          const before = ceil(Math.max(left, start - contextLimit));
          const after = floor(Math.min(right, boundary + contextLimit));
          chunks.push({
            start,
            end: boundary,
            text: target,
            before: text.slice(before, start),
            after: text.slice(boundary, after),
            leftBoundary: before === left,
            rightBoundary: after === right,
          });
        }
        start = boundary;
      }
    }
    let start = left;
    for (const match of area.matchAll(breaks)) {
      const end = left + match.index;
      paragraph(start, end);
      start = end + match[0].length;
    }
    paragraph(start, right);
  }
  let from = 0;
  for (const span of protectedSpans) {
    eligible(from, span.start);
    from = Math.max(from, span.end);
  }
  eligible(from, text.length);
  return chunks;
}

/** Turn single sentences into chunks that carry the text around them as context. */
export function sentenceChunks(
  snapshot: FieldSnapshot,
  ranges: readonly TextRange[],
): ContextChunk[] {
  const { text } = snapshot;
  const segments = graphemes.segment(text);
  const floor = (offset: number) =>
    segments.containing(offset)?.index ?? offset;
  const paragraphs = contextualChunks(snapshot);
  return ranges.flatMap(({ start, end }) => {
    const home = paragraphs.find(
      (chunk) => chunk.start <= start && end <= chunk.end,
    );
    if (!home) return [];
    const before = floor(Math.max(home.start, start - contextLimit));
    const after = floor(Math.min(home.end, end + contextLimit));
    return [
      {
        start,
        end,
        text: text.slice(start, end),
        // Rounding down to a whole character can step just past the limit.
        before: text.slice(before, start).slice(-contextLimit),
        after: text.slice(end, after),
        leftBoundary: before === home.start,
        rightBoundary: after === home.end,
      },
    ];
  });
}

export function editedOffset(before: string, after: string, fallback: number) {
  const limit = Math.min(before.length, after.length);
  let offset = 0;
  while (offset < limit && before[offset] === after[offset]) offset++;
  return offset === limit && before.length === after.length ? fallback : offset;
}

export function chunkPriority(
  chunks: readonly ContextChunk[],
  anchor: number,
  visible: (range: TextRange) => boolean,
  caret = anchor,
) {
  const distance = ({ start, end }: TextRange, offset: number) =>
    Math.max(start - offset, offset - end, 0);
  const ranked = [...chunks].sort(
    (a, b) => distance(a, anchor) - distance(b, anchor),
  );
  const neighbors = new Set(ranked.slice(0, 24));
  if (caret !== anchor) {
    for (const chunk of [...ranked]
      .sort((a, b) => distance(a, caret) - distance(b, caret))
      .slice(0, 24)) {
      neighbors.add(chunk);
    }
  }
  return [...neighbors]
    .map((chunk) => ({ chunk, visible: visible(chunk) }))
    .sort(
      (a, b) =>
        Number(b.visible) - Number(a.visible) ||
        distance(a.chunk, anchor) - distance(b.chunk, anchor),
    )
    .slice(0, 8)
    .map(({ chunk }) => chunk);
}
