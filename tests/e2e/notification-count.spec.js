const {test, expect} = require('@playwright/test');
const {api, loginViaUI, TEST_PASS} = require('./helpers/browserHelpers');
const {buildCTOrderPayload} = require('../../Backend/tests/helpers/pipelineFactories');

const unreadResponse = response => response.url().endsWith('/api/notifications/unread-count') && response.request().method() === 'GET';
const bellSelector = '.app-responsive-header button[aria-label="Notifications"]';

test('notification bell shows the unread total and refreshes after reading, deleting and new assignments', async ({page, request}) => {
  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  for (let index = 0; index < 3; index++) {
    await api(request, 'post', '/create-order', buildCTOrderPayload({quantity: 1, bypassApproval: true, clientName: 'Unread bell fixture ' + index}));
  }
  await api(request, 'post', '/auth/login', {employeeId: 'COR001', password: TEST_PASS});
  expect((await api(request, 'get', '/notifications/unread-count')).count).toBe(3);
  await loginViaUI(page, 'COR001');
  const bell = page.locator(bellSelector);
  const badge = bell.locator('[data-slot="notification-unread-count"]');
  await expect(badge).toHaveText('3');
  await expect(bell).toHaveAccessibleDescription('3 unread notifications');

  const openedCount = page.waitForResponse(unreadResponse);
  await bell.click();
  await openedCount;
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('button', {name: 'Mark read', exact: true})).toHaveCount(3);
  const markedCount = page.waitForResponse(unreadResponse);
  await panel.getByRole('button', {name: 'Mark read', exact: true}).first().click();
  expect((await (await markedCount).json()).count).toBe(2);
  await expect(badge).toHaveText('2');
  expect((await api(request, 'get', '/notifications/unread-count')).count).toBe(2);

  const unreadCard = panel.locator('[data-slot="card"]').filter({has: page.getByRole('button', {name: 'Mark read', exact: true})}).first();
  const deletedCount = page.waitForResponse(unreadResponse);
  await unreadCard.getByRole('button', {name: 'Remove notification', exact: true}).click();
  expect((await (await deletedCount).json()).count).toBe(1);
  await expect(badge).toHaveText('1');

  const clearedCount = page.waitForResponse(unreadResponse);
  await panel.getByRole('button', {name: 'Mark all as read', exact: true}).click();
  expect((await (await clearedCount).json()).count).toBe(0);
  await expect(badge).toHaveText('0');
  await panel.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(bell).toHaveAccessibleDescription('0 unread notifications');

  await api(request, 'post', '/auth/login', {employeeId: 'ADM001', password: TEST_PASS});
  await api(request, 'post', '/create-order', buildCTOrderPayload({quantity: 1, bypassApproval: true, clientName: 'New unread assignment'}));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(badge).toHaveText('1');
});

test('the unread badge works when the list fails and fits large totals on narrow screens', async ({page}) => {
  let count = 7;
  let countFails = false;
  await page.route('**/api/notifications', route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({error: 'Notification list unavailable'})}));
  await page.route('**/api/notifications/unread-count', route => route.fulfill({status: countFails ? 503 : 200, contentType: 'application/json', body: JSON.stringify(countFails ? {error: 'Count unavailable'} : {success: true, count})}));
  await loginViaUI(page, 'COR001');
  const bell = page.locator(bellSelector);
  const badge = bell.locator('[data-slot="notification-unread-count"]');
  await expect(badge).toHaveText('7');
  await bell.click();
  await expect(page.getByRole('dialog')).toContainText('Unable to load notifications.');
  await expect(badge).toHaveText('7');
  await page.getByRole('dialog').getByRole('button', {name: 'Close', exact: true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  count = 1234;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(badge).toHaveText('99+');
  await expect(bell).toHaveAttribute('title', '1234 unread notifications');
  await expect(bell).toHaveAccessibleDescription('1234 unread notifications');
  await expect(badge).toHaveCSS('background-color', 'rgb(220, 38, 38)');
  await page.setViewportSize({width: 320, height: 800});
  const bounds = await badge.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  expect(await badge.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({path: 'reports/notification-count-mobile.png'});

  countFails = true;
  const failedCount = page.waitForResponse(unreadResponse);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect((await failedCount).status()).toBe(503);
  await expect(badge).toHaveText('99+');
  countFails = false;
  count = 0;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(badge).toHaveText('0');
  await expect(badge).toHaveCSS('background-color', 'rgb(241, 245, 249)');
});

test('the panel snapshot keeps unread messages and the bell consistent even when an older count response arrives later', async ({page}) => {
  const notifications = [1, 2].map(index => ({_id: '00000000000000000000000' + index, type: 'ASSIGNMENT', message: 'Unread consistency fixture ' + index, createdAt: new Date().toISOString(), isRead: false}));
  await page.route('**/api/notifications/unread-count', async route => {
    await new Promise(resolve => setTimeout(resolve, 200));
    return route.fulfill({contentType: 'application/json', body: JSON.stringify({success: true, count: 0})});
  });
  await page.route('**/api/notifications', route => route.fulfill({contentType: 'application/json', body: JSON.stringify({success: true, notifications, unreadCount: notifications.filter(notification => !notification.isRead).length})}));
  await page.route('**/api/notifications/*/read', route => {
    const id = route.request().url().split('/').at(-2);
    notifications.find(notification => notification._id === id).isRead = true;
    return route.fulfill({contentType: 'application/json', body: JSON.stringify({success: true})});
  });
  await loginViaUI(page, 'COR001');
  const bell = page.locator(bellSelector), badge = bell.locator('[data-slot="notification-unread-count"]');
  await expect(badge).toHaveText('2');
  await bell.click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('button', {name: 'Mark read', exact: true})).toHaveCount(2);
  await panel.getByRole('button', {name: 'Mark read', exact: true}).first().click();
  await expect(badge).toHaveText('1');
  await expect(panel.getByRole('button', {name: 'Mark read', exact: true})).toHaveCount(1);
  const countResponse = page.waitForResponse(unreadResponse);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await countResponse;
  await expect(badge).toHaveText('1');
  // Opening the panel obtains the current list/count snapshot again.
  await panel.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(panel).toHaveCount(0);
  await bell.click();
  await expect(badge).toHaveText('1');
  await expect(page.getByRole('dialog').getByRole('button', {name: 'Mark read', exact: true})).toHaveCount(1);
});
