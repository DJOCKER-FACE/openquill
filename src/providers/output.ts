import { isRecord } from '../messages';
import type { ToneSummaryResult } from './provider';
import {
  suggestionCategories,
  type CheckResult,
  type RewriteResult,
  type SuggestionCandidate,
} from '../suggestions/model';

export const checkSchemaVersion = 1;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

export const checkSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['suggestions'],
  properties: {
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'start',
          'end',
          'original',
          'replacement',
          'category',
          'reason',
          'leftContext',
          'rightContext',
        ],
        properties: {
          start: { type: 'integer' },
          end: { type: 'integer' },
          original: { type: 'string' },
          replacement: { type: 'string' },
          category: { type: 'string', enum: suggestionCategories },
          reason: { type: 'string' },
          leftContext: { type: 'string' },
          rightContext: { type: 'string' },
        },
      },
    },
  },
} as const;

export const rewriteSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['replacement'],
  properties: { replacement: { type: 'string' } },
} as const;

export const toneSummarySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'label', 'explanation'],
  properties: {
    status: { type: 'string', enum: ['summary', 'mixed', 'insufficient'] },
    label: { type: 'string' },
    explanation: { type: 'string' },
  },
} as const;

function parseOutput(text: string) {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isCandidate(item: unknown): item is SuggestionCandidate {
  if (
    !isRecord(item) ||
    Object.keys(item).length !==
      checkSchema.properties.suggestions.items.required.length
  )
    return false;
  const {
    start,
    end,
    original,
    replacement,
    category,
    reason,
    leftContext,
    rightContext,
  } = item;
  return (
    typeof start === 'number' &&
    Number.isSafeInteger(start) &&
    start >= 0 &&
    typeof end === 'number' &&
    Number.isSafeInteger(end) &&
    end >= start &&
    typeof original === 'string' &&
    original.length <= 1200 &&
    typeof replacement === 'string' &&
    replacement.length <= 2400 &&
    replacement.isWellFormed() &&
    !['\u0000', '\u000b', '\u000c'].some((character) =>
      replacement.includes(character),
    ) &&
    suggestionCategories.some((allowed) => allowed === category) &&
    typeof reason === 'string' &&
    reason.trim().length > 0 &&
    reason.length <= 240 &&
    !/[\r\n]/u.test(reason) &&
    [...sentences.segment(reason.trim())].length === 1 &&
    typeof leftContext === 'string' &&
    leftContext.length <= 24 &&
    typeof rightContext === 'string' &&
    rightContext.length <= 24
  );
}

export function parseCheckOutput(text: string): CheckResult | undefined {
  const value = parseOutput(text);
  if (
    !value ||
    Object.keys(value).length !== 1 ||
    !Array.isArray(value.suggestions) ||
    value.suggestions.length > 12
  )
    return;
  if (value.suggestions.every(isCandidate))
    return { suggestions: value.suggestions };
}

export function parseRewriteOutput(text: string): RewriteResult | undefined {
  const value = parseOutput(text);
  if (
    value &&
    Object.keys(value).length === 1 &&
    typeof value.replacement === 'string' &&
    value.replacement.trim().length > 0 &&
    value.replacement.length <= 12000 &&
    value.replacement.isWellFormed() &&
    !Array.from(value.replacement).some(
      (character) =>
        character < ' ' && character !== '\n' && character !== '\t',
    )
  )
    return { replacement: value.replacement };
}

export function parseToneSummaryOutput(
  text: string,
): ToneSummaryResult | undefined {
  const value = parseOutput(text);
  if (!value || Object.keys(value).length !== 3) return;
  const { status, label, explanation } = value;
  if (
    (status === 'mixed' || status === 'insufficient') &&
    label === '' &&
    explanation === ''
  )
    return { status };
  const valid = (part: unknown, limit: number): part is string =>
    typeof part === 'string' &&
    part.trim().length > 0 &&
    part.length <= limit &&
    part.isWellFormed() &&
    !Array.from(part).some(
      (character) => character < ' ' || character === '\u007f',
    );
  if (
    status === 'summary' &&
    valid(label, 40) &&
    valid(explanation, 240) &&
    [...sentences.segment(explanation.trim())].length === 1
  )
    return { status, label: label.trim(), explanation: explanation.trim() };
}
