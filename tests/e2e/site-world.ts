import type { Frame, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** Inspect the packaged content script's isolated world without a page bridge. */
export async function getSiteWorld(
  page: Page,
  extensionId: string,
  frame?: Frame,
) {
  const cdp = frame
    ? await page
        .context()
        .newCDPSession(frame)
        .catch(async (error: unknown) => {
          if (
            !(error instanceof Error) ||
            !error.message.includes('separate CDP session')
          )
            throw error;
          return page.context().newCDPSession(page);
        })
    : await page.context().newCDPSession(page);
  const contexts = new Set<number>();
  cdp.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.auxData?.type === 'isolated') contexts.add(context.id);
  });
  cdp.on('Runtime.executionContextDestroyed', ({ executionContextId }) =>
    contexts.delete(executionContextId),
  );
  cdp.on('Runtime.executionContextsCleared', () => contexts.clear());
  await cdp.send('Runtime.enable');
  let contextId: number | undefined;
  try {
    await expect
      .poll(async () => {
        for (const id of contexts) {
          const response = await cdp
            .send('Runtime.evaluate', {
              contextId: id,
              expression: `(${
                frame
                  ? `self !== top && self.name === ${JSON.stringify(frame.name())} && location.href === ${JSON.stringify(frame.url())}`
                  : 'self === top'
              }) && globalThis.openQuillSiteAgent && globalThis.chrome?.runtime?.id`,
              returnByValue: true,
            })
            .catch(() => undefined);
          if (response?.result.value === extensionId) return (contextId = id);
        }
        return undefined;
      })
      .toBeTruthy();
  } catch (error) {
    await cdp.detach();
    throw error;
  }
  return {
    async overlay<T>(read: (root: ShadowRoot) => T): Promise<T | null> {
      const { result: host } = await cdp.send('Runtime.evaluate', {
        contextId,
        expression: "document.querySelector('[data-openquill-host]')",
        objectGroup: 'overlay-test',
      });
      if (!host.objectId || host.subtype === 'null') return null;
      try {
        const { node } = await cdp.send('DOM.describeNode', {
          objectId: host.objectId,
          pierce: true,
        });
        const shadow = node.shadowRoots?.[0];
        if (!shadow || shadow.shadowRootType !== 'closed')
          throw new Error('Expected a closed overlay root.');
        const { object } = await cdp.send('DOM.resolveNode', {
          backendNodeId: shadow.backendNodeId,
          executionContextId: contextId,
          objectGroup: 'overlay-test',
        });
        const result = await cdp.send('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: `function () { return (${read.toString()})(this); }`,
          returnByValue: true,
        });
        if (result.exceptionDetails)
          throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result.value as T;
      } finally {
        await cdp.send('Runtime.releaseObjectGroup', {
          objectGroup: 'overlay-test',
        });
      }
    },
    async evaluate<T>(expression: string): Promise<T> {
      const result = await cdp.send('Runtime.evaluate', {
        contextId,
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails)
        throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value as T;
    },
    close: () => cdp.detach(),
  };
}

export type SiteWorld = Awaited<ReturnType<typeof getSiteWorld>>;

/** Move keyboard focus to a button in the open card, however many come before it. */
export async function tabTo(page: Page, world: SiteWorld, label: string) {
  const focused = () =>
    world.overlay((root) =>
      root.activeElement?.classList.contains('suggestion-change')
        ? root.activeElement.getAttribute('aria-label')?.split(':')[0]
        : (root.activeElement?.textContent ?? null),
    );
  for (let step = 0; step < 8 && (await focused()) !== label; step++)
    await page.keyboard.press('Tab');
  expect(await focused()).toBe(label);
}
