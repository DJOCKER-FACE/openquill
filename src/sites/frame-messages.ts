import { isRecord } from '../messages';

let framePort: chrome.runtime.Port | undefined;
let nextId = 0;
const pending = new Map<number, (response: unknown) => void>();

/** Firefox binds one-shot draft requests to a browser-authenticated document port. */
export function bindFrameMessaging(port: chrome.runtime.Port) {
  if (!import.meta.env.FIREFOX) return;
  framePort = port;
  port.onMessage.addListener((message: unknown) => {
    if (
      framePort !== port ||
      !isRecord(message) ||
      message.type !== 'frame-response' ||
      typeof message.id !== 'number'
    )
      return;
    const finish = pending.get(message.id);
    pending.delete(message.id);
    finish?.(message.response);
  });
  port.onDisconnect.addListener(() => {
    if (framePort !== port) return;
    framePort = undefined;
    for (const finish of pending.values()) finish(undefined);
    pending.clear();
  });
}

export function sendExtensionMessage<T = unknown>(
  request: unknown,
): Promise<T | undefined> {
  const port = import.meta.env.FIREFOX && framePort;
  if (!port) return chrome.runtime.sendMessage(request);
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (response) => resolve(response as T | undefined));
    try {
      port.postMessage({ type: 'frame-request', id, request });
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}
