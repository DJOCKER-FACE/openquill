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
import { parseLocalPreferences } from '../settings/local';
import { deepActiveElement } from '../fields/dom-focus';
import { bindFrameMessaging } from './frame-messages';

type SiteAgentScope = typeof globalThis & {
  openQuillSiteAgent?: {
    /** Connect if someone is writing here. False once the extension was replaced. */
    wake(): boolean;
    readField(): FieldState;
    presentSuggestions(
      target: ReviewTarget,
      candidates: readonly SuggestionCandidate[],
    ): boolean;
  };
};

/** True when the focus is somewhere people write, or in a frame that may hold it. */
function canWriteHere() {
  const focused = deepActiveElement(document);
  return (
    focused instanceof HTMLIFrameElement ||
    focused instanceof HTMLInputElement ||
    focused instanceof HTMLTextAreaElement ||
    (focused instanceof HTMLElement && focused.isContentEditable)
  );
}

/** One isolated-world owner per document, also when Chrome injects the file twice. */
export function startSiteAgent() {
  const scope = globalThis as SiteAgentScope;
  if (scope.openQuillSiteAgent?.wake()) return;
  const { runtime } = chrome;
  const lifetime = new AbortController();

  let attached: HTMLElement | undefined;
  let fields: ReturnType<typeof startFieldController> | undefined;
  let port: chrome.runtime.Port | undefined;
  let reconnect: number | undefined;
  let published: string | undefined;
  const cache = createContextCache();
  scope.openQuillSiteAgent = {
    wake() {
      if (runtime.id) wake();
      else retire();
      return Boolean(runtime.id);
    },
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

  /** The extension was reloaded or removed: leave the page to its replacement. */
  function retire() {
    window.clearTimeout(reconnect);
    lifetime.abort();
    port = undefined;
    setEnabled(false);
  }

  /** Pages without a focused text field stay disconnected, so the extension can sleep. */
  function wake() {
    if (!port && canWriteHere()) connect();
  }

  function connect() {
    window.clearTimeout(reconnect);
    if (port) return;
    if (!runtime.id) {
      retire();
      return;
    }
    try {
      const connection = runtime.connect({ name: sitePort });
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
          message.type === 'local-preferences'
        ) {
          const preferences = parseLocalPreferences(message.payload);
          if (preferences) fields?.setPreferences(preferences);
        } else if (
          isRecord(message) &&
          message.version === 1 &&
          message.type === 'frame-provider' &&
          isRecord(message.payload)
        )
          fields?.setProvider(message.payload as FrameProviderState);
      });
      connection.onDisconnect.addListener(() => {
        void runtime.lastError;
        if (port !== connection) return;
        const wasEnabled = Boolean(attached);
        port = undefined;
        setEnabled(false);
        // A sleeping or replaced worker can drop the port. Reauthorize before reattaching.
        if (!runtime.id) retire();
        else if (wasEnabled && document.visibilityState === 'visible')
          reconnect = window.setTimeout(wake, 500);
      });
    } catch {
      setEnabled(false);
    }
  }

  const options = { capture: true, signal: lifetime.signal };
  window.addEventListener(
    'pagehide',
    () => {
      window.clearTimeout(reconnect);
      port?.disconnect();
      port = undefined;
      setEnabled(false);
    },
    options,
  );
  // Focus that moves inside a shadow root stays there, but typing reaches the window.
  // A frame taking focus only shows up here as blur.
  for (const event of ['pageshow', 'focusin', 'focus', 'blur', 'input'])
    window.addEventListener(event, wake, options);
  document.addEventListener('visibilitychange', wake, options);
  // Browsers do not let an extension command use this combination. Firefox only
  // opens its sidebar from a command, so it keeps Alt+Shift+O.
  if (!import.meta.env.FIREFOX)
    window.addEventListener(
      'keydown',
      (event) => {
        if (
          event.code !== 'KeyG' ||
          !event.isTrusted ||
          !event.ctrlKey ||
          !event.shiftKey ||
          event.altKey === event.metaKey ||
          !runtime.id
        )
          return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat)
          void runtime
            .sendMessage({ version: 1, type: 'open-review', payload: null })
            .catch(() => {});
      },
      options,
    );
  wake();
}
