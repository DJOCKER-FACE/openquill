import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isRecord } from '../src/messages';
import type { ProviderFetch } from '../src/providers/http';

const cache = new URL('./.cache/', import.meta.url);

type Usage = { input: number; output: number };
type Exchange = {
  cached: boolean;
  elapsedMs: number;
  usage?: Usage;
  returnedModel?: string;
};

function readEnvelope(body: string) {
  try {
    const value: unknown = JSON.parse(body);
    if (isRecord(value)) return value;
  } catch {
    // The provider adapter handles malformed responses.
  }
}

function tokens(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function exchange(body: string, cached: boolean, elapsedMs: number): Exchange {
  const value = readEnvelope(body);
  const usage = value?.usage;
  const input = isRecord(usage)
    ? (usage.prompt_tokens ?? usage.input_tokens)
    : undefined;
  const output = isRecord(usage)
    ? (usage.completion_tokens ?? usage.output_tokens)
    : undefined;
  return {
    cached,
    elapsedMs,
    usage: tokens(input) && tokens(output) ? { input, output } : undefined,
    returnedModel:
      typeof value?.model === 'string' &&
      /^[a-z\d_./:-]{1,200}$/iu.test(value.model)
        ? value.model
        : undefined,
  };
}

export function cachedFetcher(
  round: number,
  key: string | undefined,
  exchanges: Exchange[],
): ProviderFetch {
  return async (url, init) => {
    if (typeof init?.body !== 'string') return fetch(url, init);
    const hash = createHash('sha256')
      .update(JSON.stringify([round, String(url), init.method, init.body]))
      .digest('hex');
    const target = new URL(hash + '.json', cache);
    try {
      const stored: unknown = JSON.parse(await readFile(target, 'utf8'));
      if (
        isRecord(stored) &&
        typeof stored.body === 'string' &&
        typeof stored.elapsedMs === 'number'
      ) {
        exchanges.push(exchange(stored.body, true, stored.elapsedMs));
        return new Response(stored.body);
      }
    } catch (error) {
      if (
        !(error instanceof SyntaxError) &&
        (!isRecord(error) || error.code !== 'ENOENT')
      )
        throw error;
    }
    const start = performance.now();
    try {
      const response = await fetch(url, init);
      if (!response.ok) {
        exchanges.push({ cached: false, elapsedMs: performance.now() - start });
        return response;
      }
      const length = Number(response.headers.get('content-length'));
      if (length > 512_000 || !response.body) {
        exchanges.push({ cached: false, elapsedMs: performance.now() - start });
        return response;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let body = '';
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > 512_000) {
            await reader.cancel();
            break;
          }
          body += decoder.decode(part.value, { stream: true });
        }
        body += decoder.decode();
      } finally {
        reader.releaseLock();
      }
      const elapsedMs = performance.now() - start;
      if (size > 512_000) {
        exchanges.push({ cached: false, elapsedMs });
        return new Response(null);
      }
      const containsKey = Boolean(key && body.includes(key));
      exchanges.push(exchange(containsKey ? '' : body, false, elapsedMs));
      if (!containsKey) {
        const temporary = new URL(
          hash + '.' + crypto.randomUUID() + '.tmp',
          cache,
        );
        await mkdir(cache, { recursive: true });
        await writeFile(temporary, JSON.stringify({ body, elapsedMs }));
        await rename(temporary, target);
      }
      return new Response(body);
    } catch (error) {
      exchanges.push({ cached: false, elapsedMs: performance.now() - start });
      throw error;
    }
  };
}

export function summarizeExchanges(exchanges: readonly Exchange[]) {
  function summarize(rows: readonly Exchange[]) {
    return {
      exchanges: rows.length,
      usageReported: rows.filter((row) => row.usage).length,
      input: rows.reduce((n, row) => n + (row.usage?.input ?? 0), 0),
      output: rows.reduce((n, row) => n + (row.usage?.output ?? 0), 0),
    };
  }
  return {
    live: summarize(exchanges.filter((row) => !row.cached)),
    replay: summarize(exchanges.filter((row) => row.cached)),
    returnedModels: [
      ...new Set(exchanges.flatMap((row) => row.returnedModel ?? [])),
    ].sort(),
  };
}
