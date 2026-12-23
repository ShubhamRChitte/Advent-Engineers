const router = require('express').Router();
const mongoose = require('mongoose');
const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {secondaryBlocked, finishSecondary, reconcileSecondary} = require('../utils/secondaryCompletion');
const {stageReadiness} = require('../utils/stageApproval');
const {TYPES, MODELS, ownsUnit, coreSlots, poolForOrders, handoffSummary} = require('../utils/secondaryHandoff');

const reject = (status, message) => { throw Object.assign(new Error(message), {status}); };
const orderQuery = id => mongoose.isValidObjectId(id) ? {_id: id} : {jobId: id};
async function context(id, user, stage, session) {
  const order = await OrderModel.findOne(orderQuery(id)).session(session || null).lean();
  if (!order || order.transformerType === 'PT') reject(404, 'CT order not found.');
  const units = await TransformerModel.find({orderId: order._id}).session(session || null).lean();
  if (!units.some(unit => ownsUnit(user, unit, stage))) reject(403, 'This order is not assigned to you for this stage.');
  const pool = await poolForOrders([order._id], session);
  return {order, units, pool, summary: handoffSummary(order, pool, units)};
}
function errorResponse(error, res) {
  if (!error.status) console.error('Secondary handoff:', error);
  return res.status(error.status || 500).json({success: false, message: error.status ? error.message : 'Unable to update the testing handoff. Please retry.'});
}

router.get('/orders/:orderId/secondary-handoff', async (req, res) => {
  try {
    const {summary} = await context(req.params.orderId, req.user, 'secondary');
    res.json({success: true, data: summary});
  } catch (error) { errorResponse(error, res); }
});

router.get('/orders/:orderId/primary-allocation', async (req, res) => {
  try {
    const {order, units, pool, summary} = await context(req.params.orderId, req.user, 'primary');
    const visible = units.filter(unit => ownsUnit(req.user, unit, 'primary') && (unit.currentStage === 'primary' || (summary.primaryAvailable && unit.currentStage === 'secondary')));
    res.json({success: true, data: {
      summary,
      units: visible.map(unit => ({uniqueId: unit.uniqueId, currentStage: unit.currentStage, slots: coreSlots(order, unit)})),
      cores: TYPES.flatMap(type => pool[type].map(record => ({coreId: record.coreId, coreType: type, isAssigned: record.isAssigned, assignedUniqueId: record.assignedUniqueId, accuracyClass: record[type + '_results']?.[0]?.accuracyClass || record[type + '_results']?.[0]?.protectionClass || ''}))),
    }});
  } catch (error) { errorResponse(error, res); }
});

