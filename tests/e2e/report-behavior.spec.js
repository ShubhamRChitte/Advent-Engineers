const {test, expect} = require('@playwright/test');
const fs = require('fs');
const {api, loginViaUI, adminPage, TEST_PASS} = require('./helpers/browserHelpers');
const f = require('../../Backend/tests/helpers/pipelineFactories');
let fixture;
const evidence = 'reports/report-behavior';
fs.mkdirSync(evidence, {recursive: true});

test.beforeAll(async ({playwright}) => {
  const request = await playwright.request.newContext();
  const login = employeeId => api(request, 'post', '/auth/login', {employeeId, password: TEST_PASS});
  await login('ADM001');
  const made = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity: 20, bypassApproval: true, clientName: 'Report integrity browser fixture'}));
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === made.jobId);
  const units = await api(request, 'get', '/orders/' + order._id + '/transformers');
  const ids = type => Array.from({length: 20}, (_, index) => 'RPT-' + type + '-' + String(index + 1).padStart(3, '0'));
  await login('COR001');
  const metering = f.buildCoreMeteringPayload({orderId: order._id, internalCoreIds: ids('M')});
  metering.readings[0].measuredMa = [0, 0, 0, 0];
  await api(request, 'post', '/metering-tests', metering);
  for (const [coreType, prefix] of [['Protection', 'P'], ['PS', 'PS']]) {
    const payload = f.buildCoreProtectionPayload({orderId: order._id, coreType, internalCoreIds: ids(prefix)});
    payload.readings[0].value = 0;
    payload.readings[0].measuredMa = [0];
    await api(request, 'post', '/protection-tests', payload);
  }
  await api(request, 'put', '/core-tests/approve/' + order._id);
  for (const [stage, employeeId, value] of [['secondary', 'SEC001', '0.041'], ['primary', 'PRI001', '0.131']]) {
    await login(employeeId);
    for (const [type, coreId, values] of [
      ['metering', 'RPT-M-001', f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']})],
      ['protection', 'RPT-P-001', [...f.buildProtectionResults({ratioValue: '200/1'}), ...f.buildProtectionResults({ratioValue: '100/1'})]],
      ['ps', 'RPT-PS-001', [...f.buildPSResults({ratioValue: '200/1'}), ...f.buildPSResults({ratioValue: '100/1'})]]
    ]) {
      if (type === 'metering') values[0].rows[0].r100 = value;
      await api(request, 'post', '/transformer-' + stage + '-' + type + '-tests', {uniqueId: units[0].uniqueId, orderId: order._id, coreId, tester: stage === 'primary' ? 'Primary Tester One' : 'Secondary Tester One', status: 'Pass', [type + '_results']: values});
    }
    if (stage === 'secondary') {
      await api(request, 'put', '/transformers/' + units[0].uniqueId + '/assign-secondary-cores', {meteringCoreId: 'RPT-M-001', protectionCoreId: 'RPT-P-001', psCoreId: 'RPT-PS-001'});
      await api(request, 'put', '/transformers/' + units[0].uniqueId + '/approve-stage', {stage});
    }
  }
  fixture = {order, units};
  await request.dispose();
});

async function openReport(page, type = 'core', unit = fixture.units[0]) {
  await loginViaUI(page, 'ADM001');
  await page.goto('/admin/report/' + unit.uniqueId + '?type=' + type);
  await expect(page.getByRole('heading', {name: 'Detailed Reports: ' + fixture.order.jobId, exact: true})).toBeVisible();
}

