import type {
  FieldAdapter,
  FieldEdit,
  FieldSnapshot,
  FieldState,
} from './adapter';
import { closestComposed, deepActiveElement } from './dom-focus';
import { copyPlainText } from './clipboard';
import { inverseFieldEdit, planFieldEdit } from './field-edit';
import { createNativeAdapter, inactiveField } from './native-adapter';
import { isNativeControl } from './native-policy';
import { createRichAdapter, getRichControl } from './rich-adapter';
import { siteFieldRules } from './site-field-rules';
import type { createFieldOverlay } from '../overlay/field-overlay';
import type { createContextCache } from '../contextual/cache';
import { createContextReview } from '../contextual/review';
import type { FrameProviderState } from '../providers/messages';
import { authorizeProviderEdit } from '../providers/client';
import { createSelectionReview } from '../selection/review';
import { createLocalReview, requestLocal } from '../local/review';
import {
  defaultLocalPreferences,
  dictionaryWord,
  type LocalPreferences,
} from '../settings/local';
import { createToneReview } from '../tone/review';
import type { SuggestionCandidate } from '../suggestions/model';
import type { PanelAction, PanelField } from '../panel/messages';
import {
  followCandidates,
  sameTarget,
  mergeReview,
  shiftCandidates,
  textChange,
  type ReviewCandidate,
  type ReviewTarget,
} from '../suggestions/review';

