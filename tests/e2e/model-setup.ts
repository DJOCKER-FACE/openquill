import type { BrowserContext, Page } from '@playwright/test';
import { expect } from './support';

export async function configureModel(
  context: BrowserContext,
  page: Page,
  id: string,
  origin: string,
) {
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
