import type { ServerResponse } from 'node:http';
import { chat, json, startContractProvider } from './contract-provider';
import { configureModel } from './model-setup';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { useToolbar } from './toolbar';

test('bounded context resolves a reference while edits stay in the target paragraph', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const referent = 'The delivery note identifies the blue crate.';
  const lead = `${'The entrance is open. '.repeat(15)}${referent}`;
  const target = 'Put it near the entrance.';
  const requests: { text: string; before: string; after: string }[] = [];
  const mock = await startContractProvider(({ body }, response) => {
    const [, user] = body?.messages as { content: string }[];
    const input = JSON.parse(user!.content) as (typeof requests)[number];
    requests.push(input);
    const suggestions =
      input.text === target && input.before.endsWith(referent + '\n')
        ? [
            {
              start: 4,
              end: 6,
              original: 'it',
              replacement: 'the blue crate',
              category: 'clarity',
              reason: 'Name the crate so the instruction is clear.',
              leftContext: 'Put ',
              rightContext: ' near the entrance.',
            },
            {
              start: target.length + 1,
              end: target.length + 11,
              original: 'blue crate',
              replacement: 'crate',
              category: 'clarity',
              reason: 'Shorten the reference.',
              leftContext: '',
              rightContext: '.',
            },
          ]
        : [];
    json(response, chat(JSON.stringify({ suggestions })));
  });
  try {
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    await useToolbar(context, page, id, (toolbar) =>
      toolbar.click('Allow live checks'),
    );
    const world = await getSiteWorld(page, id);
    try {
      const draft = page.locator('#draft');
      await draft.fill(target);
      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]).toMatchObject({
        text: target,
        before: '',
        after: '',
      });
      const clarityMarks = () =>
        world.overlay((root) => root.querySelectorAll('.mark.clarity').length);
      expect(await clarityMarks()).toBe(0);

      const document = `${lead}\n${target}`;
      await draft.fill(document);
      await expect
        .poll(() => requests.filter(({ text }) => text === target).length)
        .toBe(2);
      const withContext = requests.filter(({ text }) => text === target)[1]!;
      expect(withContext).toMatchObject({
        text: target,
        before: `${lead}\n`.slice(-200),
        after: '',
      });
      await expect.poll(clarityMarks).toBe(1);
      await expect(draft).toHaveValue(document);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});

test('requires live consent, keeps local marks and discards old responses after new input', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const pending = new Map<string, ServerResponse>();
  const mock = await startContractProvider(({ body }, response) => {
    const [, user] = body?.messages as { content: string }[];
    const { text } = JSON.parse(user!.content) as { text: string };
    if (text.startsWith('Wait')) pending.set(text, response);
    else json(response, chat());
  });
  try {
    await page.goto(site.url);
    const options = await configureModel(context, page, id, mock.origin);
    const world = await getSiteWorld(page, id);
    try {
      const draft = page.locator('#draft');
      await draft.evaluate((control) => {
        (control as HTMLTextAreaElement).cols = 70;
      });
      const marks = async (category: 'clarity' | 'spelling') =>
        (
          await world.overlay((root) => ({
            clarity: root.querySelectorAll('.mark.clarity').length,
            spelling: root.querySelectorAll('.mark.spelling').length,
          }))
        )?.[category];
      const first = 'Wait for the quorvex in order to begin.';
      const later = 'Wait for the zorbix in order to finish.';
      await draft.fill(first);
      await expect.poll(() => marks('spelling')).toBe(1);
      await page.waitForTimeout(750);
      await expect.poll(() => mock.requests.length).toBe(0);
      await useToolbar(context, page, id, (toolbar) =>
        toolbar.click('Allow live checks'),
      );
      // Hold a valid response past a later revision, even after the worker finishes it.
      await world.evaluate(`(() => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (request, ...rest) => {
          const reply = send(request, ...rest);
          if (request.type !== 'provider-check' || request.payload.input.text !== ${JSON.stringify(first)}) return reply;
          return reply.then(value => new Promise(resolve => { globalThis.releaseOldCheck = () => resolve(value); }));
        };
      })()`);
      await draft.focus();
      await expect.poll(() => pending.has(first)).toBe(true);
      await expect.poll(() => marks('spelling')).toBe(1);
      const reply = (text: string) => {
        const original = 'in order to';
        const start = text.indexOf(original);
        const end = start + original.length;
        json(
          pending.get(text)!,
          chat(
            JSON.stringify({
              suggestions: [
                {
                  start,
                  end,
                  original,
                  replacement: 'to',
                  category: 'clarity',
                  reason: 'Use a shorter phrase.',
                  leftContext: text.slice(Math.max(0, start - 24), start),
                  rightContext: text.slice(end, end + 24),
                },
              ],
            }),
          ),
        );
      };
      reply(first);
      await expect
        .poll(() => world.evaluate('Boolean(globalThis.releaseOldCheck)'))
        .toBe(true);
      await draft.fill(later);
      await expect.poll(() => pending.has(later)).toBe(true);
      reply(later);
      await expect.poll(() => marks('clarity')).toBe(1);
      await world.evaluate('globalThis.releaseOldCheck()');
      await expect(draft).toHaveValue(later);
      expect(await marks('clarity')).toBe(1);
      expect(mock.requests).toHaveLength(2);

      await draft.fill('Wait for a new immutable draft.');
      await expect
        .poll(() => pending.has('Wait for a new immutable draft.'))
        .toBe(true);
      await useToolbar(context, page, id, (toolbar) =>
        toolbar.click('Turn off live checks'),
      );
      await expect.poll(() => mock.aborted.length).toBe(1);
      await draft.fill('Wait for no provider calls.');
      await options.close();
      await expect.poll(() => marks('clarity')).toBe(0);
      expect(mock.requests).toHaveLength(3);
    } finally {
      await world.close();
    }
  } finally {
    await mock.close();
  }
});

