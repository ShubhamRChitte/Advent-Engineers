const {startTestServer} = require('./helpers/testServer');
const {saveCoreReadings, completeStage, saveStageReadings} = require('./helpers/workflow');
const f = require('./helpers/pipelineFactories');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {saveFinalWrite} = require('../utils/finalWrite');

describe('Final drafts, explicit approval and immutable approved readings', () => {
  let ctx, order, unit, stale;
  beforeAll(async () => {
    ctx = await startTestServer();
    const payload = f.buildCTOrderPayload({quantity: 1, bypassApproval: true});
    payload.assignments = payload.assignments.filter(assignment => assignment.stage !== 'heating');
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(payload);
    expect(made.status).toBe(201);
    order = await OrderModel.findOne({jobId: made.body.jobId});
    unit = await TransformerModel.findOne({orderId: order._id});
    await saveCoreReadings(ctx, order._id);
    expect((await ctx.roles.core.agent.put('/api/core-tests/approve/' + order._id)).status).toBe(200);
    await completeStage(ctx, unit, 'secondary');
    await completeStage(ctx, unit, 'primary');
  });
  afterAll(async () => { if (ctx) await ctx.stop(); });
  const writes = () => [
    ['/api/final/' + unit.uniqueId, f.buildFinalElectricalPayload()],
    ['/api/final/' + unit.uniqueId + '/generate-save', f.buildFinalElectricalPayload()],
    ...['metering', 'protection', 'ps'].map(type => ['/api/transformer-final-' + type + '-tests', {uniqueId: unit.uniqueId, coreId: type + '-' + unit.uniqueId, [type + '_results']: type === 'metering' ? f.buildMeteringResultBlocks({}) : type === 'ps' ? f.buildPSResults({}) : f.buildProtectionResults({})}]),
  ];
  it('saving a core leaves Final in progress and cannot approve incomplete testing', async () => {
    const [path, payload] = writes()[2];
    expect((await ctx.roles.final.agent.post(path).send(payload)).status).toBe(201);
    expect(await TransformerModel.findById(unit._id).lean()).toMatchObject({currentStage: 'final', testHistory: {final_test: {status: 'In Progress'}}});
    expect((await ctx.roles.final.agent.put('/api/transformers/' + unit.uniqueId + '/approve-stage').send({stage: 'final'})).status).toBe(409);
  });
  it('all saved core and electrical readings still require an explicit approval', async () => {
    await saveStageReadings(ctx, unit, 'final');
    expect(await TransformerModel.findById(unit._id).lean()).toMatchObject({currentStage: 'final', testHistory: {final_test: {status: 'In Progress'}}});
    expect((await OrderModel.findById(order._id)).completionStages.final).toBe(false);
    stale = await TransformerModel.findById(unit._id);
  });
  it('rejects writes by another testing department without changing the report', async () => {
    const before = await TransformerModel.findById(unit._id).lean();
    for (const [path, payload] of writes()) expect((await ctx.roles.primary.agent.post(path).send(payload)).status).toBe(403);
    expect(await TransformerModel.findById(unit._id).lean()).toEqual(before);
  });
  it('locks every Final save endpoint after explicit approval, including admin writes', async () => {
    expect((await ctx.roles.final.agent.put('/api/transformers/' + unit.uniqueId + '/approve-stage').send({stage: 'final'})).status).toBe(200);
    const before = await TransformerModel.findById(unit._id).lean();
    expect(before.currentStage).toBe('shipped');
    for (const role of ['final', 'admin']) for (const [path, payload] of writes()) expect((await ctx.roles[role].agent.post(path).send(payload)).status).toBe(409);
    expect(await TransformerModel.findById(unit._id).lean()).toEqual(before);
  });
  it('rejects a save that read its snapshot before approval committed', async () => {
    const before = await TransformerModel.findById(unit._id).lean();
    stale.testHistory.final_test.polarityResult = 'Fail';
    const response = {status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis()};
    expect(await saveFinalWrite(stale, response)).toBe(false);
    expect(response.status).toHaveBeenCalledWith(409);
    expect(await TransformerModel.findById(unit._id).lean()).toEqual(before);
  });
});
