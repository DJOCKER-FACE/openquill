import { isRecord, type Envelope } from '../messages';
import { isWritingStyle } from '../settings/style';
import {
  suggestionCategories,
  type CheckResult,
  type RewriteResult,
  type SuggestionCategory,
} from '../suggestions/model';
import {
  isProfileId,
  parseProfileDraft,
  type ProfileDraft,
  type ProfileState,
} from './profiles';
import {
  rewriteLimit,
  toneLimit,
  toneDraftLimit,
  type CheckInput,
  type ProviderCapabilities,
  type ProviderResult,
  type RewriteInput,
  type ToneSummaryInput,
  type ToneSummaryResult,
} from './provider';

export type SiteProviderState = {
  origin: string;
  live: boolean;
  profile?: { id: string; name: string; baseUrl: string; model: string };
};

export type FrameProviderState = {
  token: string;
  live: boolean;
  profile?: NonNullable<SiteProviderState['profile']>;
};
export type JobTarget = { jobId: string; fieldId?: string; token?: string };

export type ProviderRequest =
  | Envelope<'provider-profiles', null>
  | Envelope<'provider-save' | 'provider-probe', ProfileDraft>
  | Envelope<'provider-active' | 'provider-remove', { id: string }>
  | Envelope<'provider-site', { tabId: number }>
  | Envelope<
      'provider-consent',
      {
        tabId: number;
        origin: string;
        profileId: string;
        baseUrl: string;
        enabled: boolean;
      }
    >
  | Envelope<'provider-check', JobTarget & { input: CheckInput }>
  | Envelope<'provider-rewrite', Required<JobTarget> & { input: RewriteInput }>
  | Envelope<
      'provider-tone-summary',
      Required<JobTarget> & { input: ToneSummaryInput }
    >
  | Envelope<'provider-authorize-edit', { token: string; live: boolean }>
  | Envelope<'provider-cancel', { jobId: string }>;

export type ProviderResponse =
  | Envelope<'provider-profiles', ProfileState>
  | Envelope<'provider-site', SiteProviderState | null>
  | Envelope<'provider-error', { message: string }>
  | Envelope<'provider-probe', ProviderResult<ProviderCapabilities>>
  | Envelope<'provider-check', ProviderResult<CheckResult>>
  | Envelope<'provider-rewrite', ProviderResult<RewriteResult>>
  | Envelope<'provider-tone-summary', ProviderResult<ToneSummaryResult>>
  | Envelope<'provider-authorize-edit', { allowed: boolean }>;

function isFieldId(value: unknown): value is string {
  return typeof value === 'string' && /^field-[\d-]{3,40}$/.test(value);
}

function parseRewriteInput(input: unknown): RewriteInput | undefined {
  if (!isRecord(input)) return;
  const { text, dialect, style, operation, tone } = input;
  if (
    Object.keys(input).some(
      (key) => !['text', 'dialect', 'style', 'operation', 'tone'].includes(key),
    ) ||
    typeof text !== 'string' ||
    !text.trim() ||
    !text.isWellFormed() ||
    text.length > rewriteLimit ||
    (dialect !== 'en-US' && dialect !== 'en-GB') ||
    (style !== undefined && !isWritingStyle(style))
  )
    return;
  if (operation === 'change-tone') {
    if (
      typeof tone === 'string' &&
      tone.length <= toneLimit &&
      tone.trim() &&
      tone.isWellFormed()
    )
      return { text, dialect, style, operation, tone: tone.trim() };
  } else if (
    tone === undefined &&
    (operation === 'improve' ||
      operation === 'shorten' ||
      operation === 'expand')
  ) {
    return { text, dialect, style, operation };
  }
}

