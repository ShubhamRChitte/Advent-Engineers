const { test, expect } = require('@playwright/test');
const { api, loginViaUI, attachDiagnostics, TEST_PASS } = require('./helpers/browserHelpers');

test('tester panel switcher supports assigned CT and PT panels, keyboard selection and narrow screens', async ({ page, request }) => {
  const diagnostics = attachDiagnostics(page);
  await api(request, 'post', '/auth/login', { employeeId: 'ADM001', password: TEST_PASS });
  const created = await api(request, 'post', '/auth/add-employee', {
    fullName: 'Panel Switcher Tester',
    mobileNumber: '9012345678',
    emailId: 'panel-switcher@advent.test',
    password: TEST_PASS,
    designation: 'Tester',
    departments: ['Core Test', 'Secondary Test', 'Primary Test', 'Final Test', 'PT Test', 'PT Pretest'],
    dateOfJoining: '2026-01-01',
    employmentType: 'Permanent',
    transformerSkills: { canTestCT: true, canTestPT: true }
  });
  await loginViaUI(page, created.employeeId);
  const switcher = page.locator('#tester-panel');
  await expect(switcher).toHaveAccessibleName('Switch testing panel');
  await expect(switcher).toHaveText('Core Testing Panel');
  await switcher.click();
  const menu = page.getByRole('listbox');
  await expect(menu.getByRole('option')).toHaveCount(6);
  await expect(menu.getByRole('option', { name: 'Final Testing Panel', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('option', { name: 'Heating Operator Panel', exact: true })).toHaveCount(0);
  await menu.getByRole('option', { name: 'CT Final Test Panel', exact: true }).click();
  await expect(switcher).toHaveText('CT Final Test Panel');
  await expect(page.getByRole('heading', { name: 'CT Final Test Panel', exact: true })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('role')).toBe('final-tester');
  await expect(page.getByRole('heading', { name: 'Final Testing Hub', exact: true })).toBeVisible();

  await switcher.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await page.keyboard.press('End');
  await expect(menu.getByRole('option', { name: 'PT Pretesting Panel', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('option', { name: 'PT Final Testing Panel', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(switcher).toHaveText('PT Final Testing Panel');
  await expect(page.getByRole('heading', { name: 'PT Final Testing Dashboard', exact: true })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('role')).toBe('pt-tester');

  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await switcher.click();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('option', { name: 'PT Final Testing Panel', exact: true })).toHaveAttribute('data-state', 'checked');
    for (const element of [switcher, menu, page.locator('.app-responsive-header')]) {
      const bounds = await element.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    }
    for (const option of await menu.getByRole('option').all()) {
      expect((await option.boundingBox()).height).toBeGreaterThanOrEqual(40);
    }
    if (width === 1440 || width === 390) await page.screenshot({ path: 'reports/panel-switcher/menu-' + width + '.png' });
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(switcher).toBeFocused();
  }
  await loginViaUI(page, 'COR001');
  await expect(switcher).toHaveCount(0);
  diagnostics.assertClean();
});
