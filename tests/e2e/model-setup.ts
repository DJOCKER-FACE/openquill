import type { BrowserContext, Page } from '@playwright/test';
import { expect } from './support';
import { consentToHost, useToolbar } from './toolbar';

export async function configureModel(
  context: BrowserContext,
  page: Page,
  id: string,
  origin: string,
) {
  await consentToHost(context, id, 'http://127.0.0.1/*');
  await useToolbar(context, page, id, async (toolbar) => {
    await toolbar.click('Enable on this site');
    await expect(page.locator('[data-openquill-host]')).toHaveCount(1);
  });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.getByLabel('Provider preset').selectOption('custom');
  await options.getByLabel('API base URL').fill(`${origin}/v1`);
  await options.getByLabel('Model ID').fill('loopback-fixture');
  await options.getByRole('button', { name: 'Save profile' }).click();
  await expect(options.getByText('Provider profile saved.')).toBeVisible();
  // Most specs need the model to see every paragraph, not just the uncertain ones.
  await options.getByRole('radio', { name: /On everything I write/ }).check();
  await page.bringToFront();
  return options;
}
