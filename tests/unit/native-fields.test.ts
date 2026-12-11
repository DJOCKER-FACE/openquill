import { describe, expect, it } from 'bun:test';
import {
  isEligibleNative,
  type NativeCapabilities,
} from '../../src/fields/native-policy';
import { isUtf16Range } from '../../src/fields/utf16';

const eligible: NativeCapabilities = {
  type: 'text',
  disabled: false,
  readonly: false,
  hidden: false,
  autocomplete: 'off',
  cues: ['Draft subject'],
};

describe('native field capabilities', () => {
  it.each(['text', 'textarea', 'search'])(
    'allows writable visible %s controls',
    (type) => {
      expect(isEligibleNative({ ...eligible, type })).toBe(true);
    },
  );

  it.each([
    { type: 'password' },
    { type: 'hidden' },
    { type: 'email' },
    { type: 'tel' },
    { type: 'number' },
    { disabled: true },
    { readonly: true },
    { hidden: true },
    { autocomplete: 'section-sign-in one-time-code' },
    { autocomplete: 'section-checkout billing cc-number' },
    { autocomplete: 'current-password webauthn' },
    { autocomplete: 'section-mail shipping address-line1' },
    { cues: ['confirmPassword'] },
    { cues: ['passcode'] },
    { cues: ['cardHolderName'] },
    { cues: ['cc-number'] },
    { cues: ['recipientEmail'] },
    { cues: ['Bcc field'] },
  ])('excludes unsupported or protected controls %#', (patch) => {
    expect(isEligibleNative({ ...eligible, ...patch })).toBe(false);
  });
});

describe('UTF-16 ranges', () => {
  const text = 'A🙂e\u0301Z';

  it.each([
    { start: 1, end: 3, original: '🙂' },
    { start: 3, end: 5, original: 'e\u0301' },
    { start: 6, end: 6, original: '' },
  ])('preserves code units at $start–$end', ({ start, end, original }) => {
    expect(isUtf16Range(text, { start, end })).toBe(true);
    expect(text.slice(start, end)).toBe(original);
  });

  it.each([
    { start: -1, end: 0 },
    { start: 2, end: 2 },
    { start: 1, end: 2 },
    { start: 2, end: 3 },
    { start: 0, end: 7 },
    { start: 4, end: 3 },
    { start: 1.5, end: 3 },
  ])('rejects invalid or split-surrogate offsets %#', (range) => {
    expect(isUtf16Range(text, range)).toBe(false);
  });
});
