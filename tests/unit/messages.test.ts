import { describe, expect, it } from 'bun:test';
import { parseRequest } from '../../src/messages';

describe('worker request envelopes', () => {
  it('accepts a supported ping', () => {
    const request = {
      version: 1,
      type: 'ping',
      payload: { nonce: 'fixture' },
    } as const;
    expect(parseRequest(request)).toEqual(request);
  });

  it('accepts a site change from the UI', () => {
    const request = {
      version: 1,
      type: 'set-site',
      payload: { tabId: 8, pattern: 'https://draft.example/*', enabled: true },
    } as const;
    expect(parseRequest(request)).toEqual(request);
  });

  it('ignores claimed frame identity in a document request', () => {
    expect(
      parseRequest({ version: 1, type: 'frame-status', payload: { tabId: 8 } }),
    ).toBeUndefined();
  });

  it.each([
    [null],
    [[]],
    [{ version: 2, type: 'ping', payload: { nonce: 'fixture' } }],
    [{ version: 1, type: 'pong', payload: { nonce: 'fixture' } }],
    [{ version: 1, type: 'ping', payload: null }],
    [{ version: 1, type: 'ping', payload: { nonce: 42 } }],
    [{ version: 1, type: 'ping', payload: { nonce: 'x'.repeat(129) } }],
  ])('rejects invalid input %#', (value) => {
    expect(parseRequest(value)).toBeUndefined();
  });
});
