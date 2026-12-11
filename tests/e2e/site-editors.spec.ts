import type { BrowserContext, Locator, Page } from '@playwright/test';
import type { FieldState } from '../../src/fields/adapter';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';

const fixtures = {
  webmail: ['https://mail.google.com', '/mail/u/0/'],
  slack: ['https://chat.example.test', '/archives/first'],
  outlook: ['https://outlook.office.com', '/mail/'],
  linkedin: ['https://www.linkedin.com', '/feed/'],
  notion: ['https://www.notion.so', '/workspace'],
} as const;

type Site = keyof typeof fixtures;
type SiteWorld = Awaited<ReturnType<typeof getSiteWorld>>;

async function openFixture(
  { context, id }: { context: BrowserContext; id: string },
  site: Site,
) {
  const [origin, pathname] = fixtures[site];
  const page = context.pages()[0]!;
  // Every page request is fulfilled locally or blocked, including unexpected URLs.
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      const file =
        url.pathname === pathname
          ? `${site}.html`
          : ['/editors.js', '/editors.css'].includes(url.pathname)
            ? url.pathname.slice(1)
            : undefined;
      if (file) {
        await route.fulfill({ path: `tests/fixtures/sites/${file}` });
        return;
      }
    }
    await route.abort();
  });
  await page.goto(origin + pathname);
  await consentToHost(context, id, `${origin}/*`);
  await useToolbar(context, page, id, async (popup) => {
    await popup.click('Enable on this site');
    await expect(page.locator('[data-openquill-host]')).toHaveCount(1);
  });
  await page.bringToFront();
  return { page, world: await getSiteWorld(page, id) };
}

const readField = (world: SiteWorld) =>
  world.evaluate<FieldState>('globalThis.openQuillSiteAgent.readField()');

async function fieldId(world: SiteWorld) {
  let id: string | undefined;
  await expect
    .poll(async () => {
      const field = await readField(world);
      if (field.kind === 'snapshot') id = field.snapshot.fieldId;
      return id;
    })
    .toBeTruthy();
  return id!;
}

async function typeTypo(page: Page, editor: Locator) {
  await editor.focus();
  await editor.locator('[data-line]').evaluate((line) => {
    const text = line.lastChild!;
    const end = text.textContent!.length;
    document.getSelection()!.setBaseAndExtent(text, end, text, end);
  });
  await page.keyboard.insertText('teh draft.');
  await expect(editor.locator('[data-line]')).toContainText('teh draft.');
}

async function acceptAndUndo(page: Page, world: SiteWorld, editor: Locator) {
  const line = editor.locator('[data-line]');
  const before = await editor.innerHTML();
  const expected = await line.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent!.indexOf('teh');
      if (start === -1) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + 3);
      const { left, width, bottom } = range.getBoundingClientRect();
      return { left, width, bottom };
    }
    throw new Error('Expected the typo to occupy a single DOM text node');
  });
  await expect
    .poll(() =>
      world.overlay((root) =>
        [...root.querySelectorAll('.mark')].map((mark) => {
          const { left, width, bottom } = mark.getBoundingClientRect();
          return { left, width, bottom };
        }),
      ),
    )
    .toEqual([expected]);

  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Enter');
  await expect
    .poll(() =>
      world.overlay((root) => root.querySelector('.primary')?.textContent),
    )
    .toBe('Accept');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  expect(await world.overlay((root) => root.activeElement?.textContent)).toBe(
    'Accept',
  );
  await page.keyboard.press('Enter');
  await expect(line).toContainText('the draft.');
  expect(await editor.innerHTML()).toBe(
    before.replace('teh draft.', 'the draft.'),
  );
  await expect(page.locator('#sent')).toHaveText('0');
  await expect(page.locator('body')).not.toHaveAttribute('data-enter-observed');

  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(line).toContainText('teh draft.');
  expect(await editor.innerHTML()).toBe(before);
  await expect(page.locator('[data-openquill-host]')).toHaveCount(1);
}

async function assertCleared(world: SiteWorld) {
  await expect.poll(() => readField(world)).toEqual({ kind: 'inactive' });
  await expect
    .poll(() =>
      world.overlay(
        (root) =>
          root.querySelectorAll('.mark, .card, .badge:not([hidden])').length,
      ),
    )
    .toBe(0);
}

for (const site of ['webmail', 'outlook'] as const) {
  test(`${site} checks only the active draft body and keeps quoted text and signatures intact`, async ({
    extension,
  }) => {
    const { page, world } = await openFixture(extension, site);
    try {
      for (const label of ['To', 'Subject']) {
        await page
          .locator('label')
          .filter({ hasText: label })
          .locator('input')
          .focus();
        await assertCleared(world);
      }
      const reply = page.locator('#reply');
      await typeTypo(page, reply);
      const firstId = await fieldId(world);
      const field = await readField(world);
      expect(field).toMatchObject({
        kind: 'snapshot',
        snapshot: { text: expect.stringContaining('I received teh draft.') },
      });
      if (field.kind !== 'snapshot') throw new Error('Missing reply snapshot');
      expect(field.snapshot.text).not.toMatch(
        /signature|previous|quote|original/u,
      );
      await acceptAndUndo(page, world, reply);
      const second = page.locator('#new-draft');
      await typeTypo(page, second);
      expect(await fieldId(world)).not.toBe(firstId);
      await acceptAndUndo(page, world, second);
      await reply.focus();
      const previousId = await fieldId(world);
      await page
        .getByRole('button', { name: 'Reopen reply' })
        .evaluate((button) => (button as HTMLButtonElement).click());
      await assertCleared(world);
      await reply.focus();
      expect(await fieldId(world)).not.toBe(previousId);
      await acceptAndUndo(page, world, reply);
    } finally {
      await world.close();
    }
  });
}

