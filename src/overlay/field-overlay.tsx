import { render } from 'preact';
import type {
  FieldAdapter,
  FieldEdit,
  FieldSnapshot,
  TextRange,
} from '../fields/adapter';
import {
  composedAncestors,
  composedParent,
  deepActiveElement,
} from '../fields/dom-focus';
import {
  clipOverflow,
  createNativeMirror,
  revealRange,
  viewportBounds,
} from '../fields/native-mirror';
import { isNativeControl } from '../fields/native-policy';
import { hitRect, intersect, type Rect } from '../fields/rects';
import type { ReviewCandidate } from '../suggestions/review';
import { dictionaryWord } from '../settings/local';
import theme from '../theme.css?raw';
import css from './overlay.css?raw';
import { Quill } from '../ui/icons';
import { ReviewCard } from './review-card';
import { SelectionTools } from './selection-tools';
import type { SelectionView } from '../selection/review';

/** How long drawing waits for the writer when no mark has moved, and at most. */
const calm = { pause: 250, limit: 2000 };

/** Resting on a word opens its card; leaving gives time to reach the card. */
const hover = { open: 120, close: 300 };

type Mark = { suggestion: ReviewCandidate; rect: Rect };

export function createFieldOverlay(document: Document) {
  const host = document.createElement('div');
  host.setAttribute('data-openquill-host', '');
  host.style.cssText =
    'all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;pointer-events:none !important;';
  const root = host.attachShadow({ mode: 'closed' });
  // A review button's Enter should activate it without reaching page shortcuts.
  for (const type of ['keydown', 'keypress', 'keyup'] as const) {
    host.addEventListener(type, (event) => {
      if (event.key === 'Enter') event.stopPropagation();
    });
  }
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(theme + css);
  root.adoptedStyleSheets = [stylesheet];
  const layer = document.createElement('div');
  layer.className = 'layer';
  const paint = document.createElement('div');
  paint.setAttribute('aria-hidden', 'true');
  const controls = document.createElement('div');
  const selectionControls = document.createElement('div');
  const feedback = document.createElement('div');
  feedback.className = 'feedback';
  feedback.hidden = true;
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const undo = document.createElement('button');
  undo.className = 'action';
  undo.type = 'button';
  undo.textContent = 'Undo';
  feedback.append(status, undo);
  const badge = document.createElement('button');
  badge.className = 'badge';
  badge.type = 'button';
  badge.hidden = true;
  badge.style.display = 'none';
  badge.setAttribute('aria-haspopup', 'dialog');
  badge.setAttribute('aria-keyshortcuts', 'Alt+ArrowDown');
  const icon = document.createElement('span');
  icon.className = 'badge-icon';
  render(<Quill />, icon);
  const count = document.createElement('span');
  badge.append(icon, count);
  layer.append(paint, badge, controls, feedback, selectionControls);
  root.append(layer);
  const mirror = createNativeMirror(root);
  document.documentElement.append(host);

  function bind(
    control: HTMLElement,
    adapter: FieldAdapter,
    read: () => FieldSnapshot | undefined,
  ) {
    const events = new AbortController();
    const capture = { capture: true, signal: events.signal };
    let frame = 0;
    let hints: readonly ReviewCandidate[] = [];
    let providerStatus = '';
    let drawnStatus = '';
    let selectionView: SelectionView | undefined;
    let marks: Mark[] = [];
    let selected: ReviewCandidate | undefined;
    let hovered: ReviewCandidate | undefined;
    /** The card was opened by pointing, so it goes away with the pointer. */
    let peeking = false;
    /** Escape put this card away; the pointer has to leave the word first. */
    let dismissedHover: ReviewCandidate | undefined;
    let hoverTimer: { id: number; target?: ReviewCandidate } | undefined;
    let located: ReviewCandidate | undefined;
    let openedAt: { revision: number; restore: () => void } | undefined;
    let press: { x: number; y: number; selectedText: boolean } | undefined;
    let drawn: string | undefined;
    let rest: { timer: number; since: number } | undefined;
    /** Text after a mark cannot move it, as long as lines start at the left. */
    let steady = false;

    function showBadge(show: boolean) {
      badge.hidden = !show;
      badge.style.display = show ? '' : 'none';
    }

    function draw() {
      frame = 0;
      const snapshot = hints.length || providerStatus ? read() : undefined;
      const viewport = viewportBounds(document);
      const selectionState = selectionView && adapter.read();
      const text =
        snapshot?.text ??
        (selectionState?.kind === 'snapshot'
          ? selectionState.snapshot.text
          : undefined);
      const geometry =
        text !== undefined && isNativeControl(control)
          ? mirror.sync(control, text)
          : undefined;
      const rects = geometry?.rects ?? adapter.rangeRects;
      const selectionPanel =
        selectionControls.firstElementChild as HTMLElement | null;
      if (selectionPanel && selectionView) {
        const validRange =
          selectionState?.kind === 'snapshot' &&
          selectionView.range.end <= selectionState.snapshot.text.length;
        const anchor = validRange ? rects?.(selectionView.range)[0] : undefined;
        selectionPanel.hidden = !anchor;
        if (anchor) {
          selectionPanel.dataset.positioned = 'true';
          const gap = 6;
          selectionPanel.style.maxWidth = `${Math.max(0, viewport.right - viewport.left - gap * 2)}px`;
          selectionPanel.style.maxHeight = `${Math.max(0, viewport.bottom - viewport.top - gap * 2)}px`;
          const left = Math.min(
            anchor.left,
            viewport.right - selectionPanel.offsetWidth - gap,
          );
          const top = anchor.top - selectionPanel.offsetHeight - gap;
          selectionPanel.style.left = `${Math.max(viewport.left + gap, left)}px`;
          selectionPanel.style.top = `${Math.max(viewport.top + gap, top >= viewport.top ? top : Math.min(anchor.bottom + gap, viewport.bottom - selectionPanel.offsetHeight - gap))}px`;
        }
      }
      if (!feedback.hidden) {
        const bounds = control.getBoundingClientRect();
        const gap = 6;
        feedback.style.left = `${Math.max(viewport.left + gap, Math.min(bounds.left, viewport.right - feedback.offsetWidth - gap))}px`;
        feedback.style.top = `${Math.max(viewport.top + gap, Math.min(bounds.bottom + gap, viewport.bottom - feedback.offsetHeight - gap))}px`;
      }
      const { direction, textAlign } = getComputedStyle(control);
      steady = direction === 'ltr' && /^(?:start|left)$/u.test(textAlign);
      if (!snapshot) {
        showBadge(false);
        paint.replaceChildren();
        marks = [];
        drawn = undefined;
        if (!selectionView) mirror.clear();
        return;
      }
      const clip = geometry
        ? undefined
        : clipOverflow(composedParent(control), viewport);
      const field = geometry
        ? geometry.field
        : clip && intersect(clip, control.getBoundingClientRect());
      marks = hints.flatMap((suggestion) =>
        (rects?.(suggestion) ?? []).map((rect) => ({ suggestion, rect })),
      );
      const key = JSON.stringify(
        marks.map(({ rect, suggestion }) => [
          rect,
          suggestion.category,
          suggestion === selected || suggestion === hovered,
          suggestion === located,
        ]),
      );
      if (key !== drawn) {
        drawn = key;
        paint.replaceChildren(
          ...marks.map(({ rect, suggestion }) => {
            const line = document.createElement('i');
            const depth =
              suggestion === selected || suggestion === hovered ? 3 : 2;
            line.className = `mark ${suggestion.category}`;
            if (suggestion === located) line.classList.add('located');
            Object.assign(line.style, {
              left: `${rect.left}px`,
              top: `${suggestion === located ? rect.top : Math.max(rect.top, rect.bottom - depth)}px`,
              width: `${rect.right - rect.left}px`,
              height: `${suggestion === located ? rect.bottom - rect.top : Math.min(depth, rect.bottom - rect.top)}px`,
            });
            return line;
          }),
        );
      }
      showBadge(Boolean(field));
      const card = controls.firstElementChild as HTMLElement | null;
      if (!field) {
        if (card) close(!peeking);
        return;
      }
      const gap = 6;
      badge.style.left = `${Math.max(viewport.left + gap, field.right - badge.offsetWidth)}px`;
      const below = field.bottom + gap;
      badge.style.top = `${below + badge.offsetHeight <= viewport.bottom ? below : Math.max(viewport.top, field.top - badge.offsetHeight - gap)}px`;
      if (!card) return;
      const anchor =
        marks.find((mark) => mark.suggestion === selected)?.rect ??
        badge.getBoundingClientRect();
      card.style.maxWidth = `${Math.max(0, viewport.right - viewport.left - gap * 2)}px`;
      card.style.maxHeight = `${Math.max(0, viewport.bottom - viewport.top - gap * 2)}px`;
      const left = Math.min(
        anchor.left,
        viewport.right - card.offsetWidth - gap,
      );
      const top =
        anchor.bottom + gap + card.offsetHeight <= viewport.bottom
          ? anchor.bottom + gap
          : anchor.top - card.offsetHeight - gap;
      card.style.left = `${Math.max(viewport.left + gap, left)}px`;
      card.style.top = `${Math.max(viewport.top + gap, top)}px`;
    }

    function schedule() {
      clearTimeout(rest?.timer);
      rest = undefined;
      if (!frame && !events.signal.aborted) frame = requestAnimationFrame(draw);
    }

    /** Draw once the writer pauses. Only for changes that leave every mark in place. */
    function scheduleCalmly() {
      if (frame || events.signal.aborted) return;
      if (!steady || selectionView) {
        schedule();
        return;
      }
      const now = performance.now();
      const since = rest?.since ?? now;
      clearTimeout(rest?.timer);
      rest = {
        since,
        timer: window.setTimeout(
          schedule,
          Math.max(0, Math.min(calm.pause, since + calm.limit - now)),
        ),
      };
    }

    function cancelHover() {
      clearTimeout(hoverTimer?.id);
      hoverTimer = undefined;
    }

    /** Follow the pointer: show the card for `target`, or put a hovered card away. */
    function hoverTo(target: ReviewCandidate | undefined) {
      if (target === selected || (!target && !peeking)) {
        cancelHover();
        return;
      }
      if (hoverTimer && hoverTimer.target === target) return;
      cancelHover();
      hoverTimer = {
        target,
        id: window.setTimeout(
          () => {
            hoverTimer = undefined;
            // Someone using the card's buttons by keyboard keeps it.
            if (controls.contains(root.activeElement)) return;
            if (!target) close(false);
            else if (hints.includes(target)) {
              open(target, false);
              peeking = selected === target;
            }
          },
          target ? hover.open : hover.close,
        ),
      };
    }

    function inCard(x: number, y: number) {
      const card = controls.firstElementChild?.getBoundingClientRect();
      return Boolean(
        card &&
        x >= card.left &&
        x <= card.right &&
        y >= card.top &&
        y <= card.bottom,
      );
    }

    function close(restore: boolean) {
      cancelHover();
      peeking = false;
      const bookmark = openedAt;
      selected = undefined;
      openedAt = undefined;
      if (restore && control.isConnected) {
        control.focus({ preventScroll: true });
        if (bookmark && read()?.revision === bookmark.revision)
          bookmark.restore();
      }
      render(null, controls);
      badge.setAttribute('aria-expanded', 'false');
      schedule();
    }

    function update(next: readonly ReviewCandidate[]) {
      const inPlace =
        !hovered &&
        drawnStatus === providerStatus &&
        next.length === hints.length &&
        next.every(({ start, end, category }, index) => {
          const old = hints[index]!;
          return (
            old.start === start && old.end === end && old.category === category
          );
        });
      drawnStatus = providerStatus;
      const previous = new Map(
        hints.map((item) => [JSON.stringify(item), item]),
      );
      hints = next.map((item) => previous.get(JSON.stringify(item)) ?? item);
      hovered = undefined;
      if (located && !hints.includes(located)) located = undefined;
      if (selected && !hints.includes(selected))
        close(document.activeElement === host);
      if (!providerStatus && hints.length === 0 && root.activeElement === badge)
        control.focus({ preventScroll: true });
      if (inPlace) {
        scheduleCalmly();
        return;
      }
      count.textContent = String(hints.length);
      const label = `${hints.length} OpenQuill ${hints.length === 1 ? 'suggestion' : 'suggestions'}`;
      badge.setAttribute(
        'aria-label',
        providerStatus && !hints.length ? providerStatus : label,
      );
      badge.title = providerStatus || `${label} (Alt+↓)`;
      schedule();
    }

    function open(suggestion: ReviewCandidate, keyboard: boolean) {
      const snapshot = read();
      if (!snapshot) return;
      cancelHover();
      peeking = false;
      const edit = {
        ...suggestion,
        fieldId: snapshot.fieldId,
        revision: snapshot.revision,
      };
      const copy = adapter.canReplace?.(edit) === false;
      // Moving between suggestions keeps the caret position from the first one.
      if (openedAt?.revision !== snapshot.revision)
        openedAt = {
          revision: snapshot.revision,
          restore: adapter.saveSelection(),
        };
      selected = suggestion;
      badge.setAttribute('aria-expanded', 'true');
      render(
        <ReviewCard
          suggestion={suggestion}
          position={hints.indexOf(suggestion) + 1}
          total={hints.length}
          move={(step) => {
            const at = hints.indexOf(suggestion) + step;
            const next = hints[(at + hints.length) % hints.length];
            if (!next) return;
            revealRange(control, () =>
              isNativeControl(control)
                ? mirror.sync(control, snapshot.text).bounds(next)
                : adapter.rangeBounds?.(next),
            );
            open(next, true);
          }}
          close={() => close(true)}
          dismiss={() => {
            close(true);
            update(hints.filter((item) => item !== suggestion));
            dismissed(suggestion);
          }}
          action={copy ? 'Copy' : 'Accept'}
          activate={() => void acted(edit, copy, suggestion.providerToken)}
          alternatives={suggestion.alternatives?.map((alternative) => {
            const choice = { ...edit, replacement: alternative.replacement };
            const copy = adapter.canReplace?.(choice) === false;
            return {
              ...alternative,
              action: copy ? 'Copy' : 'Accept',
              activate: () =>
                void acted(choice, copy, alternative.providerToken),
            };
          })}
          addToDictionary={
            suggestion.category === 'spelling' &&
            dictionaryWord(suggestion.original)
              ? () => void addedToDictionary(edit)
              : undefined
          }
        />,
        controls,
      );
      cancelAnimationFrame(frame);
      draw();
      if (keyboard)
        controls
          .querySelector<HTMLElement>('.card')
          ?.focus({ preventScroll: true });
    }

    let dismissed: (suggestion: ReviewCandidate) => void = () => {};
    let addedToDictionary: (edit: FieldEdit) => Promise<void> = async () => {};
    let acted: (
      edit: FieldEdit,
      copy: boolean,
      providerToken?: string,
    ) => Promise<void> = async () => {};
    function hasSelection() {
      const state = adapter.read();
      return (
        state.kind === 'snapshot' &&
        Boolean(
          state.snapshot.selection &&
          state.snapshot.selection.start !== state.snapshot.selection.end,
        )
      );
    }
    let undoAction: (() => void) | undefined;
    undo.addEventListener('click', () => undoAction?.(), capture);
    badge.addEventListener(
      'click',
      () => {
        if (selected) close(true);
        else if (hints[0]) open(hints[0], true);
      },
      capture,
    );
    document.addEventListener(
      'keydown',
      (event) => {
        if (
          event.isComposing ||
          (!control.contains(deepActiveElement(document)) &&
            document.activeElement !== host)
        )
          return;
        // Typing on means the writer is done looking.
        if (
          control.contains(deepActiveElement(document)) &&
          !['Escape', 'Alt', 'Control', 'Meta', 'Shift'].includes(event.key)
        ) {
          cancelHover();
          if (peeking) close(false);
        }
        if (
          event.key === 'Escape' &&
          selectionView &&
          (selectionView.mode !== 'toolbar' ||
            selectionControls.contains(root.activeElement))
        ) {
          event.preventDefault();
          event.stopPropagation();
          selectionView.cancel();
        } else if (
          event.key === 'Escape' &&
          (selected || root.activeElement === badge)
        ) {
          event.preventDefault();
          event.stopPropagation();
          dismissedHover = hovered;
          close(true);
        } else if (
          event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          ((event.key === 'ArrowDown' && !badge.hidden) ||
            (event.key === 'ArrowUp' && selectionView))
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'ArrowDown') badge.focus({ preventScroll: true });
          else
            selectionControls
              .querySelector<HTMLElement>(
                '.selection-tools:not([hidden]) button',
              )
              ?.focus({ preventScroll: true });
        }
      },
      capture,
    );
    document.addEventListener(
      'pointermove',
      (event) => {
        const item =
          event.buttons === 0 && event.composedPath().includes(control)
            ? hitRect(marks, event.clientX, event.clientY)?.suggestion
            : undefined;
        if (event.pointerType !== 'touch' && event.buttons === 0) {
          const { clientX: x, clientY: y } = event;
          if (event.composedPath().includes(host) && inCard(x, y))
            cancelHover();
          else if (
            !item ||
            (item !== dismissedHover &&
              (!selectionView || selectionView.mode === 'toolbar'))
          )
            hoverTo(item);
        }
        if (item !== dismissedHover) dismissedHover = undefined;
        if (item === hovered) return;
        hovered = item;
        schedule();
      },
      capture,
    );
    document.addEventListener(
      'pointerdown',
      (event) => {
        press = undefined;
        if (event.composedPath().includes(host)) return;
        cancelHover();
        if (selected) close(false);
        if (event.button === 0 && event.composedPath().includes(control)) {
          press = {
            x: event.clientX,
            y: event.clientY,
            selectedText: hasSelection(),
          };
        }
      },
      capture,
    );
    document.addEventListener(
      'click',
      (event) => {
        const start = press;
        press = undefined;
        if (
          !start ||
          start.selectedText ||
          event.detail !== 1 ||
          !event.composedPath().includes(control) ||
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 3 ||
          hasSelection()
        )
          return;
        const hit = hitRect(marks, event.clientX, event.clientY);
        if (hit && hints.includes(hit.suggestion)) open(hit.suggestion, false);
      },
      capture,
    );

    document.documentElement.addEventListener(
      'pointerleave',
      () => hoverTo(undefined),
      { signal: events.signal },
    );

    const resize = new ResizeObserver(schedule);
    const shadowRoots = new Set<ShadowRoot>();
    for (const element of composedAncestors(control)) {
      resize.observe(element);
      const scope = element.getRootNode();
      if (scope instanceof ShadowRoot) shadowRoots.add(scope);
    }
    const mutations = new MutationObserver((changes) => {
      const outside = changes.filter(({ target }) => target !== host);
      if (!outside.length) return;
      // Typing in an editable element changes its content, and `update` follows those edits.
      if (outside.every(({ target }) => control.contains(target)))
        scheduleCalmly();
      else schedule();
    });
    const mutationOptions = {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    };
    mutations.observe(document.documentElement, mutationOptions);
    for (const scope of shadowRoots) {
      mutations.observe(scope, mutationOptions);
      scope.addEventListener('scroll', schedule, capture);
    }
    document.addEventListener('scroll', schedule, capture);
    document.defaultView?.addEventListener('resize', schedule, capture);
    document.defaultView?.visualViewport?.addEventListener(
      'resize',
      schedule,
      capture,
    );
    document.defaultView?.visualViewport?.addEventListener(
      'scroll',
      schedule,
      capture,
    );
    document.fonts.addEventListener('loadingdone', schedule, capture);
    return {
      update,
      reveal(item?: ReviewCandidate) {
        located =
          item &&
          hints.find(
            (suggestion) =>
              suggestion.start === item.start &&
              suggestion.end === item.end &&
              suggestion.replacement === item.replacement,
          );
        const snapshot = read();
        if (located && snapshot) {
          revealRange(control, () =>
            isNativeControl(control)
              ? mirror.sync(control, snapshot.text).bounds(located!)
              : adapter.rangeBounds?.(located!),
          );
        }
        schedule();
      },
      setProviderStatus(message: string) {
        providerStatus = message;
      },
      showSelection(view?: SelectionView) {
        const hadFocus = selectionControls.contains(root.activeElement);
        const modeChanged = view?.mode !== selectionView?.mode;
        const rangeChanged = view?.range !== selectionView?.range;
        selectionView = view;
        render(view ? <SelectionTools view={view} /> : null, selectionControls);
        if (modeChanged || rangeChanged)
          selectionControls.firstElementChild?.removeAttribute(
            'data-positioned',
          );
        if (
          hadFocus &&
          (modeChanged || !selectionControls.contains(root.activeElement))
        ) {
          if (view) {
            selectionControls
              .querySelector<HTMLElement>('.selection-tools')
              ?.focus({ preventScroll: true });
          } else if (
            document.hasFocus() &&
            control.isConnected &&
            !events.signal.aborted
          ) {
            control.focus({ preventScroll: true });
          }
        }
        schedule();
      },
      focusEditor() {
        if (document.activeElement === host && control.isConnected)
          control.focus({ preventScroll: true });
      },
      visibleRanges(snapshot: FieldSnapshot) {
        const rects = isNativeControl(control)
          ? mirror.sync(control, snapshot.text)?.rects
          : adapter.rangeRects;
        return (range: TextRange) => Boolean(rects?.(range).length);
      },
      onDismiss: (listener: typeof dismissed) => {
        dismissed = listener;
      },
      onAction: (listener: typeof acted) => {
        acted = listener;
      },
      onDictionary: (listener: typeof addedToDictionary) => {
        addedToDictionary = listener;
      },
      finishEdit(message = '', action?: () => void) {
        if (!message && !action && !undoAction && !selected && feedback.hidden)
          return;
        close(document.activeElement === host);
        if (!action && root.activeElement === undo && control.isConnected)
          control.focus({ preventScroll: true });
        undoAction = action;
        undo.hidden = !action;
        feedback.hidden = !message;
        status.textContent = message;
        schedule();
      },
      dispose() {
        events.abort();
        cancelHover();
        cancelAnimationFrame(frame);
        clearTimeout(rest?.timer);
        resize.disconnect();
        mutations.disconnect();
        showBadge(false);
        feedback.hidden = true;
        status.textContent = '';
        render(null, controls);
        render(null, selectionControls);
        paint.replaceChildren();
        mirror.clear();
      },
    };
  }

  return { host, bind };
}
