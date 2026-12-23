const mongoose = require('mongoose');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {NotificationModel} = require('../models/NotificationModel');

// Completion is an order-wide fact, never a count of one tester's visible units.
function secondaryReleased(order, units = []) {
  const quantity = Number(order.quantity || order.transformerQuantity);
  return order.transformerType !== 'PT' && quantity > 0 && units.length === quantity &&
    new Set(units.map(unit => unit.uniqueId).filter(Boolean)).size === quantity &&
    units.every(unit => ['primary', 'heating', 'final', 'shipped'].includes(unit.currentStage) ||
      (unit.currentStage === 'admin_review' &&
        ['primary', 'heating', 'final'].includes(unit.adminReviewDetails?.returnTargetStage || unit.adminReviewDetails?.lockedStage)));
}

function secondaryBlocked(unit) {
  return ['core', 'secondary_failed'].includes(unit.currentStage) ||
    (unit.currentStage === 'admin_review' &&
      !['primary', 'heating', 'final'].includes(unit.adminReviewDetails?.returnTargetStage || unit.adminReviewDetails?.lockedStage));
}

async function finishSecondary(order, units, session) {
  const update = {'completionStages.secondary': true};
  if (['core', 'secondary'].includes(order.currentStage)) {
    // A late click must reflect work already done, rather than restart Primary.
    const stages = ['primary', 'heating', 'final'];
    update.currentStage = units.some(unit => unit.currentStage === 'secondary') ? 'primary' : stages.find(stage => units.some(unit => unit.currentStage === stage ||
      (unit.currentStage === 'admin_review' && (unit.adminReviewDetails?.returnTargetStage || unit.adminReviewDetails?.lockedStage) === stage))) ||
      (units.length && units.every(unit => unit.currentStage === 'shipped') ? 'completed' : 'primary');
    update.status = update.currentStage === 'completed' ? 'COMPLETED' : 'Secondary Testing Completed';
  }
  const changed = await OrderModel.updateOne({_id: order._id, 'completionStages.secondary': {$ne: true}}, {$set: update}, {session});
  if (!changed.modifiedCount) return false;
  await NotificationModel.updateMany({orderId: order._id, recipientRole: 'secondary', isRead: {$ne: true}}, {$set: {isRead: true}}, {session});
  if (units.some(unit => ['secondary', 'primary'].includes(unit.currentStage))) {
    const recipients = [...new Set((order.assignments || []).filter(assignment => assignment.stage === 'primary').map(assignment => assignment.testerName))];
    for (const recipientName of recipients) await NotificationModel.create([{recipientRole: 'primary', recipientName, type: 'STAGE_TRANSITION', orderId: order._id, jobId: order.jobId, message: `Secondary Testing completed for ${order.jobId}. Continue with its approved cores in Primary Testing.`}], {session});
  }
  return true;
}

async function reconcileSecondary(orderId, session) {
  if (!session) return mongoose.connection.transaction(transaction => reconcileSecondary(orderId, transaction));
  const order = await OrderModel.findById(orderId).session(session).lean();
  if (!order || order.transformerType === 'PT' || order.completionStages?.secondary) return false;
  // Serialize releases for this order: concurrent last-unit allocations must retry
  // against the committed units instead of both observing an incomplete snapshot.
  await OrderModel.updateOne({_id: order._id}, {$inc: {__v: 1}}, {session});
  const units = await TransformerModel.find({orderId: order._id}).session(session).lean();
  return secondaryReleased(order, units) ? finishSecondary(order, units, session) : false;
}

module.exports = {secondaryReleased, secondaryBlocked, finishSecondary, reconcileSecondary};
