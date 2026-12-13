export function openReviewPanel(
  target?: { windowId: number } | { tabId: number },
) {
  if (import.meta.env.FIREFOX) {
    const { sidebarAction } = chrome as typeof chrome & {
      sidebarAction: { open(): Promise<void> };
    };
    return sidebarAction.open();
  }
  if (target) return chrome.sidePanel.open(target);
  return Promise.reject(new Error('Select a browser tab to open review.'));
}

/** Call from the review page itself, during a key press or click. */
export function closeReviewPanel() {
  if (import.meta.env.FIREFOX) {
    const { sidebarAction } = chrome as typeof chrome & {
      sidebarAction: { close(): Promise<void> };
    };
    void sidebarAction.close();
  } else window.close();
}
