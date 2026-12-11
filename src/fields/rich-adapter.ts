import type {
  FieldAdapter,
  FieldEdit,
  FieldEditResult,
  FieldState,
  TextRange,
} from './adapter';
import {
  closestComposed,
  deepActiveElement,
  editorSelection,
} from './dom-focus';
import { planFieldEdit, sameSelection } from './field-edit';
import { inactiveField } from './native-adapter';
import { clipOverflow, viewportBounds } from './native-mirror';
import { isEligibleNative } from './native-policy';
import { intersect, type Rect } from './rects';
import { mapRichText, type RichMap } from './rich-map';
import type { SiteFieldRules } from './site-field-rules';

const suspended: FieldState = { kind: 'suspended' };

export function getRichControl(
  element: Element | null,
  { blockEditor }: SiteFieldRules,
): HTMLElement | null {
  const root = element?.closest('[contenteditable]');
  if (!(root instanceof HTMLElement) || !root.isContentEditable) return null;
  if (
    blockEditor &&
    root.closest(blockEditor.root) &&
    !root.matches(blockEditor.leaf)
  )
    return null;
  return root;
}

function canReadRich(control: HTMLElement) {
  return (
    control.isConnected &&
    control.isContentEditable &&
    !closestComposed(
      control,
      '[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"], [aria-readonly="true"], [data-signature], [data-quoted-content], blockquote[type="cite"]',
    ) &&
    control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    isEligibleNative({
      type: 'textarea',
      disabled: false,
      readonly: false,
      hidden: false,
      autocomplete: control.getAttribute('autocomplete') ?? '',
      cues: ['id', 'name', 'aria-label', 'aria-placeholder', 'title'].map(
        (name) => control.getAttribute(name) ?? '',
      ),
    })
  );
}

function sameMap(a: RichMap, b: RichMap) {
  if (
    a.text !== b.text ||
    a.segments.length !== b.segments.length ||
    a.protectedSpans.length !== b.protectedSpans.length
  )
    return false;
  return (
    a.segments.every(({ kind, start, end, before, after }, index) => {
      const other = b.segments[index]!;
      return (
        kind === other.kind &&
        start === other.start &&
        end === other.end &&
        before.node === other.before.node &&
        before.offset === other.before.offset &&
        after.node === other.after.node &&
        after.offset === other.after.offset
      );
    }) &&
    a.protectedSpans.every(({ start, end }, index) => {
      const other = b.protectedSpans[index]!;
      return start === other.start && end === other.end;
    })
  );
}

