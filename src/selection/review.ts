import type {
  FieldEdit,
  FieldSnapshot,
  FieldState,
  SelectionBookmark,
} from '../fields/adapter';
import {
  intersectsProtectedSpan,
  isGraphemeRange,
  planFieldEdit,
  sameSelection,
} from '../fields/field-edit';
import { polishSelection } from '../local/style';
import {
  authorizeProviderEdit,
  providerErrorMessage,
  runFrameJob,
} from '../providers/client';
import type { FrameProviderState } from '../providers/messages';
import { rewriteLimit, type RewriteInput } from '../providers/provider';
import {
  defaultLocalPreferences,
  type LocalPreferences,
} from '../settings/local';
import { sameTarget } from '../suggestions/review';

type Operation = RewriteInput['operation'];
type Action = { operation: Operation; tone?: string };

export type SelectionView = {
  range: SelectionBookmark;
  original: string;
  destination?: string;
  cancel: () => void;
} & (
  | {
      mode: 'toolbar';
      pick?: (operation: Operation) => void;
      polish?: () => void;
    }
  | { mode: 'tone'; submit: (tone: string) => void }
  | { mode: 'pending' }
  | { mode: 'error'; message: string; retry: () => void }
  | {
      mode: 'preview';
      replacement: string;
      apply?: () => void;
      copy: () => void;
      retry?: () => void;
      busy: boolean;
      message: string;
    }
);

type WritingPreferences = Pick<LocalPreferences, 'dialect' | 'style'>;

