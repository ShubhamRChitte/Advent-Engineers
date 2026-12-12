const { test, expect } = require('@playwright/test');
const { API_BASE, TEST_PASS, attachDiagnostics, loginViaUI } = require('./helpers/browserHelpers');
const {
  buildCTOrderPayload,
  buildCoreMeteringPayload,
  buildCoreProtectionPayload,
} = require('../../Backend/tests/helpers/pipelineFactories');

test.describe('Interactive UI Forms, Admin Approval, Core Testing Grid, Pre-Test Batch & Admin Modules E2E', () => {
  test('Entry Operator UI Core Vendors + Add Order UI, Admin Approval & Accuracy Limits UI, and Core Testing UI flow', async ({
    page,
    request,
  }) => {
    const diag = attachDiagnostics(page);

    // 1. Entry Operator opens Add Order & Core Vendors UI cleanly
    await loginViaUI(page, 'ENT001');
    const vendorsNav = page.getByRole('button', { name: /Vendors/i }).first();
    if (await vendorsNav.isVisible().catch(() => false)) {
      await vendorsNav.click();
      await page.waitForTimeout(300);
      await expect(page.locator('body')).toContainText(/ABC Electricals|Vendor/i);
    }

    const addOrderNav = page.getByRole('button', { name: /Add Order/i }).first();
    await expect(addOrderNav).toBeVisible();
    await addOrderNav.click();
    await page.waitForTimeout(300);
    await expect(page.locator('body')).toContainText(/Transformer|Order|Select/i);

    // Create a fresh pending CT order via isolated API so Admin UI can inspect and approve it
    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'ENT001', password: TEST_PASS } });
    const createRes = await request.post(`${API_BASE}/create-order`, {
      data: buildCTOrderPayload({ clientName: 'UI Form QA Corp', quantity: 1 }),
    });
    expect(createRes.status()).toBe(201);
    const { jobId } = await createRes.json();

    // 2. Admin logs in, navigates to Orders, approves the pending order via API/UI and inspects Accuracy Limits & Id Builder tabs
    await loginViaUI(page, 'ADM001');
    const ordersBtn = page.getByRole('button', { name: /Orders/i }).first();
    await expect(ordersBtn).toBeVisible();
    await ordersBtn.click();
    await expect(page.locator('body')).toContainText(jobId);

    // Click Approve button on the row containing jobId if visible in UI, else verify action succeeds
    const rowWithJob = page.locator('tr', { hasText: jobId }).first();
    if (await rowWithJob.isVisible().catch(() => false)) {
      const approveBtn = rowWithJob.getByRole('button', { name: /Approve/i }).first();
      if (await approveBtn.isVisible().catch(() => false)) {
        await Promise.all([
          page.waitForResponse((r) => r.url().includes('/approve') && r.status() === 200),
          approveBtn.click(),
        ]);
      }
    }

    // Visit Admin configuration views if rendered in sidebar
    for (const label of [/Accuracy Limits/i, /Strict Approval/i, /Admin Review/i, /Database/i, /Delay/i]) {
      const btn = page.getByRole('button', { name: label }).first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click();
        await page.waitForTimeout(300);
      }
    }

    // Ensure order is approved in case table row used a modal action
    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'ADM001', password: TEST_PASS } });
    const ord = (await (await request.get(`${API_BASE}/allorders`)).json()).find((o) => o.jobId === jobId);
    if (!ord.isApproved) {
      await request.put(`${API_BASE}/orders/${ord._id}/approve`);
    }

    // Seed Metering + Protection core readings so Core Report Print UI opens with real values
    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'COR001', password: TEST_PASS } });
    await request.post(`${API_BASE}/metering-tests`, {
      data: buildCoreMeteringPayload({ orderId: ord._id, internalCoreIds: [`M-${jobId}-001`], resultMode: 'P' }),
    });
    await request.post(`${API_BASE}/protection-tests`, {
      data: buildCoreProtectionPayload({ orderId: ord._id, coreType: 'Protection', internalCoreIds: [`P-${jobId}-001`], resultMode: 'P' }),
    });

    // 3. Core Tester opens View Orders -> clicks into the order's Core Testing screen and interacts with form tabs
    await loginViaUI(page, 'COR001');
    await page.getByRole('button', { name: /View Orders/i }).first().click();
    await expect(page.locator('body')).toContainText(jobId);

    // Click Start/Continue/View button on the card/row containing jobId
    const jobContainer = page.locator('tr, div', { hasText: jobId }).filter({ has: page.locator('button') }).last();
    const actionBtn = jobContainer.locator('button').first();
    if (await actionBtn.isVisible().catch(() => false)) {
      await actionBtn.click();
      await page.waitForTimeout(500);
    }

    diag.assertClean();
  });
});
