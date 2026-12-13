import type { SiteStatus } from './sites/policy';

export const sitePort = 'openquill:site';

/** Versioned, JSON-only envelopes shared by extension contexts. */
export type Envelope<Type extends string, Payload> = {
  version: 1;
  type: Type;
  payload: Payload;
};

type Ping = Envelope<'ping', { nonce: string }>;
export type UiRequest =
  | Envelope<'site-status', { tabId: number }>
  | Envelope<'set-site', { tabId: number; pattern: string; enabled: boolean }>
  | Envelope<'set-paused', { tabId: number; paused: boolean }>;
export type Request =
  | Ping
  | UiRequest
  | Envelope<'frame-status', null>
  | Envelope<'open-review', null>;
export type Response =
  | Envelope<'pong', Ping['payload']>
  | Envelope<'site-state', SiteStatus>
  | Envelope<'frame-state', { enabled: boolean }>
  | Envelope<'error', { message: string }>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseRequest(value: unknown): Request | undefined {
  if (!isRecord(value) || value.version !== 1) return;
  const { type, payload } = value;
  if ((type === 'frame-status' || type === 'open-review') && payload === null) {
    return { version: 1, type, payload };
  }
  if (!isRecord(payload)) return;
  if (type === 'ping') {
    const { nonce } = payload;
    if (typeof nonce === 'string' && nonce.length <= 128)
      return { version: 1, type, payload: { nonce } };
    return;
  }
  const { tabId } = payload;
  if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 0)
    return;
  if (type === 'site-status') return { version: 1, type, payload: { tabId } };
  if (
    type === 'set-site' &&
    typeof payload.pattern === 'string' &&
    typeof payload.enabled === 'boolean'
  ) {
    return {
      version: 1,
      type,
      payload: { tabId, pattern: payload.pattern, enabled: payload.enabled },
    };
  }
  if (type === 'set-paused' && typeof payload.paused === 'boolean') {
    return { version: 1, type, payload: { tabId, paused: payload.paused } };
  }
}
