const {startTestServer} = require('./helpers/testServer');
const {buildCTOrderPayload} = require('./helpers/pipelineFactories');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {FailedTransformerModel} = require('../models/FailedTransformerModel');
const ReadyCore = require('../models/ReadyTransformerModel');
const {PreTestBatchModel} = require('../models/PreTestBatchModel');
const {Types} = require('mongoose');

describe('Current Core Testing report follows explicit replacements', () => {
  let ctx;
  beforeAll(async () => {ctx = await startTestServer();});
  afterAll(async () => {if (ctx) await ctx.stop();});
  async function make(type = 'PS') {
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({quantity: 1, bypassApproval: true, noOfCores: 1, coreDetails: [{coreType: type, accuracyClass: type === 'Metering' ? '0.5' : type === 'Protection' ? '5P' : 'PS', secondaryCurrent: '1'}]}));
    expect(made.status).toBe(201);
    const order = await OrderModel.findOne({jobId: made.body.jobId}).lean();
    const unit = await TransformerModel.findOne({orderId: order._id}).lean();
    const old = order.jobId + '-OLD', next = order.jobId + '-NEW';
    await OrderModel.updateOne({_id: order._id}, {$set: {reportData: [{coreType: type, testSetup: {turnsUsed: 99}, tableData: [{internalCoreNo: old, vendorCoreNo: 'Original vendor', value: 99, measuredMa: [99], result: 'P'}]}]}});
    return {order, unit, old, next, type};
  }
  const event = (item, old = item.old, next = item.next, date = '2026-12-23T10:00:00Z') => ({action: 'Core Replaced', coreNumber: 1, coreType: item.type.toLowerCase(), oldCoreId: old, newCoreId: next, treatedAt: new Date(date)});
  async function source(item, coreId = item.next, owner = item.order._id) {
    const batchId = 'BATCH-' + coreId;
    await PreTestBatchModel.create({batchId, vendorName: 'New vendor', coreType: item.type, numberOfCores: 1, turns: '27', createdBy: new Types.ObjectId(), testSetup: {turnsUsed: 27, coreSizeMm: {id: 20, od: 40, height: 30}}, testLimits: {fluxTesla: 1.5, voltageV: 7.04, iexLimitMa: 1150}, readings: [{internalCoreNo: coreId, date: '22/12/2026', vendorCoreNo: 'New vendor', measuredMa: [0, 2], result: 'P'}]});
    await ReadyCore.create({coreId, batchId, coreType: item.type, linkedOrderId: owner, testResults: {vendorCoreNo: 'New vendor', measuredMa: item.type === 'Metering' ? [0, 2] : [0], result: 'P'}});
  }
  const read = async item => {
    const response = await ctx.roles.admin.agent.get('/api/core-tests/report/' + item.order.jobId);
    expect(response.status).toBe(200);
    return response.body;
  };
  it.each(['Metering', 'PS', 'Protection'])('reflects Failed Transformer %s replacement and keeps the original snapshot', async type => {
    const item = await make(type);
    await source(item);
    await TransformerModel.updateOne({_id: item.unit._id}, {$set: {currentStage: 'secondary_failed', ['testHistory.secondary_test.' + type.toLowerCase() + '_results']: [{internalCoreNo: item.old, coreId: item.old}], 'testHistory.secondary_test.coreAssignments': [{coreNumber: 1, coreType: type.toLowerCase(), coreId: item.old}]}});
    const failure = await FailedTransformerModel.create({transformerId: item.unit._id, orderId: item.order._id, coreType: type, reportedBy: 'Tester', failureReason: 'Replacement required', stage: 'SECONDARY_TESTING'});
    const result = await ctx.roles.secondary.agent.put('/api/failed-transformers/' + failure._id + '/replace-core').send({coreNumber: 1, coreType: type.toLowerCase(), oldCoreId: item.old, newCoreId: item.next});
    expect(result.status).toBe(200);
    const original = await OrderModel.findById(item.order._id).lean();
    const report = await read(item);
    expect(report.reportData.flatMap(group => group.tableData.map(row => row.internalCoreNo))).toEqual([item.next]);
    const group = report.reportData[0];
    expect(group.testSetup.turnsUsed).toBe(27);
    expect(group.tableData[0]).toMatchObject({internalCoreNo: item.next, vendorCoreNo: 'New vendor', date: '22/12/2026', result: 'P'});
    if (type === 'Metering') expect(group.tableData[0].measuredMa).toEqual([0, 2]);
    else expect(group.tableData[0].value).toBe(0);
    expect(report.coreReplacements[0]).toMatchObject({oldCoreId: item.old, newCoreId: item.next});
    expect((await TransformerModel.findById(item.unit._id)).testHistory.secondary_test.coreAssignments[0].coreId).toBe(item.next);
    expect(await OrderModel.findById(item.order._id).lean()).toEqual(original);
    expect(original.reportData[0].tableData[0].internalCoreNo).toBe(item.old);
    expect(await require('../models/FailedCoreModel').FailedCoreModel.findOne({internalCoreNo: item.old}).lean()).toMatchObject({replacementInternalCoreNo: item.next, vendorCoreNo: 'Original vendor'});
  });
  it('resolves chained replacements without writing on GET or copying an old reading', async () => {
    const item = await make();
    const last = item.next + '-LAST';
    await source(item); await source(item, last);
    await TransformerModel.updateOne({_id: item.unit._id}, {$set: {retestHistory: [event(item), event(item, item.next, last, '2026-12-23T11:00:00Z')]}});
    const before = await TransformerModel.findById(item.unit._id).lean();
    const report = await read(item);
    expect(report.reportData.flatMap(group => group.tableData.map(row => row.internalCoreNo))).toEqual([last]);
    expect(report.coreReplacements).toHaveLength(2);
    expect(report.reportData[0].tableData[0].value).toBe(0);
    expect(await TransformerModel.findById(item.unit._id).lean()).toEqual(before);
  });
  it.each([false, true])('shows missing replacement data honestly, including a foreign source (%s)', async foreign => {
    const item = await make();
    if (foreign) await source(item, item.next, new Types.ObjectId());
    await TransformerModel.updateOne({_id: item.unit._id}, {$set: {retestHistory: [event(item)]}});
    const report = await read(item);
    expect(report.reportData[0].tableData[0]).toMatchObject({internalCoreNo: item.next, value: '', vendorCoreNo: '', result: ''});
    expect(report.reportData[0].integrityIssues.join(' ')).toMatch(/snapshot.*unavailable/);
  });
  it.each(['cycle', 'conflict'])('flags an ambiguous %s rather than guessing', async kind => {
    const item = await make();
    const extra = kind === 'cycle' ? event(item, item.next, item.old) : event(item, item.old, item.next + '-OTHER');
    await TransformerModel.updateOne({_id: item.unit._id}, {$set: {retestHistory: [event(item), extra]}});
    const report = await read(item);
    expect(report.reportData[0].tableData[0].internalCoreNo).toBe(item.old);
    expect(report.reportData[0].integrityIssues.join(' ')).toMatch(/Conflicting or cyclic/);
  });
});
