import type { ProviderRequest, ProviderResponse } from './messages';
import type { ProviderError } from './provider';
import { sendExtensionMessage } from '../sites/frame-messages';

export async function sendProviderRequest(
  request: ProviderRequest,
): Promise<ProviderResponse> {
  const response: ProviderResponse | undefined =
    await sendExtensionMessage<ProviderResponse>(request);
  if (!response)
    throw new Error('The extension worker did not respond. Try again.');
  if (response.type === 'provider-error')
    throw new Error(response.payload.message);
  return response;
}

export async function runFrameJob(
  makeRequest: (jobId: string) => ProviderRequest,
  signal: AbortSignal,
) {
  const jobId = crypto.randomUUID();
  let finishAbort: () => void;
  const aborted = new Promise<undefined>((resolve) => {
    finishAbort = () => resolve(undefined);
  });
  function cancel() {
    void sendExtensionMessage({
      version: 1,
      type: 'provider-cancel',
      payload: { jobId },
    } satisfies ProviderRequest).catch(() => {});
    finishAbort();
  }
  if (signal.aborted) return;
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const response = await Promise.race([
      sendProviderRequest(makeRequest(jobId)),
      aborted,
    ]);
    if (!signal.aborted) return response;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export async function authorizeProviderEdit(token: string, live: boolean) {
  try {
    const response = await sendProviderRequest({
      version: 1,
      type: 'provider-authorize-edit',
      payload: { token, live },
    });
    return (
      response.type === 'provider-authorize-edit' && response.payload.allowed
    );
  } catch {
    return false;
  }
}

export const providerErrorMessage: Record<ProviderError, string> = {
  busy: 'The provider is working on another request. Try again shortly.',
  auth: 'Check the API key and its access to this provider.',
  connectivity:
    'Could not reach the provider. Check the base URL and server availability.',
  capability: 'This model could not provide a supported JSON response.',
  'rate-limit': 'The provider is limiting requests. Wait and try again.',
  timeout: 'The provider timed out. Check the server or try a faster model.',
  'malformed-output':
    'The model responded with invalid JSON or an incomplete result. Try a different model.',
  cancelled: 'The request was cancelled. Check that access is still enabled.',
  permission:
    'Allow browser access to this provider in OpenQuill options and try again.',
  redirect:
    'The destination redirected the request. Enter the final API base URL.',
  refusal: 'The model declined the request. Try a different model.',
  'model-unavailable':
    'The model is unavailable. Check the model ID or choose another model.',
  'token-limit-parameter': 'The server rejected the completion token limit.',
  consent: 'Allow live checks for this site in the OpenQuill popup.',
  profile: 'Choose an active provider profile in OpenQuill options.',
};
