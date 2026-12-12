import { describe, expect, it } from 'bun:test';
import { createGrammarEngine } from '../../src/grammar/engine';
import { readTag } from '../../src/grammar/edits';
import { acceptsEdit } from '../../src/grammar/guards';
import {
  createTagger,
  splitWords,
  type GrammarData,
} from '../../src/grammar/tagger';

const labels = [
  '$KEEP',
  '$DELETE',
  '$APPEND_,',
  '$REPLACE_an',
  '$REPLACE_not',
  '$TRANSFORM_VERB_VB_VBZ',
  '@@UNKNOWN@@',
];
const data: GrammarData = {
  labels,
  // One token per character keeps the fake model easy to steer.
  vocabulary: Object.fromEntries(
    [
      ...'Ġ abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.,\'"0123456789',
    ].map((character, index) => [character, index + 1]),
  ),
  merges: [],
  verbs: { go: { VB_VBZ: 'goes' } },
  startToken: 999,
};

/** A model that gives each chosen word a label on the first pass and keeps everything after it. */
function fake(sentence: string, tags: Record<string, string>, score = 12) {
  let calls = 0;
  const run = async (tokens: readonly number[]) => {
    const scores = new Float32Array(tokens.length * labels.length);
    for (let row = 0; row < tokens.length; row++)
      scores[row * labels.length] = 6;
    if (calls++ === 0) {
      let row = 1;
      for (const { text } of splitWords(sentence)) {
        const label = tags[text];
        if (label) {
          scores[row * labels.length] = 0;
          scores[row * labels.length + labels.indexOf(label)] = score;
        }
        row += text.length + 1;
      }
    }
    return scores;
  };
  return { run, calls: () => calls };
}

async function correct(sentence: string, tags: Record<string, string>) {
  const { edits, uncertain } = await createTagger(
    data,
    fake(sentence, tags).run,
  )(sentence);
  const text = edits
    .toReversed()
    .reduce(
      (draft, { start, end, replacement }) =>
        draft.slice(0, start) + replacement + draft.slice(end),
      sentence,
    );
  return { text, uncertain };
}

describe('sentence model', () => {
  it('reads labels as edits', () => {
    expect(readTag('$TRANSFORM_VERB_VB_VBZ', 'go', data.verbs)).toEqual({
      kind: 'replace',
      text: 'goes',
    });
    expect(readTag('$KEEP', 'go', data.verbs)).toEqual({ kind: 'keep' });
    expect(readTag('@@UNKNOWN@@', 'go', data.verbs)).toEqual({
      kind: 'unknown',
    });
  });

  it('applies replacements, insertions and deletions at exact offsets', async () => {
    expect(
      (await correct('She go home', { go: '$TRANSFORM_VERB_VB_VBZ' })).text,
    ).toBe('She goes home');
    expect((await correct('At noon call me', { noon: '$APPEND_,' })).text).toBe(
      'At noon, call me',
    );
    expect((await correct('We very meet', { very: '$DELETE' })).text).toBe(
      'We meet',
    );
  });

  it('restores dropped apostrophes before asking the model', async () => {
    expect((await correct('I didnt see it', {})).text).toBe("I didn't see it");
    expect((await correct('thats fine', {})).text).toBe("that's fine");
  });

  it('never drops a negation or a number, and reports the doubt instead', async () => {
    expect(await correct('We do not agree', { not: '$DELETE' })).toEqual({
      text: 'We do not agree',
      uncertain: true,
    });
    expect(
      acceptsEdit(
        { kind: 'delete' },
        { word: '12', confidence: 0.99, last: false },
      ),
    ).toBe(false);
  });

  it('checks an unchanged sentence once and leaves literal text alone', async () => {
    const sentence = 'She go home.';
    const model = fake(sentence, { go: '$TRANSFORM_VERB_VB_VBZ' });
    const check = createGrammarEngine(data, model.run);
    const first = await check(sentence, 'natural');
    expect(first.suggestions).toMatchObject([
      { start: 4, end: 6, original: 'go', replacement: 'goes' },
    ]);
    const passes = model.calls();
    expect(await check(sentence, 'natural')).toEqual(first);
    expect(model.calls()).toBe(passes);

    const code = 'Run `She go home` now.';
    const literal = createGrammarEngine(
      data,
      fake(code, { go: '$TRANSFORM_VERB_VB_VBZ' }).run,
    );
    expect((await literal(code, 'natural')).suggestions).toEqual([]);
  });
});
