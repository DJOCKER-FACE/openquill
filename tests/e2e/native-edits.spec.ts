import type { Page } from '@playwright/test';
import { presentReview } from './native-review';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';

type SiteWorld = Awaited<ReturnType<typeof getSiteWorld>>;

async function accept(page: Page, world: SiteWorld, original: string) {
  await expect
    .poll(() => world.overlay((root) => root.querySelectorAll('.mark').length))
    .toBeGreaterThan(0);
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => world.overlay((root) => root.querySelector('del')?.textContent))
    .toBe(original);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  expect(await world.overlay((root) => root.activeElement?.textContent)).toBe(
    'Accept',
  );
  await page.keyboard.press('Enter');
}

test.beforeEach(async ({ extension, site }) => {
  const { context, id } = extension;
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await consentToHost(context, id, 'http://127.0.0.1/*');
  await useToolbar(context, page, id, async (popup) => {
    await popup.click('Enable on this site');
    await expect(page.locator('[data-openquill-host]')).toHaveCount(1);
  });
  await page.bringToFront();
});

test('applies once, rebases the remaining correction and preserves Chrome undo', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const draft = page.locator('#draft');
  const world = await getSiteWorld(page, extension.id);
  try {
    const text = 'Very very very bright and teh draft';
    await draft.fill(text);
    await draft.evaluate((node) => {
      node.addEventListener('input', (event) => {
        if (!(event instanceof InputEvent)) return;
        node.dataset.inputCount = String(
          Number(node.dataset.inputCount ?? 0) + 1,
        );
        node.dataset.inputType = event.inputType;
      });
    });
    expect(await (await presentReview(world, text)).present()).toBe(true);
    await accept(page, world, 'very very bright');
    await expect(draft).toHaveValue('Very brilliant and teh draft');
    await expect(draft).toHaveAttribute('data-input-count', '1');
    await expect(draft).toHaveAttribute('data-input-type', 'insertText');
    await expect(draft).toBeFocused();
    expect(
      await draft.evaluate((node: HTMLTextAreaElement) => [
        node.selectionStart,
        node.selectionEnd,
      ]),
    ).toEqual([14, 14]);

    await expect
      .poll(() =>
        world.overlay((root) =>
          root
            .querySelector('.badge:not([hidden])')
            ?.getAttribute('aria-label'),
        ),
      )
      .toBe('1 OpenQuill suggestion');
    await accept(page, world, 'teh');
    await expect(draft).toHaveValue('Very brilliant and the draft');
    await expect(draft).toHaveAttribute('data-input-count', '2');
    await page.keyboard.press('Control+z');
    await expect(draft).toHaveValue('Very brilliant and teh draft');
    await expect(draft).toHaveAttribute('data-input-type', 'historyUndo');
    await page.keyboard.press('Control+z');
    await expect(draft).toHaveValue(text);
  } finally {
    await world.close();
  }
});

test('notifies a React-controlled textarea and reconciles rejected input', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const draft = page.locator('#react-draft');
  const world = await getSiteWorld(page, extension.id);
  try {
    const text = 'teh controlled draft';
    await page.locator('#reject-controlled').check();
    await draft.focus();
    const fixture = await presentReview(world, text);
    expect(await fixture.present()).toBe(true);
    await accept(page, world, 'teh');
    await expect(draft).toHaveValue(text);
    await expect(page.locator('#react-changes')).toHaveText('1');
    await expect
      .poll(() =>
        world.overlay(
          (root) => root.querySelector('[role=status]')?.textContent,
        ),
      )
      .toBe('Could not apply this correction.');

    await page.locator('#reject-controlled').uncheck();
    await draft.focus();
    expect(await (await presentReview(world, text)).present()).toBe(true);
    await accept(page, world, 'teh');
    await expect(draft).toHaveValue('the controlled draft');
    await expect(page.locator('#react-changes')).toHaveText('2');
    await page.keyboard.press('Control+z');
    await expect(draft).toHaveValue(text);
    await expect(page.locator('#react-changes')).toHaveText('3');
  } finally {
    await world.close();
  }
});

test('preserves a host-cancelled selection and avoids replaying a raced edit', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const draft = page.locator('#draft');
  const world = await getSiteWorld(page, extension.id);
  try {
    const text = 'A teh draft';
    await draft.fill(text);
    await draft.evaluate((node: HTMLTextAreaElement) => {
      node.setSelectionRange(1, 2, 'backward');
      node.addEventListener('beforeinput', (event) => event.preventDefault(), {
        once: true,
      });
    });
    const fixture = await presentReview(world, text);
    expect(await fixture.present()).toBe(true);
    await accept(page, world, 'teh');
    await expect(draft).toHaveValue(text);
    await expect
      .poll(() =>
        world.overlay(
          (root) => root.querySelector('[role=status]')?.textContent,
        ),
      )
      .toBe('Could not apply this correction.');
    expect(
      await draft.evaluate((node: HTMLTextAreaElement) => [
        node.selectionStart,
        node.selectionEnd,
        node.selectionDirection,
      ]),
    ).toEqual([1, 2, 'backward']);

    await draft.evaluate((node: HTMLTextAreaElement) => {
      node.addEventListener(
        'beforeinput',
        () => {
          node.value = 'A newer host draft';
        },
        { once: true },
      );
    });
    await accept(page, world, 'teh');
    await expect(draft).toHaveValue('A newer host draft');
    expect(await fixture.present()).toBe(false);
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelectorAll('.mark').length),
      )
      .toBe(0);
  } finally {
    await world.close();
  }
});

test('offers a single fallback undo and invalidates it after another edit', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const draft = page.locator('#draft');
  const world = await getSiteWorld(page, extension.id);
  try {
    await world.evaluate('document.execCommand = () => false');
    const text = 'teh draft';
    await draft.fill(text);
    expect(await (await presentReview(world, text)).present()).toBe(true);
    await accept(page, world, 'teh');
    await expect(draft).toHaveValue('the draft');
    const undo = () =>
      world.overlay(
        (root) =>
          !root.querySelector('button.action[hidden]') &&
          !root.querySelector('.feedback')?.hasAttribute('hidden'),
      );
    await expect.poll(undo).toBe(true);
    await world.overlay((root) =>
      root.querySelector<HTMLButtonElement>('.feedback button')?.click(),
    );
    await expect(draft).toHaveValue(text);
    await expect.poll(undo).toBe(false);

    expect(await (await presentReview(world, text)).present()).toBe(true);
    await accept(page, world, 'teh');
    await expect.poll(undo).toBe(true);
    await page.keyboard.type(' new');
    await expect(draft).toHaveValue('the new draft');
    await expect.poll(undo).toBe(false);
  } finally {
    await world.close();
  }
});
