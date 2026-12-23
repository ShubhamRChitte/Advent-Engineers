const {startTestServer} = require('./helpers/testServer');
const {buildCTOrderPayload} = require('./helpers/pipelineFactories');
const ReadyCore = require('../models/ReadyTransformerModel');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {FailedCoreModel} = require('../models/FailedCoreModel');
const {FailedTransformerModel} = require('../models/FailedTransformerModel');

describe('Used history and active failure queues', () => {
  let ctx, order, units;
  beforeAll(async () => {
    ctx = await startTestServer();
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({quantity: 6, bypassApproval: true}));
    expect(made.status).toBe(201);
    order = await OrderModel.findOne({jobId: made.body.jobId});
    units = await TransformerModel.find({orderId: order._id}).sort({uniqueId: 1});
  });
  afterAll(async () => {if (ctx) await ctx.stop();});
  it('clears only Used history and preserves reserved cores, source readings and counts', async () => {
    const used = await ReadyCore.create({coreId: 'HISTORY-USED', batchId: 'HISTORY-BATCH', coreType: 'PS', status: 'used', linkedOrderId: order._id, testResults: {value: 0, vendorCoreNo: 'Source vendor', result: 'P'}});
    const reserved = await ReadyCore.create({coreId: 'HISTORY-RESERVED', batchId: 'HISTORY-BATCH', coreType: 'PS', status: 'reserved', linkedOrderId: order._id});
    await ReadyCore.create({coreId: 'HISTORY-AVAILABLE', batchId: 'HISTORY-BATCH', coreType: 'PS', status: 'available'});
    const before = await ReadyCore.findById(reserved._id).lean();
    expect((await ctx.roles.secondary.agent.post('/api/ready-transformers/clear-used-history')).status).toBe(403);
    const clear = await ctx.roles.core.agent.post('/api/ready-transformers/clear-used-history');
    expect(clear.status).toBe(200);
    expect(clear.body.cleared).toBe(1);
    expect((await ctx.roles.admin.agent.post('/api/ready-transformers/clear-used-history')).body.cleared).toBe(0);
    expect(await ReadyCore.findById(reserved._id).lean()).toEqual(before);
    expect(await ReadyCore.findById(used._id).lean()).toMatchObject({status: 'used', testResults: {value: 0}, linkedOrderId: order._id});
    for (const suffix of ['?paginated=true&status=history', '?status=history']) {
      const response = await ctx.roles.admin.agent.get('/api/ready-transformers' + suffix);
      expect(response.status).toBe(200);
      expect((response.body.data || response.body).map(core => core.coreId)).toEqual(['HISTORY-RESERVED']);
    }
    const stats = (await ctx.roles.admin.agent.get('/api/ready-transformers/analytics')).body;
    expect(stats).toMatchObject({historyUsed: 0, used: 1, reserved: 1, available: 1});
    await OrderModel.updateOne({_id: order._id}, {$set: {reportData: [{coreType: 'PS', tableData: [{internalCoreNo: used.coreId}]}]}});
    const report = await ctx.roles.admin.agent.get('/api/core-tests/report/' + order.jobId);
    expect(report.body.reportData[0].tableData[0].value).toBe(0);
  });
  it('hides returned and reused cores in every active list and count while retaining their records', async () => {
    for (const [index, data] of [{}, {status: 'RETURNED'}, {status: 'REUSED'}, {status: 'REUSE_TESTING'}, {returnStatus: 'RETURNED'}].entries()) await FailedCoreModel.create({orderId: order._id, internalCoreNo: 'FAILURE-' + index, vendorCoreNo: 'Vendor', coreType: 'PS', failureReason: 'Test', failureStage: 'SECONDARY_TEST', ...data});
    const list = await ctx.roles.admin.agent.get('/api/failed-cores?limit=1000');
    const count = await ctx.roles.core.agent.get('/api/failed-cores/count');
    expect(list.body.data.map(core => core.internalCoreNo)).toEqual(['FAILURE-0']);
    expect(list.body.total).toBe(1);
    expect(count.body.count).toBe(1);
    expect((await ctx.roles.admin.agent.get('/api/failed-cores/order/' + order._id)).body.count).toBe(1);
    expect(await FailedCoreModel.countDocuments({orderId: order._id})).toBe(5);
    const active = list.body.data[0];
    expect((await ctx.roles.core.agent.put('/api/failed-cores/' + active._id + '/reuse')).status).toBe(200);
    expect((await ctx.roles.core.agent.get('/api/failed-cores/count')).body.count).toBe(0);
    expect(await ReadyCore.findOne({coreId: active.internalCoreNo}).lean()).toMatchObject({status: 'pending_test'});
  });
  it('exposes Secondary, Primary and Final failures to Secondary regardless of who reported them', async () => {
    for (const [index, stage] of ['SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING', 'PT_TESTING'].entries()) await FailedTransformerModel.create({transformerId: units[index]._id, transformerUniqueId: units[index].uniqueId, orderId: order._id, coreType: 'PS', stage, failureReason: 'Test', reportedBy: 'Another tester'});
    await FailedTransformerModel.create({transformerId: units[4]._id, transformerUniqueId: units[4].uniqueId, orderId: order._id, coreType: 'PS', stage: 'SECONDARY_TESTING', status: 'RESOLVED', failureReason: 'Old failure', reportedBy: 'Another tester'});
    const list = await ctx.roles.secondary.agent.get('/api/failed-transformers');
    expect(list.body.data.filter(record => record.status === 'FAILED').map(record => record.stage).sort()).toEqual(['FINAL_TESTING', 'PRIMARY_TESTING', 'SECONDARY_TESTING']);
    expect((await ctx.roles.secondary.agent.get('/api/failed-transformers/count')).body.count).toBe(3);
    expect((await ctx.roles.admin.agent.get('/api/failed-transformers/count')).body.count).toBe(4);
    expect((await ctx.roles.admin.agent.get('/api/failed-transformers/count?stage=SECONDARY_TESTING,PRIMARY_TESTING,FINAL_TESTING')).body.count).toBe(3);
  });
  it('counts the same current units as the list when legacy duplicate failure records exist', async () => {
    await FailedTransformerModel.create({transformerId: units[0]._id, transformerUniqueId: units[0].uniqueId, orderId: order._id, coreType: 'Metering', stage: 'PRIMARY_TESTING', failureReason: 'Latest failure', reportedBy: 'Other tester'});
    const response = await ctx.roles.secondary.agent.get('/api/failed-transformers?status=FAILED');
    const count = await ctx.roles.secondary.agent.get('/api/failed-transformers/count');
    expect(response.body.data).toHaveLength(3);
    expect(count.body.count).toBe(response.body.data.length);
    expect(response.body.data.find(record => record.transformerUniqueId === units[0].uniqueId).failureReason).toBe('Latest failure');
    expect(await FailedTransformerModel.countDocuments({transformerId: units[0]._id})).toBe(2);
  });
});
