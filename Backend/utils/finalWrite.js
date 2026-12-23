const {TransformerModel} = require('../models/TransformerModel');
const {canTestStage} = require('./stageApproval');

function requireFinalWrite(unit, user, res) {
  if (!unit) { res.status(404).json({success: false, message: 'Transformer not found.'}); return false; }
  if (unit.currentStage !== 'final') { res.status(409).json({success: false, message: 'Final readings are locked outside Final Testing. Approved reports are read only.'}); return false; }
  if (!canTestStage(user, unit, 'final')) { res.status(403).json({success: false, message: 'Only the assigned Final tester or admin can save these readings.'}); return false; }
  return true;
}

async function saveFinalWrite(unit, res) {
  await unit.validate();
  const update = {'testHistory.final_test': unit.testHistory.final_test.toObject(), currentStage: unit.currentStage};
  if (unit.isModified('finalReportData')) update.finalReportData = unit.finalReportData;
  const saved = await TransformerModel.updateOne({_id: unit._id, currentStage: 'final', updatedAt: unit.updatedAt}, {$set: update}, {runValidators: true});
  if (!saved.modifiedCount) { res.status(409).json({success: false, message: 'This transformer changed or was approved while saving. Refresh its report.'}); return false; }
  return true;
}

module.exports = {requireFinalWrite, saveFinalWrite};