test('checks pasted paragraphs with bounded context, reuses distant chunks, and reauthorizes after worker restart', async ({
  extension: { context, id },
  site,
}) => {
  const page = context.pages()[0]!;
  const payloads: {
    text: string;
    before: string;
    after: string;
    dialect: string;
  }[] = [];
  const mock = await startContractProvider(({ body }, response) => {
    const [, user] = body?.messages as { content: string }[];
    payloads.push(JSON.parse(user!.content));
    json(response, chat());
  });
  try {
    await page.goto(site.url);
    const options = await configureModel(context, page, id, mock.origin);
    await useToolbar(context, page, id, (toolbar) =>
      toolbar.click('Allow live checks'),
    );
    const draft = page.locator('#draft');
    await draft.evaluate((control) => {
      const el = control as HTMLTextAreaElement;
      el.rows = 12;
      el.cols = 70;
      el.focus();
      el.value = '';
    });
    const middle = 'A dependable draft. '.repeat(15).trim();
    const pasted = `First paragraph.\n${middle}\nLast paragraph.`;
    await page.keyboard.insertText(pasted);
    await expect.poll(() => payloads.length).toBe(3);
    expect(
      payloads.find(({ text }) => text === 'First paragraph.'),
    ).toMatchObject({
      before: '',
      after: `\n${middle}`.slice(0, 200),
      dialect: 'en-US',
    });
    await draft.fill(`Revised first paragraph.\n${middle}\nLast paragraph.`);
    await expect.poll(() => payloads.length).toBe(5);
    expect(payloads.slice(3).map(({ text }) => text)).toEqual([
      'Revised first paragraph.',
      middle,
    ]);

    const cdp = await context.newCDPSession(options);
    try {
      await context
        .serviceWorkers()[0]!
        .evaluate(() => Reflect.set(globalThis, 'previousWorkerFixture', true));
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
    } finally {
      await cdp.detach();
    }
    await draft.fill('After worker restart.');
    await expect
      .poll(() => payloads.at(-1)?.text)
      .toBe('After worker restart.');
    expect(
      await context
        .serviceWorkers()[0]!
        .evaluate(() => Reflect.has(globalThis, 'previousWorkerFixture')),
    ).toBe(false);
    await expect(draft).toHaveValue('After worker restart.');
    await options.getByLabel('Model ID').fill('replacement-model');
    await options.getByRole('button', { name: 'Save profile' }).click();
    await expect(options.getByText('Provider profile saved.')).toBeVisible();
    await page.bringToFront();
    await draft.fill('After profile change.');
    await expect
      .poll(() => mock.requests.at(-1)?.body?.model)
      .toBe('replacement-model');
  } finally {
    await mock.close();
  }
});
