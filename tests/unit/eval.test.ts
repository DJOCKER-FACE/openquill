import { describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { providerSettings } from '../../eval/config';
import { loadCorpus } from '../../eval/corpus';
import {
  bootstrapF05,
  candidateOffsets,
  latency,
  matchEdits,
  scores,
} from '../../eval/metrics';
import type { SuggestionCandidate } from '../../src/suggestions/model';

describe('quality benchmark metrics', () => {
  it('gives one match to a gold group with equivalent deletions', () => {
    const text = 'I saw the the van.';
    const left = { start: 5, end: 9, replacement: '' };
    const right = { start: 9, end: 13, replacement: '' };
    expect(matchEdits(text, [left, right], [[left, right]])).toEqual({
      tp: 1,
      fp: 1,
      fn: 0,
    });
  });

  it('finds a maximum matching when an edit matches multiple groups', () => {
    const first = { start: 0, end: 1, replacement: 'A' };
    const second = { start: 1, end: 2, replacement: 'B' };
    expect(
      matchEdits('ab', [first, second], [[first, second], [first]]),
    ).toEqual({
      tp: 2,
      fp: 0,
      fn: 0,
    });
  });

  it('awards lenient matches only for identical final text', () => {
    const text = '📮 The seals is red.';
    const gold = [[{ start: 13, end: 15, replacement: 'are' }]];
    const padded = { start: 12, end: 16, replacement: ' are ' };
    const unequal = { ...padded, replacement: ' are still ' };
    expect(matchEdits(text, [padded], gold)).toEqual({ tp: 0, fp: 1, fn: 1 });
    expect(matchEdits(text, [padded, unequal], gold, true)).toEqual({
      tp: 1,
      fp: 1,
      fn: 0,
    });
  });

  it('tracks UTF-16 offset accuracy from literal anchors independently of the offsets', () => {
    const text = '📮 e\u0301 fit fit.';
    const wrong: SuggestionCandidate = {
      start: 5,
      end: 8,
      original: 'fit',
      replacement: 'fits',
      category: 'grammar',
      reason: 'Use the singular verb.',
      leftContext: 'e\u0301 ',
      rightContext: ' fit.',
    };
    const exact = { ...wrong, start: 6, end: 9 };
    const ambiguous = { ...wrong, leftContext: ' ', rightContext: '' };
    expect(candidateOffsets(text, [wrong, exact, ambiguous])).toEqual({
      candidates: 3,
      identifiable: 2,
      exact: 1,
      ambiguous: 0,
      unanchored: 1,
    });
    expect(
      candidateOffsets('fit a fit b fit a fit b', [
        { ...wrong, leftContext: 'a ', rightContext: ' b' },
      ]).ambiguous,
    ).toBe(1);
  });

  it('computes precision-weighted scores, absent metrics, and nearest-rank percentiles', () => {
    expect(scores({ tp: 2, fp: 1, fn: 3 })).toMatchObject({
      precision: 2 / 3,
      recall: 2 / 5,
      f05: 10 / 17,
    });
    expect(scores({ tp: 0, fp: 0, fn: 0 })).toMatchObject({
      precision: null,
      recall: null,
      f05: null,
    });
    expect(latency([])).toEqual({ n: 0, p50Ms: null, p95Ms: null });
    expect(latency([40, 10, 20])).toEqual({ n: 3, p50Ms: 20, p95Ms: 40 });
    const paired = [
      { tp: 2, fp: 1, fn: 0 },
      { tp: 0, fp: 1, fn: 2 },
    ];
    expect(bootstrapF05(paired, paired)).toEqual({ lower: 0, upper: 0 });
  });

  it('validates the two versioned splits and their annotation totals', async () => {
    const { items: dev } = await loadCorpus('dev');
    const { items: holdout } = await loadCorpus('holdout');
    const items = [...dev, ...holdout];
    expect([
      dev.length,
      holdout.length,
      new Set(items.map(({ id }) => id)).size,
    ]).toEqual([60, 100, 160]);
    expect(
      Object.fromEntries(
        [...Map.groupBy(items, ({ kind }) => kind)].map(([kind, group]) => [
          kind,
          group.length,
        ]),
      ),
    ).toEqual({ correctness: 60, contextual: 25, clean: 50, rewrite: 25 });
  });
});

describe('evaluation credentials', () => {
  it('trims the file at runtime and gives it precedence over environment credentials', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openquill-eval-'));
    try {
      const file = join(directory, 'fixture.txt');
      await writeFile(file, '  fixture-file-value  \r\n');
      const env = {
        OPENQUILL_EVAL_KEY_FILE: file,
        OPENQUILL_EVAL_API_KEY: 'fixture-env-value',
        OPENQUILL_EVAL_BASE_URL: 'http://127.0.0.1:11434/v1',
        OPENQUILL_EVAL_MODEL: 'fixture-model',
        OPENQUILL_EVAL_FORMAT: 'openai-compatible',
      };
      expect((await providerSettings(false, env))?.key).toBe(
        'fixture-file-value',
      );
      const withoutFile = { ...env, OPENQUILL_EVAL_KEY_FILE: undefined };
      expect((await providerSettings(false, withoutFile))?.key).toBe(
        'fixture-env-value',
      );
      const withoutKey = { ...withoutFile, OPENQUILL_EVAL_API_KEY: undefined };
      expect(await providerSettings(true, withoutKey)).toBeUndefined();
      expect(
        (await providerSettings(false, withoutKey))?.profile.apiFormat,
      ).toBe('openai-compatible');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
