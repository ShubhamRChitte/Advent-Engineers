const express = require('express');
const router = express.Router();
const { TransformerModel } = require("../models/TransformerModel");
const { SecondaryMeteringTestModel } = require("../models/SecondaryMeteringTestModel");
const { SecondaryPSTestModel } = require("../models/SecondaryPSTestModel");
const { SecondaryProtectionTestModel } = require("../models/SecondaryProtectionTestModel");
const { OrderModel } = require("../models/OrderModel");
const { MeteringCoreTestModel } = require("../models/MeteringCoreTestModel");
const { ProtectionCoreTestModel } = require("../models/ProtectionCoreTestModel");
const AccuracyLimit = require('../models/AccuracyLimit.cjs');
const { isAuthenticated } = require('../middlewares/authMiddleware');
const { canTestStage, stageReadiness } = require('../utils/stageApproval');
const {requireFinalWrite, saveFinalWrite} = require('../utils/finalWrite');
router.use(isAuthenticated);
router.use(require('./secondaryHandoffRoutes'));

function toStageStatus(secondaryStatus) {
  if (secondaryStatus === 'Pass') return 'Completed';
  if (secondaryStatus === 'Fail') return 'Failed';
  return 'In Progress';
}

function requirePrimaryStage(transformer, res, coreType, coreId) {
  if (!transformer) {
    res.status(404).json({success: false, message: 'Transformer not found.'});
    return false;
  }
  if (transformer.currentStage !== 'primary') {
    res.status(409).json({success: false, message: 'This unit is not awaiting Primary Testing. Complete and approve Secondary Testing before starting Primary Testing.'});
    return false;
  }
  const history = transformer.testHistory?.secondary_test?.toObject?.() || transformer.testHistory?.secondary_test;
  if (Array.isArray(history?.coreAssignments)) {
    const ids = history.coreAssignments.filter(slot => slot.coreType === coreType).map(slot => slot.coreId).filter(Boolean);
    if (!ids.includes(coreId)) {
      res.status(409).json({success: false, message: 'Select the core assigned to this transformer before saving Primary readings.'});
      return false;
    }
  }
  return true;
}

async function getCoreTurns(coreId) {
  try {
    const meteringDoc = await MeteringCoreTestModel.findOne({ "readings.internalCoreNo": coreId });
    if (meteringDoc && meteringDoc.testSetup && meteringDoc.testSetup.turnsUsed) {
      return meteringDoc.testSetup.turnsUsed;
    }
    const protectionDoc = await ProtectionCoreTestModel.findOne({ "readings.internalCoreNo": coreId });
    if (protectionDoc && protectionDoc.testSetup && protectionDoc.testSetup.turnsUsed) {
      return protectionDoc.testSetup.turnsUsed;
    }
  } catch (err) {
    console.error("Error looking up core turns:", err);
  }
  return null;
}

