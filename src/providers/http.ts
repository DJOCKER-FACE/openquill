import { isRecord } from '../messages';
import { parseDestination } from './profiles';
import type {
  ProviderError,
  ProviderFailure,
  ProviderResult,
} from './provider';

export function failure(error: ProviderError): ProviderFailure {
  return { ok: false, error };
}

export async function readBounded(response: Response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > 512_000) {
        void reader.cancel().catch(() => {});
        return;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function retryAfter(header: string | null) {
  if (!header) return;
  const ms = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  if (Number.isFinite(ms))
    return Math.max(0, Math.min(ms, 24 * 60 * 60 * 1000));
}

function httpError(
  response: Response,
  payload: unknown,
  text: string | undefined,
): ProviderFailure {
  const reported = isRecord(payload) ? payload.error : undefined;
  const error = isRecord(reported) ? reported : {};
  const status =
    response.ok && typeof error.code === 'number'
      ? error.code
      : response.status;
  const detail = [
    error.code,
    error.type,
    error.param,
    error.message,
    isRecord(payload) ? payload.message : undefined,
    typeof reported === 'string' ? reported : undefined,
    payload === undefined ? text : undefined,
  ]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .toLowerCase()
    .replaceAll('_', ' ');
  if (
    /content filter|content policy violation|moderation block|blocked by moderation/.test(
      detail,
    )
  )
    return failure('refusal');
  if (status === 401 || status === 403) return failure('auth');
  if (status === 429)
    return {
      ...failure('rate-limit'),
      retryAfterMs: retryAfter(response.headers.get('retry-after')),
    };
  if (
    [400, 422].includes(status) &&
    /max completion tokens/.test(detail) &&
    /unsupported|unrecognized|unknown|not supported|extra inputs|not permitted/.test(
      detail,
    )
  )
    return failure('token-limit-parameter');
  if (
    [400, 404, 422].includes(status) &&
    /response format|output config|json schema|json object|structured output|required parameters|requested parameters/.test(
      detail,
    )
  )
    return failure('capability');
  if (
    /\b(?:unknown|invalid|unavailable|not a valid) model\b|\bmodel\b.{0,100}(?:not found|does not exist|not installed|not available|not loaded|not supported|no access)|no (?:models? (?:are )?loaded|endpoints found for)/.test(
      detail,
    ) ||
    (status === 404 && /\bmodel\b/.test(detail))
  )
    return failure('model-unavailable');
  return failure('connectivity');
}

type Endpoint = 'chat/completions' | 'v1/messages' | 'messages';
export type ProviderFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export async function requestJson(
  baseUrl: string,
  endpoint: Endpoint,
  headers: Record<string, string>,
  caller: AbortSignal,
  timeout: AbortSignal,
  body: object,
  fetcher: ProviderFetch = fetch,
): Promise<ProviderResult<unknown>> {
  const destination = parseDestination(baseUrl);
  if (!destination) return failure('profile');
  const url = new URL(`${destination.baseUrl}/${endpoint}`);
  if (url.origin !== destination.origin) return failure('profile');
  const signal = AbortSignal.any([caller, timeout]);
  try {
    const response = await fetcher(url.href, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      signal,
    });
    if (
      response.type === 'opaqueredirect' ||
      (response.status >= 300 && response.status < 400)
    ) {
      void response.body?.cancel().catch(() => {});
      return failure('redirect');
    }
    const text = await readBounded(response);
    let value: unknown;
    try {
      if (text) value = JSON.parse(text);
    } catch {
      if (response.ok) return failure('malformed-output');
    }
    if (!response.ok || (isRecord(value) && value.error))
      return httpError(response, value, text);
    return value === undefined
      ? failure('malformed-output')
      : { ok: true, value };
  } catch {
    if (caller.aborted) return failure('cancelled');
    if (timeout.aborted) return failure('timeout');
    return failure('connectivity');
  }
}
