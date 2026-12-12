import { describe, expect, it } from 'bun:test';
import { isOpen } from '../../src/local/review';

/** The caret is written as `|`. */
function open(draft: string, sentence: string) {
  const caret = draft.indexOf('|');
  const text = draft.replace('|', '');
  const start = text.indexOf(sentence);
  return isOpen(
    { text, selection: { start: caret, end: caret, direction: 'none' } },
    { start, end: start + sentence.length },
  );
}

describe('the sentence being written', () => {
  it('stays open until it ends', () => {
    expect(open('All done. We went to|', 'We went to')).toBe(true);
    expect(open('All done. We went to |', 'We went to')).toBe(true);
    expect(open('All done. We went home.|', 'We went home.')).toBe(false);
    expect(open('She said “we left.”|', 'She said “we left.”')).toBe(false);
  });

  it('is open again while it is edited, and other sentences are not', () => {
    expect(open('We went| home. All done.', 'We went home.')).toBe(true);
    expect(open('We went| home. All done.', 'All done.')).toBe(false);
    expect(open('A title\n|', 'A title')).toBe(false);
  });

  it('is not open while text is selected or the caret is unknown', () => {
    const range = { start: 0, end: 7 };
    const selection = { start: 0, end: 7, direction: 'none' } as const;
    expect(isOpen({ text: 'We went', selection }, range)).toBe(false);
    expect(isOpen({ text: 'We went', selection: null }, range)).toBe(false);
  });
});
