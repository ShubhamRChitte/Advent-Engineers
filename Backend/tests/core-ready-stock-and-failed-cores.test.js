const { saveCoreReadings } = require('./helpers/workflow');
const { startTestServer } = require('./helpers/testServer');
const {
  buildCTOrderPayload,
  buildCoreMeteringPayload,
  buildCoreProtectionPayload,
} = require('./helpers/pipelineFactories');

describe('Pre-Test Batch, Ready Stock Lifecycle, Concurrency Guard, Failed Cores, and Return Form Pipeline', () => {
  let ctx;
  let batchId;
  let protBatchId;
  let orderAId;
  let orderBId;
  let failedCoreRecordId;
  let passedCoreId;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  it('creates a Metering Pre-Test Batch, handles partial autosave, discard, pass/fail, and approval into Ready Stock', async () => {
    const createRes = await ctx.roles.core.agent.post('/api/pre-test-batches/create').send({
      coreType: 'Metering',
      numberOfCores: 3,
      turns: '100',
      vendorName: 'ABC Electricals',
    });

    expect(createRes.status).toBe(201);
    batchId = createRes.body.batchId;
    expect(batchId).toBeTruthy();
    expect(createRes.body.readings).toHaveLength(3);

    const core1 = createRes.body.readings[0].internalCoreNo;
    const core2 = createRes.body.readings[1].internalCoreNo;
    const core3 = createRes.body.readings[2].internalCoreNo;
    passedCoreId = core1;

    // 1. Partial single-core save via save-reading (must stay IN_PROGRESS, not auto-complete)
    const partialRes = await ctx.roles.core.agent.post(`/api/pre-test-batches/${batchId}/save-reading`).send({
      reading: {
        internalCoreNo: core1,
        vendorCoreNo: 'V-M-1',
        measuredMa: [8.4, 15.2, 22.0, 29.5],
        result: 'P',
        date: new Date().toISOString(),
      },
      testSetup: {
        coreMaterial: 'TOROIDAL CORE NANO CRYSTALLINE',
        coreSizeMm: { id: 60, od: 100, height: 45 },
        turnsUsed: 100,
        areaSqCm: 9.0,
        mmp: 25.13,
      },
      testLimits: {
        bsatGauss: [1000, 3000, 5000, 7000],
        setMilliVolt: [93.19, 277.64, 465.96, 652.34],
        leLimitMa: [17.14, 34.28, 42.86, 56.73],
      },
    });
    expect(partialRes.status).toBe(200);
    expect(partialRes.body.status).toBe('IN_PROGRESS');

    // Discard core3
    const discardRes = await ctx.roles.core.agent.post(`/api/pre-test-batches/${batchId}/discard-core`).send({
      internalCoreNo: core3,
      vendorCoreNo: 'V-M-3',
      reason: 'Core edge chipped during pre-inspection',
    });
    expect(discardRes.status).toBe(200);

    // Save core2 as Failed + persist metering core test record
    const mPay = buildCoreMeteringPayload({
      batchId,
      isPreTest: true,
      internalCoreIds: [core1, core2],
      resultMode: 'P',
    });
    mPay.readings[1].result = 'F';
    mPay.readings[1].status = 'FAIL';
    mPay.readings[1].measuredMa = [25.0, 50.0, 72.0, 99.0];

    const saveMeter = await ctx.roles.core.agent.post('/api/metering-tests').send(mPay);
    expect(saveMeter.status).toBe(201);

    const patchBatch = await ctx.roles.core.agent.patch(`/api/pre-test-batches/${batchId}`).send({
      readings: mPay.readings,
      testSetup: mPay.testSetup,
      testLimits: mPay.testLimits,
    });
    expect(patchBatch.status).toBe(200);

    // Approving with an undiscarded failing core must be blocked (400)
    const blockedApprove = await ctx.roles.core.agent.post(`/api/pre-test-batches/${batchId}/approve`).send({});
    expect(blockedApprove.status).toBe(400);

    // Discard failing core2 so remaining batch cores are all PASS
    const discardFailRes = await ctx.roles.core.agent.post(`/api/pre-test-batches/${batchId}/discard-core`).send({
      internalCoreNo: core2,
      vendorCoreNo: 'V-M-2',
      reason: 'Failed excitation limit during batch pre-test',
    });
    expect(discardFailRes.status).toBe(200);

    // Approve batch into Ready Stock
    const approveBatchRes = await ctx.roles.core.agent.post(`/api/pre-test-batches/${batchId}/approve`).send({});
    expect(approveBatchRes.status).toBe(200);

    // Verify Ready Stock contains core1 (available)
    const readyRes = await ctx.roles.core.agent.get('/api/ready-transformers?coreType=Metering');
    expect(readyRes.status).toBe(200);
    const items = Array.isArray(readyRes.body) ? readyRes.body : readyRes.body.data || [];
    const passedStock = items.find((r) => r.coreId === core1);
    expect(passedStock).toBeTruthy();
    expect(passedStock.status).toBe('available');
  });

  it('creates a Protection Pre-Test Batch and persists testSetup/testLimits when approved into Ready Stock', async () => {
    const createProt = await ctx.roles.core.agent.post('/api/pre-test-batches/create').send({
      coreType: 'Protection',
      numberOfCores: 2,
      turns: '50',
      vendorName: 'Precision Cores Pvt Ltd',
    });
    expect(createProt.status).toBe(201);
    protBatchId = createProt.body.batchId;

    const p1 = createProt.body.readings[0].internalCoreNo;
    const p2 = createProt.body.readings[1].internalCoreNo;
    const protPayload = buildCoreProtectionPayload({
      batchId: protBatchId,
      isPreTest: true,
      coreType: 'Protection',
      internalCoreIds: [p1, p2],
      resultMode: 'P',
    });

    const saveProt = await ctx.roles.core.agent.post('/api/protection-tests').send(protPayload);
    expect(saveProt.status).toBe(201);

    await ctx.roles.core.agent.patch(`/api/pre-test-batches/${protBatchId}`).send({
      readings: protPayload.readings,
      testSetup: protPayload.testSetup,
      testLimits: protPayload.testLimits,
    });

    const approveProt = await ctx.roles.core.agent.post(`/api/pre-test-batches/${protBatchId}/approve`).send({});
    expect(approveProt.status).toBe(200);

    const readyProt = await ctx.roles.core.agent.get('/api/ready-transformers?coreType=Protection');
    const items = Array.isArray(readyProt.body) ? readyProt.body : readyProt.body.data || [];
    const foundP1 = items.find((r) => r.coreId === p1);
    expect(foundP1).toBeTruthy();
    expect(foundP1.testSetup?.turnsUsed).toBe(50);
    expect(foundP1.testLimits?.leLimitMa).toEqual([35]);

    const analyticsRes = await ctx.roles.admin.agent.get('/api/ready-transformers/analytics');
    expect(analyticsRes.status).toBe(200);
  });

  it('enforces concurrency 409 guard when assigning reserved Ready Stock cores across competing orders', async () => {
    const resA = await ctx.roles.entry.agent.post('/api/create-order').send(buildCTOrderPayload({ quantity: 1 }));
    const resB = await ctx.roles.entry.agent.post('/api/create-order').send(buildCTOrderPayload({ quantity: 1 }));
    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);

    const allOrders = (await ctx.roles.admin.agent.get('/api/allorders')).body;
    const list = Array.isArray(allOrders) ? allOrders : allOrders.orders || [];
    const ordA = list.find((o) => o.jobId === resA.body.jobId);
    const ordB = list.find((o) => o.jobId === resB.body.jobId);
    orderAId = ordA._id;
    orderBId = ordB._id;

    await ctx.roles.admin.agent.put(`/api/orders/${orderAId}/approve`);
    await ctx.roles.admin.agent.put(`/api/orders/${orderBId}/approve`);

    const availA = await ctx.roles.core.agent.get(`/api/ready-transformers/available-for-order/${orderAId}?coreType=Metering`);
    expect(availA.status).toBe(200);
    const availCores = Array.isArray(availA.body) ? availA.body : availA.body.cores || [];
    expect(availCores.length).toBeGreaterThanOrEqual(1);
    const targetCoreIdStr = availCores[0].coreId;

    // Order A assigns targetCoreIdStr -> 200
    const assignA = await ctx.roles.core.agent.post('/api/ready-transformers/assign-to-order').send({
      orderId: orderAId,
      coreType: 'Metering',
      coreIds: [targetCoreIdStr],
    });
    expect(assignA.status).toBe(200);

    // Order B tries to assign same reserved core -> must fail with 409 Conflict
    const assignB = await ctx.roles.core.agent.post('/api/ready-transformers/assign-to-order').send({
      orderId: orderBId,
      coreType: 'Metering',
      coreIds: [targetCoreIdStr],
    });
    expect(assignB.status).toBe(409);

    // Approve Order A core stage -> linked Ready Stock status becomes 'used'
    await saveCoreReadings(ctx, orderAId);
    const approveCoreA = await ctx.roles.core.agent.put(`/api/core-tests/approve/${orderAId}`);
    expect(approveCoreA.status).toBe(200);

    // Calling available-for-order on Order A again must NOT release the already 'used' core back to 'available'
    await ctx.roles.core.agent.get(`/api/ready-transformers/available-for-order/${orderAId}?coreType=Metering`);
    const readyList = (await ctx.roles.core.agent.get('/api/ready-transformers?coreType=Metering&status=used')).body;
    const items = Array.isArray(readyList) ? readyList : readyList.data || [];
    const usedCore = items.find((c) => c.coreId === targetCoreIdStr);
    expect(usedCore).toBeTruthy();
    expect(usedCore.status).toBe('used');
  });

  it('reserves a core for exactly one simultaneous requester and rolls back partial selection failures', async () => {
    const ReadyStock = require('../models/ReadyTransformerModel');
    for (const coreId of ['RACE-CORE', 'PREVIOUS-CORE', 'FREE-CORE']) {
      const created = await ctx.roles.core.agent.post('/api/ready-transformers/add').send({ coreId, coreType: 'Metering', specifications: { turns: '100' }, testResults: { result: 'P' } });
      expect(created.status).toBe(201);
    }
    const reserve = (orderId, coreIds) => ctx.roles.core.agent.post('/api/ready-transformers/assign-to-order').send({ orderId, coreType: 'Metering', coreIds });
    const raced = await Promise.all([reserve(orderAId, ['RACE-CORE']), reserve(orderBId, ['RACE-CORE'])]);
    expect(raced.map(r => r.status).sort()).toEqual([200, 409]);
    const winner = (await ReadyStock.findOne({ coreId: 'RACE-CORE' })).linkedOrderId.toString();
    const loser = winner === String(orderAId) ? orderBId : orderAId;
    expect((await reserve(loser, ['PREVIOUS-CORE'])).status).toBe(200);
    expect((await reserve(loser, ['FREE-CORE', 'RACE-CORE'])).status).toBe(409);
    expect((await ReadyStock.findOne({ coreId: 'PREVIOUS-CORE' })).status).toBe('reserved');
    expect((await ReadyStock.findOne({ coreId: 'FREE-CORE' })).status).toBe('available');
    expect((await ReadyStock.findOne({ coreId: 'RACE-CORE' })).linkedOrderId.toString()).toBe(winner);
  });

  it('exercises Failed Cores reuse, Ready Stock retest failure (READY_STOCK_RETEST), return-to-vendor, undo-return, and Return Form generation', async () => {
    const failedRes = await ctx.roles.core.agent.get('/api/failed-cores?limit=500');
    expect(failedRes.status).toBe(200);
    const failedItems = failedRes.body.data || [];
    expect(failedItems.length).toBeGreaterThanOrEqual(1);
    const targetFailed = failedItems.find((f) => f.status === 'FAILED') || failedItems[0];
    failedCoreRecordId = targetFailed._id;

    // 1. Add individual ready core and mark it FAILED in individual retest (verifies READY_STOCK_RETEST enum)
    const addReadyFail = await ctx.roles.core.agent.post('/api/ready-transformers/add').send({
      coreId: `IND-M-FAIL-${Date.now()}`,
      coreType: 'Metering',
      specifications: { turns: '100', class: '0.5', ratio: '200/1' },
      testResults: {},
    });
    expect(addReadyFail.status).toBe(201);
    const failIndDoc = addReadyFail.body;

    const failRetest = await ctx.roles.core.agent.post(`/api/ready-transformers/test-individual/${failIndDoc._id}`).send({
      isPass: false,
      sendToFailedCores: true,
      failureReason: 'Failed Individual Retest in Ready Stock',
      testResults: { measuredMa: [40.0, 75.0, 99.0, 120.0], result: 'F' },
    });
    expect(failRetest.status).toBe(200);
    expect(failRetest.body.sentToFailedCores).toBe(true);

    // 2. Reuse failed core -> moves into Ready Stock pending_test -> retest PASS -> available
    const reuseRes = await ctx.roles.core.agent.put(`/api/failed-cores/${failedCoreRecordId}/reuse`);
    expect(reuseRes.status).toBe(200);
    expect(reuseRes.body.data.failedCore.status).toBe('REUSED');
    const reusedReadyId = reuseRes.body.data.readyCore._id;

    const passRetest = await ctx.roles.core.agent.post(`/api/ready-transformers/test-individual/${reusedReadyId}`).send({
      isPass: true,
      testResults: { measuredMa: [5.5, 11.0, 18.0, 22.0], result: 'P' },
    });
    expect(passRetest.status).toBe(200);
    expect(passRetest.body.data.status).toBe('available');

    // 3. Create failing core in Order B via transactional /api/failed-cores -> bulk return -> undo return -> Return Form
    const bCoreId = `M-RET-${Date.now()}`;
    await ctx.roles.core.agent.post('/api/metering-tests').send(
      buildCoreMeteringPayload({
        orderId: orderBId,
        internalCoreIds: [bCoreId],
        resultMode: 'F',
      })
    );
    const logFailedCore = await ctx.roles.core.agent.post('/api/failed-cores').send({
      orderId: orderBId,
      internalCoreNo: bCoreId,
      failureReason: 'RETURN_TO_VENDOR',
      failureStage: 'INITIAL_TEST',
      dynamicValues: [25.0, 50.0, 72.0, 99.0],
    });
    expect(logFailedCore.status).toBe(201);
    const bFailed = logFailedCore.body.data;
    expect(bFailed).toBeTruthy();

    const bulkReturn = await ctx.roles.core.agent.post('/api/failed-cores/bulk-return').send({
      coreIds: [bFailed._id],
    });
    expect(bulkReturn.status).toBe(200);
    expect(bulkReturn.body.data[0].status).toBe('RETURNED');

    const undoReturn = await ctx.roles.core.agent.put(`/api/failed-cores/${bFailed._id}/undo-return`);
    expect(undoReturn.status).toBe(200);
    expect(undoReturn.body.data.status).toBe('FAILED');

    // Generate formal Return Form with MongoDB transaction + Counter sequence
    const rfRes = await ctx.roles.core.agent.post('/api/return-forms').send({
      vendorName: 'ABC Electricals',
      returnDate: new Date().toISOString(),
      remarks: 'Returning high-loss metering core',
      cores: [
        {
          failedCoreId: bFailed._id,
          internalCoreNo: bFailed.internalCoreNo,
          vendorCoreNo: bFailed.vendorCoreNo,
          coreType: bFailed.coreType,
          failureReason: bFailed.failureReason,
        },
      ],
    });
    expect(rfRes.status).toBe(201);
    expect(rfRes.body.data.returnNumber).toMatch(/^RF-/);

    const formsRes = await ctx.roles.core.agent.get('/api/return-forms');
    expect(formsRes.status).toBe(200);
    const forms = Array.isArray(formsRes.body) ? formsRes.body : formsRes.body.data || [];
    expect(forms.some((f) => f.returnNumber === rfRes.body.data.returnNumber)).toBe(true);
  });
});
