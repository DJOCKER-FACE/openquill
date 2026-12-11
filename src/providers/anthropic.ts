import { isRecord } from '../messages';
import { failure } from './http';
import type { OutputFormat } from './profiles';
import type { ProviderResult } from './provider';

export function anthropicHeaders(key?: string): Record<string, string> {
  return {
    'anthropic-version': '2023-06-01',
    ...(key ? { 'x-api-key': key } : {}),
  };
}

export function anthropicBody(
  model: string,
  system: string,
  user: string,
  format: OutputFormat,
  schema: object,
) {
  return {
    model,
    system,
    messages: [{ role: 'user', content: user }],
    max_tokens: 2048,
    output_config:
      format === 'schema'
        ? { format: { type: 'json_schema', schema } }
        : undefined,
  };
}

export function anthropicContent(value: unknown): ProviderResult<string> {
  if (!isRecord(value)) return failure('malformed-output');
  if (value.stop_reason === 'refusal') return failure('refusal');
  if (
    (value.stop_reason !== 'end_turn' &&
      value.stop_reason !== 'stop_sequence') ||
    !Array.isArray(value.content)
  )
    return failure('malformed-output');
  const blocks = value.content.filter(isRecord);
  if (blocks.some(({ type }) => type === 'refusal')) return failure('refusal');
  const text = blocks
    .map((block) =>
      block.type === 'text' && typeof block.text === 'string' ? block.text : '',
    )
    .join('');
  return text ? { ok: true, value: text } : failure('malformed-output');
}
