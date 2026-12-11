import type { ServerResponse } from 'node:http';
import {
  chat,
  json,
  startContractProvider,
  type ProviderCall,
} from './contract-provider';
import { configureModel } from './model-setup';
import { attachReviewView } from './review-view';
import { expect, test } from './support';
import { useToolbar } from './toolbar';

function userInput(call: ProviderCall) {
  const messages = call.body?.messages as { content: string }[];
  return JSON.parse(messages[1]!.content);
}

test('tone summaries require per-request consent and retire when the draft changes', async ({
  extension: { context, id },
  site,
}) => {
  let held: ServerResponse | undefined;
  let calls = 0;
  const friendly = {
    status: 'summary',
    label: 'Warm',
    explanation: 'The draft expresses thanks and offers help.',
  };
  const mock = await startContractProvider((_, response) => {
    calls++;
    if (calls === 3) {
      held = response;
      return;
    }
    const result =
      calls === 1 ? friendly : { status: 'mixed', label: '', explanation: '' };
    json(response, chat(JSON.stringify(result)));
  });
  try {
    const page = context.pages()[0]!;
    await page.goto(site.url);
    await configureModel(context, page, id, mock.origin);
    const draft = page.locator('#draft');
    await draft.fill('Thank you!');
    await useToolbar(context, page, id, (popup) => popup.click('Open review'));
    const panel = await attachReviewView(context, id);
    const tone = () =>
      panel.evaluate<string>(
        "document.querySelector('.tone-summary')?.textContent ?? ''",
      );
    try {
      await expect.poll(tone).toContain('at least eight words');
      expect(mock.requests).toHaveLength(0);

      const text =
        'Thank you for reviewing the report. I can help with the next draft.';
      await draft.fill(text);
      await panel.click('Summarize tone');
      await expect.poll(tone).toContain(`${mock.origin}/v1`);
      expect(mock.requests).toHaveLength(0);
      await panel.click('Cancel');
      await expect.poll(tone).not.toContain(mock.origin);
      await panel.click('Summarize tone');
      await panel.click('Send draft');
      await expect.poll(tone).toContain(friendly.explanation);
      expect(await tone()).toContain(friendly.label);
      expect(mock.requests).toHaveLength(1);
      expect(mock.requests[0]).toMatchObject({ path: '/v1/chat/completions' });
      expect(userInput(mock.requests[0]!)).toEqual({ text, dialect: 'en-US' });

      await panel.click('Summarize again');
      await panel.click('Send draft');
      await expect.poll(tone).toContain('No single tone');
      await panel.click('Summarize again');
      await panel.click('Send draft');
      await expect.poll(() => mock.requests.length).toBe(3);
      await draft.fill('That works.');
      await expect.poll(tone).toContain('at least eight words');
      await expect.poll(() => mock.aborted.length).toBe(1);
      expect(await tone()).not.toContain(friendly.label);
    } finally {
      held?.end();
      await panel.detach();
    }
  } finally {
    await mock.close();
  }
});

test('changing dialect retires old offline suggestions and checks again with the new dialect', async ({
  extension: { context, id },
  site,
}) => {
  let nextDialect: ServerResponse | undefined;
  const draftText = 'The colour of the new sign looks great on our wall.';
  const mock = await startContractProvider((call, response) => {
    if (userInput(call).dialect === 'en-GB') nextDialect = response;
    else json(response, chat());
  });
  try {
    const page = context.pages()[0]!;
    await page.goto(site.url);
    const options = await configureModel(context, page, id, mock.origin);
    await useToolbar(context, page, id, (popup) =>
      popup.click('Allow live checks'),
    );
    await page.locator('#draft').fill(draftText);
    await useToolbar(context, page, id, (popup) => popup.click('Open review'));
    const panel = await attachReviewView(context, id);
    try {
      await expect.poll(panel.count).toBe('1 suggestion');
      await expect
        .poll(() => mock.requests.map(userInput))
        .toContainEqual(
          expect.objectContaining({ dialect: 'en-US', text: draftText }),
        );
      await options.getByLabel('English dialect').selectOption('en-GB');
      await page.bringToFront();
      await page.locator('#draft').focus();
      await expect.poll(() => Boolean(nextDialect)).toBe(true);
      await expect.poll(panel.count).toBe('0 suggestions');
      json(nextDialect!, chat());
      expect(userInput(mock.requests.at(-1)!)).toMatchObject({
        dialect: 'en-GB',
        text: draftText,
      });
    } finally {
      await panel.detach();
    }
  } finally {
    await mock.close();
  }
});
