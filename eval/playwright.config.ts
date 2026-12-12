import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.bench.ts',
  timeout: 30 * 60_000,
  workers: 1,
  reporter: 'list',
});
