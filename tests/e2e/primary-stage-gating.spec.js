const {test, expect} = require('@playwright/test');
const {api, loginViaUI, API_BASE, TEST_PASS} = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');

test('Primary waits for Secondary approval, rejects stale queue entries, and exposes only released units', async ({page, request}) => {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const made = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity: 5, bypassApproval: true, noOfCores: 1, coreDetails: [{coreType: 'Metering', accuracyClass: '0.5', vendorNo: '1', secondaryCurrent: '1'}], clientName: 'Primary stage boundary fixture'}));
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === made.jobId);
  const units = (await api(request, 'get', '/orders/' + order._id + '/transformers')).sort((a, b) => a.uniqueId.localeCompare(b.uniqueId));
  const coreIds = units.map((_, index) => 'PRIMARY-GATE-M-' + (index + 1));
  await api(request, 'post', '/auth/login', {employeeId: 'COR001', password: TEST_PASS});
  await api(request, 'post', '/metering-tests', f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: coreIds}));
  await api(request, 'put', '/core-tests/approve/' + order._id);

  await loginViaUI(page, 'PRI001');
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  await expect(page.getByText('No assigned primary orders found.', {exact: true})).toBeVisible();
  await expect(page.getByRole('row').filter({hasText: order.jobId})).toHaveCount(0);

  // Simulate an order cached by the earlier, permissive queue implementation.
  const pattern = '**/api/assigneed_orders?*';
  await page.route(pattern, route => {
    if (new URL(route.request().url()).searchParams.get('stage') !== 'primary') return route.continue();
    return route.fulfill({contentType: 'application/json', body: JSON.stringify([{...order, status: 'assigned', assignedUnitIds: units.map(unit => unit.uniqueId)}])});
  });
  await page.reload();
  await page.getByRole('row').filter({hasText: order.jobId}).getByRole('button', {name: 'Start Testing', exact: true}).click();
  await expect(page.getByText('No transformers are currently ready for Primary Testing.', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Start Test', exact: true})).toHaveCount(0);
  await page.getByRole('button', {name: 'Back to Orders', exact: true}).click();
  await page.unroute(pattern);

  await api(request, 'post', '/auth/login', {employeeId: 'SEC001', password: TEST_PASS});
  await api(request, 'post', '/transformer-secondary-metering-tests', {uniqueId: units[0].uniqueId, orderId: order._id, coreId: coreIds[0], tester: 'Secondary Tester One', status: 'Pass', metering_results: f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']})});
  await api(request, 'put', '/transformers/' + units[0].uniqueId + '/approve-stage', {stage: 'secondary'});
  expect((await api(request, 'get', '/orders/' + order._id + '/transformers')).filter(unit => unit.currentStage === 'secondary')).toHaveLength(4);
  await page.reload();
  const row = page.getByRole('row').filter({hasText: order.jobId});
  await expect(row.getByRole('cell').nth(2)).toHaveText('5 / 5');
  await row.getByRole('button', {name: 'Start Testing', exact: true}).click();
  const ready = page.getByRole('row').filter({hasText: units[0].uniqueId});
  await expect(ready.getByRole('button', {name: 'Start Test', exact: true})).toBeEnabled();
  for (const unit of units.slice(1)) await expect(page.getByRole('row').filter({hasText: unit.uniqueId})).toHaveCount(0);
  const blocked = await page.request.post(API_BASE + '/transformer-primary-metering-tests', {data: {uniqueId: units[1].uniqueId, coreId: coreIds[1], tester: 'Primary Tester One', metering_results: f.buildMeteringResultBlocks({ratios: ['200/1']})}});
  expect(blocked.status()).toBe(409);
  await ready.getByRole('button', {name: 'Start Test', exact: true}).click();
  await expect(page).toHaveURL(/test-step=report/);
});
