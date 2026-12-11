import { isRecord } from '../messages';
import type { createSiteLifecycle } from '../sites/lifecycle';
import { panelPort, parsePanelRequest, reviewCommand } from './messages';
import { createPanelRouting } from './routing';
import { openReviewPanel } from './open';

export function installReviewPanel(
  lifecycle: ReturnType<typeof createSiteLifecycle>,
) {
  type Port = chrome.runtime.Port;
  type Panel = {
    port: Port;
    windowId?: number;
    tab?: number;
    frame?: Port;
    requests: Map<number, number>;
  };
  const panels = new Set<Panel>();
  const routing = createPanelRouting<Port>();
  let nextRequest = 0;

  function post(port: Port, message: unknown) {
    try {
      port.postMessage(message);
    } catch {
      // Disconnect listeners release the associated routes.
    }
  }

  function sync(panel: Panel) {
    const frame =
      panel.tab === undefined ? undefined : routing.owner(panel.tab);
    if (frame === panel.frame) return;
    const previous = panel.frame;
    panel.frame = frame;
    panel.requests.clear();
    if (previous && ![...panels].some((item) => item.frame === previous))
      post(previous, { type: 'review-watch', enabled: false });
    post(panel.port, { type: 'review-field' });
    if (frame) post(frame, { type: 'review-watch', enabled: true });
  }

  function syncTab(tab: number) {
    for (const panel of panels) if (panel.tab === tab) sync(panel);
  }

  lifecycle.onFrameConnect((frame) => {
    const tab = frame.sender?.tab?.id;
    if (tab === undefined) return;
    frame.onMessage.addListener((message: unknown) => {
      if (!isRecord(message)) return;
      if (
        message.type === 'review-focus' &&
        typeof message.editable === 'boolean'
      ) {
        if (message.outside === true) routing.drop(tab);
        else routing.focus(tab, frame, message.editable);
        syncTab(tab);
        return;
      }
      for (const panel of panels) {
        if (panel.frame !== frame) continue;
        if (message.type === 'review-field') post(panel.port, message);
        if (
          message.type === 'review-result' &&
          typeof message.requestId === 'number'
        ) {
          const requestId = panel.requests.get(message.requestId);
          if (requestId === undefined) continue;
          panel.requests.delete(message.requestId);
          post(panel.port, { ...message, requestId });
        }
      }
    });
    frame.onDisconnect.addListener(() => {
      routing.focus(tab, frame, false);
      syncTab(tab);
    });
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== panelPort) return;
    if (
      port.sender?.id !== chrome.runtime.id ||
      port.sender.url !== chrome.runtime.getURL('review.html')
    ) {
      port.disconnect();
      return;
    }
    const panel: Panel = { port, requests: new Map() };
    panels.add(panel);
    port.onDisconnect.addListener(() => {
      panels.delete(panel);
      panel.tab = undefined;
      sync(panel);
    });
    port.onMessage.addListener((message: unknown) => {
      if (
        isRecord(message) &&
        message.type === 'review-subscribe' &&
        typeof message.windowId === 'number' &&
        Number.isInteger(message.windowId) &&
        panel.windowId === undefined
      ) {
        panel.windowId = message.windowId;
        void chrome.tabs
          .query({ windowId: message.windowId, active: true })
          .then(([tab]) => {
            if (!panels.has(panel) || panel.tab !== undefined) return;
            panel.tab = tab?.id;
            sync(panel);
          })
          .catch(() => {});
        return;
      }
      const request = parsePanelRequest(message);
      const frame = panel.frame;
      if (!request || panel.requests.size) return;
      if (!frame?.sender) {
        post(port, {
          type: 'review-result',
          requestId: request.requestId,
          message: 'Select an editor to review it.',
        });
        return;
      }
      const sequence = ++nextRequest;
      panel.requests.set(sequence, request.requestId);
      void lifecycle
        .authorizedPort(frame)
        .catch(() => undefined)
        .then((scope) => {
          if (panel.frame !== frame || !panel.requests.has(sequence)) return;
          if (scope) post(frame, { ...request, requestId: sequence });
          else {
            panel.requests.delete(sequence);
            post(port, {
              type: 'review-result',
              requestId: request.requestId,
              message: 'Review access changed.',
            });
          }
        });
    });
  });

  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    for (const panel of panels) {
      if (panel.windowId !== windowId) continue;
      panel.tab = tabId;
      sync(panel);
    }
  });
  chrome.tabs.onUpdated.addListener((tab, change) => {
    if (change.status !== 'loading') return;
    routing.drop(tab);
    syncTab(tab);
  });
  chrome.tabs.onRemoved.addListener((tab) => {
    routing.drop(tab);
    syncTab(tab);
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === reviewCommand)
      void openReviewPanel(tab && { windowId: tab.windowId }).catch(() => {});
  });
}
