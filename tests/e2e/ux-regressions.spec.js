const { test, expect } = require('@playwright/test');
const { api, loginViaUI, adminPage, TEST_PASS } = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');

test('desktop dashboard shortcuts and mobile nested navigation work without changing cards', async ({ page }) => {
  await loginViaUI(page, 'ENT001');
  await page.getByRole('button', { name: /Add New Order/ }).click();
  await expect(page.getByRole('heading', { name: 'Order Form - Transformer Details' })).toBeVisible();
  await page.locator('nav').getByRole('button', { name: 'Dashboard', exact: true }).click();
  await page.getByRole('button', { name: /Manage Vendors/ }).click();
  await expect(page.getByRole('heading', { name: 'Core Vendor Management' })).toBeVisible();
  await expect(page.locator('nav').getByRole('button', { name: 'Employees', exact: true })).toHaveCount(0);
  await loginViaUI(page, 'ADM001');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
  await page.getByRole('button', { name: 'Orders & Stock', exact: true }).click();
  await expect(page.locator('.responsive-sidebar')).toHaveClass(/is-open/);
  await page.getByRole('button', { name: 'View Orders', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Orders List', exact: true })).toBeVisible();
  await expect(page.locator('.responsive-sidebar')).toHaveClass(/is-closed/);
});

test('deleting an order removes its card immediately and CT delay failures offer Retry', async ({ page }) => {
  await loginViaUI(page, 'ADM001');
  const created = await api(page.request, 'post', '/create-order', f.buildCTOrderPayload({ quantity: 1, clientName: 'UX disposable deletion' }));
  await adminPage(page, 'Orders & Stock', 'View Orders', 'Orders List');
  await page.getByPlaceholder('Search by Order ID, Client Name, or Transformer').fill(created.jobId);
  await expect(page.getByText(created.jobId, { exact: true })).toBeVisible();
  page.once('dialog', d => d.accept());
  const card = page.locator('main [id^="order-"]').filter({ hasText: created.jobId });
  await card.locator('button:has(svg.lucide-trash2)').click();
  await expect(page.getByText(created.jobId, { exact: true })).toHaveCount(0);
  await page.route('**/ct-timer/dashboard*', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }));
  await adminPage(page, 'Reports & Tracking', 'Delay Tracker', 'CT Delay Tracker');
  await expect(page.getByRole('alert')).toContainText('Unable to load CT delay records');
  await expect(page.getByText('No CT timer records found for the selected filters.')).toHaveCount(0);
  await page.unroute('**/ct-timer/dashboard*');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const type of ['Metering', 'Protection', 'PS']) {
  test(type + ' batch autosaves drafts, survives failed saves, and releases stock only on approval', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await loginViaUI(page, 'COR001');
    await page.locator('nav').getByRole('button', { name: 'Ready Stock', exact: true }).click();
    await page.getByRole('button', { name: 'New Pre-Test Batch', exact: true }).click();
    await page.getByRole('combobox').nth(0).click();
    await page.getByRole('option', { name: 'ABC Electricals', exact: true }).click();
    await page.getByPlaceholder('10', { exact: true }).fill('1');
    if (type !== 'Metering') {
      await page.getByRole('combobox').nth(1).click();
      await page.getByRole('option', { name: type === 'PS' ? 'PS Class' : type, exact: true }).click();
    }
    const creation = page.waitForResponse(r => r.url().endsWith('/pre-test-batches/create') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Start Testing', exact: true }).click();
    const batch = await (await creation).json();
    await page.getByRole('button', { name: 'Save Configuration', exact: true }).click();
    const fields = page.getByPlaceholder('9.5', { exact: true });
    await expect(fields.first()).toBeVisible();
    const blocked = route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"Simulated offline save"}' });
    await page.route('**/pre-test-batches/*/save-reading', blocked);
    for (const field of await fields.all()) await field.fill('1');
    await expect(page.getByRole('button', { name: 'Retry save', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).first().click();
    await expect(fields.first()).toHaveValue('1');
    await expect(page.getByRole('button', { name: 'Save All', exact: true })).toBeVisible();
    await page.unroute('**/pre-test-batches/*/save-reading', blocked);
    await page.getByRole('button', { name: 'Retry save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved(?: at|$)/ }).first()).toBeVisible();
    const saved = await api(page.request, 'get', '/pre-test-batches/' + batch.batchId);
    const coreId = saved.readings.find(row => row.result === 'P').internalCoreNo;
    expect(saved.status).not.toBe('COMPLETED');
    const beforeApproval = await api(page.request, 'get', '/ready-transformers/available?coreType=' + type);
    expect(beforeApproval.some(core => core.coreId === coreId)).toBe(false);
    const header = page.locator('.core-testing-header');
    await header.getByRole('button', {name:'Actions', exact:true}).click();
    const actions = page.getByRole('menu', {name:'Actions', exact:true});
    await expect(actions.getByRole('menuitem', {name:'Print Report', exact:true})).toHaveCount(0);
    await expect(actions.getByRole('menuitem', {name:'Print Labels (1)', exact:true})).toBeEnabled();
    await actions.getByRole('menuitem', {name:'Edit configuration', exact:true}).click();
    await page.getByRole('button', {name:'Save Configuration', exact:true}).click();
    await expect(fields.first()).toHaveValue('1');
    for (const width of [1440, 390]) {
      await page.setViewportSize({width, height:900});
      await header.scrollIntoViewIfNeeded();
      const bounds = await header.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      await expect(header.getByRole('button', {name:'Approve Batch', exact:true})).toBeVisible();
      await expect(header.getByRole('button', {name:'Save All', exact:true})).toBeVisible();
      await expect(header.getByRole('button', {name:'Print Report', exact:true})).toBeVisible();
      const main = page.locator('main'), backToTop = page.getByRole('button', {name:'Back to top', exact:true});
      await main.evaluate(element => element.scrollTo({top:0, behavior:'instant'}));
      await expect(backToTop).toHaveCount(0);
      await main.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await expect(backToTop).toBeVisible();
      const overlay = await backToTop.boundingBox();
      expect(overlay.x + overlay.width).toBeLessThanOrEqual(width);
      expect(overlay.y + overlay.height).toBeLessThanOrEqual(900);
      await backToTop.click();
      await expect.poll(() => main.evaluate(element => element.scrollTop)).toBeLessThan(2);
      await expect(backToTop).toHaveCount(0);
      await expect(fields.first()).toHaveValue('1');
      if(type === 'Metering') await page.screenshot({path:'reports/ui-audit-2026-12-18/completion/batch-header-' + width + '.png'});
    }
    await page.getByRole('button', { name: 'Save All', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Approve Batch', exact: true })).toBeEnabled();
    const approved = page.waitForResponse(r => r.url().endsWith('/pre-test-batches/' + batch.batchId + '/approve'));
    await page.getByRole('button', { name: 'Approve Batch', exact: true }).click();
    expect((await approved).ok()).toBeTruthy();
    const afterApproval = await api(page.request, 'get', '/ready-transformers/available?coreType=' + type);
    expect(afterApproval.some(core => core.coreId === coreId)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('failed CT report draft saves keep readings open for all core types', async ({ page, request }) => {
  const login = employeeId => api(request, 'post', '/auth/login', { employeeId, password: TEST_PASS });
  await login('ADM001');
  const made = await api(request, 'post', '/create-order', f.buildCTOrderPayload({ quantity: 1, bypassApproval: true, clientName: 'UX failed-save regression' }));
  const order = (await api(request, 'get', '/allorders')).find(o => o.jobId === made.jobId);
  await login('COR001');
  await api(request, 'post', '/metering-tests', f.buildCoreMeteringPayload({ orderId: order._id, internalCoreIds: ['UX-SAVE-M'] }));
  for (const [coreType, id] of [['Protection', 'UX-SAVE-P'], ['PS', 'UX-SAVE-PS']]) {
    await api(request, 'post', '/protection-tests', f.buildCoreProtectionPayload({ orderId: order._id, coreType, internalCoreIds: [id] }));
  }
  await api(request, 'put', '/core-tests/approve/' + order._id);
  await loginViaUI(page, 'SEC001');
  await page.getByRole('button', { name: 'Testing', exact: true }).click();
  await page.getByPlaceholder('Search by Job ID or Transformer ID...').fill(order.jobId);
  await page.locator('main').getByRole('button', { name: 'Start / Continue', exact: true }).click();
  for (const [index, type] of ['metering', 'ps', 'protection'].entries()) {
    await page.getByRole('button', { name: 'Start / Continue Testing', exact: true }).nth(index).click();
    const field = page.locator('main input.input-field').first();
    await field.fill('0.1');
    await expect(page.getByRole('button', {name: 'Back to Testing', exact: true})).toHaveCount(1);
    for (const width of [1440, 390]) {
      await page.setViewportSize({width, height:844});
      await page.locator('main').evaluate(main => { main.scrollTop = 500; });
      const gap = () => page.locator('.test-report-toolbar').evaluate(toolbar => {
        const header = document.querySelector('.app-responsive-header').getBoundingClientRect();
        return Math.abs(toolbar.getBoundingClientRect().top - header.bottom);
      });
      await expect.poll(gap).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({width: 390, height: 844});
    const toolbar = await page.locator('.test-report-toolbar').boundingBox();
    expect(toolbar.x).toBeGreaterThanOrEqual(0);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(391);
    const pattern = '**/transformer-secondary-' + type + '-tests';
    await page.route(pattern, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"Simulated save failure"}' }));
    await page.getByRole('button', { name: 'Back to Testing', exact: true }).first().click();
    await expect(field).toHaveValue('0.1');
    await expect(page.getByRole('button', { name: 'Save Draft', exact: true })).toBeVisible();
    await page.unroute(pattern);
    await page.getByRole('button', { name: 'Back to Testing', exact: true }).first().click();
    await expect(page.getByRole('heading', { name: 'Core Testing Progress', exact: true })).toBeVisible();
  }
});