/** Own the focused field and drop its text when focus or site access leaves. */
export function startFieldController(
  document: Document,
  overlay: ReturnType<typeof createFieldOverlay>,
  cache: ReturnType<typeof createContextCache>,
  panel: {
    focus(editable: boolean, outside?: boolean): void;
    publish(field?: PanelField): void;
  },
) {
  const rules = siteFieldRules(document.location.hostname);
  const excludes = (element: Element) =>
    (rules.excludedControls && element.matches(rules.excludedControls)) ||
    (rules.protectedContent &&
      closestComposed(element, rules.protectedContent));
  function editableControl(element: Element | null) {
    if (!element || excludes(element)) return null;
    return isNativeControl(element) ? element : getRichControl(element, rules);
  }

  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  const fieldPrefix = crypto.getRandomValues(new Uint32Array(2)).join('-');
  let nextFieldId = 0;
  let focusedRoots: ShadowRoot[] = [];
  let rootListeners = new AbortController();
  let state: FieldState = inactiveField;
  let preferences: LocalPreferences | undefined;
  let provider: FrameProviderState | undefined;
  let lastControl: HTMLElement | undefined;
  let watching = false;
  let active:
    | {
        control: HTMLElement;
        stop: () => void;
        setPreferences: (preferences: LocalPreferences) => void;
        setProvider: (provider: FrameProviderState) => void;
        publish: () => void;
        clearHighlight: () => void;
        syncTone: () => void;
        panelAction: (action: PanelAction) => Promise<string>;
        present: (
          target: ReviewTarget,
          candidates: readonly SuggestionCandidate[],
        ) => boolean;
      }
    | undefined;

  const overlayOwnsFocus = () =>
    (document.hasFocus() || watching) &&
    document.activeElement === overlay.host;

  function clear() {
    active?.stop();
    active = undefined;
    state = inactiveField;
    if (watching) panel.publish();
  }

  function syncFocus(event?: Event) {
    if (events.signal.aborted) return;
    if (overlayOwnsFocus() && active?.control.isConnected) return;
    const roots: ShadowRoot[] = [];
    const focused = document.hasFocus();
    const control =
      focused || watching
        ? editableControl(deepActiveElement(document, roots))
        : null;
    if (
      focused &&
      (event?.type === 'focusin' ||
        (event?.type === 'focus' && control) ||
        control !== lastControl)
    ) {
      const outside =
        !control && !(document.activeElement instanceof HTMLIFrameElement);
      if (control || outside || lastControl)
        panel.focus(Boolean(control), outside);
      lastControl = control ?? undefined;
    }
    if (!focused && control !== lastControl) {
      clear();
      return;
    }
    if (
      roots.length !== focusedRoots.length ||
      roots.some((root, index) => root !== focusedRoots[index])
    ) {
      rootListeners.abort();
      rootListeners = new AbortController();
      const signal = rootListeners.signal;
      focusedRoots = roots;
      for (const root of roots) {
        root.addEventListener('focusin', syncFocus, { signal, capture: true });
        root.addEventListener('focusout', deferFocus, {
          signal,
          capture: true,
        });
      }
    }
    if (control === active?.control) return;
    clear();
    if (!control) return;
    const lifetime = new AbortController();
    const ownsFocus = () =>
      !excludes(control) &&
      (overlayOwnsFocus() ||
        ((document.hasFocus() || (watching && lastControl === control)) &&
          editableControl(deepActiveElement(document)) === control));
    const id = `field-${fieldPrefix}-${++nextFieldId}`;
    const adapter: FieldAdapter = isNativeControl(control)
      ? createNativeAdapter(control, id, ownsFocus, lifetime.signal)
      : createRichAdapter(control, id, ownsFocus, lifetime.signal, rules);
    let reviewed: ReviewTarget | undefined;
    let reviewedText = '';
    let localCandidates: SuggestionCandidate[] = [];
    let contextualCandidates: ReviewCandidate[] = [];
    let dismissed: SuggestionCandidate[] = [];
    const dismissedContext = new Set<string>();
    let inverse: FieldEdit | undefined;
    let editing = false;
    let panelEditing = false;
    let current: readonly ReviewCandidate[] = [];
    let nextItemId = 0;
    let itemIds = new Map<string, string>();
    const key = ({ start, end, replacement }: SuggestionCandidate) =>
      JSON.stringify([start, end, replacement]);
    const review = overlay.bind(control, adapter, () => {
      const live = adapter.read();
      if (
        reviewed &&
        live.kind === 'snapshot' &&
        sameTarget(reviewed, live.snapshot)
      )
        return live.snapshot;
    });
    function publish() {
      if (!watching) return;
      const live = adapter.read();
      if (live.kind !== 'snapshot') {
        panel.publish();
        return;
      }
      const { fieldId, revision } = live.snapshot;
      const previous = itemIds;
      itemIds = new Map();
      const items =
        reviewed && sameTarget(reviewed, live.snapshot)
          ? current.map((item) => {
              const { start, original, replacement, category, reason } = item;
              const identity = JSON.stringify([revision, item]);
              const id = previous.get(identity) ?? String(++nextItemId);
              itemIds.set(identity, id);
              const applicable =
                adapter.canReplace?.({ ...item, fieldId, revision }) !== false;
              return {
                id,
                start,
                original,
                replacement,
                category,
                reason,
                applicable,
              };
            })
          : [];
      panel.publish({
        fieldId,
        revision,
        items,
        tone: tone.view(live.snapshot),
      });
    }

    function setSuggestions(next: readonly ReviewCandidate[]) {
      current = next;
      review.update(next);
      publish();
    }

    function updateReview() {
      const hidden = new Set(dismissed.map(key));
      const live = adapter.read();
      if (
        live.kind !== 'snapshot' ||
        !reviewed ||
        !sameTarget(reviewed, live.snapshot)
      ) {
        setSuggestions([]);
        return;
      }
      setSuggestions(
        mergeReview(
          live.snapshot,
          localCandidates.filter((item) => !hidden.has(key(item))),
          contextualCandidates.filter(
            (item) =>
              !hidden.has(key(item)) &&
              !dismissedContext.has(item.fingerprint ?? ''),
          ),
        ),
      );
    }

    /** Keep suggestions for the parts of the draft that this change did not touch. */
    function follow(snapshot: FieldSnapshot) {
      const change = textChange(reviewedText, snapshot.text);
      const carry = <T extends SuggestionCandidate>(items: readonly T[]) =>
        followCandidates(items, change, snapshot.text);
      reviewed = snapshot;
      reviewedText = snapshot.text;
      localCandidates = carry(localCandidates);
      contextualCandidates = carry(contextualCandidates);
      dismissed = carry(dismissed);
      inverse = undefined;
      updateReview();
      review.finishEdit();
    }

    function invalidate() {
      reviewed = undefined;
      localCandidates = [];
      contextualCandidates = [];
      dismissed = [];
      inverse = undefined;
      review.setProviderStatus('');
      setSuggestions([]);
      review.finishEdit();
    }

    async function apply(edit: FieldEdit, undo = false, label = 'correction') {
      const replace = undo ? adapter.undo : adapter.replace;
      if (!replace || editing || lifetime.signal.aborted) return;
      editing = true;
      const result = await replace(edit);
      editing = false;
      if (lifetime.signal.aborted) return;
      if (result.kind !== 'applied') {
        const live = adapter.read();
        if (
          !reviewed ||
          live.kind !== 'snapshot' ||
          !sameTarget(reviewed, live.snapshot)
        )
          invalidate();
        review.finishEdit(
          undo
            ? `This ${label} can no longer be undone.`
            : `Could not apply this ${label}.`,
        );
        return undefined;
      }
      if (!reviewed || !sameTarget(reviewed, result.snapshot)) {
        localCandidates = shiftCandidates(
          localCandidates,
          edit,
          result.snapshot,
        );
        contextualCandidates = [];
      }
      reviewed = result.snapshot;
      reviewedText = result.snapshot.text;
      dismissed = shiftCandidates(dismissed, edit, result.snapshot);
      inverse =
        !undo && result.method === 'fallback'
          ? inverseFieldEdit(edit, result.snapshot)
          : undefined;
      const savedInverse = inverse;
      updateReview();
      review.finishEdit(
        savedInverse
          ? `${label[0]!.toUpperCase()}${label.slice(1)} applied.`
          : '',
        savedInverse && (() => void apply(savedInverse, true, label)),
      );
      return result.snapshot;
    }

    function dismiss(suggestion: ReviewCandidate) {
      for (const item of [suggestion, ...(suggestion.alternatives ?? [])]) {
        if (item.fingerprint) {
          if (dismissedContext.size >= 128) {
            const oldest = dismissedContext.values().next().value;
            if (oldest) dismissedContext.delete(oldest);
          }
          dismissedContext.add(item.fingerprint);
        }
        dismissed.push(item);
        for (const duplicate of contextualCandidates) {
          if (duplicate.fingerprint && key(duplicate) === key(item))
            dismissedContext.add(duplicate.fingerprint);
        }
      }
      updateReview();
    }
    review.onDismiss(dismiss);

    async function panelAction(action: PanelAction): Promise<string> {
      const stale = 'The draft changed. Review the latest suggestions.';
      const live = adapter.read();
      if (
        !watching ||
        editing ||
        panelEditing ||
        live.kind !== 'snapshot' ||
        !sameTarget(action, live.snapshot)
      )
        return stale;
      if (action.kind === 'tone-summary') {
        if (tone.view(live.snapshot)?.provider?.token !== action.token)
          return 'Provider access changed. Confirm the destination again.';
        void tone.run(live.snapshot, action.token);
        return '';
      }
      if (!reviewed || !sameTarget(reviewed, action)) return stale;
      const find = (id: string) =>
        current.find(
          (item) => itemIds.get(JSON.stringify([action.revision, item])) === id,
        );
      if (action.kind !== 'accept-group') {
        const item = find(action.id);
        if (!item) return stale;
        if (action.kind === 'navigate') {
          review.reveal(item);
          return 'Suggestion highlighted in the draft.';
        }
        if (action.kind === 'dismiss') {
          dismiss(item);
          return 'Suggestion dismissed.';
        }
      }
      const items =
        action.kind === 'accept-group'
          ? action.ids.map(find)
          : [find(action.id)];
      const suggestions = items.filter(
        (item): item is ReviewCandidate =>
          !!item &&
          (action.kind !== 'accept-group' || item.category === action.category),
      );
      if (suggestions.length !== items.length) return stale;
      let expected = live.snapshot;
      let applied = 0;
      panelEditing = true;
      try {
        for (const item of suggestions.sort((a, b) => b.start - a.start)) {
          if (
            item.providerToken &&
            !(await authorizeProviderEdit(item.providerToken, true))
          )
            break;
          const now = adapter.read();
          if (
            !watching ||
            now.kind !== 'snapshot' ||
            !sameTarget(expected, now.snapshot)
          )
            break;
          const edit = {
            ...item,
            fieldId: expected.fieldId,
            revision: expected.revision,
          };
          if (
            !planFieldEdit(now.snapshot, edit) ||
            adapter.canReplace?.(edit) === false
          )
            break;
          const result = await apply(edit);
          if (!result) break;
          expected = result;
          applied++;
        }
      } finally {
        panelEditing = false;
      }
      if (applied === suggestions.length)
        return applied === 1
          ? 'Suggestion accepted.'
          : `${applied} suggestions accepted.`;
      return applied
        ? `Accepted ${applied} of ${suggestions.length} suggestions. Review the latest draft.`
        : 'Could not apply this correction. Review the latest draft.';
    }
    review.onDictionary(async (edit) => {
      const live = adapter.read();
      if (live.kind !== 'snapshot' || !planFieldEdit(live.snapshot, edit))
        return;
      try {
        const result = await requestLocal({
          version: 1,
          type: 'dictionary-word',
          payload: { word: edit.original, add: true },
        });
        if (result?.type !== 'local-preferences') throw new Error();
        if (lifetime.signal.aborted) return;
        localCandidates = localCandidates.filter(
          (item) =>
            item.category !== 'spelling' ||
            !result.payload.dictionary.includes(
              dictionaryWord(item.original) ?? '',
            ),
        );
        local.setPreferences(result.payload);
        contextual.setPreferences(result.payload);
        updateReview();
        review.finishEdit('Word added to your dictionary.');
      } catch {
        if (!lifetime.signal.aborted)
          review.finishEdit('Could not add this word.');
      }
    });
    review.onAction(async (edit, copy, token) => {
      if (token && !(await authorizeProviderEdit(token, true))) {
        if (!lifetime.signal.aborted)
          review.finishEdit('Live checking access changed.');
        return;
      }
      if (!copy) {
        await apply(edit);
        return;
      }
      const live = adapter.read();
      if (live.kind !== 'snapshot' || !planFieldEdit(live.snapshot, edit)) {
        review.finishEdit('Could not copy this correction.');
        return;
      }
      const copied = await copyPlainText(document, edit.replacement);
      if (!lifetime.signal.aborted)
        review.finishEdit(
          copied ? 'Correction copied.' : 'Could not copy this correction.',
        );
    });
    function present(
      target: ReviewTarget,
      incoming: readonly SuggestionCandidate[],
    ) {
      const live = adapter.read();
      if (
        editing ||
        lifetime.signal.aborted ||
        live.kind !== 'snapshot' ||
        !sameTarget(target, live.snapshot)
      )
        return false;
      if (!reviewed || !sameTarget(reviewed, live.snapshot)) dismissed = [];
      reviewed = { fieldId: target.fieldId, revision: target.revision };
      reviewedText = live.snapshot.text;
      localCandidates = [...incoming];
      updateReview();
      return true;
    }
    const local = createLocalReview(
      present,
      (snapshot, uncertain) => contextual.setUncertain(snapshot, uncertain),
      lifetime.signal,
    );
    const contextual = createContextReview(
      cache,
      review.visibleRanges,
      (target, incoming, status) => {
        const live = adapter.read();
        if (live.kind !== 'snapshot' || !sameTarget(target, live.snapshot))
          return;
        if (!reviewed || !sameTarget(reviewed, target)) localCandidates = [];
        reviewed = target;
        reviewedText = live.snapshot.text;
        contextualCandidates = [...incoming];
        review.setProviderStatus(status);
        if (!editing) updateReview();
      },
      lifetime.signal,
    );
    let selectionHolding = false;
    let toneHolding = false;
    const tone = createToneReview({
      read: adapter.read,
      publish,
      holdLiveChecks(hold) {
        toneHolding = hold;
        contextual.setPaused(selectionHolding || toneHolding);
      },
    });
    let { dialect, style } = preferences ?? defaultLocalPreferences;
    function syncTone() {
      const live = watching && adapter.read();
      tone.update(
        live && live.kind === 'snapshot' ? live.snapshot : undefined,
        dialect,
        provider,
      );
    }
    const selection = createSelectionReview({
      read: adapter.read,
      render: review.showSelection,
      replace: (edit) => void apply(edit, false, 'rewrite'),
      canReplace: (edit) => !editing && adapter.canReplace?.(edit) !== false,
      copy: (text) => copyPlainText(document, text),
      focusEditor: review.focusEditor,
      holdLiveChecks(hold) {
        selectionHolding = hold;
        contextual.setPaused(selectionHolding || toneHolding);
        if (hold) {
          review.setProviderStatus('');
          updateReview();
        }
      },
      signal: lifetime.signal,
    });
    if (preferences) local.setPreferences(preferences);
    if (preferences) contextual.setPreferences(preferences);
    if (preferences) selection.setPreferences(preferences);
    if (provider) contextual.setProvider(provider);
    if (provider) selection.setProvider(provider);
    const stop = adapter.observe((next) => {
      state = next;
      if (
        !editing &&
        (reviewed || inverse) &&
        (next.kind !== 'snapshot' ||
          (reviewed && !sameTarget(reviewed, next.snapshot)) ||
          (inverse && !sameTarget(inverse, next.snapshot)))
      ) {
        if (
          reviewed &&
          next.kind === 'snapshot' &&
          reviewed.fieldId === next.snapshot.fieldId
        )
          follow(next.snapshot);
        else invalidate();
      }
      local.setSnapshot(next.kind === 'snapshot' ? next.snapshot : undefined);
      contextual.setSnapshot(
        next.kind === 'snapshot' ? next.snapshot : undefined,
      );
      selection.update(next.kind === 'snapshot' ? next.snapshot : undefined);
      syncTone();
      publish();
      if (!control.isConnected || !ownsFocus()) queueMicrotask(syncFocus);
    });
    active = {
      control,
      setPreferences(next) {
        if (dialect !== next.dialect || style !== next.style) {
          ({ dialect, style } = next);
          reviewed = undefined;
          localCandidates = [];
          contextualCandidates = [];
          review.setProviderStatus('');
          setSuggestions([]);
          syncTone();
        }
        local.setPreferences(next);
        contextual.setPreferences(next);
        selection.setPreferences(next);
      },
      setProvider(next) {
        contextual.setProvider(next);
        selection.setProvider(next);
        syncTone();
      },
      stop() {
        lifetime.abort();
        tone.clear();
        stop();
        review.dispose();
      },
      present,
      publish,
      clearHighlight: () => review.reveal(),
      syncTone,
      panelAction,
    };
  }

  function deferFocus() {
    setTimeout(syncFocus, 0);
  }
  document.addEventListener('focusin', syncFocus, options);
  document.addEventListener('focusout', deferFocus, options);
  document.defaultView?.addEventListener('focus', syncFocus, options);
  document.defaultView?.addEventListener('blur', deferFocus, options);
  syncFocus();
  return {
    read: () => state,
    setPreferences(next: LocalPreferences) {
      preferences = next;
      active?.setPreferences(next);
    },
    setProvider(next: FrameProviderState) {
      if (provider?.token !== next.token || !next.live) cache.clear();
      provider = next;
      active?.setProvider(next);
    },
    present: (
      target: ReviewTarget,
      candidates: readonly SuggestionCandidate[],
    ) => active?.present(target, candidates) ?? false,
    watchPanel(enabled: boolean) {
      watching = enabled;
      if (!enabled) active?.clearHighlight();
      syncFocus();
      active?.syncTone();
      if (enabled) active?.publish();
    },
    panelAction: (action: PanelAction) =>
      active?.panelAction(action) ??
      Promise.resolve('Select an editor to review it.'),
    dispose() {
      events.abort();
      rootListeners.abort();
      clear();
      if (lastControl) panel.focus(false);
    },
  };
}
