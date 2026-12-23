const { test, expect } = require('@playwright/test');
const { api, loginViaUI, adminPage, attachDiagnostics, TEST_PASS } = require('./helpers/browserHelpers');
const { buildCTOrderPayload, buildCoreMeteringPayload } = require('../../Backend/tests/helpers/pipelineFactories');

const topButton = page => page.getByRole('button', { name: 'Back to top', exact: true });

async function scrollDown(main) {
  await main.evaluate(element => element.scrollTo({ top: element.scrollHeight, behavior: 'instant' }));
  await expect.poll(() => main.evaluate(element => element.scrollTop)).toBeGreaterThan(200);
}

async function returnToTop(page, main) {
  const button = topButton(page);
  await expect(button).toHaveCount(1);
  await expect(button).toBeVisible();
  await button.click();
  await expect.poll(() => main.evaluate(element => element.scrollTop)).toBeLessThan(2);
  await expect(button).toHaveCount(0);
}

test('back-to-top works on long employee lists, hides on short results and stays clear of dialogs', async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Database & Admin', 'Employees', 'Employee Management');
  const main = page.locator('main');
  const button = topButton(page);
  await expect(page.locator('tbody')).toContainText('ADM001');
  await expect(button).toHaveCount(0);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await scrollDown(main);
    await expect(button).toBeVisible();
    const bounds = await button.boundingBox();
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
    await page.screenshot({ path: 'reports/back-to-top/employees-' + width + '.png' });
    await returnToTop(page, main);
  }

  await scrollDown(main);
  await page.locator('tbody tr').last().getByRole('button', { name: /^Edit / }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('button.app-back-to-top')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await scrollDown(main);
  await returnToTop(page, main);
  await page.getByLabel('Search employees', { exact: true }).fill('ADM001');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(button).toHaveCount(0);
  diagnostics.assertClean();
});

test('back-to-top preserves an entry form draft and respects reduced motion and printing', async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loginViaUI(page, 'ENT001');
  await page.locator('nav').getByRole('button', { name: 'Add Order', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Order Form - Transformer Details', exact: true })).toBeVisible();
  const client = page.getByPlaceholder('Enter client name');
  await client.fill('Retained back-to-top draft');
  const main = page.locator('main');
  await scrollDown(main);
  await expect(topButton(page)).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('button.app-back-to-top')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await scrollDown(main);
  await returnToTop(page, main);
  await expect(client).toHaveValue('Retained back-to-top draft');
  diagnostics.assertClean();
});

test('back-to-top handles standalone document reports and the separate report scroll area', async ({ page, request }) => {
  const diagnostics = attachDiagnostics(page);
  await api(request, 'post', '/auth/login', { employeeId: 'ADM001', password: TEST_PASS });
  const made = await api(request, 'post', '/create-order', buildCTOrderPayload({ quantity: 1, bypassApproval: true, noOfCores: 1, coreDetails: [{ coreType: 'Metering', accuracyClass: '0.5', vendorNo: '1', secondaryCurrent: '1' }], clientName: 'Back-to-top report check' }));
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === made.jobId);
  const unit = (await api(request, 'get', '/orders/' + order._id + '/transformers'))[0];
  await api(request, 'post', '/auth/login', { employeeId: 'COR001', password: TEST_PASS });
  await api(request, 'post', '/metering-tests', buildCoreMeteringPayload({ orderId: order._id, internalCoreIds: ['BTT-METER'] }));
  await api(request, 'put', '/core-tests/approve/' + order._id);
  expect((await api(request, 'get', '/core-tests/report/' + made.jobId)).reportData).toHaveLength(1);
  await loginViaUI(page, 'COR001');
  await page.goto('/report/' + made.jobId);
  await expect(page.getByRole('heading', { name: 'Detailed Reports: ' + made.jobId, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toBeVisible();
  await expect(page.locator('main')).toHaveCount(0);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(topButton(page)).toBeVisible();
  await topButton(page).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(2);
  await expect(topButton(page)).toHaveCount(0);

  await page.goto('/admin/report/' + unit.uniqueId + '?type=core');
  await expect(page.getByRole('heading', { name: 'Detailed Reports: ' + made.jobId, exact: true })).toBeVisible();
  await expect(page.locator('#printable-report')).not.toBeEmpty();
  await scrollDown(page.locator('main'));
  await returnToTop(page, page.locator('main'));
  diagnostics.assertClean();
});
