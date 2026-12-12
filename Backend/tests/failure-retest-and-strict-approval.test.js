const { saveCoreReadings } = require('./helpers/workflow');
const { startTestServer } = require('./helpers/testServer');
const {
  buildCTOrderPayload,
  buildMeteringResultBlocks,
  buildFinalElectricalPayload,
} = require('./helpers/pipelineFactories');

describe('Failure Branches, Retest Resolution, Strict Approvals (Approve & Reject), Final Routing & CT Timers', () => {
  let ctx;
  let orderId;
  let jobId;
  let units = [];

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  it('sets up a 3-unit CT order directly approved and advanced to secondary stage', async () => {
    const createRes = await ctx.roles.admin.agent
      .post('/api/create-order')
      .send(buildCTOrderPayload({ quantity: 3, bypassApproval: true }));
    expect(createRes.status).toBe(201);
    jobId = createRes.body.jobId;

    const allOrders = (await ctx.roles.admin.agent.get('/api/allorders')).body;
    const list = Array.isArray(allOrders) ? allOrders : allOrders.orders || [];
    const order = list.find((o) => o.jobId === jobId);
    expect(order).toBeTruthy();
    orderId = order._id;

    // Move units through core approval to secondary
    await saveCoreReadings(ctx, orderId);
    const coreApprove = await ctx.roles.admin.agent.put(`/api/core-tests/approve/${orderId}`);
    expect(coreApprove.status).toBe(200);

    units = (await ctx.roles.secondary.agent.get(`/api/orders/${orderId}/transformers`)).body;
    expect(units).toHaveLength(3);
  });

  it('handles Secondary Failure -> FailedTransformer -> Retest Save -> Treated Status returning to Primary', async () => {
    const unit = units[0];
    const mCoreId = `M-FAIL-${jobId}-001`;

    // Submit failing metering readings (> 0.5% ratio error)
    const secSave = await ctx.roles.secondary.agent.post('/api/transformer-secondary-metering-tests').send({
      uniqueId: unit.uniqueId,
      orderId,
      coreId: mCoreId,
      tester: 'Secondary Tester One',
      status: 'Pass',
      metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: false }),
    });
    expect(secSave.status).toBe(201);
    expect(secSave.body.isOverallPass).toBe(false);
    expect(secSave.body.data.status).toBe('Fail');

    // Log FailedTransformer
    const failLog = await ctx.roles.secondary.agent.post('/api/failed-transformers').send({
      transformerId: unit._id,
      transformerUniqueId: unit.uniqueId,
      orderId,
      jobNumber: jobId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Metering',
      testType: 'Secondary Metering',
      failureParameters: { coreId: mCoreId, ratioError100: '0.79' },
      failureReason: 'Ratio error exceeded 0.5 class limit in Secondary',
      reportedBy: 'Secondary Tester One',
      stage: 'SECONDARY_TESTING',
    });
    expect([200, 201]).toContain(failLog.status);
    const failedRecordId = failLog.body.data._id;

    const countRes = await ctx.roles.admin.agent.get('/api/failed-transformers/count');
    expect(countRes.status).toBe(200);
    expect(countRes.body.count).toBeGreaterThanOrEqual(1);

    // Save retest with passing readings
    const retestSave = await ctx.roles.secondary.agent.put(`/api/failed-transformers/${failedRecordId}/retest-save`).send({
      treatedBy: 'Secondary Tester One',
      remarks: 'Adjusted turns & re-taped core',
      coreType: 'Metering',
      treatedReadings: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
    });
    expect(retestSave.status).toBe(200);

    // Mark TREATED -> returns transformer to primary stage with cleared primary/final tests
    const treatRes = await ctx.roles.admin.agent.put(`/api/failed-transformers/${failedRecordId}/status`).send({
      status: 'TREATED',
      treatedBy: 'Secondary Tester One',
      resolutionRemarks: 'Retested within accuracy class',
    });
    expect(treatRes.status).toBe(200);

    const refreshedUnits = (await ctx.roles.primary.agent.get(`/api/orders/${orderId}/transformers`)).body;
    const refreshedUnit0 = refreshedUnits.find((u) => u.uniqueId === unit.uniqueId);
    expect(refreshedUnit0.currentStage).toBe('primary');
  });

  it('exercises Admin Strict Approval Approve and Reject branches without validation errors', async () => {
    const unitApprove = units[1];
    const unitReject = units[2];

    // 1. Approve branch
    const reqApp = await ctx.roles.secondary.agent.post('/api/strict-approvals/request').send({
      orderId,
      jobId,
      unitId: unitApprove.uniqueId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Metering',
      testType: 'Secondary Testing',
      failureReason: 'Borderline phase error (+31m)',
      testData: { p100: '31' },
      requestedBy: 'Secondary Tester One',
    });
    expect(reqApp.status).toBe(201);

    // 2. Reject branch
    const reqRej = await ctx.roles.secondary.agent.post('/api/strict-approvals/request').send({
      orderId,
      jobId,
      unitId: unitReject.uniqueId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Metering',
      testType: 'Secondary Testing',
      failureReason: 'Severe ratio error (+2.1%)',
      testData: { r100: '2.1' },
      requestedBy: 'Secondary Tester One',
    });
    expect(reqRej.status).toBe(201);

    const listRes = await ctx.roles.admin.agent.get('/api/strict-approvals');
    expect(listRes.status).toBe(200);
    const appDoc = listRes.body.find((a) => a.unitId === unitApprove.uniqueId && a.status === 'Pending');
    const rejDoc = listRes.body.find((a) => a.unitId === unitReject.uniqueId && a.status === 'Pending');
    expect(appDoc).toBeTruthy();
    expect(rejDoc).toBeTruthy();

    // Resolve Approve -> moves unitApprove to 'primary'
    const resolveApp = await ctx.roles.admin.agent.post(`/api/strict-approvals/${appDoc._id}/resolve`).send({
      approved: true,
      adminComments: 'Approved under engineering waiver',
      resolvedBy: 'Test Admin',
    });
    expect(resolveApp.status).toBe(200);

    // Resolve Reject -> must move unitReject cleanly to 'admin_review' & create FailedTransformer
    const resolveRej = await ctx.roles.admin.agent.post(`/api/strict-approvals/${rejDoc._id}/resolve`).send({
      approved: false,
      adminComments: 'Exceeds max tolerance; rework required',
      resolvedBy: 'Test Admin',
    });
    expect(resolveRej.status).toBe(200);

    const allUnits = (await ctx.roles.admin.agent.get(`/api/orders/${orderId}/transformers`)).body;
    expect(allUnits.find((u) => u.uniqueId === unitApprove.uniqueId).currentStage).toBe('primary');
    expect(allUnits.find((u) => u.uniqueId === unitReject.uniqueId).currentStage).toBe('admin_review');
  });

  it('triggers automatic Megger & Polarity failure routing on POST /api/final/:id', async () => {
    const unit = units[0];
    await ctx.roles.primary.agent
      .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
      .send({ stage: 'primary', nextStage: 'final' });

    const megFail = await ctx.roles.final.agent
      .post(`/api/final/${unit.uniqueId}`)
      .send(buildFinalElectricalPayload({ meggarPrimaryToSecondary: '450 MOhm' }));
    expect(megFail.status).toBe(200);
    expect(megFail.body.failed).toBe(true);
    expect(megFail.body.stage).toBe('FINAL_MEGGER_TEST');

    const polFail = await ctx.roles.final.agent
      .post(`/api/final/${unit.uniqueId}`)
      .send(buildFinalElectricalPayload({ polarityResult: 'Fail' }));
    expect(polFail.status).toBe(200);
    expect(polFail.body.failed).toBe(true);
    expect(polFail.body.stage).toBe('FINAL_POLARITY_TEST');
  });

  it('tracks CT delay timers and efficiency acknowledgement endpoints', async () => {
    const startTimer = await ctx.roles.core.agent.post('/api/ct-timer/start').send({
      transformerId: units[1]._id,
      orderId,
      jobId,
      stage: 'after_primary',
      coreCount: 3,
    });
    expect([200, 201]).toContain(startTimer.status);
    expect(startTimer.body.success).toBe(true);

    const effRes = await ctx.roles.admin.agent.get('/api/dashboard/efficiency');
    expect(effRes.status).toBe(200);
    expect(effRes.body.success).toBe(true);
  });
});