async function assertTabsAboveReport(page, label) {
  const tab = page.getByRole('tab', {name: label, exact: true});
  await tab.scrollIntoViewIfNeeded();
  expect(await tab.evaluate(element => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
}

test('the order has one Core Testing report while stage reports open the selected transformer and Back restores context', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Orders & Stock', 'View Orders', 'Orders List');
  await page.getByPlaceholder('Search by Order ID, Client Name, or Transformer').fill(fixture.order.jobId);
  await expect(page.locator('main [id^="order-"]')).toHaveCount(1);
  await page.locator('main [id^="order-"]').getByRole('button', {name: 'View', exact: true}).click();
  const original = page.url();
  await expect(page.getByRole('columnheader', {name: 'Core Testing', exact: true})).toHaveCount(0);
  const orderReport = page.getByRole('button', {name: 'View Core Testing Report', exact: true});
  await expect(orderReport).toHaveCount(1);
  await orderReport.click();
  await expect(page).toHaveURL(/type=core&scope=order/);
  await expect(page.locator('.report-detail-context')).toHaveText('Order-level report / Core Testing');
  await expect(page.getByRole('tab', {name: 'Metering Test', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await expect(page).toHaveURL(original);
  const row = page.getByRole('row').filter({hasText: fixture.units[0].uniqueId});
  await expect(row).toBeVisible();
  await row.getByRole('button', {name: 'View Report', exact: true}).first().click();
  await expect(page).toHaveURL(/type=secondary/);
  await expect(page.locator('.report-detail-context')).toContainText(fixture.units[0].uniqueId);
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await expect(page).toHaveURL(original);
});

test('core tabs remain clickable above the A4 report and long reports retain every saved row in print', async ({page}) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await openReport(page);
  const print = page.getByRole('button', {name: 'Download PDF', exact: true});
  await expect(print).toBeEnabled();
  await expect(page.locator('.ucr-report-canvas-page')).toHaveCount(2);
  await expect(page.locator('.ucr-master-table tbody tr').filter({hasText: 'RPT-M-001'}).first().locator('td').nth(3)).toHaveText('0');
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height: 900});
    await page.locator('main').evaluate(main => { main.scrollTop = 350; });
    await assertTabsAboveReport(page, 'Metering Test');
    await page.getByRole('tab', {name: 'PS Test', exact: true}).click();
    await expect(page.locator('.ucr-master-table')).toContainText(['RPT-PS-001', 'RPT-PS-015']);
    await expect(page.locator('.ucr-master-table').first()).not.toContainText('RPT-M-001');
    await page.getByRole('tab', {name: 'Protection Test', exact: true}).click();
    await expect(page.locator('.ucr-master-table').first()).toContainText('RPT-P-001');
    await page.getByRole('tab', {name: 'Metering Test', exact: true}).click();
    await expect(print).toBeEnabled();
    const canvas = page.locator('.ucr-report-canvas-page').first();
    const size = await canvas.boundingBox();
    expect(size.width).toBeCloseTo(210 * 96 / 25.4, 0);
    expect(size.height).toBeCloseTo(296 * 96 / 25.4, 0);
    await page.screenshot({path: evidence + '/core-' + width + '.png'});
  }
  await page.setViewportSize({width: 1440, height: 900});
  await page.pdf({path: evidence + '/core-metering.pdf', format: 'A4', preferCSSPageSize: true, printBackground: true});
  expect(errors).toEqual([]);
});

test('primary reports use primary values, and an untested stage cannot borrow another stage or enable printing', async ({page}) => {
  await openReport(page, 'primary');
  await expect(page.locator('.report-detail-content')).toContainText('0.131');
  await expect(page.locator('.report-detail-content')).not.toContainText('0.041');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.pdf({path: evidence + '/primary-metering.pdf', format: 'A4', preferCSSPageSize: true, printBackground: true});
  const snapshot = await api(page.request, 'get', '/reports/' + fixture.units[0].uniqueId + '?stage=primary');
  snapshot.data.testHistory.primary_test.meteringCoreId = 'STALE-CORE-ID';
  const primaryPattern = '**/api/reports/' + fixture.units[0].uniqueId + '?stage=primary';
  await page.route(primaryPattern, route => route.fulfill({contentType: 'application/json', body: JSON.stringify(snapshot)}));
  await page.reload();
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await expect(page.locator('.report-detail-content')).not.toContainText('STALE-CORE-ID');
  await assertTabsAboveReport(page, 'Protection Test');
  await page.getByRole('tab', {name: 'PS Test', exact: true}).click();
  await expect(page.locator('.report-detail-content')).toContainText('RPT-PS-001');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.pdf({path: evidence + '/primary-ps.pdf', format: 'A4', preferCSSPageSize: true, printBackground: true});
  await page.screenshot({path: evidence + '/primary.png'});
  await page.unroute(primaryPattern);
  await page.goto('/admin/report/' + fixture.units[1].uniqueId + '?type=primary');
  await expect(page.getByRole('alert')).toContainText('No primary test data found.');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeDisabled();
});

