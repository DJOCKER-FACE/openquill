const id = 'openquill-site';
const script = 'site-agent.js';

export async function reconcileRegistration(matches: string[]): Promise<void> {
  const [existing] = await chrome.scripting.getRegisteredContentScripts({
    ids: [id],
  });
  if (!matches.length) {
    if (existing)
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    return;
  }
  const registration: chrome.scripting.RegisteredContentScript = {
    id,
    matches,
    js: [script],
    runAt: 'document_idle',
    persistAcrossSessions: true,
    allFrames: true,
    matchOriginAsFallback: true,
  };
  if (existing) {
    if (
      JSON.stringify(existing.matches?.sort()) !== JSON.stringify(matches) ||
      !existing.allFrames ||
      !existing.matchOriginAsFallback
    ) {
      await chrome.scripting.updateContentScripts([registration]);
    }
  } else {
    await chrome.scripting.registerContentScripts([registration]);
  }
}

/** Refresh existing open documents after a grant or resume. Navigation handles future documents. */
export async function attachOpenTabs(matches: string[]): Promise<void> {
  if (!matches.length) return;
  const tabs = await chrome.tabs.query({ url: matches });
  await Promise.allSettled(
    tabs.map(async ({ id: tabId }) => {
      if (tabId === undefined) return;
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
