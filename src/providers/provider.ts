import type {
  CheckResult,
  RewriteResult,
  SuggestionCategory,
} from '../suggestions/model';
import type { WritingStyle } from '../settings/style';
import type { OutputFormat } from './profiles';

export type Dialect = 'en-US' | 'en-GB';

export type CheckInput = Readonly<{
  text: string;
  dialect: Dialect;
  style?: WritingStyle;
  categories: readonly SuggestionCategory[];
  before?: string;
  after?: string;
}>;

export type RewriteInput = Readonly<{
  text: string;
  dialect: Dialect;
  style?: WritingStyle;
  operation: 'improve' | 'shorten' | 'expand' | 'change-tone';
  tone?: string;
}>;
export const rewriteLimit = 4000;
export const toneLimit = 240;
export const toneDraftLimit = 4000;
export type ToneSummaryInput = Readonly<{ text: string; dialect: Dialect }>;
export type ToneSummaryResult =
  | { status: 'summary'; label: string; explanation: string }
  | { status: 'mixed' | 'insufficient' };

export type ProviderCapabilities = Readonly<{
  check: boolean;
  rewrite: boolean;
  format?: OutputFormat;
}>;
export type ProviderError =
  | 'busy'
  | 'auth'
  | 'connectivity'
  | 'capability'
  | 'rate-limit'
  | 'timeout'
  | 'malformed-output'
  | 'cancelled'
  | 'permission'
  | 'redirect'
  | 'refusal'
  | 'model-unavailable'
  | 'token-limit-parameter'
  | 'consent'
  | 'profile';

export type ProviderFailure = {
  ok: false;
  error: ProviderError;
  retryAfterMs?: number;
};
export type ProviderResult<T> = { ok: true; value: T } | ProviderFailure;

/** Provider transport is independent of extension policy and Chrome APIs. */
export interface Provider {
  readonly capabilities: ProviderCapabilities;
  probe(signal: AbortSignal): Promise<ProviderResult<ProviderCapabilities>>;
  check(
    input: CheckInput,
    signal: AbortSignal,
  ): Promise<ProviderResult<CheckResult>>;
  rewrite(
    input: RewriteInput,
    signal: AbortSignal,
  ): Promise<ProviderResult<RewriteResult>>;
  toneSummary(
    input: ToneSummaryInput,
    signal: AbortSignal,
  ): Promise<ProviderResult<ToneSummaryResult>>;
}
