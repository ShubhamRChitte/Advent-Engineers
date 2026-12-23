const {test, expect} = require('@playwright/test');
const {api, loginViaUI, TEST_PASS} = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');

async function fixture(request, quantity = 3, coreTypes = ['Metering', 'PS', 'Protection']) {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const coreDetails = coreTypes.map(coreType => ({coreType, accuracyClass: coreType === 'Metering' ? '0.5' : coreType === 'PS' ? 'PS' : '5P', vendorNo: '1', secondaryCurrent: '1'}));
  const made = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity, noOfCores: coreDetails.length, coreDetails, bypassApproval: true, clientName: 'Core navigation fixture'}));
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === made.jobId);
  const ids = Object.fromEntries(coreTypes.map(type => [type.toLowerCase(), Array.from({length: quantity}, (_, index) => 'NAV-' + order.jobId + '-' + type.toUpperCase() + '-' + (index + 1))]));
  await api(request, 'post', '/auth/login', {employeeId: 'COR001', password: TEST_PASS});
  for (const coreType of coreTypes) {
    const type = coreType.toLowerCase();
    const payload = coreType === 'Metering' ? f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: ids[type]}) : f.buildCoreProtectionPayload({orderId: order._id, coreType, internalCoreIds: ids[type]});
    await api(request, 'post', coreType === 'Metering' ? '/metering-tests' : '/protection-tests', payload);
  }
  await api(request, 'put', '/core-tests/approve/' + order._id);
  await api(request, 'post', '/auth/login', {employeeId: 'SEC001', password: TEST_PASS});
  for (const [type, cores] of Object.entries(ids)) {
    for (const [index, coreId] of cores.entries()) {
      const blocks = type === 'metering' ? f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']}) : type === 'ps' ? [...f.buildPSResults({ratioValue: '200/1'}), ...f.buildPSResults({ratioValue: '100/1'})] : [...f.buildProtectionResults({ratioValue: '200/1'}), ...f.buildProtectionResults({ratioValue: '100/1'})];
      if (type === 'metering') blocks[0].rows[0].r100 = String((index + 1) / 1000);
      if (type === 'protection') blocks.forEach(block => { block.alf = '5'; block.secondaryLimitingVoltage = '150'; });
      await api(request, 'post', '/transformer-secondary-' + type + '-tests', {uniqueId: coreId, coreId, orderId: order._id, tester: 'Secondary Tester One', status: 'In-Progress', [type + '_results']: blocks});
    }
  }
  return {order, ids};
}

async function openCore(page, order, type) {
  await loginViaUI(page, 'SEC001');
  await page.locator('nav').getByRole('button', {name: 'Testing', exact: true}).click();
  await page.getByPlaceholder('Search by Job ID or Transformer ID...').fill(order.jobId);
  await page.getByRole('row').filter({hasText: order.jobId}).getByRole('button', {name: 'Start / Continue', exact: true}).click();
  const label = type === 'ps' ? 'PS Cores' : type === 'metering' ? 'Metering Cores' : 'Protection Cores';
  const card = page.locator('[data-slot="card"]').filter({has: page.getByText(label, {exact: true})});
  await card.getByRole('button', {name: 'Start / Continue Testing', exact: true}).click();
}

for (const type of ['metering', 'ps', 'protection']) {
  test(type + ' approval visits every core once and the last approval returns to Testing', async ({page, request}) => {
    const {order, ids} = await fixture(request, 3, [type === 'ps' ? 'PS' : type === 'metering' ? 'Metering' : 'Protection']);
    const saves = [];
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/transformer-secondary-' + type + '-tests')) saves.push(request.postDataJSON()); });
    await openCore(page, order, type);
    const selected = page.getByRole('button', {name: 'Selected core ID', exact: true});
    await expect(selected).toContainText(ids[type][0]);
    await expect(page.getByRole('button', {name: 'Approve Core', exact: true})).toBeEnabled();
    if (type === 'metering') {
      await page.getByRole('button', {name: 'Save Draft', exact: true}).click();
      await expect(selected).toContainText(ids[type][0]);
      await expect(page.locator('main input.input-field').first()).toHaveValue('0.001');
      await page.getByRole('button', {name: 'Save & Next', exact: true}).click();
      await expect(selected).toContainText(ids[type][1]);
      await page.getByRole('button', {name: 'Previous Core', exact: true}).click();
      await expect(selected).toContainText(ids[type][0]);
    }
    const sequence = type === 'protection' ? [ids[type][2], ids[type][0], ids[type][1]] : ids[type];
    if (type === 'protection') {
      await selected.click();
      await page.getByRole('button', {name: ids[type][2], exact: true}).click();
      await expect(selected).toContainText(ids[type][2]);
    }
    for (const [index, coreId] of sequence.entries()) {
      await expect(selected).toContainText(coreId);
      const approve = page.getByRole('button', {name: 'Approve Core', exact: true});
      await expect(approve).toBeEnabled();
      // Two immediate clicks must still produce one approval for this core.
      await approve.evaluate(button => { button.click(); button.click(); });
      if (index + 1 < sequence.length) await expect(selected).toContainText(sequence[index + 1]);
      else await expect(selected).toHaveCount(0);
    }
    await expect(page.getByRole('heading', {name: 'Secondary Testing Dashboard: ' + order.jobId, exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Approve Core', exact: true})).toHaveCount(0);
    await expect(page.getByRole('button', {name: 'Start / Continue Testing', exact: true})).toBeDisabled();
    expect(saves.filter(payload => payload.status === 'Pass').map(payload => payload.coreId)).toEqual(sequence);
    expect(saves.every(payload => payload.coreId && payload.uniqueId === payload.coreId)).toBe(true);
    const stock = await api(page.request, 'get', '/secondary-core-tests/ready-stock/' + order._id);
    expect(stock[type].filter(core => core.status === 'Pass').map(core => core.coreId).sort()).toEqual([...ids[type]].sort());
    await page.reload();
    await expect(page.getByRole('heading', {name: 'Secondary Testing Dashboard: ' + order.jobId, exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Start / Continue Testing', exact: true})).toBeDisabled();
  });
}

test('a failed last-core approval keeps its selected ID and readings until a successful retry returns to Testing', async ({page, request}) => {
  const {order, ids} = await fixture(request, 1, ['Metering']);
  await openCore(page, order, 'metering');
  const selected = page.getByRole('button', {name: 'Selected core ID', exact: true});
  const input = page.locator('main input.input-field').first();
  await expect(input).toHaveValue('0.001');
  const pattern = '**/api/transformer-secondary-metering-tests';
  await page.route(pattern, route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({message: 'Temporary save failure'})}));
  await page.getByRole('button', {name: 'Approve Core', exact: true}).click();
  await expect(page.getByText('Failed to save data.', {exact: true})).toBeVisible();
  await expect(selected).toContainText(ids.metering[0]);
  await expect(input).toHaveValue('0.001');
  await page.unroute(pattern);
  await page.getByRole('button', {name: 'Approve Core', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Secondary Testing Dashboard: ' + order.jobId, exact: true})).toBeVisible();
  await expect(selected).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Start / Continue Testing', exact: true})).toBeDisabled();
});
