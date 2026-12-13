import { expect, test } from './support';
import { getSiteWorld } from './site-world';
import { manageExtension, useToolbar } from './toolbar';

const agent = '[data-openquill-host]';
const statusRequest =
  "chrome.runtime.sendMessage({ version: 1, type: 'frame-status', payload: null })";
const state = (enabled: boolean) => ({
  version: 1,
  type: 'frame-state',
  payload: { enabled },
});

test('checks every site until one, or all, are turned off', async ({
  extension: { context, id },
  site,
}) => {
  const page = await context.newPage();
  await page.goto(site.url);
  const world = await getSiteWorld(page, id);
  try {
    // Nothing is drawn, and the extension can sleep, until someone writes.
    await expect(page.locator(agent)).toHaveCount(0);
    await page.locator('#draft').focus();
    await expect(page.locator(agent)).toHaveCount(1);
    expect(await world.evaluate(statusRequest)).toEqual(state(true));

    const other = await context.newPage();
    await other.goto(`${site.otherOrigin}/page.html`);
    await other.locator('#draft').focus();
    await expect(other.locator(agent)).toHaveCount(1);

    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Disable everywhere');
      await expect(page.locator(agent)).toHaveCount(0);
      await expect(other.locator(agent)).toHaveCount(0);
    });
    expect(await world.evaluate(statusRequest)).toEqual(state(false));
    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Enable everywhere');
      await expect(page.locator(agent)).toHaveCount(1);
      await expect(other.locator(agent)).toHaveCount(1);
    });

    await useToolbar(context, page, id, (popup) =>
      popup.click('Disable on this site'),
    );
    await expect(page.locator(agent)).toHaveCount(0);
    await expect(other.locator(agent)).toHaveCount(1);
    expect(await world.evaluate(statusRequest)).toEqual(state(false));
    const same = await context.newPage();
    await same.goto(site.url);
    await same.locator('#draft').focus();
    await same.waitForTimeout(500);
    await expect(same.locator(agent)).toHaveCount(0);

    // Documents opened while the site was off start working too.
    await useToolbar(context, page, id, (popup) =>
      popup.click('Enable on this site'),
    );
    await expect(page.locator(agent)).toHaveCount(1);
    await expect(same.locator(agent)).toHaveCount(1);

    await manageExtension(context, id, 'withhold-sites');
    await expect(page.locator(agent)).toHaveCount(0);
    await expect(other.locator(agent)).toHaveCount(0);
    expect(await world.evaluate(statusRequest)).toEqual(state(false));
    await manageExtension(context, id, 'allow-sites');
    await expect(page.locator(agent)).toHaveCount(1);
  } finally {
    await world.close();
  }
});

test('keeps working in open tabs after the extension is reloaded', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  const draft = page.locator('#draft');
  await draft.focus();
  await expect(page.locator(agent)).toHaveCount(1);
  for (let round = 0; round < 2; round++) {
    await manageExtension(context, id, 'reload');
    await page.bringToFront();
    await draft.fill('');
    await draft.pressSequentially('I am looking for a carr. ');
    await expect(page.locator(agent)).toHaveCount(1);
    const world = await getSiteWorld(page, id);
    try {
      await expect
        .poll(() =>
          world.overlay((root) => root.querySelectorAll('.mark').length),
        )
        .toBe(1);
    } finally {
      await world.close();
    }
  }
});