test('Slack protects Quill embeds in the composer and message editor across a channel change', async ({
  extension,
}) => {
  const { page, world } = await openFixture(extension, 'slack');
  try {
    for (const selector of ['#composer', '#message-edit']) {
      const editor = page.locator(selector);
      await typeTypo(page, editor);
      await expect
        .poll(() => readField(world))
        .toMatchObject({
          kind: 'snapshot',
          snapshot: {
            text: expect.stringMatching(/^\uFFFC .*filed teh draft\.$/su),
          },
        });
      if (selector === '#composer') {
        const field = await readField(world);
        expect(field).toMatchObject({
          snapshot: { text: '\uFFFC details 📎\nI filed teh draft.' },
        });
      }
      await acceptAndUndo(page, world, editor);
    }
    const previousId = await fieldId(world);
    await page
      .getByRole('button', { name: 'Switch channel' })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await expect(page).toHaveURL(/\/archives\/second$/u);
    await assertCleared(world);
    const second = page.locator('#second-channel');
    await typeTypo(page, second);
    expect(await fieldId(world)).not.toBe(previousId);
    await acceptAndUndo(page, world, second);
    const channelId = await fieldId(world);
    await page
      .getByRole('button', { name: 'Reopen composer' })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await assertCleared(world);
    await second.focus();
    expect(await fieldId(world)).not.toBe(channelId);
    await acceptAndUndo(page, world, second);
    await page.keyboard.press('Enter');
    await expect(page.locator('#sent')).toHaveText('1');
  } finally {
    await world.close();
  }
});

test('LinkedIn protects editable mention markup and hands off between comments and messages', async ({
  extension,
}) => {
  const { page, world } = await openFixture(extension, 'linkedin');
  try {
    const comment = page.locator('#comment');
    await typeTypo(page, comment);
    const firstId = await fieldId(world);
    await expect
      .poll(() => readField(world))
      .toMatchObject({ snapshot: { text: '\uFFFC I filed teh draft.' } });
    await acceptAndUndo(page, world, comment);

    await page
      .getByRole('button', { name: 'Messaging' })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await expect(page).toHaveURL(/\/messaging\/$/u);
    await assertCleared(world);
    const message = page.locator('#message');
    await typeTypo(page, message);
    const messageId = await fieldId(world);
    expect(messageId).not.toBe(firstId);
    await acceptAndUndo(page, world, message);
    await page
      .getByRole('button', { name: 'Reopen conversation' })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await assertCleared(world);
    await message.focus();
    expect(await fieldId(world)).not.toBe(messageId);
    await acceptAndUndo(page, world, message);
    await page.goBack();
    await expect(page).toHaveURL(/\/feed\/$/u);
    await assertCleared(world);
    await typeTypo(page, comment);
    await acceptAndUndo(page, world, comment);
  } finally {
    await world.close();
  }
});

test('Notion hands off ownership among nested blocks and reopened side peeks', async ({
  extension,
}) => {
  const { page, world } = await openFixture(extension, 'notion');
  try {
    await page.locator('#workspace').focus();
    await assertCleared(world);
    const outer = page.locator('#outer');
    const nested = page.locator('#nested');
    await typeTypo(page, outer);
    const outerId = await fieldId(world);
    await expect
      .poll(() => readField(world))
      .toMatchObject({ snapshot: { text: 'I filed teh draft.' } });
    await acceptAndUndo(page, world, outer);
    const outerMarkup = await outer.innerHTML();
    await typeTypo(page, nested);
    const nestedId = await fieldId(world);
    expect(nestedId).not.toBe(outerId);
    await expect
      .poll(() => readField(world))
      .toMatchObject({ snapshot: { text: '\uFFFC We filed teh draft.' } });
    await acceptAndUndo(page, world, nested);
    expect(await outer.innerHTML()).toBe(outerMarkup);
    const nestedMarkup = await nested.innerHTML();
    const peek = page.locator('#peek-block');
    let previousId = nestedId;
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Open row in side peek' }).click();
      await expect(peek).toBeFocused();
      await typeTypo(page, peek);
      const peekId = await fieldId(world);
      expect(peekId).not.toBe(previousId);
      previousId = peekId;
      await expect
        .poll(() => readField(world))
        .toMatchObject({ snapshot: { text: 'They filed teh draft.' } });
      await acceptAndUndo(page, world, peek);
      await page.getByRole('button', { name: 'Close peek' }).click();
      await assertCleared(world);
    }
    expect(await nested.innerHTML()).toBe(nestedMarkup);
    await nested.focus();
    const beforeRemount = await fieldId(world);
    await page
      .getByRole('button', { name: 'Reopen nested block' })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await assertCleared(world);
    await nested.focus();
    expect(await fieldId(world)).not.toBe(beforeRemount);
    await acceptAndUndo(page, world, nested);
  } finally {
    await world.close();
  }
});
