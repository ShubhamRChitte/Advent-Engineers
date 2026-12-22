const { startTestServer } = require('./helpers/testServer');
const { buildCTOrderPayload, buildPTOrderPayload } = require('./helpers/pipelineFactories');
const { OrderModel } = require('../models/OrderModel');
const { TransformerModel } = require('../models/TransformerModel');

describe('UI workflow data contracts', () => {
  let ctx;
  beforeAll(async () => { ctx = await startTestServer(); });
  afterAll(async () => { if (ctx) await ctx.stop(); });

  async function unit(type, approved) {
    const payload = (type === 'CT' ? buildCTOrderPayload : buildPTOrderPayload)({ quantity: 1, bypassApproval: true });
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(payload);
    expect(made.status).toBe(201);
    const order = await OrderModel.findOne({ jobId: made.body.jobId });
    const transformer = await TransformerModel.findOne({ orderId: order._id });
    await TransformerModel.updateOne({ _id: transformer._id }, approved
      ? type === 'CT' ? { currentStage: 'shipped', 'testHistory.final_test.isApproved': true }
        : { 'testHistory.pt_test.approved': true }
      : { finalReportData: {} });
    return { order, transformer };
  }

  it('lists and accepts only distinct approved transformers of the requested inspection type', async () => {
    const ct = await unit('CT', true), pt = await unit('PT', true), unfinished = await unit('CT', false);
    for (const [type, valid, invalid] of [['ct', ct, pt], ['pt', pt, ct]]) {
      const agent = type === 'ct' ? ctx.roles.final.agent : ctx.roles.ptFinal.agent;
      const available = await agent.get('/api/' + type + '-inspection/available-transformers');
      expect(available.status).toBe(200);
      const ids = available.body.data.map(t => t.transformerId);
      expect(ids).toContain(valid.transformer.uniqueId);
      expect(ids).not.toContain(invalid.transformer.uniqueId);
      expect(ids).not.toContain(unfinished.transformer.uniqueId);
      for (const candidates of [[invalid], [unfinished], [valid, valid]]) {
        const rejected = await agent.post('/api/' + type + '-inspection/batches').send({
          transformers: candidates.map(item => ({ transformerId: item.transformer.uniqueId }))
        });
        expect(rejected.status).toBe(400);
      }
      const created = await agent.post('/api/' + type + '-inspection/batches').send({
        transformers: [{ transformerId: valid.transformer.uniqueId, jobId: 'forged', customerName: 'forged' }]
      });
      expect(created.status).toBe(200);
      expect(created.body.data.transformers[0].jobId).toBe(valid.order.jobId);
      expect(created.body.data.transformers[0].customerName).toBe(valid.order.clientName);
    }
  });

  it('keeps order counts disjoint and includes both CT and PT completed statuses in client statistics', async () => {
    for (const status of ['Pending Approval', 'Assigned', 'In Progress', 'Core Testing Completed', 'COMPLETED', 'PT Testing Completed']) {
      const { order } = await unit('CT', false);
      await OrderModel.updateOne({ _id: order._id }, { status, clientName: 'UX Count Regression' });
    }
    const list = await ctx.roles.admin.agent.get('/api/admin/orders?paginated=true&limit=50');
    expect(list.status).toBe(200);
    const counts = list.body.counts;
    expect(counts.Assigned + counts['In Testing'] + counts.Completed).toBe(counts.all);
    const stats = await ctx.roles.admin.agent.get('/api/orders/clients/stats');
    expect(stats.body.clients.find(c => c.name === 'UX Count Regression').completedOrders).toBe(2);
    const dashboard = await ctx.roles.entry.agent.get('/api/dashboard/entry-stats');
    expect(dashboard.body.recentOrders.find(o => o.jobId === list.body.orders[0].jobId).status).toBe('Completed');
  });
  it('keeps CT active and completed queues scoped to the selected test stage', async () => {
    for (const stage of ['secondary', 'primary', 'final']) {
      const {agent, user} = ctx.roles[stage], name = user.name || user.fullName;
      const active = await unit('CT', false), completed = await unit('CT', false);
      await TransformerModel.updateOne({_id: active.transformer._id}, {
        currentStage: stage, ['assignments.' + stage + '_tester']: name,
        ['testHistory.' + stage + '_test']: {status:'In Progress', tester:name}
      });
      await TransformerModel.updateOne({_id: completed.transformer._id}, {
        currentStage:'shipped', ['assignments.' + stage + '_tester']: name,
        ['testHistory.' + stage + '_test']: {status:'Completed', tester:name}
      });
      const activeList = await agent.get('/api/assigneed_orders?type=active&stage=' + stage);
      const completedList = await agent.get('/api/assigneed_orders?type=history&stage=' + stage);
      expect(activeList.status).toBe(200); expect(completedList.status).toBe(200);
      expect(activeList.body.find(order => order.jobId === active.order.jobId)).toMatchObject({status:'in-testing', assignedUnitIds:[active.transformer.uniqueId]});
      expect(activeList.body.some(order => order.jobId === completed.order.jobId)).toBe(false);
      expect(completedList.body.find(order => order.jobId === completed.order.jobId)).toMatchObject({status:'completed', assignedUnitIds:[completed.transformer.uniqueId]});
      expect(completedList.body.some(order => order.jobId === active.order.jobId)).toBe(false);
    }
  });

  it('filters client totals by inclusive order creation dates and rejects invalid ranges', async () => {
    const clientName = 'UX Date Boundary Regression';
    for (const [createdAt, status] of [['2025-12-31T23:59:59Z', 'Assigned'], ['2026-01-01T00:00:00Z', 'COMPLETED'], ['2026-01-31T23:59:59.999Z', 'Assigned'], ['2026-02-01T00:00:00Z', 'Assigned']]) {
      const { order } = await unit('CT', false);
      await OrderModel.collection.updateOne({ _id: order._id }, { $set: { clientName, createdAt: new Date(createdAt), status } });
    }
    const stats = await ctx.roles.admin.agent.get('/api/orders/clients/stats?from=2026-01-01&to=2026-01-31');
    expect(stats.status).toBe(200);
    expect(stats.body.clients.find(c => c.name === clientName)).toMatchObject({ totalOrders: 2, completedOrders: 1, inProgressOrders: 1 });
    for (const query of ['from=2026-02-01&to=2026-01-31', 'from=2026-02-30&to=2026-03-31', 'from=2026-01-01']) {
      expect((await ctx.roles.admin.agent.get('/api/orders/clients/stats?' + query)).status).toBe(400);
    }
  });

  it('searches all employees before pagination, treats search as literal text and filters status', async () => {
    const { UserModel } = require('../models/UserModel');
    await UserModel.collection.insertMany(Array.from({length: 25}, (_, index) => ({
      employeeId: 'UX-SEARCH-' + index, fullName: 'UX Search ' + index, activeStatus: index === 24,
      department: 'UX department', departments: ['UX department'], createdAt: new Date(2026, 0, index + 1)
    })));
    const agent = ctx.roles.admin.agent;
    const result = await agent.get('/api/auth/all-employees?paginated=true&limit=1&search=UX-SEARCH-24&status=active');
    expect(result.status).toBe(200);
    expect(result.body.totalCount).toBe(1);
    expect(result.body.users[0].employeeId).toBe('UX-SEARCH-24');
    expect((await agent.get('/api/auth/all-employees?paginated=true&search=UX-SEARCH-24&status=inactive')).body.totalCount).toBe(0);
    expect((await agent.get('/api/auth/all-employees?paginated=true&search=' + encodeURIComponent('.*'))).body.totalCount).toBe(0);
    expect((await ctx.roles.entry.agent.get('/api/auth/all-employees?search=UX')).status).toBe(403);
  });

  it('invalidates previous batch passes when limits change and revalidates before stock approval', async () => {
    const agent = ctx.roles.core.agent;
    const made = await agent.post('/api/pre-test-batches/create').send({coreType:'Metering', numberOfCores:1, turns:'10', vendorName:'ABC Electricals'});
    expect(made.status).toBe(201);
    const id = made.body.batchId, coreId = made.body.readings[0].internalCoreNo;
    const setup = {coreMaterial:'M4CRGO', turnsUsed:10, coreSizeMm:{id:10,od:20,height:10}};
    expect((await agent.patch('/api/pre-test-batches/'+id).send({testSetup:setup,testLimits:{leLimitMa:[5]}})).status).toBe(200);
    expect((await agent.post('/api/pre-test-batches/'+id+'/save-reading').send({reading:{internalCoreNo:coreId,measuredMa:[1],result:'P'}})).status).toBe(200);
    const changed = await agent.patch('/api/pre-test-batches/'+id).send({testLimits:{leLimitMa:[0.5]}});
    expect(changed.body.requiresRevalidation).toBe(true);
    expect(changed.body.readings[0].measuredMa).toEqual([1]);
    expect(changed.body.readings[0].result).toBe('');
    expect((await agent.post('/api/pre-test-batches/'+id+'/approve')).status).toBe(400);
    const failed = await agent.patch('/api/pre-test-batches/'+id).send({revalidate:true});
    expect(failed.body.readings[0].result).toBe('F');
    await agent.patch('/api/pre-test-batches/'+id).send({testLimits:{leLimitMa:[2]}});
    const passed = await agent.patch('/api/pre-test-batches/'+id).send({revalidate:true});
    expect(passed.body.readings[0].result).toBe('P');
    expect((await agent.post('/api/pre-test-batches/'+id+'/approve')).status).toBe(200);
  });

  it('blocks CT inspection completion when tested core IDs are missing', async () => {
    const {order,transformer} = await unit('CT',true), agent=ctx.roles.final.agent;
    const batch=await agent.post('/api/ct-inspection/batches').send({transformers:[{transformerId:transformer.uniqueId}]});
    const path='/api/ct-inspection/report/'+batch.body.data._id+'/'+transformer.uniqueId;
    expect((await agent.post(path).send({polarityResult:'Pass'})).status).toBe(400);
    expect((await agent.patch('/api/ct-inspection/batches/'+batch.body.data._id+'/transformers/'+transformer.uniqueId+'/status').send({status:'Completed'})).status).toBe(400);
    const history={isApproved:true};
    for(const [index,core]of order.coreDetails.entries()){
      const type=core.coreType.toLowerCase(), field=type+'_results';
      history[field] ||= [];
      history[field].push({internalCoreNo:'UX-INSPECTION-'+index});
    }
    await TransformerModel.updateOne({_id:transformer._id},{'testHistory.final_test':history});
    expect((await agent.post(path).send({polarityResult:'Pass'})).status).toBe(200);
  });

});
