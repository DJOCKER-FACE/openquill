import type { Mode } from './config';
import type { Item } from './corpus';
import type { runModel, scoreInline } from './engine';
import {
  bootstrapF05,
  latency,
  offsetSummary,
  ratio,
  scores,
  totals,
} from './metrics';

type ModelRun = Awaited<ReturnType<typeof runModel>>;
export type InlineResult = ReturnType<typeof scoreInline>;
export type Result = {
  item: Item;
  inline?: InlineResult;
  localMs?: number;
  languageToolMs?: number;
  /** How many sentences the on-device model would pass on to a connected model. */
  uncertain?: number;
  model?: ModelRun;
};

function coverage(rows: readonly Result[]) {
  const inline = rows.flatMap((row) => row.inline ?? []);
  const clean = rows.filter(({ item }) => item.kind === 'clean').length;
  const flagged = inline.filter((item) => item.cleanFlagged).length;
  return {
    items: rows.length,
    correctness: scores(totals(inline.map((item) => item.correctness))),
    lenient: scores(totals(inline.map((item) => item.lenient))),
    contextual: scores(totals(inline.map((item) => item.contextual))),
    clean: { items: clean, flagged, rate: ratio(flagged, clean) },
  };
}

function strata(
  rows: readonly Result[],
  key: 'category' | 'surface' | 'dialect',
) {
  const groups = Map.groupBy(rows, ({ item }) => item[key]);
  return Object.fromEntries(
    [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, group]) => [value, coverage(group)]),
  );
}

export function summarize(
  mode: Mode,
  rows: readonly Result[],
  baseline?: readonly Result[],
) {
  const inlineRows = rows.filter(({ inline }) => inline);
  const inline = inlineRows.flatMap((row) => row.inline ?? []);
  const modelRows = rows.flatMap((row) => row.model ?? []);
  const rewriteRows = rows.filter(({ item }) => item.kind === 'rewrite');
  const raw = offsetSummary(modelRows.flatMap((row) => row.rawOffsets));
  const grounded = offsetSummary(
    modelRows.flatMap((row) => row.repairedOffsets),
  );
  const invalid = modelRows.reduce((n, row) => n + row.invalid, 0);
  const attempts = modelRows.reduce((n, row) => n + row.attempts, 0);
  const failures = modelRows.flatMap((row) => row.error ?? []);
  const milliseconds = (kind: 'inline' | 'rewrite', live: boolean) =>
    rows.flatMap(({ item, model }) => {
      if (!model?.usage || (item.kind === 'rewrite') !== (kind === 'rewrite'))
        return [];
      const exchanges = live
        ? model.usage.live.exchanges
        : model.usage.replay.exchanges;
      if (!exchanges || (!live && model.usage.live.exchanges)) return [];
      return [model.ms];
    });
  const local = rows.flatMap((row) => row.localMs ?? []);
  const server = rows.flatMap((row) => row.languageToolMs ?? []);
  const scoresByItem = inline.map((row) => row.correctness);
  return {
    mode,
    ...coverage(inlineRows),
    uncertainItems:
      mode === 'on-device'
        ? inlineRows.filter((row) => row.uncertain).length
        : undefined,
    f05Interval: bootstrapF05(scoresByItem),
    f05DeltaFromHarper: baseline
      ? bootstrapF05(
          scoresByItem,
          baseline.flatMap(({ inline }) =>
            inline ? [inline.correctness] : [],
          ),
        )
      : undefined,
    strata: {
      category: strata(inlineRows, 'category'),
      dialect: strata(inlineRows, 'dialect'),
      surface: strata(inlineRows, 'surface'),
    },
    rewrites: {
      items: rewriteRows.length,
      attempted: rewriteRows.filter((row) => row.model).length,
      usable: rewriteRows.filter((row) => row.model?.rewrite?.usable).length,
      unchanged: rewriteRows.filter(
        (row) => row.model?.rewrite && !row.model.rewrite.usable,
      ).length,
      perAction: Object.fromEntries(
        [...Map.groupBy(rewriteRows, ({ item }) => item.category)].map(
          ([action, group]) => [
            action,
            {
              items: group.length,
              usable: group.filter((row) => row.model?.rewrite?.usable).length,
            },
          ],
        ),
      ),
    },
    offsets: {
      raw,
      grounded,
      displayed: offsetSummary(inline.flatMap((row) => row.displayed)),
      retained: ratio(grounded.candidates, raw.candidates),
      dropped: raw.candidates - grounded.candidates,
    },
    invalid: { responses: invalid, attempts, rate: ratio(invalid, attempts) },
    failures: Object.fromEntries(
      [...Map.groupBy(failures, (item) => item)].map(([error, group]) => [
        error,
        group.length,
      ]),
    ),
    latency: {
      local: { coldMs: local[0] ?? null, warm: latency(local.slice(1)) },
      languageTool: server.length
        ? { firstMs: server[0]!, warm: latency(server.slice(1)) }
        : undefined,
      live: latency(milliseconds('inline', true)),
      replay: latency(milliseconds('inline', false)),
      rewriteLive: latency(milliseconds('rewrite', true)),
      rewriteReplay: latency(milliseconds('rewrite', false)),
    },
    usage: {
      live: usageTotals(modelRows, 'live'),
      replay: usageTotals(modelRows, 'replay'),
      returnedModels: [
        ...new Set(modelRows.flatMap((row) => row.usage.returnedModels)),
      ].sort(),
    },
    cases: rows.map(({ item, inline, localMs, languageToolMs, model }) => ({
      id: item.id,
      kind: item.kind,
      category: item.category,
      dialect: item.dialect,
      surface: item.surface,
      exact: inline?.correctness,
      lenient: inline?.lenient,
      contextual: inline?.contextual,
      cleanFlagged: inline?.cleanFlagged,
      localMs,
      languageToolMs,
      modelMs: model?.ms,
      errors: model?.errors,
      rewriteUsable:
        model?.rewrite?.usable ?? (item.rewrite && model ? false : undefined),
    })),
  };
}