test('failed core loads offer Retry and incomplete saved reports remain printable for review', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const pattern = '**/api/core-tests/report/*';
  await page.route(pattern, route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({error: 'Temporary report failure'})}));
  await page.goto('/admin/report/' + fixture.units[0].uniqueId + '?type=core');
  await expect(page.getByRole('alert')).toContainText('Temporary report failure');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toHaveCount(0);
  await page.unroute(pattern);
  await page.getByRole('button', {name: 'Retry', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  const saved = await api(page.request, 'get', '/core-tests/report/' + fixture.order.jobId);
  saved.reportData[0].testSetup = {};
  await page.route(pattern, route => route.fulfill({contentType: 'application/json', body: JSON.stringify(saved)}));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Some saved report values are missing');
  await expect(page.getByRole('alert')).toContainText('You can still print this report as shown for review.');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await expect(page.locator('.ucr-master-table').first()).toContainText('-');
});

test('separate saved records of the same core type stay distinct and oversized values cannot be silently clipped', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const saved = await api(page.request, 'get', '/core-tests/report/' + fixture.order.jobId);
  const first = {...saved.reportData[0], tableData: [saved.reportData[0].tableData[0]]};
  const second = {...saved.reportData[0], testSetup: {...saved.reportData[0].testSetup, turnsUsed: 27}, tableData: [saved.reportData[0].tableData[19]]};
  saved.reportData = [first, second];
  await page.route('**/api/core-tests/report/*', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(saved)}));
  await page.goto('/admin/report/' + fixture.units[0].uniqueId + '?type=core');
  await expect(page.getByRole('tab', {name: 'Metering Test 1', exact: true})).toBeVisible();
  await page.getByRole('tab', {name: 'Metering Test 2', exact: true}).click();
  await expect(page.locator('.ucr-master-table')).toContainText('27 TURNS');
  await expect(page.locator('.ucr-master-table')).toContainText('RPT-M-020');
  await expect(page.locator('.ucr-master-table')).not.toContainText('RPT-M-001');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.pdf({path: evidence + '/single-core.pdf', format: 'A4', preferCSSPageSize: true, printBackground: true});
  first.tableData = [{...first.tableData[0], internalCoreNo: 'OVERSIZED-'.repeat(500)}];
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('does not fit the A4 sheet');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeDisabled();
});

test('saved vendor and source reading conflicts remain visible and print the saved values for review', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const saved = await api(page.request, 'get', '/core-tests/report/' + fixture.order.jobId);
  const core = saved.reportData[0];
  core.tableData = [core.tableData[0]];
  core.tableData[0].vendorCoreNo = core.tableData[0].internalCoreNo;
  saved.reportData = [core];
  await page.route('**/api/core-tests/report/*', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(saved)}));
  await page.goto('/admin/report/' + fixture.units[0].uniqueId + '?type=core');
  await expect(page.getByRole('alert')).toContainText('An internal core identifier was saved as a vendor core number');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  const row = page.locator('.ucr-master-table tbody tr').filter({hasText: core.tableData[0].internalCoreNo}).first();
  await expect(row.locator('td').nth(1)).toHaveText(core.tableData[0].internalCoreNo);
  core.tableData[0].vendorCoreNo = 'Recorded vendor';
  core.integrityIssues = ['Core ' + core.tableData[0].internalCoreNo + ': saved readings differ from the tested core readings. Review the original test before correcting this report.'];
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('saved readings differ from the tested core readings');
  const printButton = page.getByRole('button', {name: 'Download PDF', exact: true});
  await expect(printButton).toBeEnabled();
  // Capture the browser print call without opening a system dialog.
  await page.evaluate(() => {
    window.reviewPrints = [];
    document.addEventListener('load', event => {
      const frame = event.target;
      if (frame instanceof HTMLIFrameElement && frame.id === 'printWindow' && frame.contentWindow) {
        frame.contentWindow.print = () => { window.reviewPrints.push(frame.contentDocument.body.innerText); };
      }
    }, true);
  });
  await printButton.click();
  await expect.poll(() => page.evaluate(() => window.reviewPrints.length)).toBe(1);
  const printed = await page.evaluate(() => window.reviewPrints[0]);
  expect(printed).toContain('Recorded vendor');
  expect(printed).toContain(core.tableData[0].internalCoreNo);
  expect(printed).not.toContain('You can still print this report');
  await expect(page.getByRole('alert')).toContainText('saved readings differ from the tested core readings');
});

