const mongoose = require('mongoose');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {TYPES, MODELS, ownsUnit, coreSlots} = require('./secondaryHandoff');
const reject = (status, message) => { throw Object.assign(new Error(message), {status}); };

// Keep the existing Secondary assignment controls compatible with Primary's pool claims.
async function assignSecondaryCores(uniqueId, input, user) {
  const session = await mongoose.startSession();
  let saved;
  try {
    await session.withTransaction(async () => {
      const unit = await TransformerModel.findOne({uniqueId}).session(session);
      if (!unit) reject(404, 'Transformer not found.');
      if (!ownsUnit(user, unit, 'secondary')) reject(403, 'This transformer is not assigned to you for Secondary Testing.');
      const order = await OrderModel.findById(unit.orderId).session(session).lean();
      if (unit.currentStage !== 'secondary' || order.completionStages?.secondary) reject(409, 'Secondary Testing is finished for this transformer. Assign approved cores from Primary Testing.');
      const ids = TYPES.map(type => input[type + 'CoreId']).filter(Boolean);
      if (new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string')) reject(400, 'Select a different core for each required type.');
      const records = {};
      for (const type of TYPES) {
        const id = input[type + 'CoreId'];
        if (!id) continue;
        const recordsForId = await MODELS[type].find({orderId: order._id, coreId: id, status: {$in: ['Pass', 'PASS', 'Fail', 'FAIL', 'Completed', 'Approved']}}).session(session).lean();
        if (recordsForId.length !== 1) reject(409, 'Select a tested core of the correct type from this order.');
        const record = recordsForId[0];
        if (record.isAssigned && record.assignedUniqueId !== uniqueId) reject(409, `Core ${id} is already assigned to another transformer.`);
        records[type] = record;
      }
      const history = unit.testHistory.secondary_test.toObject();
      for (const type of TYPES) {
        const record = records[type];
        if (record) {
          const claimed = await MODELS[type].updateOne({_id: record._id, orderId: order._id, $or: [{isAssigned: {$ne: true}}, {assignedUniqueId: uniqueId}]}, {$set: {isAssigned: true, assignedUniqueId: uniqueId, uniqueId}}, {session});
          if (claimed.matchedCount !== 1) reject(409, 'A selected core was assigned by another user. Refresh and retry.');
        }
        await MODELS[type].updateMany({orderId: order._id, assignedUniqueId: uniqueId, ...(record ? {_id: {$ne: record._id}} : {})}, {$set: {isAssigned: false, assignedUniqueId: null, uniqueId: null}}, {session});
        history[type + 'CoreId'] = record?.coreId || null;
        history[type + '_results'] = (record?.[type + '_results'] || []).map(result => ({...result, internalCoreNo: record.coreId}));
      }
      history.coreAssignments = coreSlots(order, {testHistory: {secondary_test: {...history, coreAssignments: undefined}}});
      history.status = history.coreAssignments.every(slot => slot.coreId) ? 'Completed' : 'In Progress';
      history.tester = [...new Set(Object.values(records).map(record => record.tester))].join(', ') || history.tester;
      history.timestamp = new Date();
      const dates = Object.values(records).map(record => new Date(record.reportDate || record.testDate).getTime()).filter(Number.isFinite);
      history.reportDate = dates.length ? new Date(Math.max(...dates)) : null;
      unit.set('testHistory.secondary_test', history);
      unit.markModified('testHistory');
      saved = await unit.save({session});
    });
    return saved;
  } finally { await session.endSession(); }
}

module.exports = {assignSecondaryCores};
