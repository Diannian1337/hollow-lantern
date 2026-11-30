// Playwright config for the Electron end-to-end test (npm run test:e2e).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
});
