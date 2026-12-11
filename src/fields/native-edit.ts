import type { FieldEdit, FieldEditResult, FieldState } from './adapter';
import { deepActiveElement } from './dom-focus';
import { planFieldEdit, sameSelection } from './field-edit';
import type { NativeControl } from './native-policy';

export function canReplaceNative(
  control: NativeControl,
  edit: FieldEdit,
  after: string,
) {
  return (
    !/\r/.test(edit.replacement) &&
    (!(control instanceof HTMLInputElement) ||
      !edit.replacement.includes('\n')) &&
    (control.maxLength < 0 || after.length <= control.maxLength)
  );
}

export async function editNativeControl(
  control: NativeControl,
  read: () => FieldState,
  edit: FieldEdit,
  signal: AbortSignal,
  undo = false,
): Promise<FieldEditResult> {
  const document = control.ownerDocument;
  const initial = read();
  if (signal.aborted || initial.kind !== 'snapshot') return { kind: 'stale' };
  const { snapshot } = initial;
  const plan = planFieldEdit(snapshot, edit);
  if (
    !plan ||
    (edit.selection && !sameSelection(snapshot.selection, edit.selection))
  )
    return { kind: 'stale' };
  if (!canReplaceNative(control, edit, plan.text)) return { kind: 'rejected' };

  const stillCurrent = () => {
    if (signal.aborted || deepActiveElement(document) !== control) return false;
    const live = read();
    return (
      live.kind === 'snapshot' &&
      live.snapshot.revision === snapshot.revision &&
      live.snapshot.text === snapshot.text
    );
  };
  const rangeIsSelected = () =>
    control.selectionStart === edit.start && control.selectionEnd === edit.end;
  const restore = () => {
    if (stillCurrent() && rangeIsSelected() && snapshot.selection) {
      const { start, end, direction } = snapshot.selection;
      control.setSelectionRange(start, end, direction);
    }
  };

  control.focus({ preventScroll: true });
  if (
    !stillCurrent() ||
    (edit.selection &&
      !sameSelection(
        {
          start: control.selectionStart ?? -1,
          end: control.selectionEnd ?? -1,
          direction: control.selectionDirection ?? 'none',
        },
        edit.selection,
      ))
  )
    return { kind: 'stale' };
  control.setSelectionRange(edit.start, edit.end);
  const input = {
    bubbles: true,
    composed: true,
    inputType: undo
      ? 'historyUndo'
      : edit.replacement
        ? 'insertText'
        : 'deleteContentBackward',
    data: undo ? null : edit.replacement || null,
  };
  if (
    !control.dispatchEvent(
      new InputEvent('beforeinput', { ...input, cancelable: true }),
    )
  ) {
    restore();
    return { kind: 'rejected' };
  }
  // The host can change the value, selection or focus from its beforeinput handler.
  if (!stillCurrent() || !rangeIsSelected()) return { kind: 'stale' };

  let notified = false;
  const track = (event: Event) => {
    if (event.target === control) notified = true;
  };
  control.addEventListener('input', track, true);
  let method: 'native' | 'fallback' = 'native';
  try {
    let handled = false;
    if (!undo) {
      try {
        handled = edit.replacement
          ? document.execCommand('insertText', false, edit.replacement)
          : document.execCommand('delete');
      } catch {
        // Unsupported commands may throw. The unchanged-draft guard below still applies.
      }
    }
    if (!handled && !notified && stillCurrent() && rangeIsSelected()) {
      method = 'fallback';
      control.setRangeText(edit.replacement, edit.start, edit.end, 'end');
      control.dispatchEvent(new InputEvent('input', input));
    }
  } finally {
    control.removeEventListener('input', track, true);
  }

  // Controlled editors may update in a microtask after input dispatch. Reconcile once.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  if (signal.aborted) return { kind: 'stale' };
  const live = read();
  if (
    !notified ||
    live.kind !== 'snapshot' ||
    live.snapshot.text !== plan.text
  ) {
    restore();
    return { kind: 'rejected' };
  }
  return { kind: 'applied', method, snapshot: live.snapshot };
}
