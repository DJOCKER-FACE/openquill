import { describe, expect, it } from 'bun:test';
import { combineSuggestions } from '../../src/local/combine';
import { literalRanges } from '../../src/local/literals';
import { chooseSpelling } from '../../src/local/spelling';
import { checkStyle, polishSelection } from '../../src/local/style';
import { parseLocalPreferences } from '../../src/settings/local';
import type { WritingStyle } from '../../src/settings/style';
import type { SuggestionCandidate } from '../../src/suggestions/model';
import { followCandidates, textChange } from '../../src/suggestions/review';

function apply(text: string, style: WritingStyle) {
  return checkStyle(text, style)
    .toReversed()
    .reduce(
      (draft, { start, end, replacement }) =>
        draft.slice(0, start) + replacement + draft.slice(end),
      text,
    );
}

const candidate = (
  text: string,
  original: string,
  replacement: string,
  category: SuggestionCandidate['category'],
): SuggestionCandidate => {
  const start = text.indexOf(original);
  return {
    start,
    end: start + original.length,
    original,
    replacement,
    category,
    reason: '',
    leftContext: '',
    rightContext: '',
  };
};

describe('writing styles', () => {
  it('trims wordiness in every style and keeps the sentence capitalized', () => {
    expect(apply('In order to leave, call Ana.', 'natural')).toBe(
      'To leave, call Ana.',
    );
    expect(apply('You could of called.', 'friendly')).toBe(
      'You could have called.',
    );
  });

  it('changes register only for the styles that ask for it', () => {
    const text = "We're gonna ship it.";
    expect(apply(text, 'natural')).toBe(text);
    expect(apply(text, 'professional')).toContain('going to');
    expect(apply(text, 'academic')).toContain('We are');
  });

  it('leaves quotes, links and code alone', () => {
    const text =
      'He wrote "in order to win" in `in order to` at https://a.example/in-order-to';
    expect(checkStyle(text, 'concise')).toEqual([]);
    expect(literalRanges(text).length).toBeGreaterThan(1);
  });

  it('polishes complete phrases in the selection and keeps surrounding context', () => {
    const text =
      'She wrote "in order to win". They provided assistance to us in a timely manner.';
    const quote = text.indexOf('in order to');
    expect(
      polishSelection(text, { start: quote, end: quote + 11 }, 'natural'),
    ).toBe('in order to');
    const start = text.indexOf('provided');
    expect(polishSelection(text, { start, end: text.length }, 'natural')).toBe(
      'helped us promptly.',
    );
  });
});

describe('spelling choices', () => {
  it.each([
    ['acess', ["ace's", 'access', 'aces'], 'access'],
    ['labled', ['ladled', 'labeled', 'label'], 'labeled'],
    ['suprise', ['sunrise', 'surprise', 'sprite'], 'surprise'],
    ['wich', ['wish', 'which', 'wick'], 'which'],
    ['dont', ['dent', 'don', "don't"], "don't"],
    ['thats', ["that's", 'thaws', 'that'], "that's"],
    ['hte', ['hate', 'he', 'the'], 'the'],
  ])('prefers the likely slip for %s', (typed, options, expected) => {
    expect(chooseSpelling(typed, options)).toBe(expected);
  });

  it('stays quiet about acronyms, chat shorthand and wild guesses', () => {
    expect(chooseSpelling('LGTM', ['Lath'])).toBeUndefined();
    expect(chooseSpelling('thx', ['the'])).toBeUndefined();
    expect(chooseSpelling('boxs', ["box's", 'boss'])).toBeUndefined();
  });
});

describe('combining checks', () => {
  it('puts corrections before advice and keeps one suggestion per word', () => {
    const text = 'We recieve it in order to help.';
    const grammar = candidate(text, 'recieve', 'receive', 'grammar');
    const spelling = candidate(text, 'recieve', 'receive', 'spelling');
    const guess = candidate(text, 'recieve', 'relieve', 'spelling');
    const advice = candidate(text, 'recieve it', 'get it', 'clarity');
    expect(combineSuggestions([advice], [grammar], [guess])).toEqual([grammar]);
    expect(combineSuggestions([grammar], [spelling])).toEqual([spelling]);
    const draft = 'I want a carr';
    const context = candidate(draft, 'carr', 'career', 'grammar');
    const near = candidate(draft, 'carr', 'car', 'spelling');
    expect(combineSuggestions([context], [near])).toEqual([near]);
  });

  it('carries suggestions through edits elsewhere and drops the edited word', () => {
    const before = 'Hi. I has teh key';
    const items = [
      candidate(before, 'has', 'have', 'grammar'),
      candidate(before, 'teh', 'the', 'spelling'),
    ];
    const longer = 'Hello. I has teh key';
    expect(
      followCandidates(items, textChange(before, longer), longer).map(
        ({ start, original }) => longer.slice(start, start + original.length),
      ),
    ).toEqual(['has', 'teh']);
    const joined = 'Hi. I has tehy key';
    expect(
      followCandidates(items, textChange(before, joined), joined),
    ).toMatchObject([{ original: 'has' }]);
  });
});

it('fills in new settings for preferences saved by an earlier version', () => {
  expect(
    parseLocalPreferences({ dialect: 'en-GB', dictionary: ['rota'] }),
  ).toEqual({
    dialect: 'en-GB',
    style: 'natural',
    modelChecks: 'uncertain',
    dictionary: ['rota'],
  });
  expect(
    parseLocalPreferences({ dialect: 'fr', style: 'loud', dictionary: [] }),
  ).toMatchObject({ dialect: 'en-US', style: 'natural' });
});