test('a Failed Transformer replacement appears in the current core report with its own tested values', async ({page, request}) => {
  await api(request, 'post', '/auth/login', {employeeId: 'COR001', password: TEST_PASS});
  const batch = await api(request, 'post', '/pre-test-batches/create', {coreType: 'PS', numberOfCores: 1, turns: '27', vendorName: 'Replacement vendor'});
  const newId = batch.readings[0].internalCoreNo;
  const payload = f.buildCoreProtectionPayload({batchId: batch.batchId, coreType: 'PS', isPreTest: true, internalCoreIds: [newId]});
  payload.testSetup.turnsUsed = 27;
  payload.readings[0].value = 0;
  payload.readings[0].measuredMa = [0];
  payload.readings[0].vendorCoreNo = 'Replacement vendor';
  await api(request, 'post', '/protection-tests', payload);
  await api(request, 'patch', '/pre-test-batches/' + batch.batchId, {readings: payload.readings, testSetup: payload.testSetup, testLimits: payload.testLimits});
  await api(request, 'post', '/pre-test-batches/' + batch.batchId + '/approve', {});
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const unit = fixture.units[1], oldId = 'RPT-PS-002';
  const failure = await api(request, 'post', '/failed-transformers', {transformerId: unit._id, transformerUniqueId: unit.uniqueId, orderId: fixture.order._id, coreType: 'PS', failureReason: 'Replacement test fixture', reportedBy: 'Final Tester One', stage: 'SECONDARY_TESTING'});
  await api(request, 'put', '/failed-transformers/' + failure.data._id + '/replace-core', {coreNumber: 3, coreType: 'ps', oldCoreId: oldId, newCoreId: newId});
  const current = await api(request, 'get', '/core-tests/report/' + fixture.order.jobId);
  expect(current.reportData.flatMap(group => group.tableData.map(row => row.internalCoreNo))).not.toContain(oldId);
  const replacement = current.reportData.find(group => group.tableData.some(row => row.internalCoreNo === newId));
  expect(replacement.tableData[0]).toMatchObject({internalCoreNo: newId, vendorCoreNo: 'Replacement vendor', value: 0});
  expect(replacement.testSetup.turnsUsed).toBe(27);
  await openReport(page, 'core', unit);
  const replacementNote = page.getByRole('note', {name: 'Recorded core replacements'});
  await expect(replacementNote).toHaveCount(0);
  await page.getByRole('tab', {name: 'PS Test 2', exact: true}).click();
  await expect(replacementNote).toContainText(oldId + ' replaced by ' + newId);
  await page.getByRole('combobox', {name: 'Replacement row placement', exact: true}).selectOption('separate');
  await expect(page.getByRole('tab', {name: 'PS Test 1', exact: true})).toHaveAttribute('aria-selected', 'true');
  await expect(replacementNote).toBeVisible();
  await page.getByRole('tab', {name: 'Protection Test', exact: true}).click();
  await expect(replacementNote).toHaveCount(0);
  await expect(page.getByRole('combobox', {name: 'Replacement row placement', exact: true})).toHaveCount(0);
  await page.getByRole('tab', {name: 'PS Test 2', exact: true}).click();
  const row = page.locator('.ucr-master-table tbody tr').filter({hasText: newId}).first();
  await expect(row).toContainText('Replacement vendor');
  await expect(row).toContainText('0');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.screenshot({path: 'reports/current-core-replacement.png', fullPage: true});
});

