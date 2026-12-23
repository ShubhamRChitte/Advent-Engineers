const {TransformerModel} = require('../models/TransformerModel');
const ReadyCore = require('../models/ReadyTransformerModel');
const {PreTestBatchModel} = require('../models/PreTestBatchModel');
const {readyReportGroup, replaceReportCore} = require('./coreReportSnapshot');

// Resolve explicit replacement audit entries for this order. This is a read-only
// projection: the original Core Testing snapshot and historical tests stay intact.
async function currentCoreReport(order) {
  const units = await TransformerModel.find({orderId: order._id}).select('uniqueId retestHistory').lean();
  const types = {metering: 'Metering', ps: 'PS', protection: 'Protection'};
  const events = units.flatMap(unit => (Array.isArray(unit.retestHistory) ? unit.retestHistory : [])
    .filter(event => event.action === 'Core Replaced' && event.oldCoreId && event.newCoreId && event.oldCoreId !== event.newCoreId && types[String(event.coreType).toLowerCase()])
    .map(event => ({...event, coreType: types[String(event.coreType).toLowerCase()], uniqueId: unit.uniqueId})))
    .sort((a, b) => new Date(a.treatedAt || 0) - new Date(b.treatedAt || 0));
  if (!events.length) return order;
  const ids = [...new Set(events.map(event => event.newCoreId))];
  const stock = await ReadyCore.find({coreId: {$in: ids}, linkedOrderId: order._id}).lean();
  const batches = await PreTestBatchModel.find({batchId: {$in: stock.map(core => core.batchId)}}).lean();
  const audit = [], seen = new Set();
  for (const event of events) {
    const key = event.coreType + ':' + event.oldCoreId;
    if (seen.has(key)) continue;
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
  order.coreReplacements = audit;
  return order;
}

module.exports = {currentCoreReport};
