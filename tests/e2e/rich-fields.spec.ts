import { presentReview } from './native-review';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';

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

test('keeps rich styles, protected markup and native undo through acceptance', async ({
  extension,
}) => {
  const page = extension.context.pages()[0]!;
  const editor = page.locator('#rich');
  const world = await getSiteWorld(page, extension.id);
  try {
    await editor.evaluate((node) => {
      node.innerHTML =
        '<div>A <strong>teh</strong> <span contenteditable="false">@name</span> draft<br>Next</div><div>Last</div>';
    });
    await editor.focus();
    await editor.evaluate((node) => {
      const trailing = node.querySelector('span')!.nextSibling!;
      document.getSelection()!.setBaseAndExtent(trailing, 4, trailing, 1);
    });
    const previous = await editor.innerHTML();
    const text = 'A teh \uFFFC draft\nNext\nLast';
    expect(await (await presentReview(world, text)).present()).toBe(true);
    await expect
      .poll(() =>
        world.overlay((root) => root.querySelectorAll('.mark').length),
      )
      .toBe(1);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    expect(
      await editor.evaluate(() => {
        const selection = document.getSelection()!;
        return [
          selection.anchorOffset,
          selection.focusOffset,
          selection.anchorNode?.textContent,
        ];
      }),
    ).toEqual([4, 1, ' draft']);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    expect(await world.overlay((root) => root.activeElement?.textContent)).toBe(
      'Accept',
    );
    await page.keyboard.press('Enter');
    await expect(editor.locator('strong')).toHaveText('the');
    expect(await editor.innerHTML()).toBe(previous.replace('>teh<', '>the<'));
    expect(
      await editor.evaluate(() => {
        const selection = document.getSelection()!;
        return [
          selection.isCollapsed,
          selection.focusOffset,
          selection.focusNode?.parentElement?.tagName,
        ];
      }),
    ).toEqual([true, 3, 'STRONG']);
    await page.keyboard.press('Control+z');
    await expect(editor.locator('strong')).toHaveText('teh');
    expect(await editor.innerHTML()).toBe(previous);
  } finally {
    await world.close();
  }
});

for (const width of [650, 730]) {
  test(`anchors rich ranges through wrapping, scroll and zoom at ${width}px`, async ({
    extension,
  }) => {
    const page = extension.context.pages()[0]!;
    const editor = page.locator('#rich');
    const world = await getSiteWorld(page, extension.id);
    try {
      await page.setViewportSize({ width, height: 645 });
      await page.evaluate((rtl) => {
        const node = document.querySelector<HTMLElement>('#rich')!;
        node.innerHTML = `${rtl ? 'שלום ' : 'Look '}<span id="part-a">very very</span><strong id="part-b"> bright</strong> here<br>More<br>More<br>More<br>More`;
        node.dir = rtl ? 'rtl' : 'ltr';
        node.style.cssText =
          'display:block;width:calc(100vw - 525px);height:102px;overflow:auto;font:20px/25px monospace;padding:4px;margin:12px;outline:0';
        const clip = document.createElement('div');
        clip.id = 'rich-clip';
        clip.style.cssText = 'height:170px;width:100%;overflow:auto';
        document.body.prepend(clip);
        const spacer = document.createElement('div');
        spacer.style.height = '220px';
        clip.append(node, spacer);
      }, width === 730);
      await editor.focus();
      const prefix = width === 730 ? 'שלום ' : 'Look ';
      const text = prefix + 'very very bright here\nMore\nMore\nMore\nMore';
      expect(await (await presentReview(world, text)).present()).toBe(true);
      const marks = () =>
        world.overlay((root) =>
          [...root.querySelectorAll('.mark')].map((line) => {
            const { left, bottom, width } = line.getBoundingClientRect();
            return { left, bottom, width };
          }),
        );
      const actualRanges = () =>
        editor.evaluate((field) =>
          ['#part-a', '#part-b'].flatMap((selector) => {
            const range = document.createRange();
            range.selectNodeContents(field.querySelector(selector)!);
            return [...range.getClientRects()]
              .filter((rect) => rect.width > 0)
              .map(({ left, bottom, width }) => ({ left, bottom, width }));
          }),
        );
      async function compareGeometry() {
        const expected = await actualRanges();
        await expect
          .poll(async () => {
            const result = await marks();
            if (result?.length !== expected.length) return Infinity;
            return Math.max(
              ...result.flatMap((rect, i) =>
                (['left', 'width', 'bottom'] as const).map((key) =>
                  Math.abs(rect[key] - expected[i]![key]),
                ),
              ),
            );
          })
          .toBeLessThan(1);
      }
      await expect.poll(async () => (await marks())?.length).toBeGreaterThan(1);
      await compareGeometry();
      await editor.evaluate((node: HTMLElement) => {
        node.scrollTop = 4;
        node.style.zoom = '1.2';
        node.style.fontSize = '21px';
      });
      await page.locator('#rich-clip').evaluate((node) => {
        node.scrollTop = 5;
      });
      await compareGeometry();
      const first = (await marks())![0]!;
      const markup = await editor.innerHTML();
      await page.mouse.click(first.left + first.width / 2, first.bottom - 2);
      await expect
        .poll(() =>
          world.overlay((root) => root.querySelector('.primary')?.textContent),
        )
        .toBe('Copy');
      expect(
        (await world.overlay(
          (root) => root.querySelector('.card')?.getBoundingClientRect().top,
        ))! - first.bottom,
      ).toBeCloseTo(6, 0);
      await extension.context.grantPermissions(
        ['clipboard-read', 'clipboard-write'],
        { origin: new URL(page.url()).origin },
      );
      const action = (await world.overlay(
        (root) =>
          root
            .querySelector('.primary')
            ?.getBoundingClientRect()
            .toJSON() as DOMRect,
      ))!;
      await page.mouse.click(
        action.x + action.width / 2,
        action.y + action.height / 2,
      );
      await expect
        .poll(() =>
          world.overlay(
            (root) => root.querySelector('[role=status]')?.textContent,
          ),
        )
        .toBe('Correction copied.');
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe('brilliant');
      expect(await editor.innerHTML()).toBe(markup);
      await expect(editor).toBeFocused();
    } finally {
      await world.close();
    }
  });
}
