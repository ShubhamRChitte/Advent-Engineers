const request = require('supertest');
const { startTestServer } = require('./helpers/testServer');
const { buildCTOrderPayload } = require('./helpers/pipelineFactories');
const { OrderModel } = require('../models/OrderModel');
const { TransformerModel } = require('../models/TransformerModel');
const ReadyCore = require('../models/ReadyTransformerModel');

const setup = {coreSizeMm: {id: 60, od: 100, height: 45}, turnsUsed: 100, areaSqCm: 9, mmp: 25.13, coreMaterial: 'Recorded material'};
const limits = {bsatGauss: [1000, 3000], setMilliVolt: [0, 277.64], leLimitMa: [17.14, 34.28]};
const makeCore = () => ({coreType: 'Metering', testSetup: structuredClone(setup), testLimits: structuredClone(limits), tableData: [{date: '01/01/2026', internalCoreNo: 'ZERO-CORE', vendorCoreNo: 'V-1', measuredMa: [0, '0.000001'], result: 'P'}]});

describe('saved report value integrity', () => {
  let adapter, values, validation;
  beforeAll(async () => {
    adapter = await import('../../frontend/src/utils/reportDataAdapter.ts');
    values = await import('../../frontend/src/utils/reportValues.ts');
    validation = await import('../../frontend/src/utils/reportValidation.ts');
  });
  it('preserves zeroes, precision, setup and actual batch identifiers without mutating the source', () => {
    const core = makeCore(), before = JSON.stringify(core);
    const report = adapter.fromPrintableCoreReportProps({order: {jobId: 'ORD-2026-018', batchId: 'ACTUAL-BATCH-42'}, coreData: core});
    expect(report.rows[0].dynamicValues).toEqual({'1': '0', '2': '0.000001'});
    expect(report.bsatColumns[0].setMvValue).toBe('0');
    expect(report.coreSize).toEqual({id: '60', od: '100', ht: '45'});
    expect(report.materialType).toBe('Recorded material');
    expect(report.batchId).toBe('ACTUAL-BATCH-42');
    expect(JSON.stringify(core)).toBe(before);
    expect(validation.coreReportIssues(core)).toEqual([]);
  });
  it('uses missing markers rather than invented dimensions, dates, voltages or limits', () => {
    for (const coreType of ['Metering', 'Protection', 'PS']) {
      const report = adapter.fromPrintableCoreReportProps({order: {jobId: 'ORD-SAVED'}, coreData: {coreType, tableData: []}});
      expect(report.coreSize).toEqual({id: '-', od: '-', ht: '-'});
      expect([report.turnsUsed, report.areaSqCm, report.mmp]).toEqual(['-', '-', '-']);
      expect(report.reportDate).toBe('Not recorded');
      expect(report.batchId).toBe('ORD-SAVED');
      expect(report.bsatColumns.every(column => column.setMvValue === '-' && column.leLimitValue === '-')).toBe(true);
      expect(validation.coreReportIssues({coreType})).not.toEqual([]);
    }
  });
  it('retains zero protection/PS readings and rejects non-finite values and inconsistent columns', () => {
    const report = adapter.fromPrintableCoreReportProps({order: {}, coreData: {coreType: 'Protection', testSpecification: {fluxTesla: 0, voltageV: 0, iexLimitMa: 0}, tableData: [{value: 0, measuredMa: [99]}]}});
    expect(report.rows[0].dynamicValues['1']).toBe('0');
    expect(report.bsatColumns[0]).toMatchObject({bsatValue: '0', setMvValue: '0', leLimitValue: '0'});
    for (const value of [NaN, Infinity, -Infinity, 'NaN', 'Infinity']) expect(values.reportValue(value)).toBe('-');
    const core = makeCore();
    core.testLimits.setMilliVolt.pop();
    expect(validation.coreReportIssues(core).join(' ')).toMatch(/inconsistent/);
  });
  it('never substitutes another ratio based on its array position', () => {
    const rows = [{ratioValue: '100/1', value: 10}, {ratioValue: '200/1', value: 20}];
    expect(values.findReportRatio(rows, '200/1').value).toBe(20);
    expect(values.findReportRatio(rows, '300/1')).toBeUndefined();
    expect(values.findReportRatio([{value: 5}], '200/1')).toBeUndefined();
    expect(values.findReportRatio([{value: 5}], '200/1', true).value).toBe(5);
  });
  it('reads the recorded legacy PS specification and blocks vendor/core identifier mixups', () => {
    const {scalarSpecification} = require('../utils/coreReportSnapshot');
    expect(scalarSpecification({bsatGauss: [0], setMilliVolt: [7.04], leLimitMa: [1150]}, {fluxTesla: 99, voltageV: 99, iexLimitMa: 99})).toEqual({fluxTesla: 0, voltageV: 7.04, iexLimitMa: 1150});
    const core = {...makeCore(), coreType: 'PS', testSpecification: {bsatGauss: [1.5], setMilliVolt: [7.04], leLimitMa: [1150]}};
    core.tableData[0].value = 0;
    const report = adapter.fromPrintableCoreReportProps({order: {}, coreData: core});
    expect(report.bsatColumns[0]).toMatchObject({bsatValue: '1.5', setMvValue: '7.04', leLimitValue: '1150'});
    expect(validation.coreReportIssues(core)).toEqual([]);
    core.tableData[0].vendorCoreNo = core.tableData[0].internalCoreNo;
    expect(validation.coreReportIssues(core).join(' ')).toMatch(/internal core identifier.*vendor/);
    core.testSpecification.setMilliVolt.push(99);
    expect(validation.coreReportIssues(core).join(' ')).toMatch(/specification values/);
  });
});