for (const type of ['Metering', 'PS', 'Protection']) for (const occupied of [13, 14]) test(`replacement uses an empty row or a new page with ${occupied} existing rows and ${type} labels`, async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const saved = await api(page.request, 'get', '/core-tests/report/' + fixture.order.jobId);
  const base = structuredClone(saved.reportData.find(group => group.coreType === type));
  base.testSetup.coreMaterial = 'M4CRGO';
  base.testedBy = 'Recorded tester';
  base.tableData = base.tableData.slice(0, occupied);
  const replacement = structuredClone(base);
  const newId = 'REPLACEMENT-' + type.toUpperCase() + '-LAYOUT';
  replacement.tableData = [{internalCoreNo: newId, vendorCoreNo: 'Replacement vendor', value: 0, measuredMa: [0, 1, 2, 3], result: 'P', date: '23/12/2026'}];
  saved.reportData = [base, replacement];
  saved.coreReplacements = [{coreType: type, oldCoreId: 'OLD-' + type.toUpperCase() + '-LAYOUT', newCoreId: newId, uniqueId: fixture.units[0].uniqueId}];
  await page.route('**/api/core-tests/report/*', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(saved)}));
  await page.goto('/admin/report/' + fixture.units[0].uniqueId + '?type=core');
  await expect(page.getByRole('tab', {name: type + ' Test', exact: true})).toBeVisible();
  await expect(page.locator('.ucr-report-canvas-page')).toHaveCount(occupied === 13 ? 1 : 2);
  const panel = page.getByRole('tabpanel');
  await expect(panel).not.toContainText('M4CRGO');
  const headings = page.locator('.ucr-master-table tr').filter({hasText: 'Toroidal Core Testing'});
  const descriptions = page.locator('.ucr-master-table tr').filter({hasText: 'Description-'});
  for (let index = 0; index < await headings.count(); index++) {
    await expect(headings.nth(index).locator('td').last()).toHaveText(type);
    await expect(descriptions.nth(index).locator('td').last()).toHaveText(type);
  }
  await expect(page.locator('.ucr-report-canvas-page').last()).toContainText(newId);
  const placement = page.getByRole('combobox', {name: 'Replacement row placement', exact: true});
  await placement.selectOption('separate');
  await expect(page.getByRole('tab', {name: type + ' Test 2', exact: true})).toBeVisible();
  await page.getByRole('tab', {name: type + ' Test 2', exact: true}).click();
  await expect(page.locator('.ucr-report-canvas-page')).toHaveCount(1);
  await expect(panel).toContainText(newId);
  await placement.selectOption('append');
  await expect(page.getByRole('tab', {name: type + ' Test', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.evaluate(() => {
    window.layoutPrints = [];
    document.addEventListener('load', event => {
      const frame = event.target;
      if (frame instanceof HTMLIFrameElement && frame.id === 'printWindow' && frame.contentWindow) frame.contentWindow.print = () => {window.layoutPrints.push(frame.contentDocument.body.innerText);};
    }, true);
  });
  await page.getByRole('button', {name: 'Download PDF', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.layoutPrints.length)).toBe(1);
  const printed = await page.evaluate(() => window.layoutPrints[0]);
  for (const row of [...base.tableData, ...replacement.tableData]) expect(printed).toContain(row.internalCoreNo);
  expect(printed).not.toContain('M4CRGO');
  expect(printed).not.toContain('Replacement row placement');
  await page.screenshot({path: `reports/replacement-layout-${type}-${occupied}.png`, fullPage: true});
});

test('a legacy Used replacement with identical printed headers shares the current core sheet', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const saved = await api(page.request, 'get', '/core-tests/report/' + fixture.order.jobId);
  const metering = structuredClone(saved.reportData.find(group => group.coreType === 'Metering'));
  const rows = metering.tableData.slice(0, 5);
  const base = {...metering, tableData: rows.slice(0, 3)};
  const latest = {...metering, tableData: [rows[3]]};
  const legacyUsed = {...metering, tableData: [rows[4]]};
  saved.reportData = [base, latest, legacyUsed];
  saved.coreReplacements = [{coreType: 'Metering', oldCoreId: 'REPLACED-OLD', newCoreId: rows[3].internalCoreNo}];
  saved.coreReplacementLayoutTypes = ['Metering'];
  await page.route('**/api/core-tests/report/*', route => route.fulfill({json: saved}));
  await page.goto('/admin/report/' + fixture.units[0].uniqueId + '?type=core');
  await expect(page.getByRole('tab', {name: 'Metering Test', exact: true})).toBeVisible();
  await expect(page.getByRole('tab', {name: 'Metering Test 2', exact: true})).toHaveCount(0);
  for (const row of rows) await expect(page.getByRole('tabpanel')).toContainText(row.internalCoreNo);
  await expect(page.locator('.ucr-report-canvas-page')).toHaveCount(1);
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.getByRole('combobox', {name: 'Replacement row placement', exact: true}).selectOption('separate');
  await expect(page.getByRole('tab', {name: 'Metering Test 3', exact: true})).toBeVisible();
});

