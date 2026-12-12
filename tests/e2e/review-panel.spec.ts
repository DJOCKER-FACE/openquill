import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';
import { attachReviewView } from './review-view';
import { getSiteWorld } from './site-world';

test('reviews the active draft by keyboard, moves between frames and clears on close', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await consentToHost(context, id, 'http://127.0.0.1/*');
  await useToolbar(context, page, id, async (popup) => {
    await popup.click('Enable on this site');
    await expect.poll(popup.status).toContain('Checking as you write');
  });
  const draft = page.locator('#draft');
  await draft.fill('I will recieve the packege tomorrow.');
  await useToolbar(context, page, id, (popup) => popup.click('Open review'));
  const panel = await attachReviewView(context, id);
  const world = await getSiteWorld(page, id);
  try {
    await expect.poll(panel.count).toBe('2 suggestions');
    const commands = await panel.evaluate<{ name: string; shortcut: string }[]>(
      'chrome.commands.getAll()',
    );
    expect(commands).toContainEqual(
      expect.objectContaining({
        name: 'open-review',
        shortcut: expect.stringContaining('Shift+O'),
      }),
    );
    await panel.evaluate("document.querySelector('h1').focus()");
    await panel.key('Tab', 9);
    expect(await panel.evaluate('document.activeElement.textContent')).toBe(
      'Accept all',
    );
    await panel.key('Tab', 9);
    expect(
      await panel.evaluate("document.activeElement.getAttribute('aria-label')"),
    ).toBe('Find recieve in draft');
    await panel.key('Enter', 13);
    await expect
      .poll(() =>
        panel.evaluate("document.querySelector('.feedback').textContent"),
      )
      .toBe('Suggestion highlighted in the draft.');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelectorAll('.located').length),
      )
      .toBe(1);
    await panel.click('Accept all');
    await expect(draft).toHaveValue('I will receive the package tomorrow.');
    await expect.poll(panel.count).toBe('0 suggestions');

    const frame = page.frameLocator('iframe[name="same-origin"]');
    const editor = frame.getByRole('textbox', { name: 'Frame draft' });
    await editor.fill('I will recieve the package.');
    await expect.poll(panel.count).toBe('1 suggestion');
    await panel.click('Dismiss');
    await expect.poll(panel.count).toBe('0 suggestions');
    await expect(editor).toHaveValue('I will recieve the package.');

    await draft.fill('I will recieve the package.');
    await expect.poll(panel.count).toBe('1 suggestion');
    await panel.evaluate(`new Promise(async (resolve) => {
      const port = chrome.runtime.connect({ name: 'openquill-review' });
      globalThis.priorReview = { port };
      port.onMessage.addListener(({ type, field }) => {
        if (type !== 'review-field' || !field?.items.length || priorReview.action) return;
        const { fieldId, revision, items } = field;
        priorReview.action = { fieldId, revision, kind: 'accept', id: items[0].id };
        resolve(true);
      });
      port.postMessage({ type: 'review-subscribe', windowId: (await chrome.windows.getCurrent()).id });
    })`);
    const longDraft = `${'The package is ready.\n'.repeat(6)}I will recieve the package.`;
    await draft.fill(longDraft);
    await expect.poll(panel.count).toBe('1 suggestion');
    const response = await panel.evaluate(`new Promise((resolve) => {
      const { port, action } = priorReview;
      port.onMessage.addListener(({ type, message }) => {
        if (type === 'review-result') {
          port.disconnect();
          resolve(message);
        }
      });
      port.postMessage({ type: 'review-action', requestId: 1, action });
    })`);
    expect(response).toBe('The draft changed. Review the latest suggestions.');
    await expect(draft).toHaveValue(longDraft);
    await draft.evaluate((node: HTMLTextAreaElement) => {
      node.scrollTop = 0;
    });
    await panel.click('Find recieve in draft');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelectorAll('.located').length),
      )
      .toBe(1);
    expect(
      await draft.evaluate((node: HTMLTextAreaElement) => node.scrollTop),
    ).toBeGreaterThan(0);
    await panel.close();
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelectorAll('.located').length),
      )
      .toBe(0);
  } finally {
    await world.close();
    await panel.detach();
  }
});
