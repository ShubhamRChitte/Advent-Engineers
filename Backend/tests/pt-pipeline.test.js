const { startTestServer } = require('./helpers/testServer');
const {
  buildPTOrderPayload,
  buildPTPretestReportData,
  buildPTFinalReportData,
  buildInspectionReportPayload,
} = require('./helpers/pipelineFactories');

describe('PT Full Pipeline (Order -> PT Pretesting + Fail/Retest -> PT Heating -> PT Final Testing -> PT Inspection -> Reports)', () => {
  let ctx;
  let ptOrderId;
  let ptJobId;
  let ptUnits = [];

  beforeAll(async () => {
    ctx = await startTestServer();
  });

  afterAll(async () => {
    if (ctx) await ctx.stop();
  });

  it('creates and approves a PT order with units starting in pt_pretest stage', async () => {
    const createRes = await ctx.roles.entry.agent.post('/api/create-order').send(buildPTOrderPayload({ quantity: 2 }));
    expect(createRes.status).toBe(201);
    ptJobId = createRes.body.jobId;

    const allOrders = (await ctx.roles.admin.agent.get('/api/allorders')).body;
    const list = Array.isArray(allOrders) ? allOrders : allOrders.orders || [];
    const order = list.find((o) => o.jobId === ptJobId);
    expect(order).toBeTruthy();
    ptOrderId = order._id;

    const approveRes = await ctx.roles.admin.agent.put(`/api/orders/${ptOrderId}/approve`);
    expect(approveRes.status).toBe(200);

    const unitsRes = await ctx.roles.ptPretest.agent.get('/api/pt-pretests/all-transformers');
    expect(unitsRes.status).toBe(200);
    ptUnits = unitsRes.body.transformers.filter((t) => String(t.orderId?._id || t.orderId) === String(ptOrderId));
    expect(ptUnits).toHaveLength(2);
    ptUnits.forEach((u) => expect(u.currentStage).toBe('pt_pretest'));

    const assignedRes = await ctx.roles.ptPretest.agent.get('/api/pt-pretests/assigned-orders');
    expect(assignedRes.status).toBe(200);
    expect(assignedRes.body.orders.some((o) => String(o._id) === String(ptOrderId))).toBe(true);
  });

  it('exercises PT Pretesting failure, retest recovery, and approval into Final PT stage', async () => {
    const unit0 = ptUnits[0];
    const unit1 = ptUnits[1];

    // Unit 1 fails pretest first
    const submitFail = await ctx.roles.ptPretest.agent.post('/api/pt-pretests/submit').send({
      transformerId: unit1._id,
      orderId: ptOrderId,
      reportData: buildPTPretestReportData({ pass: false }),
    });
    expect(submitFail.status).toBe(200);

    const logFail = await ctx.roles.ptPretest.agent.post('/api/pt-pretests/failed').send({
      transformerId: unit1._id,
      orderId: ptOrderId,
      jobNumber: ptJobId,
      coreType: 'PT_PRETEST',
      failureReason: 'Ratio error exceeded 0.5% during PT pretest',
      reportedBy: 'PT Pretester One',
    });
    expect(logFail.status).toBe(201);

    // Retest Unit 1 with passing values & approve both Unit 0 and Unit 1
    await ctx.roles.ptPretest.agent.post('/api/pt-pretests/submit').send({
      transformerId: unit0._id,
      orderId: ptOrderId,
      reportData: buildPTPretestReportData({ pass: true }),
    });
    await ctx.roles.ptPretest.agent.post('/api/pt-pretests/submit').send({
      transformerId: unit1._id,
      orderId: ptOrderId,
      reportData: buildPTPretestReportData({ pass: true }),
    });

    const app0 = await ctx.roles.ptPretest.agent.put(`/api/pt-pretests/transformer/${unit0._id}/approve`);
    expect(app0.status).toBe(200);
    expect(app0.body.allApproved).toBe(false);

    const app1 = await ctx.roles.ptPretest.agent.put(`/api/pt-pretests/transformer/${unit1._id}/approve`);
    expect(app1.status).toBe(200);
    expect(app1.body.allApproved).toBe(true);

    const pretestReports = await ctx.roles.ptPretest.agent.get('/api/pt-pretests/reports');
    expect(pretestReports.status).toBe(200);
    expect(pretestReports.body.length).toBeGreaterThanOrEqual(2);
  });

  it('saves and retrieves PT Heating records', async () => {
    const saveHeat = await ctx.roles.heating.agent.post('/api/pt-heating-record').send({
      records: ptUnits.map((u) => ({
        transformerId: String(u._id),
        jobNumber: ptJobId,
        preparedBy: 'Heating Operator One',
        productionManager: 'Test Admin',
        verifiedBy: 'Test Admin',
        date: new Date().toISOString().slice(0, 10),
        processSteps: [
          {
            process: '33kV Oil Vacuum Dehydration',
            duration: '8 hrs',
            startTime: '06:00',
            completionTime: '14:00',
            remarks: 'Moisture < 5 ppm',
          },
        ],
      })),
    });
    expect(saveHeat.status).toBe(200);
    expect(saveHeat.body.success).toBe(true);

    const fetchHeat = await ctx.roles.heating.agent.get(`/api/pt-heating-record/${ptJobId}`);
    expect(fetchHeat.status).toBe(200);
    expect(fetchHeat.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it('completes PT Final Testing, approves order, creates PT Inspection batch, and tracks PT Timer', async () => {
    for (const unit of ptUnits) {
      const startPtTimer = await ctx.roles.ptFinal.agent.post('/api/pt-timer/start').send({
        transformerId: unit._id,
        orderId: ptOrderId,
        jobId: ptJobId,
        stage: 'pt',
      });
      expect([200, 201]).toContain(startPtTimer.status);

      const submitFinal = await ctx.roles.ptFinal.agent.post('/api/pt-tests/submit').send({
        transformerId: unit._id,
        orderId: ptOrderId,
        reportData: buildPTFinalReportData({ pass: true }),
      });
      expect(submitFinal.status).toBe(200);

      const approveFinal = await ctx.roles.ptFinal.agent.put(`/api/pt-tests/transformer/${unit._id}/approve`);
      expect(approveFinal.status).toBe(200);
    }

    const ptReports = await ctx.roles.ptFinal.agent.get('/api/pt-tests/reports');
    expect(ptReports.status).toBe(200);
    expect(ptReports.body.filter((r) => r.jobId === ptJobId)).toHaveLength(2);

    // PT Inspection Batch
    const availRes = await ctx.roles.ptFinal.agent.get(`/api/pt-inspection/available-transformers?q=${ptJobId}`);
    expect(availRes.status).toBe(200);
    expect(availRes.body.data.length).toBeGreaterThanOrEqual(2);

    const createBatch = await ctx.roles.ptFinal.agent.post('/api/pt-inspection/batches').send({
      transformers: ptUnits.map((u) => ({
        transformerId: u.uniqueId,
        jobId: ptJobId,
        customerName: 'Metro Substation Corp',
        orderId: ptOrderId,
      })),
    });
    expect(createBatch.status).toBe(200);
    const ptBatchId = createBatch.body.data._id;

    for (const u of ptUnits) {
      const saveInsp = await ctx.roles.ptFinal.agent
        .post(`/api/pt-inspection/report/${ptBatchId}/${u.uniqueId}`)
        .send(buildInspectionReportPayload(u.uniqueId, 'PT'));
      expect(saveInsp.status).toBe(200);
    }

    const batchState = await ctx.roles.admin.agent.get(`/api/pt-inspection/batches/${ptBatchId}`);
    expect(batchState.status).toBe(200);
    expect(batchState.body.data.status).toBe('Completed');
  });
});
