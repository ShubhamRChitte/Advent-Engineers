const request = require('supertest');
const { startTestServer } = require('./helpers/testServer');
const { buildCTOrderPayload, buildMeteringResultBlocks } = require('./helpers/pipelineFactories');
const { succeeded, saveCoreReadings, saveStageReadings, completeHeating } = require('./helpers/workflow');
const { TransformerModel } = require('../models/TransformerModel');
const { OrderModel } = require('../models/OrderModel');
const { UserModel } = require('../models/UserModel');

describe('Release security, workflow integrity and reporting regressions', () => {
  let ctx;
  beforeAll(async () => { ctx = await startTestServer(); });
  afterAll(async () => { if (ctx) await ctx.stop(); });

  async function newUnit() {
    const created = succeeded(await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({ quantity: 1, bypassApproval: true })));
    const order = await OrderModel.findOne({ jobId: created.body.jobId });
    const unit = await TransformerModel.findOne({ orderId: order._id });
    return { order, unit };
  }

  it('rejects guests on approvals, client statistics, legacy orders and test submissions', async () => {
    const guest = request(ctx.app);
    for (const url of ['/api/strict-approvals', '/api/orders/clients/stats', '/allorders', '/api/dashboard/entry-stats', '/api/dashboard/stats']) {
      expect((await guest.get(url)).status, url).toBe(401);
    }
    expect((await guest.post('/api/strict-approvals/request').send({})).status).toBe(401);
    expect((await guest.post('/api/strict-approvals/000000000000000000000001/resolve').send({ approved: true })).status).toBe(401);
    expect((await guest.post('/api/transformer-primary-metering-tests').send({})).status).toBe(401);
  });

  it('restricts order approval, strict resolution, retest approval and accuracy changes to admins', async () => {
    const { order, unit } = await newUnit();
    const entry = ctx.roles.entry.agent;
    expect((await entry.put(`/api/orders/${order._id}/approve`)).status).toBe(403);
    expect((await entry.post('/api/create-order').send(buildCTOrderPayload({ bypassApproval: true }))).status).toBe(403);
    expect((await entry.get('/api/strict-approvals')).status).toBe(403);
    expect((await entry.post('/api/strict-approvals/000000000000000000000001/resolve').send({ approved: true })).status).toBe(403);
    expect((await entry.put(`/api/transformers/${unit.uniqueId}/approve-retest`).send({})).status).toBe(403);
    expect((await entry.post('/api/accuracy-limits').send({})).status).toBe(403);
    expect((await entry.delete('/api/accuracy-limits/000000000000000000000001')).status).toBe(403);
  });

  it('rejects inactive logins, existing sessions and bearer tokens', async () => {
    const user = ctx.roles.core;
    const agent = request.agent(ctx.app);
    succeeded(await agent.post('/api/auth/login').send({ employeeId: user.spec.employeeId, password: ctx.TEST_PASSWORD }));
    await UserModel.updateOne({ employeeId: user.spec.employeeId }, { activeStatus: false });
    try {
      expect((await request(ctx.app).post('/api/auth/login').send({ employeeId: user.spec.employeeId, password: ctx.TEST_PASSWORD })).status).toBe(401);
      expect((await agent.get('/api/allorders')).status).toBe(401);
      expect((await request(ctx.app).get('/api/allorders').auth(user.token, { type: 'bearer' })).status).toBe(401);
    } finally {
      await UserModel.updateOne({ employeeId: user.spec.employeeId }, { activeStatus: true });
    }
  });

  it('destroys the cookie session on logout and supports bearer session checks', async () => {
    const agent = request.agent(ctx.app);
    const login = succeeded(await agent.post('/api/auth/login').send({ employeeId: 'ADM001', password: ctx.TEST_PASSWORD }));
    expect((await request(ctx.app).get('/api/auth/check-auth').auth(login.body.token, { type: 'bearer' })).body.isAuthenticated).toBe(true);
    succeeded(await agent.post('/api/auth/logout'));
    expect((await agent.get('/api/auth/check-auth')).body.isAuthenticated).toBe(false);
    expect((await agent.get('/api/allorders')).status).toBe(401);
  });

  it('rejects wrong-role, unassigned, incomplete, stale and forged stage approvals without changing records', async () => {
    const { order, unit } = await newUnit();
    const url = `/api/transformers/${unit.uniqueId}/approve-stage`;
    expect((await ctx.roles.entry.agent.put(url).send({ stage: 'final', nextStage: 'shipped' })).status).toBe(403);
    expect((await ctx.roles.final.agent.put(url).send({ stage: 'final' })).status).toBe(409);
    expect((await ctx.roles.core.agent.put(`/api/core-tests/approve/${order._id}`)).status).toBe(409);
    expect((await ctx.roles.admin.agent.put('/api/core-tests/approve-batch').send({ jobId: order.jobId, internalCoreNos: ['fake-001'] })).status).toBe(409);
    expect((await TransformerModel.findById(unit._id)).currentStage).toBe('core');
    await saveCoreReadings(ctx, order._id);
    succeeded(await ctx.roles.core.agent.put(`/api/core-tests/approve/${order._id}`));
    expect((await ctx.roles.secondary.agent.put(url).send({ stage: 'secondary', nextStage: 'shipped' })).status).toBe(409);
    expect((await ctx.roles.secondary.agent.put(url).send({ stage: 'secondary' })).status).toBe(409);
    await TransformerModel.updateOne({ _id: unit._id }, { 'assignments.secondary_tester': 'Another Engineer' });
    expect((await ctx.roles.secondary.agent.put(url).send({ stage: 'secondary' })).status).toBe(403);
    await TransformerModel.updateOne({ _id: unit._id }, { 'assignments.secondary_tester': ctx.roles.secondary.spec.fullName });
    await saveStageReadings(ctx, unit, 'secondary');
    succeeded(await ctx.roles.secondary.agent.put(url).send({ stage: 'secondary' }));
    expect((await ctx.roles.secondary.agent.put(url).send({ stage: 'secondary' })).status).toBe(409);
    expect((await TransformerModel.findById(unit._id)).currentStage).toBe('primary');
    await saveStageReadings(ctx, unit, 'primary');
    succeeded(await ctx.roles.primary.agent.put(url).send({ stage: 'primary', nextStage: 'final' }));
    expect((await TransformerModel.findById(unit._id)).currentStage).toBe('heating');
  });

  it.each(['', 'NaN', 'Infinity', '0.1junk', '0.5', '-0.5', '0.50001'])('blocks incomplete or out-of-limit metering approval (%s)', async value => {
    const { order, unit } = await newUnit();
    await TransformerModel.updateOne({ _id: unit._id }, { currentStage: 'secondary' });
    await saveStageReadings(ctx, unit, 'secondary');
    const blocks = buildMeteringResultBlocks({ pass: true });
    blocks[0].rows[0].r100 = value;
    succeeded(await ctx.roles.secondary.agent.post('/api/transformer-secondary-metering-tests').send({ uniqueId: unit.uniqueId, coreId: `metering-${unit.uniqueId}`, status: 'Pass', tester: ctx.roles.secondary.spec.fullName, metering_results: blocks }));
    const approval = await ctx.roles.secondary.agent.put(`/api/transformers/${unit.uniqueId}/approve-stage`).send({ stage: 'secondary' });
    expect(approval.status, JSON.stringify(approval.body)).toBe(409);
    expect((await TransformerModel.findById(unit._id)).currentStage).toBe('secondary');
  });

  it('resolves concurrent engineering waivers once, records real identity and closes the stage failure', async () => {
    const { order, unit } = await newUnit();
    await TransformerModel.updateOne({ _id: unit._id }, { currentStage: 'secondary' });
    const { FailedTransformerModel } = require('../models/FailedTransformerModel');
    const failure = await FailedTransformerModel.create({ transformerId: unit._id, orderId: order._id,
      coreType: 'METERING', failureReason: 'Engineering review', reportedBy: 'Secondary Tester', stage: 'SECONDARY_TESTING' });
    succeeded(await ctx.roles.secondary.agent.post('/api/strict-approvals/request').send({ orderId: order._id, jobId: order.jobId, unitId: unit.uniqueId, testType: 'Secondary Testing', failureReason: 'Engineering review', requestedBy: 'Forged name' }));
    const approval = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body.find(a => a.unitId === unit.uniqueId);
    expect(approval.requestedBy).toBe(ctx.roles.secondary.spec.fullName);
    const url = `/api/strict-approvals/${approval._id}/resolve`;
    expect((await ctx.roles.admin.agent.post(url).send({ approved: 'false' })).status).toBe(400);
    const responses = await Promise.all([1, 2].map(() => ctx.roles.admin.agent.post(url).send({ approved: true, resolvedBy: 'Forged admin' })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await ctx.roles.admin.agent.post(url).send({ approved: false })).status).toBe(409);
    const saved = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body.find(a => a._id === approval._id);
    expect(saved.resolvedBy).toBe(ctx.roles.admin.spec.fullName);
    expect(saved.status).toBe('Approved');
    expect((await TransformerModel.findById(unit._id)).currentStage).toBe('primary');
    expect((await FailedTransformerModel.findById(failure._id)).status).toBe('RESOLVED');
  });

  it('rolls back a waiver resolution if its transformer is missing', async () => {
    const { order, unit } = await newUnit();
    await TransformerModel.updateOne({ _id: unit._id }, { currentStage: 'secondary' });
    succeeded(await ctx.roles.secondary.agent.post('/api/strict-approvals/request').send({ orderId: order._id, unitId: unit.uniqueId, testType: 'Secondary Testing', failureReason: 'Review required' }));
    const approval = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body.find(a => a.unitId === unit.uniqueId);
    await TransformerModel.deleteOne({ _id: unit._id });
    expect((await ctx.roles.admin.agent.post(`/api/strict-approvals/${approval._id}/resolve`).send({ approved: true })).status).toBe(404);
    const saved = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body.find(a => a._id === approval._id);
    expect(saved.status).toBe('Pending');
    expect(saved.resolvedBy).toBeUndefined();
  });

  it('allows only one concurrent stage approval and blocks the legacy batch bypass', async () => {
    const { order, unit } = await newUnit();
    const url = `/api/secondary-core-tests/complete-batch/${order._id}`;
    expect((await ctx.roles.entry.agent.put(url)).status).toBe(403);
    expect((await ctx.roles.secondary.agent.put(url)).status).toBe(409);
    await TransformerModel.updateOne({ _id: unit._id }, { currentStage: 'secondary' });
    await saveStageReadings(ctx, unit, 'secondary');
    const responses = await Promise.all([1, 2].map(() => ctx.roles.secondary.agent.put(`/api/transformers/${unit.uniqueId}/approve-stage`).send({ stage: 'secondary' })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await TransformerModel.findById(unit._id)).currentStage).toBe('primary');
  });

  it('heating approval advances only units covered by the process record', async () => {
    const created = succeeded(await ctx.roles.admin.agent.post('/api/create-order').send(buildCTOrderPayload({ quantity: 2, bypassApproval: true })));
    const order = await OrderModel.findOne({ jobId: created.body.jobId });
    await TransformerModel.updateMany({ orderId: order._id }, { currentStage: 'heating' });
    const units = await TransformerModel.find({ orderId: order._id }).sort({ uniqueId: 1 });
    await completeHeating(ctx, units[0]);
    expect((await TransformerModel.findById(units[0]._id)).currentStage).toBe('final');
    expect((await TransformerModel.findById(units[1]._id)).currentStage).toBe('heating');
    expect((await OrderModel.findById(order._id)).completionStages.heating).toBe(false);
  });

  it('rejects missing configured metering loads', async () => {
    const { unit } = await newUnit();
    await TransformerModel.updateOne({ _id: unit._id }, { currentStage: 'secondary' });
    await saveStageReadings(ctx, unit, 'secondary');
    await TransformerModel.updateOne({ _id: unit._id }, { $pop: { 'testHistory.secondary_test.metering_results.0.rows': 1 } });
    expect((await ctx.roles.secondary.agent.put(`/api/transformers/${unit.uniqueId}/approve-stage`).send({ stage: 'secondary' })).status).toBe(409);
  });

  it('returns PT dashboard data with real active transformer ObjectIds and counts completed orders correctly', async () => {
    const { order } = await newUnit();
    const timer = await ctx.roles.admin.agent.get('/api/pt-timer/dashboard');
    expect(timer.status).toBe(200);
    await OrderModel.updateOne({ _id: order._id }, { status: 'COMPLETED' });
    const stats = (await ctx.roles.admin.agent.get('/api/orders/clients/stats')).body.clients.find(c => c.name === order.clientName);
    expect(stats.completedOrders).toBeGreaterThanOrEqual(1);
    const entry = succeeded(await ctx.roles.entry.agent.get('/api/dashboard/entry-stats'));
    expect(entry.body.stats.totalOrders).toBe(await OrderModel.countDocuments());
    expect(entry.body.stats.activeOrders).toBe(await OrderModel.countDocuments({ status: { $nin: ['Completed', 'COMPLETED'] } }));
    expect(entry.body.recentOrders).toHaveLength(Math.min(5, entry.body.stats.totalOrders));
  });

  it('rejects invalid limit values and records the editor of a valid update', async () => {
    const payload = { transformerType: 'CT', coreType: 'metering', accuracyClass: '0.5', limits: [{ load: '100%', ratioLimit: -1, phaseLimit: 30 }] };
    expect((await ctx.roles.admin.agent.post('/api/accuracy-limits').send(payload)).status).toBe(400);
    payload.limits[0].ratioLimit = 0.5;
    const saved = succeeded(await ctx.roles.admin.agent.post('/api/accuracy-limits').send(payload));
    expect(saved.body.updatedBy).toBe(String(ctx.roles.admin.user.id));
  });
});
