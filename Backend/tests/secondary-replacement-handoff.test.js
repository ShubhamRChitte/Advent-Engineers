const {startTestServer} = require('./helpers/testServer');
const {saveCoreReadings} = require('./helpers/workflow');
const f = require('./helpers/pipelineFactories');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const ReadyCore = require('../models/ReadyTransformerModel');
const {MODELS} = require('../utils/secondaryHandoff');

describe('Unassigned Secondary replacements and Primary handoff', () => {
  let ctx, layout;
  beforeAll(async () => {ctx = await startTestServer(); layout = (await import('../../frontend/src/utils/coreReportLayout.ts')).coreReportLayout;});
  afterAll(async () => {if (ctx) await ctx.stop();});
  async function make(quantity = 1) {
    const created = await ctx.roles.admin.agent.post('/api/create-order').send(f.buildCTOrderPayload({quantity, bypassApproval: true, coreDetails: [
      {coreType: 'Metering', accuracyClass: '0.5', secondaryCurrent: '1'},
      {coreType: 'PS', accuracyClass: '', secondaryCurrent: '1'},
      {coreType: 'Protection', accuracyClass: '', secondaryCurrent: '1'},
    ]}));
    expect(created.status).toBe(201);
    const order = await OrderModel.findOne({jobId: created.body.jobId}).lean();
    await saveCoreReadings(ctx, order._id);
    expect((await ctx.roles.core.agent.put('/api/core-tests/approve/' + order._id)).status).toBe(200);
    return {order: await OrderModel.findById(order._id).lean(), unit: await TransformerModel.findOne({orderId: order._id}).lean()};
  }
  async function approve(item, type, id) {
    const values = type === 'metering' ? f.buildMeteringResultBlocks({}) : type === 'ps' ? f.buildPSResults({}) : f.buildProtectionResults({});
    const result = await ctx.roles.secondary.agent.post('/api/transformer-secondary-' + type + '-tests').send({uniqueId: id, coreId: id, orderId: item.order._id, tester: 'Secondary Tester One', status: 'Pass', [type + '_results']: values});
    expect(result.status).toBe(201);
  }
  it.each(['Metering', 'PS', 'Protection'].flatMap(type => [13, 14].map(remaining => [type, remaining])))('appends an unassigned %s replacement with %i remaining rows and allocates it in Primary', async (type, remaining) => {
    const item = await make(remaining + 1);
    const original = item.order.reportData.find(g => g.coreType === type);
    const old = original.tableData[0].internalCoreNo, next = old + '-REPLACEMENT';
    await ReadyCore.create({coreId: next, coreType: type, batchId: next + '-BATCH', testSetup: original.testSetup,
      testLimits: type === 'Metering' ? original.testLimits : original.testSpecification,
      testResults: {date: '23/12/2026', vendorCoreNo: 'Replacement vendor', measuredMa: type === 'Metering' ? [0, 2, 3, 4] : [0], value: 0, result: 'P'}});
    const result = await ctx.roles.secondary.agent.post('/api/secondary-core-tests/replace-failed-core').send({orderId: item.order._id, uniqueId: old, oldCoreId: old, newCoreId: next, coreType: type});
    expect(result.status).toBe(200);
    const before = await OrderModel.findById(item.order._id).lean();
    const report = await ctx.roles.admin.agent.get('/api/core-tests/report/' + item.order.jobId);
    expect(report.status).toBe(200);
    expect(report.body.coreReplacements).toEqual(expect.arrayContaining([expect.objectContaining({coreType: type, oldCoreId: old, newCoreId: next})]));
    expect(report.body.coreReplacements).toHaveLength(1);
    const appended = layout(report.body, 'append').groups.filter(g => g.coreType === type);
    expect(appended).toHaveLength(1);
    expect(appended[0].tableData).toHaveLength(remaining + 1);
    expect(Math.ceil(appended[0].tableData.length / 14)).toBe(remaining === 13 ? 1 : 2);
    expect(appended[0].tableData.at(-1)).toMatchObject({internalCoreNo: next, vendorCoreNo: 'Replacement vendor'});
    expect(layout(report.body, 'separate').groups.filter(g => g.coreType === type)).toHaveLength(2);
    expect(await OrderModel.findById(item.order._id).lean()).toEqual(before);
    const ids = {};
    for (const core of item.order.coreDetails) {
      const id = core.coreType === type ? next : item.order.reportData.find(g => g.coreType === core.coreType).tableData[0].internalCoreNo;
      ids[core.coreType.toLowerCase()] = id;
      await approve(item, core.coreType.toLowerCase(), id);
    }
    const assigned = await ctx.roles.primary.agent.put('/api/transformers/' + item.unit.uniqueId + '/assign-approved-cores').send({selections: item.order.coreDetails.map((core, i) => ({coreNumber: i + 1, coreId: ids[core.coreType.toLowerCase()]}))});
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect((await TransformerModel.findById(item.unit._id)).currentStage).toBe('primary');
  });
  it('still rejects out-of-limit approved records when the order class is blank', async () => {
    const item = await make();
    const ids = {};
    for (const core of item.order.coreDetails) {
      const type = core.coreType.toLowerCase();
      ids[type] = item.order.reportData.find(g => g.coreType === core.coreType).tableData[0].internalCoreNo;
      await approve(item, type, ids[type]);
    }
    await MODELS.protection.updateOne({orderId: item.order._id, coreId: ids.protection}, {$set: {'protection_results.0.ratioError100': 999}});
    const result = await ctx.roles.primary.agent.put('/api/transformers/' + item.unit.uniqueId + '/assign-approved-cores').send({selections: item.order.coreDetails.map((core, i) => ({coreNumber: i + 1, coreId: ids[core.coreType.toLowerCase()]}))});
    expect(result.status).toBe(409);
    expect(result.body.message).toMatch(/out of limits/);
    for (const type of Object.keys(ids)) expect((await MODELS[type].findOne({orderId: item.order._id, coreId: ids[type]})).isAssigned).toBe(false);
    expect((await TransformerModel.findById(item.unit._id)).currentStage).toBe('secondary');
  });
  it.each(['reserved', 'used'])('groups an older %s replacement without inventing its missing old/new audit link or writing on GET', async status => {
    const item = await make(2);
    const original = item.order.reportData.find(g => g.coreType === 'Metering');
    const old = original.tableData[0].internalCoreNo, next = old + '-LEGACY';
    await require('../models/FailedCoreModel').FailedCoreModel.create({orderId: item.order._id, internalCoreNo: old, vendorCoreNo: 'Original vendor', coreType: 'METERING', failureStage: 'SECONDARY_TEST', failureReason: 'Legacy pool replacement'});
    const row = {...original.tableData[0], internalCoreNo: next, vendorCoreNo: 'Legacy replacement vendor'};
    const groups = item.order.reportData.map(g => g.coreType === 'Metering' ? {...g, tableData: g.tableData.slice(1)} : g);
    groups.push({...original, tableData: [row]});
    await ReadyCore.create({coreId: next, batchId: next + '-BATCH', coreType: 'Metering', status, linkedOrderId: item.order._id, testSetup: original.testSetup, testLimits: original.testLimits, testResults: {...row}});
    await OrderModel.updateOne({_id: item.order._id}, {$set: {reportData: groups}});
    const before = await OrderModel.findById(item.order._id).lean();
    const response = await ctx.roles.admin.agent.get('/api/core-tests/report/' + item.order.jobId);
    expect(response.status).toBe(200);
    expect(response.body.coreReplacements).toEqual(status === 'reserved' ? [{coreType: 'Metering', newCoreId: next, historyUnavailable: true}] : []);
    expect(response.body.coreReplacementLayoutTypes).toEqual(['Metering']);
    expect(layout(response.body, 'append').groups.find(g => g.coreType === 'Metering').tableData.map(r => r.internalCoreNo)).toEqual([original.tableData[1].internalCoreNo, next]);
    expect(await OrderModel.findById(item.order._id).lean()).toEqual(before);
  });
});
