const {OrderModel} = require('../models/OrderModel');
const {TransformerModel} = require('../models/TransformerModel');
const {secondaryReleased} = require('./secondaryCompletion');

const TYPES = ['metering', 'ps', 'protection'];
const MODELS = {
  metering: require('../models/SecondaryMeteringTestModel').SecondaryMeteringTestModel,
  ps: require('../models/SecondaryPSTestModel').SecondaryPSTestModel,
  protection: require('../models/SecondaryProtectionTestModel').SecondaryProtectionTestModel,
};
const DEPARTMENTS = {secondary: 'Secondary Test', primary: 'Primary Test'};
const isAdmin = user => user.designation === 'Admin' || user.role === 'admin';
const userNames = user => [...new Set([user.name, user.fullName, user.fullName && user.employeeId ? `${user.fullName} (${user.employeeId})` : null].filter(Boolean))];
const departments = user => Array.isArray(user.departments) && user.departments.length ? user.departments : Array.isArray(user.department) ? user.department : String(user.department || '').split(',').map(value => value.trim());
function ownsUnit(user, unit, stage) {
  if (isAdmin(user)) return true;
  const assigned = unit.assignments?.[stage + '_tester'];
  return departments(user).includes(DEPARTMENTS[stage]) && (!assigned || userNames(user).some(name => name.trim().toLowerCase() === String(assigned).trim().toLowerCase()));
}
function coreSlots(order, unit) {
  const history = unit?.testHistory?.secondary_test || {};
  const used = {};
  return (order.coreDetails || []).map((core, index) => {
    const type = core.coreType.toLowerCase();
    const sequence = used[type] || 0;
    used[type] = sequence + 1;
    const ids = [...new Set((history[type + '_results'] || []).map(result => result.internalCoreNo || result.coreId).filter(Boolean))];
    const saved = history.coreAssignments?.find(slot => slot.coreNumber === index + 1);
    return {coreNumber: index + 1, coreType: type, accuracyClass: core.accuracyClass || core.protectionClass || core.class || '', coreId: saved?.coreId || ids[sequence] || (sequence === 0 ? history[type + 'CoreId'] || '' : '')};
  });
}
function passing(record, type) {
  return ['PASS', 'COMPLETED', 'APPROVED'].includes(String(record.status).toUpperCase()) && Array.isArray(record[type + '_results']) && record[type + '_results'].length > 0 && record[type + '_results'].every(result => result.isPass !== false);
}
async function poolForOrders(ids, session) {
  const result = {};
  for (const type of TYPES) {
    const records = await MODELS[type].find({orderId: {$in: ids}}).session(session || null).lean();
    result[type] = records.filter(record => passing(record, type));
  }
  return result;
}
function handoffSummary(order, pool, units = []) {
  const slots = coreSlots(order);
  const perUnit = Object.fromEntries(TYPES.map(type => [type, slots.filter(slot => slot.coreType === type).length]));
  const quantity = order.quantity || order.transformerQuantity || 0;
  const required = Object.fromEntries(TYPES.map(type => [type, perUnit[type] * quantity]));
  const approved = Object.fromEntries(TYPES.map(type => [type, new Set((pool[type] || []).filter(record => String(record.orderId) === String(order._id)).map(record => record.coreId)).size]));
  const available = Object.fromEntries(TYPES.map(type => [type, new Set((pool[type] || []).filter(record => String(record.orderId) === String(order._id) && !record.isAssigned).map(record => record.coreId)).size]));
  const requiredTypes = TYPES.filter(type => perUnit[type] > 0);
  const primaryAvailable = requiredTypes.length > 0 && requiredTypes.every(type => approved[type] > 0);
  const allApproved = requiredTypes.length > 0 && quantity > 0 && requiredTypes.every(type => approved[type] >= required[type]);
  return {perUnit, required, approved, available, primaryAvailable, allApproved, finished: order.completionStages?.secondary === true || secondaryReleased(order, units), readyUnitSets: requiredTypes.length ? Math.min(...requiredTypes.map(type => Math.floor(available[type] / perUnit[type]))) : 0};
}

async function stageQueue(user, stage, filterType) {
  if (!isAdmin(user) && !departments(user).includes(DEPARTMENTS[stage])) return [];
  const names = userNames(user);
  const assignment = 'assignments.' + stage + '_tester';
  const audience = isAdmin(user) ? {} : {$or: [{[assignment]: {$in: names}}, {[assignment]: null}, {[assignment]: ''}, {['testHistory.' + stage + '_test.tester']: {$in: names}}]};
  const visibleUnits = await TransformerModel.find(audience).select('orderId').lean();
  const ids = [...new Set(visibleUnits.map(unit => String(unit.orderId)).filter(Boolean))];
  const orders = await OrderModel.find({_id: {$in: ids}, isApproved: true, transformerType: {$ne: 'PT'}}).sort({createdAt: -1}).lean();
  const units = await TransformerModel.find({orderId: {$in: orders.map(order => order._id)}}).select('orderId uniqueId currentStage assignments adminReviewDetails testHistory.secondary_test.status testHistory.secondary_test.tester testHistory.primary_test.status testHistory.primary_test.tester').lean();
  const pool = await poolForOrders(orders.map(order => order._id));
  return orders.flatMap(order => {
    const all = units.filter(unit => String(unit.orderId) === String(order._id));
    const assigned = all.filter(unit => ownsUnit(user, unit, stage));
    const summary = handoffSummary(order, pool, all);
    const coreReleased = order.completionStages?.core || assigned.some(unit => unit.currentStage !== 'core');
    const pendingSecondary = assigned.filter(unit => unit.currentStage === 'secondary');
    const active = stage === 'primary'
      ? assigned.filter(unit => unit.currentStage === 'primary' || (unit.currentStage === 'secondary' && coreReleased && summary.primaryAvailable))
      : !summary.finished && coreReleased && (pendingSecondary.length || Object.values(summary.approved).some(count => count > 0)) ? pendingSecondary.length ? pendingSecondary : assigned : [];
    const completed = all.filter(unit => unit.testHistory?.[stage + '_test']?.status === 'Completed' && (isAdmin(user) || ownsUnit(user, unit, stage) || names.includes(unit.testHistory?.[stage + '_test']?.tester)));
    const history = stage === 'secondary' && summary.finished ? assigned : completed;
    const selected = filterType === 'history' ? history : active;
    if (!(selected.length || (!filterType && history.length))) return [];
    return [{...order, status: filterType === 'history' ? 'completed' : selected.some(unit => unit.testHistory?.[stage + '_test']?.status === 'In Progress') ? 'in-testing' : 'assigned', assignedUnitIds: selected.map(unit => unit.uniqueId), secondaryHandoff: summary}];
  });
}

module.exports = {TYPES, MODELS, isAdmin, userNames, ownsUnit, coreSlots, passing, poolForOrders, handoffSummary, stageQueue};
