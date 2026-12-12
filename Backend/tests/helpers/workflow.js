const assert = require('node:assert/strict');
const { buildCoreMeteringPayload, buildCoreProtectionPayload, buildMeteringResultBlocks,
  buildProtectionResults, buildPSResults, buildFinalElectricalPayload, buildHeatingRecordPayload } = require('./pipelineFactories');

function succeeded(response) {
  assert.ok(response.status >= 200 && response.status < 300, JSON.stringify(response.body));
  return response;
}

// Reusable fixture setup uses the real APIs and checks every submission.
async function saveCoreReadings(ctx, orderId) {
  const order = succeeded(await ctx.roles.admin.agent.get(`/api/orders/${orderId}`)).body.data;
  for (const type of new Set(order.coreDetails.map(c => c.coreType))) {
    const count = order.quantity * order.coreDetails.filter(c => c.coreType === type).length;
    const ids = Array.from({ length: count }, (_, i) => `${type}-${order.jobId}-${i + 1}`);
    const payload = type === 'Metering' ? buildCoreMeteringPayload({ orderId, internalCoreIds: ids }) :
      buildCoreProtectionPayload({ orderId, internalCoreIds: ids, coreType: type });
    succeeded(await ctx.roles.core.agent.post(type === 'Metering' ? '/api/metering-tests' : '/api/protection-tests').send(payload));
  }
}

async function saveStageReadings(ctx, unit, stage) {
  const role = stage === 'secondary' ? 'secondary' : stage === 'primary' ? 'primary' : 'final';
  const agent = ctx.roles[role].agent;
  const types = { metering: buildMeteringResultBlocks({ pass: true }), protection: buildProtectionResults({ pass: true }), ps: buildPSResults({ pass: true }) };
  for (const [type, blocks] of Object.entries(types)) {
    succeeded(await agent.post(`/api/transformer-${stage}-${type}-tests`).send({
      uniqueId: unit.uniqueId, orderId: unit.orderId, coreId: `${type}-${unit.uniqueId}`,
      tester: ctx.roles[role].spec.fullName, status: 'Pass', [`${type}_results`]: blocks,
    }));
  }
  if (stage === 'final') succeeded(await agent.post(`/api/final/${unit.uniqueId}`).send(buildFinalElectricalPayload()));
}

async function completeStage(ctx, unit, stage) {
  await saveStageReadings(ctx, unit, stage);
  return succeeded(await ctx.roles[stage].agent.put(`/api/transformers/${unit.uniqueId}/approve-stage`).send({ stage }));
}

async function completeHeating(ctx, unit) {
  succeeded(await ctx.roles.heating.agent.post('/api/heating-record').send(buildHeatingRecordPayload(unit.orderId, [unit], '11KV_CT')));
  succeeded(await ctx.roles.heating.agent.put(`/api/heating-record/${unit.orderId}/approve`).send({ type: 'CT' }));
}

module.exports = { succeeded, saveCoreReadings, saveStageReadings, completeStage, completeHeating };
