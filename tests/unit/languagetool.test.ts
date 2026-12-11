import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { expect, it } from 'bun:test';
import {
  createLanguageTool,
  languageToolServer,
} from '../../eval/languagetool';

async function serve(
  respond: (req: IncomingMessage, res: ServerResponse) => void,
  run: (origin: string) => Promise<void>,
) {
  const server = createServer(respond);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it('requires an explicit loopback origin and excludes remote hosts and credentials', () => {
  expect(languageToolServer('http://[::1]:8081/')).toBe('http://[::1]:8081');
  for (const url of [
    'https://languagetool.org',
    'http://127.0.0.1@languagetool.org',
    'http://me:password@localhost',
    'http://localhost/v2',
  ]) {
    expect(() => createLanguageTool(url)).toThrow('loopback origin');
  }
});

it('posts an explicit language and accepts only safe UTF-16 matches from the pinned server', async () => {
  const text = '🙂 e\u0301 has teh label.';
  const offset = text.indexOf('teh');
  const match = {
    message: 'Check the spelling.',
    offset,
    length: 3,
    replacements: [{ value: 'the' }, { value: 'ten' }],
    context: { text, offset },
    rule: { issueType: 'misspelling', category: { id: 'TYPOS' } },
  };
  await serve(
    async (request, response) => {
      expect(request.method).toBe('POST');
      expect(request.url).toBe('/v2/check');
      expect(request.headers.authorization).toBeUndefined();
      let body = '';
      for await (const chunk of request) body += chunk;
      expect(Object.fromEntries(new URLSearchParams(body))).toEqual({
        text,
        language: 'en-GB',
      });
      response.end(
        JSON.stringify({
          software: { name: 'LanguageTool', version: '6.6', premium: false },
          language: { code: 'en-GB' },
          warnings: { incompleteResults: false },
          matches: [
            { ...match, offset: 1 },
            { ...match, offset: 4 },
            { ...match, context: { text: 'different text', offset: 0 } },
            match,
          ],
        }),
      );
    },
    async (origin) => {
      expect(await createLanguageTool(origin).check(text, 'en-GB')).toEqual([
        {
          start: offset,
          end: offset + 3,
          original: 'teh',
          replacement: 'the',
          category: 'spelling',
          reason: 'Check the spelling.',
          leftContext: text.slice(0, offset),
          rightContext: ' label.',
        },
      ]);
    },
  );
});

it('rejects HTTP failures, redirects, malformed bodies, incomplete checks and version mismatches', async () => {
  const responses = [
    { status: 302, body: '', expected: 'HTTP 302' },
    { status: 503, body: '', expected: 'HTTP 503' },
    { status: 200, body: '{', expected: 'invalid or oversized JSON' },
    {
      status: 200,
      body: '{"software":{"name":"LanguageTool","version":"6.5","premium":false}}',
      expected: 'LanguageTool 6.6',
    },
    {
      status: 200,
      body: '{"software":{"name":"LanguageTool","version":"6.6","premium":false},"language":{"code":"fr"},"warnings":{"incompleteResults":true},"matches":[]}',
      expected: 'incomplete or invalid',
    },
  ];
  for (const { status, body, expected } of responses) {
    const paths: string[] = [];
    await serve(
      (request, response) => {
        paths.push(request.url!);
        response.writeHead(status, { location: '/redirected' }).end(body);
      },
      async (origin) => {
        await expect(
          createLanguageTool(origin).check('Texte.', 'fr'),
        ).rejects.toThrow(expected);
      },
    );
    expect(paths).toEqual(['/v2/check']);
  }
});
