import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  // Native extension popups and model pickers compete for browser focus.
  workers: 1,
  reporter: 'list',
});
