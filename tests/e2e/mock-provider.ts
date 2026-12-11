import { createServer } from 'node:http';
import { isUtf16Range } from '../../src/fields/utf16';
import type { CheckInput, Provider } from '../../src/providers/provider';
import type { CheckResult } from '../../src/suggestions/model';

/** Loopback-only fixture provider with a release gate for deterministic response timing. */
export async function startMockProvider() {
  const requests: CheckInput[] = [];
  let release!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/check') {
      response.writeHead(404).end();
      return;
    }
    void (async () => {
      let body = '';
      for await (const chunk of request) body += chunk;
      const input = JSON.parse(body) as CheckInput;
      requests.push(input);
      await responseGate;
      const result: CheckResult = { suggestions: [] };
      const samples = [
        ['teh', 'the', 'spelling', 'Correct the transposed letters.'],
        [
          'very very bright',
          'brilliant',
          'engagement',
          'Use a more precise adjective.',
        ],
        ['in order to', 'to', 'clarity', 'Use a shorter transition.'],
      ] as const;
      for (const [original, replacement, category, reason] of samples) {
        const start = input.text.indexOf(original);
        const end = start + original.length;
        if (
          !input.categories.includes(category) ||
          !isUtf16Range(input.text, { start, end })
        )
          continue;
        result.suggestions.push({
          start,
          end,
          original,
          replacement,
          category,
          reason,
          leftContext: input.text.slice(Math.max(0, start - 24), start),
          rightContext: input.text.slice(end, end + 24),
        });
      }
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(result));
    })().catch(() => response.writeHead(400).end());
  });
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Mock provider did not bind to loopback.');
  const capabilities = { check: true, rewrite: false };
  const provider: Provider = {
    capabilities,
    async probe() {
      return { ok: true, value: capabilities };
    },
    async check(input, signal) {
      try {
        const response = await fetch(`http://127.0.0.1:${address.port}/check`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
          signal,
        });
        if (!response.ok) return { ok: false, error: 'connectivity' };
        return { ok: true, value: (await response.json()) as CheckResult };
      } catch {
        return {
          ok: false,
          error: signal.aborted ? 'cancelled' : 'connectivity',
        };
      }
    },
    async rewrite() {
      return { ok: false, error: 'capability' };
    },
    async toneSummary() {
      return { ok: false, error: 'capability' };
    },
  };
  return {
    provider,
    requests,
    release,
    async close() {
      release();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
