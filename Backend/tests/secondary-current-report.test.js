const {startTestServer} = require('./helpers/testServer');
const f = require('./helpers/pipelineFactories');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {MODELS} = require('../utils/secondaryHandoff');

describe('Current Secondary report after a core replacement', () => {
  let ctx, coreIds;
  beforeAll(async () => {ctx = await startTestServer(); coreIds = (await import('../../frontend/src/utils/stageReportCoreIds.ts')).stageReportCoreIds;});
  afterAll(async () => {if (ctx) await ctx.stop();});
  const readings = type => type === 'metering' ? f.buildMeteringResultBlocks({ratios: ['100/1', '200/1']}) : type === 'ps'
    ? [...f.buildPSResults({ratioValue: '100/1'}), ...f.buildPSResults({ratioValue: '200/1'})]
    : [...f.buildProtectionResults({ratioValue: '100/1'}), ...f.buildProtectionResults({ratioValue: '200/1'})];
  async function make(type) {
    const coreType = {metering: 'Metering', ps: 'PS', protection: 'Protection'}[type];
    const response = await ctx.roles.admin.agent.post('/api/create-order').send(f.buildCTOrderPayload({quantity: 1, noOfCores: 1, bypassApproval: true, coreDetails: [{coreType, accuracyClass: type === 'metering' ? '0.5' : type === 'ps' ? 'PS' : '5P'}]}));
    expect(response.status).toBe(201);
    const order = await OrderModel.findOne({jobId: response.body.jobId}).lean();
    const unit = await TransformerModel.findOne({orderId: order._id}).lean();
    const old = order.jobId + '-OLD', next = order.jobId + '-NEW';
    const current = readings(type).map(row => ({...row, internalCoreNo: next, coreId: next}));
    const stale = [{...readings(type)[0], internalCoreNo: old, coreId: old, ratioValue: '200/1'}];
    await TransformerModel.updateOne({_id: unit._id}, {$set: {currentStage: 'primary', retestHistory: [{action: 'Core Replaced', coreType: type, oldCoreId: old, newCoreId: next}],
      'testHistory.secondary_test': {status: 'Completed', [type + 'CoreId']: next, coreAssignments: [{coreNumber: 1, coreType: type, coreId: next}], [type + '_results']: [...current, ...stale]},
      'testHistory.primary_test': {status: 'In Progress', [type + '_results']: stale}}});
    return {order, unit, old, next};
  }
  it.each(['metering', 'ps', 'protection'])('prints one current %s core with both ratios and retains history without writing on GET', async type => {
    const item = await make(type);
    const before = await TransformerModel.findById(item.unit._id).lean();
    expect(coreIds(before, 'secondary', type)).toEqual([item.next]);
    const report = await ctx.roles.admin.agent.get('/api/reports/' + item.unit.uniqueId + '?stage=secondary');
    expect(report.status).toBe(200);
    expect(report.body.data.testHistory.secondary_test[type + '_results'].map(row => row.internalCoreNo)).toEqual([item.next, item.next]);
    expect(report.body.data.testHistory.secondary_test[type + '_results'].map(row => row.ratioValue)).toEqual(['100/1', '200/1']);
    expect(report.body.data.testHistory.primary_test[type + '_results'][0].internalCoreNo).toBe(item.old);
    expect(coreIds(before, 'primary', type)).toEqual([item.old]);
    expect(await TransformerModel.findById(item.unit._id).lean()).toEqual(before);
  });
  it.each(['metering', 'ps', 'protection'])('rejects stale %s saves for a replaced core before altering any readings', async type => {
    const item = await make(type);
    const before = await TransformerModel.findById(item.unit._id).lean();
    const result = await ctx.roles.secondary.agent.post('/api/transformer-secondary-' + type + '-tests').send({uniqueId: item.unit.uniqueId, coreId: item.old, orderId: item.order._id, tester: 'Secondary Tester One', status: 'Pass', [type + '_results']: readings(type)});
    expect(result.status).toBe(409);
    expect(result.body.message).toMatch(/no longer assigned|replaced/);
    expect(await TransformerModel.findById(item.unit._id).lean()).toEqual(before);
    expect(await MODELS[type].findOne({orderId: item.order._id, coreId: item.old})).toBeNull();
    const saved = await ctx.roles.secondary.agent.post('/api/transformer-secondary-' + type + '-tests').send({uniqueId: item.unit.uniqueId, coreId: item.next, orderId: item.order._id, tester: 'Secondary Tester One', status: 'Pass', [type + '_results']: readings(type)});
    expect(saved.status).toBe(201);
  });
  it('rejects stale unassigned pool saves using the order replacement audit', async () => {
    const item = await make('metering');
    await OrderModel.updateOne({_id: item.order._id}, {$set: {coreReplacements: [{action: 'Core Replaced', coreType: 'Metering', oldCoreId: item.old, newCoreId: item.next}]}});
    const result = await ctx.roles.secondary.agent.post('/api/transformer-secondary-metering-tests').send({uniqueId: item.old, coreId: item.old, orderId: item.order._id, tester: 'Secondary Tester One', status: 'Pass', metering_results: readings('metering')});
    expect(result.status).toBe(409);
    expect(await MODELS.metering.findOne({orderId: item.order._id, coreId: item.old})).toBeNull();
  });
  it('uses distinct assigned core slots rather than result order for genuine repeated core types', () => {
    const unit = {testHistory: {secondary_test: {coreAssignments: [{coreNumber: 1, coreType: 'metering', coreId: 'A'}, {coreNumber: 2, coreType: 'metering', coreId: 'B'}], metering_results: [{internalCoreNo: 'OLD'}, {internalCoreNo: 'B'}, {internalCoreNo: 'A'}]}}};
    expect(coreIds(unit, 'secondary', 'metering')).toEqual(['A', 'B']);
  });
  it('uses explicit replacement history for legacy units without assignment arrays', () => {
    const unit = {retestHistory: [{action: 'Core Replaced', coreType: 'metering', oldCoreId: 'OLD', newCoreId: 'NEW'}], testHistory: {secondary_test: {metering_results: [{internalCoreNo: 'NEW'}, {internalCoreNo: 'OLD'}]}}};
    expect(coreIds(unit, 'secondary', 'metering')).toEqual(['NEW']);
    expect(require('../utils/secondaryReport').currentSecondaryReport(unit).testHistory.secondary_test.metering_results).toEqual([{internalCoreNo: 'NEW'}]);
  });
});
