const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 60000,
  expect: {
    timeout: 15000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL: 'http://localhost:3100',
    channel: 'chrome',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node tests/e2e/start-isolated-backend.js',
      url: 'http://localhost:5099/api/protection-limits',
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command: 'node tests/e2e/start-isolated-frontend.js',
      url: 'http://localhost:3100',
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