test('the current Secondary report prints only assigned cores and excludes stale replaced-core sheets', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const snapshot = await api(page.request, 'get', '/reports/' + fixture.units[0].uniqueId + '?stage=secondary');
  const history = snapshot.data.testHistory.secondary_test;
  const currentId = history.metering_results[0].internalCoreNo;
  const stale = structuredClone(history.metering_results[0]);
  stale.internalCoreNo = 'REPLACED-SECONDARY-CORE';
  stale.coreId = stale.internalCoreNo;
  stale.rows.forEach(row => {row.r100 = ''; row.p100 = ''; row.r25 = ''; row.p25 = '';});
  history.metering_results.push(stale);
  snapshot.data.retestHistory = [{action: 'Core Replaced', coreType: 'metering', oldCoreId: stale.internalCoreNo, newCoreId: currentId}];
  await page.route('**/api/reports/' + fixture.units[0].uniqueId + '*', route => route.fulfill({json: snapshot}));
  await page.goto('/admin/report/' + fixture.units[0].uniqueId + '?type=secondary');
  const main = page.locator('main');
  await expect(page.getByRole('tab', {name: 'Metering Test', exact: true})).toBeVisible();
  await expect(main).toContainText(currentId);
  await expect(main).not.toContainText(stale.internalCoreNo);
  await expect(main).not.toContainText('Metering Core 2');
  await expect(page.locator('.secondary-report-table')).toHaveCount(1);
  await expect(page.locator('.secondary-report-table')).toContainText('0.041');
  await expect(page.getByRole('button', {name: 'Download PDF', exact: true})).toBeEnabled();
  await page.evaluate(() => {
    window.currentCorePrints = [];
    document.addEventListener('load', event => {
      const frame = event.target;
      if (frame instanceof HTMLIFrameElement && frame.id === 'printWindow' && frame.contentWindow) frame.contentWindow.print = () => {window.currentCorePrints.push(frame.contentDocument.body.innerText);};
    }, true);
  });
  await page.getByRole('button', {name: 'Download PDF', exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.currentCorePrints.length)).toBe(1);
  const printed = await page.evaluate(() => window.currentCorePrints[0]);
  expect(printed).toContain(currentId);
  expect(printed).not.toContain(stale.internalCoreNo);
});

