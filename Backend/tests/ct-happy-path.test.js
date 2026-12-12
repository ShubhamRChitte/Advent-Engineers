const { startTestServer } = require('./helpers/testServer');
const {
  buildCTOrderPayload,
  buildCoreMeteringPayload,
  buildCoreProtectionPayload,
  buildMeteringResultBlocks,
  buildProtectionResults,
  buildPSResults,
  buildHeatingRecordPayload,
  buildFinalElectricalPayload,
  buildInspectionReportPayload,
} = require('./helpers/pipelineFactories');

describe('CT Full Pipeline Happy Path (Order Creation -> Core -> Secondary -> Primary -> Heating -> Final -> Inspection -> Reports)', () => {
  let ctx;
  let createdOrderId;
  let createdJobId;
  let units = [];
  let coreIds = {};
  let inspectionBatchId;

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  it('rejects unauthenticated access to protected pipeline endpoints', async () => {
    const request = require('supertest');
    const res = await request(ctx.app).get('/api/allorders');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('authenticates entry operator and submits a new CT multi-core order for admin approval', async () => {
    const payload = buildCTOrderPayload({ quantity: 2 });
    const res = await ctx.roles.entry.agent
      .post('/api/create-order')
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.jobId).toMatch(/^JOB-/);
    createdJobId = res.body.jobId;

    const ordersRes = await ctx.roles.admin.agent.get('/api/allorders');
    expect(ordersRes.status).toBe(200);
    const list = Array.isArray(ordersRes.body) ? ordersRes.body : ordersRes.body.orders || ordersRes.body.data || [];
    const order = list.find((o) => o.jobId === createdJobId);
    expect(order).toBeTruthy();
    expect(order.isApproved).toBe(false);
    expect(order.status).toBe('Pending Approval');
    createdOrderId = order._id;
  });

  it('allows admin to approve the order and auto-generates CT transformer units in core stage', async () => {
    const approveRes = await ctx.roles.admin.agent.put(`/api/orders/${createdOrderId}/approve`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.success).toBe(true);

    const unitsRes = await ctx.roles.core.agent.get(`/api/orders/${createdOrderId}/transformers`);
    expect(unitsRes.status).toBe(200);
    units = Array.isArray(unitsRes.body) ? unitsRes.body : unitsRes.body.transformers || [];
    expect(units).toHaveLength(2);
    units.forEach((u) => {
      expect(u.currentStage).toBe('core');
      expect(u.assignments.core_tester).toBe('Core Tester One');
    });

    const coreTesterOrders = await ctx.roles.core.agent.get('/api/assigneed_orders');
    expect(coreTesterOrders.status).toBe(200);
    expect(coreTesterOrders.body.some((o) => String(o._id) === String(createdOrderId))).toBe(true);
  });

  it('completes Core Testing for Metering, Protection, and PS cores and approves core stage to Secondary', async () => {
    const mIds = [`M-${createdJobId}-001`, `M-${createdJobId}-002`];
    const pIds = [`P-${createdJobId}-001`, `P-${createdJobId}-002`];
    const psIds = [`PS-${createdJobId}-001`, `PS-${createdJobId}-002`];
    coreIds = { mIds, pIds, psIds };

    const mRes = await ctx.roles.core.agent
      .post('/api/metering-tests')
      .send(buildCoreMeteringPayload({ orderId: createdOrderId, internalCoreIds: mIds, resultMode: 'P' }));
    expect(mRes.status).toBe(201);
    expect(mRes.body.success).toBe(true);

    const pRes = await ctx.roles.core.agent
      .post('/api/protection-tests')
      .send(buildCoreProtectionPayload({ orderId: createdOrderId, coreType: 'Protection', internalCoreIds: pIds, resultMode: 'P' }));
    expect(pRes.status).toBe(201);
    expect(pRes.body.success).toBe(true);

    const psRes = await ctx.roles.core.agent
      .post('/api/protection-tests')
      .send(buildCoreProtectionPayload({ orderId: createdOrderId, coreType: 'PS', internalCoreIds: psIds, resultMode: 'P' }));
    expect(psRes.status).toBe(201);
    expect(psRes.body.success).toBe(true);

    const approvedIdsRes = await ctx.roles.core.agent.get(`/api/core-tests/approved-ids/${createdOrderId}`);
    expect(approvedIdsRes.status).toBe(200);
    expect(approvedIdsRes.body.metering).toEqual(expect.arrayContaining(mIds));
    expect(approvedIdsRes.body.protection).toEqual(expect.arrayContaining(pIds));
    expect(approvedIdsRes.body.ps).toEqual(expect.arrayContaining(psIds));

    const coreApproveRes = await ctx.roles.core.agent.put(`/api/core-tests/approve/${createdOrderId}`);
    expect(coreApproveRes.status).toBe(200);
    expect(coreApproveRes.body.success).toBe(true);

    const coreReportRes = await ctx.roles.admin.agent.get(`/api/core-tests/report/${createdJobId}`);
    expect(coreReportRes.status).toBe(200);

    const unitsAfterCore = await ctx.roles.secondary.agent.get(`/api/orders/${createdOrderId}/transformers`);
    const listAfterCore = Array.isArray(unitsAfterCore.body) ? unitsAfterCore.body : unitsAfterCore.body.transformers;
    listAfterCore.forEach((u) => expect(u.currentStage).toBe('secondary'));
  });

  it('runs Secondary Testing (Metering, Protection, PS), assigns cores to transformers, and advances to Primary', async () => {
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      const mCore = coreIds.mIds[i];
      const pCore = coreIds.pIds[i];
      const psCore = coreIds.psIds[i];

      const secMeter = await ctx.roles.secondary.agent.post('/api/transformer-secondary-metering-tests').send({
        uniqueId: unit.uniqueId,
        orderId: createdOrderId,
        coreId: mCore,
        tester: 'Secondary Tester One',
        status: 'Pass',
        metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
      });
      expect(secMeter.status).toBe(201);
      expect(secMeter.body.success).toBe(true);

      const secProt = await ctx.roles.secondary.agent.post('/api/transformer-secondary-protection-tests').send({
        uniqueId: unit.uniqueId,
        orderId: createdOrderId,
        coreId: pCore,
        tester: 'Secondary Tester One',
        status: 'Pass',
        protection_results: buildProtectionResults({ ratioValue: '200/1', protectionClass: '5P', pass: true }),
      });
      expect(secProt.status).toBe(201);
      expect(secProt.body.success).toBe(true);

      const secPS = await ctx.roles.secondary.agent.post('/api/transformer-secondary-ps-tests').send({
        uniqueId: unit.uniqueId,
        orderId: createdOrderId,
        coreId: psCore,
        tester: 'Secondary Tester One',
        status: 'Pass',
        ps_results: buildPSResults({ ratioValue: '200/1', pass: true }),
      });
      expect(secPS.status).toBe(201);
      expect(secPS.body.success).toBe(true);

      const assignRes = await ctx.roles.secondary.agent
        .put(`/api/transformers/${unit.uniqueId}/assign-secondary-cores`)
        .send({
          meteringCoreId: mCore,
          protectionCoreId: pCore,
          psCoreId: psCore,
        });
      expect(assignRes.status).toBe(200);
      expect(assignRes.body.success).toBe(true);

      const approveStageRes = await ctx.roles.secondary.agent
        .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
        .send({ stage: 'secondary', nextStage: 'primary' });
      expect(approveStageRes.status, JSON.stringify(approveStageRes.body)).toBe(200);
      expect(approveStageRes.body.success).toBe(true);
    }

    const secReportsRes = await ctx.roles.secondary.agent.get('/api/secondary/reports');
    expect(secReportsRes.status).toBe(200);
    const unitsAfterSec = (await ctx.roles.primary.agent.get(`/api/orders/${createdOrderId}/transformers`)).body;
    unitsAfterSec.forEach((u) => expect(u.currentStage).toBe('primary'));
  });

  it('runs After-Primary Testing (Metering, Protection, PS) and advances to Heating', async () => {
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];

      const priMeter = await ctx.roles.primary.agent.post('/api/transformer-primary-metering-tests').send({
        uniqueId: unit.uniqueId,
        coreId: coreIds.mIds[i],
        tester: 'Primary Tester One',
        metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
      });
      expect(priMeter.status).toBe(201);

      const priProt = await ctx.roles.primary.agent.post('/api/transformer-primary-protection-tests').send({
        uniqueId: unit.uniqueId,
        coreId: coreIds.pIds[i],
        tester: 'Primary Tester One',
        protection_results: buildProtectionResults({ ratioValue: '200/1', protectionClass: '5P', pass: true }),
      });
      expect(priProt.status).toBe(201);

      const priPS = await ctx.roles.primary.agent.post('/api/transformer-primary-ps-tests').send({
        uniqueId: unit.uniqueId,
        coreId: coreIds.psIds[i],
        tester: 'Primary Tester One',
        ps_results: buildPSResults({ ratioValue: '200/1', pass: true }),
      });
      expect(priPS.status).toBe(201);

      const approvePri = await ctx.roles.primary.agent
        .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
        .send({ stage: 'primary', nextStage: 'heating' });
      expect(approvePri.status, JSON.stringify(approvePri.body)).toBe(200);
    }

    const priReports = await ctx.roles.primary.agent.get('/api/after-primary/reports');
    expect(priReports.status).toBe(200);
  });

  it('completes Heating Record workflow and advances all transformers to Final Testing', async () => {
    const assignedHeating = await ctx.roles.heating.agent.get('/api/heating-record/assigned-orders?type=CT');
    expect(assignedHeating.status).toBe(200);
    expect(assignedHeating.body.orders.some((o) => String(o._id) === String(createdOrderId))).toBe(true);

    const heatingPayload = buildHeatingRecordPayload(createdOrderId, units, '11KV_CT');
    const saveHeating = await ctx.roles.heating.agent.post('/api/heating-record').send(heatingPayload);
    expect(saveHeating.status).toBe(200);
    expect(saveHeating.body.success).toBe(true);

    const approveHeating = await ctx.roles.heating.agent.put(`/api/heating-record/${createdOrderId}/approve`);
    expect(approveHeating.status).toBe(200);
    expect(approveHeating.body.success).toBe(true);

    const unitsAfterHeat = (await ctx.roles.final.agent.get(`/api/orders/${createdOrderId}/transformers`)).body;
    unitsAfterHeat.forEach((u) => {
      expect(u.currentStage).toBe('final');
      expect(u.isHeatingApproved).toBe(true);
    });
  });

  it('completes Final Testing (Electrical + Accuracy), completes Order, and creates CT Inspection batch', async () => {
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];

      const finMeter = await ctx.roles.final.agent.post('/api/transformer-final-metering-tests').send({
        uniqueId: unit.uniqueId,
        coreId: coreIds.mIds[i],
        tester: 'Final Tester One',
        metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
      });
      expect(finMeter.status).toBe(201);

      const finProt = await ctx.roles.final.agent.post('/api/transformer-final-protection-tests').send({
        uniqueId: unit.uniqueId,
        coreId: coreIds.pIds[i],
        tester: 'Final Tester One',
        protection_results: buildProtectionResults({ ratioValue: '200/1', protectionClass: '5P', pass: true }),
      });
      expect(finProt.status).toBe(201);

      const finPS = await ctx.roles.final.agent.post('/api/transformer-final-ps-tests').send({
        uniqueId: unit.uniqueId,
        coreId: coreIds.psIds[i],
        tester: 'Final Tester One',
        ps_results: buildPSResults({ ratioValue: '200/1', pass: true }),
      });
      expect(finPS.status).toBe(201);

      const finElec = await ctx.roles.final.agent
        .post(`/api/final/${unit.uniqueId}`)
        .send(buildFinalElectricalPayload());
      expect(finElec.status).toBe(200);
      expect(finElec.body.success).toBe(true);

      const approveFin = await ctx.roles.final.agent
        .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
        .send({ stage: 'final', nextStage: 'shipped' });
      expect(approveFin.status).toBe(200);
      expect(approveFin.body.success).toBe(true);
    }

    const orderRes = await ctx.roles.admin.agent.get(`/api/orders/${createdOrderId}`);
    expect(orderRes.status).toBe(200);
    expect(orderRes.body.data.status).toBe('COMPLETED');
    expect(orderRes.body.data.currentStage).toBe('completed');
    expect(orderRes.body.data.completionStages.final).toBe(true);

    // CT Inspection Batch Workflow
    const availRes = await ctx.roles.final.agent.get(`/api/ct-inspection/available-transformers?q=${createdJobId}`);
    expect(availRes.status).toBe(200);
    expect(availRes.body.data.length).toBeGreaterThanOrEqual(2);

    const batchRes = await ctx.roles.final.agent.post('/api/ct-inspection/batches').send({
      transformers: units.map((u) => ({
        transformerId: u.uniqueId,
        jobId: createdJobId,
        customerName: 'Apex Power Grid Ltd',
        orderId: createdOrderId,
      })),
    });
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.success).toBe(true);
    inspectionBatchId = batchRes.body.data._id;

    for (const u of units) {
      const saveInsp = await ctx.roles.final.agent
        .post(`/api/ct-inspection/report/${inspectionBatchId}/${u.uniqueId}`)
        .send(buildInspectionReportPayload(u.uniqueId, 'CT'));
      expect(saveInsp.status).toBe(200);
      expect(saveInsp.body.success).toBe(true);
    }

    const completedBatch = await ctx.roles.admin.agent.get(`/api/ct-inspection/batches/${inspectionBatchId}`);
    expect(completedBatch.status).toBe(200);
    expect(completedBatch.body.data.status).toBe('Completed');
  });

  it('returns populated Report Aggregation, Final Reports, Individual Unit Reports, and Dashboard Analytics', async () => {
    const unitReportRes = await ctx.roles.admin.agent.get(`/api/reports/${units[0].uniqueId}`);
    expect(unitReportRes.status).toBe(200);

    const finalReportsRes = await ctx.roles.final.agent.get('/api/final/reports');
    expect(finalReportsRes.status).toBe(200);

    const aggRes = await ctx.roles.admin.agent.get(`/api/orders/${createdOrderId}/reports-aggregation`);
    expect(aggRes.status).toBe(200);

    const dashStats = await ctx.roles.admin.agent.get('/api/dashboard/stats');
    expect(dashStats.status).toBe(200);

    const testerStats = await ctx.roles.core.agent.get('/api/dashboard/tester-stats?role=core-tester&userName=Core%20Tester%20One');
    expect(testerStats.status).toBe(200);
    expect(testerStats.body.success).toBe(true);
  });
});
