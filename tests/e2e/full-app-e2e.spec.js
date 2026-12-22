const { test, expect } = require('@playwright/test');
const { TEST_PASS, attachDiagnostics, loginViaUI, api, adminPage } = require('./helpers/browserHelpers');
const { buildCTOrderPayload, buildPTOrderPayload, buildCoreMeteringPayload, buildCoreProtectionPayload,
  buildMeteringResultBlocks, buildProtectionResults, buildPSResults, buildHeatingRecordPayload, buildFinalElectricalPayload } = require('../../Backend/tests/helpers/pipelineFactories');

test('CT pipeline persists all stages, renders real customer report metadata, and logs out permanently', async ({ page, request }) => {
  const diagnostics = attachDiagnostics(page);
  const login = employeeId => api(request, 'post', '/auth/login', { employeeId, password: TEST_PASS });
  await login('ENT001');
  const created = await api(request, 'post', '/create-order', buildCTOrderPayload({ clientName: 'Browser CT Reference', quantity: 1 }));
  await login('ADM001');
  const order = (await api(request, 'get', '/allorders')).find(o => o.jobId === created.jobId);
  await api(request, 'put', `/orders/${order._id}/approve`);
  const unit = (await api(request, 'get', `/orders/${order._id}/transformers`))[0];
  await login('COR001');
  const m = `M-${unit.uniqueId}`, p = `P-${unit.uniqueId}`, ps = `PS-${unit.uniqueId}`;
  await api(request, 'post', '/metering-tests', buildCoreMeteringPayload({ orderId: order._id, internalCoreIds: [m] }));
  for (const [coreType, id] of [['Protection', p], ['PS', ps]]) {
    await api(request, 'post', '/protection-tests', buildCoreProtectionPayload({ orderId: order._id, coreType, internalCoreIds: [id] }));
  }
  await api(request, 'put', `/core-tests/approve/${order._id}`);
  for (const [stage, employeeId, tester] of [['secondary', 'SEC001', 'Secondary Tester One'], ['primary', 'PRI001', 'Primary Tester One'], ['final', 'FIN001', 'Final Tester One']]) {
    await login(employeeId);
    for (const [type, id, values] of [['metering', m, buildMeteringResultBlocks({ pass: true })], ['protection', p, buildProtectionResults({ pass: true })], ['ps', ps, buildPSResults({ pass: true })]]) {
      await api(request, 'post', `/transformer-${stage}-${type}-tests`, { uniqueId: unit.uniqueId, orderId: order._id, coreId: id, tester, status: 'Pass', [`${type}_results`]: values });
    }
    if (stage === 'secondary') await api(request, 'put', `/transformers/${unit.uniqueId}/assign-secondary-cores`, { meteringCoreId: m, protectionCoreId: p, psCoreId: ps });
    if (stage === 'final') await api(request, 'post', `/final/${unit.uniqueId}`, buildFinalElectricalPayload());
    await api(request, 'put', `/transformers/${unit.uniqueId}/approve-stage`, { stage });
    if (stage === 'primary') {
      await login('HET001');
      await api(request, 'post', '/heating-record', buildHeatingRecordPayload(order._id, [unit], '11KV_CT'));
      await api(request, 'put', `/heating-record/${order._id}/approve`, { type: 'CT' });
    }
  }
  const saved = (await api(request, 'get', `/orders/${order._id}/transformers`))[0];
  expect(saved.currentStage).toBe('shipped');
  expect(saved.testHistory.final_test.metering_results).toHaveLength(1);
  expect((await api(request, 'get', `/orders/${order._id}`)).data.status).toBe('COMPLETED');
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Reports & Tracking', 'Customer Reports', 'CT Customer Reports');
  await page.getByPlaceholder('Search Job ID or Transformer ID...').fill(order.jobId);
  await page.getByRole('button', { name: 'View Transformers', exact: true }).click();
  await page.getByRole('button', { name: 'View Customer Report', exact: true }).click();
  await expect(page.locator('#ct-customer-report')).toContainText(unit.uniqueId);
  await expect(page.locator('#ct-customer-report')).toContainText('Final Tester One');
  await expect(page.locator('#ct-customer-report')).not.toContainText('Kanchan Sirsat');
  await expect(page.locator('#ct-customer-report')).not.toContainText('Invalid Date');
  await loginViaUI(page, 'FIN001');
  await page.locator('nav').getByRole('button', { name: 'Inspection', exact: true }).click();
  await page.getByRole('button', { name: 'New Inspection Batch', exact: true }).first().click();
  await page.getByText(unit.uniqueId, { exact: true }).click();
  await page.getByRole('button', { name: 'Create Inspection Batch', exact: true }).click();
  const unitDetails = '**/api/transformers/' + unit.uniqueId;
  await page.route(unitDetails, route => route.fulfill({status:500, contentType:'application/json', body:'{}'}));
  await page.getByRole('button', { name: 'Start Inspection', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Unable to load CT inspection details');
  await page.unroute(unitDetails);
  await page.getByRole('alert').getByRole('button', {name:'Retry', exact:true}).click();
  await expect(page.locator('main')).toContainText('11 kV');
  await expect(page.locator('main')).toContainText('15 VA');
  await expect(page.locator('main')).toContainText(m);
  await expect(page.locator('main')).not.toContainText('30 VA');
  await page.getByRole('button', { name: /log ?out/i }).click();
  await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeVisible();
  diagnostics.assertClean(['500 http://localhost:5099/api/transformers/' + unit.uniqueId]);
});

test('every operational role logs in to its own dashboard and survives refresh', async ({ page, request }) => {
  const diagnostics = attachDiagnostics(page);
  await api(request, 'post', '/auth/login', { employeeId: 'ADM001', password: TEST_PASS });
  await api(request, 'post', '/create-order', buildPTOrderPayload({ bypassApproval: true, quantity: 1 }));
  for (const employeeId of ['COR001', 'SEC001', 'PRI001', 'HET001', 'FIN001', 'PTP001', 'PTT001']) {
    await loginViaUI(page, employeeId);
    await expect(page.locator('main')).not.toBeEmpty();
    await page.reload();
    await expect(page.getByRole('button', { name: /log ?out/i })).toBeVisible();
    await expect(page.locator('main')).not.toBeEmpty();
  }
  diagnostics.assertClean();
});

test('admin pages and configuration tabs load through required navigation', async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  await loginViaUI(page, 'ADM001');
  for (const [group, label, heading] of [
    ['Orders & Stock', 'View Orders', 'Orders List'], ['Orders & Stock', 'Ready Stock', 'Ready Stock Management'],
    ['Reports & Tracking', 'Internal Reports', 'Client Reports'], ['Reports & Tracking', 'Customer Reports', 'CT Customer Reports'],
    ['Reports & Tracking', 'Delay Tracker', 'CT Delay Tracker'], ['Database & Admin', 'Employees', 'Employee Management'],
    ['Database & Admin', 'Data Cleanup', 'Database Data Cleanup'], ['Database & Admin', 'System Configurations', 'System Configurations'],
  ]) await adminPage(page, group, label, heading);
  for (const tab of ['Accuracy Limits', 'ID Generation', 'Delay Timers']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.getByRole('tabpanel')).toBeVisible();
  }
  await adminPage(page, 'Reports & Tracking', 'Delay Tracker', 'CT Delay Tracker');
  const loaded = page.waitForResponse(r => r.url().includes('/pt-timer/dashboard') && r.status() === 200);
  await page.getByRole('button', { name: 'PT Delay Tracker', exact: true }).click();
  await loaded;
  await expect(page.getByRole('heading', { name: 'PT Delay Tracker', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  diagnostics.assertClean();
});

test('PT delay errors show Retry and recover rather than appearing as empty results', async ({ page }) => {
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Reports & Tracking', 'Delay Tracker', 'CT Delay Tracker');
  await page.route('**/pt-timer/dashboard*', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }));
  await page.getByRole('button', { name: 'PT Delay Tracker', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Unable to load PT delay records');
  await expect(page.getByText('No timer records found for the selected filters.')).toHaveCount(0);
  await page.unroute('**/pt-timer/dashboard*');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