function usageTotals(rows: readonly ModelRun[], source: 'live' | 'replay') {
  return rows
    .map((row) => row.usage[source])
    .reduce(
      (sum, row) => ({
        exchanges: sum.exchanges + row.exchanges,
        usageReported: sum.usageReported + row.usageReported,
        input: sum.input + row.input,
        output: sum.output + row.output,
      }),
      { exchanges: 0, usageReported: 0, input: 0, output: 0 },
    );
}

export type Summary = ReturnType<typeof summarize>;
type Report = {
  configuration: {
    split: string;
    dataset: string;
    sha256: string;
    commit: string;
    dirty: boolean | null;
    runtime: string;
    harper: string;
    apiFormat?: string;
    model?: string;
    format?: string;
    checkPrompt: number;
    checkSchema: number;
    rewritePrompt: number;
  };
  runs: {
    round: number;
    summaries: Summary[];
    transport?: ReturnType<typeof latency>;
    multilingual?: { language: string; matched: boolean }[];
  }[];
};

const percent = (n: number | null) =>
  n === null ? '—' : (n * 100).toFixed(1) + '%';
const ms = (n: number | null) => (n === null ? '—' : String(Math.round(n)));
const p50p95 = (value: ReturnType<typeof latency>) =>
  `${ms(value.p50Ms)} / ${ms(value.p95Ms)}`;

export function markdown({ configuration, runs }: Report) {
  const rows = runs.flatMap(({ round, summaries }) =>
    summaries.map((summary) => ({ round, ...summary })),
  );
  const lines = [
    '# OpenQuill quality benchmark',
    '',
    ...Object.entries(configuration)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => `- ${key} · ${String(value)}`),
    '',
    '| Round | Mode | TP/FP/FN | Precision | Recall | F0.5 | Lenient F0.5 | Clean flags | Uncached p50/p95 (ms) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      ({ round, mode, correctness, lenient, clean, latency }) =>
        `| ${round} | ${mode} | ${correctness.tp}/${correctness.fp}/${correctness.fn} | ${percent(correctness.precision)} | ${percent(correctness.recall)} | ${percent(correctness.f05)} | ${percent(lenient.f05)} | ${clean.flagged}/${clean.items} (${percent(clean.rate)}) | ${p50p95(latency.languageTool?.warm ?? (mode === 'harper-only' || mode === 'on-device' ? latency.local.warm : latency.live))} |`,
    ),
    '',
    ...runs.flatMap(({ round, transport, multilingual }) =>
      transport
        ? [
            `Round ${round} loopback language catalog p50/p95 (ms) · ${transport.p50Ms?.toFixed(2)} / ${transport.p95Ms?.toFixed(2)} (${transport.n} samples)`,
            ...(multilingual ?? []).map(
              ({ language, matched }) =>
                `- ${language} · ${matched ? 'expected top correction' : 'expected correction absent'}`,
            ),
            '',
          ]
        : [],
    ),
    '| Round | Mode | Raw offsets | Grounded offsets | Displayed offsets | Invalid replies | Failed items |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      ({ round, mode, offsets, invalid, failures }) =>
        `| ${round} | ${mode} | ${offsets.raw.exact}/${offsets.raw.identifiable} | ${offsets.grounded.exact}/${offsets.grounded.identifiable} | ${offsets.displayed.exact}/${offsets.displayed.identifiable} | ${invalid.responses}/${invalid.attempts} | ${Object.values(failures).reduce((a, b) => a + b, 0)} |`,
    ),
    '',
    '| Round | Mode | Contextual matches/offered | Usable rewrites | Live input/output tokens | Cached input/output tokens | Rewrite p50/p95 (ms) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      ({ round, mode, contextual, rewrites, usage, latency }) =>
        `| ${round} | ${mode} | ${contextual.tp}/${contextual.tp + contextual.fp} | ${rewrites.usable}/${rewrites.items} | ${usage.live.input}/${usage.live.output} | ${usage.replay.input}/${usage.replay.output} | ${p50p95(latency.rewriteLive)} |`,
    ),
    '',
    'Model-only and hybrid share one set of provider requests per round. Latency excludes browser debounce, IPC and paint.',
    'Contextual scores use reference edits. Usable rewrites passed transport and guarded edit checks. Human rubric scores are pending.',
    'The companion JSON records coverage, per-category metrics, intervals, and replay timings.',
    '',
  ];
  return lines.join('\n');
}
