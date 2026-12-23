const { test, expect } = require('@playwright/test');
const { api, loginViaUI, adminPage } = require('./helpers/browserHelpers');
const { buildCTOrderPayload } = require('../../Backend/tests/helpers/pipelineFactories');

test('login preserves the password when toggling visibility and announces failures', async ({ page }) => {
  await page.goto('/');
  const employee = page.getByLabel('Employee ID', {exact: true}), password = page.getByLabel('Password', {exact: true});
  await expect(employee).toBeFocused();
  await expect(employee).toHaveAttribute('autocomplete', 'username');
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  await employee.fill('invalid-employee');
  await password.fill('visible-only-when-requested');
  for (const width of [1280, 390]) {
    await page.setViewportSize({width, height:900});
    const spacing = await password.evaluate(field => {
      const input = field.getBoundingClientRect(), toggle = field.parentElement.querySelector('button').getBoundingClientRect();
      return {contentRight:input.right - parseFloat(getComputedStyle(field).paddingRight), toggleLeft:toggle.left, toggleRight:toggle.right, inputRight:input.right};
    });
    expect(spacing.toggleLeft).toBeGreaterThanOrEqual(spacing.contentRight);
    expect(spacing.toggleRight).toBeLessThanOrEqual(spacing.inputRight);
  }
  await page.getByRole('button', {name: 'Show password', exact: true}).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', {name: 'Hide password', exact: true}).click();
  await expect(password).toHaveValue('visible-only-when-requested');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', {name: 'Login', exact: true}).click();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('saved employee filters can be cleared without logging out', async ({ page }) => {
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Database & Admin', 'Employees', 'Employee Management');
  const allEmployees = await api(page.request, 'get', '/auth/all-employees?paginated=true&limit=20&status=all');
  const rows = page.locator('tbody tr');
  const search = page.getByLabel('Search employees', {exact: true});
  const status = page.getByRole('combobox', {name: 'Employee status', exact: true});
  const clear = page.getByRole('button', {name: 'Clear filters', exact: true});
  await expect(rows).toHaveCount(allEmployees.users.length);

  await search.fill('ADM001');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('ADM001');
  await expect(page.getByText('Showing 1 of 1 matching employees.', {exact: true})).toBeVisible();
  await expect(page).toHaveURL(/employee-search=ADM001/);

  const queries = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/auth/all-employees')) queries.push(url.searchParams.get('search'));
  });
  await page.reload();
  await expect(search).toHaveValue('ADM001');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('ADM001');
  expect(queries.length).toBeGreaterThan(0);
  expect(queries.every(value => value === 'ADM001')).toBe(true);

  await clear.click();
  await expect(search).toHaveValue('');
  await expect(status).toHaveText('All statuses');
  await expect(rows).toHaveCount(allEmployees.users.length);
  await expect(page.getByText('Showing ' + allEmployees.users.length + ' of ' + allEmployees.totalCount + ' employees.', {exact: true})).toBeVisible();
  await expect(clear).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get('employee-search')).toBe('');

  await search.fill('ADM001');
  await status.click();
  await page.getByRole('option', {name: 'Inactive', exact: true}).click();
  await expect(page.getByText('No employees match your filters.', {exact: true})).toBeVisible();
  await clear.click();
  await expect(search).toHaveValue('');
  await expect(status).toHaveText('All statuses');
  await expect(rows).toHaveCount(allEmployees.users.length);
  await page.reload();
  await expect(search).toHaveValue('');
  await expect(status).toHaveText('All statuses');
  await expect(rows).toHaveCount(allEmployees.users.length);
  await expect(page.getByRole('button', {name: /log ?out/i})).toBeVisible();
});

