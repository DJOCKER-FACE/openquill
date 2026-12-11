import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { FieldSnapshot, TextRange } from '../src/fields/adapter';
import { isGraphemeRange, planFieldEdit } from '../src/fields/field-edit';
import { isRecord } from '../src/messages';
import type { Dialect, RewriteInput } from '../src/providers/provider';

export type Split = 'dev' | 'holdout';
export type Edit = TextRange & { replacement: string };
export type Gold = readonly (readonly Edit[])[];
export type Item = {
  id: string;
  split: Split;
  kind: 'correctness' | 'contextual' | 'clean' | 'rewrite';
  category: string;
  surface: 'email' | 'chat' | 'document';
  dialect: Dialect;
  text: string;
  editable: TextRange[];
  protected: TextRange[];
  gold: Gold;
  audience?: string;
  notes?: string;
  rewrite?: Pick<RewriteInput, 'operation' | 'tone'> & {
    selection: TextRange;
    invariants: string[];
    criterion: string;
  };
};

export const corpusVersion = 'openquill-v1';

export function snapshotFor(item: Item): FieldSnapshot {
  return {
    fieldId: item.id,
    revision: 1,
    text: item.text,
    segments: [],
    protectedSpans: item.protected,
    selection: null,
  };
}

function goldEdit(value: unknown, snapshot: FieldSnapshot): value is Edit {
  if (
    !isRecord(value) ||
    typeof value.replacement !== 'string' ||
    !value.replacement.isWellFormed()
  )
    return false;
  const { replacement } = value;
  return (
    span(value, snapshot.text) &&
    Boolean(
      planFieldEdit(snapshot, {
        ...value,
        original: snapshot.text.slice(value.start, value.end),
        replacement,
        fieldId: snapshot.fieldId,
        revision: snapshot.revision,
      }),
    )
  );
}

function span(value: unknown, text: string): value is TextRange {
  return (
    isRecord(value) &&
    typeof value.start === 'number' &&
    typeof value.end === 'number' &&
    isGraphemeRange(text, { start: value.start, end: value.end })
  );
}

function parseItem(value: unknown, split: Split): Item | undefined {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !/^oq1-\d{3}$/u.test(value.id) ||
    value.split !== split ||
    typeof value.category !== 'string' ||
    typeof value.text !== 'string' ||
    !value.text.trim() ||
    !value.text.isWellFormed() ||
    (value.dialect !== 'en-US' && value.dialect !== 'en-GB') ||
    !['email', 'chat', 'document'].some(
      (surface) => surface === value.surface,
    ) ||
    !['correctness', 'contextual', 'clean', 'rewrite'].some(
      (kind) => kind === value.kind,
    ) ||
    !Array.isArray(value.editable) ||
    !Array.isArray(value.protected) ||
    !Array.isArray(value.gold)
  )
    return;

  const text = value.text;
  const item = value as Item;
  const ranges = [...value.editable, ...value.protected];
  if (!ranges.every((part: unknown) => span(part, text))) return;
  if (
    item.protected.some(
      (part, i) => i > 0 && part.start < item.protected[i - 1]!.end,
    )
  )
    return;
  let cursor = 0;
  for (const part of ranges.sort((a, b) => a.start - b.start)) {
    if (part.start !== cursor || part.start === part.end) return;
    cursor = part.end;
  }
  if (cursor !== text.length) return;
  if (item.kind === 'clean' || item.kind === 'rewrite') {
    if (item.gold.length) return;
  } else if (!item.gold.length) return;
  if (item.kind === 'contextual' && !item.audience) return;

  const snapshot = snapshotFor(item);
  if (
    !value.gold.every(
      (group: unknown) =>
        Array.isArray(group) &&
        group.length > 0 &&
        group.every((edit: unknown) => goldEdit(edit, snapshot)),
    )
  )
    return;

  if (item.kind === 'rewrite') {
    const action = item.rewrite;
    if (
      !action ||
      !span(action.selection, text) ||
      action.selection.start === action.selection.end ||
      !item.editable.some(
        ({ start, end }) =>
          start <= action.selection.start && end >= action.selection.end,
      ) ||
      !['improve', 'shorten', 'expand', 'change-tone'].includes(
        action.operation,
      ) ||
      (action.operation === 'change-tone' && !action.tone) ||
      !Array.isArray(action.invariants) ||
      !action.invariants.length ||
      !action.invariants.every(
        (invariant) => typeof invariant === 'string' && invariant.trim(),
      ) ||
      typeof action.criterion !== 'string' ||
      !action.criterion.trim()
    )
      return;
  } else if (item.rewrite !== undefined) return;
  return item;
}

export async function loadCorpus(split: Split) {
  const source = await readFile(
    new URL(`./corpus/v1-${split}.jsonl`, import.meta.url),
    'utf8',
  );
  const seen = new Set<string>();
  const items = source
    .trimEnd()
    .split('\n')
    .map((line, index) => {
      const item = parseItem(JSON.parse(line), split);
      if (!item || seen.has(item.id))
        throw new Error(
          `Invalid or duplicate ${split} fixture on line ${index + 1}.`,
        );
      seen.add(item.id);
      return item;
    });
  return {
    items,
    sha256: createHash('sha256')
      .update(source.replaceAll('\r\n', '\n'))
      .digest('hex'),
  };
}
