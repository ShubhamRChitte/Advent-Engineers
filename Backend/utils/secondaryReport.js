const coreIdOf = row => String(row?.internalCoreNo || row?.coreId || '').trim();

function secondaryCoreIds(unit, type) {
  const history = unit.testHistory?.secondary_test || {};
  const slots = (Array.isArray(history.coreAssignments) ? history.coreAssignments : []).filter(slot => String(slot.coreType).toLowerCase() === type && slot.coreId);
  if (slots.length) return slots.map(slot => String(slot.coreId));
  const replaced = new Set((Array.isArray(unit.retestHistory) ? unit.retestHistory : [])
    .filter(event => event.action === 'Core Replaced' && String(event.coreType).toLowerCase() === type && event.oldCoreId && event.oldCoreId !== event.newCoreId)
    .map(event => String(event.oldCoreId)));
  return [...new Set((history[type + '_results'] || []).map(coreIdOf).filter(id => id && !replaced.has(id)))];
}

// A read-only projection. Preserve historical readings in the database, but do
// not print a replaced core as an extra installed core in the current report.
function currentSecondaryReport(unit) {
  if (!unit.testHistory?.secondary_test) return unit;
  const history = {...unit.testHistory.secondary_test};
  for (const type of ['metering', 'ps', 'protection']) {
    const ids = new Set(secondaryCoreIds(unit, type));
    history[type + '_results'] = (history[type + '_results'] || []).filter(row => !coreIdOf(row) || ids.has(coreIdOf(row)));
  }
  return {...unit, testHistory: {...unit.testHistory, secondary_test: history}};
}

async function secondaryCoreWriteError(order, unit, coreId, type) {
  if (unit) {
    const history = unit.testHistory?.secondary_test || {};
    const assigned = (Array.isArray(history.coreAssignments) ? history.coreAssignments : [])
      .filter(slot => String(slot.coreType).toLowerCase() === type && slot.coreId).map(slot => String(slot.coreId));
    if (assigned.length && !assigned.includes(coreId)) return `Core ${coreId} is no longer assigned to this transformer. Reload the current cores before saving.`;
  }
  const retired = [...(order.coreReplacements || []), ...(Array.isArray(unit?.retestHistory) ? unit.retestHistory : [])]
    .some(event => event.action === 'Core Replaced' && String(event.coreType).toLowerCase() === type && event.oldCoreId === coreId && event.newCoreId && event.newCoreId !== coreId);
  const recordedReplacement = retired || await require('../models/FailedCoreModel').FailedCoreModel.exists({
    orderId: order._id, internalCoreNo: coreId, coreType: type.toUpperCase(), replacementInternalCoreNo: {$exists: true, $nin: [null, '']},
  });
  return recordedReplacement ? `Core ${coreId} has been replaced. Reload the current cores before saving.` : null;
}

module.exports = {secondaryCoreIds, currentSecondaryReport, secondaryCoreWriteError};
