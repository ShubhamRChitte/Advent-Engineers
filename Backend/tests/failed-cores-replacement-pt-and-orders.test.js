const { saveCoreReadings } = require('./helpers/workflow');
const { startTestServer } = require('./helpers/testServer');
const {
  buildCTOrderPayload,
  buildPTOrderPayload,
  buildCoreMeteringPayload,
  buildCoreProtectionPayload,
  buildMeteringResultBlocks,
  buildPTPretestReportData,
  buildPTFinalReportData,
} = require('./helpers/pipelineFactories');

describe('Failed Core Reuse-Fail Loop, Secondary Core Replacement, PT Final Failures, Order Lifecycle Variants & Admin RBAC', () => {
  let ctx;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  it('runs Secondary Core Replacement from Ready Stock and verifies FailedCore -> Reuse -> Fail-Again loop & single return', async () => {
    // 1. Seed a Protection Pre-Test Batch -> one Fail (discard -> FailedCore), and a Ready Stock Metering replacement core
    const batchCreate = await ctx.roles.core.agent.post('/api/pre-test-batches/create').send({
      coreType: 'Protection',
      numberOfCores: 2,
      turns: '50',
      vendorName: 'Precision Cores Pvt Ltd',
    });
    expect(batchCreate.status).toBe(201);
    const protBatchId = batchCreate.body.batchId;
    const badProtCore = batchCreate.body.readings[0].internalCoreNo;
    const goodProtCore = batchCreate.body.readings[1].internalCoreNo;

    const protPayload = buildCoreProtectionPayload({
      batchId: protBatchId,
      isPreTest: true,
      coreType: 'Protection',
      internalCoreIds: [badProtCore, goodProtCore],
      resultMode: 'P',
    });
    protPayload.readings[0].result = 'F';
    protPayload.readings[0].status = 'FAIL';

    await ctx.roles.core.agent.post('/api/protection-tests').send(protPayload);
    await ctx.roles.core.agent.patch(`/api/pre-test-batches/${protBatchId}`).send({
      readings: protPayload.readings,
      testSetup: protPayload.testSetup,
      testLimits: protPayload.testLimits,
    });
    await ctx.roles.core.agent.post(`/api/pre-test-batches/${protBatchId}/discard-core`).send({
      internalCoreNo: badProtCore,
      vendorCoreNo: 'V-P-1',
      reason: 'Protection core saturation knee low',
    });
    const protApprove = await ctx.roles.core.agent.post(`/api/pre-test-batches/${protBatchId}/approve`).send({});
    expect(protApprove.status).toBe(200);

    // Find discarded FailedCore -> Reuse -> Fail again on Ready Stock individual test -> returns to Failed Cores with READY_STOCK_RETEST
    const failedRes = await ctx.roles.core.agent.get('/api/failed-cores?limit=500');
    const fc = failedRes.body.data.find((f) => f.internalCoreNo === badProtCore);
    expect(fc).toBeTruthy();

    const reuseRes = await ctx.roles.core.agent.put(`/api/failed-cores/${fc._id}/reuse`);
    expect(reuseRes.status).toBe(200);
    const readyId = reuseRes.body.data.readyCore._id;

    const failAgain = await ctx.roles.core.agent.post(`/api/ready-transformers/test-individual/${readyId}`).send({
      isPass: false,
      sendToFailedCores: true,
      failureReason: 'Failed retest after reuse attempt',
      testResults: { measuredMa: [140], result: 'F' },
    });
    expect(failAgain.status).toBe(200);
    expect(failAgain.body.sentToFailedCores).toBe(true);

    const afterFailAgain = (await ctx.roles.core.agent.get('/api/failed-cores?limit=500')).body.data;
    const reFailedDoc = afterFailAgain.find((f) => f.internalCoreNo === badProtCore);
    expect(reFailedDoc).toBeTruthy();
    expect(reFailedDoc.status).toBe('FAILED');

    // Single-core vendor return (PUT /api/failed-cores/:id/return)
    const singleReturn = await ctx.roles.core.agent.put(`/api/failed-cores/${reFailedDoc._id}/return`);
    expect(singleReturn.status).toBe(200);
    expect(singleReturn.body.data.status).toBe('RETURNED');

    // 2. Secondary Core Replacement (POST /api/secondary-core-tests/replace-failed-core)
    const addReplacementRes = await ctx.roles.core.agent.post('/api/ready-transformers/add').send({
      coreId: `RS-REPL-M-${Date.now()}`,
      coreType: 'Metering',
      specifications: { turns: '100', class: '0.5', ratio: '200/1' },
      testResults: {},
    });
    const newReadyCoreId = addReplacementRes.body.coreId;
    await ctx.roles.core.agent.post(`/api/ready-transformers/test-individual/${addReplacementRes.body._id}`).send({
      isPass: true,
      testResults: { vendorCoreNo: 'Replacement vendor', measuredMa: [6, 12, 18, 24], result: 'P' },
    });

    const ordCreate = await ctx.roles.entry.agent.post('/api/create-order').send(buildCTOrderPayload({ quantity: 1 }));
    const ord = (await ctx.roles.admin.agent.get('/api/allorders')).body.find((o) => o.jobId === ordCreate.body.jobId);
    await ctx.roles.admin.agent.put(`/api/orders/${ord._id}/approve`);

    const oldCoreId = `M-BAD-${ord.jobId}-001`;
    await ctx.roles.core.agent.post('/api/metering-tests').send(
      buildCoreMeteringPayload({ orderId: ord._id, internalCoreIds: [oldCoreId], resultMode: 'P' })
    );
    await saveCoreReadings(ctx, ord._id);
    await ctx.roles.core.agent.put(`/api/core-tests/approve/${ord._id}`);

    const unit = (await ctx.roles.secondary.agent.get(`/api/orders/${ord._id}/transformers`)).body[0];
    await ctx.roles.secondary.agent.post('/api/transformer-secondary-metering-tests').send({
      uniqueId: unit.uniqueId,
      orderId: ord._id,
      coreId: oldCoreId,
      tester: 'Secondary Tester One',
      status: 'Pass',
      metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: false }),
    });

    const replaceRes = await ctx.roles.secondary.agent.post('/api/secondary-core-tests/replace-failed-core').send({
      orderId: ord._id,
      transformerId: unit._id,
      uniqueId: unit.uniqueId,
      oldCoreId,
      newCoreId: newReadyCoreId,
      coreType: 'Metering',
      failureReason: 'Failed Secondary Accuracy; replaced with Ready Stock core',
    });
    expect(replaceRes.status).toBe(200);
    expect(replaceRes.body.newCoreId).toBe(newReadyCoreId);

    const updatedUnit = (await ctx.roles.secondary.agent.get(`/api/orders/${ord._id}/transformers`)).body[0];
    expect(updatedUnit.testHistory.secondary_test.meteringCoreId).toBe(newReadyCoreId);

    const failedAfterSwap = (await ctx.roles.core.agent.get('/api/failed-cores?limit=500')).body.data;
    const swappedBad = failedAfterSwap.find((f) => f.internalCoreNo === oldCoreId);
    expect(swappedBad).toBeTruthy();
    expect(swappedBad.failureStage).toBe('SECONDARY_TEST');

    // Also test Return Form syncing Protection/Non-Metering reading -> RETURNED
    const protFailCoreId = `P-RF-${ord.jobId}-001`;
    await ctx.roles.core.agent.post('/api/protection-tests').send(
      buildCoreProtectionPayload({ orderId: ord._id, coreType: 'Protection', internalCoreIds: [protFailCoreId], resultMode: 'F' })
    );
    const logProtFail = await ctx.roles.core.agent.post('/api/failed-cores').send({
      orderId: ord._id,
      internalCoreNo: protFailCoreId,
      failureReason: 'Protection excitation failure',
      failureStage: 'INITIAL_TEST',
    });
    expect(logProtFail.status).toBe(201);

    const rfProt = await ctx.roles.core.agent.post('/api/return-forms').send({
      vendorName: 'Precision Cores Pvt Ltd',
      remarks: 'Returning failed protection core',
      cores: [
        {
          failedCoreId: logProtFail.body.data._id,
          internalCoreNo: protFailCoreId,
          coreType: 'PROTECTION',
          failureReason: 'Protection excitation failure',
        },
      ],
    });
    expect(rfProt.status).toBe(201);

    const protCheck = await ctx.roles.core.agent.get(`/api/protection-tests/${ord._id}?type=Protection`);
    expect(protCheck.status).toBe(200);
    expect(protCheck.body.readings.find((r) => r.internalCoreNo === protFailCoreId).status).toBe('RETURNED');
  });

  it('exercises PT Final Failure (POST /api/pt-tests/failed), recovery, and order-level PT approvals', async () => {
    const createRes = await ctx.roles.entry.agent.post('/api/create-order').send(buildPTOrderPayload({ quantity: 1 }));
    expect(createRes.status).toBe(201);
    const ptJobId = createRes.body.jobId;
    const ptOrder = (await ctx.roles.admin.agent.get('/api/allorders')).body.find((o) => o.jobId === ptJobId);
    await ctx.roles.admin.agent.put(`/api/orders/${ptOrder._id}/approve`);

    const ptUnits = (await ctx.roles.ptPretest.agent.get('/api/pt-pretests/all-transformers')).body.transformers.filter(
      (t) => String(t.orderId?._id || t.orderId) === String(ptOrder._id)
    );
    const ptUnit = ptUnits[0];

    await ctx.roles.ptPretest.agent.post('/api/pt-pretests/submit').send({
      transformerId: ptUnit._id,
      orderId: ptOrder._id,
      reportData: buildPTPretestReportData({ pass: true }),
    });
    const orderPreApprove = await ctx.roles.ptPretest.agent.put(`/api/pt-pretests/${ptOrder._id}/approve`);
    expect(orderPreApprove.status).toBe(200);

    // PT Final Failure logging -> recovery -> unit & order-level approval
    const ptFinalFail = await ctx.roles.ptFinal.agent.post('/api/pt-tests/failed').send({
      transformerId: ptUnit._id,
      orderId: ptOrder._id,
      jobNumber: ptJobId,
      coreType: 'PT_FINAL',
      failureReason: 'HV induced overvoltage fail during Final PT',
      reportedBy: 'PT Tester One',
    });
    expect(ptFinalFail.status).toBe(201);

    await ctx.roles.ptFinal.agent.post('/api/pt-tests/submit').send({
      transformerId: ptUnit._id,
      orderId: ptOrder._id,
      reportData: buildPTFinalReportData({ pass: true }),
    });
    const unitApprove = await ctx.roles.ptFinal.agent.put(`/api/pt-tests/transformer/${ptUnit._id}/approve`);
    expect(unitApprove.status).toBe(200);

    const orderFinalApprove = await ctx.roles.ptFinal.agent.put(`/api/pt-tests/${ptOrder._id}/approve`);
    expect(orderFinalApprove.status).toBe(200);

    const updatedOrder = (await ctx.roles.admin.agent.get(`/api/orders/${ptOrder._id}`)).body.data;
    expect(updatedOrder.completionStages.pt).toBe(true);
    expect(updatedOrder.status).toBe('PT Testing Completed');
  });

  it('verifies Order Skip-Core auto-start at secondary, Order quantity +/- sync, Reassign Tester, Delete Order, and Employee RBAC CRUD', async () => {
    // 1. Order without 'core' assignment starts directly at 'secondary'
    const skipCoreRes = await ctx.roles.admin.agent.post('/api/create-order').send(
      buildCTOrderPayload({
        quantity: 1,
        bypassApproval: true,
        assignments: [
          { testerName: 'Secondary Tester One', stage: 'secondary', unitRange: { from: 1, to: 1 } },
          { testerName: 'Primary Tester One', stage: 'primary', unitRange: { from: 1, to: 1 } },
          { testerName: 'Final Tester One', stage: 'final', unitRange: { from: 1, to: 1 } },
        ],
      })
    );
    expect(skipCoreRes.status).toBe(201);

    const skipOrder = (await ctx.roles.admin.agent.get('/api/allorders')).body.find((o) => o.jobId === skipCoreRes.body.jobId);
    expect(skipOrder.currentStage).toBe('secondary');
    expect(skipOrder.completionStages.core).toBe(true);

    // 2. Increase quantity 1 -> 3 then decrease 3 -> 2
    const incRes = await ctx.roles.admin.agent.put(`/api/orders/${skipOrder._id}`).send({ quantity: 3 });
    expect(incRes.status).toBe(200);
    let units = (await ctx.roles.admin.agent.get(`/api/orders/${skipOrder._id}/transformers`)).body;
    expect(units).toHaveLength(3);

    const decRes = await ctx.roles.admin.agent.put(`/api/orders/${skipOrder._id}`).send({ quantity: 2 });
    expect(decRes.status).toBe(200);
    units = (await ctx.roles.admin.agent.get(`/api/orders/${skipOrder._id}/transformers`)).body;
    expect(units).toHaveLength(2);

    // 3. Reassign tester & Delete Order
    const reassignRes = await ctx.roles.admin.agent
      .put(`/api/orders/${skipOrder._id}/reassign`)
      .send({ stage: 'secondary', testerName: 'Secondary Tester Two' });
    expect(reassignRes.status).toBe(200);

    const delOrderRes = await ctx.roles.admin.agent.delete(`/api/orders/${skipOrder._id}`);
    expect(delOrderRes.status).toBe(200);

    // 4. Employee RBAC (non-admin gets 403; admin creates, lists, updates, deletes employee)
    const forbidden = await ctx.roles.core.agent.get('/api/auth/all-employees');
    expect(forbidden.status).toBe(403);

    const addEmp = await ctx.roles.admin.agent.post('/api/auth/add-employee').send({
      fullName: 'Automated QA Tester',
      mobileNumber: '9888877766',
      emailId: 'qa.emp@advent.test',
      designation: 'Tester',
      department: 'Secondary Test',
      dateOfJoining: '2026-01-15',
      employmentType: 'Permanent',
      password: 'TempPassword@1',
    });
    expect(addEmp.status).toBe(201);
    const empId = addEmp.body.employeeId;

    const listEmps = await ctx.roles.admin.agent.get('/api/auth/all-employees');
    expect(listEmps.status).toBe(200);
    const createdEmp = listEmps.body.users.find((u) => u.employeeId === empId);
    expect(createdEmp).toBeTruthy();

    const updEmp = await ctx.roles.admin.agent
      .put(`/api/auth/update-employee/${createdEmp._id}`)
      .send({ fullName: 'Automated QA Lead' });
    expect(updEmp.status).toBe(200);
    expect(updEmp.body.user.fullName).toBe('Automated QA Lead');

    const delEmp = await ctx.roles.admin.agent.delete(`/api/auth/delete-employee/${createdEmp._id}`);
    expect(delEmp.status).toBe(200);
  });
});
