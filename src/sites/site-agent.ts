import { isRecord, sitePort } from '../messages';
import { startFieldController } from '../fields/field-controller';
import { inactiveField } from '../fields/native-adapter';
import type { FieldState } from '../fields/adapter';
import { createFieldOverlay } from '../overlay/field-overlay';
import type { SuggestionCandidate } from '../suggestions/model';
import type { ReviewTarget } from '../suggestions/review';
import type { FrameProviderState } from '../providers/messages';
import { createContextCache } from '../contextual/cache';
import { parsePanelRequest, type PanelField } from '../panel/messages';
import { bindFrameMessaging } from './frame-messages';

type SiteAgentScope = typeof globalThis & {
  openQuillSiteAgent?: {
    readField(): FieldState;
    presentSuggestions(
      target: ReviewTarget,
      candidates: readonly SuggestionCandidate[],
    ): boolean;
  };
};

/** One isolated-world owner per document, also when Chrome injects the file twice. */
export function startSiteAgent() {
  const scope = globalThis as SiteAgentScope;
  if (scope.openQuillSiteAgent) return;

  let attached: HTMLElement | undefined;
  let fields: ReturnType<typeof startFieldController> | undefined;
  let port: chrome.runtime.Port | undefined;
  let reconnect: number | undefined;
  let published: string | undefined;
  const cache = createContextCache();
  scope.openQuillSiteAgent = {
    readField: () => fields?.read() ?? inactiveField,
    presentSuggestions: (target, candidates) =>
      fields?.present(target, candidates) ?? false,
  };

  function setEnabled(enabled: boolean) {
    if (enabled && !attached) {
      const overlay = createFieldOverlay(document);
      attached = overlay.host;
      fields = startFieldController(document, overlay, cache, {
        focus(editable, outside) {
          port?.postMessage({ type: 'review-focus', editable, outside });
        },
        publish(field?: PanelField) {
          const update = JSON.stringify(field);
          if (published === update) return;
          published = update;
          port?.postMessage({ type: 'review-field', field });
        },
      });
    } else if (!enabled && attached) {
      fields?.dispose();
      fields = undefined;
      attached.remove();
      attached = undefined;
      cache.clear();
    }
  }

  function connect() {
    reconnect = undefined;
    if (port) return;
    try {
      const connection = chrome.runtime.connect({ name: sitePort });
      port = connection;
      bindFrameMessaging(connection);
      connection.onMessage.addListener((message: unknown) => {
        if (
          isRecord(message) &&
          message.type === 'review-watch' &&
          typeof message.enabled === 'boolean'
        ) {
          published = '';
          fields?.watchPanel(message.enabled);
          return;
        }
        const request = parsePanelRequest(message);
        if (request && fields) {
          void fields
            .panelAction(request.action)
            .then((message) => {
              if (port === connection)
                connection.postMessage({
                  type: 'review-result',
                  requestId: request.requestId,
                  message,
                });
            })
            .catch(() => {});
          return;
        }
        if (
          isRecord(message) &&
          message.version === 1 &&
          message.type === 'frame-state' &&
          isRecord(message.payload) &&
          typeof message.payload.enabled === 'boolean'
        )
          setEnabled(message.payload.enabled);
        else if (
          isRecord(message) &&
          message.version === 1 &&
          message.type === 'local-preferences' &&
          isRecord(message.payload) &&
          (message.payload.dialect === 'en-US' ||
            message.payload.dialect === 'en-GB') &&
          Array.isArray(message.payload.dictionary)
        )
          fields?.setPreferences({
            dialect: message.payload.dialect,
            dictionary: message.payload.dictionary,
          });
        else if (
          isRecord(message) &&
          message.version === 1 &&
          message.type === 'frame-provider' &&
          isRecord(message.payload)
        )
          fields?.setProvider(message.payload as FrameProviderState);
      });
      connection.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        port = undefined;
        setEnabled(false);
        // A sleeping or replaced worker can drop the port. Reauthorize before reattaching.
        if (chrome.runtime.id) reconnect = window.setTimeout(connect, 500);
      });
    } catch {
      setEnabled(false);
    }
  }

  window.addEventListener('pagehide', () => {
    window.clearTimeout(reconnect);
    port?.disconnect();
    port = undefined;
    setEnabled(false);
  });
  window.addEventListener('pageshow', connect);
  connect();
}
