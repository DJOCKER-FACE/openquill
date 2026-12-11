/** Zero-based UTF-16 offsets, with an exclusive end. */
export type TextRange = { start: number; end: number };
export type SelectionBookmark = TextRange & {
  direction: 'forward' | 'backward' | 'none';
};
export type FieldSegment = TextRange & {
  kind: 'text' | 'separator' | 'protected';
};

export type FieldSnapshot = {
  fieldId: string;
  revision: number;
  text: string;
  segments: readonly FieldSegment[];
  protectedSpans: readonly TextRange[];
  selection: SelectionBookmark | null;
};

export type FieldState =
  | { kind: 'snapshot'; snapshot: FieldSnapshot }
  | { kind: 'suspended' }
  | { kind: 'inactive' };

export type FieldEdit = TextRange &
  Pick<FieldSnapshot, 'fieldId' | 'revision'> & {
    original: string;
    replacement: string;
    selection?: SelectionBookmark;
  };

export type FieldEditResult =
  | { kind: 'applied'; method: 'native' | 'fallback'; snapshot: FieldSnapshot }
  | { kind: 'stale' | 'rejected' };

export interface FieldAdapter {
  readonly id: string;
  readonly capabilities: { geometry: boolean; replacement: boolean };
  read(): FieldState;
  observe(listener: (state: FieldState) => void): () => void;
  saveSelection(): () => void;
  rangeRects?(range: TextRange): readonly import('./rects').Rect[];
  rangeBounds?(range: TextRange): DOMRect | undefined;
  canReplace?(edit: FieldEdit): boolean;
  replace?(edit: FieldEdit): Promise<FieldEditResult>;
  undo?(edit: FieldEdit): Promise<FieldEditResult>;
}