test('employee filters, a wider employee form and vendor search give useful feedback', async ({ page }) => {
  await loginViaUI(page, 'ADM001');
  await adminPage(page, 'Database & Admin', 'Employees', 'Employee Management');
  await page.getByRole('searchbox', {name: 'Search employees', exact: true}).fill('Secondary Tester One');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('SEC001');
  await page.getByRole('combobox', {name: 'Employee status'}).click();
  await page.getByRole('option', {name: 'Inactive', exact: true}).click();
  await expect(page.getByText('No employees match your filters.', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Add Employee', exact: true}).click();
  const form = page.getByRole('dialog');
  expect((await form.boundingBox()).width).toBeGreaterThan(700);
  await expect(form.getByText('Optional skills and experience', {exact: true})).toBeVisible();
  await expect(form.getByText('Transformer Skills', {exact: true})).toBeHidden();
  const departments = form.getByLabel('Departments *', {exact:true});
  expect(Math.abs((await departments.boundingBox()).height - (await form.getByLabel('Designation *', {exact:true}).boundingBox()).height)).toBeLessThanOrEqual(1);
  await departments.click();
  const choices = page.getByRole('menu', {name:'Departments', exact:true});
  await choices.getByRole('menuitemcheckbox', {name:'Core Test', exact:true}).click();
  await choices.getByRole('menuitemcheckbox', {name:'Secondary Test', exact:true}).click();
  await expect(choices.getByRole('menuitemcheckbox', {name:'Core Test', exact:true})).toBeChecked();
  await expect(choices.getByRole('menuitemcheckbox', {name:'Secondary Test', exact:true})).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(departments).toContainText('Core Test, Secondary Test');
  await page.screenshot({path:'reports/ui-audit-2026-12-18/completion/employee-departments-desktop.png'});
  await page.setViewportSize({width:390, height:844});
  await departments.click();
  const menuBounds = await choices.boundingBox();
  expect(menuBounds.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(391);
  const coreChoice = choices.getByRole('menuitemcheckbox', {name:'Core Test', exact:true});
  await coreChoice.focus();
  await page.keyboard.press('Space');
  await expect(coreChoice).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(departments).toContainText('Secondary Test');
  await expect(departments).not.toContainText('Core Test');
  await page.screenshot({path:'reports/ui-audit-2026-12-18/completion/employee-departments-phone.png'});
  await page.setViewportSize({width:1280, height:900});
  await form.getByRole('button', {name: 'Cancel', exact: true}).click();
  await loginViaUI(page, 'ENT001');
  await page.getByRole('button', {name: /Manage Vendors/}).click();
  const vendors = (await api(page.request, 'get', '/core-vendors')).data;
  await page.getByRole('textbox', {name: 'Search vendors'}).fill('no matching vendor');
  await expect(page.getByText('No vendors match your search.', {exact: true})).toBeVisible();
  await page.getByRole('textbox', {name: 'Search vendors'}).fill(String(vendors[0].vendor_no));
  await expect(page.locator('tbody')).toContainText(vendors[0].vendor_name);
  await page.getByRole('button', {name: 'Register Vendor', exact: true}).click();
  await page.getByLabel('Vendor No *', {exact: true}).fill(String(vendors[0].vendor_no));
  await page.getByLabel('Vendor Name *', {exact: true}).fill('Duplicate number check');
  await page.getByRole('dialog').getByRole('button', {name: 'Register Vendor', exact: true}).click();
  await expect(page.getByRole('alert')).toHaveText('This vendor number is already registered.');
});

test('report period filters client totals and orders and rejects reversed custom dates', async ({ page }) => {
  await loginViaUI(page, 'ADM001');
  const name = 'UX date period browser';
  await api(page.request, 'post', '/create-order', buildCTOrderPayload({quantity: 1, clientName: name, bypassApproval: true}));
  await adminPage(page, 'Reports & Tracking', 'Internal Reports', 'Client Reports');
  await page.getByRole('button', {name: 'Custom Range', exact: true}).click();
  await page.getByLabel('From Date', {exact: true}).fill('1901-01-01');
  await page.getByLabel('To Date', {exact: true}).fill('1900-01-01');
  await expect(page.getByRole('alert')).toContainText('From on or before To');
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel('From Date', {exact: true}).fill(today);
  await page.getByLabel('To Date', {exact: true}).fill(today);
  const client = page.getByRole('heading', {name, exact: true});
  await expect(client).toBeVisible();
  await page.locator('[data-slot="card"]').filter({has: client}).getByRole('button', {name: 'View Reports', exact: true}).click();
  await expect(page.getByRole('heading', {name, exact: true})).toBeVisible();
  await expect(page.getByText('1', {exact: true}).first()).toBeVisible();
  await page.getByRole('button', {name: 'Back to Clients', exact: true}).click();
  await page.getByLabel('From Date', {exact: true}).fill('1900-01-01');
  await page.getByLabel('To Date', {exact: true}).fill('1900-01-01');
  await expect(client).toHaveCount(0);
  await expect(page.getByText('No clients found', {exact: true})).toBeVisible();
});

test('empty stock offers the existing batch workflow with the requested type and quantity', async ({ page }) => {
  await loginViaUI(page, 'ADM001');
  const made = await api(page.request, 'post', '/create-order', buildCTOrderPayload({quantity: 1, clientName: 'UX stock creation', bypassApproval: true}));
  await loginViaUI(page, 'COR001');
  await page.locator('nav').getByRole('button', {name: 'Core Assignment', exact: true}).click();
  await page.getByPlaceholder('Search Job ID, Client, Transformer Name...').fill(made.jobId);
  await page.route('**/ready-transformers/available*', route => route.fulfill({status: 200, contentType: 'application/json', body: '[]'}));
  await page.getByRole('heading', {name: 'PS', exact: true}).locator('../..').getByRole('button', {name: 'Ready Stock', exact: true}).click();
  await expect(page.getByRole('dialog')).toContainText('No approved PS stock');
  await page.getByRole('button', {name: 'Create pre-test batch', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Create Pre-Test Batch', exact: true})).toBeVisible();
  await expect(page.getByPlaceholder('10', {exact: true})).toHaveValue('1');
  await expect(page.getByRole('combobox').nth(1)).toContainText('PS Class');
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Active Core Testing Orders', exact: true})).toBeVisible();
});