router.put('/transformers/:uniqueId/assign-approved-cores', async (req, res) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const unit = await TransformerModel.findOne({uniqueId: req.params.uniqueId}).session(session);
      if (!unit) reject(404, 'Transformer not found.');
      if (!ownsUnit(req.user, unit, 'primary')) reject(403, 'This transformer is not assigned to you for Primary Testing.');
      if (!['secondary', 'primary'].includes(unit.currentStage)) reject(409, 'This transformer is not waiting for Primary core assignment.');
      const order = await OrderModel.findById(unit.orderId).session(session).lean();
      if (!order?.isApproved || order.transformerType === 'PT') reject(409, 'An approved CT order is required.');
      const slots = coreSlots(order);
      const selections = req.body.selections;
      if (!Array.isArray(selections) || selections.length !== slots.length || new Set(selections.map(selection => selection.coreNumber)).size !== slots.length || new Set(selections.map(selection => selection.coreId)).size !== slots.length) reject(400, 'Select one different approved core for every transformer core slot.');
      const primary = unit.testHistory?.primary_test;
      if (TYPES.some(type => primary?.[type + '_results']?.length)) reject(409, 'Primary readings already exist. Use the replacement/retest workflow to change assigned cores.');
      const pool = await poolForOrders([order._id], session);
      const selected = slots.map(slot => {
        const selection = selections.find(value => value.coreNumber === slot.coreNumber);
        const matches = pool[slot.coreType].filter(record => record.coreId === selection?.coreId);
        if (matches.length !== 1) reject(409, 'Each selected core must have one approved Secondary test in this order.');
        const record = matches[0];
        if (record.isAssigned && record.assignedUniqueId !== unit.uniqueId) reject(409, `Core ${record.coreId} is already assigned to another transformer.`);
        const classes = record[slot.coreType + '_results'].map(result => result.accuracyClass || result.protectionClass).filter(Boolean);
        if (slot.accuracyClass && classes.some(value => String(value).toUpperCase().replace(/\s/g, '') !== slot.accuracyClass.toUpperCase().replace(/\s/g, ''))) reject(409, `Core ${record.coreId} has a different accuracy class from core slot ${slot.coreNumber}.`);
        return {...slot, coreId: record.coreId, record};
      });
      const history = {...unit.testHistory?.secondary_test?.toObject()};
      for (const type of TYPES) {
        const sources = selected.filter(slot => slot.coreType === type);
        history[type + '_results'] = sources.flatMap(slot => slot.record[type + '_results'].map(result => ({...result, internalCoreNo: slot.coreId, coreId: slot.coreId, coreNumber: slot.coreNumber})));
        history[type + 'CoreId'] = sources[0]?.coreId || null;
      }
      history.status = 'Completed';
      history.coreAssignments = selected.map(({record, ...slot}) => ({...slot, testedBy: record.tester, testedAt: record.testDate}));
      history.tester = [...new Set(selected.map(slot => slot.record.tester))].join(', ');
      history.timestamp = new Date();
      const dates = selected.map(slot => new Date(slot.record.reportDate || slot.record.testDate).getTime()).filter(Number.isFinite);
      history.reportDate = dates.length ? new Date(Math.max(...dates)) : null;
      history.isApproved = true;
      history.approved = true;
      unit.set('testHistory.secondary_test', history);
      const readiness = await stageReadiness(unit, order, 'secondary');
      if (readiness) reject(409, readiness);
      for (const slot of selected) {
        const claimed = await MODELS[slot.coreType].updateOne({_id: slot.record._id, orderId: order._id, $or: [{isAssigned: {$ne: true}}, {assignedUniqueId: unit.uniqueId}]}, {$set: {isAssigned: true, assignedUniqueId: unit.uniqueId, uniqueId: unit.uniqueId}}, {session});
        if (claimed.matchedCount !== 1) reject(409, `Core ${slot.coreId} was assigned by another user. Refresh the approved core list.`);
      }
      for (const type of TYPES) {
        await MODELS[type].updateMany({orderId: order._id, assignedUniqueId: unit.uniqueId, coreId: {$nin: selected.filter(slot => slot.coreType === type).map(slot => slot.coreId)}}, {$set: {isAssigned: false, assignedUniqueId: null, uniqueId: null}}, {session});
      }
      unit.currentStage = 'primary';
      unit.markModified('testHistory');
      await unit.save({session});
      await reconcileSecondary(order._id, session);
    });
    res.json({success: true, message: 'Approved Secondary cores assigned. This transformer is ready for Primary Testing.'});
  } catch (error) { errorResponse(error, res); }
  finally { await session.endSession(); }
});

router.post('/orders/:orderId/finish-secondary', async (req, res) => {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const {order, units, summary} = await context(req.params.orderId, req.user, 'secondary', session);
      if (!summary.finished) {
        if (!summary.allApproved) reject(409, 'Approve every required Secondary core before finishing Secondary Testing.');
        if (units.length !== order.quantity) reject(409, 'The transformer count does not match this order. Review the order before finishing Secondary Testing.');
        if (units.some(secondaryBlocked)) reject(409, 'Resolve the unfinished or failed Secondary transformers before finishing Secondary Testing.');
      }
      await finishSecondary(order, units, session);
    });
    res.json({success: true, message: 'Secondary Testing completed. Testing can continue from the current stage.'});
  } catch (error) { errorResponse(error, res); }
  finally { await session.endSession(); }
});

module.exports = router;