function parseCheckInput(input: unknown): CheckInput | undefined {
  if (!isRecord(input)) return;
  const { text, dialect, style, categories, before, after } = input;
  if (
    Object.keys(input).some(
      (key) =>
        !['text', 'dialect', 'style', 'categories', 'before', 'after'].includes(
          key,
        ),
    ) ||
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 1200 ||
    (dialect !== 'en-US' && dialect !== 'en-GB') ||
    (style !== undefined && !isWritingStyle(style)) ||
    !Array.isArray(categories) ||
    categories.length > suggestionCategories.length ||
    !categories.length ||
    !categories.every((category) => suggestionCategories.includes(category)) ||
    (before !== undefined &&
      (typeof before !== 'string' || before.length > 200)) ||
    (after !== undefined && (typeof after !== 'string' || after.length > 200))
  )
    return;
  return {
    text,
    dialect,
    style,
    categories: [...new Set<SuggestionCategory>(categories)],
    before,
    after,
  };
}

export function parseProviderRequest(
  message: unknown,
): ProviderRequest | undefined {
  if (!isRecord(message) || message.version !== 1) return;
  const { type, payload } = message;
  if (type === 'provider-profiles' && payload === null)
    return { version: 1, type, payload };
  if (!isRecord(payload)) return;
  switch (type) {
    case 'provider-save':
    case 'provider-probe': {
      const draft = parseProfileDraft(payload);
      if (draft) return { version: 1, type, payload: draft };
      return;
    }
    case 'provider-active':
    case 'provider-remove':
      if (isProfileId(payload.id))
        return { version: 1, type, payload: { id: payload.id } };
      return;
    case 'provider-site':
    case 'provider-consent': {
      const { tabId, origin, profileId, baseUrl, enabled } = payload;
      if (
        typeof tabId !== 'number' ||
        !Number.isSafeInteger(tabId) ||
        tabId < 0
      )
        return;
      if (type === 'provider-site')
        return { version: 1, type, payload: { tabId } };
      if (
        typeof origin === 'string' &&
        origin.length <= 2048 &&
        isProfileId(profileId) &&
        typeof baseUrl === 'string' &&
        baseUrl.length <= 2048 &&
        typeof enabled === 'boolean'
      )
        return {
          version: 1,
          type,
          payload: { tabId, origin, profileId, baseUrl, enabled },
        };
      return;
    }
    case 'provider-check':
    case 'provider-cancel': {
      if (!isProfileId(payload.jobId)) return;
      if (type === 'provider-cancel')
        return { version: 1, type, payload: { jobId: payload.jobId } };
      const input = parseCheckInput(payload.input);
      const { fieldId, token } = payload;
      if (
        input &&
        (fieldId === undefined || isFieldId(fieldId)) &&
        (token === undefined || isProfileId(token))
      )
        return {
          version: 1,
          type,
          payload: { jobId: payload.jobId, fieldId, token, input },
        };
      return;
    }
    case 'provider-rewrite': {
      const { jobId, fieldId, token } = payload;
      if (!isProfileId(jobId) || !isFieldId(fieldId) || !isProfileId(token))
        return;
      const input = parseRewriteInput(payload.input);
      if (input)
        return { version: 1, type, payload: { jobId, fieldId, token, input } };
      return;
    }
    case 'provider-tone-summary': {
      const { jobId, fieldId, token, input } = payload;
      if (
        !isProfileId(jobId) ||
        !isFieldId(fieldId) ||
        !isProfileId(token) ||
        !isRecord(input) ||
        Object.keys(input).length !== 2
      )
        return;
      const { text, dialect } = input;
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        text.length > toneDraftLimit ||
        !text.isWellFormed() ||
        (dialect !== 'en-US' && dialect !== 'en-GB')
      )
        return;
      return {
        version: 1,
        type,
        payload: { jobId, fieldId, token, input: { text, dialect } },
      };
    }
    case 'provider-authorize-edit': {
      const { token, live } = payload;
      if (isProfileId(token) && typeof live === 'boolean')
        return { version: 1, type, payload: { token, live } };
    }
  }
}
