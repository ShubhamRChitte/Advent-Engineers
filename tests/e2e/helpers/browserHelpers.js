const { expect } = require('@playwright/test');
const API_BASE = 'http://localhost:5099/api';
const TEST_PASS = 'TestPassword@123';

function attachDiagnostics(page) {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', response => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  page.route('**/api/**', route => {
    if (new URL(route.request().url()).origin !== new URL(API_BASE).origin) {
      errors.push(`Non-isolated API target: ${route.request().url()}`);
      return route.abort();
    }
    return route.continue();
  });
  return { assertClean: (expectedErrors = []) => {
    const unexpected = errors.filter(error => !expectedErrors.includes(error));
    expect(unexpected, unexpected.join('\n')).toEqual([]);
  } };
}

async function api(request, method, path, data) {
  const response = await request[method](`${API_BASE}${path}`, data === undefined ? {} : { data });
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return response.json();
}

async function loginViaUI(page, employeeId, password = TEST_PASS) {
  await page.goto('/');
  const sessionButton = page.getByRole('button', { name: /^(Login|Log out|Logout)$/ }).first();
  await expect(sessionButton).toBeVisible();
  if ((await sessionButton.innerText()).toLowerCase() !== 'login') {
    await sessionButton.click();
    await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeVisible();
  }
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.context().clearCookies();
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Employee ID', exact: true }).fill(employeeId);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(password);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await expect(page.getByRole('button', { name: /log ?out/i })).toBeVisible();
}

async function adminPage(page, group, label, heading) {
  const item = page.getByRole('button', { name: label, exact: true });
  if (!(await item.isVisible())) await page.getByRole('button', { name: group, exact: true }).click();
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
}

module.exports = { API_BASE, TEST_PASS, attachDiagnostics, loginViaUI, api, adminPage };
