import { isRecord, sitePort, type Response, type UiRequest } from '../messages';
import { localPreferencesKey, readLocalPreferences } from '../settings/local';
import {
  activeProfile,
  hasConsent,
  providerKeyPrefix,
  providerSettingsKey,
  readProfileKey,
  readProviderSettings,
} from '../settings/providers';
import type { FrameProviderState } from '../providers/messages';
import { parseDestination, presets } from '../providers/profiles';
import { providerPermissions } from '../providers/permissions';
import {
  initializeSettingsStorage,
  readSettings,
  writeSettings,
  type Settings,
} from '../settings/storage';
import {
  getFrameScope,
  getSite,
  isFrameEnabled,
  siteStatus,
  type SiteStatus,
} from './policy';
import { attachOpenTabs, reconcileRegistration } from './registrations';

function hasGrant(pattern: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [pattern] });
}

export function createSiteLifecycle() {
  type MessageHandler = (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    respond: (response?: unknown) => void,
  ) => true | undefined;
  const trustedStorage = initializeSettingsStorage();
  const documents = new Map<
    chrome.runtime.Port,
    chrome.runtime.MessageSender
  >();
  const frameListeners = new Set<(port: chrome.runtime.Port) => void>();
  const messageHandlers = new Set<MessageHandler>();
  const disconnectListeners = new Set<
    (sender: chrome.runtime.MessageSender) => void
  >();
  let tail = Promise.resolve();
  let providerToken = crypto.randomUUID();

  // Serialize policy writes, registration updates and port notifications.
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(async () => {
      await trustedStorage;
      return operation();
    });
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function authorizedScope(
    sender: chrome.runtime.MessageSender,
    settings: Settings,
    requireConnected = false,
  ) {
    if (settings.paused || sender.tab?.id === undefined) return;
    const tab = await chrome.tabs.get(sender.tab.id).catch(() => undefined);
    if (!tab) return;
    const scope = getFrameScope(sender, chrome.runtime.id, tab);
    if (!scope) return;
    if (
      (requireConnected || import.meta.env.FIREFOX) &&
      [...documents.values()].findLast(
        (peer) =>
          peer.frameId === scope.frameId && peer.tab?.id === scope.tabId,
      )?.documentId !== scope.documentId
    )
      return;
    if (
      scope.frameId !== 0 &&
      ![...documents.values()].some(
        (top) =>
          top.frameId === 0 && getFrameScope(top, chrome.runtime.id, tab),
      )
    )
      return;
    const patterns = [...new Set([scope.top.pattern, scope.frame.pattern])];
    const grants = await Promise.all(patterns.map(hasGrant));
    if (
      isFrameEnabled(
        scope,
        settings,
        new Set(patterns.filter((_, index) => grants[index])),
      )
    )
      return scope;
  }

  async function notify(port: chrome.runtime.Port, settings: Settings) {
    const sender = documents.get(port);
    const scope = sender && (await authorizedScope(sender, settings));
    const enabled = Boolean(scope);
    if (documents.has(port)) {
      try {
        port.postMessage({
          version: 1,
          type: 'frame-state',
          payload: { enabled },
        } satisfies Response);
        if (scope) {
          port.postMessage({
            version: 1,
            type: 'local-preferences',
            payload: await readLocalPreferences(),
          });
          const token = providerToken;
          const providers = await readProviderSettings();
          const profile = activeProfile(providers);
          const destination = profile && parseDestination(profile.baseUrl);
          const key = profile && (await readProfileKey(profile));
          const ready =
            profile &&
            destination &&
            (await chrome.permissions.contains(
              providerPermissions(destination.pattern, true, Boolean(key)),
            )) &&
            (!presets[profile.preset].keyRequired || key);
          if (token !== providerToken) return;
          port.postMessage({
            version: 1,
            type: 'frame-provider',
            payload: {
              token,
              live: Boolean(
                ready &&
                profile &&
                hasConsent(providers, scope.top.origin, profile) &&
                hasConsent(providers, scope.frame.origin, profile),
              ),
              profile:
                ready && profile
                  ? {
                      id: profile.id,
                      name: profile.name,
                      baseUrl: profile.baseUrl,
                      model: profile.model,
                    }
                  : undefined,
            } satisfies FrameProviderState,
          });
        }
      } catch {
        documents.delete(port);
      }
    }
  }

  async function reconcile(settings: Settings, refresh: boolean) {
    const policies = Object.keys(settings.sites);
    const granted = (
      await Promise.all(
        policies.map(async (pattern) => ({
          pattern,
          granted: await hasGrant(pattern),
        })),
      )
    )
      .filter((site) => site.granted)
      .map((site) => site.pattern)
      .sort();
    if (granted.length !== policies.length) {
      settings = {
        ...settings,
        sites: Object.fromEntries(granted.map((pattern) => [pattern, true])),
      };
      await writeSettings(settings);
    }
    await Promise.all(
      [...documents.keys()].map((port) => notify(port, settings)),
    );
    const matches = settings.paused ? [] : granted;
    await reconcileRegistration(matches);
    if (refresh) await attachOpenTabs(matches);
  }

  async function handleUi(request: UiRequest): Promise<SiteStatus> {
    return enqueue(async () => {
      const tab = await chrome.tabs
        .get(request.payload.tabId)
        .catch(() => null);
      const site = getSite(tab?.url);
      const settings = await readSettings();
      const granted = !!site && (await hasGrant(site.pattern));
      if (request.type === 'set-site') {
        if (!site || site.pattern !== request.payload.pattern)
          throw new Error('The selected tab changed.');
        if (request.payload.enabled && !granted)
          throw new Error('The browser has not granted access to this site.');
        if (request.payload.enabled) settings.sites[site.pattern] = true;
        else delete settings.sites[site.pattern];
        await writeSettings(settings);
        await reconcile(settings, request.payload.enabled);
      } else if (request.type === 'set-paused') {
        settings.paused = request.payload.paused;
        await writeSettings(settings);
        await reconcile(settings, !settings.paused);
      }
      return siteStatus(settings, site, granted);
    });
  }

  function refresh(revoked: string[] = []) {
    void enqueue(async () => {
      const settings = await readSettings();
      const removed = revoked.filter(
        (pattern) => settings.sites[pattern] === true,
      );
      if (removed.length) {
        for (const pattern of removed) delete settings.sites[pattern];
        await writeSettings(settings);
      }
      await reconcile(settings, false);
    }).catch((error: unknown) => {
      console.warn('OpenQuill could not reconcile site access.', error);
    });
  }

  chrome.runtime.onStartup.addListener(() => refresh());
  chrome.runtime.onInstalled.addListener(() => refresh());
  chrome.permissions.onAdded.addListener(() => refresh());
  chrome.permissions.onRemoved.addListener(({ origins }) => {
    providerToken = crypto.randomUUID();
    refresh(origins);
  });
  function notifyDocuments() {
    void enqueue(async () => {
      const settings = await readSettings();
      await Promise.all(
        [...documents.keys()].map((port) => notify(port, settings)),
      );
    }).catch(() => {});
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    const providerChanged =
      (area === 'local' && Boolean(changes[providerSettingsKey])) ||
      Object.keys(changes).some((key) => key.startsWith(providerKeyPrefix));
    if (providerChanged) providerToken = crypto.randomUUID();
    if (providerChanged || (area === 'local' && changes[localPreferencesKey]))
      notifyDocuments();
  });
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== sitePort) return;
    const peer = port.sender;
    const sender =
      import.meta.env.FIREFOX && peer
        ? {
            ...peer,
            documentId: crypto.randomUUID(),
            documentLifecycle: 'active' as const,
          }
        : peer;
    if (sender?.id !== chrome.runtime.id || !sender.documentId) {
      port.disconnect();
      return;
    }
    const tabId = sender.tab?.id;
    documents.set(port, sender);
    if (import.meta.env.FIREFOX) {
      port.onMessage.addListener((message: unknown) => {
        if (
          !documents.has(port) ||
          !isRecord(message) ||
          message.type !== 'frame-request' ||
          typeof message.id !== 'number'
        )
          return;
        let responded = false;
        function respond(response?: unknown) {
          if (responded || !documents.has(port)) return;
          responded = true;
          try {
            port.postMessage({
              type: 'frame-response',
              id: messageId,
              response,
            });
          } catch {
            // The frame may have navigated while its request was pending.
          }
        }
        const messageId = message.id;
        for (const handler of messageHandlers) {
          if (handler(message.request, sender, respond) || responded) return;
        }
        respond();
      });
    }
    for (const listener of frameListeners) listener(port);
    function updateTab() {
      return enqueue(async () => {
        const settings = await readSettings();
        const peers = [...documents].filter(
          ([, peer]) => peer.tab?.id === tabId,
        );
        await Promise.all(peers.map(([peer]) => notify(peer, settings)));
      });
    }
    port.onDisconnect.addListener(() => {
      documents.delete(port);
      for (const listener of disconnectListeners) listener(sender);
      if (sender.frameId === 0) void updateTab().catch(() => {});
    });
    const notifyConnected =
      sender.frameId === 0
        ? updateTab()
        : enqueue(async () => notify(port, await readSettings()));
    void notifyConnected.catch(() => port.disconnect());
  });
  refresh();

  return {
    enqueue,
    providerToken: () => providerToken,
    providerKeyChanged() {
      providerToken = crypto.randomUUID();
      notifyDocuments();
    },
    handleUi,
    onFrameConnect(listener: (port: chrome.runtime.Port) => void) {
      frameListeners.add(listener);
    },
    onMessage(handler: MessageHandler) {
      chrome.runtime.onMessage.addListener(handler);
      if (import.meta.env.FIREFOX) messageHandlers.add(handler);
    },
    async authorizedPort(port: chrome.runtime.Port) {
      const sender = documents.get(port);
      if (sender)
        return enqueue(async () =>
          authorizedScope(sender, await readSettings(), true),
        );
    },
    onDocumentDisconnect(
      listener: (sender: chrome.runtime.MessageSender) => void,
    ) {
      disconnectListeners.add(listener);
    },
    async authorizedFrame(sender: chrome.runtime.MessageSender) {
      return enqueue(async () =>
        authorizedScope(sender, await readSettings(), true),
      );
    },
    async isAuthorized(sender: chrome.runtime.MessageSender) {
      return enqueue(async () =>
        Boolean(await authorizedScope(sender, await readSettings())),
      );
    },
  };
}
