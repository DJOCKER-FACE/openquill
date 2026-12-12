import type { BrowserContext, Page } from '@playwright/test';
import { presentReview } from './native-review';
import { getSiteWorld, tabTo, type SiteWorld } from './site-world';
import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';

const overlay = '[data-openquill-host]';
const topPattern = 'http://127.0.0.1/*';
const otherPattern = 'http://localhost/*';
const statusRequest =
  "chrome.runtime.sendMessage({ version: 1, type: 'frame-status', payload: null })";

async function enable(
  context: BrowserContext,
  page: Page,
  id: string,
  pattern: string,
) {
  await consentToHost(context, id, pattern);
  await useToolbar(context, page, id, async (popup) => {
    await popup.click('Enable on this site');
    await expect.poll(popup.status).toContain('Checking as you write');
  });
  await page.bringToFront();
}

function dialog(world: SiteWorld) {
  return world.overlay(
    (root) => root.querySelector('del')?.textContent ?? null,
  );
}

async function openCard(page: Page, world: SiteWorld) {
  await expect
    .poll(() => world.overlay((root) => Boolean(root.querySelector('.mark'))))
    .toBe(true);
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => dialog(world)).toBe('teh');
}

async function acceptCard(page: Page, world: SiteWorld) {
  await tabTo(page, world, 'Accept');
  await page.keyboard.press('Enter');
}

test('moves review between the top document and a same-origin editor, then drops a remounted frame', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await enable(context, page, id, topPattern);
  const same = page.frame({ name: 'same-origin' })!;
  await expect(same.locator(overlay)).toHaveCount(1);
  const main = await getSiteWorld(page, id);
  const embedded = await getSiteWorld(page, id, same);
  try {
    const draft = page.locator('#draft');
    await draft.fill('teh top draft');
    expect(await (await presentReview(main, 'teh top draft')).present()).toBe(
      true,
    );
    await openCard(page, main);

    const frameDraft = same.getByRole('textbox', { name: 'Frame draft' });
    await frameDraft.fill('teh frame draft');
    await expect.poll(() => dialog(main)).toBeNull();
    const prior = await presentReview(embedded, 'teh frame draft');
    expect(await prior.present()).toBe(true);
    await openCard(page, embedded);
    await acceptCard(page, embedded);
    await expect(frameDraft).toHaveValue('the frame draft');
    await expect(draft).toHaveValue('teh top draft');
    await page.keyboard.press('Control+z');
    await expect(frameDraft).toHaveValue('teh frame draft');

    const old = await presentReview(embedded, 'teh frame draft');
    expect(await old.present()).toBe(true);
    await openCard(page, embedded);
    await page
      .locator('iframe[name="same-origin"]')
      .evaluate((node) => node.replaceWith(node.cloneNode()));
    await expect.poll(() => same.isDetached()).toBe(true);
    await expect(
      page.frameLocator('iframe[name="same-origin"]').locator(overlay),
    ).toHaveCount(1);
    const remounted = page.frame({ name: 'same-origin' })!;
    const next = await getSiteWorld(page, id, remounted);
    try {
      expect(await dialog(next)).toBeNull();
      await remounted.getByRole('textbox', { name: 'Frame draft' }).focus();
      const fresh = await presentReview(next, 'Frame draft');
      expect(fresh.snapshot.fieldId).not.toBe(old.snapshot.fieldId);
    } finally {
      await next.close();
    }
  } finally {
    await embedded.close();
    await main.close();
  }
});

test('checks inherited blank and srcdoc frames and rejects opaque sandboxed documents', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await enable(context, page, id, topPattern);
  await page.evaluate(() => {
    const blank = document.createElement('iframe');
    blank.name = 'blank-editor';
    document.body.append(blank);
    blank.contentDocument!.body.innerHTML = '<textarea>teh blank</textarea>';
    for (const name of ['srcdoc-editor', 'opaque-editor']) {
      const frame = document.createElement('iframe');
      frame.name = name;
      if (name === 'opaque-editor')
        frame.setAttribute('sandbox', 'allow-scripts');
      frame.srcdoc = '<textarea>teh srcdoc</textarea>';
      document.body.append(frame);
    }
  });
  const opaque = page.frameLocator('iframe[name="opaque-editor"]');
  await expect(opaque.locator('textarea')).toHaveValue('teh srcdoc');
  for (const [name, text] of [
    ['blank-editor', 'teh blank'],
    ['srcdoc-editor', 'teh srcdoc'],
  ] as const) {
    const frame = page.frame({ name })!;
    await expect(frame.locator(overlay)).toHaveCount(1);
    const world = await getSiteWorld(page, id, frame);
    try {
      expect(await world.evaluate(statusRequest)).toMatchObject({
        payload: { enabled: true },
      });
      await frame.locator('textarea').focus();
      expect(await (await presentReview(world, text)).present()).toBe(true);
      await openCard(page, world);
      await acceptCard(page, world);
      await expect(frame.locator('textarea')).toHaveValue(
        text.replace('teh', 'the'),
      );
    } finally {
      await world.close();
    }
  }
  await expect(opaque.locator(overlay)).toHaveCount(0);
});

