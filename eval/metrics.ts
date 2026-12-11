import type { TextRange } from '../src/fields/adapter';
import type {
  SuggestionCandidate,
  SuggestionCategory,
} from '../src/suggestions/model';
import type { Edit, Gold } from './corpus';

export const correctnessCategories: readonly SuggestionCategory[] = [
  'spelling',
  'grammar',
  'punctuation',
];

export type Counts = { tp: number; fp: number; fn: number };

export function ratio(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : null;
}

export function scores({ tp, fp, fn }: Counts) {
  return {
    tp,
    fp,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    f05: ratio(5 * tp, 5 * tp + 4 * fp + fn),
  };
}

function applied(text: string, edit: Edit) {
  return text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
}

export function matchEdits(
  text: string,
  predictions: readonly Edit[],
  gold: Gold,
  lenient = false,
): Counts {
  const edges = predictions.map((prediction) =>
    gold.flatMap((group, index) =>
      group.some((edit) =>
        lenient
          ? applied(text, prediction) === applied(text, edit)
          : prediction.start === edit.start &&
            prediction.end === edit.end &&
            prediction.replacement === edit.replacement,
      )
        ? [index]
        : [],
    ),
  );
  const matched = new Map<number, number>();
  function assign(prediction: number, visited: Set<number>): boolean {
    for (const index of edges[prediction] ?? []) {
      if (visited.has(index)) continue;
      visited.add(index);
      const previous = matched.get(index);
      if (previous === undefined || assign(previous, visited)) {
        matched.set(index, prediction);
        return true;
      }
    }
    return false;
  }
  for (const index of predictions.keys()) assign(index, new Set());
  return {
    tp: matched.size,
    fp: predictions.length - matched.size,
    fn: gold.length - matched.size,
  };
}

export function totals(rows: readonly Counts[]) {
  return rows.reduce(
    (sum, row) => ({
      tp: sum.tp + row.tp,
      fp: sum.fp + row.fp,
      fn: sum.fn + row.fn,
    }),
    { tp: 0, fp: 0, fn: 0 },
  );
}

export function latency(samples: readonly number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (q: number) =>
    sorted[Math.ceil(q * sorted.length) - 1] ?? null;
  return { n: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
}

export type OffsetCounts = {
  candidates: number;
  identifiable: number;
  exact: number;
  ambiguous: number;
  unanchored: number;
};

export function candidateOffsets(
  text: string,
  candidates: readonly SuggestionCandidate[],
): OffsetCounts {
  const stats = {
    candidates: candidates.length,
    identifiable: 0,
    exact: 0,
    ambiguous: 0,
    unanchored: 0,
  };
  for (const item of candidates) {
    const matches: TextRange[] = [];
    for (let start = 0; start + item.original.length <= text.length; start++) {
      const end = start + item.original.length;
      if (!text.startsWith(item.original, start)) continue;
      if (
        item.leftContext
          ? !text.slice(0, start).endsWith(item.leftContext)
          : start !== 0
      )
        continue;
      if (
        item.rightContext
          ? !text.startsWith(item.rightContext, end)
          : end !== text.length
      )
        continue;
      matches.push({ start, end });
      if (matches.length > 1) break;
    }
    if (matches.length === 1) {
      stats.identifiable++;
      if (matches[0]?.start === item.start && matches[0].end === item.end)
        stats.exact++;
    } else if (matches.length) stats.ambiguous++;
    else stats.unanchored++;
  }
  return stats;
}

export function offsetSummary(rows: readonly OffsetCounts[]) {
  const sum: OffsetCounts = {
    candidates: 0,
    identifiable: 0,
    exact: 0,
    ambiguous: 0,
    unanchored: 0,
  };
  for (const row of rows)
    for (const key of Object.keys(sum) as (keyof OffsetCounts)[])
      sum[key] += row[key];
  return { ...sum, accuracy: ratio(sum.exact, sum.identifiable) };
}

export function bootstrapF05(
  rows: readonly Counts[],
  baseline?: readonly Counts[],
) {
  if (!rows.length || scores(totals(rows)).f05 === null) return null;
  const values: number[] = [];
  let state = 0x179ae3c1;
  for (let replicate = 0; replicate < 2000; replicate++) {
    const sample: Counts[] = [];
    const paired: Counts[] = [];
    for (let i = 0; i < rows.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const index = Math.floor((state / 2 ** 32) * rows.length);
      sample.push(rows[index]!);
      if (baseline) paired.push(baseline[index]!);
    }
    const score = scores(totals(sample)).f05;
    if (score === null) continue;
    if (baseline) {
      const comparison = scores(totals(paired)).f05;
      if (comparison !== null) values.push(score - comparison);
    } else values.push(score);
  }
  values.sort((a, b) => a - b);
  return {
    lower: values[Math.floor(0.025 * values.length)] ?? null,
    upper: values[Math.floor(0.975 * values.length)] ?? null,
  };
}
