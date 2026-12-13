import type { Page } from '@playwright/test';
import {
  chat,
  json,
  startContractProvider,
  type ProviderCall,
} from './contract-provider';
import { configureModel } from './model-setup';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { manageExtension } from './toolbar';

type World = Awaited<ReturnType<typeof getSiteWorld>>;

function rewriteInput(call: ProviderCall) {
  const [, user] = call.body?.messages as { content: string }[];
  return JSON.parse(user!.content);
}

async function clickTool(page: Page, world: World, label: string) {
  const bounds = async () =>
    (
      await world.overlay((root) =>
        Array.from(
          root.querySelectorAll<HTMLButtonElement>(
            '.selection-tools[data-positioned]:not([hidden]) button',
          ),
        )
          .filter((button) => !button.disabled)
          .map((button) => ({
            label:
              button.getAttribute('aria-label')?.split(':')[0] ??
              button.textContent?.trim(),
            rect: button.getBoundingClientRect().toJSON(),
          })),
      )
    )?.find((item) => item.label === label)?.rect;
  await expect.poll(bounds).toBeTruthy();
  const rect = await bounds();
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
}

test('polishes several phrases together without a provider', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  await page.goto(site.url);
  const world = await getSiteWorld(page, id);
  try {
    const draft = page.locator('#draft');
    const original =
      'In the event that it rains, we can make a decision in the near future.';
    const replacement = 'If it rains, we can decide soon.';
    await draft.fill(original);
    await page.keyboard.press('Control+a');
    await clickTool(page, world, 'Polish on device');
    await expect(draft).toHaveValue(original);
    await clickTool(page, world, 'Apply');
    await expect(draft).toHaveValue(replacement);
    await page.keyboard.press('Control+z');
    await expect(draft).toHaveValue(original);
  } finally {
    await world.close();
  }
});

test('keyboard selection previews an explicit improve request and applies one native undoable edit', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const selected = 'Mina did not send 12 boxes.';
  const replacement = 'Mina didn’t send 12 boxes.';
  const mock = await startContractProvider((_, response) =>
    json(response, chat(JSON.stringify({ replacement }))),
  );
  try {
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    const world = await getSiteWorld(page, id);
    try {
      const draft = page.locator('#draft');
      await draft.evaluate((element) => {
        element.style.width = '500px';
      });
      await draft.fill(`Intro. ${selected} End.`);
      await page.keyboard.press('Home');
      for (let index = 0; index < 'Intro. '.length; index++)
        await page.keyboard.press('ArrowRight');
      for (let index = 0; index < selected.length; index++)
        await page.keyboard.press('Shift+ArrowRight');
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-destination')?.textContent,
          ),
        )
        .toContain(mock.origin);
      expect(mock.requests).toHaveLength(0);
      await page.keyboard.press('Alt+ArrowUp');
      await page.keyboard.press('Enter');
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-diff ins')?.textContent,
          ),
        )
        .toBe('n’');
      expect(rewriteInput(mock.requests[0]!)).toEqual({
        text: selected,
        dialect: 'en-US',
        style: 'natural',
        operation: 'improve',
      });
      await expect(draft).toHaveValue(`Intro. ${selected} End.`);
      await clickTool(page, world, 'Apply');
      await expect(draft).toHaveValue(`Intro. ${replacement} End.`);
      await page.keyboard.press('Control+z');
      await expect(draft).toHaveValue(`Intro. ${selected} End.`);
      expect(mock.requests).toHaveLength(1);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});

