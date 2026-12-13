import type { Settings } from '../settings/storage';

export const everySite = ['http://*/*', 'https://*/*'];

export type Site = { origin: string; host: string; pattern: string };
export type SiteStatus = {
  site: Site | null;
  enabled: boolean;
  granted: boolean;
  paused: boolean;
};

/** Chrome host grants distinguish scheme and hostname. Ports are outside the match pattern. */
export function getSite(url: string | undefined): Site | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (
    parsed.hostname === 'chromewebstore.google.com' ||
    (parsed.hostname === 'chrome.google.com' &&
      /^\/webstore(?:\/|$)/i.test(parsed.pathname))
  )
    return null;
  return {
    origin: parsed.origin,
    host: parsed.host,
    pattern: `${parsed.protocol}//${parsed.hostname}/*`,
  };
}

export function siteStatus(
  settings: Settings,
  site: Site | null,
  granted: boolean,
): SiteStatus {
  return {
    site,
    granted,
    paused: settings.paused,
    enabled: !!site && granted && !settings.off[site.pattern],
  };
}

export type FrameScope = {
  tabId: number;
  frameId: number;
  documentId: string;
  top: Site;
  frame: Site;
  inheritedOrigin: boolean;
};

export function getFrameScope(
  sender: chrome.runtime.MessageSender,
  extensionId: string,
  currentTab = sender.tab,
): FrameScope | null {
  const { frameId, documentId } = sender;
  const tabId = sender.tab?.id;
  const top = getSite(currentTab?.url);
  const originalTop = getSite(sender.tab?.url);
  if (
    sender.id !== extensionId ||
    typeof frameId !== 'number' ||
    !Number.isInteger(frameId) ||
    frameId < 0 ||
    typeof tabId !== 'number' ||
    tabId < 0 ||
    tabId !== currentTab?.id ||
    !documentId ||
    sender.documentLifecycle !== 'active' ||
    !top ||
    top.origin !== originalTop?.origin
  )
    return null;

  const inheritedOrigin =
    frameId > 0 &&
    (sender.url === 'about:blank' || sender.url === 'about:srcdoc');
  const frame = getSite(inheritedOrigin ? sender.origin : sender.url);
  if (
    !frame ||
    frame.origin !== sender.origin ||
    (frameId === 0 && frame.origin !== top.origin)
  )
    return null;
  return { tabId, frameId, documentId, top, frame, inheritedOrigin };
}

export function isFrameEnabled(
  scope: FrameScope,
  settings: Settings,
  grants: ReadonlySet<string>,
): boolean {
  return (
    !settings.paused &&
    [scope.top.pattern, scope.frame.pattern].every(
      (pattern) => !settings.off[pattern] && grants.has(pattern),
    )
  );
}
