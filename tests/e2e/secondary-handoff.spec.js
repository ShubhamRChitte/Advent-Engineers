const {test, expect} = require('@playwright/test');
const {api, loginViaUI, TEST_PASS} = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');

async function make(request, quantity = 2, coreDetails, overrides = {}) {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const made = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity, bypassApproval: true, ...(coreDetails ? {coreDetails, noOfCores: coreDetails.length} : {}), clientName: 'Partial Secondary handoff', ...overrides}));
  const order = (await api(request, 'get', '/allorders')).find(order => order.jobId === made.jobId);
  const units = (await api(request, 'get', '/orders/' + order._id + '/transformers')).sort((a, b) => a.uniqueId.localeCompare(b.uniqueId));
  await api(request, 'post', '/auth/login', {employeeId: 'COR001', password: TEST_PASS});
  for (const type of [...new Set(order.coreDetails.map(core => core.coreType))]) {
    const ids = Array.from({length: quantity * order.coreDetails.filter(core => core.coreType === type).length}, (_, index) => order.jobId + '-CORE-' + type + '-' + index);
    await api(request, 'post', type === 'Metering' ? '/metering-tests' : '/protection-tests', type === 'Metering' ? f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: ids}) : f.buildCoreProtectionPayload({orderId: order._id, coreType: type, internalCoreIds: ids}));
  }
  await api(request, 'put', '/core-tests/approve/' + order._id);
  return {order, units, ids: {}};
}
async function approve(request, fixture, type, index = 1) {
  await api(request, 'post', '/auth/login', {employeeId: 'SEC001', password: TEST_PASS});
  const id = fixture.order.jobId + '-SECONDARY-' + type + '-' + index;
  const blocks = type === 'metering' ? f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']}) : type === 'ps' ? [...f.buildPSResults({ratioValue: '200/1'}), ...f.buildPSResults({ratioValue: '100/1'})] : [...f.buildProtectionResults({ratioValue: '200/1'}), ...f.buildProtectionResults({ratioValue: '100/1'})];
  await api(request, 'post', '/transformer-secondary-' + type + '-tests', {uniqueId: id, coreId: id, orderId: fixture.order._id, tester: 'Secondary Tester One', status: 'Pass', [type + '_results']: blocks});
  (fixture.ids[type] ||= []).push(id);
}
async function testing(page, employee, order, primary = false) {
  await loginViaUI(page, employee);
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  const row = page.getByRole('row').filter({hasText: order.jobId});
  await row.getByRole('button', {name: primary ? 'Start Testing' : 'Start / Continue', exact: true}).click();
}

async function selectCore(page, scope, name, coreId) {
  await scope.getByRole('combobox', {name, exact: true}).click();
  await page.getByRole('combobox', {name: 'Search approved cores', exact: true}).fill(coreId);
  await page.getByRole('option', {name: coreId, exact: true}).click();
}

