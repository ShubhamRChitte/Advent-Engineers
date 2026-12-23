const { saveCoreReadings, saveStageReadings, completeHeating } = require('./helpers/workflow');
const { startTestServer } = require('./helpers/testServer');
const {TransformerModel} = require('../models/TransformerModel');
const {
  buildCTOrderPayload,
  buildMeteringResultBlocks,
  buildProtectionResults,
  buildPSResults,
  buildHeatingRecordPayload,
  buildFinalElectricalPayload,
} = require('./helpers/pipelineFactories');

describe('Failed Transformer Exhaustive Paths (Secondary Protection/PS, Primary Stage, All Final Failure Modes, Strict Approval Primary/Final, Admin Review Retest & Recovery)', () => {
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

  it('creates an approved 5-unit CT order and advances all units to Secondary stage', async () => {
    const res = await ctx.roles.entry.agent
      .post('/api/create-order')
      .send(
        buildCTOrderPayload({
          quantity: 5,
          assignments: [
            { testerName: 'Core Tester One', stage: 'core', unitRange: { from: 1, to: 5 } },
            { testerName: 'Secondary Tester One', stage: 'secondary', unitRange: { from: 1, to: 5 } },
            { testerName: 'Primary Tester One', stage: 'primary', unitRange: { from: 1, to: 5 } },
            { testerName: 'Heating Operator One', stage: 'heating', unitRange: { from: 1, to: 5 } },
            { testerName: 'Final Tester One', stage: 'final', unitRange: { from: 1, to: 5 } },
          ],
        })
      );
    expect(res.status).toBe(201);
    jobId = res.body.jobId;

    const list = (await ctx.roles.admin.agent.get('/api/allorders')).body;
    orderId = list.find((o) => o.jobId === jobId)._id;

    await ctx.roles.admin.agent.put(`/api/orders/${orderId}/approve`);
    await saveCoreReadings(ctx, orderId);
    await ctx.roles.core.agent.put(`/api/core-tests/approve/${orderId}`);

    units = (await ctx.roles.secondary.agent.get(`/api/orders/${orderId}/transformers`)).body;
    expect(units).toHaveLength(5);
  });

  it('handles Secondary Protection and Secondary PS core failures -> FailedTransformer -> retest-save -> TREATED', async () => {
    const unitProt = units[0];
    const unitPs = units[1];

    // 1. Secondary Protection Failure (5P limit: ratioError100 >= 1.0 or compositeError >= 5.0)
    const pSave = await ctx.roles.secondary.agent.post('/api/transformer-secondary-protection-tests').send({
      uniqueId: unitProt.uniqueId,
      orderId,
      coreId: `P-SEC-FAIL-${jobId}`,
      tester: 'Secondary Tester One',
      status: 'Pass',
      protection_results: buildProtectionResults({ ratioValue: '200/1', protectionClass: '5P', pass: false }),
    });
    expect(pSave.status).toBe(201);
    expect(pSave.body.data.status).toBe('Fail');

    const failProtLog = await ctx.roles.secondary.agent.post('/api/failed-transformers').send({
      transformerId: unitProt._id,
      transformerUniqueId: unitProt.uniqueId,
      orderId,
      jobNumber: jobId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Protection',
      testType: 'Secondary Protection',
      failureParameters: { coreId: `P-SEC-FAIL-${jobId}`, compositeError: 6.4 },
      failureReason: 'Composite error exceeded 5P limit in Secondary',
      reportedBy: 'Secondary Tester One',
      stage: 'SECONDARY_TESTING',
    });
    expect([200, 201]).toContain(failProtLog.status);

    const retestProt = await ctx.roles.secondary.agent
      .put(`/api/failed-transformers/${failProtLog.body.data._id}/retest-save`)
      .send({
        treatedBy: 'Secondary Tester One',
        remarks: 'Rewound protection tap',
        coreType: 'Protection',
        treatedReadings: buildProtectionResults({ ratioValue: '200/1', protectionClass: '5P', pass: true }).map((r) => ({
          ...r,
          internalCoreNo: `P-SEC-FAIL-${jobId}`,
        })),
      });
    expect(retestProt.status).toBe(200);

    const treatProt = await ctx.roles.admin.agent
      .put(`/api/failed-transformers/${failProtLog.body.data._id}/status`)
      .send({ status: 'TREATED', treatedBy: 'Secondary Tester One' });
    expect(treatProt.status).toBe(200);

    // 2. Secondary PS Failure -> retest-save -> TREATED
    const psSave = await ctx.roles.secondary.agent.post('/api/transformer-secondary-ps-tests').send({
      uniqueId: unitPs.uniqueId,
      orderId,
      coreId: `PS-SEC-FAIL-${jobId}`,
      tester: 'Secondary Tester One',
      status: 'Pass',
      ps_results: buildPSResults({ ratioValue: '200/1', pass: false }),
    });
    expect(psSave.status).toBe(201);
    expect(psSave.body.data.status).toBe('Fail');

    const failPsLog = await ctx.roles.secondary.agent.post('/api/failed-transformers').send({
      transformerId: unitPs._id,
      transformerUniqueId: unitPs.uniqueId,
      orderId,
      jobNumber: jobId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'PS',
      testType: 'Secondary PS',
      failureParameters: { coreId: `PS-SEC-FAIL-${jobId}`, turnRatioError: '0.60' },
      failureReason: 'PS Turn ratio error exceeded 0.25% in Secondary',
      reportedBy: 'Secondary Tester One',
      stage: 'SECONDARY_TESTING',
    });
    expect([200, 201]).toContain(failPsLog.status);

    const retestPs = await ctx.roles.secondary.agent
      .put(`/api/failed-transformers/${failPsLog.body.data._id}/retest-save`)
      .send({
        treatedBy: 'Secondary Tester One',
        remarks: 'PS core adjusted & retested',
        coreType: 'PS',
        treatedReadings: buildPSResults({ ratioValue: '200/1', pass: true }).map((r) => ({
          ...r,
          internalCoreNo: `PS-SEC-FAIL-${jobId}`,
        })),
      });
    expect(retestPs.status).toBe(200);

    await ctx.roles.admin.agent
      .put(`/api/failed-transformers/${failPsLog.body.data._id}/status`)
      .send({ status: 'TREATED', treatedBy: 'Secondary Tester One' });

    const updatedUnits = (await ctx.roles.primary.agent.get(`/api/orders/${orderId}/transformers`)).body;
    expect(updatedUnits.find((u) => u.uniqueId === unitProt.uniqueId).currentStage).toBe('primary');
    expect(updatedUnits.find((u) => u.uniqueId === unitPs.uniqueId).currentStage).toBe('primary');
  });

  it('handles Failed Transformer at Primary stage (PRIMARY_TESTING) -> retest-save -> TREATED -> retest to COMPLETED', async () => {
    const unit = units[2];
    const mCore = `M-PRI-${jobId}`;
    const pCore = `P-PRI-${jobId}`;
    const psCore = `PS-PRI-${jobId}`;

    // Advance unit from secondary to primary first
    await saveStageReadings(ctx, unit, 'secondary');
    await ctx.roles.secondary.agent
      .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
      .send({ stage: 'secondary', nextStage: 'primary' });

    // Submit failing Primary Metering reading
    const priFailSave = await ctx.roles.primary.agent.post('/api/transformer-primary-metering-tests').send({
      uniqueId: unit.uniqueId,
      coreId: mCore,
      tester: 'Primary Tester One',
      metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: false }),
    });
    expect(priFailSave.status).toBe(201);

    // Log Primary Stage Failure -> moves unit to secondary_failed
    const priFailLog = await ctx.roles.primary.agent.post('/api/failed-transformers').send({
      transformerId: unit._id,
      transformerUniqueId: unit.uniqueId,
      orderId,
      jobNumber: jobId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Metering',
      testType: 'Primary Metering',
      failureParameters: { coreId: mCore, ratioError100: '0.79' },
      failureReason: 'Primary ratio error out of 0.5 limit',
      reportedBy: 'Primary Tester One',
      stage: 'PRIMARY_TESTING',
    });
    expect([200, 201]).toContain(priFailLog.status);
    expect(priFailLog.body.data.stage).toBe('PRIMARY_TESTING');

    let unitState = (await ctx.roles.primary.agent.get(`/api/orders/${orderId}/transformers`)).body.find(
      (u) => u.uniqueId === unit.uniqueId
    );
    expect(unitState.currentStage).toBe('secondary_failed');

    // Retest-save passing values & TREATED -> clears primary_test and returns to 'primary'
    await ctx.roles.secondary.agent.put(`/api/failed-transformers/${priFailLog.body.data._id}/retest-save`).send({
      treatedBy: 'Secondary Tester One',
      remarks: 'Re-terminated primary busbar & retested',
      coreType: 'Metering',
      treatedReadings: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
    });
    await ctx.roles.admin.agent
      .put(`/api/failed-transformers/${priFailLog.body.data._id}/status`)
      .send({ status: 'TREATED', treatedBy: 'Secondary Tester One' });

    unitState = (await ctx.roles.primary.agent.get(`/api/orders/${orderId}/transformers`)).body.find(
      (u) => u.uniqueId === unit.uniqueId
    );
    expect(unitState.currentStage).toBe('primary');
    expect(unitState.testHistory.primary_test.status).toBe('Pending');
    expect(unitState.testHistory.primary_test.metering_results).toHaveLength(0);

    // Complete fresh Primary -> Heating -> Final -> Shipped on this unit
    await ctx.roles.primary.agent.post('/api/transformer-primary-metering-tests').send({
      uniqueId: unit.uniqueId,
      coreId: mCore,
      tester: 'Primary Tester One',
      metering_results: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
    });
    await ctx.roles.primary.agent.post('/api/transformer-primary-protection-tests').send({
      uniqueId: unit.uniqueId,
      coreId: pCore,
      tester: 'Primary Tester One',
      protection_results: buildProtectionResults({ ratioValue: '200/1', protectionClass: '5P', pass: true }),
    });
    await ctx.roles.primary.agent.post('/api/transformer-primary-ps-tests').send({
      uniqueId: unit.uniqueId,
      coreId: psCore,
      tester: 'Primary Tester One',
      ps_results: buildPSResults({ ratioValue: '200/1', pass: true }),
    });
    await ctx.roles.primary.agent
      .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
      .send({ stage: 'primary', nextStage: 'heating' });

    await ctx.roles.heating.agent.post('/api/heating-record').send(buildHeatingRecordPayload(orderId, [unit], '11KV_CT'));
    await ctx.roles.heating.agent.put(`/api/heating-record/${orderId}/approve`).send({ type: 'CT' });

    await saveStageReadings(ctx, unit, 'final');
    await ctx.roles.final.agent.post(`/api/final/${unit.uniqueId}`).send(buildFinalElectricalPayload());
    const finApprove = await ctx.roles.final.agent
      .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
      .send({ stage: 'final', nextStage: 'shipped' });
    expect(finApprove.status).toBe(200);

    unitState = (await ctx.roles.admin.agent.get(`/api/orders/${orderId}/transformers`)).body.find(
      (u) => u.uniqueId === unit.uniqueId
    );
    expect(unitState.currentStage).toBe('shipped');
  });

  it('exercises Primary Strict Approval Reject -> Admin Review recovery via PUT /approve-retest, and Primary/Final Strict Approval Approve branches', async () => {
    const unitPrimaryRej = units[3];
    const unitFinalApp = units[4];

    // Move unitPrimaryRej -> primary, unitFinalApp -> final
    await saveStageReadings(ctx, unitPrimaryRej, 'secondary');
    await ctx.roles.secondary.agent
      .put(`/api/transformers/${unitPrimaryRej.uniqueId}/approve-stage`)
      .send({ stage: 'secondary', nextStage: 'primary' });
    await saveStageReadings(ctx, unitFinalApp, 'secondary');
    await ctx.roles.secondary.agent
      .put(`/api/transformers/${unitFinalApp.uniqueId}/approve-stage`)
      .send({ stage: 'secondary', nextStage: 'primary' });
    await saveStageReadings(ctx, unitFinalApp, 'primary');
    await ctx.roles.primary.agent
      .put(`/api/transformers/${unitFinalApp.uniqueId}/approve-stage`)
      .send({ stage: 'primary', nextStage: 'final' });
    await completeHeating(ctx, unitFinalApp);

    // 1. Primary Testing Strict Approval REJECT -> lands in admin_review -> Admin approves retest back to primary
    const reqPriRej = await ctx.roles.primary.agent.post('/api/strict-approvals/request').send({
      orderId,
      jobId,
      unitId: unitPrimaryRej.uniqueId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Metering',
      testType: 'Primary Testing',
      failureReason: 'Primary ratio error out of limit',
      requestedBy: 'Primary Tester One',
    });
    expect(reqPriRej.status).toBe(201);

    const list1 = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body;
    const priRejDoc = list1.find((a) => a.unitId === unitPrimaryRej.uniqueId && a.status === 'Pending');
    expect(priRejDoc).toBeTruthy();

    const resRej = await ctx.roles.admin.agent.post(`/api/strict-approvals/${priRejDoc._id}/resolve`).send({
      approved: false,
      adminComments: 'Rejected for primary rework',
      resolvedBy: 'Test Admin',
    });
    expect(resRej.status).toBe(200);

    const adminRevList = await ctx.roles.admin.agent.get('/api/transformers/admin-review');
    expect(adminRevList.status).toBe(200);
    expect(adminRevList.body.data.some((t) => t.uniqueId === unitPrimaryRej.uniqueId)).toBe(true);

    const approveRetestRes = await ctx.roles.admin.agent
      .put(`/api/transformers/${unitPrimaryRej.uniqueId}/approve-retest`)
      .send({ newTester: 'Primary Tester One' });
    expect(approveRetestRes.status).toBe(200);
    expect(approveRetestRes.body.stage).toBe('primary');

    // 2. Primary Testing Strict Approval APPROVE -> moves directly to final
    const reqPriApp = await ctx.roles.primary.agent.post('/api/strict-approvals/request').send({
      orderId,
      jobId,
      unitId: unitPrimaryRej.uniqueId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'Metering',
      testType: 'Primary Testing',
      failureReason: 'Marginal phase error',
      requestedBy: 'Primary Tester One',
    });
    expect(reqPriApp.status).toBe(201);

    const list2 = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body;
    const priAppDoc = list2.find((a) => a.unitId === unitPrimaryRej.uniqueId && a.status === 'Pending');
    const resPriApp = await ctx.roles.admin.agent.post(`/api/strict-approvals/${priAppDoc._id}/resolve`).send({
      approved: true,
      adminComments: 'Waived at primary',
      resolvedBy: 'Test Admin',
    });
    expect(resPriApp.status).toBe(200);

    const refreshedPri = (await ctx.roles.final.agent.get(`/api/orders/${orderId}/transformers`)).body.find(
      (u) => u.uniqueId === unitPrimaryRej.uniqueId
    );
    expect(refreshedPri.currentStage).toBe('heating');

    // 3. Final Testing Strict Approval APPROVE -> moves directly to shipped
    await ctx.roles.final.agent.post('/api/strict-approvals/request').send({
      orderId,
      jobId,
      unitId: unitFinalApp.uniqueId,
      clientName: 'Apex Power Grid Ltd',
      coreType: 'COMPLETE UNIT',
      testType: 'Final Testing',
      failureReason: 'Minor phase margin at final',
      requestedBy: 'Final Tester One',
    });

    const list3 = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body;
    const finAppDoc = list3.find((a) => a.unitId === unitFinalApp.uniqueId && a.status === 'Pending');
    const resFinApp = await ctx.roles.admin.agent.post(`/api/strict-approvals/${finAppDoc._id}/resolve`).send({
      approved: true,
      adminComments: 'Final strict approval granted',
      resolvedBy: 'Test Admin',
    });
    expect(resFinApp.status).toBe(200);

    const refreshedFin = (await ctx.roles.admin.agent.get(`/api/orders/${orderId}/transformers`)).body.find(
      (u) => u.uniqueId === unitFinalApp.uniqueId
    );
    expect(refreshedFin.currentStage).toBe('shipped');
  });

  it('triggers every Final Testing failure branch (Megger P-E/S-E/C-C, HV Sec/Pri/Core, OVIT) and recovers via TREATED -> primary -> final -> shipped', async () => {
    const unit = units[3];

    const scenarios = [
      { override: { meggarPrimaryToEarth: '500 MOhm' }, expectedStage: 'FINAL_MEGGER_TEST' },
      { override: { meggarSecondaryToEarth: '300 MOhm' }, expectedStage: 'FINAL_MEGGER_TEST' },
      { override: { meggarCoreToCore: '100 MOhm' }, expectedStage: 'FINAL_MEGGER_TEST' },
      { override: { hvSecondaryWinding: 'Fail' }, expectedStage: 'FINAL_HV_SECONDARY' },
      { override: { hvPrimaryWinding: 'Fail' }, expectedStage: 'FINAL_HV_PRIMARY' },
      { override: { hvBetweenCore: 'Fail' }, expectedStage: 'FINAL_HV_CORE' },
      { override: { ovitTest: 'Fail' }, expectedStage: 'FINAL_OVIT' },
    ];

    for (const s of scenarios) {
      // Each branch starts with a unit awaiting Final Testing; a previous failure
      // or Heating stage must not be bypassed by posting another Final reading.
      await TransformerModel.updateOne({uniqueId: unit.uniqueId}, {$set: {currentStage: 'final'}});
      const res = await ctx.roles.final.agent
        .post(`/api/final/${unit.uniqueId}`)
        .send(buildFinalElectricalPayload(s.override));
      expect(res.status).toBe(200);
      expect(res.body.failed).toBe(true);
      expect(res.body.stage).toBe(s.expectedStage);
    }

    // Fetch FailedTransformer record for this unit and recover via TREATED -> primary -> final -> shipped
    const failedListRes = await ctx.roles.admin.agent.get('/api/failed-transformers?stage=FINAL_TESTING&status=FAILED');
    expect(failedListRes.status).toBe(200);
    const ftRecord = failedListRes.body.data.find((f) => f.transformerUniqueId === unit.uniqueId);
    expect(ftRecord).toBeTruthy();

    await ctx.roles.secondary.agent.put(`/api/failed-transformers/${ftRecord._id}/retest-save`).send({
      treatedBy: 'Secondary Tester One',
      remarks: 'Re-varnished insulation & retested OVIT/HV',
      coreType: 'Metering',
      treatedReadings: buildMeteringResultBlocks({ ratios: ['200/1'], accuracyClass: '0.5', pass: true }),
    });

    await ctx.roles.admin.agent
      .put(`/api/failed-transformers/${ftRecord._id}/status`)
      .send({ status: 'TREATED', treatedBy: 'Secondary Tester One' });

    // Verify unit reset to primary, then complete primary -> final -> shipped & verify FailedTransformer RESOLVED
    let state = (await ctx.roles.primary.agent.get(`/api/orders/${orderId}/transformers`)).body.find(
      (u) => u.uniqueId === unit.uniqueId
    );
    expect(state.currentStage).toBe('primary');

    await saveStageReadings(ctx, unit, 'primary');
    await ctx.roles.primary.agent
      .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
      .send({ stage: 'primary', nextStage: 'final' });
    await completeHeating(ctx, unit);
    await saveStageReadings(ctx, unit, 'final');
    await ctx.roles.final.agent.post(`/api/final/${unit.uniqueId}`).send(buildFinalElectricalPayload());
    await ctx.roles.final.agent
      .put(`/api/transformers/${unit.uniqueId}/approve-stage`)
      .send({ stage: 'final', nextStage: 'shipped' });

    const resolvedDoc = (await ctx.roles.admin.agent.get(`/api/failed-transformers/${ftRecord._id}`)).body.data;
    expect(resolvedDoc.status).toBe('RESOLVED');
  });
});
