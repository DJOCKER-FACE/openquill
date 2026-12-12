import type { FieldEdit, FieldSnapshot } from '../fields/adapter';
import { planFieldEdit } from '../fields/field-edit';
import { suggestionCategories, type SuggestionCandidate } from './model';

export type ReviewTarget = Pick<FieldSnapshot, 'fieldId' | 'revision'>;
export type ReviewCandidate = SuggestionCandidate & {
  fingerprint?: string;
  providerToken?: string;
  alternatives?: ReviewCandidate[];
};

export function sameTarget(
  target: ReviewTarget,
  snapshot: ReviewTarget,
): boolean {
  return (
    target.fieldId === snapshot.fieldId && target.revision === snapshot.revision
  );
}

export function selectCandidates(
  snapshot: FieldSnapshot,
  candidates: readonly ReviewCandidate[],
) {
  const result: ReviewCandidate[] = [];
  for (const candidate of candidates) {
    const { start, end } = candidate;
    if (
      !suggestionCategories.includes(candidate.category) ||
      !planFieldEdit(snapshot, {
        ...candidate,
        fieldId: snapshot.fieldId,
        revision: snapshot.revision,
      })
    )
      continue;
    const conflict = result.find(
      (other) =>
        start <= other.end &&
        other.start <= end &&
        ((start < other.end && other.start < end) ||
          start === end ||
          other.start === other.end),
    );
    if (conflict) {
      if (
        start === conflict.start &&
        end === conflict.end &&
        candidate.replacement !== conflict.replacement &&
        !conflict.alternatives?.some(
          (other) => other.replacement === candidate.replacement,
        )
      ) {
        (conflict.alternatives ??= []).push(candidate);
      }
      continue;
    }
    if (result.length >= 96) continue;
    result.push({ ...candidate });
  }
  return result.sort((a, b) => a.start - b.start);
}

export function mergeReview(
  snapshot: FieldSnapshot,
  local: readonly ReviewCandidate[],
  contextual: readonly ReviewCandidate[],
) {
  const priority = (item: ReviewCandidate) =>
    ['spelling', 'grammar', 'punctuation'].includes(item.category) ? 0 : 1;
  const order = (items: readonly ReviewCandidate[]) =>
    [...items].sort((a, b) => a.end - a.start - (b.end - b.start));
  return selectCandidates(
    snapshot,
    [...order(local), ...order(contextual)].sort(
      (a, b) => priority(a) - priority(b),
    ),
  );
}

type TextChange = Pick<FieldEdit, 'start' | 'end' | 'original' | 'replacement'>;

/** The single edit that turns one version of the draft into the next. */
export function textChange(before: string, after: string): TextChange {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let tail = 0;
  while (
    tail < limit - start &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  return {
    start,
    end: before.length - tail,
    original: before.slice(start, before.length - tail),
    replacement: after.slice(start, after.length - tail),
  };
}

/** Carry suggestions along while the writer types elsewhere, dropping any whose word changed. */
export function followCandidates<T extends SuggestionCandidate>(
  candidates: readonly T[],
  change: TextChange,
  after: string,
): T[] {
  const joined = (offset: number) =>
    /[\p{L}\p{N}'’]$/u.test(after.slice(0, offset)) &&
    /^[\p{L}\p{N}'’]/u.test(after.slice(offset));
  return shiftCandidates(candidates, change, { text: after }).filter(
    ({ start, end }) => start === end || (!joined(start) && !joined(end)),
  );
}

export function shiftCandidates<T extends SuggestionCandidate>(
  candidates: readonly T[],
  edit: TextChange,
  after: Pick<FieldSnapshot, 'text'>,
): T[] {
  const delta = edit.replacement.length - edit.original.length;
  return candidates.flatMap((candidate) => {
    if (candidate.start < edit.end && edit.start < candidate.end) return [];
    if (candidate.start === edit.start && candidate.end === edit.end) return [];
    const shift = candidate.start >= edit.end ? delta : 0;
    const start = candidate.start + shift;
    const end = candidate.end + shift;
    return [
      {
        ...candidate,
        start,
        end,
        leftContext: after.text.slice(Math.max(0, start - 24), start),
        rightContext: after.text.slice(end, end + 24),
      },
    ];
  });
}