test('View Orders shows one completion bar per stage and totals stay stable when transformers are searched', async ({page}) => {
  await loginViaUI(page, 'ADM001');
  const units = await api(page.request, 'get', '/transformers/order/' + fixture.order._id);
  await page.route('**/api/transformers/order/' + fixture.order._id, route => route.fulfill({json: units.map(unit => ({...unit, currentStage: 'primary', testHistory: {core_test: {status: 'Completed'}, secondary_test: {status: 'Completed'}, primary_test: {status: 'In Progress'}, final_test: {status: 'Pending'}}}))}));
  await adminPage(page, 'Orders & Stock', 'View Orders', 'Orders List');
  await page.getByPlaceholder('Search by Order ID, Client Name, or Transformer').fill(fixture.order.jobId);
  await page.locator('main [id^="order-"]').getByRole('button', {name: 'View', exact: true}).click();
  const progress = page.getByRole('region', {name: 'Testing Progress Tracking', exact: true});
  const summary = page.getByRole('region', {name: 'Transformer testing summary', exact: true});
  const metric = label => summary.locator('.order-summary-metric').filter({hasText: label}).locator('strong');
  await expect(metric('In progress')).toHaveText('20');
  await expect(metric('Not started')).toHaveText('0');
  await expect(progress.getByRole('progressbar')).toHaveCount(4);
  for (const [label, completed] of [['Core Testing', 20], ['After Secondary Testing', 20], ['After Primary Testing', 0], ['CT Final Test', 0]]) {
    await expect(progress.getByRole('progressbar', {name: label, exact: true})).toHaveAttribute('aria-valuenow', String(completed));
    await expect(progress.getByRole('progressbar', {name: label, exact: true})).toHaveAttribute('aria-valuemax', '20');
  }
  await expect(page.getByText('Remaining State of Testing', {exact: true})).toHaveCount(0);
  await page.getByPlaceholder('By Transformer Id').fill('NO-MATCH');
  await expect(page.getByText('No transformers found', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'View Core Testing Report', exact: true})).toBeEnabled();
  await expect(metric('In progress')).toHaveText('20');
  await progress.scrollIntoViewIfNeeded();
  await page.screenshot({path: 'reports/order-progress-desktop.png', fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  await progress.scrollIntoViewIfNeeded();
  expect(await progress.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(progress.getByRole('progressbar')).toHaveCount(4);
  await page.screenshot({path: 'reports/order-progress-mobile.png', fullPage: true});
});

test('pending CT reports stay disabled and PT orders retain their own testing stages', async ({page, request}) => {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  for (const type of ['CT', 'PT']) {
    const created = await api(request, 'post', '/create-order', type === 'CT' ? f.buildCTOrderPayload({quantity: 1, bypassApproval: true}) : f.buildPTOrderPayload({quantity: 1, bypassApproval: true}));
    await loginViaUI(page, 'ADM001');
    await adminPage(page, 'Orders & Stock', 'View Orders', 'Orders List');
    await page.getByPlaceholder('Search by Order ID, Client Name, or Transformer').fill(created.jobId);
    const orderCard = page.locator('main [id^="order-"]').filter({hasText: created.jobId});
    await expect(orderCard).toHaveCount(1);
    await orderCard.getByRole('button', {name: 'View', exact: true}).click();
    const coreReport = page.getByRole('button', {name: 'View Core Testing Report', exact: true});
    if (type === 'CT') await expect(coreReport).toBeDisabled();
    else {
      await expect(coreReport).toHaveCount(0);
      await expect(page.getByRole('columnheader', {name: 'PT Final Testing', exact: true})).toBeVisible();
      const progress = page.getByRole('region', {name: 'Testing Progress Tracking', exact: true});
      await expect(progress.getByRole('progressbar')).toHaveCount(1);
      await expect(progress.getByRole('progressbar', {name: 'PT Final Testing', exact: true})).toHaveAttribute('aria-valuenow', '0');
    }
  }
});

test('legacy blank order classes are marked unspecified and tested Protection class is labelled separately', async ({page, request}) => {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  const created = await api(request, 'post', '/create-order', f.buildCTOrderPayload({quantity: 1, bypassApproval: true, coreDetails: [
    {coreType: 'Metering', accuracyClass: '0.1'}, {coreType: 'PS', accuracyClass: ''}, {coreType: 'Protection', accuracyClass: ''},
  ]}));
  const order = (await api(request, 'get', '/allorders')).find(item => item.jobId === created.jobId);
  const units = await api(request, 'get', '/transformers/order/' + order._id);
  await page.route('**/api/transformers/order/' + order._id, route => route.fulfill({json: units.map(unit => ({...unit, testHistory: {secondary_test: {protection_results: [{internalCoreNo: 'P-TESTED', protectionClass: '5P'}], ps_results: [{internalCoreNo: 'PS-TESTED'}]}}}))}));
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Orders & Stock', 'View Orders', 'Orders List');
  await page.getByPlaceholder('Search by Order ID, Client Name, or Transformer').fill(created.jobId);
  await page.locator('main [id^="order-"]').filter({hasText: created.jobId}).getByRole('button', {name: 'View', exact: true}).click();
  const classCell = number => page.getByRole('row').filter({has: page.getByRole('cell', {name: 'Core ' + number, exact: true})}).getByRole('cell').nth(2);
  await expect(classCell(1)).toHaveText('0.1');
  await expect(classCell(2)).toHaveText('Not specified');
  await expect(classCell(3)).toContainText('Tested as 5P; order class not recorded');
  expect((await api(page.request, 'get', '/orders/' + order._id)).data.coreDetails.map(core => core.accuracyClass)).toEqual(['0.1', '', '']);
});