test('mouse selection supports custom tone, retry and a plain-text copy fallback', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const replacement = 'Please review this today.\nThank you.';
  let calls = 0;
  const mock = await startContractProvider((_, response) => {
    json(
      response,
      chat(++calls === 1 ? '{"replacement":' : JSON.stringify({ replacement })),
    );
  });
  try {
    await page.setViewportSize({ width: 680, height: 800 });
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    const world = await getSiteWorld(page, id);
    try {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
        origin: new URL(page.url()).origin,
      });
      await world.evaluate(`Object.defineProperty(navigator.clipboard, 'writeText', {
        value: () => Promise.reject(new Error('Fixture clipboard API denial'))
      }) && true`);
      const subject = page.locator('#subject');
      const draft = 'Review this today. Later draft.';
      await subject.fill(draft);
      const points = await subject.evaluate((control) => {
        const element = control as HTMLInputElement;
        element.style.cssText =
          'font: 16px monospace; width: 340px; padding: 4px;';
        const rect = element.getBoundingClientRect();
        const canvas = document.createElement('canvas').getContext('2d')!;
        canvas.font = getComputedStyle(element).font;
        const start = rect.left + element.clientLeft + 4;
        return {
          start,
          end: start + canvas.measureText('Review this today.').width,
          y: rect.top + rect.height / 2,
        };
      });
      await page.mouse.move(points.start, points.y);
      await page.mouse.down();
      await page.mouse.move(points.end, points.y, { steps: 8 });
      await page.mouse.up();
      await clickTool(page, world, 'Change tone');
      await clickTool(page, world, 'Custom');
      const input = await world.overlay((root) =>
        root
          .querySelector('.tone-custom input')
          ?.getBoundingClientRect()
          .toJSON(),
      );
      await page.mouse.click(input.x + 10, input.y + 10);
      await page.keyboard.type('Warm and direct');
      await clickTool(page, world, 'Preview');
      await clickTool(page, world, 'Retry');
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-diff ins')?.textContent,
          ),
        )
        .toContain('Thank you');
      const expected = {
        text: 'Review this today.',
        dialect: 'en-US',
        operation: 'change-tone',
        tone: 'Warm and direct',
      };
      expect(mock.requests.map(rewriteInput)).toEqual([expected, expected]);
      expect(
        await world.overlay((root) =>
          [...root.querySelectorAll('.selection-tools button')].some((button) =>
            button.matches('.selection-diff'),
          ),
        ),
      ).toBe(false);
      await clickTool(page, world, 'Copy');
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(replacement);
      await clickTool(page, world, 'Cancel');
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-tools') === null,
          ),
        )
        .toBe(true);
      await expect(subject).toHaveValue(draft);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});

test('rewrites one rich text run and preserves adjacent formatting and native undo', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const mock = await startContractProvider((_, response) =>
    json(response, chat('{"replacement":"We did not ship."}')),
  );
  try {
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    const world = await getSiteWorld(page, id);
    try {
      const rich = page.locator('#rich');
      await rich.evaluate((editor) => {
        const strong = document.createElement('strong');
        strong.textContent = 'We did not ship the order.';
        const em = document.createElement('em');
        em.textContent = 'Earlier drafts are unchanged.';
        editor.replaceChildren(strong, ' ', em);
        editor.focus();
        document
          .getSelection()!
          .setBaseAndExtent(
            strong.firstChild!,
            0,
            strong.firstChild!,
            strong.textContent.length,
          );
      });
      await clickTool(page, world, 'Shorten');
      await clickTool(page, world, 'Apply');
      await expect(rich.locator('strong')).toHaveText('We did not ship.');
      await expect(rich.locator('em')).toHaveText(
        'Earlier drafts are unchanged.',
      );
      expect(rewriteInput(mock.requests[0]!)).toEqual({
        text: 'We did not ship the order.',
        dialect: 'en-US',
        style: 'natural',
        operation: 'shorten',
      });
      await page.keyboard.press('Control+z');
      await expect(rich.locator('strong')).toHaveText(
        'We did not ship the order.',
      );
      await expect(rich.locator('em')).toHaveText(
        'Earlier drafts are unchanged.',
      );
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});

test('offers copy for a multi-paragraph rewrite when native replacement drops rich markup', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const replacement = 'Review the brief.\nApprove the draft.\nSend it today';
  const mock = await startContractProvider((_, response) =>
    json(response, chat(JSON.stringify({ replacement }))),
  );
  try {
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
      origin: new URL(page.url()).origin,
    });
    const world = await getSiteWorld(page, id);
    try {
      const rich = page.locator('#rich');
      await rich.evaluate((editor) => {
        editor.innerHTML =
          '<p>Before <strong>read the brief</strong>.</p>' +
          '<ul><li><a href="/brief">approve the draft</a>.</li></ul>' +
          '<p><em>send the draft today</em> after lunch.</p>';
        editor.focus();
        const first = editor.querySelector('strong')!.firstChild!;
        const last = editor.querySelector('em')!.firstChild!;
        document
          .getSelection()!
          .setBaseAndExtent(first, 0, last, last.textContent!.length);
      });
      const markup = await rich.innerHTML();
      await clickTool(page, world, 'Improve');
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-diff')?.textContent,
          ),
        )
        .toContain('Send it today');
      expect(rewriteInput(mock.requests[0]!).text).toBe(
        'read the brief.\napprove the draft.\nsend the draft today',
      );
      expect(
        await world.overlay((root) =>
          [...root.querySelectorAll('.selection-tools button')].some((button) =>
            button.matches('.selection-diff'),
          ),
        ),
      ).toBe(false);
      await clickTool(page, world, 'Copy');
      await expect
        .poll(() =>
          page.evaluate(async () =>
            (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'),
          ),
        )
        .toBe(replacement);
      expect(await rich.innerHTML()).toBe(markup);
      await clickTool(page, world, 'Cancel');

      // Force the same change in the fixture to verify why it cannot be offered as Apply.
      await rich.evaluate((editor, replacement) => {
        editor.focus();
        const first = editor.querySelector('strong')!.firstChild!;
        const last = editor.querySelector('em')!.firstChild!;
        document
          .getSelection()!
          .setBaseAndExtent(first, 0, last, last.textContent!.length);
        document.execCommand('insertText', false, replacement);
      }, replacement);
      await expect(rich).toContainText('Send it today');
      await expect(rich.locator('ul li a[href="/brief"]')).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+z');
      expect(await rich.innerHTML()).toBe(markup);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});

