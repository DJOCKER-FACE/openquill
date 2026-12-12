import { isRecord } from '../messages';
import { writingStyles } from '../settings/style';
import type { CheckResult } from '../suggestions/model';
import { anthropicBody, anthropicContent, anthropicHeaders } from './anthropic';
import { failure, requestJson, type ProviderFetch } from './http';
import {
  checkSchema,
  parseCheckOutput,
  parseRewriteOutput,
  rewriteSchema,
  parseToneSummaryOutput,
  toneSummarySchema,
} from './output';
import type { OutputFormat, Profile } from './profiles';
import { checkCorrection, checkPrompt } from './prompts/check';
import { rewritePrompt } from './prompts/rewrite';
import { toneSummaryPrompt } from './prompts/tone-summary';
import { groundCheck } from './validate-check';
import type {
  CheckInput,
  Provider,
  ProviderError,
  ProviderResult,
  RewriteInput,
  ToneSummaryInput,
} from './provider';

type Operation = 'check' | 'rewrite' | 'tone_summary';

type ProviderHooks = {
  fetch?: ProviderFetch;
  onAttempt?: (operation: Operation, error?: ProviderError) => void;
  onCheckOutput?: (
    input: CheckInput,
    raw: CheckResult,
    grounded: CheckResult,
  ) => void;
};

function responseFormat(format: OutputFormat, name: string, schema: object) {
  switch (format) {
    case 'schema':
      return {
        type: 'json_schema',
        json_schema: { name, strict: true, schema },
      };
    case 'json':
      return { type: 'json_object' };
    case 'plain':
      return undefined;
  }
}

function completionContent(value: unknown): ProviderResult<string> {
  const choice =
    isRecord(value) && Array.isArray(value.choices)
      ? value.choices[0]
      : undefined;
  if (!isRecord(choice)) return failure('malformed-output');
  const message = isRecord(choice.message) ? choice.message : {};
  if (
    choice.finish_reason === 'content_filter' ||
    (typeof message.refusal === 'string' && message.refusal)
  )
    return failure('refusal');
  return choice.finish_reason === 'stop' && typeof message.content === 'string'
    ? { ok: true, value: message.content }
    : failure('malformed-output');
}

export function createProvider(
  profile: Pick<Profile, 'baseUrl' | 'apiFormat' | 'model' | 'format'>,
  key?: string,
  timeoutMs = 12_000,
  hooks?: ProviderHooks,
): Provider & {
  probe(
    signal: AbortSignal,
  ): Promise<
    ProviderResult<{ check: true; rewrite: true; format: OutputFormat }>
  >;
} {
  const nativeMessages = profile.apiFormat === 'anthropic';
  const endpoint = nativeMessages
    ? profile.baseUrl.endsWith('/v1')
      ? 'messages'
      : 'v1/messages'
    : 'chat/completions';
  const formats: readonly OutputFormat[] = nativeMessages
    ? ['schema', 'plain']
    : ['schema', 'json', 'plain'];
  const headers: Record<string, string> = nativeMessages
    ? anthropicHeaders(key)
    : key
      ? { authorization: `Bearer ${key}` }
      : {};
  const capabilities = { check: true, rewrite: true } as const;
  let tokenLimit = 'max_completion_tokens';
  async function complete<T>(
    name: Operation,
    input: CheckInput | RewriteInput | ToneSummaryInput,
    parse: (text: string) => T | undefined,
    signal: AbortSignal,
    probe = false,
  ): Promise<ProviderResult<{ result: T; format: OutputFormat }>> {
    const firstFormat =
      !probe && profile.format ? formats.indexOf(profile.format) : 0;
    const candidates = formats.slice(Math.max(0, firstFormat));
    const timeout = AbortSignal.timeout(
      name === 'rewrite' ? 25_000 : timeoutMs,
    );
    const schema = {
      check: checkSchema,
      rewrite: rewriteSchema,
      tone_summary: toneSummarySchema,
    }[name];
    const task =
      'operation' in input
        ? rewritePrompt(input.operation)
        : name === 'tone_summary'
          ? toneSummaryPrompt
          : checkPrompt;
    const style =
      'style' in input && input.style
        ? `\nThe writer chose the ${writingStyles[input.style].label.toLowerCase()} style. ${writingStyles[input.style].guidance} Correctness and the writer’s meaning come first.`
        : '';
    const system = `${task}${style}\nJSON Schema: ${JSON.stringify(schema)}`;
    const user = JSON.stringify(input);
    async function requestCompletion(
      format: OutputFormat,
      instruction: string,
    ): Promise<ProviderResult<T>> {
      const body = () =>
        nativeMessages
          ? anthropicBody(profile.model, instruction, user, format, schema)
          : {
              model: profile.model,
              messages: [
                { role: 'system', content: instruction },
                { role: 'user', content: user },
              ],
              response_format: responseFormat(format, name, schema),
              [tokenLimit]: 2048,
            };
      const request = () =>
        requestJson(
          profile.baseUrl,
          endpoint,
          headers,
          signal,
          timeout,
          body(),
          hooks?.fetch,
        );
      let result = await request();
      if (
        !nativeMessages &&
        !result.ok &&
        result.error === 'token-limit-parameter' &&
        tokenLimit !== 'max_tokens'
      ) {
        tokenLimit = 'max_tokens';
        result = await request();
      }
      if (!result.ok) return result;
      const content = nativeMessages
        ? anthropicContent(result.value)
        : completionContent(result.value);
      if (!content.ok) return content;
      const output = parse(content.value);
      return output ? { ok: true, value: output } : failure('malformed-output');
    }
    async function attempt(format: OutputFormat, instruction: string) {
      const result = await requestCompletion(format, instruction);
      hooks?.onAttempt?.(name, result.ok ? undefined : result.error);
      return result;
    }
    for (const format of candidates) {
      let result = await attempt(format, system);
      if (!result.ok && result.error === 'capability' && format !== 'plain')
        continue;
      if (
        !probe &&
        name === 'check' &&
        !result.ok &&
        result.error === 'malformed-output' &&
        !signal.aborted &&
        !timeout.aborted
      )
        result = await attempt(format, `${system}\n${checkCorrection}`);
      return result.ok
        ? { ok: true, value: { result: result.value, format } }
        : result;
    }
    return failure('capability');
  }

  return {
    capabilities,
    async probe(signal) {
      const result = await complete(
        'check',
        {
          text: 'This is a sample sentence.',
          dialect: 'en-US',
          categories: ['spelling', 'grammar', 'punctuation'],
        },
        parseCheckOutput,
        signal,
        true,
      );
      return result.ok
        ? { ok: true, value: { ...capabilities, format: result.value.format } }
        : result;
    },
    async check(input, signal) {
      const result = await complete('check', input, parseCheckOutput, signal);
      if (!result.ok) return result;
      const raw = result.value.result;
      const grounded = groundCheck(input, raw);
      hooks?.onCheckOutput?.(input, raw, grounded);
      return { ok: true, value: grounded };
    },
    async rewrite(input, signal) {
      const result = await complete(
        'rewrite',
        input,
        parseRewriteOutput,
        signal,
      );
      return result.ok ? { ok: true, value: result.value.result } : result;
    },
    async toneSummary(input, signal) {
      const result = await complete(
        'tone_summary',
        input,
        parseToneSummaryOutput,
        signal,
      );
      return result.ok ? { ok: true, value: result.value.result } : result;
    },
  };
}
