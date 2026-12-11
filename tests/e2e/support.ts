import { chromium, test as base, type BrowserContext } from '@playwright/test';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const html = 'text/html; charset=utf-8';
const javascript = 'application/javascript; charset=utf-8';
const fixtureFiles: Record<string, [string, string]> = {
  '/page.html': ['tests/e2e/fixtures/page.html', html],
  '/frame.html': ['tests/e2e/fixtures/frame.html', html],
  '/canvas-draft.html': ['tests/e2e/fixtures/canvas-draft.html', html],
  '/page.js': ['tests/e2e/fixtures/page.js', javascript],
  '/react.js': ['node_modules/react/umd/react.production.min.js', javascript],
  '/react-dom.js': [
    'node_modules/react-dom/umd/react-dom.production.min.js',
    javascript,
  ],
};

export async function startFixture(host: string) {
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://loopback').pathname;
    const file = fixtureFiles[pathname];
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    const [path, contentType] = file;
    void readFile(resolve(path)).then(
      (file) =>
        response.writeHead(200, { 'content-type': contentType }).end(file),
      () => response.writeHead(500).end(),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected a loopback address');
  return {
    origin: `http://${host}:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export const test = base.extend<{
  extension: { context: BrowserContext; id: string };
  site: { url: string; otherOrigin: string };
}>({
  // Playwright requires a destructured fixture-argument list.
  // eslint-disable-next-line no-empty-pattern
  extension: async ({}, use) => {
    const path = resolve('.output/chrome-mv3');
    const profile = await mkdtemp(join(tmpdir(), 'openquill-'));
    try {
      const context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        args: [
          '--enable-unsafe-extension-debugging',
          `--disable-extensions-except=${path}`,
          `--load-extension=${path}`,
        ],
      });
      try {
        const worker =
          context.serviceWorkers()[0] ??
          (await context.waitForEvent('serviceworker'));
        await use({ context, id: new URL(worker.url()).hostname });
      } finally {
        await context.close();
      }
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  },
  // eslint-disable-next-line no-empty-pattern
  site: async ({}, use) => {
    const first = await startFixture('127.0.0.1');
    const second = await startFixture('localhost');
    try {
      await use({
        url: `${first.origin}/page.html?crossOrigin=${encodeURIComponent(second.origin)}`,
        otherOrigin: second.origin,
      });
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  },
});

export { expect } from '@playwright/test';
