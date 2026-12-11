import type { FieldSnapshot, TextRange } from '../fields/adapter';
import { localChunkLimit } from './messages';

const graphemes = new Intl.Segmenter();

/** Select nearby paragraphs and split at ownership boundaries before sending text to Harper. */
export function nearbyLocalChunks(
  snapshot: FieldSnapshot,
  anchor: number,
): TextRange[] {
  const { text, protectedSpans } = snapshot;
  const windowStart = Math.max(0, anchor - 8 * localChunkLimit);
  const windowEnd = Math.min(text.length, anchor + 8 * localChunkLimit);
  const segments = graphemes.segment(text);
  const floor = (offset: number) =>
    segments.containing(offset)?.index ?? offset;
  const chunks: TextRange[] = [];
  function addRange(start: number, end: number) {
    while (start < end) {
      const limit = Math.min(start + localChunkLimit, end);
      const line = text.indexOf('\n', start);
      let boundary = line >= start && line < limit ? line : limit;
      if (boundary === limit && limit < end) {
        const sentence = text.slice(start, limit).search(/[.!?]\s+\S[^.!?]*$/u);
        if (sentence > localChunkLimit / 2) boundary = start + sentence + 1;
        else boundary = floor(limit);
      }
      if (boundary > start && text.slice(start, boundary).trim())
        chunks.push({ start, end: boundary });
      if (boundary === line) start = boundary + 1;
      else if (boundary === start)
        start = limit + (segments.containing(limit)?.segment.length ?? 1);
      else start = boundary;
    }
  }
  let start = floor(windowStart);
  const end = floor(windowEnd);
  for (const span of protectedSpans) {
    if (span.end < start) continue;
    if (span.start > end) break;
    addRange(start, span.start);
    start = Math.max(start, span.end);
  }
  addRange(start, end);
  const distance = (range: TextRange) =>
    Math.max(range.start - anchor, anchor - range.end, 0);
  return chunks.sort((a, b) => distance(a) - distance(b)).slice(0, 8);
}
