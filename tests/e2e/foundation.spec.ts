import { expect, test } from './support';

test('loads the unpacked build and round-trips a worker message', async ({
  extension,
  site,
}) => {
  const { context, id } = extension;
  const page = await context.newPage();
  await page.goto(site.url);
  await expect(
    page.getByRole('textbox', { name: 'Draft', exact: true }),
  ).toHaveValue('A 🙂 draft');
  await expect(
    page.frameLocator('iframe[title="Cross origin"]').getByLabel('Frame draft'),
  ).toBeVisible();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await expect(popup.getByRole('heading', { name: 'OpenQuill' })).toBeVisible();
  const response = await popup.evaluate(() =>
    chrome.runtime.sendMessage({
      version: 1,
      type: 'ping',
      payload: { nonce: 'fixture' },
    }),
  );
  expect(response).toEqual({
    version: 1,
    type: 'pong',
    payload: { nonce: 'fixture' },
  });

  const openedOptions = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Open options' }).click();
  const options = await openedOptions;
  await expect(
    options.getByRole('heading', { name: 'OpenQuill options' }),
  ).toBeVisible();
});
