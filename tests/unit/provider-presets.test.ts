import { describe, expect, it } from 'bun:test';
import { presets, type ApiFormat } from '../../src/providers/profiles';
import { createProvider } from '../../src/providers/transport';
import {
  chat,
  json,
  messagesReply,
  startContractProvider,
} from '../e2e/contract-provider';

const signal = () => new AbortController().signal;
const token = 'mock-provider-token';
const profile = (
  origin: string,
  apiFormat: ApiFormat,
  model = 'fixture-model',
) => ({
  baseUrl: `${origin}/gateway/v1`,
  apiFormat,
  model,
});

describe('provider preset contracts', () => {
  it('uses the expected starting destination for each preset', () => {
    expect(
      Object.fromEntries(
        Object.entries(presets).map(([key, value]) => [key, value.baseUrl]),
      ),
    ).toEqual({
      openai: 'https://api.openai.com/v1',
      anthropic: 'https://api.anthropic.com',
      deepseek: 'https://api.deepseek.com',
      custom: '',
    });
  });

  it('uses native Messages paths, schema, authentication and version headers', async () => {
    const mock = await startContractProvider(({ body }, response) => {
      const rewrite = JSON.stringify(body?.messages).includes('"operation');
      json(
        response,
        messagesReply(rewrite ? '{"replacement":"A short draft."}' : undefined),
      );
    });
    try {
      const provider = createProvider(profile(mock.origin, 'anthropic'), token);
      expect(await provider.probe(signal())).toMatchObject({
        ok: true,
        value: { format: 'schema' },
      });
      expect(
        await provider.rewrite(
          {
            text: 'A rather long draft.',
            dialect: 'en-US',
            operation: 'shorten',
          },
          signal(),
        ),
      ).toEqual({
        ok: true,
        value: { replacement: 'A short draft.' },
      });
      expect(mock.requests.map(({ path }) => path)).toEqual([
        '/gateway/v1/messages',
        '/gateway/v1/messages',
      ]);
      for (const request of mock.requests) {
        expect(request.headers).toMatchObject({
          'x-api-key': token,
          'anthropic-version': '2023-06-01',
        });
        expect(request.headers.authorization).toBeUndefined();
      }
      expect(mock.requests[0]?.body).toMatchObject({
        model: 'fixture-model',
        max_tokens: 2048,
        system: expect.stringContaining('UTF-16'),
        messages: [
          {
            role: 'user',
            content: expect.stringContaining('This is a sample sentence.'),
          },
        ],
        output_config: {
          format: {
            type: 'json_schema',
            schema: { required: ['suggestions'] },
          },
        },
      });
      expect(mock.requests[1]?.body?.output_config).toMatchObject({
        format: { type: 'json_schema', schema: { required: ['replacement'] } },
      });
      expect(mock.requests[1]?.body?.response_format).toBeUndefined();
    } finally {
      await mock.close();
    }
  });

  it('uses validated plain JSON for native Messages when output_config is unsupported', async () => {
    const mock = await startContractProvider(({ body }, response) => {
      if (body?.output_config)
        return json(
          response,
          {
            error: {
              type: 'invalid_request_error',
              message: 'This model does not support output_config.format',
            },
          },
          400,
        );
      json(
        response,
        messagesReply(
          body?.model === 'invalid'
            ? '{"suggestions":[{}]}'
            : '{"suggestions":[]}',
        ),
      );
    });
    try {
      expect(
        await createProvider(profile(mock.origin, 'anthropic'), token).probe(
          signal(),
        ),
      ).toMatchObject({ ok: true, value: { format: 'plain' } });
      expect(
        await createProvider(
          profile(mock.origin, 'anthropic', 'invalid'),
          token,
        ).probe(signal()),
      ).toEqual({ ok: false, error: 'malformed-output' });
      expect(
        mock.requests.map(({ body }) => Boolean(body?.output_config)),
      ).toEqual([true, false, true, false]);
    } finally {
      await mock.close();
    }
  });

  it('distinguishes native refusal, truncation and missing model without retrying them', async () => {
    const mock = await startContractProvider(({ body }, response) => {
      if (body?.model === 'missing')
        return json(
          response,
          { error: { type: 'not_found_error', message: 'model: missing' } },
          404,
        );
      json(
        response,
        messagesReply(
          '{"suggestions":[]}',
          body?.model === 'refuse' ? 'refusal' : 'max_tokens',
        ),
      );
    });
    try {
      for (const [model, error] of [
        ['missing', 'model-unavailable'],
        ['refuse', 'refusal'],
        ['truncated', 'malformed-output'],
      ] as const) {
        const provider = createProvider(
          profile(mock.origin, 'anthropic', model),
          token,
        );
        expect(await provider.probe(signal())).toEqual({ ok: false, error });
      }
      expect(mock.requests).toHaveLength(3);
    } finally {
      await mock.close();
    }
  });

  it('can probe a keyless compatible server that only accepts the legacy token field', async () => {
    const mock = await startContractProvider(({ body }, response) => {
      if (body?.max_completion_tokens)
        return json(
          response,
          { error: { message: 'Unknown field max_completion_tokens' } },
          400,
        );
      json(response, chat());
    });
    try {
      const provider = createProvider(
        profile(mock.origin, 'openai-compatible'),
      );
      expect(await provider.probe(signal())).toMatchObject({
        ok: true,
        value: { format: 'schema' },
      });
      expect(mock.requests).toHaveLength(2);
      expect(mock.requests[1]?.body?.max_tokens).toBe(2048);
      expect(mock.requests[1]?.headers.authorization).toBeUndefined();
    } finally {
      await mock.close();
    }
  });
});