export function createRichAdapter(
  control: HTMLElement,
  id: string,
  ownsFocus: () => boolean,
  signal: AbortSignal,
  rules: SiteFieldRules,
): FieldAdapter {
  const document = control.ownerDocument;
  let map: RichMap | undefined;
  let revision = 0;
  let dirty = true;
  let composing = false;
  let state: FieldState = inactiveField;
  let publishMutation = () => {};
  function selection() {
    return editorSelection(control);
  }
  const mutations = new MutationObserver((changes) => {
    if (changes.length) {
      dirty = true;
      publishMutation();
    }
  });
  mutations.observe(control, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });

  function read(): FieldState {
    if (signal.aborted || !ownsFocus() || !canReadRich(control)) {
      map = undefined;
      return (state = inactiveField);
    }
    if (composing) return (state = suspended);
    if (mutations.takeRecords().length) dirty = true;
    if (dirty || !map) {
      const next = mapRichText(control, rules);
      if (!map || !sameMap(map, next)) revision++;
      map = next;
      dirty = false;
    }
    const bookmark = map.selection(selection());
    if (
      state.kind === 'snapshot' &&
      state.snapshot.revision === revision &&
      state.snapshot.selection?.start === bookmark?.start &&
      state.snapshot.selection?.end === bookmark?.end &&
      state.snapshot.selection?.direction === bookmark?.direction
    )
      return state;
    return (state = {
      kind: 'snapshot',
      snapshot: {
        fieldId: id,
        revision,
        text: map.text,
        segments: map.segments.map(({ kind, start, end }) => ({
          kind,
          start,
          end,
        })),
        protectedSpans: map.protectedSpans,
        selection: bookmark,
      },
    });
  }

  function observe(listener: (state: FieldState) => void) {
    let published: FieldState | undefined;
    const options = { signal };
    function publish() {
      const next = read();
      if (next === published) return;
      published = next;
      listener(next);
    }
    function publishLayout() {
      dirty = true;
      publish();
    }
    control.addEventListener(
      'compositionstart',
      () => {
        composing = true;
        publish();
      },
      options,
    );
    control.addEventListener(
      'compositionend',
      () => {
        composing = false;
        publishLayout();
      },
      options,
    );
    control.addEventListener(
      'input',
      (event) => {
        if (event instanceof InputEvent && event.isComposing) composing = true;
        publishLayout();
      },
      options,
    );
    document.addEventListener('selectionchange', publish, options);
    publishMutation = publish;
    const poll = document.defaultView!.setInterval(publish, 100);
    publish();
    return () => {
      mutations.disconnect();
      document.defaultView!.clearInterval(poll);
      map = undefined;
      state = inactiveField;
    };
  }

  function saveSelection() {
    const current = selection();
    const anchor = current?.anchorNode;
    const focus = current?.focusNode;
    const anchorOffset = current?.anchorOffset ?? 0;
    const focusOffset = current?.focusOffset ?? 0;
    return () => {
      if (
        anchor &&
        focus &&
        control.contains(anchor) &&
        control.contains(focus)
      )
        selection()?.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
    };
  }

  function check(edit: FieldEdit) {
    const live = read();
    if (live.kind !== 'snapshot') return;
    const plan = planFieldEdit(live.snapshot, edit);
    if (!plan) return;
    const before = live.snapshot.text.slice(0, edit.start);
    const after = live.snapshot.text.slice(edit.end);
    // Chromium can normalize edge whitespace into nonbreaking spaces while editing.
    const changesWhitespace =
      /[\r\n\t]|^\s|\s$|\s{2}/u.test(edit.replacement) ||
      (!edit.replacement && /\s$/u.test(before) && /^\s/u.test(after));
    const range = changesWhitespace ? undefined : map?.replacementRange(edit);
    if (
      range &&
      !edit.replacement &&
      range.startContainer === range.endContainer &&
      range.startOffset === 0 &&
      range.endOffset === range.startContainer.textContent?.length &&
      range.startContainer.parentElement !== control
    )
      return { plan };
    return { plan, range };
  }

  async function replace(edit: FieldEdit): Promise<FieldEditResult> {
    const matchesSelection = () => {
      if (!edit.selection) return true;
      const live = read();
      return (
        live.kind === 'snapshot' &&
        sameSelection(live.snapshot.selection, edit.selection)
      );
    };
    const initial = check(edit);
    if (!initial || !matchesSelection()) return { kind: 'stale' };
    if (!initial.range) return { kind: 'rejected' };
    const restore = saveSelection();
    control.focus({ preventScroll: true });
    const range = check(edit)?.range;
    const current = selection();
    if (
      !range ||
      !current ||
      !matchesSelection() ||
      getRichControl(deepActiveElement(document), rules) !== control
    )
      return { kind: 'stale' };
    current.setBaseAndExtent(
      range.startContainer,
      range.startOffset,
      range.endContainer,
      range.endOffset,
    );
    const selected = () =>
      current.anchorNode === range.startContainer &&
      current.anchorOffset === range.startOffset &&
      current.focusNode === range.endContainer &&
      current.focusOffset === range.endOffset;
    const allowed = control.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        composed: true,
        inputType: edit.replacement ? 'insertText' : 'deleteContentBackward',
        data: edit.replacement || null,
      }),
    );
    if (
      !check(edit)?.range ||
      !selected() ||
      getRichControl(deepActiveElement(document), rules) !== control
    )
      return { kind: 'stale' };
    if (!allowed) {
      restore();
      return { kind: 'rejected' };
    }
    let notified = false;
    const track = () => {
      notified = true;
    };
    control.addEventListener('input', track, { capture: true, once: true });
    try {
      if (edit.replacement)
        document.execCommand('insertText', false, edit.replacement);
      else document.execCommand('delete');
    } catch {
      // A failed rich transaction is never replayed.
    } finally {
      control.removeEventListener('input', track, true);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const live = read();
    if (
      notified &&
      live.kind === 'snapshot' &&
      live.snapshot.text === initial.plan.text
    )
      return { kind: 'applied', method: 'native', snapshot: live.snapshot };
    if (check(edit)?.range && selected()) restore();
    return { kind: 'rejected' };
  }

  function rangeRects(range: TextRange): Rect[] {
    if (read().kind !== 'snapshot' || !map) return [];
    const viewport = viewportBounds(document);
    const field = intersect(viewport, control.getBoundingClientRect());
    if (!field) return [];
    const domRange = document.createRange();
    return map.textPieces(range).flatMap(({ node, start, end }) => {
      const clip = clipOverflow(node.parentElement, field);
      if (!clip) return [];
      domRange.setStart(node, start);
      domRange.setEnd(node, end);
      return Array.from(domRange.getClientRects()).flatMap((rect) => {
        if (start !== end && rect.width === 0) return [];
        const visible = intersect(
          {
            left: rect.left,
            top: rect.top,
            right:
              range.start === range.end
                ? Math.max(rect.right, rect.left + 2)
                : rect.right,
            bottom: rect.bottom,
          },
          clip,
        );
        return visible ? [visible] : [];
      });
    });
  }

  return {
    id,
    capabilities: { geometry: true, replacement: true },
    read,
    observe,
    saveSelection,
    rangeRects,
    rangeBounds(range) {
      if (read().kind !== 'snapshot' || !map) return;
      const piece = map.textPieces(range)[0];
      if (!piece) return;
      const measured = document.createRange();
      measured.setStart(piece.node, piece.start);
      measured.setEnd(piece.node, piece.end);
      return measured.getBoundingClientRect();
    },
    canReplace: (edit) => Boolean(check(edit)?.range),
    replace,
  };
}
