const {startTestServer} = require('./helpers/testServer');
const {saveCoreReadings} = require('./helpers/workflow');
const f = require('./helpers/pipelineFactories');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {MODELS} = require('../utils/secondaryHandoff');
const {NotificationModel} = require('../models/NotificationModel');

describe('Secondary core pool handoff and Primary allocation', () => {
  let ctx;
  beforeAll(async () => { ctx = await startTestServer(); });
  afterAll(async () => { if (ctx) await ctx.stop(); });
  async function make(quantity = 2, coreDetails) {
    const made = await ctx.roles.admin.agent.post('/api/create-order').send(f.buildCTOrderPayload({quantity, bypassApproval: true, ...(coreDetails ? {coreDetails, noOfCores: coreDetails.length} : {})}));
    expect(made.status).toBe(201);
    const order = await OrderModel.findOne({jobId: made.body.jobId}).lean();
    await saveCoreReadings(ctx, order._id);
    expect((await ctx.roles.core.agent.put('/api/core-tests/approve/' + order._id)).status).toBe(200);
    return {order, units: await TransformerModel.find({orderId: order._id}).sort({uniqueId: 1}).lean(), ids: {}};
  }
  async function approve(item, type, index = 1) {
    const coreId = item.order.jobId + '-HANDOFF-' + type + '-' + index;
    let blocks = type === 'metering' ? f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']}) : type === 'ps' ? [...f.buildPSResults({ratioValue: '200/1'}), ...f.buildPSResults({ratioValue: '100/1'})] : [...f.buildProtectionResults({ratioValue: '200/1'}), ...f.buildProtectionResults({ratioValue: '100/1'})];
    const result = await ctx.roles.secondary.agent.post('/api/transformer-secondary-' + type + '-tests').send({uniqueId: coreId, coreId, orderId: item.order._id, tester: 'Secondary Tester One', status: 'Pass', [type + '_results']: blocks});
    expect(result.status).toBe(201);
    (item.ids[type] ||= []).push(coreId);
    return coreId;
  }
  const selections = item => item.order.coreDetails.map((slot, index) => ({coreNumber: index + 1, coreId: item.ids[slot.coreType.toLowerCase()][item.order.coreDetails.slice(0, index).filter(other => other.coreType === slot.coreType).length]}));
  const queue = stage => ctx.roles[stage].agent.get('/api/assigneed_orders?stage=' + stage + '&type=active');

  it('opens Primary only after approval of every required core type, before transformer assignment', async () => {
    const item = await make();
    for (const type of ['metering', 'ps']) {
      await approve(item, type);
      expect((await queue('primary')).body.some(order => order.jobId === item.order.jobId)).toBe(false);
    }
    await approve(item, 'protection');
    expect((await queue('primary')).body.find(order => order.jobId === item.order.jobId)).toMatchObject({assignedUnitIds: item.units.map(unit => unit.uniqueId), secondaryHandoff: {primaryAvailable: true, readyUnitSets: 1}});
    expect((await TransformerModel.findById(item.units[0]._id)).currentStage).toBe('secondary');
  });

  it('assigns an approved set atomically and prevents another transformer claiming the same cores', async () => {
    const item = await make();
    for (const type of ['metering', 'ps', 'protection']) await approve(item, type);
    const results = await Promise.all(item.units.map(unit => ctx.roles.primary.agent.put('/api/transformers/' + unit.uniqueId + '/assign-approved-cores').send({selections: selections(item)})));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const saved = await TransformerModel.find({orderId: item.order._id}).lean();
    const ready = saved.find(unit => unit.currentStage === 'primary');
    expect(saved.filter(unit => unit.currentStage === 'primary')).toHaveLength(1);
    expect(ready.testHistory.secondary_test.coreAssignments).toHaveLength(3);
    expect(ready.testHistory.secondary_test.metering_results[0].internalCoreNo).toBe(item.ids.metering[0]);
    expect(ready.testHistory.secondary_test.metering_results[0].rows[0].r100).toBe(f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']})[0].rows[0].r100);
    for (const type of ['metering', 'ps', 'protection']) expect((await MODELS[type].findOne({orderId: item.order._id})).assignedUniqueId).toBe(ready.uniqueId);
    const waiting = saved.find(unit => unit.currentStage === 'secondary');
    expect((await ctx.roles.primary.agent.post('/api/transformer-primary-metering-tests').send({uniqueId: waiting.uniqueId, coreId: item.ids.metering[0], metering_results: f.buildMeteringResultBlocks({})})).status).toBe(409);
    const before = await TransformerModel.findById(ready._id).lean();
    expect((await ctx.roles.primary.agent.post('/api/transformer-primary-metering-tests').send({uniqueId: ready.uniqueId, coreId: 'ANOTHER-TRANSFORMERS-CORE', metering_results: f.buildMeteringResultBlocks({})})).status).toBe(409);
    expect(await TransformerModel.findById(ready._id).lean()).toEqual(before);
    expect((await ctx.roles.primary.agent.post('/api/transformer-primary-metering-tests').send({uniqueId: ready.uniqueId, coreId: item.ids.metering[0], tester: 'Primary Tester One', metering_results: f.buildMeteringResultBlocks({ratios: ['200/1', '100/1']})})).status).toBe(201);
  });

  it('rejects missing, duplicate and foreign-order core selections without partial assignment', async () => {
    const item = await make(), foreign = await make();
    for (const type of ['metering', 'ps', 'protection']) await approve(item, type);
    await approve(foreign, 'metering');
    const valid = selections(item);
    for (const bad of [valid.slice(1), valid.map(() => valid[0]), [{...valid[0], coreId: foreign.ids.metering[0]}, ...valid.slice(1)]]) {
      const before = await TransformerModel.findById(item.units[0]._id).lean();
      const result = await ctx.roles.primary.agent.put('/api/transformers/' + item.units[0].uniqueId + '/assign-approved-cores').send({selections: bad});
      expect([400, 409]).toContain(result.status);
      expect(await TransformerModel.findById(item.units[0]._id).lean()).toEqual(before);
      for (const type of ['metering', 'ps', 'protection']) expect((await MODELS[type].findOne({orderId: item.order._id})).isAssigned).toBe(false);
    }
  });

  it('prevents concurrent claims through Secondary and Primary assignment screens', async () => {
    const item = await make();
    for (const type of ['metering', 'ps', 'protection']) await approve(item, type);
    const results = await Promise.all([
      ctx.roles.primary.agent.put('/api/transformers/' + item.units[0].uniqueId + '/assign-approved-cores').send({selections: selections(item)}),
      ctx.roles.secondary.agent.put('/api/transformers/' + item.units[1].uniqueId + '/assign-secondary-cores').send({meteringCoreId: item.ids.metering[0], psCoreId: item.ids.ps[0], protectionCoreId: item.ids.protection[0]}),
    ]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const owners = [];
    for (const type of ['metering', 'ps', 'protection']) owners.push((await MODELS[type].findOne({orderId: item.order._id})).assignedUniqueId);
    expect(new Set(owners).size).toBe(1);
    expect(item.units.map(unit => unit.uniqueId)).toContain(owners[0]);
  });

  it('requires different cores for repeated slots of the same type', async () => {
    const item = await make(1, [{coreType: 'Metering', accuracyClass: '0.5', secondaryCurrent: '1'}, {coreType: 'Metering', accuracyClass: '0.5', secondaryCurrent: '1'}, {coreType: 'Protection', accuracyClass: '5P', secondaryCurrent: '1'}]);
    await approve(item, 'metering'); await approve(item, 'protection');
    const allocation = await ctx.roles.primary.agent.get('/api/orders/' + item.order._id + '/primary-allocation');
    expect(allocation.body.data.summary).toMatchObject({primaryAvailable: true, readyUnitSets: 0});
    expect((await ctx.roles.primary.agent.put('/api/transformers/' + item.units[0].uniqueId + '/assign-approved-cores').send({selections: [{coreNumber: 1, coreId: item.ids.metering[0]}, {coreNumber: 2, coreId: item.ids.metering[0]}, {coreNumber: 3, coreId: item.ids.protection[0]}]})).status).toBe(400);
    await approve(item, 'metering', 2);
    expect((await ctx.roles.primary.agent.put('/api/transformers/' + item.units[0].uniqueId + '/assign-approved-cores').send({selections: selections(item)})).status).toBe(200);
    const saved = await TransformerModel.findById(item.units[0]._id).lean();
    expect([...new Set(saved.testHistory.secondary_test.metering_results.map(result => result.internalCoreNo))]).toEqual(item.ids.metering);
  });

  it('finishes Secondary only after all required cores are approved, removes the active order and preserves Primary allocation', async () => {
    const item = await make();
    for (const type of ['metering', 'ps', 'protection']) await approve(item, type);
    const path = '/api/orders/' + item.order._id + '/finish-secondary';
    expect((await ctx.roles.secondary.agent.post(path)).status).toBe(409);
    expect((await ctx.roles.primary.agent.post(path)).status).toBe(403);
    for (const type of ['metering', 'ps', 'protection']) await approve(item, type, 2);
    expect((await ctx.roles.secondary.agent.post(path)).status).toBe(200);
    expect((await queue('secondary')).body.some(order => order.jobId === item.order.jobId)).toBe(false);
    expect((await queue('primary')).body.some(order => order.jobId === item.order.jobId)).toBe(true);
    const completed = await ctx.roles.secondary.agent.get('/api/assigneed_orders?stage=secondary&type=history');
    expect(completed.body.some(order => order.jobId === item.order.jobId)).toBe(true);
    expect((await OrderModel.findById(item.order._id)).completionStages.secondary).toBe(true);
    const notifications = await NotificationModel.countDocuments({orderId: item.order._id, type: 'STAGE_TRANSITION'});
    expect((await ctx.roles.secondary.agent.post(path)).status).toBe(200);
    expect(await NotificationModel.countDocuments({orderId: item.order._id, type: 'STAGE_TRANSITION'})).toBe(notifications);
    expect((await ctx.roles.primary.agent.put('/api/transformers/' + item.units[0].uniqueId + '/assign-approved-cores').send({selections: selections(item)})).status).toBe(200);
  });

  const allocate = (item, unit, index = 0) => ctx.roles.primary.agent.put('/api/transformers/' + unit.uniqueId + '/assign-approved-cores').send({selections: item.order.coreDetails.map((slot, position) => ({coreNumber: position + 1, coreId: item.ids[slot.coreType.toLowerCase()][index]}))});
  async function fullPool(item) {
    for (let index = 1; index <= item.order.quantity; index++) {
      for (const type of ['metering', 'ps', 'protection']) await approve(item, type, index);
    }
  }

  it('automatically closes Secondary when simultaneous last allocations release the whole order', async () => {
    const item = await make();
    await fullPool(item);
    const results = await Promise.all(item.units.map((unit, index) => allocate(item, unit, index)));
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect(await OrderModel.findById(item.order._id).lean()).toMatchObject({currentStage: 'primary', completionStages: {secondary: true}});
    expect((await queue('secondary')).body.some(order => order.jobId === item.order.jobId)).toBe(false);
    expect((await queue('primary')).body.some(order => order.jobId === item.order.jobId)).toBe(true);
    expect(await NotificationModel.countDocuments({orderId: item.order._id, type: 'STAGE_TRANSITION'})).toBe(1);
    const before = await TransformerModel.find({orderId: item.order._id}).sort({uniqueId: 1}).lean();
    expect((await ctx.roles.secondary.agent.post('/api/orders/' + item.order._id + '/finish-secondary')).status).toBe(200);
    expect(await TransformerModel.find({orderId: item.order._id}).sort({uniqueId: 1}).lean()).toEqual(before);
    expect(await NotificationModel.countDocuments({orderId: item.order._id, type: 'STAGE_TRANSITION'})).toBe(1);
  });

  it('does not infer whole-order completion from one tester\'s released subset', async () => {
    const item = await make();
    await fullPool(item);
    expect((await allocate(item, item.units[0])).status).toBe(200);
    await TransformerModel.updateOne({_id: item.units[1]._id}, {$set: {'assignments.secondary_tester': 'Another Secondary Tester'}});
    const order = (await queue('secondary')).body.find(order => order.jobId === item.order.jobId);
    expect(order.secondaryHandoff.finished).toBe(false);
    expect((await OrderModel.findById(item.order._id)).completionStages.secondary).toBe(false);
  });

  it('repairs a stale Secondary flag during Primary approval without changing saved report readings', async () => {
    const item = await make(1);
    await fullPool(item);
    expect((await allocate(item, item.units[0])).status).toBe(200);
    await OrderModel.updateOne({_id: item.order._id}, {$set: {'completionStages.secondary': false, currentStage: 'secondary'}});
    const secondary = (await TransformerModel.findById(item.units[0]._id).lean()).testHistory.secondary_test;
    for (const type of ['metering', 'ps', 'protection']) {
      const result = await ctx.roles.primary.agent.post('/api/transformer-primary-' + type + '-tests').send({uniqueId: item.units[0].uniqueId, orderId: item.order._id, coreId: item.ids[type][0], tester: 'Primary Tester One', [type + '_results']: secondary[type + '_results']});
      expect(result.status).toBe(201);
    }
    const before = await TransformerModel.findById(item.units[0]._id).lean();
    const approved = await ctx.roles.primary.agent.put('/api/transformers/' + item.units[0].uniqueId + '/approve-stage').send({stage: 'primary'});
    expect(approved.status).toBe(200);
    const after = await TransformerModel.findById(item.units[0]._id).lean();
    expect(after.currentStage).toBe('heating');
    expect(after.testHistory.secondary_test).toEqual(secondary);
    for (const type of ['metering', 'ps', 'protection']) expect(after.testHistory.primary_test[type + '_results']).toEqual(before.testHistory.primary_test[type + '_results']);
    expect(await OrderModel.findById(item.order._id).lean()).toMatchObject({currentStage: 'heating', completionStages: {secondary: true, primary: true}});
    expect((await queue('secondary')).body.some(order => order.jobId === item.order.jobId)).toBe(false);
  });

  it('treats late Finish as idempotent and never moves Final or completed orders back to Primary', async () => {
    for (const stage of ['final', 'completed']) {
      const item = await make(1);
      await fullPool(item);
      await allocate(item, item.units[0]);
      await TransformerModel.updateOne({_id: item.units[0]._id}, {$set: {currentStage: stage === 'completed' ? 'shipped' : 'final'}});
      await OrderModel.updateOne({_id: item.order._id}, {$set: {currentStage: stage, status: stage === 'completed' ? 'COMPLETED' : 'In Progress', 'completionStages.secondary': false}});
      const before = await TransformerModel.findById(item.units[0]._id).lean();
      const path = '/api/orders/' + item.order._id + '/finish-secondary';
      expect((await ctx.roles.secondary.agent.post(path)).status).toBe(200);
      expect((await ctx.roles.secondary.agent.post(path)).status).toBe(200);
      expect(await OrderModel.findById(item.order._id).lean()).toMatchObject({currentStage: stage, completionStages: {secondary: true}});
      expect(await TransformerModel.findById(item.units[0]._id).lean()).toEqual(before);
      expect(await NotificationModel.countDocuments({orderId: item.order._id, type: 'STAGE_TRANSITION'})).toBe(1);
    }
  });

  it('keeps legacy orders out of Secondary once all units are downstream, without mutating data on GET', async () => {
    const item = await make(1);
    await fullPool(item);
    await allocate(item, item.units[0]);
    await OrderModel.updateOne({_id: item.order._id}, {$set: {currentStage: 'secondary', 'completionStages.secondary': false}});
    const before = await OrderModel.findById(item.order._id).lean();
    expect((await queue('secondary')).body.some(order => order.jobId === item.order.jobId)).toBe(false);
    const history = await ctx.roles.secondary.agent.get('/api/assigneed_orders?stage=secondary&type=history');
    expect(history.body.find(order => order.jobId === item.order.jobId).secondaryHandoff.finished).toBe(true);
    expect((await ctx.roles.secondary.agent.get('/api/orders/' + item.order._id + '/secondary-handoff')).body.data.finished).toBe(true);
    expect(await OrderModel.findById(item.order._id).lean()).toEqual(before);
  });

  it('handles manual Finish racing the last allocation without duplicate handoff notifications', async () => {
    const item = await make(1);
    await fullPool(item);
    const results = await Promise.all([allocate(item, item.units[0]), ctx.roles.secondary.agent.post('/api/orders/' + item.order._id + '/finish-secondary')]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect(await OrderModel.findById(item.order._id).lean()).toMatchObject({currentStage: 'primary', completionStages: {secondary: true}});
    expect(await NotificationModel.countDocuments({orderId: item.order._id, type: 'STAGE_TRANSITION'})).toBe(1);
  });

  it('rejects finishing an incomplete quantity or an unresolved Secondary review', async () => {
    const item = await make();
    await fullPool(item);
    await OrderModel.updateOne({_id: item.order._id}, {$set: {quantity: 1}});
    expect((await ctx.roles.secondary.agent.post('/api/orders/' + item.order._id + '/finish-secondary')).status).toBe(409);
    await OrderModel.updateOne({_id: item.order._id}, {$set: {quantity: 2}});
    await TransformerModel.updateOne({_id: item.units[0]._id}, {$set: {currentStage: 'admin_review', adminReviewDetails: {returnTargetStage: 'secondary'}}});
    expect((await ctx.roles.secondary.agent.post('/api/orders/' + item.order._id + '/finish-secondary')).status).toBe(409);
    expect((await OrderModel.findById(item.order._id)).completionStages.secondary).toBe(false);
  });

  it('records Secondary and Primary completion when strict Primary approval leads to Heating', async () => {
    const item = await make(1);
    await fullPool(item);
    await allocate(item, item.units[0]);
    await OrderModel.updateOne({_id: item.order._id}, {$set: {'completionStages.secondary': false, currentStage: 'secondary'}});
    const request = await ctx.roles.primary.agent.post('/api/strict-approvals/request').send({orderId: item.order._id, unitId: item.units[0].uniqueId, coreType: 'Metering', testType: 'Primary Testing', failureReason: 'Escalated for engineering review'});
    expect(request.status).toBe(201);
    const pending = (await ctx.roles.admin.agent.get('/api/strict-approvals')).body.find(approval => approval.unitId === item.units[0].uniqueId && approval.status === 'Pending');
    expect(pending).toBeTruthy();
    const result = await ctx.roles.admin.agent.post('/api/strict-approvals/' + pending._id + '/resolve').send({approved: true, adminComments: 'Reviewed and approved'});
    expect(result.status).toBe(200);
    expect(await OrderModel.findById(item.order._id).lean()).toMatchObject({currentStage: 'heating', completionStages: {secondary: true, primary: true}});
    expect((await queue('secondary')).body.some(order => order.jobId === item.order.jobId)).toBe(false);
  });

  it('keeps the parent at Primary when Finish closes a mixed order with an unallocated transformer', async () => {
    const item = await make();
    await fullPool(item);
    await allocate(item, item.units[0]);
    await TransformerModel.updateOne({_id: item.units[0]._id}, {$set: {currentStage: 'final'}});
    expect((await ctx.roles.secondary.agent.post('/api/orders/' + item.order._id + '/finish-secondary')).status).toBe(200);
    expect(await OrderModel.findById(item.order._id).lean()).toMatchObject({currentStage: 'primary', completionStages: {secondary: true}});
    expect((await TransformerModel.findById(item.units[1]._id)).currentStage).toBe('secondary');
    expect((await queue('primary')).body.find(order => order.jobId === item.order.jobId).assignedUnitIds).toEqual([item.units[1].uniqueId]);
  });
});
