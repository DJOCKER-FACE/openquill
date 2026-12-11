import { planFieldEdit } from '../fields/field-edit';
import type { CheckResult, SuggestionCandidate } from '../suggestions/model';
import type { CheckInput } from './provider';

const repairDistance = 80;

export function groundCheck(
  input: CheckInput,
  result: CheckResult,
): CheckResult {
  const { text } = input;
  const snapshot = {
    text,
    fieldId: '',
    revision: 0,
    segments: [],
    protectedSpans: [],
    selection: null,
  };
  const found = new Map<string, SuggestionCandidate>();
  for (const item of result.suggestions) {
    const { original, replacement, leftContext, rightContext } = item;
    if (original === replacement || !input.categories.includes(item.category))
      continue;
    function anchored(start: number) {
      const end = start + original.length;
      if (
        start < 0 ||
        end > text.length ||
        (leftContext
          ? !text.slice(0, start).endsWith(leftContext)
          : start !== 0) ||
        (rightContext
          ? !text.startsWith(rightContext, end)
          : end !== text.length)
      )
        return false;
      return text.startsWith(original, start);
    }
    let start = item.start;
    const exact = item.end === start + original.length && anchored(start);
    if (!exact || !original) {
      const from = original ? Math.max(0, start - repairDistance) : 0;
      const to = original
        ? Math.min(text.length - original.length, start + repairDistance)
        : text.length;
      let match = -1;
      for (let offset = from; offset <= to; offset++) {
        if (!anchored(offset)) continue;
        if (match !== -1) {
          match = -1;
          break;
        }
        match = offset;
      }
      if (match < 0 || Math.abs(match - start) > repairDistance) continue;
      start = match;
    }
    const end = start + original.length;
    if (
      !planFieldEdit(snapshot, {
        ...item,
        start,
        end,
        fieldId: '',
        revision: 0,
      })
    )
      continue;
    const key = JSON.stringify([start, end, replacement]);
    if (!found.has(key)) found.set(key, { ...item, start, end });
  }
  return { suggestions: [...found.values()] };
}
