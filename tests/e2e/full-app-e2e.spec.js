const { test, expect } = require('@playwright/test');
const { API_BASE, TEST_PASS, attachDiagnostics, loginViaUI } = require('./helpers/browserHelpers');
const {
  buildCTOrderPayload,
  buildPTOrderPayload,
  buildCoreMeteringPayload,
  buildCoreProtectionPayload,
  buildMeteringResultBlocks,
  buildProtectionResults,
  buildPSResults,
  buildHeatingRecordPayload,
  buildFinalElectricalPayload,
} = require('../../Backend/tests/helpers/pipelineFactories');

test.describe('Advent Engineers End-to-End Isolated Browser Pipeline Verification', () => {
  test('Entry Operator login, Admin dashboard, Order approval, Core Testing UI, and Final Report rendering run cleanly against isolated backend', async ({
    page,
    request,
  }) => {
    const diag = attachDiagnostics(page);

    // 1. Verify UI login as Entry Operator -> Admin Approval flow
    await loginViaUI(page, 'ENT001');
    await expect(page.locator('body')).toContainText(/Order|Entry|Create/i);

    // Create a CT Order via isolated test API as ENT001 (so we can approve it live via Admin UI / verify full pipeline)
    const entLogin = await request.post(`${API_BASE}/auth/login`, {
      data: { employeeId: 'ENT001', password: TEST_PASS },
    });
    expect(entLogin.ok()).toBeTruthy();

    const createOrderRes = await request.post(`${API_BASE}/create-order`, {
      data: buildCTOrderPayload({
        clientName: 'E2E Automated Grid Client',
        quantity: 1,
      }),
    });
    expect(createOrderRes.status()).toBe(201);
    const { jobId } = await createOrderRes.json();

    // 2. Log in as Admin via UI -> verify Admin Dashboard & Orders list show the new order
    await loginViaUI(page, 'ADM001');
    await expect(page.locator('body')).toContainText(/Dashboard|Orders|Admin/i);

    // Navigate to Orders view if button/tab is visible and check order presence + approve via UI or API
    const ordersTab = page.getByRole('button', { name: /Orders/i }).first();
    if (await ordersTab.isVisible().catch(() => false)) {
      await ordersTab.click();
      await page.waitForTimeout(500);
      await expect(page.locator('body')).toContainText(jobId);
    }

    // Approve order via isolated API (as Admin context) & create a Pre-Test Batch so Core Testing UI has both
    await request.post(`${API_BASE}/auth/login`, {
      data: { employeeId: 'ADM001', password: TEST_PASS },
    });
    const ordersList = await (await request.get(`${API_BASE}/allorders`)).json();
    const order = ordersList.find((o) => o.jobId === jobId);
    expect(order).toBeTruthy();

    const approveRes = await request.put(`${API_BASE}/orders/${order._id}/approve`);
    expect(approveRes.ok()).toBeTruthy();

    // 3. Log in as Core Tester in UI -> open View Orders, Core Assignment, Ready Stock & Failed Cores
    await loginViaUI(page, 'COR001');
    await expect(page.locator('body')).toContainText(/Core Testing Dashboard/i);

    const viewOrdersBtn = page.getByRole('button', { name: /View Orders/i }).first();
    await expect(viewOrdersBtn).toBeVisible();
    await viewOrdersBtn.click();
    await expect(page.locator('body')).toContainText(jobId);

    for (const label of [/Core Assignment/i, /Ready Stock/i, /Failed Cores/i, /View Orders/i]) {
      const nav = page.getByRole('button', { name: label }).first();
      if (await nav.isVisible().catch(() => false)) {
        await nav.click();
        await page.waitForTimeout(300);
      }
    }

    // Complete CT pipeline via APIs through Final so Report page can be rendered in Admin UI
    await request.post(`${API_BASE}/auth/login`, {
      data: { employeeId: 'COR001', password: TEST_PASS },
    });
    const mId = `M-${jobId}-001`;
    const pId = `P-${jobId}-001`;
    const psId = `PS-${jobId}-001`;
    await request.post(`${API_BASE}/metering-tests`, {
      data: buildCoreMeteringPayload({ orderId: order._id, internalCoreIds: [mId], resultMode: 'P' }),
    });
    await request.post(`${API_BASE}/protection-tests`, {
      data: buildCoreProtectionPayload({ orderId: order._id, coreType: 'Protection', internalCoreIds: [pId], resultMode: 'P' }),
    });
    await request.post(`${API_BASE}/protection-tests`, {
      data: buildCoreProtectionPayload({ orderId: order._id, coreType: 'PS', internalCoreIds: [psId], resultMode: 'P' }),
    });
    await request.put(`${API_BASE}/core-tests/approve/${order._id}`);

    const units = await (await request.get(`${API_BASE}/orders/${order._id}/transformers`)).json();
    const unit = units[0];

    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'SEC001', password: TEST_PASS } });
    await request.post(`${API_BASE}/transformer-secondary-metering-tests`, {
      data: { uniqueId: unit.uniqueId, orderId: order._id, coreId: mId, tester: 'Secondary Tester One', status: 'Pass', metering_results: buildMeteringResultBlocks({ pass: true }) },
    });
    await request.post(`${API_BASE}/transformer-secondary-protection-tests`, {
      data: { uniqueId: unit.uniqueId, orderId: order._id, coreId: pId, tester: 'Secondary Tester One', status: 'Pass', protection_results: buildProtectionResults({ pass: true }) },
    });
    await request.post(`${API_BASE}/transformer-secondary-ps-tests`, {
      data: { uniqueId: unit.uniqueId, orderId: order._id, coreId: psId, tester: 'Secondary Tester One', status: 'Pass', ps_results: buildPSResults({ pass: true }) },
    });
    await request.put(`${API_BASE}/transformers/${unit.uniqueId}/assign-secondary-cores`, {
      data: { meteringCoreId: mId, protectionCoreId: pId, psCoreId: psId },
    });
    await request.put(`${API_BASE}/transformers/${unit.uniqueId}/approve-stage`, {
      data: { stage: 'secondary', nextStage: 'primary' },
    });

    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'PRI001', password: TEST_PASS } });
    await request.post(`${API_BASE}/transformer-primary-metering-tests`, {
      data: { uniqueId: unit.uniqueId, coreId: mId, tester: 'Primary Tester One', metering_results: buildMeteringResultBlocks({ pass: true }) },
    });
    await request.put(`${API_BASE}/transformers/${unit.uniqueId}/approve-stage`, {
      data: { stage: 'primary', nextStage: 'heating' },
    });

    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'HET001', password: TEST_PASS } });
    await request.post(`${API_BASE}/heating-record`, {
      data: buildHeatingRecordPayload(order._id, [unit], '11KV_CT'),
    });
    await request.put(`${API_BASE}/heating-record/${order._id}/approve`, { data: { type: 'CT' } });

    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'FIN001', password: TEST_PASS } });
    await request.post(`${API_BASE}/transformer-final-metering-tests`, {
      data: { uniqueId: unit.uniqueId, coreId: mId, tester: 'Final Tester One', metering_results: buildMeteringResultBlocks({ pass: true }) },
    });
    await request.post(`${API_BASE}/final/${unit.uniqueId}`, { data: buildFinalElectricalPayload() });
    await request.put(`${API_BASE}/transformers/${unit.uniqueId}/approve-stage`, {
      data: { stage: 'final', nextStage: 'shipped' },
    });

    // Log back into Admin UI and check Orders, Failed Cores, Failed Transformers, Reports & Strict Approval tabs render cleanly
    await loginViaUI(page, 'ADM001');
    for (const tabName of [/Orders/i, /Failed/i, /Reports/i, /Employees/i]) {
      const tabBtn = page.getByRole('button', { name: tabName }).first();
      if (await tabBtn.isVisible().catch(() => false)) {
        await tabBtn.click();
        await page.waitForTimeout(350);
      }
    }

    diag.assertClean();
  });

  test('All operational tester dashboards (Secondary, Primary, Heating, Final, PT Pretest, PT Final) log in and load without runtime or 5xx errors', async ({
    page,
    request,
  }) => {
    const diag = attachDiagnostics(page);

    // Seed one active PT order + one failed transformer record so Failed/Pending views render real records in browser
    await request.post(`${API_BASE}/auth/login`, { data: { employeeId: 'ADM001', password: TEST_PASS } });
    const ptRes = await request.post(`${API_BASE}/create-order`, {
      data: buildPTOrderPayload({ bypassApproval: true, quantity: 1 }),
    });
    expect(ptRes.status()).toBe(201);

    for (const empId of ['SEC001', 'PRI001', 'HET001', 'FIN001', 'PTP001', 'PTT001']) {
      await loginViaUI(page, empId);
      await expect(page.locator('body')).not.toBeEmpty();
      const failedNav = page.getByRole('button', { name: /Failed/i }).first();
      if (await failedNav.isVisible().catch(() => false)) {
        await failedNav.click();
        await page.waitForTimeout(250);
      }
    }

    diag.assertClean();
  });
});
