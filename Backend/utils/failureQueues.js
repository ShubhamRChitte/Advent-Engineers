const {FailedTransformerModel} = require('../models/FailedTransformerModel');
const {escapeRegExp} = require('./regexHelper');
const ACTIVE_CORE = {status: {$nin: ['REUSED', 'REUSE_TESTING', 'RETURNED']}, returnStatus: {$ne: 'RETURNED'}};
const CT_STAGES = ['SECONDARY_TESTING', 'PRIMARY_TESTING', 'FINAL_TESTING'];

function transformerFailureQuery(user, params = {}) {
  const query = {};
  const admin = user.role === 'admin' || user.designation === 'Admin' || ['Management', 'Office', 'Admin'].includes(user.department);
  const departments = user.departments?.length ? user.departments : Array.isArray(user.department) ? user.department : String(user.department || '').split(',').map(value => value.trim());
  let stages = typeof params.stage === 'string' ? params.stage.split(',').map(value => value.trim()).filter(Boolean) : [];
  if (!stages.length && !admin) {
    if (departments.some(value => ['Secondary Test', 'Primary Test', 'Final Test'].includes(value))) stages = CT_STAGES;
    else if (departments.includes('PT Pretest')) stages = ['PT_PRETEST_TESTING', 'pt_pretest_testING'];
    else if (departments.includes('PT Final Testing')) stages = ['PT_TESTING'];
  }
  if (stages.length) query.stage = {$in: stages};
  if (typeof params.status === 'string' && params.status) query.status = params.status;
  if (typeof params.reportedBy === 'string' && params.reportedBy) query.reportedBy = params.reportedBy;
  if (!admin && !stages.some(stage => [...CT_STAGES, 'PT_TESTING', 'PT_PRETEST_TESTING', 'pt_pretest_testING'].includes(stage))) query.reportedBy = {$in: [user.name, user.fullName].filter(Boolean)};
  if (typeof params.search === 'string' && params.search.trim()) {
    const search = new RegExp(escapeRegExp(params.search.trim()), 'i');
    query.$or = ['transformerUniqueId', 'jobNumber', 'clientName', 'failureReason'].map(field => ({[field]: search}));
  }
  return query;
}

async function transformerFailures(query) {
  const records = await FailedTransformerModel.find(query).populate('transformerId').populate('orderId').sort({updatedAt: -1, createdAt: -1}).lean();
  const seen = new Set();
  return records.filter(record => {
    if (record.status !== 'FAILED') return true;
    const unit = String(record.transformerId?._id || record.transformerUniqueId || record._id);
    if (seen.has(unit)) return false;
    seen.add(unit);
    return true;
  });
}

module.exports = {ACTIVE_CORE, transformerFailureQuery, transformerFailures};
