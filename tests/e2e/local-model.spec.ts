import { chat, json, startContractProvider } from './contract-provider';
import { configureModel } from './model-setup';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { useToolbar } from './toolbar';

const clear = 'She go to school every day.';
const unclear = 'He suggested me to go to the doctor.';

test('checks grammar on the device and asks the connected model only about uncertain sentences', async ({
  extension: { context, id },
  site,
}) => {
  test.setTimeout(60_000);
  const page = context.pages()[0]!;
  const asked: { text: string; style: string }[] = [];
  const mock = await startContractProvider(({ body }, response) => {
    const [, user] = body?.messages as { content: string }[];
    asked.push(JSON.parse(user!.content));
    json(response, chat());
  });
  try {
    await page.goto(site.url);
    const options = await configureModel(context, page, id, mock.origin);
    await options.bringToFront();
    await options
      .getByRole('radio', { name: /Only when the on-device check is unsure/ })
      .check();
    await options.getByText('Professional').click();
    await page.bringToFront();
    await useToolbar(context, page, id, (toolbar) =>
      toolbar.click('Allow live checks'),
    );
    const world = await getSiteWorld(page, id);
    try {
      const marks = (selector: string) =>
        world
          .overlay((root) =>
            [...root.querySelectorAll('.mark')].map((mark) => mark.className),
          )
          .then(
            (names) => names?.filter((name) => name.includes(selector)).length,
          );
      const draft = page.locator('#draft');
      await draft.fill(`${clear} `);
      await expect.poll(() => marks('grammar'), { timeout: 20_000 }).toBe(1);

      // Typing elsewhere keeps the suggestion in place.
      await page.keyboard.press('Control+End');
      await page.keyboard.type('We');
      expect(await marks('grammar')).toBe(1);

      await draft.fill(`${clear} ${unclear} `);
      await expect.poll(() => asked.length, { timeout: 10_000 }).toBe(1);
      expect(asked[0]).toMatchObject({ text: unclear, style: 'professional' });

      // The chosen style turns on its own phrase rules.
      await draft.fill('We are gonna ship it on Monday. ');
      await page.keyboard.press('Alt+ArrowDown');
      await expect
        .poll(
          () => world.overlay((root) => root.querySelectorAll('.mark').length),
          {
            timeout: 20_000,
          },
        )
        .toBe(1);
      expect(asked).toHaveLength(1);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});
