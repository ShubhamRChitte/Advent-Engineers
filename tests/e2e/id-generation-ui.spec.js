const { test, expect } = require('@playwright/test');
const { attachDiagnostics, loginViaUI, adminPage } = require('./helpers/browserHelpers');

test('ID editor preserves edits, order references and saved patterns across categories at desktop and mobile sizes', async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Database & Admin', 'System Configurations', 'System Configurations');
  await page.getByRole('tab', { name: 'ID Generation', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Order IDs pattern editor', exact: true });
  await expect(editor).toBeVisible();
  await editor.getByLabel('Text / prefix', { exact: true }).fill('JOB-');
  await editor.getByLabel('CT counter', { exact: true }).fill('41');
  await expect(editor.getByLabel('Sample next ID', { exact: true })).toHaveText(/JOB-\d{4}-042/);
  await page.getByRole('group', { name: 'Add pattern part' }).getByRole('button', { name: 'Month', exact: true }).click();
  await expect(editor.getByRole('listitem')).toHaveCount(5);
  await editor.getByRole('button', { name: 'Move part 5 earlier', exact: true }).click();
  await expect(editor.getByRole('listitem').nth(3)).toContainText('Month');
  await editor.getByRole('button', { name: 'Remove part 4', exact: true }).click();
  await expect(editor.getByRole('listitem')).toHaveCount(4);
  await page.getByRole('button', { name: 'Transformer IDs', exact: true }).click();
  await page.getByRole('button', { name: 'Order ID parts', exact: true }).click();
  await page.getByRole('checkbox', { name: /Text \(JOB-/ }).uncheck();
  await page.getByRole('checkbox', { name: 'Restart counter for each order', exact: true }).check();
  await expect(page.getByText('Counter restarts at 001 for each order.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pre-Test Core IDs', exact: true }).click();
  await page.getByLabel('PS', { exact: true }).fill('PS');
  await page.getByRole('button', { name: 'Order IDs', exact: true }).click();
  await expect(editor.getByLabel('CT counter', { exact: true })).toHaveValue('41');
  const saved = page.waitForResponse(r => r.url().includes('/database-admin/id-settings') && r.request().method() === 'PUT' && r.ok());
  await page.getByRole('button', { name: 'Save ID settings', exact: true }).click();
  await saved;
  await page.getByRole('tab', { name: 'Delay Timers', exact: true }).click();
  await page.getByRole('tab', { name: 'ID Generation', exact: true }).click();
  await expect(editor.getByLabel('Text / prefix', { exact: true })).toHaveValue('JOB-');
  await expect(editor.getByLabel('CT counter', { exact: true })).toHaveValue('41');
  await page.screenshot({ path: 'reports/id-generation-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(editor).toBeVisible();
  const overflow = await page.locator('.id-generation-page').evaluate(el => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  for (const label of ['Order IDs', 'Transformer IDs', 'Pre-Test Batch IDs', 'Pre-Test Core IDs']) {
    const button = page.getByRole('button', { name: label, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: label + ' pattern editor', exact: true })).toBeVisible();
  }
  await page.screenshot({ path: 'reports/id-generation-mobile.png', fullPage: true });
  diagnostics.assertClean();
});