test('needs a separate child grant and closes the child when the top policy is disabled', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await enable(context, page, id, topPattern);
  const cross = page.frameLocator('#cross-origin');
  await expect(cross.getByRole('textbox', { name: 'Frame draft' })).toHaveValue(
    'Frame draft',
  );
  await expect(cross.locator(overlay)).toHaveCount(0);
  await consentToHost(context, id, otherPattern);
  await page.reload();
  await expect(cross.locator('textarea')).toBeVisible();
  await expect(cross.locator(overlay)).toHaveCount(0);
  const other = await context.newPage();
  await other.goto(`${site.otherOrigin}/frame.html`);
  await enable(context, other, id, otherPattern);
  await page.bringToFront();
  await page.reload();
  await expect(cross.locator(overlay)).toHaveCount(1);
  const child = await getSiteWorld(
    page,
    id,
    page.frame({ name: 'cross-origin' })!,
  );
  try {
    expect(await child.evaluate(statusRequest)).toMatchObject({
      payload: { enabled: true },
    });
    const draft = cross.locator('textarea');
    await draft.fill('teh cross-origin draft');
    expect(
      await (await presentReview(child, 'teh cross-origin draft')).present(),
    ).toBe(true);
    await openCard(page, child);
    await acceptCard(page, child);
    await expect(draft).toHaveValue('the cross-origin draft');
    await useToolbar(context, page, id, async (popup) => {
      await popup.click('Disable on this site');
      await expect.poll(popup.status).toContain('Turned off');
    });
    await expect(cross.locator(overlay)).toHaveCount(0);
    expect(await child.evaluate(statusRequest)).toMatchObject({
      payload: { enabled: false },
    });
    await expect(other.locator(overlay)).toHaveCount(1);
  } finally {
    await child.close();
  }
  await page.reload();
  await expect(cross.locator('textarea')).toBeVisible();
  await expect(cross.locator(overlay)).toHaveCount(0);
});

test('edits fields inside nested open roots and follows focus and shadow scrolling', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await enable(context, page, id, topPattern);
  const world = await getSiteWorld(page, id);
  try {
    const native = page.getByRole('textbox', { name: 'Nested shadow draft' });
    await native.fill('teh nested draft');
    await native.scrollIntoViewIfNeeded();
    expect(
      await (await presentReview(world, 'teh nested draft')).present(),
    ).toBe(true);
    const mark = () =>
      world.overlay(
        (root) => root.querySelector('.mark')?.getBoundingClientRect().bottom,
      );
    await expect.poll(mark).toBeGreaterThan(0);
    const before = (await mark())!;
    await page.locator('#shadow-scroller').evaluate((node) => {
      node.scrollTop += 7;
    });
    await expect.poll(mark).toBeCloseTo(before - 7, 0);

    await openCard(page, world);
    await acceptCard(page, world);
    await expect(native).toHaveValue('the nested draft');
    await page.keyboard.press('Control+z');
    await expect(native).toHaveValue('teh nested draft');

    const stale = await presentReview(world, 'teh nested draft');
    expect(await stale.present()).toBe(true);
    await openCard(page, world);
    const rich = page.getByLabel('Nested shadow rich draft', { exact: true });
    await rich.focus();
    await expect.poll(() => dialog(world)).toBeNull();
    expect(await stale.present()).toBe(false);
    expect(await (await presentReview(world, 'teh shadow')).present()).toBe(
      true,
    );
    await openCard(page, world);
    await acceptCard(page, world);
    await expect(rich.locator('b')).toHaveText('the');
    await page.keyboard.press('Control+z');
    await expect(rich.locator('b')).toHaveText('teh');
    await native.focus();
    await presentReview(world, 'teh nested draft');
    await rich.focus();
    await presentReview(world, 'teh shadow');
  } finally {
    await world.close();
  }
});
