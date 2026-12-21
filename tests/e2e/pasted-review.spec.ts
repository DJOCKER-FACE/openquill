import { expect, test } from './support';

test('reviews a copied canvas excerpt offline after opt-in and offers copy-back', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const url = new URL('/canvas-draft.html', site.url);
  await page.goto(url.href);
  const canvas = page.getByLabel('Canvas draft');
  const original = await canvas.evaluate((node: HTMLCanvasElement) =>
    node.toDataURL(),
  );
  const panel = await context.newPage();
  const extensionUrl = `chrome-extension://${id}`;
  await panel.goto(`${extensionUrl}/review.html`);
  const sendCheck = () =>
    panel.evaluate(() =>
      chrome.runtime.sendMessage({
        version: 1,
        type: 'pasted-check',
        payload: { text: 'I filed teh draft.' },
      }),
    );
  const pasted = panel.getByRole('textbox', {
    name: 'Paste an excerpt',
    exact: false,
  });
  await expect(pasted).toHaveCount(0);
  expect(await sendCheck()).toBeNull();

  const options = await context.newPage();
  await options.goto(`${extensionUrl}/options.html`);
  const setting = options.getByRole('checkbox', {
    name: 'Enable pasted-text review in the panel',
  });
  await setting.check();
  await expect(pasted).toBeVisible();
  expect(
    await options.evaluate(() =>
      chrome.runtime.sendMessage({
        version: 1,
        type: 'pasted-check',
        payload: { text: 'I filed teh draft.' },
      }),
    ),
  ).toBeNull();

  await page.bringToFront();
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+c');
  await panel.bringToFront();
  await pasted.focus();
  await panel.keyboard.press('ControlOrMeta+v');
  await expect(pasted).toHaveValue('At the cafe\u0301, I filed teh draft.');
  const requests: string[] = [];
  context.on('request', (request) => {
    if (/^https?:/u.test(request.url())) requests.push(request.url());
  });
  await panel.getByRole('button', { name: 'Check text offline' }).click();
  await expect(panel.locator('.pasted-review del')).toHaveText('teh');
  await panel.getByRole('button', { name: 'Use suggestion' }).click();
  await expect(pasted).toHaveValue('At the cafe\u0301, I filed the draft.');
  await panel.getByRole('button', { name: 'Copy text' }).click();
  await expect(panel.getByText('Text copied.', { exact: false })).toBeVisible();
  await page.bringToFront();
  const destination = page.getByRole('textbox', {
    name: 'Manual paste destination',
  });
  await destination.focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(destination).toHaveValue(
    'At the cafe\u0301, I filed the draft.',
  );
  expect(
    await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL()),
  ).toBe(original);
  await panel.bringToFront();
  await pasted.fill('Les enfant jouent dehors.');
  await panel.getByRole('button', { name: 'Check text offline' }).click();
  await expect(panel.locator('.pasted-review del')).toHaveText('enfant', {
    timeout: 15_000,
  });
  await panel.getByRole('button', { name: 'Use suggestion' }).click();
  await expect(pasted).toHaveValue('Les enfants jouent dehors.');
  expect(requests).toEqual([]);
  await setting.uncheck();
  await expect(pasted).toHaveCount(0);
  expect(await sendCheck()).toBeNull();
  await setting.check();
  await expect(pasted).toHaveValue('');
});