test('Primary can allocate the first approved set while Secondary continues, then explicit finish removes the Secondary order', async ({page, request}) => {
  const item = await make(request);
  await approve(request, item, 'metering');
  await approve(request, item, 'protection');
  await api(request, 'post', '/auth/login', {employeeId: 'PRI001', password: TEST_PASS});
  expect((await api(request, 'get', '/assigneed_orders?stage=primary&type=active')).some(order => order.jobId === item.order.jobId)).toBe(false);
  await approve(request, item, 'ps');
  await testing(page, 'PRI001', item.order, true);
  const card = page.getByLabel('Assign cores to ' + item.units[0].uniqueId, {exact: true});
  await selectCore(page, card, item.units[0].uniqueId + ' core 1', item.ids.metering[0]);
  await selectCore(page, card, item.units[0].uniqueId + ' core 2', item.ids.protection[0]);
  await selectCore(page, card, item.units[0].uniqueId + ' core 3', item.ids.ps[0]);
  await card.getByRole('button', {name: 'Assign approved cores', exact: true}).click();
  await expect(page.getByRole('row').filter({hasText: item.units[0].uniqueId}).getByRole('button', {name: 'Start Test', exact: true})).toBeEnabled();
  const waiting = page.getByLabel('Assign cores to ' + item.units[1].uniqueId, {exact: true});
  await expect(waiting.getByRole('button', {name: 'Assign approved cores', exact: true})).toBeDisabled();
  await expect(waiting.getByRole('option', {name: item.ids.metering[0], exact: true})).toHaveCount(0);

  await testing(page, 'SEC001', item.order);
  await expect(page.getByRole('button', {name: 'Finish Secondary Testing', exact: true})).toBeDisabled();
  for (const type of ['metering', 'protection', 'ps']) await approve(request, item, type, 2);
  await page.reload();
  await expect(page.getByRole('button', {name: 'Finish Secondary Testing', exact: true})).toBeEnabled();
  await page.getByRole('button', {name: 'Finish Secondary Testing', exact: true}).click();
  await expect(page.getByRole('row').filter({hasText: item.order.jobId})).toHaveCount(0);
  await testing(page, 'PRI001', item.order, true);
  const second = page.getByLabel('Assign cores to ' + item.units[1].uniqueId, {exact: true});
  for (const [coreNumber, type] of [[1, 'metering'], [2, 'protection'], [3, 'ps']]) await selectCore(page, second, item.units[1].uniqueId + ' core ' + coreNumber, item.ids[type][1]);
  await second.getByRole('button', {name: 'Assign approved cores', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Start Test', exact: true})).toHaveCount(2);
  await page.getByRole('row').filter({hasText: item.units[1].uniqueId}).getByRole('button', {name: 'Start Test', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Selected core ID', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Selected core ID', exact: true})).toContainText(item.ids.metering[1]);
});

test('repeated core types require distinct selections for each slot before Primary can start', async ({page, request}) => {
  const item = await make(request, 1, [{coreType: 'Metering', accuracyClass: '0.5', secondaryCurrent: '1'}, {coreType: 'Metering', accuracyClass: '0.5', secondaryCurrent: '1'}, {coreType: 'Protection', accuracyClass: '5P', secondaryCurrent: '1'}]);
  await approve(request, item, 'metering'); await approve(request, item, 'protection');
  await testing(page, 'PRI001', item.order, true);
  const card = page.getByLabel('Assign cores to ' + item.units[0].uniqueId, {exact: true});
  const slot = number => card.getByRole('combobox', {name: item.units[0].uniqueId + ' core ' + number, exact: true});
  await selectCore(page, card, item.units[0].uniqueId + ' core 1', item.ids.metering[0]);
  await slot(2).click();
  await expect(page.getByRole('option', {name: item.ids.metering[0], exact: true})).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(card.getByRole('button', {name: 'Assign approved cores', exact: true})).toBeDisabled();
  await approve(request, item, 'metering', 2);
  await page.reload();
  await selectCore(page, card, item.units[0].uniqueId + ' core 1', item.ids.metering[0]);
  await selectCore(page, card, item.units[0].uniqueId + ' core 2', item.ids.metering[1]);
  await selectCore(page, card, item.units[0].uniqueId + ' core 3', item.ids.protection[0]);
  await card.getByRole('button', {name: 'Assign approved cores', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Start Test', exact: true})).toBeEnabled();
  const units = await api(page.request, 'get', '/orders/' + item.order._id + '/transformers');
  expect(units[0].testHistory.secondary_test.coreAssignments.map(slot => slot.coreId)).toEqual([item.ids.metering[0], item.ids.metering[1], item.ids.protection[0]]);
});

test('Secondary queue refreshes after Primary releases the last transformer without clicking Finish', async ({page, request}) => {
  const item = await make(request, 1);
  for (const type of ['metering', 'protection', 'ps']) await approve(request, item, type);
  await loginViaUI(page, 'SEC001');
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  const row = page.getByRole('row').filter({hasText: item.order.jobId});
  await expect(row).toBeVisible();
  await api(request, 'post', '/auth/login', {employeeId: 'PRI001', password: TEST_PASS});
  await api(request, 'put', '/transformers/' + item.units[0].uniqueId + '/assign-approved-cores', {selections: item.order.coreDetails.map((slot, index) => ({coreNumber: index + 1, coreId: item.ids[slot.coreType.toLowerCase()][0]}))});
  const response = page.waitForResponse(response => response.url().includes('/assigneed_orders?type=active&stage=secondary') && response.status() === 200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await response;
  await expect(row).toHaveCount(0);
  const current = await api(request, 'get', '/orders/' + item.order._id);
  expect(current.data.completionStages.secondary).toBe(true);
  expect(current.data.currentStage).toBe('primary');
  await expect(page.getByText('Loading secondary orders...', {exact: true})).toHaveCount(0);
});

test('compact assignment supports core search, keyboard selection and transformer search on desktop and mobile', async ({page, request}) => {
  const item = await make(request);
  for (const index of [1, 2]) for (const type of ['metering', 'protection', 'ps']) await approve(request, item, type, index);
  await api(request, 'post', '/auth/login', {employeeId: 'PRI001', password: TEST_PASS});
  await api(request, 'put', '/transformers/' + item.units[0].uniqueId + '/assign-approved-cores', {selections: item.order.coreDetails.map((slot, index) => ({coreNumber: index + 1, coreId: item.ids[slot.coreType.toLowerCase()][0]}))});
  await page.setViewportSize({width: 1440, height: 1000});
  await testing(page, 'PRI001', item.order, true);
  const search = page.getByRole('textbox', {name: 'Search transformers', exact: true});
  const waiting = page.getByLabel('Assign cores to ' + item.units[1].uniqueId, {exact: true});
  await expect(waiting).toBeVisible();
  expect((await waiting.boundingBox()).height).toBeLessThan(120);
  await search.fill(item.units[0].uniqueId.toLowerCase());
  await expect(waiting).toHaveCount(0);
  await expect(page.getByRole('row').filter({hasText: item.units[0].uniqueId})).toBeVisible();
  await search.fill(item.units[1].uniqueId);
  await expect(waiting).toBeVisible();
  await expect(page.getByRole('row').filter({hasText: item.units[0].uniqueId})).toHaveCount(0);
  const picker = waiting.getByRole('combobox', {name: item.units[1].uniqueId + ' core 1', exact: true});
  const assertSearchAligned = async field => {
    const icon = await field.locator(':scope > svg').boundingBox();
    const input = await field.locator('input').boundingBox();
    expect(Math.abs(icon.y + icon.height / 2 - input.y - input.height / 2)).toBeLessThan(2);
    expect(input.x - icon.x - icon.width).toBeGreaterThanOrEqual(8);
  };
  await assertSearchAligned(page.getByRole('search', {name: 'Find transformer'}));
  expect((await page.getByRole('search', {name: 'Find transformer'}).boundingBox()).width).toBeLessThanOrEqual(480);
  await picker.click();
  await expect(page.locator('[data-core-selected]')).toHaveCount(0);
  await assertSearchAligned(page.locator('.core-picker-popover [data-slot="command-input-wrapper"]'));
  expect(Math.abs((await page.locator('.core-picker-popover').boundingBox()).width - (await picker.boundingBox()).width)).toBeLessThan(2);
  const coreSearch = page.getByRole('combobox', {name: 'Search approved cores', exact: true});
  await coreSearch.fill('DOES-NOT-EXIST');
  await expect(page.getByText('No matching approved cores.', {exact: true})).toBeVisible();
  await coreSearch.fill(item.ids.metering[1].toLowerCase());
  await expect(page.getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('option', {name: item.ids.metering[0], exact: true})).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(picker).toContainText(item.ids.metering[1]);
  await picker.click();
  await expect(page.locator('[data-core-selected]')).toHaveCount(1);
  await expect(page.locator('[data-core-selected]').locator('..')).toHaveText(item.ids.metering[1]);
  await page.screenshot({path: 'reports/core-picker-desktop.png', fullPage: true});
  await page.keyboard.press('Escape');
  await search.fill('unknown-transformer');
  await expect(page.getByText('No waiting transformers match your search.', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Clear transformer search', exact: true}).click();
  await expect(picker).toContainText(item.ids.metering[1]);
  await page.screenshot({path: 'reports/primary-assignment-desktop.png', fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  await picker.click();
  await coreSearch.fill(item.ids.metering[1]);
  await expect(page.getByRole('option', {name: item.ids.metering[1], exact: true})).toBeVisible();
  await assertSearchAligned(page.getByRole('search', {name: 'Find transformer'}));
  await assertSearchAligned(page.locator('.core-picker-popover [data-slot="command-input-wrapper"]'));
  await expect(page.locator('[data-core-selected]')).toHaveCount(1);
  await page.screenshot({path: 'reports/core-picker-mobile.png', fullPage: true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(coreSearch).toHaveCount(0);
  await page.screenshot({path: 'reports/primary-assignment-mobile.png', fullPage: true});
});

test('Primary approval opens reports read-only, permits Back without saving and hands the unit to Final', async ({page, request}) => {
  const payload = f.buildCTOrderPayload({quantity: 2});
  const item = await make(request, 2, undefined, {assignments: payload.assignments.filter(assignment => assignment.stage !== 'heating')});
  for (const type of ['metering', 'protection', 'ps']) await approve(request, item, type);
  await api(request, 'post', '/auth/login', {employeeId: 'PRI001', password: TEST_PASS});
  await api(request, 'put', '/transformers/' + item.units[0].uniqueId + '/assign-approved-cores', {selections: item.order.coreDetails.map((slot, index) => ({coreNumber: index + 1, coreId: item.ids[slot.coreType.toLowerCase()][0]}))});
  const unit = (await api(request, 'get', '/orders/' + item.order._id + '/transformers')).find(unit => unit.uniqueId === item.units[0].uniqueId);
  for (const type of ['metering', 'protection', 'ps']) await api(request, 'post', '/transformer-primary-' + type + '-tests', {uniqueId: unit.uniqueId, orderId: item.order._id, coreId: item.ids[type][0], tester: 'Primary Tester One', [type + '_results']: unit.testHistory.secondary_test[type + '_results']});
  await testing(page, 'PRI001', item.order, true);
  const row = page.getByRole('row').filter({hasText: unit.uniqueId});
  await expect(row.getByRole('button', {name: 'Edit Report', exact: true})).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await row.getByRole('button', {name: 'Approve', exact: true}).click();
  await expect(row.getByRole('button', {name: 'View Report', exact: true})).toBeVisible();
  await expect(row.getByRole('button', {name: 'Edit Report', exact: true})).toHaveCount(0);
  const before = await api(request, 'get', '/transformers/' + unit.uniqueId);
  expect(before.currentStage).toBe('final');
  const writes = [];
  page.on('request', req => { if (req.method() === 'POST' && req.url().includes('/transformer-primary-')) writes.push(req.url()); });
  await row.getByRole('button', {name: 'View Report', exact: true}).click();
  const readOnly = page.getByText('Approved Primary report - read only', {exact: true});
  await expect(readOnly).toBeVisible();
  const reportUrl = page.url();
  for (const [number, type] of [[1, 'metering'], [2, 'protection'], [3, 'PS']]) {
    await page.getByRole('button', {name: `Core ${number}: ${type}`, exact: true}).click();
    await expect(page.getByRole('button', {name: /save/i})).toHaveCount(0);
    await expect(page.locator('input:not([type="hidden"]):not([disabled]):not([readonly])')).toHaveCount(0);
  }
  await expect(page.getByRole('button', {name: 'Print', exact: true})).toBeEnabled();
  await page.getByRole('button', {name: 'Back to Transformers', exact: true}).click();
  await expect(row.getByRole('button', {name: 'View Report', exact: true})).toBeVisible();
  expect(writes).toEqual([]);
  await page.goto(reportUrl);
  await expect(readOnly).toBeVisible();
  await page.getByRole('button', {name: 'Back to Transformers', exact: true}).click();
  expect(writes).toEqual([]);
  const after = await api(request, 'get', '/transformers/' + unit.uniqueId);
  expect(after.testHistory).toEqual(before.testHistory);
  await api(request, 'post', '/auth/login', {employeeId: 'FIN001', password: TEST_PASS});
  expect((await api(request, 'get', '/assigneed_orders?stage=final&type=active')).some(order => order.jobId === item.order.jobId)).toBe(true);
});

test('Final saves await explicit approval and approved report URLs cannot save on Next or Back', async ({page, request}) => {
  const payload = f.buildCTOrderPayload({quantity: 1});
  const item = await make(request, 1, undefined, {assignments: payload.assignments.filter(assignment => assignment.stage !== 'heating')});
  for (const type of ['metering', 'protection', 'ps']) await approve(request, item, type);
  await api(request, 'post', '/auth/login', {employeeId: 'PRI001', password: TEST_PASS});
  const unit = item.units[0];
  await api(request, 'put', '/transformers/' + unit.uniqueId + '/assign-approved-cores', {selections: item.order.coreDetails.map((slot, index) => ({coreNumber: index + 1, coreId: item.ids[slot.coreType.toLowerCase()][0]}))});
  const assigned = await api(request, 'get', '/transformers/' + unit.uniqueId);
  for (const type of ['metering', 'protection', 'ps']) await api(request, 'post', '/transformer-primary-' + type + '-tests', {uniqueId: unit.uniqueId, coreId: item.ids[type][0], [type + '_results']: assigned.testHistory.secondary_test[type + '_results']});
  await api(request, 'put', '/transformers/' + unit.uniqueId + '/approve-stage', {stage: 'primary'});
  await api(request, 'post', '/auth/login', {employeeId: 'FIN001', password: TEST_PASS});
  await api(request, 'post', '/final/' + unit.uniqueId, f.buildFinalElectricalPayload());
  for (const type of ['metering', 'protection', 'ps']) await api(request, 'post', '/transformer-final-' + type + '-tests', {uniqueId: unit.uniqueId, coreId: item.ids[type][0], [type + '_results']: assigned.testHistory.secondary_test[type + '_results']});
  const saved = await api(request, 'get', '/transformers/' + unit.uniqueId);
  expect(saved.currentStage).toBe('final');
  expect(saved.testHistory.final_test.status).toBe('In Progress');
  // Legacy saved "Completed" histories must also stay unapproved while at Final.
  await page.route('**/api/orders/' + item.order._id + '/transformers', async route => {
    const response = await route.fetch();
    const units = await response.json();
    units.forEach(value => {if (value.uniqueId === unit.uniqueId) value.testHistory.final_test.status = 'Completed';});
    await route.fulfill({response, json: units});
  });
  await loginViaUI(page, 'FIN001');
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  await page.getByRole('row').filter({hasText: item.order.jobId}).getByRole('button', {name: 'Start Testing', exact: true}).click();
  const row = page.getByRole('row').filter({hasText: unit.uniqueId});
  await expect(row.getByText('Ready for Approval', {exact: true})).toBeVisible();
  await expect(row.getByText('Approved', {exact: true})).toHaveCount(0);
  await row.getByRole('button', {name: 'Edit / Continue', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Save & Next', exact: true})).toBeVisible();
  const reportUrl = page.url();
  await page.getByRole('button', {name: 'Back to Transformers', exact: true}).click();
  await expect(row.getByRole('button', {name: 'Approve', exact: true})).toBeVisible();
  expect((await api(request, 'get', '/transformers/' + unit.uniqueId)).currentStage).toBe('final');
  await row.getByRole('button', {name: 'Approve', exact: true}).click();
  await expect(row).toHaveCount(0);
  const before = await api(request, 'get', '/transformers/' + unit.uniqueId);
  expect(before.currentStage).toBe('shipped');
  const writes = [];
  page.on('request', req => { if (req.method() === 'POST' && /\/(final\/|transformer-final-)/.test(req.url())) writes.push(req.url()); });
  await page.goto(reportUrl);
  await expect(page.getByText('Approved Final report - read only', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: /save|approve|finish/i})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Print', exact: true})).toBeEnabled();
  await page.getByRole('button', {name: 'Next: Core Tests', exact: true}).click();
  for (let index = 0; index < 3; index++) {
    await expect(page.getByText('Approved Final report - read only', {exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: /save|approve|finish/i})).toHaveCount(0);
    await expect(page.locator('input:not([type="hidden"]):not([disabled]):not([readonly])')).toHaveCount(0);
    if (index < 2) await page.getByRole('button', {name: 'Next Core', exact: true}).click();
  }
  await page.reload();
  await expect(page.getByText('Approved Final report - read only', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Back to Transformers', exact: true}).click();
  expect(writes).toEqual([]);
  expect((await api(request, 'get', '/transformers/' + unit.uniqueId)).testHistory).toEqual(before.testHistory);
  await page.unrouteAll({behavior: 'wait'});
});
