const {test, expect} = require('@playwright/test');
const {api, loginViaUI, TEST_PASS} = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');

async function chooseReplacement(page, dialog, id) {
  await dialog.getByRole('combobox', {name: 'Select replacement core', exact: true}).click();
  await page.getByRole('combobox', {name: 'Search replacement cores', exact: true}).fill(id);
  await page.getByRole('option', {name: id, exact: true}).click();
}

for (const coreType of ['Metering', 'PS', 'Protection']) test(coreType + ' replacement warns about incompatible stock and reaches Primary with a blank order Protection class', async ({page, request}) => {
  const login = employeeId => api(request, 'post', '/auth/login', {employeeId, password: TEST_PASS});
  await login('ADM001');
  const created = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity: 1, bypassApproval: true, coreDetails: [
    {coreType: 'Metering', accuracyClass: '0.5', secondaryCurrent: '1'},
    {coreType: 'PS', accuracyClass: '', secondaryCurrent: '1'},
    {coreType: 'Protection', accuracyClass: '', secondaryCurrent: '1'},
  ]}));
  const order = (await api(request, 'get', '/allorders')).find(o => o.jobId === created.jobId);
  const unit = (await api(request, 'get', '/orders/' + order._id + '/transformers'))[0];
  await login('COR001');
  const ids = {};
  for (const type of ['Metering', 'PS', 'Protection']) {
    const id = order.jobId + '-' + type;
    ids[type.toLowerCase()] = id;
    await api(request, 'post', type === 'Metering' ? '/metering-tests' : '/protection-tests', type === 'Metering'
      ? f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: [id]})
      : f.buildCoreProtectionPayload({orderId: order._id, coreType: type, internalCoreIds: [id]}));
  }
  await api(request, 'put', '/core-tests/approve/' + order._id);
  const good = order.jobId + '-REPLACEMENT', wrong = order.jobId + '-WRONG';
  for (const [id, ratio, burden, className] of [[good, '200/1-100/1', '15', coreType === 'Metering' ? '0.5' : coreType === 'Protection' ? '5P' : 'PS'], [wrong, '300/1', '5', '3']]) {
    await api(request, 'post', '/ready-transformers/add', {coreId: id, coreType, specifications: {class: className, ratio, burden}, testResults: {vendorCoreNo: 'Replacement vendor', date: '23/12/2026', result: 'P', value: 0, measuredMa: [0, 1, 2, 3]}});
  }
  const results = (type, pass) => type === 'metering' ? f.buildMeteringResultBlocks({ratios: ['200/1', '100/1'], pass}) : type === 'ps'
    ? [...f.buildPSResults({ratioValue: '200/1', pass}), ...f.buildPSResults({ratioValue: '100/1', pass})]
    : [...f.buildProtectionResults({ratioValue: '200/1', pass}), ...f.buildProtectionResults({ratioValue: '100/1', pass})];
  await login('SEC001');
  for (const [type, id] of Object.entries(ids)) await api(request, 'post', '/transformer-secondary-' + type + '-tests', {uniqueId: id, coreId: id, orderId: order._id, tester: 'Secondary Tester One', status: 'Pass', [type + '_results']: results(type, type !== coreType.toLowerCase())});
  await loginViaUI(page, 'SEC001');
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  await page.getByPlaceholder('Search by Job ID or Transformer ID...').fill(order.jobId);
  await page.getByRole('row').filter({hasText: order.jobId}).getByRole('button', {name: 'Start / Continue', exact: true}).click();
  const label = coreType === 'PS' ? 'PS Cores' : coreType + ' Cores';
  await page.locator('[data-slot="card"]').filter({has: page.getByText(label, {exact: true})}).getByRole('button', {name: 'Start / Continue Testing', exact: true}).click();
  await page.getByRole('button', {name: 'Replace Core (Ready Stock)', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Core replacement', exact: true});
  const warning = dialog.getByRole('alert', {name: 'Replacement core compatibility', exact: true});
  await dialog.getByRole('combobox', {name: 'Select replacement core', exact: true}).click();
  const picker = page.locator('.core-replacement-picker');
  await expect(picker.locator('[data-replacement-selected]')).toHaveCount(0);
  const search = page.getByRole('combobox', {name: 'Search replacement cores', exact: true});
  const gap = await search.evaluate(input => input.getBoundingClientRect().left - input.previousElementSibling.getBoundingClientRect().right);
  expect(gap).toBeGreaterThanOrEqual(8);
  await search.fill('NOT-A-CORE');
  await expect(page.getByText('No cores match your search.', {exact: true})).toBeVisible();
  await search.fill(wrong);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(warning).toContainText('This core does not match the order requirements.');
  await expect(warning).toContainText('300/1');
  await expect(warning).toContainText('order requires 15 VA');
  if (coreType === 'Metering') await expect(warning).toContainText('order requires 0.5');
  await chooseReplacement(page, dialog, good);
  if (coreType === 'Protection') await expect(warning).toContainText('order does not specify the accuracy class');
  else await expect(warning).toContainText('incomplete dimensions');
  await page.screenshot({path: `reports/replacement-dialog-${coreType}-desktop.png`, fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  await dialog.getByRole('combobox', {name: 'Select replacement core', exact: true}).click();
  await expect(picker.locator('[data-replacement-selected]')).toHaveCount(1);
  const bounds = await picker.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  const dialogBounds = await dialog.boundingBox();
  expect(dialogBounds.y).toBeGreaterThanOrEqual(0);
  expect(dialogBounds.y + dialogBounds.height).toBeLessThanOrEqual(844);
  await page.screenshot({path: `reports/replacement-dialog-${coreType}-mobile.png`, fullPage: true});
  const replaced = page.waitForResponse(r => r.url().endsWith('/secondary-core-tests/replace-failed-core') && r.ok());
  await dialog.getByRole('button', {name: 'Confirm Replace', exact: true}).click();
  await replaced;
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({width: 1280, height: 900});
  const newType = coreType.toLowerCase();
  ids[newType] = good;
  await api(request, 'post', '/transformer-secondary-' + newType + '-tests', {uniqueId: good, coreId: good, orderId: order._id, tester: 'Secondary Tester One', status: 'Pass', [newType + '_results']: results(newType, true)});
  await loginViaUI(page, 'PRI001');
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  await page.getByRole('row').filter({hasText: order.jobId}).getByRole('button', {name: 'Start Testing', exact: true}).click();
  const card = page.getByLabel('Assign cores to ' + unit.uniqueId, {exact: true});
  for (const [index, slot] of order.coreDetails.entries()) {
    const id = ids[slot.coreType.toLowerCase()];
    await card.getByRole('combobox', {name: unit.uniqueId + ' core ' + (index + 1), exact: true}).click();
    await page.getByRole('combobox', {name: 'Search approved cores', exact: true}).fill(id);
    await page.getByRole('option', {name: id, exact: true}).click();
  }
  const allocated = page.waitForResponse(r => r.url().endsWith('/assign-approved-cores') && r.ok());
  await card.getByRole('button', {name: 'Assign approved cores', exact: true}).click();
  await allocated;
  await expect(page.getByRole('button', {name: 'Start Test', exact: true})).toBeEnabled();
  const saved = (await api(page.request, 'get', '/orders/' + order._id + '/transformers'))[0];
  expect(saved.currentStage).toBe('primary');
  expect(saved.testHistory.secondary_test.coreAssignments.map(slot => slot.coreId)).toContain(good);
});

test('Failed Transformers fixes the dialog to the clicked core, clears previous selections and saves its replacement', async ({page, request}) => {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const created = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity: 1, bypassApproval: true}));
  const order = (await api(request, 'get', '/allorders')).find(o => o.jobId === created.jobId);
  const unit = (await api(request, 'get', '/orders/' + order._id + '/transformers'))[0];
  const ids = {};
  await api(request, 'post', '/auth/login', {employeeId: 'COR001', password: TEST_PASS});
  for (const type of ['Metering', 'PS', 'Protection']) {
    ids[type.toLowerCase()] = order.jobId + '-' + type;
    await api(request, 'post', type === 'Metering' ? '/metering-tests' : '/protection-tests', type === 'Metering'
      ? f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: [ids.metering]})
      : f.buildCoreProtectionPayload({orderId: order._id, coreType: type, internalCoreIds: [ids[type.toLowerCase()]]}));
    await api(request, 'post', '/ready-transformers/add', {coreId: ids[type.toLowerCase()] + '-STOCK', coreType: type,
      specifications: {class: type === 'Metering' ? '0.5' : type === 'Protection' ? '5P' : 'PS', ratio: '200/1-100/1', turns: '350', burden: '15'},
      testResults: {vendorCoreNo: 'Replacement vendor', result: 'P', value: 0, measuredMa: [0, 1, 2, 3]}});
  }
  await api(request, 'put', '/core-tests/approve/' + order._id);
  await api(request, 'post', '/auth/login', {employeeId: 'SEC001', password: TEST_PASS});
  for (const type of ['metering', 'ps', 'protection']) await api(request, 'post', '/transformer-secondary-' + type + '-tests', {
    uniqueId: unit.uniqueId, orderId: order._id, coreId: ids[type], tester: 'Secondary Tester One', status: 'Pass',
    [type + '_results']: type === 'metering' ? f.buildMeteringResultBlocks({pass: false}) : type === 'ps' ? f.buildPSResults({}) : f.buildProtectionResults({pass: false}),
  });
  await api(request, 'post', '/failed-transformers', {transformerId: unit._id, transformerUniqueId: unit.uniqueId, orderId: order._id,
    coreType: 'Metering', stage: 'SECONDARY_TESTING', failureReason: 'Failed metering accuracy', reportedBy: 'Secondary Tester One', failureParameters: {coreId: ids.metering}});
  await loginViaUI(page, 'SEC001');
  await page.locator('nav').getByRole('button', {name: /^Failed Transformers/}).click();
  await page.getByRole('row').filter({hasText: unit.uniqueId}).getByRole('button', {name: 'Treat / Retest', exact: true}).click();
  const open = page.getByRole('button', {name: 'Core Replace', exact: true}).first();
  await open.click();
  const dialog = page.getByRole('dialog', {name: 'Core replacement', exact: true});
  await expect(dialog).toHaveClass(/core-replacement-dialog/);
  await expect(dialog.locator('dl')).toContainText(ids.metering);
  await dialog.getByRole('combobox', {name: 'Select replacement core', exact: true}).click();
  await page.getByRole('combobox', {name: 'Search replacement cores', exact: true}).fill('350');
  await page.getByRole('option', {name: ids.metering + '-STOCK', exact: true}).click();
  await expect(dialog.getByRole('button', {name: 'Confirm Replace', exact: true})).toBeEnabled();
  await expect(dialog.getByLabel('Core to replace', {exact: true})).toHaveCount(0);
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await page.getByRole('button', {name: 'Core Replace', exact: true}).nth(1).click();
  await expect(dialog.getByRole('button', {name: 'Confirm Replace', exact: true})).toBeDisabled();
  await expect(dialog.locator('dl')).toContainText(ids.protection);
  await chooseReplacement(page, dialog, ids.protection + '-STOCK');
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await open.click();
  await expect(dialog.getByRole('button', {name: 'Confirm Replace', exact: true})).toBeDisabled();
  await chooseReplacement(page, dialog, ids.metering + '-STOCK');
  const replaced = page.waitForResponse(r => r.url().endsWith('/replace-core') && r.request().method() === 'PUT' && r.ok());
  await dialog.getByRole('button', {name: 'Confirm Replace', exact: true}).click();
  await replaced;
  await expect(dialog).toHaveCount(0);
  const saved = (await api(page.request, 'get', '/orders/' + order._id + '/transformers'))[0];
  expect(saved.testHistory.secondary_test.meteringCoreId).toBe(ids.metering + '-STOCK');
});
