import { describe, expect, it } from 'bun:test';
import {
  convertHarperFindings,
  type HarperFinding,
} from '../../src/local/convert';
import { nearbyLocalChunks } from '../../src/local/chunks';
import { dictionaryWord } from '../../src/settings/local';
import { checkLocally, createHarperChecker } from '../../src/local/harper';

const finding: HarperFinding = {
  start: 5,
  end: 8,
  kind: 'Spelling',
  original: 'teh',
  replacement: 'the',
  reason: 'This word looks misspelled.',
};

describe('offline suggestion mapping', () => {
  it('undoes doubled, swapped and missing letters the dictionary lookup misses', async () => {
    const { slimBinaryInlined } = await import('harper.js/slimBinaryInlined');
    const check = createHarperChecker(() => slimBinaryInlined);
    for (const [typed, expected] of [
      ['buyy', 'buy'],
      ['carr', 'car'],
      ['tiem', 'time'],
      ['waht', 'what'],
      ['adress', 'address'],
      ['thats', "that's"],
      ['arent', "aren't"],
      ['im', "I'm"],
    ] as const) {
      const found = await check(`We saw ${typed} again there.`, {
        dialect: 'en-US',
        dictionary: [],
      });
      expect(found.map(({ replacement }) => replacement)).toEqual([expected]);
    }
  });

  it('preserves conventional compound variants, verb usage and serial comma choices', async () => {
    const { slimBinaryInlined } = await import('harper.js/slimBinaryInlined');
    const check = createHarperChecker(() => slimBinaryInlined);
    const prefs = { dialect: 'en-GB' as const, dictionary: [] };
    const results = await Promise.all([
      check('The store room holds clamps, paint and rugs.', prefs),
      check('The proposal would effect a change.', prefs),
      check('Please bring a umbrella tomorrow.', prefs),
    ]);
    expect(results[0]).toEqual([]);
    expect(results[1]).toEqual([]);
    expect(results[2]).toContainEqual(
      expect.objectContaining({
        original: 'a',
        replacement: 'an',
      }),
    );
  });

  it('uses the requested dialect in Harper and filters dictionary spellings', async () => {
    const { slimBinaryInlined } = await import('harper.js/slimBinaryInlined');
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
    Object.defineProperty(globalThis, 'chrome', {
      configurable: true,
      value: { runtime: { getURL: () => String(slimBinaryInlined.url) } },
    });
    try {
      const text = 'The colour of reviewr is blue.';
      const american = await checkLocally(text, {
        dialect: 'en-US',
        dictionary: ['reviewr'],
      });
      const british = await checkLocally(text, {
        dialect: 'en-GB',
        dictionary: [],
      });
      expect(
        american
          .filter(({ category }) => category === 'spelling')
          .map(({ original }) => original),
      ).toEqual(['colour']);
      expect(
        british
          .filter(({ category }) => category === 'spelling')
          .map(({ original }) => original),
      ).toEqual(['reviewr']);
    } finally {
      if (previous) Object.defineProperty(globalThis, 'chrome', previous);
      else Reflect.deleteProperty(globalThis, 'chrome');
    }
  });

  it('maps scalar offsets after an emoji and combining sequence to UTF-16', () => {
    expect(convertHarperFindings('🙂 e\u0301 teh!', [finding], [])).toEqual([
      {
        start: 6,
        end: 9,
        original: 'teh',
        replacement: 'the',
        category: 'spelling',
        reason: 'This word looks misspelled.',
        leftContext: '🙂 e\u0301 ',
        rightContext: '!',
      },
    ]);
  });

  it('honors the dictionary for spelling and keeps other categories', () => {
    const text = '🙂 e\u0301 teh!';
    expect(dictionaryWord(' CAFÉ ')).toBe(dictionaryWord('Cafe\u0301'));
    expect(
      convertHarperFindings(
        text,
        [finding, { ...finding, kind: 'Grammar' }],
        ['teh'],
      ).map(({ category }) => category),
    ).toEqual(['grammar']);
  });

  it('preserves likely names and identifier spelling without dropping ordinary typos', () => {
    const text = 'Tommorow, Elowen checks teh_cache for teh receipt.';
    const findings = [
      ['Tommorow', 'Tomorrow'],
      ['Elowen', 'Ellen'],
      ['teh_cache', 'the'],
      ['teh receipt', 'the'],
    ].map(([anchor, replacement]) => {
      const original = anchor!.split(/[_ ]/u)[0]!;
      const start = text.indexOf(anchor!);
      return {
        ...finding,
        start,
        end: start + original.length,
        original,
        replacement: replacement!,
      };
    });
    expect(
      convertHarperFindings(text, findings, []).map(({ original }) => original),
    ).toEqual(['Tommorow', 'teh']);
  });

  it('handles insertion, removal and rejects a split grapheme or incorrect source', () => {
    const text = 'e\u0301,,';
    expect(
      convertHarperFindings(
        text,
        [
          { ...finding, start: 1, end: 2, original: '\u0301' },
          { ...finding, start: 2, end: 4, original: 'xx' },
          {
            ...finding,
            start: 2,
            end: 3,
            original: ',',
            kind: 'Punctuation',
            replacement: ' ',
            insertAfter: true,
          },
          {
            ...finding,
            start: 3,
            end: 4,
            original: ',',
            kind: 'Punctuation',
            replacement: '',
          },
        ],
        [],
      ),
    ).toMatchObject([
      {
        start: 3,
        end: 3,
        original: '',
        replacement: ' ',
        category: 'punctuation',
      },
      {
        start: 3,
        end: 4,
        original: ',',
        replacement: '',
        category: 'punctuation',
      },
    ]);
  });

  it('prioritizes the edited paragraph and excludes protected text', () => {
    const text = 'First.\nKeep HIDDEN private.\nLast.';
    const ranges = nearbyLocalChunks(
      {
        fieldId: 'field',
        revision: 1,
        text,
        segments: [],
        selection: null,
        protectedSpans: [{ start: 12, end: 18 }],
      },
      text.length,
    );
    expect(ranges.map(({ start, end }) => text.slice(start, end))).toEqual([
      'Last.',
      ' private.',
      'Keep ',
      'First.',
    ]);
  });
});
