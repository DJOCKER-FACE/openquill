import { describe, expect, it } from 'bun:test';
import type { FieldEdit, FieldSnapshot } from '../../src/fields/adapter';
import { inverseFieldEdit, planFieldEdit } from '../../src/fields/field-edit';
import type { SuggestionCandidate } from '../../src/suggestions/model';
import { shiftCandidates } from '../../src/suggestions/review';

const draft: FieldSnapshot = {
  fieldId: 'draft',
  revision: 2,
  text: 'A🙂e\u0301 teh line',
  segments: [],
  protectedSpans: [],
  selection: null,
};
const edit: FieldEdit = {
  fieldId: draft.fieldId,
  revision: draft.revision,
  start: 6,
  end: 9,
  original: 'teh',
  replacement: 'another',
};

describe('guarded field edits', () => {
  it('computes the exact new text and UTF-16 caret', () => {
    expect(planFieldEdit(draft, edit)).toEqual({
      text: 'A🙂e\u0301 another line',
      caret: 13,
    });
  });

  it.each<Partial<FieldEdit>>([
    { fieldId: 'other' },
    { revision: 1 },
    { original: 'the' },
    { replacement: 'teh' },
    { start: 2, end: 2, original: '' },
    { start: 3, end: 4, original: 'e' },
  ])('rejects invalid compare-and-apply %#', (patch) => {
    expect(planFieldEdit(draft, { ...edit, ...patch })).toBeUndefined();
  });

  it('binds the inverse to the exact applied revision and replacement', () => {
    const after = { ...draft, revision: 3, text: 'A🙂e\u0301 another line' };
    const inverse = inverseFieldEdit(edit, after)!;
    expect(planFieldEdit(after, inverse)?.text).toBe(draft.text);
    expect(planFieldEdit({ ...after, revision: 4 }, inverse)).toBeUndefined();
    expect(
      planFieldEdit({ ...after, text: 'A🙂e\u0301 a writer line' }, inverse),
    ).toBeUndefined();
    expect(
      inverseFieldEdit(edit, { ...after, fieldId: 'other' }),
    ).toBeUndefined();
  });

  it('shifts unaffected suggestions and refreshes their context', () => {
    const candidate: SuggestionCandidate = {
      start: 10,
      end: 14,
      original: 'line',
      replacement: 'sentence',
      category: 'clarity',
      reason: 'Use a more precise noun.',
      leftContext: '',
      rightContext: '',
    };
    const after = { ...draft, text: 'A🙂e\u0301 another line' };
    expect(
      shiftCandidates([candidate, { ...candidate, ...edit }], edit, after),
    ).toEqual([
      { ...candidate, start: 14, end: 18, leftContext: 'A🙂e\u0301 another ' },
    ]);
  });
});
