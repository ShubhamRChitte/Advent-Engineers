const {test, expect} = require('@playwright/test');
const {api, loginViaUI, adminPage, TEST_PASS} = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');

async function make(request, quantity = 1, approved = true) {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const made = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity, bypassApproval: approved}));
  const order = (await api(request, 'get', '/allorders')).find(order => order.jobId === made.jobId);
  const units = await api(request, 'get', '/orders/' + order._id + '/transformers');
  return {order, units};
}

test('Clear used history removes Used entries while keeping a reserved core and its pending order', async ({page, request}) => {
  const {order} = await make(request, 1, false);
  const used = await api(request, 'post', '/ready-transformers/add', {coreId: 'CLEAR-USED', coreType: 'PS', testResults: {value: 0, vendorCoreNo: 'Vendor', result: 'P'}});
  const reserved = await api(request, 'post', '/ready-transformers/add', {coreId: 'KEEP-RESERVED', coreType: 'PS', testResults: {value: 1, vendorCoreNo: 'Vendor', result: 'P'}});
  await api(request, 'post', '/ready-transformers/reserve/' + used._id);
  await api(request, 'post', '/ready-transformers/use/' + used._id, {orderId: order._id});
  await api(request, 'post', '/ready-transformers/assign-to-order', {orderId: order._id, coreType: 'PS', coreIds: [reserved.coreId]});
  const before = (await api(request, 'get', '/ready-transformers/assigned-to-order/' + order._id)).cores.find(core => core.coreId === reserved.coreId);
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Orders & Stock', 'Ready Stock', 'Ready Stock Management');
  await page.getByRole('button', {name: /^History \(/}).click();
  await expect(page.getByRole('row').filter({hasText: used.coreId})).toBeVisible();
  await expect(page.getByRole('row').filter({hasText: reserved.coreId})).toBeVisible();
  await page.getByRole('button', {name: 'Clear used history', exact: true}).click();
  await expect(page.getByRole('row').filter({hasText: used.coreId})).toHaveCount(0);
  await expect(page.getByRole('row').filter({hasText: reserved.coreId})).toBeVisible();
  await expect(page.getByRole('button', {name: 'History (1)', exact: true})).toBeVisible();
  expect((await api(request, 'get', '/ready-transformers/assigned-to-order/' + order._id)).cores.find(core => core.coreId === reserved.coreId)).toEqual(before);
  expect((await api(request, 'get', '/orders/' + order._id)).data.isApproved).toBe(false);
});

test('reused and returned cores disappear from the Failed Cores rows and sidebar count', async ({page, request}) => {
  const {order} = await make(request);
  const ids = ['REMOVE-REUSED', 'REMOVE-RETURNED'];
  await api(request, 'post', '/metering-tests', f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: ids}));
  const records = [];
  for (const id of ids) records.push((await api(request, 'post', '/failed-cores', {orderId: order._id, internalCoreNo: id, failureReason: 'Inventory queue check', failureStage: 'SECONDARY_TEST'})).data);
  await loginViaUI(page, 'ADM001');
  await page.getByRole('button', {name: 'Failures & Alerts', exact: true}).click();
  await page.locator('nav').getByRole('button', {name: /^Failed Cores/}).click();
  const sidebar = page.locator('nav').getByRole('button', {name: /^Failed Cores/});
  await expect(sidebar).toContainText('2');
  const reused = page.getByRole('row').filter({hasText: ids[0]});
  page.once('dialog', dialog => dialog.accept());
  await reused.getByRole('button', {name: 'Reuse', exact: true}).click();
  await expect(reused).toHaveCount(0);
  await expect(sidebar).toContainText('1');
  await api(request, 'put', '/failed-cores/' + records[1]._id + '/return');
  await page.evaluate(() => window.dispatchEvent(new Event('failures-updated')));
  await expect(page.getByRole('row').filter({hasText: ids[1]})).toHaveCount(0);
  await expect(sidebar).toHaveText('Failed Cores');
  expect((await api(request, 'get', '/failed-cores/count')).count).toBe(0);
});

test('Secondary shows all CT failure stages and its badge matches active rows after treatment', async ({page, request}) => {
  const {order, units} = await make(request, 3);
  const records = [];
  for (const [index, stage] of ['SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING'].entries()) records.push((await api(request, 'post', '/failed-transformers', {transformerId: units[index]._id, transformerUniqueId: units[index].uniqueId, orderId: order._id, coreType: 'Metering', stage, failureReason: 'CT failure visibility', reportedBy: 'Other testing engineer'})).data);
  await loginViaUI(page, 'SEC001');
  const sidebar = page.locator('nav').getByRole('button', {name: /^Failed Transformers/});
  await expect(sidebar).toContainText('3');
  await sidebar.click();
  for (const unit of units) await expect(page.getByRole('row').filter({hasText: unit.uniqueId})).toBeVisible();
  const active = page.getByText('Active Failures', {exact: true}).locator('..');
  await expect(active).toContainText('3');
  await api(request, 'put', '/failed-transformers/' + records[0]._id + '/status', {status: 'TREATED', treatedBy: 'Secondary Tester One'});
  await page.evaluate(() => window.dispatchEvent(new Event('failures-updated')));
  await expect(page.getByRole('row').filter({hasText: units[0].uniqueId})).toHaveCount(0);
  await expect(sidebar).toContainText('2');
  await expect(active).toContainText('2');
});
