import type { FieldSnapshot, FieldState } from '../fields/adapter';
import type { PanelTone } from '../panel/messages';
import { providerErrorMessage, runFrameJob } from '../providers/client';
import type { FrameProviderState } from '../providers/messages';
import type { Dialect } from '../providers/provider';
import { sameTarget } from '../suggestions/review';
import { readToneDraft } from './draft';

export function createToneReview({
  read,
  publish,
  holdLiveChecks,
}: {
  read: () => FieldState;
  publish: () => void;
  holdLiveChecks: (hold: boolean) => void;
}) {
  let snapshot: FieldSnapshot | undefined;
  let provider: FrameProviderState | undefined;
  let dialect: Dialect = 'en-US';
  let draft: ReturnType<typeof readToneDraft> | undefined;
  let result: PanelTone['result'];
  let request: AbortController | undefined;

  function clear() {
    const pending = request;
    request = undefined;
    pending?.abort();
    result = undefined;
    if (pending) holdLiveChecks(false);
  }

  function view(target: FieldSnapshot): PanelTone | undefined {
    if (!draft || !snapshot || !sameTarget(snapshot, target)) return;
    if (draft.kind === 'short')
      return { note: 'Write at least eight words for a tone summary.' };
    if (draft.kind === 'long')
      return { note: 'Tone summary supports drafts up to 4,000 characters.' };
    if (!provider?.profile)
      return { note: 'Choose a connected provider in OpenQuill options.' };
    return {
      provider: {
        token: provider.token,
        destination: provider.profile.baseUrl,
      },
      result,
    };
  }

  async function run(target: FieldSnapshot, token: string) {
    const state = read();
    if (
      request ||
      !snapshot ||
      !sameTarget(snapshot, target) ||
      state.kind !== 'snapshot' ||
      !sameTarget(target, state.snapshot) ||
      !provider?.profile ||
      token !== provider.token ||
      draft?.kind !== 'draft'
    )
      return;
    const controller = new AbortController();
    const input = { text: draft.text, dialect };
    request = controller;
    holdLiveChecks(true);
    result = { status: 'pending' };
    publish();
    try {
      const response = await runFrameJob(
        (jobId) => ({
          version: 1,
          type: 'provider-tone-summary',
          payload: { jobId, fieldId: target.fieldId, token, input },
        }),
        controller.signal,
      );
      if (request !== controller) return;
      result =
        response?.type === 'provider-tone-summary'
          ? response.payload.ok
            ? response.payload.value
            : {
                status: 'error',
                message: providerErrorMessage[response.payload.error],
              }
          : { status: 'error', message: providerErrorMessage.connectivity };
    } catch {
      if (request === controller)
        result = {
          status: 'error',
          message: providerErrorMessage.connectivity,
        };
    } finally {
      if (request === controller) {
        request = undefined;
        holdLiveChecks(false);
        publish();
      }
    }
  }

  return {
    clear,
    view,
    run,
    update(
      next: FieldSnapshot | undefined,
      nextDialect: Dialect,
      nextProvider?: FrameProviderState,
    ) {
      if (
        dialect === nextDialect &&
        provider?.token === nextProvider?.token &&
        provider?.profile?.baseUrl === nextProvider?.profile?.baseUrl &&
        ((!snapshot && !next) ||
          (snapshot && next && sameTarget(snapshot, next)))
      )
        return;
      clear();
      snapshot = next;
      dialect = nextDialect;
      provider = nextProvider;
      draft = next && readToneDraft(next);
      publish();
    },
  };
}
