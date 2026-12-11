import type {
  FieldAdapter,
  FieldEdit,
  FieldState,
  SelectionBookmark,
} from './adapter';
import { canReplaceNative, editNativeControl } from './native-edit';
import { planFieldEdit } from './field-edit';
import { canReadNative, type NativeControl } from './native-policy';

export const inactiveField = { kind: 'inactive' } as const satisfies FieldState;
const suspendedField = { kind: 'suspended' } as const satisfies FieldState;

function readSelection(control: NativeControl): SelectionBookmark | null {
  const {
    selectionStart: start,
    selectionEnd: end,
    selectionDirection: direction,
  } = control;
  return start === null || end === null
    ? null
    : { start, end, direction: direction ?? 'none' };
}

export function createNativeAdapter(
  control: NativeControl,
  id: string,
  ownsFocus: () => boolean,
  signal: AbortSignal,
) {
  let state: FieldState = inactiveField;
  let revision = 0;
  let composing = false;

  function read(): FieldState {
    if (!canReadNative(control, ownsFocus())) return (state = inactiveField);
    if (composing) return (state = suspendedField);
    const text = control.value;
    const selection = readSelection(control);
    const previous = state.kind === 'snapshot' ? state.snapshot : undefined;
    if (previous?.text === text) {
      if (
        selection?.start === previous.selection?.start &&
        selection?.end === previous.selection?.end &&
        selection?.direction === previous.selection?.direction
      )
        return state;
    } else {
      revision++;
    }
    return (state = {
      kind: 'snapshot',
      snapshot: {
        fieldId: id,
        revision,
        text,
        segments: text.length
          ? [{ kind: 'text', start: 0, end: text.length }]
          : [],
        protectedSpans: [],
        selection,
      },
    });
  }

  function observe(listener: (state: FieldState) => void) {
    const events = new AbortController();
    const options = { signal: events.signal };
    let published: FieldState | undefined;

    function publish() {
      const next = read();
      if (next === published) return;
      published = next;
      listener(next);
    }

    control.addEventListener(
      'compositionstart',
      () => {
        composing = true;
        published = undefined;
        publish();
      },
      options,
    );
    control.addEventListener(
      'compositionend',
      () => {
        composing = false;
        publish();
      },
      options,
    );
    control.addEventListener(
      'input',
      (event) => {
        if (event instanceof InputEvent && event.isComposing) composing = true;
        publish();
      },
      options,
    );
    control.addEventListener('select', publish, options);
    control.ownerDocument.addEventListener('selectionchange', publish, options);
    // A property assignment can change value without a DOM mutation or input event.
    const poll = window.setInterval(publish, 100);
    publish();
    return () => {
      events.abort();
      window.clearInterval(poll);
      published = undefined;
      state = inactiveField;
    };
  }

  return {
    id,
    capabilities: { geometry: false, replacement: true },
    read,
    observe,
    saveSelection() {
      const selection = readSelection(control);
      return () => {
        if (selection)
          control.setSelectionRange(
            selection.start,
            selection.end,
            selection.direction,
          );
      };
    },
    canReplace(edit: FieldEdit) {
      const live = read();
      if (live.kind !== 'snapshot') return false;
      const plan = planFieldEdit(live.snapshot, edit);
      return Boolean(plan && canReplaceNative(control, edit, plan.text));
    },
    replace: (edit: FieldEdit) =>
      editNativeControl(control, read, edit, signal),
    undo: (edit: FieldEdit) =>
      editNativeControl(control, read, edit, signal, true),
  } satisfies FieldAdapter;
}
