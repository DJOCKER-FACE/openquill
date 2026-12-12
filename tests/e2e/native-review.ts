import type { FieldSnapshot, FieldState } from '../../src/fields/adapter';
import { suggestionCategories } from '../../src/suggestions/model';
import { startMockProvider } from './mock-provider';
import { getSiteWorld } from './site-world';
import { expect } from './support';

export async function presentReview(
  world: Awaited<ReturnType<typeof getSiteWorld>>,
  text: string,
) {
  await world.evaluate(`(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    if (!globalThis.mockReviewTransport) {
      globalThis.mockReviewTransport = true;
      chrome.runtime.sendMessage = (message, ...args) =>
        ['local-check', 'grammar-check'].includes(message?.type) ? Promise.resolve(undefined) : send(message, ...args);
    }
  })()`);
  const read = () =>
    world.evaluate<FieldState>('globalThis.openQuillSiteAgent.readField()');
  await expect
    .poll(read)
    .toMatchObject({ kind: 'snapshot', snapshot: { text } });
  const { snapshot } = (await read()) as { snapshot: FieldSnapshot };
  const { fieldId, revision } = snapshot;
  const mock = await startMockProvider();
  try {
    const input = {
      text,
      dialect: 'en-US',
      categories: suggestionCategories,
    } as const;
    const response = mock.provider.check(input, AbortSignal.timeout(5000));
    await expect.poll(() => mock.requests).toEqual([input]);
    mock.release();
    const result = await response;
    if (!result.ok) throw new Error(`Fixture check failed: ${result.error}`);
    return {
      present: () =>
        world.evaluate<boolean>(
          `globalThis.openQuillSiteAgent.presentSuggestions(${JSON.stringify({ fieldId, revision })}, ${JSON.stringify(result.value.suggestions)})`,
        ),
      snapshot,
    };
  } finally {
    await mock.close();
  }
}
