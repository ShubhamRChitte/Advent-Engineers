const {TransformerModel} = require('../models/TransformerModel');
const ReadyCore = require('../models/ReadyTransformerModel');
const {PreTestBatchModel} = require('../models/PreTestBatchModel');
const {readyReportGroup, replaceReportCore} = require('./coreReportSnapshot');

// Resolve explicit replacement audit entries for this order. This is a read-only
// projection: the original Core Testing snapshot and historical tests stay intact.
async function currentCoreReport(order) {
  const units = await TransformerModel.find({orderId: order._id}).select('uniqueId retestHistory').lean();
  const types = {metering: 'Metering', ps: 'PS', protection: 'Protection'};
  const unitEvents = units.flatMap(unit => (Array.isArray(unit.retestHistory) ? unit.retestHistory : [])
    .map(event => ({...event, uniqueId: unit.uniqueId})));
  const failures = await require('../models/FailedCoreModel').FailedCoreModel.find({orderId: order._id, failureStage: /^SECONDARY/}).lean();
  const events = [...(order.coreReplacements || []), ...unitEvents,
    ...failures.filter(core => core.replacementInternalCoreNo).map(core => ({action: 'Core Replaced', coreType: core.coreType, oldCoreId: core.internalCoreNo, newCoreId: core.replacementInternalCoreNo, treatedAt: core.updatedAt}))]
    .filter(event => event.action === 'Core Replaced' && event.oldCoreId && event.newCoreId && event.oldCoreId !== event.newCoreId && types[String(event.coreType).toLowerCase()])
    .map(event => ({...event, coreType: types[String(event.coreType).toLowerCase()]}))
    .sort((a, b) => new Date(a.treatedAt || 0) - new Date(b.treatedAt || 0));
  const ids = [...new Set([...events.map(event => event.newCoreId), ...(order.reportData || []).flatMap(group => (group.tableData || []).map(row => row.internalCoreNo))])];
  const stock = await ReadyCore.find({coreId: {$in: ids}, linkedOrderId: order._id}).lean();
  const batches = await PreTestBatchModel.find({batchId: {$in: stock.map(core => core.batchId)}}).lean();
  const audit = [], seen = new Set();
  for (const event of events) {
    const key = event.coreType + ':' + event.oldCoreId;
    if (seen.has(key)) {
      const recorded = audit.find(item => item.coreType === event.coreType && item.oldCoreId === event.oldCoreId && item.newCoreId === event.newCoreId);
      if (recorded && !recorded.uniqueId && event.uniqueId) recorded.uniqueId = event.uniqueId;
      continue;
    }
    const relevant = (order.reportData || []).filter(group => group.coreType === event.coreType && group.tableData?.some(row => row.internalCoreNo === event.oldCoreId));
    if (!relevant.length) {
      if ((order.reportData || []).some(group => group.coreType === event.coreType && group.tableData?.some(row => row.internalCoreNo === event.newCoreId))) {
        audit.push({uniqueId: event.uniqueId, coreType: event.coreType, oldCoreId: event.oldCoreId, newCoreId: event.newCoreId, replacedAt: event.treatedAt});
        seen.add(key);
      }
      continue;
    }
    const conflicting = events.some(other => other.coreType === event.coreType && other.oldCoreId === event.oldCoreId && other.newCoreId !== event.newCoreId);
    const visited = new Set();
    let cursor = event.oldCoreId;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      cursor = events.find(other => other.coreType === event.coreType && other.oldCoreId === cursor)?.newCoreId;
    }
    if (conflicting || cursor) {
      relevant.forEach(group => {group.integrityIssues = [...(group.integrityIssues || []), `Conflicting or cyclic replacement records for ${event.oldCoreId}. Review the replacement history.`];});
      continue;
    }
    seen.add(key);
    const core = stock.find(core => core.coreId === event.newCoreId && core.coreType === event.coreType);
    const batch = core && batches.find(batch => batch.batchId === core.batchId && batch.coreType === core.coreType);
    const replacement = core ? readyReportGroup(core, batch) : {
      coreType: event.coreType, coreName: event.coreType,
      tableData: [{internalCoreNo: event.newCoreId, vendorCoreNo: '', date: '', result: '', value: '', measuredMa: []}],
      integrityIssues: [`Core ${event.newCoreId}: the tested replacement snapshot for this order is unavailable. Original readings have not been copied.`],
    };
    order.reportData = replaceReportCore(order.reportData || [], event.oldCoreId, replacement);
    audit.push({uniqueId: event.uniqueId, coreType: event.coreType, oldCoreId: event.oldCoreId, newCoreId: event.newCoreId, replacedAt: event.treatedAt});
  }
  // Earlier pool replacements saved their own report row and reserved stock,
  // but no old/new link. Identify those existing rows without inventing a link
  // or changing any saved data. Compatible rows can still share a printed sheet.
  const known = new Set(audit.map(event => event.newCoreId));
  for (const core of stock) {
    if (!order.completionStages?.core || core.status !== 'reserved' || known.has(core.coreId) ||
      !failures.some(failed => String(failed.coreType).toLowerCase() === core.coreType.toLowerCase()) ||
      !(order.reportData || []).some(group => group.coreType === core.coreType && group.tableData?.some(row => row.internalCoreNo === core.coreId))) continue;
    audit.push({coreType: core.coreType, newCoreId: core.coreId, historyUnavailable: true});
  }
  order.coreReplacements = audit;
  // Layout hint only: a legacy Secondary replacement may lack its old/new link
  // after stock has been consumed. Do not invent audit events for normal cores.
  order.coreReplacementLayoutTypes = [...new Set([...audit.map(event => event.coreType), ...failures.map(core => types[String(core.coreType).toLowerCase()]).filter(Boolean)])];
  return order;
}

module.exports = {currentCoreReport};
