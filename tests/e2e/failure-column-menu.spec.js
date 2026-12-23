const {test, expect} = require('@playwright/test');
const {loginViaUI} = require('./helpers/browserHelpers');

for (const section of ['Failed Cores', 'Failed Transformers']) test(`${section} column menu aligns checks and preserves selection`, async ({page}) => {
  const order = {_id: '612345678901234567890001', jobId: 'ORD-COLUMNS', clientName: 'Column layout', coreDetails: [{coreType: 'Metering', accuracyClass: '0.5'}]};
  await page.route(url => ['/api/failed-cores', '/api/failed-transformers'].includes(url.pathname), route => {
    const core = {_id: '612345678901234567890002', orderId: order._id, jobId: order.jobId, clientName: order.clientName, internalCoreNo: 'M-COLUMN', vendorCoreNo: 'Vendor', coreType: 'METERING', status: 'FAILED', failureReason: 'Test reading', failureStage: 'SECONDARY_TEST', failedAt: '2026-12-23T10:00:00Z'};
    const transformer = {_id: '612345678901234567890003', orderId: order, jobNumber: order.jobId, clientName: order.clientName, transformerUniqueId: 'TR-COLUMNS-001', transformerId: {_id: '612345678901234567890004', uniqueId: 'TR-COLUMNS-001', testHistory: {}}, coreType: 'Metering', stage: 'SECONDARY_TESTING', status: 'FAILED', failureReason: 'Test reading', date: '2026-12-23T10:00:00Z'};
    return route.fulfill({json: {success: true, data: [new URL(route.request().url()).pathname.endsWith('failed-cores') ? core : transformer]}});
  });
  await loginViaUI(page, 'ADM001');
  await page.getByRole('button', {name: 'Failures & Alerts', exact: true}).click();
  await page.getByRole('button', {name: section, exact: true}).click();
  const trigger = page.getByRole('button', {name: 'Columns', exact: true}).first();
  await trigger.click();
  const menu = page.getByRole('menu', {name: 'Columns', exact: true});
  const item = menu.getByRole('menuitemcheckbox', {name: 'Core Type', exact: true});
  await expect(item).toBeChecked();
  const spacing = await item.evaluate(element => {
    const indicator = element.firstElementChild.getBoundingClientRect();
    const text = document.createRange();
    text.selectNode(element.lastChild);
    return {indicatorRight: indicator.right, textLeft: text.getBoundingClientRect().left};
  });
  expect(spacing.textLeft - spacing.indicatorRight).toBeGreaterThanOrEqual(8);
  await item.click();
  await expect(item).not.toBeChecked();
  await expect(menu).toBeVisible();
  await expect(page.getByRole('columnheader', {name: 'Core Type', exact: true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.reload();
  await trigger.click();
  await expect(item).not.toBeChecked();
  await item.focus();
  await page.keyboard.press('Space');
  await expect(item).toBeChecked();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width: 390, height: 844});
  await trigger.click();
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({path: `reports/${section.toLowerCase().replaceAll(' ', '-')}-columns.png`, fullPage: true});
});
