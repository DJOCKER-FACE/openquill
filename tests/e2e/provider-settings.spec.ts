import { chat, json, startContractProvider } from './contract-provider';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';

test('configures, probes and isolates OpenAI-compatible profiles and cancels checks on disable', async ({
  extension,
  site,
}) => {
  const { context, id } = extension;
  const page = context.pages()[0]!;
  const mock = await startContractProvider(({ body }, response) => {
    if (JSON.stringify(body).includes('private fixture draft')) return;
    if (JSON.stringify(body?.response_format).includes('json_schema'))
      return json(
        response,
        { error: { message: 'Unsupported response_format json_schema' } },
        400,
      );
    json(response, chat());
  });
  const key = 'extension-test-key';
  try {
    await page.goto(site.url);
    await consentToHost(context, id, 'http://127.0.0.1/*');
    await useToolbar(context, page, id, async (toolbar) => {
      await toolbar.click('Enable on this site');
      await expect(page.locator('[data-openquill-host]')).toHaveCount(1);
    });
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await options.getByLabel('Provider preset').selectOption('custom');
    await options.getByLabel('API base URL').fill(`${mock.origin}/gateway/v1`);
    const keyField = options.getByLabel('API key (optional)', { exact: true });
    await keyField.fill(key);
    await options.getByLabel('Model ID').fill('manual-model');
    await options.getByRole('button', { name: 'Save profile' }).click();
    await expect(options.getByText('Provider profile saved.')).toBeVisible();
    await options.getByRole('button', { name: 'Test connection' }).click();
    await expect(
      options.getByText(
        'Connected. Authentication accepted. The model responded successfully.',
      ),
    ).toBeVisible();
    await options.reload();
    await expect(options.getByLabel('Provider preset')).toHaveValue('custom');
    await expect(keyField).toHaveValue('');
    await expect(keyField).toHaveAttribute('placeholder', /Saved key/);
    const keyAreas = await options.evaluate(async () => {
      const [persisted, session] = await Promise.all([
        chrome.storage.local.get(),
        chrome.storage.session.get(),
      ]);
      return {
        persistentKeys: Object.keys(persisted).filter((key) =>
          key.startsWith('providerKey:'),
        ).length,
        sessionKeys: Object.keys(session).filter((key) =>
          key.startsWith('providerKey:'),
        ).length,
      };
    });
    expect(keyAreas).toEqual({ persistentKeys: 1, sessionKeys: 0 });
    expect(
      mock.requests.map(({ path, headers }) => [path, headers.authorization]),
    ).toEqual([
      ['/gateway/v1/chat/completions', `Bearer ${key}`],
      ['/gateway/v1/chat/completions', `Bearer ${key}`],
    ]);

    await page.bringToFront();
    const world = await getSiteWorld(page, id);
    try {
      const check = {
        version: 1,
        type: 'provider-check',
        payload: {
          jobId: '46304def-245a-492b-b897-8873e2841515',
          input: {
            text: 'A private fixture draft.',
            dialect: 'en-US',
            categories: ['spelling'],
          },
        },
      };
      const sendCheck = `chrome.runtime.sendMessage(${JSON.stringify(check)})`;
      const fromOptions = await options.evaluate(
        (message) => chrome.runtime.sendMessage(message).catch(() => null),
        check,
      );
      expect(fromOptions ?? null).toBeNull();
      const unauthorized = await world.evaluate(sendCheck);
      expect(unauthorized).toMatchObject({
        payload: { ok: false, error: 'consent' },
      });
      expect(mock.requests).toHaveLength(2);
      expect(
        await world.evaluate(`Promise.all([
        chrome.storage.local.get().then(() => false, () => true),
        chrome.storage.session.get().then(() => false, () => true),
        chrome.runtime.sendMessage({version: 1, type: 'provider-profiles', payload: null}).then(value => !value, () => true)
      ])`),
      ).toEqual([true, true, true]);

      await useToolbar(context, page, id, (toolbar) =>
        toolbar.click('Allow live checks'),
      );
      await expect
        .poll(() =>
          options.evaluate(async () => {
            const result = (await chrome.storage.local.get('providerSettings'))
              .providerSettings as { consent?: unknown[] };
            return result.consent?.length;
          }),
        )
        .toBe(1);
      const pending = world.evaluate(sendCheck);
      await expect.poll(() => mock.requests.length).toBe(3);
      expect(mock.requests[2]?.body?.response_format).toEqual({
        type: 'json_object',
      });
      await useToolbar(context, page, id, async (toolbar) => {
        await toolbar.click('Disable on this site');
        await expect(page.locator('[data-openquill-host]')).toHaveCount(0);
      });
      expect(await pending).toEqual({
        version: 1,
        type: 'provider-check',
        payload: { ok: false, error: 'cancelled' },
      });
      await expect.poll(() => mock.aborted.length).toBe(1);
    } finally {
      await world.close();
    }
    const storedKeyCount = () =>
      options.evaluate(async () => {
        const entries = await Promise.all([
          chrome.storage.local.get(),
          chrome.storage.session.get(),
        ]);
        return entries.map(
          (area) =>
            Object.keys(area).filter((name) => name.startsWith('providerKey:'))
              .length,
        );
      });
    await expect.poll(storedKeyCount).toEqual([1, 0]);
    await options.getByRole('button', { name: 'Remove profile' }).click();
    await expect(options.getByText('Profile removed.')).toBeVisible();
    await expect.poll(storedKeyCount).toEqual([0, 0]);
  } finally {
    await mock.close();
  }
});

test('shows URL, authentication and connectivity failures in options', async ({
  extension,
}) => {
  const { context, id } = extension;
  const mock = await startContractProvider((_, response) =>
    json(response, { error: { message: 'secret from upstream' } }, 401),
  );
  let closed = false;
  try {
    const options = context.pages()[0]!;
    await options.goto(`chrome-extension://${id}/options.html`);
    const denied = await options.evaluate(
      (baseUrl) =>
        chrome.runtime.sendMessage({
          version: 1,
          type: 'provider-probe',
          payload: {
            name: 'Mock',
            preset: 'custom',
            apiFormat: 'openai-compatible',
            baseUrl,
            model: 'manual-model',
            rememberKey: false,
          },
        }),
      mock.origin,
    );
    expect(denied).toMatchObject({
      payload: { ok: false, error: 'permission' },
    });
    expect(mock.requests).toHaveLength(0);
    await consentToHost(context, id, 'http://127.0.0.1/*');
    await options.getByLabel('Provider preset').selectOption('custom');
    await options.getByLabel('API base URL').fill('http://example.com/v1');
    await options.getByRole('button', { name: 'Save profile' }).click();
    await expect(options.getByLabel('API base URL')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(options.getByRole('alert')).toContainText('HTTPS');

    await options.getByLabel('API base URL').fill(mock.origin);
    await options.getByLabel('Model ID').fill('manual-model');
    await options.getByRole('button', { name: 'Test connection' }).click();
    await expect(options.getByRole('alert')).toHaveText(
      'Check the API key and its access to this provider.',
    );
    expect(mock.requests).toHaveLength(1);
    await mock.close();
    closed = true;
    await options.getByRole('button', { name: 'Test connection' }).click();
    await expect(options.getByRole('alert')).toContainText(
      'Could not reach the provider.',
    );
  } finally {
    if (!closed) await mock.close();
  }
});