router.post("/transformer-primary-metering-tests", async (req, res) => {
  try {
    const { uniqueId, tester, metering_results, coreId } = req.body;
    console.log(`[DEBUG] POST /transformer-primary-metering-tests. Payload:`, req.body);

    // Fetch the Transformer to get Accuracy Class
    const transformerDoc = await TransformerModel.findOne({ uniqueId: uniqueId }).populate('orderId');
    if (!requirePrimaryStage(transformerDoc, res, 'metering', coreId)) return;

    const accuracyClass = transformerDoc.orderId ? transformerDoc.orderId.accuracyClass : "0.5";

    // Fetch dynamic limits from DB
    const dbLimits = await AccuracyLimit.find({ coreType: 'metering', transformerType: 'CT' }).lean();

    // Validate Readings
    const validatedResults = metering_results.map(resultBlock => {
      const coreAccuracyClass = resultBlock.accuracyClass || accuracyClass || "0.5";
      const cleanClass = String(coreAccuracyClass).toUpperCase().replace(/\s+/g, '');
      const limitConfig = dbLimits.find(l => {
        const lClass = l.accuracyClass ? String(l.accuracyClass).toUpperCase().replace(/\s+/g, '') : '';
        return lClass === cleanClass;
      });

      if (resultBlock.rows) {
        resultBlock.rows.forEach(row => {
          let rPass = true, pPass = true;
          const reasons = [];
          const loadLimit = limitConfig?.limits?.find(l => String(l.load) === String(row.current));

          if (row.r100 !== undefined && row.r100 !== null && String(row.r100).trim() !== '') {
            const rVal = parseFloat(row.r100);
            if (!isNaN(rVal) && loadLimit?.ratioLimit !== undefined) {
              if (Math.abs(rVal) >= loadLimit.ratioLimit) { rPass = false; reasons.push(`Ratio Error (${rVal}) exceeds ±${loadLimit.ratioLimit}`); }
            }
          }
          if (row.p100 !== undefined && row.p100 !== null && String(row.p100).trim() !== '') {
            const pVal = parseFloat(row.p100);
            if (!isNaN(pVal) && loadLimit?.phaseLimit !== undefined && loadLimit.phaseLimit !== null) {
              if (Math.abs(pVal) >= loadLimit.phaseLimit) { pPass = false; reasons.push(`Phase Error (${pVal}) exceeds ±${loadLimit.phaseLimit}`); }
            }
          }
          row.r100_r_pass = rPass; row.r100_p_pass = pPass; row.r100_pass = rPass && pPass;
          row.r100_reason = reasons.length > 0 ? reasons.join('; ') : null;

          let rPass25 = true, pPass25 = true;
          const reasons25 = [];
          if (row.r25 !== undefined && row.r25 !== null && String(row.r25).trim() !== '') {
            const rVal = parseFloat(row.r25);
            if (!isNaN(rVal) && loadLimit?.ratioLimit !== undefined) {
              if (Math.abs(rVal) >= loadLimit.ratioLimit) { rPass25 = false; reasons25.push(`Ratio Error (${rVal}) exceeds ±${loadLimit.ratioLimit}`); }
            }
          }
          if (row.p25 !== undefined && row.p25 !== null && String(row.p25).trim() !== '') {
            const pVal = parseFloat(row.p25);
            if (!isNaN(pVal) && loadLimit?.phaseLimit !== undefined && loadLimit.phaseLimit !== null) {
              if (Math.abs(pVal) >= loadLimit.phaseLimit) { pPass25 = false; reasons25.push(`Phase Error (${pVal}) exceeds ±${loadLimit.phaseLimit}`); }
            }
          }
          row.r25_r_pass = rPass25; row.r25_p_pass = pPass25; row.r25_pass = rPass25 && pPass25;
          row.r25_reason = reasons25.length > 0 ? reasons25.join('; ') : null;
        });
      }
      return { ...resultBlock, internalCoreNo: coreId || resultBlock.internalCoreNo, accuracyClass: coreAccuracyClass };
    });

    // Explicitly update fields for merging
    if (!transformerDoc.testHistory.primary_test) {
      transformerDoc.testHistory.primary_test = {};
    }

    transformerDoc.testHistory.primary_test.status = "Completed";
    transformerDoc.testHistory.primary_test.tester = tester;
    transformerDoc.testHistory.primary_test.timestamp = new Date();

    // Set reportDate only if not already present
    if (!transformerDoc.testHistory.primary_test.reportDate) {
      transformerDoc.testHistory.primary_test.reportDate = new Date();
    }

    // Merge logic: Filter out old results for this coreId/internalCoreNo, then append new ones
    const newResults = validatedResults;
    const existingResults = transformerDoc.testHistory.primary_test.metering_results || [];
    const otherCoresResults = existingResults.filter(r =>
      r.internalCoreNo !== coreId && r.coreId !== coreId
    );

    if (coreId) {
      transformerDoc.testHistory.primary_test.meteringCoreId = coreId;
    }
    transformerDoc.testHistory.primary_test.metering_results = [...otherCoresResults, ...newResults];
    transformerDoc.markModified('testHistory');

    const transformer = await transformerDoc.save();

    if (!transformer) {
      console.log(`[ERROR] Transformer not found for uniqueId: "${uniqueId}"`);
      return res.status(404).json({ success: false, message: "Transformer not found" });
    }

    res.status(201).json({ success: true, message: "Primary Metering Test Saved" });
  } catch (err) {
    console.error("Error saving primary metering test:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});


//primary protection test handle
router.post("/transformer-primary-protection-tests", async (req, res) => {
  try {
    const { uniqueId, tester, coreId, protection_results } = req.body;
    console.log(`[DEBUG] POST /transformer-primary-protection-tests. Core: ${coreId}`);

    const transformer = await TransformerModel.findOne({ uniqueId: uniqueId });

    if (!requirePrimaryStage(transformer, res, 'protection', coreId)) return;

    if (!transformer.testHistory.primary_test) transformer.testHistory.primary_test = {};

    transformer.testHistory.primary_test.tester = tester;

    // Merge logic for Protection (Primary)
    const newResults = protection_results.map(r => ({ ...r, internalCoreNo: coreId }));
    const existingResults = transformer.testHistory.primary_test.protection_results || [];
    const otherCoresResults = existingResults.filter(r =>
      r.internalCoreNo !== coreId && r.coreId !== coreId
    );
    if (coreId) {
      transformer.testHistory.primary_test.protectionCoreId = coreId;
    }
    transformer.testHistory.primary_test.protection_results = [...otherCoresResults, ...newResults];
    transformer.testHistory.primary_test.status = "Completed";
    transformer.testHistory.primary_test.timestamp = new Date();

    // Set reportDate only if not already present
    if (!transformer.testHistory.primary_test.reportDate) {
      transformer.testHistory.primary_test.reportDate = new Date();
    }

    transformer.markModified('testHistory');
    const savedTransformer = await transformer.save();

    res.status(201).json({
      success: true,
      message: "Primary Protection Test Saved Successfully",
      transformerId: savedTransformer._id
    });

  } catch (err) {
    console.error("Backend Error:", err);
    res.status(400).json({
      success: false,
      message: "Failed to save protection test",
      error: err.message
    });
  }
});


//primary PS test handle
router.post("/transformer-primary-ps-tests", async (req, res) => {
  try {
    const { uniqueId, tester, ps_results, coreId } = req.body;

    const transformerDoc = await TransformerModel.findOne({ uniqueId: uniqueId });
    if (!requirePrimaryStage(transformerDoc, res, 'ps', coreId)) return;

    // Initialize if missing
    if (!transformerDoc.testHistory.primary_test) transformerDoc.testHistory.primary_test = {};

    transformerDoc.testHistory.primary_test.tester = tester;

    // Merge logic for PS
    const newResults = ps_results.map(r => ({ ...r, internalCoreNo: coreId || r.internalCoreNo || r.coreId }));
    const existingResults = transformerDoc.testHistory.primary_test.ps_results || [];
    const otherCoresResults = existingResults.filter(r =>
      r.internalCoreNo !== coreId && r.coreId !== coreId
    );

    if (coreId) {
      transformerDoc.testHistory.primary_test.psCoreId = coreId;
    }
    transformerDoc.testHistory.primary_test.ps_results = [...otherCoresResults, ...newResults];
    transformerDoc.testHistory.primary_test.status = "Completed";
    transformerDoc.testHistory.primary_test.timestamp = new Date();

    // Set reportDate only if not already present
    if (!transformerDoc.testHistory.primary_test.reportDate) {
      transformerDoc.testHistory.primary_test.reportDate = new Date();
    }

    transformerDoc.markModified('testHistory');
    const transformer = await transformerDoc.save();

    // ✅ FIXED: Standard error handling for missing ID
    if (!transformer) {
      return res.status(404).json({
        success: false,
        message: `Transformer ID [${uniqueId}] not found in database.`
      });
    }

    // ✅ SUCCESS: Response
    res.status(201).json({
      success: true,
      message: "Primary PS Test Saved Successfully",
      transformerId: transformer._id
    });

  } catch (err) {
    console.error("Backend PS Save Error:", err);
    res.status(400).json({
      success: false,
      message: "Failed to save PS test",
      error: err.message
    });
  }
});


//final Metering test handle
router.post("/transformer-final-metering-tests", async (req, res) => {
  try {
    const { uniqueId, tester, metering_results, coreId } = req.body;
    console.log(`[DEBUG] POST /transformer-final-metering-tests. Payload:`, req.body);

    // Fetch the Transformer to get Accuracy Class
    const transformerDoc = await TransformerModel.findOne({ uniqueId: uniqueId }).populate('orderId');
    if (!requireFinalWrite(transformerDoc, req.user, res)) return;
    if (!transformerDoc) {
      return res.status(404).json({ success: false, message: "Transformer not found" });
    }

    const accuracyClass = transformerDoc.orderId ? transformerDoc.orderId.accuracyClass : "0.5";

    // Fetch dynamic limits from DB
    const dbLimits = await AccuracyLimit.find({ coreType: 'metering', transformerType: 'CT' }).lean();

    // Validate Readings
    const validatedResults = metering_results.map(resultBlock => {
      const coreAccuracyClass = resultBlock.accuracyClass || accuracyClass || "0.5";
      const cleanClass = String(coreAccuracyClass).toUpperCase().replace(/\s+/g, '');
      const limitConfig = dbLimits.find(l => {
        const lClass = l.accuracyClass ? String(l.accuracyClass).toUpperCase().replace(/\s+/g, '') : '';
        return lClass === cleanClass;
      });

      if (resultBlock.rows) {
        resultBlock.rows.forEach(row => {
          let rPass = true, pPass = true;
          const reasons = [];
          const loadLimit = limitConfig?.limits?.find(l => String(l.load) === String(row.current));

          if (row.r100 !== undefined && row.r100 !== null && String(row.r100).trim() !== '') {
            const rVal = parseFloat(row.r100);
            if (!isNaN(rVal) && loadLimit?.ratioLimit !== undefined) {
              if (Math.abs(rVal) >= loadLimit.ratioLimit) { rPass = false; reasons.push(`Ratio Error (${rVal}) exceeds ±${loadLimit.ratioLimit}`); }
            }
          }
          if (row.p100 !== undefined && row.p100 !== null && String(row.p100).trim() !== '') {
            const pVal = parseFloat(row.p100);
            if (!isNaN(pVal) && loadLimit?.phaseLimit !== undefined && loadLimit.phaseLimit !== null) {
              if (Math.abs(pVal) >= loadLimit.phaseLimit) { pPass = false; reasons.push(`Phase Error (${pVal}) exceeds ±${loadLimit.phaseLimit}`); }
            }
          }
          row.r100_r_pass = rPass; row.r100_p_pass = pPass; row.r100_pass = rPass && pPass;
          row.r100_reason = reasons.length > 0 ? reasons.join('; ') : null;

          let rPass25 = true, pPass25 = true;
          const reasons25 = [];
          if (row.r25 !== undefined && row.r25 !== null && String(row.r25).trim() !== '') {
            const rVal = parseFloat(row.r25);
            if (!isNaN(rVal) && loadLimit?.ratioLimit !== undefined) {
              if (Math.abs(rVal) >= loadLimit.ratioLimit) { rPass25 = false; reasons25.push(`Ratio Error (${rVal}) exceeds ±${loadLimit.ratioLimit}`); }
            }
          }
          if (row.p25 !== undefined && row.p25 !== null && String(row.p25).trim() !== '') {
            const pVal = parseFloat(row.p25);
            if (!isNaN(pVal) && loadLimit?.phaseLimit !== undefined && loadLimit.phaseLimit !== null) {
              if (Math.abs(pVal) >= loadLimit.phaseLimit) { pPass25 = false; reasons25.push(`Phase Error (${pVal}) exceeds ±${loadLimit.phaseLimit}`); }
            }
          }
          row.r25_r_pass = rPass25; row.r25_p_pass = pPass25; row.r25_pass = rPass25 && pPass25;
          row.r25_reason = reasons25.length > 0 ? reasons25.join('; ') : null;
        });
      }
      return { ...resultBlock, internalCoreNo: coreId || resultBlock.internalCoreNo, accuracyClass: coreAccuracyClass };
    });

    // Explicitly update fields for merging
    if (!transformerDoc.testHistory.final_test) {
      transformerDoc.testHistory.final_test = {};
    }

    transformerDoc.testHistory.final_test.status = "In Progress";
    transformerDoc.testHistory.final_test.tester = tester;
    transformerDoc.testHistory.final_test.timestamp = new Date();

    // Set reportDate only if not already present
    if (!transformerDoc.testHistory.final_test.reportDate) {
      transformerDoc.testHistory.final_test.reportDate = new Date();
    }

    // Merge logic: Filter out old results for this coreId, then append new ones
    const newResults = validatedResults;
    const existingResults = transformerDoc.testHistory.final_test.metering_results || [];
    const otherCoresResults = existingResults.filter(r =>
      r.internalCoreNo !== coreId && r.coreId !== coreId
    );

    transformerDoc.testHistory.final_test.metering_results = [...otherCoresResults, ...newResults];
    transformerDoc.markModified('testHistory');

    if (!await saveFinalWrite(transformerDoc, res)) return;
    const transformer = transformerDoc;

    if (!transformer) {
      console.log(`[ERROR] Transformer not found for uniqueId: "${uniqueId}"`);
      return res.status(404).json({ success: false, message: "Transformer not found" });
    }

    res.status(201).json({ success: true, message: "Final Metering Test Saved" });
  } catch (err) {
    console.error("Error saving final metering test:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});


//final protection test handle
router.post("/transformer-final-protection-tests", async (req, res) => {
  try {
    const { uniqueId, tester, coreId, protection_results } = req.body;
    console.log(`[DEBUG] POST /transformer-final-protection-tests. Core: ${coreId}`);

    const transformer = await TransformerModel.findOne({ uniqueId: uniqueId });
    if (!requireFinalWrite(transformer, req.user, res)) return;

    if (!transformer) {
      return res.status(404).json({ success: false, message: `Transformer ID [${uniqueId}] not found.` });
    }

    if (!transformer.testHistory.final_test) transformer.testHistory.final_test = {};

    transformer.testHistory.final_test.tester = tester;

    // Merge logic for Protection (Final)
    const { validateProtectionReading } = require('../utils/protectionLimits');
    const newResults = protection_results.map(r => {
      const validation = validateProtectionReading(
        r.protectionClass,
        r.ratioError100,
        r.phaseError,
        r.compositeError
      );
      return {
        ...r,
        internalCoreNo: coreId,
        isPass: validation.isPass,
        reason: validation.reason
      };
    });
    const existingResults = transformer.testHistory.final_test.protection_results || [];
    const otherCoresResults = existingResults.filter(r =>
      r.internalCoreNo !== coreId && r.coreId !== coreId
    );
    transformer.testHistory.final_test.protection_results = [...otherCoresResults, ...newResults];
    transformer.testHistory.final_test.status = "In Progress";
    transformer.testHistory.final_test.timestamp = new Date();

    // Set reportDate only if not already present
    if (!transformer.testHistory.final_test.reportDate) {
      transformer.testHistory.final_test.reportDate = new Date();
    }

    transformer.markModified('testHistory');
    if (!await saveFinalWrite(transformer, res)) return;
    const savedTransformer = transformer;

    res.status(201).json({
      success: true,
      message: "Final Protection Test Saved Successfully",
      transformerId: savedTransformer._id
    });

  } catch (err) {
    console.error("Backend Error:", err);
    res.status(400).json({
      success: false,
      message: "Failed to save protection test",
      error: err.message
    });
  }
});


//primary PS test handle
router.post("/transformer-final-ps-tests", async (req, res) => {
  try {
    const { uniqueId, tester, ps_results, coreId } = req.body;

    const existingTransformer = await TransformerModel.findOne({ uniqueId: uniqueId });
    if (!requireFinalWrite(existingTransformer, req.user, res)) return;
    if (!existingTransformer) {
      return res.status(404).json({
        success: false,
        message: `Transformer ID [${uniqueId}] not found in database.`
      });
    }

    // Initialize if missing
    if (!existingTransformer.testHistory.final_test) existingTransformer.testHistory.final_test = {};

    existingTransformer.testHistory.final_test.tester = tester;

    // Merge logic for PS (Final)
    const newResults = ps_results.map(r => ({ ...r, internalCoreNo: coreId || r.internalCoreNo || r.coreId }));
    const existingResults = existingTransformer.testHistory.final_test.ps_results || [];
    const otherCoresResults = existingResults.filter(r =>
      r.internalCoreNo !== coreId && r.coreId !== coreId
    );

    existingTransformer.testHistory.final_test.ps_results = [...otherCoresResults, ...newResults];
    existingTransformer.testHistory.final_test.status = "In Progress";
    existingTransformer.testHistory.final_test.timestamp = new Date();

    // Set reportDate only if not already present
    if (!existingTransformer.testHistory.final_test.reportDate) {
      existingTransformer.testHistory.final_test.reportDate = new Date();
    }

    existingTransformer.markModified('testHistory');
    if (!await saveFinalWrite(existingTransformer, res)) return;
    const transformer = existingTransformer;

    // ✅ FIXED: Standard error handling for missing ID
    if (!transformer) {
      return res.status(404).json({
        success: false,
        message: `Transformer ID [${uniqueId}] not found in database.`
      });
    }

    // ✅ SUCCESS: Response
    res.status(201).json({
      success: true,
      message: "Final PS Test Saved Successfully",
      transformerId: transformer._id
    });

  } catch (err) {
    console.error("Backend PS Save Error:", err);
    res.status(400).json({
      success: false,
      message: "Failed to save PS test",
      error: err.message
    });
  }
});









// -------------------------------------------------------------------
// SECONDARY TEST ROUTES
// -------------------------------------------------------------------

router.post("/transformer-secondary-metering-tests", async (req, res) => {
  try {
    const { uniqueId, coreId, tester, metering_results, remarks } = req.body;
    const { validateMeteringReading } = require('../utils/accuracyLimits');

    // 0. Fetch the Transformer & Order to get Accuracy Class
    let order;
    const transformerDoc = await TransformerModel.findOne({ uniqueId: uniqueId }).populate('orderId');
    if (!transformerDoc) {
      if (req.body.orderId) {
        order = await OrderModel.findById(req.body.orderId);
      }
      if (!order) {
        return res.status(404).json({ success: false, message: "Order or Transformer not found" });
      }
    } else {
      order = transformerDoc.orderId;
    }

    const writeError = await require('../utils/secondaryReport').secondaryCoreWriteError(order, transformerDoc, coreId, 'metering');
    if (writeError) return res.status(409).json({success: false, message: writeError});
    const accuracyClass = order ? order.accuracyClass : "0.5"; // Default if not found

    // Fetch dynamic limits from DB
    const dbLimits = await AccuracyLimit.find({ coreType: 'metering', transformerType: 'CT' }).lean();

    // 0.5. Validate Readings
    let isOverallPass = true;
    const validatedResults = metering_results.map(resultBlock => {
      const coreAccuracyClass = resultBlock.accuracyClass || accuracyClass || "0.5";
      const cleanClass = String(coreAccuracyClass).toUpperCase().replace(/\s+/g, '');
      
      // Find matching limit config from DB
      const limitConfig = dbLimits.find(l => {
        const lClass = l.accuracyClass ? String(l.accuracyClass).toUpperCase().replace(/\s+/g, '') : '';
        return lClass === cleanClass;
      });

      if (resultBlock.rows) {
        resultBlock.rows.forEach(row => {
          // Manual Validation against DB limits
          let rPass = true;
          let pPass = true;
          const reasons = [];

          const loadLimit = limitConfig?.limits?.find(l => String(l.load) === String(row.current));

          if (row.r100 !== undefined && row.r100 !== null && String(row.r100).trim() !== '') {
            const rVal = parseFloat(row.r100);
            if (!isNaN(rVal) && loadLimit?.ratioLimit !== undefined) {
              if (Math.abs(rVal) >= loadLimit.ratioLimit) {
                rPass = false;
                reasons.push(`Ratio Error (${rVal}) exceeds ±${loadLimit.ratioLimit}`);
              }
            }
          }

          if (row.p100 !== undefined && row.p100 !== null && String(row.p100).trim() !== '') {
            const pVal = parseFloat(row.p100);
            if (!isNaN(pVal) && loadLimit?.phaseLimit !== undefined && loadLimit.phaseLimit !== null) {
              if (Math.abs(pVal) >= loadLimit.phaseLimit) {
                pPass = false;
                reasons.push(`Phase Error (${pVal}) exceeds ±${loadLimit.phaseLimit}`);
              }
            }
          }

          row.r100_r_pass = rPass;
          row.r100_p_pass = pPass;
          row.r100_pass = rPass && pPass;
          row.r100_reason = reasons.length > 0 ? reasons.join('; ') : null;

          // 25% Burden
          let rPass25 = true;
          let pPass25 = true;
          const reasons25 = [];

          if (row.r25 !== undefined && row.r25 !== null && String(row.r25).trim() !== '') {
            const rVal = parseFloat(row.r25);
            if (!isNaN(rVal) && loadLimit?.ratioLimit !== undefined) {
              if (Math.abs(rVal) >= loadLimit.ratioLimit) {
                rPass25 = false;
                reasons25.push(`Ratio Error (${rVal}) exceeds ±${loadLimit.ratioLimit}`);
              }
            }
          }

          if (row.p25 !== undefined && row.p25 !== null && String(row.p25).trim() !== '') {
            const pVal = parseFloat(row.p25);
            if (!isNaN(pVal) && loadLimit?.phaseLimit !== undefined && loadLimit.phaseLimit !== null) {
              if (Math.abs(pVal) >= loadLimit.phaseLimit) {
                pPass25 = false;
                reasons25.push(`Phase Error (${pVal}) exceeds ±${loadLimit.phaseLimit}`);
              }
            }
          }

          row.r25_r_pass = rPass25;
          row.r25_p_pass = pPass25;
          row.r25_pass = rPass25 && pPass25;
          row.r25_reason = reasons25.length > 0 ? reasons25.join('; ') : null;

          if (!row.r100_pass || !row.r25_pass) {
            isOverallPass = false;
          }
        });
      }
      return { ...resultBlock, internalCoreNo: coreId, accuracyClass: coreAccuracyClass };
    });

    let allFilled = metering_results.length > 0;
    metering_results.forEach(resultBlock => {
      if (resultBlock.rows) {
        resultBlock.rows.forEach(row => {
          const hasR100 = row.r100 !== undefined && row.r100 !== null && String(row.r100).trim() !== '';
          const hasP100 = row.p100 !== undefined && row.p100 !== null && String(row.p100).trim() !== '';
          const hasR25 = row.r25 !== undefined && row.r25 !== null && String(row.r25).trim() !== '';
          const hasP25 = row.p25 !== undefined && row.p25 !== null && String(row.p25).trim() !== '';
          if (!hasR100 || !hasP100 || !hasR25 || !hasP25) {
            allFilled = false;
          }
        });
      }
    });

    const finalStatus = (req.body.status === "Pass" && allFilled) ? (isOverallPass ? "Pass" : "Fail") : "In-Progress";
    const turnsUsed = await getCoreTurns(coreId);

    // 1. Save detailed test report (Upsert)
    const existingTestRecord = await SecondaryMeteringTestModel.findOne({ orderId: order._id, coreId });
    const updatePayload = {
      uniqueId: transformerDoc ? uniqueId : undefined,
      orderId: order._id,
      coreId,
      tester,
      metering_results: validatedResults,
      remarks,
      testDate: new Date(),
      status: finalStatus,
      turnsUsed
    };

    if (!existingTestRecord || !existingTestRecord.reportDate) {
      updatePayload.reportDate = new Date();
    }

    const testRecord = await SecondaryMeteringTestModel.findOneAndUpdate(
      { orderId: order._id, coreId },
      updatePayload,
      { upsert: true, new: true, runValidators: true }
    );

    // 2. Update Master Transformer Status if found
    if (transformerDoc) {
      if (!transformerDoc.testHistory.secondary_test) {
        transformerDoc.testHistory.secondary_test = {};
      }

      transformerDoc.testHistory.secondary_test.status = toStageStatus(finalStatus);
      transformerDoc.testHistory.secondary_test.tester = tester;
      transformerDoc.testHistory.secondary_test.timestamp = new Date();

      if (!transformerDoc.testHistory.secondary_test.reportDate) {
        transformerDoc.testHistory.secondary_test.reportDate = new Date();
      }

      const newResults = validatedResults;
      const existingResults = transformerDoc.testHistory.secondary_test.metering_results || [];
      const firstIdx = existingResults.findIndex(r => r.internalCoreNo === coreId || r.coreId === coreId);
      const otherCoresResults = existingResults.filter(r =>
        r.internalCoreNo !== coreId && r.coreId !== coreId
      );

      if (firstIdx !== -1) {
        otherCoresResults.splice(firstIdx, 0, ...newResults);
        transformerDoc.testHistory.secondary_test.metering_results = otherCoresResults;
      } else {
        transformerDoc.testHistory.secondary_test.metering_results = [...otherCoresResults, ...newResults];
      }

      transformerDoc.markModified('testHistory');
      await transformerDoc.save();
    }

    res.status(201).json({
      success: true,
      message: "Secondary Metering Test Saved",
      isOverallPass,
      data: testRecord
    });

  } catch (error) {
    console.error("Error saving secondary metering test:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// -------------------------------------------------------------------
// SECONDARY PS TEST
// -------------------------------------------------------------------
router.post("/transformer-secondary-ps-tests", async (req, res) => {
  try {
    const { uniqueId, tester, coreId, ps_results } = req.body;
    console.log(`[DEBUG] POST /transformer-secondary-ps-tests. Payload:`, req.body);

    let order;
    const transformer = await TransformerModel.findOne({ uniqueId: uniqueId }).populate('orderId');
    if (!transformer) {
      if (req.body.orderId) {
        order = await OrderModel.findById(req.body.orderId);
      }
      if (!order) {
        return res.status(404).json({ success: false, message: `Order or Transformer not found.` });
      }
    } else {
      order = transformer.orderId;
    }

    const writeError = await require('../utils/secondaryReport').secondaryCoreWriteError(order, transformer, coreId, 'ps');
    if (writeError) return res.status(409).json({success: false, message: writeError});
    const newResults = ps_results.map(r => ({ ...r, internalCoreNo: coreId }));
    const turnsUsed = await getCoreTurns(coreId);

    let isOverallPass = true;
    let allFilled = newResults.length > 0;
    for (const res of newResults) {
      if (res.isPass === false) {
        isOverallPass = false;
      }
      const hasTR = res.turnRatioError !== undefined && res.turnRatioError !== null && String(res.turnRatioError).trim() !== '';
      const hasRes = res.resistance !== undefined && res.resistance !== null && String(res.resistance).trim() !== '';
      const hasVk = res.vk !== undefined && res.vk !== null && String(res.vk).trim() !== '';
      const hasIex = res.iexVk !== undefined && res.iexVk !== null && String(res.iexVk).trim() !== '';
      if (!hasTR || !hasRes || !hasVk || !hasIex) {
        allFilled = false;
      }
    }
    const finalStatus = (req.body.status === "Pass" && allFilled) ? (isOverallPass ? "Pass" : "Fail") : "In-Progress";

    // Save to SecondaryPSTestModel
    const testRecord = await SecondaryPSTestModel.findOneAndUpdate(
      { orderId: order._id, coreId },
      {
        uniqueId: transformer ? uniqueId : undefined,
        orderId: order._id,
        coreId,
        tester,
        ps_results: newResults,
        testDate: new Date(),
        reportDate: new Date(),
        status: finalStatus,
        turnsUsed
      },
      { upsert: true, new: true }
    );

    // PS Test Update in Transformer if found
    if (transformer) {
      if (!transformer.testHistory.secondary_test) transformer.testHistory.secondary_test = {};

      transformer.testHistory.secondary_test.tester = tester;
      const existingResults = transformer.testHistory.secondary_test.ps_results || [];
      const otherCoresResults = existingResults.filter(r =>
        r.internalCoreNo !== coreId && r.coreId !== coreId
      );
      transformer.testHistory.secondary_test.ps_results = [...otherCoresResults, ...newResults];
      transformer.testHistory.secondary_test.status = toStageStatus(finalStatus);
      transformer.testHistory.secondary_test.timestamp = new Date();

      if (!transformer.testHistory.secondary_test.reportDate) {
        transformer.testHistory.secondary_test.reportDate = new Date();
      }

      transformer.markModified('testHistory');
      await transformer.save();
    }

    res.status(201).json({
      success: true,
      message: "Secondary PS Test Saved Successfully",
      data: testRecord
    });

  } catch (err) {
    console.error("Backend PS Save Error:", err);
    res.status(400).json({ success: false, message: "Failed to save PS test", error: err.message });
  }
});

// -------------------------------------------------------------------
// SECONDARY PROTECTION TEST
// -------------------------------------------------------------------
router.post("/transformer-secondary-protection-tests", async (req, res) => {
  try {
    const { uniqueId, tester, coreId, protection_results } = req.body;
    console.log(`[DEBUG] POST /transformer-secondary-protection-tests. Payload:`, req.body);

    let order;
    const transformer = await TransformerModel.findOne({ uniqueId: uniqueId }).populate('orderId');
    if (!transformer) {
      if (req.body.orderId) {
        order = await OrderModel.findById(req.body.orderId);
      }
      if (!order) {
        return res.status(404).json({ success: false, message: `Order or Transformer not found.` });
      }
    } else {
      order = transformer.orderId;
    }

    // Merge logic for Protection
    const writeError = await require('../utils/secondaryReport').secondaryCoreWriteError(order, transformer, coreId, 'protection');
    if (writeError) return res.status(409).json({success: false, message: writeError});
    const { validateProtectionReading } = require('../utils/protectionLimits');
    let isOverallPass = true;
    const newResults = protection_results.map(r => {
      const validation = validateProtectionReading(
        r.protectionClass,
        r.ratioError100,
        r.phaseError,
        r.compositeError
      );
      if (validation.isPass === false) {
        isOverallPass = false;
      }
      return {
        ...r,
        internalCoreNo: coreId,
        isPass: validation.isPass,
        reason: validation.reason
      };
    });

    let allFilled = newResults.length > 0;
    for (const r of newResults) {
      const hasRatio = r.ratioError100 !== undefined && r.ratioError100 !== null && String(r.ratioError100).trim() !== '';
      const hasPhase = r.phaseError !== undefined && r.phaseError !== null && String(r.phaseError).trim() !== '';
      const hasRes = r.resistance !== undefined && r.resistance !== null && String(r.resistance).trim() !== '';
      const hasEx = r.excitationCurrent !== undefined && r.excitationCurrent !== null && String(r.excitationCurrent).trim() !== '';
      if (!hasRatio || !hasPhase || !hasRes || !hasEx) {
        allFilled = false;
      }
    }

    const finalStatus = (req.body.status === "Pass" && allFilled) ? (isOverallPass ? "Pass" : "Fail") : "In-Progress";
    const turnsUsed = await getCoreTurns(coreId);

    // Save to SecondaryProtectionTestModel
    const testRecord = await SecondaryProtectionTestModel.findOneAndUpdate(
      { orderId: order._id, coreId },
      {
        uniqueId: transformer ? uniqueId : undefined,
        orderId: order._id,
        coreId,
        tester,
        protection_results: newResults,
        testDate: new Date(),
        reportDate: new Date(),
        status: finalStatus,
        turnsUsed
      },
      { upsert: true, new: true }
    );

    if (transformer) {
      if (!transformer.testHistory.secondary_test) transformer.testHistory.secondary_test = {};

      transformer.testHistory.secondary_test.tester = tester;
      const existingResults = transformer.testHistory.secondary_test.protection_results || [];
      const otherCoresResults = existingResults.filter(r =>
        r.internalCoreNo !== coreId && r.coreId !== coreId
      );
      transformer.testHistory.secondary_test.protection_results = [...otherCoresResults, ...newResults];
      transformer.testHistory.secondary_test.status = toStageStatus(finalStatus);
      transformer.testHistory.secondary_test.timestamp = new Date();

      if (!transformer.testHistory.secondary_test.reportDate) {
        transformer.testHistory.secondary_test.reportDate = new Date();
      }

      transformer.markModified('testHistory');
      await transformer.save();
    }

    res.status(201).json({
      success: true,
      message: "Secondary Protection Test Saved Successfully",
      data: testRecord
    });

  } catch (err) {
    console.error("Backend Protection Save Error:", err);
    res.status(400).json({ success: false, message: "Failed to save Protection test", error: err.message });
  }
});

// GET /secondary-core-tests/ready-stock/:orderId
router.get("/secondary-core-tests/ready-stock/:orderId", async (req, res) => {
  try {
    const { orderId } = req.params;
    const mongoose = require('mongoose');
    const validObjectId = mongoose.Types.ObjectId.isValid(orderId) ? new mongoose.Types.ObjectId(orderId) : null;
    const filter = {
      $or: [
        { orderId: orderId },
        ...(validObjectId ? [{ orderId: validObjectId }] : [])
      ]
    };

    const [metering, ps, protection] = await Promise.all([
      SecondaryMeteringTestModel.find(filter).lean(),
      SecondaryPSTestModel.find(filter).lean(),
      SecondaryProtectionTestModel.find(filter).lean()
    ]);

    res.json({
      success: true,
      metering,
      ps,
      protection
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /secondary-core-tests/complete-batch/:orderId
router.put("/secondary-core-tests/complete-batch/:orderId", isAuthenticated, async (req, res) => {
  try {
    const { orderId } = req.params;
    const user = req.user;
    const userName = user?.name || user?.fullName || user?.username || 'Testing Engineer';
    const mongoose = require('mongoose');

    const validObjectId = mongoose.Types.ObjectId.isValid(orderId) ? new mongoose.Types.ObjectId(orderId) : null;
    const filter = {
      $or: [
        ...(validObjectId ? [{ _id: validObjectId }] : []),
        { jobId: orderId }
      ]
    };

    const order = await OrderModel.findOne(filter);
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const units = await TransformerModel.find({ orderId: order._id });
    if (!units.length) return res.status(409).json({ success: false, message: 'No units to approve.' });
    for (const unit of units) {
      if (!canTestStage(user, unit, 'secondary')) return res.status(403).json({ success: false, message: 'Not assigned to secondary testing.' });
      if (unit.currentStage !== 'secondary') return res.status(409).json({ success: false, message: 'All units must be awaiting secondary approval.' });
      const error = await stageReadiness(unit, order, 'secondary');
      if (error) return res.status(409).json({ success: false, message: error });
    }

    // 1. Update Order Stage
    order.currentStage = 'primary';
    if (!order.completionStages) order.completionStages = {};
    order.completionStages.secondary = true;
    order.markModified('completionStages');
    await order.save();

    // 2. Update all transformers belonging to this order
    const transformers = await TransformerModel.find({
      $or: [
        { orderId: order._id },
        { jobId: order.jobId }
      ]
    });

    for (const t of transformers) {
      t.currentStage = 'primary';
      if (!t.testHistory) t.testHistory = {};
      if (!t.testHistory.secondary_test) t.testHistory.secondary_test = {};
      t.testHistory.secondary_test.status = 'Completed';
      t.testHistory.secondary_test.timestamp = new Date();
      t.testHistory.secondary_test.tester = userName;

      t.testHistory.primary_test = {
        metering_results: [],
        ps_results: [],
        protection_results: [],
        tester: null,
        status: 'Pending',
        timestamp: null
      };
      t.markModified('testHistory');
      await t.save();
    }

    res.json({
      success: true,
      message: `All cores approved successfully for ${order.jobId}. Order moved to Primary Testing!`,
      order
    });
  } catch (err) {
    console.error("Failed to complete batch secondary testing:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /secondary-core-tests/:coreType/:coreId
router.get("/secondary-core-tests/:coreType/:coreId", async (req, res) => {
  try {
    const { coreType, coreId } = req.params;
    const { orderId } = req.query;
    const mongoose = require('mongoose');
    let data = null;

    const cType = (coreType || 'metering').toLowerCase();
    const Model = cType === 'metering' ? SecondaryMeteringTestModel
      : cType === 'ps' ? SecondaryPSTestModel
      : SecondaryProtectionTestModel;

    if (orderId && mongoose.Types.ObjectId.isValid(orderId)) {
      data = await Model.findOne({
        coreId,
        $or: [{ orderId: orderId }, { orderId: new mongoose.Types.ObjectId(orderId) }]
      }).sort({ updatedAt: -1 }).lean();
    }

    if (!data) {
      data = await Model.findOne({ coreId }).sort({ updatedAt: -1 }).lean();
    }

    res.json({
      success: true,
      data
    });
  } catch (err) {
    console.error("Fetch secondary core test error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /secondary-core-tests/replace-failed-core
router.post("/secondary-core-tests/replace-failed-core", async (req, res) => {
  try {
    const { orderId, transformerId, uniqueId, oldCoreId, newCoreId, coreType, failureReason } = req.body;

    if (!oldCoreId || !newCoreId) {
      return res.status(400).json({ success: false, message: "Missing oldCoreId or newCoreId" });
    }

    const mongoose = require('mongoose');
    const { TransformerModel } = require('../models/TransformerModel');
    const { FailedCoreModel } = require('../models/FailedCoreModel');
    const ReadyTransformerModel = require('../models/ReadyTransformerModel');
    const { OrderModel } = require('../models/OrderModel');
    const { MeteringCoreTestModel } = require('../models/MeteringCoreTestModel');
    const { ProtectionCoreTestModel } = require('../models/ProtectionCoreTestModel');

    const validOrderId = (orderId && mongoose.Types.ObjectId.isValid(orderId)) ? orderId : null;
    let order = validOrderId ? await OrderModel.findById(validOrderId) : null;
    if (!order && orderId) {
      order = await OrderModel.findOne({ jobId: orderId });
    }
    if (!order) return res.status(404).json({success: false, message: 'Order not found.'});

    // 1. Move old core to FailedCoreModel
    const normCoreType = (coreType || 'Metering').toUpperCase();
    const validCoreType = ["METERING", "PROTECTION", "PS", "SPECIAL"].includes(normCoreType) ? normCoreType : "OTHER";

    // Use the replacement's recorded test, rather than relabelling the old reading.
    const { readyReportGroup, replaceReportCore } = require('../utils/coreReportSnapshot');
    const newReadyCore = await ReadyTransformerModel.findOne({ coreId: newCoreId });
    const type = { METERING: 'Metering', PROTECTION: 'Protection', PS: 'PS' }[validCoreType];
    if (!newReadyCore || newReadyCore.coreType !== type || newReadyCore.status !== 'available' || newReadyCore.linkedOrderId) {
      return res.status(409).json({ success: false, message: 'Select an available replacement core of the same type.' });
    }
    const batch = await require('../models/PreTestBatchModel').PreTestBatchModel.findOne({ batchId: newReadyCore.batchId, coreType: type }).lean();
    const replacementReport = readyReportGroup(newReadyCore, batch);
    const originalCoreReport = (Array.isArray(order?.reportData) ? order.reportData : [])
      .filter(group => group.coreType === type && group.tableData?.some(row => row.internalCoreNo === oldCoreId))
      .map(group => ({...group, tableData: group.tableData.filter(row => row.internalCoreNo === oldCoreId)}));
    const replacementRow = replacementReport.tableData[0];
    const numbers = type === 'Metering' ? replacementRow.measuredMa : [replacementRow.value];
    if (!replacementRow.vendorCoreNo || replacementRow.result !== 'P' || !Array.isArray(numbers) || !numbers.length || numbers.some(value => value == null || String(value).trim() === '' || !Number.isFinite(Number(value)))) {
      return res.status(409).json({ success: false, message: 'Record the replacement vendor and complete passing core readings before replacing this core.' });
    }

    await FailedCoreModel.findOneAndUpdate(
      { internalCoreNo: oldCoreId },
      {
        batchId: oldCoreId.startsWith('PRE-') ? oldCoreId.split('-').slice(0, 3).join('-') : (order?.jobId || 'SECONDARY-TEST'),
        vendorName: "SECONDARY TEST",
        coreType: validCoreType,
        internalCoreNo: oldCoreId,
        vendorCoreNo: "N/A",
        failureReason: failureReason || "Failed Secondary Testing",
        failureStage: "SECONDARY_TEST",
        status: "FAILED",
        returnStatus: "PENDING",
        replacementInternalCoreNo: newCoreId,
        replacementCoreId: newReadyCore._id,
        jobId: order?.jobId || '',
        orderNumber: order?.jobId || '',
        clientName: order?.clientName || '',
        ...(order ? { orderId: order._id } : (validOrderId ? { orderId: validOrderId } : {}))
      },
      { upsert: true, new: true }
    );

    // Preserve the replacement's own readings, date, vendor and test setup.
    if (order && Array.isArray(order.reportData)) {
      order.reportData = replaceReportCore(order.reportData, oldCoreId, replacementReport);
      order.coreReplacements.push({
        action: 'Core Replaced', coreType: type, oldCoreId, newCoreId,
        treatedBy: req.user.fullName || req.user.name, treatedAt: new Date(),
        coreReportBefore: originalCoreReport,
      });
      order.markModified('reportData');
      await order.save();
    }

    // 2. Mark reading as FAIL in MeteringCoreTestModel and ProtectionCoreTestModel
    await Promise.all([
      MeteringCoreTestModel.updateMany(
        { "readings.internalCoreNo": oldCoreId },
        { $set: { "readings.$[elem].status": "FAIL", "readings.$[elem].result": "F" } },
        { arrayFilters: [{ "elem.internalCoreNo": oldCoreId }] }
      ).catch(e => console.warn("Metering core test update error:", e)),
      ProtectionCoreTestModel.updateMany(
        { "readings.internalCoreNo": oldCoreId },
        { $set: { "readings.$[elem].status": "FAIL", "readings.$[elem].result": "F" } },
        { arrayFilters: [{ "elem.internalCoreNo": oldCoreId }] }
      ).catch(e => console.warn("Protection core test update error:", e))
    ]);

    // 3. Mark old core as failed and reserve new ready stock core in ReadyTransformerModel
    await ReadyTransformerModel.findOneAndUpdate(
      { coreId: oldCoreId },
      { status: 'failed', failureReason: failureReason || "Failed Secondary Testing" }
    ).catch(e => console.warn("ReadyTransformer old core update error:", e));

    if (newReadyCore) {
      newReadyCore.status = 'reserved';
      newReadyCore.linkedOrderId = order._id;
      newReadyCore.usedInReplacementOf = oldCoreId;
      await newReadyCore.save();
    }

    // 4. Update Transformer core assignment and clear secondary test results for old core ID
    let transformer = null;
    if (transformerId && mongoose.Types.ObjectId.isValid(transformerId)) {
      transformer = await TransformerModel.findById(transformerId);
    }
    if (!transformer && uniqueId) {
      transformer = await TransformerModel.findOne({ uniqueId });
    }

    if (transformer) {
      const typeKey = (coreType || 'metering').toLowerCase() === 'metering' ? 'metering' : ((coreType || '').toLowerCase() === 'ps' ? 'ps' : 'protection');

      if (!transformer.testHistory) transformer.testHistory = {};
      if (!transformer.testHistory.secondary_test) transformer.testHistory.secondary_test = {};

      const replacedSlot = transformer.testHistory.secondary_test.coreAssignments?.find(slot => slot.coreType === typeKey && slot.coreId === oldCoreId);
      if (replacedSlot) replacedSlot.coreId = newCoreId;
      transformer.retestHistory = [...(Array.isArray(transformer.retestHistory) ? transformer.retestHistory : []), {
        action: 'Core Replaced', coreNumber: replacedSlot?.coreNumber, coreType: typeKey,
        oldCoreId, newCoreId, treatedBy: req.user.fullName || req.user.name, treatedAt: new Date(),
        coreReportBefore: originalCoreReport,
      }];
      transformer.markModified('retestHistory');
      if (typeKey === 'metering') {
        transformer.testHistory.secondary_test.meteringCoreId = newCoreId;
        transformer.meteringCoreId = newCoreId;
      } else if (typeKey === 'ps') {
        transformer.testHistory.secondary_test.psCoreId = newCoreId;
        transformer.psCoreId = newCoreId;
      } else if (typeKey === 'protection') {
        transformer.testHistory.secondary_test.protectionCoreId = newCoreId;
        transformer.protectionCoreId = newCoreId;
      }

      if (transformer.testHistory.secondary_test[`${typeKey}_results`]) {
        transformer.testHistory.secondary_test[`${typeKey}_results`] = 
          transformer.testHistory.secondary_test[`${typeKey}_results`].filter((r) => r.internalCoreNo !== oldCoreId && r.coreId !== oldCoreId);
      }
      transformer.markModified('testHistory');
      await transformer.save();
    }

    // 5. Delete any old secondary test draft models for the old core ID
    const { SecondaryMeteringTestModel } = require('../models/SecondaryMeteringTestModel');
    const { SecondaryPSTestModel } = require('../models/SecondaryPSTestModel');
    const { SecondaryProtectionTestModel } = require('../models/SecondaryProtectionTestModel');
    const SecondaryModel = {Metering: SecondaryMeteringTestModel, PS: SecondaryPSTestModel, Protection: SecondaryProtectionTestModel}[type];
    await SecondaryModel.deleteMany({orderId: order._id, coreId: {$in: [oldCoreId, newCoreId]}});

    if (global.io) {
      global.io.emit("readyStockUpdated");
      global.io.emit("failedCoreLogged");
      global.io.emit("orderUpdated");
    }

    res.status(200).json({
      success: true,
      message: `Failed core ${oldCoreId} moved to Failed Cores. Replaced with ${newCoreId}.`,
      newCoreId
    });
  } catch (err) {
    console.error("Replace failed core error details:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /transformers/:uniqueId/assign-secondary-cores
router.put('/transformers/:uniqueId/assign-secondary-cores', async (req, res) => {
  try {
    const transformer = await require('../utils/assignSecondaryCores').assignSecondaryCores(req.params.uniqueId, req.body, req.user);
    res.json({success: true, message: 'Cores assigned and transformer updated successfully', transformer});
  } catch (error) {
    if (!error.status) console.error('Assign Secondary cores:', error);
    res.status(error.status || 500).json({success: false, message: error.status ? error.message : 'Unable to assign cores. Please retry.'});
  }
});

module.exports = router;