describe('report API read safety', () => {
  let ctx, order, unit;
  beforeAll(async () => {
    ctx = await startTestServer();
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({quantity: 1, bypassApproval: true}));
    expect(made.status).toBe(201);
    order = await OrderModel.findOne({jobId: made.body.jobId});
    unit = await TransformerModel.findOne({orderId: order._id});
  });
  afterAll(async () => { if (ctx) await ctx.stop(); });
  it('requires authentication and rejects unsupported or structured stages', async () => {
    expect((await request(ctx.app).get('/api/reports/' + unit.uniqueId)).status).toBe(401);
    for (const suffix of ['?stage=unknown', '?stage[x]=primary']) expect((await ctx.roles.admin.agent.get('/api/reports/' + unit.uniqueId + suffix)).status).toBe(400);
  });
  it('returns the requested stage and does not invent a date from a later stage', async () => {
    await TransformerModel.updateOne({_id: unit._id}, {$set: {
      'testHistory.secondary_test.metering_results': [{coreId: 'SAVED', ratioValue: '200/1', rows: [{r100: '11'}]}],
      'testHistory.primary_test.metering_results': [{coreId: 'SAVED', ratioValue: '200/1', rows: [{r100: '22'}]}],
      finalReportData: {generatedAt: new Date('2026-12-22')}
    }, $unset: {'testHistory.primary_test.reportDate': '', 'testHistory.primary_test.timestamp': ''}});
    const report = await ctx.roles.admin.agent.get('/api/reports/' + unit.uniqueId + '?stage=primary');
    expect(report.status).toBe(200);
    expect(report.body.data.readings[0].rows[0].r100).toBe('22');
    expect(report.body.data.reportDate).toBeNull();
  });
  it('recovers matching snapshots without rewriting approved reports or replacing saved setup', async () => {
    await ReadyCore.create({coreId: 'ZERO-CORE', batchId: 'SAVED-BATCH', coreType: 'Metering', linkedOrderId: order._id, testSetup: setup, testLimits: limits, testResults: {measuredMa: [0, 0.5]}});
    await OrderModel.updateOne({_id: order._id}, {$set: {reportData: [{coreType: 'Metering', testSetup: {turnsUsed: 17}, tableData: [{internalCoreNo: 'ZERO-CORE', measuredMa: []}]}]}});
    const before = await OrderModel.findById(order._id).lean();
    const report = await ctx.roles.admin.agent.get('/api/core-tests/report/' + order.jobId);
    expect(report.status).toBe(200);
    expect(report.body.reportData[0].tableData[0].measuredMa).toEqual([0, 0.5]);
    expect(report.body.reportData[0].testSetup.turnsUsed).toBe(17);
    expect(report.body.reportData[0].testSetup.coreSizeMm.id).toBe(60);
    expect(await OrderModel.findById(order._id).lean()).toEqual(before);
  });
  it('does not hydrate from a foreign order or replace a recorded zero', async () => {
    await ReadyCore.create({coreId: 'FOREIGN-CORE', batchId: 'FOREIGN', coreType: 'Metering', linkedOrderId: new (require('mongoose').Types.ObjectId)(), testSetup: setup, testLimits: limits, testResults: {measuredMa: [99]}});
    await OrderModel.updateOne({_id: order._id}, {$set: {reportData: [{coreType: 'Metering', tableData: [{internalCoreNo: 'FOREIGN-CORE', measuredMa: []}]}, {coreType: 'Protection', tableData: [{internalCoreNo: 'ZERO-CORE', value: 0}]}]}});
    const report = await ctx.roles.admin.agent.get('/api/core-tests/report/' + order.jobId);
    expect(report.status).toBe(200);
    expect(report.body.reportData[0].tableData[0].measuredMa).toEqual([]);
    expect(report.body.reportData[0].testSetup).toBeUndefined();
    expect(report.body.reportData[1].tableData[0].value).toBe(0);
  });
  it('preserves a recorded zero when generating an approved report from ready stock', async () => {
    const payload = buildCTOrderPayload({quantity: 1, bypassApproval: true, noOfCores: 1, coreDetails: [{coreType: 'Protection', accuracyClass: '5P', vendorNo: '1', secondaryCurrent: '1'}]});
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(payload);
    expect(made.status).toBe(201);
    const readyOrder = await OrderModel.findOne({jobId: made.body.jobId});
    await ReadyCore.create({coreId: 'READY-ZERO', batchId: 'READY-ZERO-BATCH', coreType: 'Protection', vendorCoreNo: 'Recorded vendor number', linkedOrderId: readyOrder._id, status: 'reserved', testSetup: setup, testLimits: {fluxTesla: 1.5, voltageV: 24.5, iexLimitMa: 35}, testResults: {value: 0, measuredMa: [0], result: 'P'}});
    const approved = await ctx.roles.core.agent.put('/api/core-tests/approve/' + readyOrder._id);
    expect(approved.status).toBe(200);
    const saved = await OrderModel.findById(readyOrder._id).lean();
    expect(saved.reportData[0].tableData[0].value).toBe(0);
    expect(saved.reportData[0].testSetup.turnsUsed).toBe(100);
    expect(saved.reportData[0].testedBy).toBe('Not recorded');
    expect(saved.reportData[0].tableData[0].vendorCoreNo).toBe('Recorded vendor number');
  });
  it('flags an incorrectly relabelled replacement snapshot without silently correcting the saved report', async () => {
    await ReadyCore.create({coreId: 'REPLACED-PS', batchId: 'PS-SOURCE', coreType: 'PS', linkedOrderId: order._id, testResults: {vendorCoreNo: 'Precision Cores Pvt Ltd', measuredMa: [2], result: 'P'}});
    await OrderModel.updateOne({_id: order._id}, {$set: {reportData: [{coreType: 'PS', testSetup: setup, testSpecification: {fluxTesla: 1.5, voltageV: 7.04, iexLimitMa: 1150}, tableData: [{internalCoreNo: 'REPLACED-PS', vendorCoreNo: 'REPLACED-PS', value: 1, result: 'P'}]}]}});
    const before = await OrderModel.findById(order._id).lean();
    const report = await ctx.roles.admin.agent.get('/api/core-tests/report/' + order.jobId);
    expect(report.status).toBe(200);
    const core = report.body.reportData[0];
    expect(core.tableData[0]).toMatchObject({vendorCoreNo: 'REPLACED-PS', value: 1});
    expect(core.integrityIssues.join(' ')).toMatch(/saved vendor.*Precision Cores Pvt Ltd/);
    expect(core.integrityIssues.join(' ')).toMatch(/saved readings differ/);
    const validation = await import('../../frontend/src/utils/reportValidation.ts');
    expect(validation.coreReportIssues(core)).toEqual(expect.arrayContaining(core.integrityIssues));
    expect(await OrderModel.findById(order._id).lean()).toEqual(before);
  });
  it.each(['Metering', 'PS', 'Protection'])('uses the replacement %s test, vendor and setup instead of retaining the failed core values', async coreType => {
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({quantity: 2, bypassApproval: true, noOfCores: 1, coreDetails: [{coreType, accuracyClass: coreType === 'Metering' ? '0.5' : coreType === 'PS' ? 'PS' : '5P', vendorNo: '1', secondaryCurrent: '1'}]}));
    expect(made.status).toBe(201);
    const current = await OrderModel.findOne({jobId: made.body.jobId});
    const target = await TransformerModel.findOne({orderId: current._id});
    const oldId = 'FAILED-' + coreType, newId = 'REPLACEMENT-' + coreType;
    await TransformerModel.updateOne({_id: target._id}, {$set: {currentStage: 'secondary'}});
    await OrderModel.updateOne({_id: current._id}, {$set: {reportData: [{coreType, testSetup: {...setup, turnsUsed: 17}, tableData: [{internalCoreNo: oldId, vendorCoreNo: 'Old vendor', measuredMa: [1, 1], value: 1, result: 'P'}, {internalCoreNo: 'KEEP-' + coreType, vendorCoreNo: 'Old vendor', measuredMa: [1, 1], value: 1, result: 'P'}]}]}});
    await ReadyCore.create({coreId: newId, batchId: 'SOURCE-' + coreType, coreType, vendorCoreNo: 'New vendor', testSetup: {...setup, turnsUsed: 27}, testLimits: coreType === 'Metering' ? limits : {bsatGauss: [1.5], setMilliVolt: [7.04], leLimitMa: [1150]}, testResults: {date: '23/07/2026', measuredMa: coreType === 'Metering' ? [0, 2] : [2], result: 'P'}});
    const result = await ctx.roles.secondary.agent.post('/api/secondary-core-tests/replace-failed-core').send({orderId: current._id, transformerId: target._id, oldCoreId: oldId, newCoreId: newId, coreType});
    expect(result.status).toBe(200);
    const saved = await OrderModel.findById(current._id).lean();
    expect(saved.reportData).toHaveLength(2);
    const audit = (await TransformerModel.findById(target._id).lean()).retestHistory.at(-1);
    expect(audit.coreReportBefore[0].tableData[0]).toMatchObject({internalCoreNo: oldId, vendorCoreNo: 'Old vendor', value: 1});
    expect(saved.reportData[0].testSetup.turnsUsed).toBe(17);
    expect(saved.reportData[0].tableData.map(row => row.internalCoreNo)).toEqual(['KEEP-' + coreType]);
    const replacement = saved.reportData[1];
    expect(replacement.testSetup.turnsUsed).toBe(27);
    expect(replacement.tableData[0]).toMatchObject({internalCoreNo: newId, vendorCoreNo: 'New vendor', date: '23/07/2026', result: 'P'});
    if (coreType === 'Metering') expect(replacement.tableData[0].measuredMa).toEqual([0, 2]);
    else {
      expect(replacement.tableData[0].value).toBe(2);
      expect(replacement.testSpecification).toEqual({fluxTesla: 1.5, voltageV: 7.04, iexLimitMa: 1150});
    }
  });
  it('rejects an unrecorded replacement before changing a report or marking a core failed', async () => {
    await ReadyCore.create({coreId: 'NO-VENDOR', batchId: 'NOT-A-VENDOR', coreType: 'Metering', testResults: {measuredMa: [1], result: 'P'}});
    const before = await OrderModel.findById(order._id).lean();
    const result = await ctx.roles.secondary.agent.post('/api/secondary-core-tests/replace-failed-core').send({orderId: order._id, transformerId: unit._id, oldCoreId: 'REPLACED-PS', newCoreId: 'NO-VENDOR', coreType: 'Metering'});
    expect(result.status).toBe(409);
    expect(await OrderModel.findById(order._id).lean()).toEqual(before);
    expect(await require('../models/FailedCoreModel').FailedCoreModel.findOne({internalCoreNo: 'REPLACED-PS'})).toBeNull();
    expect((await ReadyCore.findOne({coreId: 'NO-VENDOR'})).status).toBe('available');
  });
});
