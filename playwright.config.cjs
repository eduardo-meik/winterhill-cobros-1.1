const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './e2e/playwright',
  testMatch: '**/*.spec.cjs',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'https://gestion.colegiowinterhill.cl',
    viewport: { width: 1440, height: 1100 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
