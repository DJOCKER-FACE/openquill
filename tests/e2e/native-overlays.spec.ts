import { presentReview } from './native-review';
import { getSiteWorld, tabTo } from './site-world';
import { expect, test } from './support';

test.beforeEach(async ({ extension, site }) => {
  const { context } = extension;
  const page = context.pages()[0]!;
  await page.goto(site.url);
  await page.bringToFront();
});

for (const width of [650, 730]) {
  test(`anchors wrapped marks and preserves native mouse editing at ${width}px`, async ({
    extension,
  }) => {
    const page = extension.context.pages()[0]!;
    await page.setViewportSize({ width, height: 490 });
    const world = await getSiteWorld(page, extension.id);
    const draft = page.locator('#draft');
    try {
      await draft.evaluate((element) => {
        const scroller = document.createElement('div');
        scroller.id = 'clip';
        scroller.style.cssText = 'overflow:auto;height:142px;width:100%;';
        element.before(scroller);
        scroller.append(element, document.createElement('div'));
        scroller.lastElementChild?.setAttribute('style', 'height:200px;');
        element.style.cssText =
          'display:block;width:calc(100vw - 480px);height:113px;margin:20px 0 0 20px;font:20px/27px monospace;padding:8px 12px;box-sizing:border-box;';
      });
      const text =
        'We see very very bright words here\nOne\nTwo\nThree\nFour\nFive';
      await draft.fill(text);
      await draft.evaluate((element: HTMLTextAreaElement) => {
        element.setSelectionRange(0, 0);
        element.scrollTop = 0;
      });
      const fixture = await presentReview(world, text);
      const editorMarkup = await draft.evaluate((element) => element.outerHTML);
      expect(await fixture.present()).toBe(true);
      expect(
        await page.evaluate(
          () => document.querySelector('[data-openquill-host]')?.shadowRoot,
        ),
      ).toBeNull();
      const marks = () =>
        world.overlay((root) =>
          [...root.querySelectorAll('.mark')].map(
            (mark) => mark.getBoundingClientRect().toJSON() as DOMRect,
          ),
        );
      await expect.poll(async () => (await marks())?.length).toBeGreaterThan(1);
      const initial = (await marks())!;
      expect(initial[1]!.y - initial[0]!.y).toBeCloseTo(27, 0);
      const field = (await draft.boundingBox())!;
      expect(initial[0]!.x).toBeGreaterThan(field.x + 75);
      expect(initial[1]!.x - field.x).toBeCloseTo(13, 0);

      await page.setViewportSize({ width: 950, height: 490 });
      await expect.poll(async () => (await marks())?.length).toBe(1);
      await page.setViewportSize({ width, height: 490 });
      await expect
        .poll(async () => (await marks())?.length)
        .toBe(initial.length);

      await draft.evaluate((element: HTMLTextAreaElement) => {
        element.scrollTop = 12;
      });
      await expect
        .poll(async () => (await marks())?.[1]?.y)
        .toBeCloseTo(initial[1]!.y - 12, 0);
      await page.locator('#clip').evaluate((element) => {
        element.scrollTop = 16;
      });
      await expect
        .poll(async () => (await marks())?.at(-1)?.y)
        .toBeCloseTo(initial.at(-1)!.y - 28, 0);
      await page.locator('#clip').evaluate((element) => {
        element.scrollTop = 80;
      });
      await expect.poll(marks).toEqual([]);
      await page.locator('#clip').evaluate((element) => {
        element.scrollTop = 0;
      });
      await draft.evaluate((element: HTMLTextAreaElement) => {
        element.scrollTop = 0;
      });
      await expect
        .poll(async () => (await marks())?.[0]?.y)
        .toBeCloseTo(initial[0]!.y, 0);

      const { x, y, width: lineWidth } = initial[1]!;
      await page.mouse.move(x + lineWidth / 2, y);
      await expect
        .poll(async () => (await marks())?.[1]?.height)
        .toBeCloseTo(3, 0);
      await page.mouse.click(x + lineWidth / 2, y);
      const card = () =>
        world.overlay((root) => {
          const node = root.querySelector('[role=dialog]');
          return (
            node && {
              heading: node.querySelector('h2')?.textContent,
              y: node.getBoundingClientRect().top,
            }
          );
        });
      await expect.poll(card).toMatchObject({ heading: 'Engagement' });
      expect((await card())!.y - initial[0]!.bottom).toBeCloseTo(6, 0);
      const caret = await draft.evaluate(
        (element: HTMLTextAreaElement) => element.selectionStart,
      );
      expect(caret).toBeGreaterThanOrEqual(text.indexOf('very'));
      expect(caret).toBeLessThanOrEqual(text.indexOf(' words'));
      await expect(draft).toBeFocused();
      await page.mouse.move(x + 1, y);
      await page.mouse.down();
      await page.mouse.move(x + lineWidth - 1, y, { steps: 5 });
      await page.mouse.up();
      expect(
        await draft.evaluate(
          (element: HTMLTextAreaElement) =>
            element.selectionEnd - element.selectionStart,
        ),
      ).toBeGreaterThan(0);
      expect(await card()).toBeNull();
      expect(await draft.evaluate((element) => element.outerHTML)).toBe(
        editorMarkup,
      );
      await page.keyboard.type('clear');
      await expect(draft).not.toHaveValue(text);
      await expect.poll(marks).toEqual([]);
      expect(await fixture.present()).toBe(false);
    } finally {
      await world.close();
    }
  });
}

