import { describe, expect, it } from 'bun:test';
import { chat, json, startContractProvider } from '../e2e/contract-provider';
import { parseProviderRequest } from '../../src/providers/messages';
import { parseDestination } from '../../src/providers/profiles';
import { createProvider } from '../../src/providers/transport';

const key = 'test-loopback-key';
const input = {
  text: 'A sample.',
  dialect: 'en-US',
  categories: ['spelling'],
} as const;
const signal = () => new AbortController().signal;
const profile = (origin: string) => ({
  baseUrl: `${origin}/vendor/openai/v1`,
  model: 'test-model',
  apiFormat: 'openai-compatible' as const,
});

describe('OpenAI-compatible provider contracts', () => {
  it('pins the destination, preserves the path prefix, and rejects unsafe URL components', () => {
    expect(parseDestination('http://127.0.0.1:7777/vendor/v1/')).toEqual({
      origin: 'http://127.0.0.1:7777',
      baseUrl: 'http://127.0.0.1:7777/vendor/v1',
      pattern: 'http://127.0.0.1/*',
    });
    for (const url of [
      'http://example.com/v1',
      'ftp://localhost',
      'https://user:pass@example.com/v1',
      'https://example.com/v1?key=token',
      'https://example.com/v1#fragment',
      'http://127.0.0.1.example.com',
      'https://example.com\\elsewhere',
    ])
      expect(parseDestination(url)).toBeUndefined();
  });

  it('probes strict JSON using only synthetic text', async () => {
    const mock = await startContractProvider((_, response) =>
      json(response, chat()),
    );
    try {
      const provider = createProvider(profile(mock.origin), key);
      expect(await provider.probe(signal())).toMatchObject({
        ok: true,
        value: { format: 'schema' },
      });
      expect(mock.requests).toMatchObject([
        {
          method: 'POST',
          path: '/vendor/openai/v1/chat/completions',
          headers: { authorization: `Bearer ${key}` },
          body: {
            model: 'test-model',
            max_completion_tokens: 2048,
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'check', strict: true },
            },
            messages: [
              { role: 'system' },
              {
                role: 'user',
                content: expect.stringContaining('This is a sample sentence.'),
              },
            ],
          },
        },
      ]);
    } finally {
      await mock.close();
    }
  });

  it('negotiates JSON only after a capability rejection and rejects invalid output', async () => {
    const mock = await startContractProvider(({ body }, response) => {
      if (
        body?.response_format &&
        JSON.stringify(body.response_format).includes('json_schema')
      )
        return json(
          response,
          {
            error: {
              param: 'response_format',
              message: 'Unsupported json_schema',
            },
          },
          400,
        );
      const bad = JSON.stringify(body?.messages).includes('A sample.');
      json(
        response,
        chat(bad ? '{"suggestions":[{"original":1}]}' : '{"suggestions":[]}'),
      );
    });
    try {
      const provider = createProvider(profile(mock.origin), key);
      expect(await provider.probe(signal())).toMatchObject({
        ok: true,
        value: { format: 'json' },
      });
      const negotiated = createProvider(
        { ...profile(mock.origin), format: 'json' },
        key,
      );
      expect(await negotiated.check(input, signal())).toEqual({
        ok: false,
        error: 'malformed-output',
      });
      expect(
        mock.requests.map(({ body }) => body?.response_format),
      ).toMatchObject([
        { type: 'json_schema' },
        { type: 'json_object' },
        { type: 'json_object' },
        { type: 'json_object' },
      ]);
    } finally {
      await mock.close();
    }
  });

  it('rejects redirects without forwarding the body or authorization', async () => {
    const other = await startContractProvider((_, response) =>
      json(response, chat()),
    );
    const mock = await startContractProvider((_, response) => {
      response.writeHead(307, { location: other.origin + '/redirected' }).end();
    });
    try {
      expect(
        await createProvider(profile(mock.origin), key).check(input, signal()),
      ).toEqual({ ok: false, error: 'redirect' });
      expect(mock.requests).toHaveLength(1);
      expect(other.requests).toEqual([]);
    } finally {
      await Promise.all([mock.close(), other.close()]);
    }
  });

  it('reports timeout and caller cancellation while waiting for the response body', async () => {
    const firstRequest = Promise.withResolvers<void>();
    const mock = await startContractProvider((_, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{"choices":[');
      firstRequest.resolve();
    });
    try {
      const controller = new AbortController();
      const delayed = createProvider(profile(mock.origin), key).probe(
        controller.signal,
      );
      await firstRequest.promise;
      controller.abort();
      expect(await delayed).toEqual({ ok: false, error: 'cancelled' });
      const timed = createProvider(profile(mock.origin), key, 250);
      expect(await timed.probe(signal())).toEqual({
        ok: false,
        error: 'timeout',
      });
      expect(mock.requests).toHaveLength(2);
    } finally {
      await mock.close();
    }
  });

  it('rejects malformed or oversize check envelopes before reaching a transport', () => {
    const jobId = '46304def-245a-492b-b897-8873e2841515';
    const message = {
      version: 1,
      type: 'provider-check',
      payload: { jobId, input },
    } as const;
    expect(parseProviderRequest(message)).toEqual(message);
    expect(
      parseProviderRequest({
        ...message,
        payload: { jobId, input: { ...input, text: 'a'.repeat(1201) } },
      }),
    ).toBeUndefined();
    expect(
      parseProviderRequest({
        ...message,
        payload: { jobId, input: { ...input, before: 'a'.repeat(201) } },
      }),
    ).toBeUndefined();
  });
});
