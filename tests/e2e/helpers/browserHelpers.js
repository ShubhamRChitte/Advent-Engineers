const { expect } = require('@playwright/test');

const API_BASE = 'http://localhost:5099/api';
const TEST_PASS = 'TestPassword@123';

function attachDiagnostics(page) {
  const pageErrors = [];
  const serverErrors = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    const url = res.url();
    if (url.includes(':5003') || url.includes('onrender.com')) {
      serverErrors.push(`FORBIDDEN API TARGET HIT: ${url}`);
    }
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.request().method()} ${url}`);
    }
  });

  return {
    assertClean() {
      expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(serverErrors, `Server 5xx or non-isolated requests: ${serverErrors.join(' | ')}`).toEqual([]);
    },
  };
}

async function loginViaUI(page, employeeId, password = TEST_PASS) {
  await page.context().clearCookies();
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.context().clearCookies();
  await page.goto('/');

  const idInput = page.locator('input[type="text"], input[name*="employee" i], input[placeholder*="employee" i], input[placeholder*="id" i]').first();
  const pwInput = page.locator('input[type="password"]').first();
  await expect(idInput).toBeVisible();
  await idInput.fill(employeeId);
  await pwInput.fill(password);

  const loginBtn = page.locator('button[type="submit"]').first();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.status() === 200),
    loginBtn.click(),
  ]);

  await page.waitForTimeout(400);
}

module.exports = {
  API_BASE,
  TEST_PASS,
  attachDiagnostics,
  loginViaUI,
};
