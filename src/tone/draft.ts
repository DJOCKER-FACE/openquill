import type { FieldSnapshot } from '../fields/adapter';
import { toneDraftLimit } from '../providers/provider';

const words = new Intl.Segmenter('en', { granularity: 'word' });

export function readToneDraft({ text, protectedSpans }: FieldSnapshot) {
  const portions: string[] = [];
  let start = 0;
  for (const span of protectedSpans) {
    if (span.start > start) portions.push(text.slice(start, span.start));
    start = Math.max(start, span.end);
  }
  if (start < text.length) portions.push(text.slice(start));
  const draft = portions.join('\n').trim();
  if (draft.length > toneDraftLimit) return { kind: 'long' } as const;
  let count = 0;
  for (const word of words.segment(draft)) {
    if (word.isWordLike && /\p{L}/u.test(word.segment) && ++count === 8)
      return { kind: 'draft', text: draft } as const;
  }
  return { kind: 'short' } as const;
}
