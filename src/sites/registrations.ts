import type { Settings } from '../settings/storage';
import { everySite, getSite } from './policy';

const id = 'openquill-site';
const script = 'site-agent.js';

/** Run on every site the browser allows, except the ones the user turned off. */
export async function reconcileRegistration(
  active: boolean,
  off: string[],
): Promise<void> {
  const [existing] = await chrome.scripting.getRegisteredContentScripts({
    ids: [id],
  });
  if (!active) {
    if (existing)
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    return;
  }
  const excludeMatches = off.sort();
  if (
    existing &&
    JSON.stringify(existing.matches?.sort()) === JSON.stringify(everySite) &&
    JSON.stringify(existing.excludeMatches?.sort() ?? []) ===
      JSON.stringify(excludeMatches)
  )
    return;
  // Replace it: an update cannot clear the excluded sites.
  if (existing) await chrome.scripting.unregisterContentScripts({ ids: [id] });
  await chrome.scripting.registerContentScripts([
    {
      id,
      matches: everySite,
      ...(excludeMatches.length && { excludeMatches }),
      js: [script],
      runAt: 'document_idle',
      persistAcrossSessions: true,
      allFrames: true,
      matchOriginAsFallback: true,
    },
  ]);
}

/** Reach documents that are already open. Navigation handles future documents. */
export async function attachOpenTabs({ off }: Settings): Promise<void> {
  const tabs = await chrome.tabs.query({ url: everySite });
  await Promise.allSettled(
    tabs.map(async ({ id: tabId, url, discarded }) => {
      const site = getSite(url);
      if (tabId === undefined || discarded || !site || off[site.pattern])
        return;
      const files = [script];
      try {
        await chrome.scripting.executeScript({
          target: { tabId, allFrames: true },
          files,
        });
      } catch {
        await chrome.scripting.executeScript({ target: { tabId }, files });
      }
    }),
  );
}
