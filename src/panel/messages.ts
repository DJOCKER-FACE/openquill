import type { ReviewTarget } from '../suggestions/review';
import {
  suggestionCategories,
  type SuggestionCategory,
} from '../suggestions/model';
import { isRecord } from '../messages';
import type { ToneSummaryResult } from '../providers/provider';

export type PanelTone = {
  note?: string;
  provider?: { token: string; destination: string };
  result?:
    | ToneSummaryResult
    | { status: 'pending' }
    | { status: 'error'; message: string };
};

export const panelPort = 'openquill-review';
export const reviewCommand = 'open-review';

export type PanelItem = {
  id: string;
  category: SuggestionCategory;
  start: number;
  original: string;
  replacement: string;
  reason: string;
  applicable: boolean;
};

export type PanelField = ReviewTarget & {
  items: PanelItem[];
  tone?: PanelTone;
};
export type PanelAction = ReviewTarget &
  (
    | { kind: 'navigate' | 'accept' | 'dismiss'; id: string }
    | { kind: 'accept-group'; category: SuggestionCategory; ids: string[] }
    | { kind: 'tone-summary'; token: string }
  );

export type PanelRequest = {
  type: 'review-action';
  requestId: number;
  action: PanelAction;
};
export type PanelUpdate =
  | { type: 'review-field'; field?: PanelField }
  | { type: 'review-result'; requestId: number; message: string };

export const isCorrectness = (category: SuggestionCategory) =>
  category === 'spelling' ||
  category === 'grammar' ||
  category === 'punctuation';

export function groupPanelItems(items: readonly PanelItem[]) {
  return suggestionCategories.flatMap((category) => {
    const group = items.filter((item) => item.category === category);
    return group.length
      ? [{ category, items: group.sort((a, b) => a.start - b.start) }]
      : [];
  });
}

export function parsePanelRequest(value: unknown): PanelRequest | undefined {
  if (
    !isRecord(value) ||
    value.type !== 'review-action' ||
    typeof value.requestId !== 'number' ||
    !Number.isSafeInteger(value.requestId) ||
    !isRecord(value.action)
  )
    return;
  const { action } = value;
  const { kind, fieldId, revision } = action;
  if (
    typeof fieldId !== 'string' ||
    fieldId.length > 100 ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  )
    return;
  const target = { fieldId, revision };
  if (
    kind === 'tone-summary' &&
    typeof action.token === 'string' &&
    /^[0-9a-f-]{36}$/.test(action.token)
  )
    return {
      type: 'review-action',
      requestId: value.requestId,
      action: { ...target, kind, token: action.token },
    };
  const isId = (id: unknown): id is string =>
    typeof id === 'string' && /^\d+$/.test(id);
  if (
    (kind === 'navigate' || kind === 'accept' || kind === 'dismiss') &&
    isId(action.id)
  )
    return {
      type: 'review-action',
      requestId: value.requestId,
      action: { ...target, kind, id: action.id },
    };
  if (
    kind !== 'accept-group' ||
    !suggestionCategories.includes(action.category as SuggestionCategory) ||
    !isCorrectness(action.category as SuggestionCategory) ||
    !Array.isArray(action.ids) ||
    action.ids.length < 1 ||
    action.ids.length > 96 ||
    !action.ids.every(isId) ||
    new Set(action.ids).size !== action.ids.length
  )
    return;
  return {
    type: 'review-action',
    requestId: value.requestId,
    action: {
      ...target,
      kind,
      category: action.category as SuggestionCategory,
      ids: action.ids,
    },
  };
}
