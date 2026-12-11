import { describe, expect, it } from 'bun:test';
import type { FieldSnapshot } from '../../src/fields/adapter';
import { parseToneSummaryOutput } from '../../src/providers/output';
import { createProvider } from '../../src/providers/transport';
import { readToneDraft } from '../../src/tone/draft';
import {
  json,
  messagesReply,
  startContractProvider,
} from '../e2e/contract-provider';

function snapshot(
  text: string,
  protectedSpans: FieldSnapshot['protectedSpans'] = [],
): FieldSnapshot {
  return {
    text,
    protectedSpans,
    fieldId: 'field-1',
    revision: 1,
    selection: null,
    segments: [],
  };
}

describe('draft tone', () => {
  it('requires sufficient text and excludes protected material', () => {
    expect(readToneDraft(snapshot('Thanks so much!'))).toEqual({
      kind: 'short',
    });
    expect(
      readToneDraft(snapshot('123 123 123 123 123 123 123 123 123')),
    ).toEqual({ kind: 'short' });
    const draft = 'Thank you for taking the time to review the report.';
    expect(
      readToneDraft(snapshot(`PRIVATE ${draft}`, [{ start: 0, end: 8 }])),
    ).toEqual({ kind: 'draft', text: draft });
    expect(readToneDraft(snapshot('Team update. '.repeat(400)))).toEqual({
      kind: 'long',
    });
  });

  it('distinguishes a mixed tone and insufficient context from malformed output', () => {
    const parse = (result: object) =>
      parseToneSummaryOutput(JSON.stringify(result));
    expect(parse({ status: 'mixed', label: '', explanation: '' })).toEqual({
      status: 'mixed',
    });
    expect(
      parse({ status: 'insufficient', label: '', explanation: '' }),
    ).toEqual({ status: 'insufficient' });
    expect(
      parse({ status: 'mixed', label: 'Friendly', explanation: '' }),
    ).toBeUndefined();
    expect(
      parse({
        status: 'summary',
        label: 'Friendly',
        explanation: 'First sentence. Another sentence.',
      }),
    ).toBeUndefined();
    expect(
      parse({
        status: 'summary',
        label: 'Friendly',
        explanation: 'The opening thanks the reader.',
      }),
    ).toEqual({
      status: 'summary',
      label: 'Friendly',
      explanation: 'The opening thanks the reader.',
    });
  });

  it('sends structured tone requests through the Anthropic contract', async () => {
    const result = { status: 'mixed', label: '', explanation: '' };
    const mock = await startContractProvider((_, response) =>
      json(response, messagesReply(JSON.stringify(result))),
    );
    try {
      const provider = createProvider({
        baseUrl: `${mock.origin}/v1`,
        apiFormat: 'anthropic',
        model: 'fixture',
      });
      const input = {
        text: 'Thank you for helping. This is unacceptable and must stop.',
        dialect: 'en-GB',
      } as const;
      await expect(
        provider.toneSummary(input, AbortSignal.timeout(5000)),
      ).resolves.toEqual({ ok: true, value: { status: 'mixed' } });
      expect(mock.requests).toHaveLength(1);
      expect(mock.requests[0]).toMatchObject({
        path: '/v1/messages',
        body: {
          messages: [{ role: 'user', content: JSON.stringify(input) }],
          output_config: {
            format: {
              type: 'json_schema',
              schema: { required: ['status', 'label', 'explanation'] },
            },
          },
        },
      });
    } finally {
      await mock.close();
    }
  });
});
