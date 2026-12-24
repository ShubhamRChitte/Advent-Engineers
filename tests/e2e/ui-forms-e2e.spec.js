const { test, expect } = require('@playwright/test');
const { attachDiagnostics, loginViaUI, adminPage, api } = require('./helpers/browserHelpers');

for (const type of ['CT', 'PT']) {
  test(`${type} order is entered, assigned, saved and approved through the UI`, async ({ page }) => {
    const diagnostics = attachDiagnostics(page);
    await loginViaUI(page, 'ENT001');
    await page.locator('nav').getByRole('button', { name: 'Add Order', exact: true }).click();
    const submit = page.getByRole('button', { name: /Submit for Approval|Continue to Assign Testing/ });
    await submit.click();
    await expect(page.getByText('Client Name is required', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assign Testing - Worker Assignment' })).toHaveCount(0);
    const select = label => page.getByText(label, { exact: true }).locator('..').locator('select').first();
    await select('Type *').selectOption(type);
    await select('IS Standard *').selectOption('16227');
    await select('Indoor/Outdoor').selectOption('Indoor');
    await select('Insulation Type').selectOption('Epoxy');
    await select('Nominal System Voltage *').selectOption('11');
    await page.getByPlaceholder('Enter client name').fill(`UI ${type} Release Customer`);
    await page.getByPlaceholder('Enter contact number').fill('9876543210');
    if (type === 'CT') {
      await page.getByPlaceholder('Number of cores', {exact: true}).fill('3');
      await select('Core 2 Type *').selectOption('ps');
      await select('Core 3 Type *').selectOption('protection');
    }
    await page.getByRole('combobox', {name: 'Core 1 accuracy class', exact: true}).selectOption('0.5');
    if (type === 'CT') {
      await select('Primary Current *').selectOption('200');
      for (let core = 0; core < 3; core++) {
        await page.getByText('Select Vendors', { exact: true }).first().click();
        await page.getByRole('checkbox', {name: /ABC Electricals/}).check();
        await page.getByRole('button', { name: 'Close', exact: true }).click();
      }
    } else {
      await select('Rated Primary Voltage *').selectOption({ index: 1 });
      await select('Rated Secondary Voltage *').selectOption({ index: 1 });
    }
    await page.getByPlaceholder('e.g., 15 VA').fill('15');
    if (type === 'CT') {
      await submit.click();
      await expect(page.getByText('Select the accuracy class for Core 2.', {exact: true})).toBeVisible();
      await expect(page.getByText('Select the accuracy class for Core 3.', {exact: true})).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Assign Testing - Worker Assignment' })).toHaveCount(0);
      await page.getByRole('combobox', {name: 'Core 2 accuracy class', exact: true}).selectOption('0.2s');
      await page.getByRole('combobox', {name: 'Core 3 accuracy class', exact: true}).selectOption('5P');
    }
    await submit.click();
    await expect(page.getByRole('heading', { name: 'Assign Testing - Worker Assignment', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to Order Form', exact: true }).click();
    await expect(page.getByPlaceholder('Enter client name')).toHaveValue('UI ' + type + ' Release Customer');
    await expect(page.getByPlaceholder('e.g., 15 VA')).toHaveValue('15');
    await submit.click();
    const workers = type === 'CT' ? ['Core Tester One', 'Secondary Tester One', 'Primary Tester One', 'Final Tester One'] : ['PT Pretester One', 'PT Tester One'];
    for (const [index, worker] of workers.entries()) {
      await page.getByRole('heading', { name: worker, exact: true }).click();
      await page.getByPlaceholder('0', { exact: true }).fill('1');
      if (index === 0) {
        await page.getByRole('button', { name: 'Back to Order Form', exact: true }).click();
        await submit.click();
        await expect(page.getByPlaceholder('0', { exact: true })).toHaveValue('1');
      }
      if (index < workers.length - 1) {
        await page.getByRole('button', { name: 'Next Test', exact: true }).click();
      }
    }
    await page.getByRole('button', { name: 'Complete Assignment', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Order Summary', exact: true })).toBeVisible();
    await expect(page.getByText('Tests Assigned', { exact: true }).locator('..')).toContainText(workers.length + '/' + workers.length);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Order Summary', exact: true })).toBeVisible();
    await expect(page.getByText('Tests Assigned', { exact: true }).locator('..')).toContainText(workers.length + '/' + workers.length);
    const savedResponse = page.waitForResponse(r => r.url().endsWith('/api/create-order') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save Order', exact: true }).click();
    const response = await savedResponse;
    expect(response.status(), await response.text()).toBe(201);
    const created = await response.json();
    const orders = await api(page.request, 'get', '/allorders');
    const order = orders.find(o => o.jobId === created.jobId);
    expect(order.transformerType).toBe(type);
    expect(order.isApproved).toBe(false);
    expect(order.assignments).toHaveLength(workers.length);
    expect(order.coreDetails[0].accuracyClass).toBe('0.5');
    if (type === 'CT') expect(order.coreDetails.map(core => core.accuracyClass)).toEqual(['0.5', '0.2s', '5P']);
    await loginViaUI(page, 'ADM001');
    await adminPage(page, 'Orders & Stock', 'View Orders', 'Orders List');
    await page.getByPlaceholder('Search by Order ID, Client Name, or Transformer').fill(order.jobId);
    const orderCard = page.locator('main [id^="order-"]').filter({ hasText: order.jobId });
    const approvedResponse = page.waitForResponse(r => r.url().endsWith(`/orders/${order._id}/approve`));
    await orderCard.getByRole('button', { name: 'Approve', exact: true }).click();
    expect((await approvedResponse).status()).toBe(200);
    await expect(orderCard.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Orders List', exact: true })).toBeVisible();
    const persisted = (await api(page.request, 'get', `/orders/${order._id}`)).data;
    expect(persisted.isApproved).toBe(true);
    expect((await api(page.request, 'get', `/orders/${order._id}/transformers`))).toHaveLength(1);
    diagnostics.assertClean();
  });
}
