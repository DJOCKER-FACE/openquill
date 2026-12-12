import { expect, test } from './support';
import { getSiteWorld } from './site-world';
import { consentToHost, useToolbar } from './toolbar';

const agent = '[data-openquill-host]';
const pattern = 'http://127.0.0.1/*';
const statusRequest =
  "chrome.runtime.sendMessage({ version: 1, type: 'frame-status', payload: null })";

test('grants one site, reconciles pause and disable, and tears down after revocation', async ({
  extension,
  site,
}) => {
  const { context, id } = extension;
  const [worker] = context.serviceWorkers();
  if (!worker) throw new Error('OpenQuill worker is unavailable.');
  const page = await context.newPage();
  await page.goto(site.url);
  await expect(page.locator(agent)).toHaveCount(0);
  expect(
    await worker.evaluate(
      (pattern) => chrome.permissions.contains({ origins: [pattern] }),
      pattern,
    ),
  ).toBe(false);

  await consentToHost(context, id, pattern);
  await expect(page.locator(agent)).toHaveCount(0);
  await useToolbar(context, page, id, async (popup) => {
    await popup.click('Enable on this site');
    await expect.poll(popup.status).toContain('Checking as you write');
  });
  await expect(page.locator(agent)).toHaveCount(1);
  expect(
    await worker.evaluate(
      (pattern) => chrome.permissions.contains({ origins: [pattern] }),
      pattern,
    ),
  ).toBe(true);

  await page.reload();
  await expect(page.locator(agent)).toHaveCount(1);
  const other = await context.newPage();
  await other.goto(`${site.otherOrigin}/page.html`);
  await expect(other.locator(agent)).toHaveCount(0);
  const world = await getSiteWorld(page, id);
  try {
    const enabled = {
      version: 1,
      type: 'frame-state',
      payload: { enabled: true },
    };
    const disabled = { ...enabled, payload: { enabled: false } };
    expect(await world.evaluate(statusRequest)).toEqual(enabled);

    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Pause globally');
      await expect(page.locator(agent)).toHaveCount(0);
    });
    expect(await world.evaluate(statusRequest)).toEqual(disabled);
    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Resume globally');
      await expect(page.locator(agent)).toHaveCount(1);
    });
    await expect(page.locator(agent)).toHaveCount(1);

    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Disable on this site');
      await expect(page.locator(agent)).toHaveCount(0);
    });
    await expect(page.locator(agent)).toHaveCount(0);
    expect(await world.evaluate(statusRequest)).toEqual(disabled);
    await other.goto(site.url);
    await expect(other.locator(agent)).toHaveCount(0);

    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Enable on this site');
      await expect(page.locator(agent)).toHaveCount(1);
    });
    await expect(page.locator(agent)).toHaveCount(1);
    await expect(other.locator(agent)).toHaveCount(1);
    expect(
      await worker.evaluate(
        (pattern) => chrome.permissions.remove({ origins: [pattern] }),
        pattern,
      ),
    ).toBe(true);
    await expect(page.locator(agent)).toHaveCount(0);
    await expect(other.locator(agent)).toHaveCount(0);
    expect(await world.evaluate(statusRequest)).toEqual(disabled);
    const future = await context.newPage();
    await future.goto(site.url);
    await expect(future.locator(agent)).toHaveCount(0);
    expect(
      await worker.evaluate(() =>
        chrome.scripting.getRegisteredContentScripts(),
      ),
    ).toEqual([]);
  } finally {
    await world.close();
  }
});
