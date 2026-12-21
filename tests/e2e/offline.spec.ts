import { getSiteWorld } from './site-world';
import { expect, test } from './support';

test('switches between English and French in a single draft with the network off', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  const world = await getSiteWorld(page, id);
  const outgoing: string[] = [];
  context.on('request', (request) => {
    if (/^https?:/u.test(request.url())) outgoing.push(request.url());
  });
  await context.setOffline(true);
  try {
    const draft = page.locator('#draft');
    await draft.evaluate((element) => {
      element.style.width = '700px';
    });
    await draft.fill('I filed teh draft. Les enfant joue dans le jardin.');
    const marks = () =>
      world.overlay((root) =>
        [...root.querySelectorAll('.mark')].map((mark) => mark.className),
      );
    await expect.poll(marks, { timeout: 20_000 }).toHaveLength(3);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelector('ins')?.textContent),
      )
      .toBe('the');
    await page.keyboard.press('Enter');
    await expect(draft).toHaveValue(
      'I filed the draft. Les enfant joue dans le jardin.',
    );
    await expect(draft).toBeFocused();
    await expect.poll(marks).toHaveLength(2);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelector('ins')?.textContent),
      )
      .toBe('enfants');
    await page.keyboard.press('Enter');
    await expect(draft).toHaveValue(
      'I filed the draft. Les enfants joue dans le jardin.',
    );
    await draft.fill('English is working again.');
    await expect.poll(marks).toEqual([]);
    expect(outgoing).toEqual([]);
  } finally {
    await context.setOffline(false);
    await world.close();
  }
});

test('checks a cold worker offline, honors dialect and persists dictionary changes', async ({
  extension,
  site,
}) => {
  const { context, id } = extension;
  const page = context.pages()[0]!;
  await page.goto(site.url);
  const world = await getSiteWorld(page, id);
  const outgoing: string[] = [];
  context.on('request', (request) => {
    if (/^https?:/.test(request.url())) outgoing.push(request.url());
  });
  await context.setOffline(true);
  try {
    const draft = page.locator('#draft');
    const marks = () =>
      world.overlay((root) => root.querySelectorAll('.mark.spelling').length);
    await draft.fill('The reviewr is here.');
    await page.keyboard.press('End');
    await expect(draft).toHaveValue('The reviewr is here.');
    await expect.poll(marks, { timeout: 10000 }).toBe(1);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelector('del')?.textContent),
      )
      .toBe('reviewr');
    await world.overlay((root) => {
      [...root.querySelectorAll('button')]
        .find((button) => button.textContent === 'Add to dictionary')
        ?.click();
    });
    await expect.poll(marks).toBe(0);

    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await expect(
      options.getByRole('button', { name: 'Remove reviewr' }),
    ).toBeVisible();
    await options.reload();
    await expect(
      options.getByRole('button', { name: 'Remove reviewr' }),
    ).toBeVisible();
    await options.getByRole('button', { name: 'Remove reviewr' }).click();
    await expect(
      options.getByRole('button', { name: 'Remove reviewr' }),
    ).toHaveCount(0);
    await page.bringToFront();
    await draft.focus();
    await expect.poll(marks).toBe(1);

    await draft.fill('The colour is grey.');
    await expect.poll(marks).toBe(2);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelector('del')?.textContent),
      )
      .toBe('colour');
    await options.bringToFront();
    await options.getByLabel('English dialect').selectOption('en-GB');
    await options.reload();
    await expect(options.getByLabel('English dialect')).toHaveValue('en-GB');
    await page.bringToFront();
    await draft.focus();
    await expect.poll(marks).toBe(0);
    // Both expected marks are on the unfamiliar words in this revision.
    await draft.fill('The colour of reviewr and plannr is blue.');
    await expect.poll(marks).toBe(2);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelector('del')?.textContent),
      )
      .toBe('reviewr');

    await draft.fill('We can meet in the near future.');
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelector('.mark.clarity') !== null),
      )
      .toBe(true);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        world.overlay(
          (root) => root.querySelector('.suggestion-change ins')?.textContent,
        ),
      )
      .toBe('soon');
    await page.keyboard.press('Enter');
    await expect(draft).toHaveValue('We can meet soon.');
    expect(outgoing).toEqual([]);
  } finally {
    await context.setOffline(false);
    await world.close();
  }
});

test('discards delayed offline findings after a revision change and frame handoff', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  const frame = page.frame({ name: 'same-origin' })!;
  const main = await getSiteWorld(page, id);
  const child = await getSiteWorld(page, id, frame);
  try {
    // Retain real worker replies until the editor has moved to another snapshot.
    await main.evaluate(`(() => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      const held = { count: 0, release: undefined };
      globalThis.heldOfflineReplies = held;
      chrome.runtime.sendMessage = (message, ...args) => {
        const response = send(message, ...args);
        if (message?.type !== 'local-check' || !message.payload.text.includes('reviewr')) return response;
        return response.then(result => new Promise(resolve => {
          held.count++;
          held.release = () => resolve(result);
        }));
      };
    })()`);
    const heldCount = () =>
      main.evaluate('globalThis.heldOfflineReplies.count');
    const release = () =>
      main.evaluate('globalThis.heldOfflineReplies.release()');
    const draft = page.locator('#draft');
    await draft.fill('The reviewr is here.');
    await expect.poll(heldCount).toBe(1);
    await draft.fill('The plannr is here.');
    await release();
    await expect
      .poll(() => main.overlay((root) => root.querySelectorAll('.mark').length))
      .toBe(1);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        main.overlay((root) => root.querySelector('del')?.textContent),
      )
      .toBe('plannr');

    await draft.fill('The reviewr is here again.');
    await expect.poll(heldCount).toBe(2);
    await frame
      .getByRole('textbox', { name: 'Frame draft' })
      .fill('The plannr moved.');
    await expect
      .poll(() =>
        main.evaluate('globalThis.openQuillSiteAgent.readField().kind'),
      )
      .toBe('inactive');
    await release();
    await expect
      .poll(() =>
        child.overlay((root) => root.querySelectorAll('.mark').length),
      )
      .toBe(1);
    expect(
      await main.overlay((root) => root.querySelectorAll('.mark').length),
    ).toBe(0);
  } finally {
    await Promise.all([main.close(), child.close()]);
  }
});
