import { presets } from '../../src/providers/profiles';
import {
  chat,
  json,
  messagesReply,
  startContractProvider,
} from './contract-provider';
import type { ProviderSettings } from '../../src/settings/providers';
import { expect, test } from './support';
import { consentToHost } from './toolbar';

const key = 'mock-credential';

for (const scenario of [
  { preset: 'openai' },
  { preset: 'anthropic' },
  { preset: 'deepseek' },
  { preset: 'custom', format: 'openai-compatible' },
  { preset: 'custom', format: 'anthropic' },
] as const) {
  const { preset } = scenario;
  const format =
    ('format' in scenario ? scenario.format : undefined) ??
    presets[preset].apiFormat;
  test(`configures and probes ${preset} with ${format}`, async ({
    extension,
  }) => {
    const { context, id } = extension;
    const mock = await startContractProvider(({ body }, response) => {
      if (format === 'anthropic')
        return json(
          response,
          messagesReply(
            undefined,
            body?.model === 'refuse' ? 'refusal' : 'end_turn',
          ),
        );
      json(response, chat());
    });
    try {
      const options = context.pages()[0]!;
      await options.emulateMedia({ colorScheme: 'dark' });
      await options.goto(`chrome-extension://${id}/options.html`);
      await consentToHost(context, id, 'http://127.0.0.1/*');
      await expect(options.locator('.options')).toHaveCSS(
        'color',
        'rgb(234, 241, 236)',
      );
      await expect(
        options.getByLabel('Provider preset').locator('option'),
      ).toHaveText(['OpenAI', 'Anthropic', 'DeepSeek', 'Custom']);
      await options.getByLabel('Provider preset').selectOption(preset);
      await expect(options.getByLabel('API base URL')).toHaveValue(
        presets[preset].baseUrl,
      );
      await expect(options.getByLabel('Model ID')).toHaveValue(
        presets[preset].model,
      );

      if (preset === 'custom') {
        await expect(
          options.getByLabel('API format').locator('option'),
        ).toHaveText(['OpenAI-compatible', 'Anthropic']);
        await options.getByLabel('API format').selectOption(format);
      } else {
        await expect(options.getByLabel('API format')).toHaveCount(0);
        await options.getByLabel('API key', { exact: true }).fill(key);
      }
      await options.getByLabel('API base URL').fill(`${mock.origin}/proxy`);
      await options.getByLabel('Model ID').fill('fixture-model');
      await options.getByRole('button', { name: 'Save profile' }).click();
      await expect(options.getByText('Provider profile saved.')).toBeVisible();
      await options.getByRole('button', { name: 'Test connection' }).click();
      await expect(
        options.getByText(
          preset === 'custom'
            ? /Connected\. No API key was sent\./
            : /Connected\. Authentication accepted\./,
        ),
      ).toBeVisible();

      expect(mock.requests).toHaveLength(1);
      const request = mock.requests[0]!;
      expect(request.body?.model).toBe('fixture-model');
      if (format === 'anthropic') {
        expect(request.path).toBe('/proxy/v1/messages');
        expect(request.headers['x-api-key']).toBe(
          preset === 'custom' ? undefined : key,
        );
        expect(request.headers['anthropic-version']).toBe('2023-06-01');
        await options.getByLabel('Model ID').fill('refuse');
        await options.getByRole('button', { name: 'Test connection' }).click();
        await expect(options.getByRole('alert')).toContainText(
          'declined the test request',
        );
      } else {
        expect(request.path).toBe('/proxy/chat/completions');
        expect(request.headers.authorization).toBe(
          preset === 'custom' ? undefined : `Bearer ${key}`,
        );
      }
    } finally {
      await mock.close();
    }
  });
}

test('migrates retired profiles without losing the active model, key or consent', async ({
  extension,
}) => {
  const { context, id } = extension;
  const mock = await startContractProvider((_, response) =>
    json(response, chat()),
  );
  try {
    const options = context.pages()[0]!;
    await options.goto(`chrome-extension://${id}/options.html`);
    await consentToHost(context, id, 'http://127.0.0.1/*');
    await options.evaluate(
      async ({ baseUrl, key }) => {
        const profileId = crypto.randomUUID();
        const preset = 'retired-preset';
        await chrome.storage.local.set({
          providerSettings: {
            profiles: [
              {
                id: profileId,
                name: 'Saved provider',
                preset,
                baseUrl,
                model: 'saved-model',
                rememberKey: true,
                format: 'json',
              },
            ],
            activeId: profileId,
            consent: [{ origin: 'https://draft.example', profileId, baseUrl }],
          },
          [`providerKey:${profileId}`]: { preset, baseUrl, value: key },
        });
      },
      { baseUrl: `${mock.origin}/v1`, key },
    );
    await options.reload();

    await expect(options.getByLabel('Provider preset')).toHaveValue('custom');
    await expect(options.getByLabel('API format')).toHaveValue(
      'openai-compatible',
    );
    await expect(options.getByLabel('Model ID')).toHaveValue('saved-model');
    const apiKey = options.getByLabel('API key (optional)');
    await expect(apiKey).toHaveValue('');
    await expect(apiKey).toHaveAttribute('placeholder', /Saved key/);
    await options.getByRole('button', { name: 'Test connection' }).click();
    await expect(
      options.getByText(/Connected\. Authentication accepted\./),
    ).toBeVisible();
    expect(mock.requests[0]?.headers.authorization).toBe(`Bearer ${key}`);
    await options.getByRole('button', { name: 'Save profile' }).click();
    await expect(options.getByText('Provider profile saved.')).toBeVisible();

    const stored = () =>
      options.evaluate(
        async () =>
          (await chrome.storage.local.get('providerSettings'))
            .providerSettings as ProviderSettings,
      );
    let settings = await stored();
    expect(settings).toMatchObject({
      profiles: [
        {
          preset: 'custom',
          apiFormat: 'openai-compatible',
          model: 'saved-model',
        },
      ],
      consent: [
        { origin: 'https://draft.example', profileId: settings.activeId },
      ],
    });
    await options.getByLabel('API format').selectOption('anthropic');
    await expect(apiKey).not.toHaveAttribute('placeholder', /Saved key/);
    await options.getByRole('button', { name: 'Save profile' }).click();
    await expect(options.getByText('Provider profile saved.')).toBeVisible();
    settings = await stored();
    expect(settings.consent).toEqual([]);
    expect(settings.profiles[0]?.apiFormat).toBe('anthropic');
  } finally {
    await mock.close();
  }
});
