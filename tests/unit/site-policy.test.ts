import { describe, expect, it } from 'bun:test';
import {
  getFrameScope,
  getSite,
  isFrameEnabled,
  siteStatus,
} from '../../src/sites/policy';

const url = 'https://draft.example:8080/compose?draft=1';
const site = getSite(url)!;
const settings = {
  paused: false,
  off: {},
};
const sender: chrome.runtime.MessageSender = {
  id: 'extension',
  tab: { id: 8, url } as chrome.tabs.Tab,
  frameId: 0,
  documentId: 'doc-id',
  documentLifecycle: 'active',
  url,
  origin: 'https://draft.example:8080',
};

describe('site policy', () => {
  it('separates the Chrome host grant from the exact document origin', () => {
    expect(site).toEqual({
      origin: 'https://draft.example:8080',
      host: 'draft.example:8080',
      pattern: 'https://draft.example/*',
    });
  });

  it.each([
    'chrome://extensions',
    'data:text/plain,draft',
    'https://chromewebstore.google.com/detail/a',
    'https://chrome.google.com/webstore',
    'malformed',
  ])('rejects %s', (url) => {
    expect(getSite(url)).toBeNull();
  });

  it('checks every site the browser allows unless it was turned off', () => {
    expect(siteStatus(settings, site, false).enabled).toBe(false);
    expect(siteStatus(settings, site, true).enabled).toBe(true);
    expect(
      siteStatus({ ...settings, off: { [site.pattern]: true } }, site, true)
        .enabled,
    ).toBe(false);
    expect(siteStatus({ ...settings, paused: true }, site, true)).toMatchObject(
      { enabled: true, paused: true },
    );
  });

  it('authorizes an active document using browser-supplied metadata', () => {
    expect(getFrameScope(sender, 'extension')).toEqual({
      tabId: 8,
      frameId: 0,
      documentId: 'doc-id',
      top: site,
      frame: site,
      inheritedOrigin: false,
    });
  });

  it.each([
    { id: 'other-extension' },
    { frameId: -1 },
    { frameId: 1.5 },
    { frameId: undefined },
    { documentId: undefined },
    { documentLifecycle: 'cached' as const },
    { tab: { id: 8 } as chrome.tabs.Tab },
    { tab: { id: 8, url: 'https://draft.example/compose' } as chrome.tabs.Tab },
    { origin: 'null' },
    { tab: undefined },
  ])('rejects ineligible sender %#', (patch) => {
    expect(getFrameScope({ ...sender, ...patch }, 'extension')).toBeNull();
  });

  it.each(['about:blank', 'about:srcdoc'])(
    'uses the authenticated inherited origin for %s',
    (url) => {
      const child = { ...sender, frameId: 3, url, documentId: 'child' };
      expect(getFrameScope(child, 'extension')).toMatchObject({
        frame: site,
        top: site,
        inheritedOrigin: true,
        frameId: 3,
      });
      expect(
        getFrameScope({ ...child, origin: 'null' }, 'extension'),
      ).toBeNull();
      expect(getFrameScope({ ...child, frameId: 0 }, 'extension')).toBeNull();
    },
  );

  it('requires the child and top sites to be granted and not turned off', () => {
    const origin = 'https://child.example';
    const child = {
      ...sender,
      frameId: 2,
      documentId: 'child',
      origin,
      url: origin + '/editor',
    };
    const scope = getFrameScope(child, 'extension')!;
    const grants = new Set([scope.top.pattern, scope.frame.pattern]);
    expect(scope.top.origin).toBe(sender.origin!);
    expect(scope.frame.origin).toBe(origin);
    expect(isFrameEnabled(scope, settings, grants)).toBe(true);
    for (const { pattern } of [scope.top, scope.frame])
      expect(
        isFrameEnabled(
          scope,
          { ...settings, off: { [pattern]: true } },
          grants,
        ),
      ).toBe(false);
    expect(isFrameEnabled(scope, settings, new Set([scope.top.pattern]))).toBe(
      false,
    );
    expect(
      isFrameEnabled(scope, settings, new Set([scope.frame.pattern])),
    ).toBe(false);
    expect(isFrameEnabled(scope, { ...settings, paused: true }, grants)).toBe(
      false,
    );
    expect(
      getFrameScope({ ...child, origin: sender.origin }, 'extension'),
    ).toBeNull();
    expect(
      getFrameScope(child, 'extension', { ...sender.tab!, id: 99 }),
    ).toBeNull();
    expect(
      getFrameScope(child, 'extension', {
        ...sender.tab!,
        url: 'https://else.example/',
      }),
    ).toBeNull();
  });
});
