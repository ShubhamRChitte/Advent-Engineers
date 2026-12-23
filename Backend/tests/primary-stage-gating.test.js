const {startTestServer} = require('./helpers/testServer');
const {saveCoreReadings, saveStageReadings} = require('./helpers/workflow');
const {buildCTOrderPayload, buildMeteringResultBlocks, buildProtectionResults, buildPSResults} = require('./helpers/pipelineFactories');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');

const readings = {
  metering: () => buildMeteringResultBlocks({ratios: ['200/1', '100/1']}),
  protection: () => buildProtectionResults({ratioValue: '200/1'}),
  ps: () => buildPSResults({ratioValue: '200/1'}),
};

describe('Primary Testing stage eligibility', () => {
  let ctx, order, units;
  beforeAll(async () => {
    ctx = await startTestServer();
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({quantity: 5, bypassApproval: true}));
    expect(made.status).toBe(201);
    order = await OrderModel.findOne({jobId: made.body.jobId});
    await saveCoreReadings(ctx, order._id);
    expect((await ctx.roles.core.agent.put('/api/core-tests/approve/' + order._id)).status).toBe(200);
    units = await TransformerModel.find({orderId: order._id}).sort({uniqueId: 1}).lean();
    expect(units.every(unit => unit.currentStage === 'secondary')).toBe(true);
  });
  afterAll(async () => { if (ctx) await ctx.stop(); });

  function payload(type, unit = units[0]) {
    return {uniqueId: unit.uniqueId, orderId: order._id, coreId: type + '-' + unit.uniqueId, tester: 'Primary Tester One', [type + '_results']: readings[type]()};
  }

  it('keeps a five-unit Secondary order out of both active and combined Primary queues', async () => {
    for (const type of ['active', '']) {
      const result = await ctx.roles.primary.agent.get('/api/assigneed_orders?stage=primary' + (type ? '&type=' + type : ''));
      expect(result.status).toBe(200);
      expect(result.body.some(item => item.jobId === order.jobId)).toBe(false);
    }
    const secondary = await ctx.roles.secondary.agent.get('/api/assigneed_orders?stage=secondary&type=active');
    expect(secondary.body.find(item => item.jobId === order.jobId).assignedUnitIds).toHaveLength(5);
  });

  it.each(['metering', 'protection', 'ps'])('rejects early Primary %s submissions without changing saved readings', async type => {
    const before = await TransformerModel.findById(units[0]._id).lean();
    const result = await ctx.roles.primary.agent.post('/api/transformer-primary-' + type + '-tests').send(payload(type));
    expect(result.status).toBe(409);
    expect(result.body.message).toMatch(/Complete and approve Secondary Testing/);
    expect(await TransformerModel.findById(units[0]._id).lean()).toEqual(before);
  });

  it('also rejects an early Primary save by an admin', async () => {
    const result = await ctx.roles.admin.agent.post('/api/transformer-primary-metering-tests').send(payload('metering'));
    expect(result.status).toBe(409);
  });

  it('opens the order for Primary allocation once every core type has approval, while unreleased units remain at Secondary', async () => {
    await saveStageReadings(ctx, units[0], 'secondary');
    const approved = await ctx.roles.secondary.agent.put('/api/transformers/' + units[0].uniqueId + '/approve-stage').send({stage: 'secondary'});
    expect(approved.status).toBe(200);
    expect((await OrderModel.findById(order._id)).currentStage).toBe('secondary');
    // An unassigned future unit must not bypass the stage filter either.
    await TransformerModel.updateOne({_id: units[1]._id}, {$unset: {'assignments.primary_tester': ''}});
    const primary = await ctx.roles.primary.agent.get('/api/assigneed_orders?stage=primary&type=active');
    expect(primary.status).toBe(200);
    expect(primary.body.find(item => item.jobId === order.jobId).assignedUnitIds.sort()).toEqual(units.map(unit => unit.uniqueId).sort());
    const secondary = await ctx.roles.secondary.agent.get('/api/assigneed_orders?stage=secondary&type=active');
    const remaining = secondary.body.find(item => item.jobId === order.jobId).assignedUnitIds;
    expect(remaining).toHaveLength(4);
    expect(remaining).not.toContain(units[0].uniqueId);
  });

  it.each(['metering', 'protection', 'ps'])('accepts Primary %s readings after the unit reaches Primary', async type => {
    const result = await ctx.roles.primary.agent.post('/api/transformer-primary-' + type + '-tests').send(payload(type));
    expect(result.status).toBe(201);
    const unit = await TransformerModel.findById(units[0]._id).lean();
    expect(unit.currentStage).toBe('primary');
    expect(unit.testHistory.primary_test[type + '_results']).not.toHaveLength(0);
    expect((await TransformerModel.findById(units[2]._id)).currentStage).toBe('secondary');
  });
});