export function createSelectionReview({
  read,
  render,
  replace,
  canReplace,
  copy,
  focusEditor,
  holdLiveChecks,
  signal,
}: {
  read: () => FieldState;
  render: (view?: SelectionView) => void;
  replace: (edit: FieldEdit) => void;
  canReplace: (edit: FieldEdit) => boolean;
  copy: (text: string) => Promise<boolean>;
  focusEditor: () => void;
  holdLiveChecks: (hold: boolean) => void;
  signal: AbortSignal;
}) {
  let provider: FrameProviderState | undefined;
  let { dialect, style }: WritingPreferences = defaultLocalPreferences;
  let session:
    | {
        target: Omit<FieldEdit, 'replacement' | 'selection'> & {
          selection: SelectionBookmark;
        };
        token?: string;
        hidden: boolean;
      }
    | undefined;
  let request: AbortController | undefined;

  function clear() {
    request?.abort();
    request = undefined;
    session = undefined;
    render();
    holdLiveChecks(false);
  }

  function update(snapshot?: FieldSnapshot) {
    const selection = snapshot?.selection;
    if (
      session &&
      snapshot &&
      sameTarget(session.target, snapshot) &&
      sameSelection(snapshot.selection, session.target.selection)
    )
      return;
    if (session) clear();
    if (
      !snapshot ||
      !selection ||
      selection.end - selection.start > rewriteLimit ||
      selection.start === selection.end ||
      intersectsProtectedSpan(snapshot, selection) ||
      !isGraphemeRange(snapshot.text, selection)
    )
      return;
    const original = snapshot.text.slice(selection.start, selection.end);
    if (!original.trim() || !original.isWellFormed()) return;
    const polished = polishSelection(snapshot.text, selection, style);
    const profile = provider?.profile;
    const token = profile ? provider?.token : undefined;
    if (polished === original && !profile) return;
    const target = {
      fieldId: snapshot.fieldId,
      revision: snapshot.revision,
      start: selection.start,
      end: selection.end,
      original,
      selection,
    };
    const saved = {
      target,
      token: provider?.token,
      hidden: false,
    };
    session = saved;
    const current = () => {
      if (
        signal.aborted ||
        session !== saved ||
        saved.hidden ||
        saved.token !== provider?.token
      )
        return;
      const live = read();
      if (
        live.kind === 'snapshot' &&
        sameTarget(target, live.snapshot) &&
        sameSelection(live.snapshot.selection, selection) &&
        live.snapshot.text.slice(target.start, target.end) === original
      )
        return live.snapshot;
    };
    function cancel() {
      if (session !== saved) return;
      saved.hidden = true;
      request?.abort();
      request = undefined;
      focusEditor();
      render();
      holdLiveChecks(false);
    }
    const base = {
      range: selection,
      original,
      destination: profile?.baseUrl,
      cancel,
    };
    render({
      ...base,
      mode: 'toolbar',
      pick: token
        ? (operation) => {
            if (!current()) return;
            if (operation === 'change-tone') {
              render({
                ...base,
                mode: 'tone',
                submit: (tone) => void run({ operation, tone }, token),
              });
            } else void run({ operation }, token);
          }
        : undefined,
      polish:
        polished !== original
          ? () => {
              if (!current()) return;
              holdLiveChecks(true);
              showPreview(polished, current);
            }
          : undefined,
    });

    function showPreview(
      replacement: string,
      relevant: () => FieldSnapshot | undefined,
      remote?: {
        token: string;
        retry: () => void;
        error: (message: string) => void;
      },
    ) {
      const edit = { ...target, replacement };
      const snapshot = relevant();
      if (!snapshot || !planFieldEdit(snapshot, edit)) return;
      let busy = false;
      let message = '';
      const preview = () =>
        render({
          ...base,
          mode: 'preview',
          replacement,
          busy,
          retry: remote?.retry,
          message,
          apply: canReplace(edit) ? () => void apply() : undefined,
          copy: () => void copyResult(),
        });
      async function copyResult() {
        if (busy || !relevant()) return;
        busy = true;
        preview();
        const copied = await copy(replacement);
        if (!relevant()) return;
        message = copied ? 'Rewrite copied.' : 'Could not copy the rewrite.';
        busy = false;
        preview();
      }
      async function apply() {
        if (busy || !relevant()) return;
        if (remote) {
          busy = true;
          preview();
          const allowed = await authorizeProviderEdit(remote.token, false);
          if (!relevant()) return;
          if (!allowed)
            return remote.error(
              'Provider access changed. Select the text again to rewrite it.',
            );
        }
        saved.hidden = true;
        replace(edit);
        render();
        holdLiveChecks(false);
      }
      preview();
    }

    async function run(action: Action, token: string) {
      if (!current()) return;
      request?.abort();
      const controller = new AbortController();
      const timeout = AbortSignal.timeout(25_000);
      request = controller;
      holdLiveChecks(true);
      render({ ...base, mode: 'pending' });
      const retry = () => void run(action, token);
      const relevant = () =>
        !controller.signal.aborted && request === controller
          ? current()
          : undefined;
      function error(message: string) {
        if (relevant()) render({ ...base, mode: 'error', message, retry });
      }
      try {
        const response = await runFrameJob(
          (jobId) => ({
            version: 1,
            type: 'provider-rewrite',
            payload: {
              jobId,
              fieldId: target.fieldId,
              token,
              input: {
                text: original,
                dialect,
                // A requested tone overrides the everyday style.
                ...(action.operation !== 'change-tone' && { style }),
                ...action,
              },
            },
          }),
          AbortSignal.any([controller.signal, timeout]),
        );
        if (!relevant()) return;
        if (timeout.aborted) return error(providerErrorMessage.timeout);
        if (response?.type !== 'provider-rewrite')
          return error(providerErrorMessage.connectivity);
        if (!response.payload.ok)
          return error(providerErrorMessage[response.payload.error]);
        const { replacement } = response.payload.value;
        if (replacement === original)
          return error('The provider returned the selection unchanged.');
        showPreview(replacement, relevant, { token, retry, error });
      } catch {
        error(
          timeout.aborted
            ? providerErrorMessage.timeout
            : providerErrorMessage.connectivity,
        );
      }
    }
  }

  function refresh() {
    const live = read();
    update(live.kind === 'snapshot' ? live.snapshot : undefined);
  }
  signal.addEventListener('abort', clear, { once: true });
  return {
    update,
    setProvider(next: FrameProviderState) {
      if (
        provider?.token === next.token &&
        provider.profile?.id === next.profile?.id
      )
        return;
      provider = next;
      clear();
      refresh();
    },
    setPreferences(next: WritingPreferences) {
      if (dialect === next.dialect && style === next.style) return;
      ({ dialect, style } = next);
      clear();
      refresh();
    },
  };
}