test('opens a suggestion by pointing at the word and puts it away again', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const world = await getSiteWorld(page, extension.id);
  const draft = page.locator('#draft');
  try {
    await draft.evaluate((element) => {
      element.style.cssText = 'width:600px;font:20px/27px monospace;';
    });
    const text = 'I saw teh cat in order to pet it.';
    await draft.fill(text);
    const fixture = await presentReview(world, text);
    expect(await fixture.present()).toBe(true);
    const selectors = ['.mark', '.card', '.suggestion-change'] as const;
    const rects = async (selector: (typeof selectors)[number]) => {
      const found = await world.overlay((root) =>
        ['.mark', '.card', '.suggestion-change'].map((selector) =>
          [...root.querySelectorAll(selector)].map(
            (node) => node.getBoundingClientRect().toJSON() as DOMRect,
          ),
        ),
      );
      return found![selectors.indexOf(selector)]!;
    };
    await expect.poll(async () => (await rects('.mark')).length).toBe(2);
    const [first, second] = await rects('.mark');
    const point = (rect: DOMRect) =>
      page.mouse.move(rect.x + rect.width / 2, rect.y - 4);
    const cards = async () => (await rects('.card')).length;
    const position = () =>
      world.overlay((root) => root.querySelector('.position')?.textContent);

    await page.mouse.move(2, 2);
    await point(first!);
    await expect.poll(position).toBe('1 of 2');
    await expect(draft).toBeFocused();
    await point(second!);
    await expect.poll(position).toBe('2 of 2');

    // The card survives the trip to it, and goes away with the pointer.
    const card = (await rects('.card'))[0]!;
    await page.mouse.move(card.x + 30, card.y + 20, { steps: 4 });
    await page.waitForTimeout(500);
    expect(await cards()).toBe(1);
    await page.mouse.move(2, 2);
    await expect.poll(cards).toBe(0);
    await expect(draft).toBeFocused();

    // Passing over a word is not enough.
    await point(first!);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
    expect(await cards()).toBe(0);

    // Escape holds while the pointer stays on the word.
    await point(first!);
    await expect.poll(cards).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(cards).toBe(0);
    await page.mouse.move(first!.x + 4, first!.y - 4);
    await page.waitForTimeout(300);
    expect(await cards()).toBe(0);

    // The replacement itself applies the fix, right from a hover card.
    await page.mouse.move(2, 2);
    await point(first!);
    await expect.poll(cards).toBe(1);

    const [change] = await rects('.suggestion-change');
    await page.mouse.move(change!.x + 10, change!.y + 8, { steps: 4 });
    await page.mouse.click(change!.x + 10, change!.y + 8);
    await expect(draft).toHaveValue('I saw the cat in order to pet it.');
    await expect(draft).toBeFocused();
  } finally {
    await world.close();
  }
});

test('tracks RTL, zoom, typography and keyboard review with focus restoration', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const world = await getSiteWorld(page, extension.id);
  const draft = page.locator('#draft');
  try {
    await draft.evaluate((element) => {
      element.setAttribute('dir', 'rtl');
      element.style.cssText =
        'display:block;width:220px;height:65px;font:20px/26px monospace;padding:5px 10px;';
    });
    const text = 'שלום teh עולם';
    await draft.fill(text);
    expect(await (await presentReview(world, text)).present()).toBe(true);
    const mark = () =>
      world.overlay(
        (root) =>
          root.querySelector('.mark')?.getBoundingClientRect().toJSON() as
            DOMRect | undefined,
      );
    await expect.poll(async () => (await mark())?.width).toBeGreaterThan(20);
    const original = (await mark())!;
    const field = (await draft.boundingBox())!;
    expect(original.x).toBeGreaterThan(field.x + field.width / 2);
    await draft.evaluate((element) => {
      element.style.zoom = '1.25';
    });
    await expect
      .poll(async () => (await mark())?.width)
      .toBeCloseTo(original.width * 1.25, 0);
    await draft.evaluate((element) => {
      element.style.fontSize = '24px';
    });
    await expect
      .poll(async () => (await mark())?.width)
      .toBeCloseTo(original.width * 1.5, 0);
    const previous = (await mark())!;
    await draft.evaluate((element) => {
      element.style.width = '250px';
    });
    await expect
      .poll(async () => (await mark())?.x)
      .toBeCloseTo(previous.x + 37.5, 0);

    await draft.evaluate((element: HTMLTextAreaElement) =>
      element.setSelectionRange(1, 4, 'backward'),
    );
    await page.keyboard.press('Alt+ArrowDown');
    const focus = () =>
      world.overlay(
        (root) =>
          root.activeElement?.getAttribute('aria-label') ??
          root.activeElement?.textContent ??
          null,
      );
    expect(await focus()).toBe('1 OpenQuill suggestion');
    await page.keyboard.press('Enter');
    const details = await world.overlay((root) => ({
      role: root.activeElement?.getAttribute('role'),
      heading: root.querySelector('h2')?.textContent,
      reason: root.querySelector('.reason')?.textContent,
      diff: [
        root.querySelector('del')?.textContent,
        root.querySelector('ins')?.textContent,
      ],
    }));
    expect(details).toEqual({
      role: 'dialog',
      heading: 'Spelling',
      reason: 'Correct the transposed letters.',
      diff: ['teh', 'the'],
    });
    await page.keyboard.press('Tab');
    expect(await focus()).toBe('Close suggestion');
    await page.keyboard.press('Escape');
    await expect(draft).toBeFocused();
    expect(
      await draft.evaluate((element: HTMLTextAreaElement) => [
        element.selectionStart,
        element.selectionEnd,
        element.selectionDirection,
      ]),
    ).toEqual([1, 4, 'backward']);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Space');
    await tabTo(page, world, 'Dismiss');
    await page.keyboard.press('Enter');
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue(text);
    await expect.poll(mark).toBeUndefined();
  } finally {
    await world.close();
  }
});
