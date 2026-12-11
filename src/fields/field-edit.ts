import type { FieldEdit, FieldSnapshot, SelectionBookmark } from './adapter';
import { isUtf16Range } from './utf16';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function sameSelection(
  a: SelectionBookmark | null,
  b: SelectionBookmark,
) {
  return a?.start === b.start && a.end === b.end && a.direction === b.direction;
}

export function isGraphemeRange(
  text: string,
  { start, end }: { start: number; end: number },
) {
  if (!isUtf16Range(text, { start, end })) return false;
  const segments = graphemes.segment(text);
  return (
    (start === text.length || segments.containing(start)?.index === start) &&
    (end === text.length || segments.containing(end)?.index === end)
  );
}

/** Compare against the live draft before planning either a forward or inverse edit. */
export function planFieldEdit(snapshot: FieldSnapshot, edit: FieldEdit) {
  const { start, end, original, replacement } = edit;
  const { text } = snapshot;
  if (
    snapshot.fieldId !== edit.fieldId ||
    snapshot.revision !== edit.revision ||
    !isGraphemeRange(text, edit) ||
    text.slice(start, end) !== original ||
    original === replacement ||
    intersectsProtectedSpan(snapshot, edit)
  )
    return;

  return {
    text: text.slice(0, start) + replacement + text.slice(end),
    caret: start + replacement.length,
  };
}

export function intersectsProtectedSpan(
  snapshot: FieldSnapshot,
  { start, end }: FieldEdit | { start: number; end: number },
): boolean {
  return snapshot.protectedSpans.some(
    (span) =>
      (start < span.end && span.start < end) ||
      (start === end && start >= span.start && start <= span.end) ||
      (span.start === span.end && start < span.start && span.start < end),
  );
}

export function inverseFieldEdit(
  edit: FieldEdit,
  after: FieldSnapshot,
): FieldEdit | undefined {
  const inverse = {
    fieldId: after.fieldId,
    revision: after.revision,
    start: edit.start,
    end: edit.start + edit.replacement.length,
    original: edit.replacement,
    replacement: edit.original,
  };
  if (edit.fieldId === after.fieldId && planFieldEdit(after, inverse))
    return inverse;
}