test('cancels pending rewrites and rejects changed selection or authorization before Apply', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  let hold = true;
  const mock = await startContractProvider((_, response) => {
    if (!hold) json(response, chat('{"replacement":"Send the package."}'));
  });
  try {
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    const world = await getSiteWorld(page, id);
    try {
      const draft = page.locator('#draft');
      const initial = 'Please send the package.';
      const select = async () => {
        await draft.focus();
        await page.keyboard.press('Control+a');
      };
      await draft.fill(initial);
      await select();
      await clickTool(page, world, 'Shorten');
      await expect.poll(() => mock.requests.length).toBe(1);
      await clickTool(page, world, 'Cancel');
      await expect.poll(() => mock.aborted.length).toBe(1);
      await page.keyboard.press('End');
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-tools') === null,
          ),
        )
        .toBe(true);
      await select();
      await clickTool(page, world, 'Expand');
      await expect.poll(() => mock.requests.length).toBe(2);
      await draft.fill('Updated while waiting.');
      await expect.poll(() => mock.aborted.length).toBe(2);
      hold = false;

      await world.evaluate(`(() => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (message, ...args) => {
          if (message.type !== 'provider-authorize-edit') return send(message, ...args);
          return new Promise(resolve => {
            globalThis.releaseApply = () => send(message, ...args).then(resolve);
          });
        };
      })()`);
      await draft.fill(initial);
      await select();
      await clickTool(page, world, 'Improve');
      await clickTool(page, world, 'Apply');
      await expect
        .poll(() => world.evaluate('Boolean(globalThis.releaseApply)'))
        .toBe(true);
      await draft.evaluate((element) =>
        (element as HTMLTextAreaElement).setSelectionRange(0, 6),
      );
      await world.evaluate('globalThis.releaseApply()');
      await expect(draft).toHaveValue(initial);
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('.selection-diff') === null,
          ),
        )
        .toBe(true);

      await select();
      await clickTool(page, world, 'Improve');
      await clickTool(page, world, 'Apply');
      await manageExtension(context, id, 'withhold-sites');
      await world.evaluate('globalThis.releaseApply()');
      await expect(page.locator('[data-openquill-host]')).toHaveCount(0);
      await expect(draft).toHaveValue(initial);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});
