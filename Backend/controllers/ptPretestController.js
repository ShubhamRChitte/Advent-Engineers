const { TransformerModel } = require('../models/TransformerModel');
const { OrderModel } = require('../models/OrderModel');
const { FailedTransformerModel } = require('../models/FailedTransformerModel');
const { NotificationModel } = require('../models/NotificationModel');
const AccuracyLimit = require('../models/AccuracyLimit.cjs');

function parseStrictNumeric(value) {
  if (value === null || value === undefined) return NaN;
  const trimmed = String(value).trim();
  if (!trimmed || trimmed.toUpperCase() === 'N/A') return NaN;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : NaN;
}

async function getPTPretestLimitsMaps() {
  const limits = await AccuracyLimit.find({ transformerType: 'PT' }).lean();
  const meteringLimits = {};
  const protectionLimits = {};

  limits.forEach(item => {
    if (item.coreType === 'metering' && Array.isArray(item.limits) && item.limits.length > 0) {
      meteringLimits[item.accuracyClass] = {
        ratioLimit: item.limits[0].ratioLimit,
        phaseLimit: item.limits[0].phaseLimit
      };
    } else if (item.coreType === 'protection') {
      protectionLimits[item.protectionClass] = {
        ratioLimit: item.maxCurrentError,
        phaseLimit: item.maxPhaseError
      };
    }
  });

  return { meteringLimits, protectionLimits };
}

function getExpectedPTCores(order) {
  const cores = (order && Array.isArray(order.coreDetails) && order.coreDetails.length > 0)
    ? order.coreDetails
    : ((order && Array.isArray(order.coreConfigs)) ? order.coreConfigs : []);

  let countMetering = 0;
  let countProtection = 0;
  let countPS = 0;
  const expectedCores = [];

  cores.forEach(core => {
    const type = typeof core === 'string' ? core : core?.coreType;
    const acc = typeof core === 'string' ? '' : core?.accuracyClass;
    const lower = String(type || '').toLowerCase();

    if (lower === 'metering') {
      countMetering++;
      const coreId = countMetering > 1 ? `metering${countMetering}` : 'metering';
      expectedCores.push({ coreId, coreType: 'metering', accuracyClass: acc || order?.accuracyClass || '0.2' });
    } else if (lower === 'protection') {
      countProtection++;
      expectedCores.push({ coreId: `protection${countProtection}`, coreType: 'protection', accuracyClass: acc || '3P' });
    } else if (lower === 'ps') {
      countPS++;
      expectedCores.push({ coreId: `ps${countPS}`, coreType: 'ps', accuracyClass: acc || 'PX' });
    }
  });

  return expectedCores;
}

function validatePTPretestForApproval(transformer, order, meteringLimits, protectionLimits) {
  const ptTest = transformer?.testHistory?.pt_pretest_test;
  if (!ptTest || Object.keys(ptTest).length === 0) {
    return "Transformer doesn't have PT Pretesting data saved.";
  }

  const preTestingObj = ptTest.preTesting;
  if (!preTestingObj || typeof preTestingObj !== 'object') {
    return "No core data found in PT Pretesting section.";
  }

  const expectedCores = getExpectedPTCores(order);
  if (expectedCores.length === 0) {
    return "No PT cores are configured for this order.";
  }

  const burdens = [
    { label: '100% Burden', ratioField: 'ratioError100', phaseField: 'phaseError100' },
    { label: '25% Burden', ratioField: 'ratioError25', phaseField: 'phaseError25' }
  ];

  for (const core of expectedCores) {
    const coreData = preTestingObj[core.coreId];
    if (!coreData || typeof coreData !== 'object') {
      return `Missing required PT Pretesting readings for ${core.coreId}.`;
    }

    const isProtection = core.coreType === 'protection';
    const limitConfig = isProtection
      ? (protectionLimits[core.accuracyClass && String(core.accuracyClass).includes('6P') ? '6P' : '3P'] || protectionLimits['3P'])
      : (meteringLimits[core.accuracyClass || '0.5'] || meteringLimits['0.5']);

    if (!limitConfig || typeof limitConfig.ratioLimit !== 'number' || !Number.isFinite(limitConfig.ratioLimit)) {
      return `Accuracy limits are not configured for ${core.coreId} (${core.accuracyClass}).`;
    }

    for (const burden of burdens) {
      const ratioRaw = coreData[burden.ratioField];
      const phaseRaw = coreData[burden.phaseField];
      const ratioVal = parseStrictNumeric(ratioRaw);
      const phaseVal = parseStrictNumeric(phaseRaw);

      if (!Number.isFinite(ratioVal)) {
        return `Missing or invalid Ratio Error for ${core.coreId} (${burden.label}).`;
      }
      if (!Number.isFinite(phaseVal)) {
        return `Missing or invalid Phase Error for ${core.coreId} (${burden.label}).`;
      }
      if (Math.abs(ratioVal) >= limitConfig.ratioLimit) {
        return `${core.coreId} (${burden.label}): Ratio Error (${ratioRaw}%) exceeds ±${limitConfig.ratioLimit}%.`;
      }
      if (limitConfig.phaseLimit !== null && limitConfig.phaseLimit !== undefined && Number.isFinite(limitConfig.phaseLimit)) {
        if (Math.abs(phaseVal) >= limitConfig.phaseLimit) {
          return `${core.coreId} (${burden.label}): Phase Error (${phaseRaw}m) exceeds ±${limitConfig.phaseLimit}m.`;
        }
      }
    }
  }

  return null;
}

// POST /submit
// Submit a full PT Test Report for a specific transformer
exports.submitReport = async (req, res) => {
  try {
    const { transformerId, orderId, reportData } = req.body;
    
    if (!transformerId || !orderId || !reportData) {
      return res.status(400).json({ success: false, message: "Missing required fields." });
    }

    // 1. Find the Transformer
    const transformer = await TransformerModel.findById(transformerId);
    if (!transformer) {
      return res.status(404).json({ success: false, message: "Transformer not found." });
    }

    // 2. Update the Transformer's PT test history via direct query
    const updatePayload = {
      ...reportData,
      savedAt: new Date(),
      savedBy: req.user?.name || req.user?.fullName || 'PT Tester'
    };

    const updateFields = {
      'testHistory.pt_pretest_test': updatePayload
    };

    // Keep transformer at 'pt' stage so it remains visible in PT list
    if (transformer.currentStage === 'pt') {
      updateFields.currentStage = 'pt';
    }

    await TransformerModel.findByIdAndUpdate(transformerId, {
      $set: updateFields
    });

    // 3. Check if ALL transformers for this order have PT test data
    const allTransformers = await TransformerModel.find({
      $or: [{ orderId: orderId }, { orderId: orderId.toString() }]
    }).lean();

    const allCompleted = allTransformers.length > 0 && allTransformers.every(
      t => t.testHistory && t.testHistory.pt_pretest_test && Object.keys(t.testHistory.pt_pretest_test).length > 0
    );

    // 4. Update Order status
    await OrderModel.findByIdAndUpdate(orderId, {
      $set: { status: 'PT Pretesting In Progress' }
    });

    res.status(200).json({ 
      success: true, 
      message: "PT Pretesting Report submitted successfully.",
      allCompleted: allCompleted
    });
  } catch (error) {
    console.error("Error submitting PT report:", error);
    res.status(500).json({ success: false, message: "Server Error", error: error.message });
  }
};

// PUT /:orderId/approve
// Manually approve the order after all PT tests are done
exports.approveOrder = async (req, res) => {
  try {
    const { orderId } = req.params;

    // Verify all transformers actually have valid, in-limit PT Pretesting data before approving any unit
    const order = await OrderModel.findById(orderId).lean();
    if (!order) {
       return res.status(404).json({ success: false, message: "Order not found." });
    }

    const allTransformers = await TransformerModel.find({
      $or: [{ orderId: orderId }, { orderId: orderId.toString() }]
    }).lean();

    if (allTransformers.length === 0) {
       return res.status(400).json({ success: false, message: "No transformers found in this order." });
    }

    const { meteringLimits, protectionLimits } = await getPTPretestLimitsMaps();
    for (const transformer of allTransformers) {
      const validationError = validatePTPretestForApproval(transformer, order, meteringLimits, protectionLimits);
      if (validationError) {
        return res.status(400).json({
          success: false,
          message: `Cannot approve ${transformer.uniqueId || 'transformer'}: ${validationError}`
        });
      }
    }

    // Set approved flag and stage on all transformers in the order
    for (const transformer of allTransformers) {
      const ptTestUpdate = { ...transformer.testHistory.pt_pretest_test, approved: true };
      await TransformerModel.findByIdAndUpdate(transformer._id, {
        $set: { 
          'testHistory.pt_pretest_test': ptTestUpdate,
          currentStage: 'pt'
        }
      });
    }

    await OrderModel.findByIdAndUpdate(orderId, {
      $set: { 
        status: 'PT Testing In Progress',
        'completionStages.pt_pretest': true,
        currentStage: 'pt'
      }
    });

    try {
        const order = await OrderModel.findById(orderId);
        await NotificationModel.create({
            recipientRole: 'pt',
            message: `Order PT Pretesting approved. Ready for PT Final Testing.`,
            orderId: orderId,
            jobId: order ? order.jobId : 'Unknown Job',
            type: 'STAGE_TRANSITION'
        });
    } catch (notifErr) {
        console.error("Error creating notification:", notifErr);
    }

    res.status(200).json({ success: true, message: "PT Pretesting approved and completed successfully." });
  } catch (error) {
    console.error("Error approving PT order:", error);
    res.status(500).json({ success: false, message: "Server Error", error: error.message });
  }
};

// PUT /transformer/:transformerId/approve
// Manually approve a specific transformer after PT test is done
exports.approveTransformer = async (req, res) => {
  try {
    const { transformerId } = req.params;

    const transformer = await TransformerModel.findById(transformerId);
    if (!transformer) {
      return res.status(404).json({ success: false, message: "Transformer not found." });
    }

    // 2. CHECK: Validate PT Pretesting completeness and acceptable limits
    const order = await OrderModel.findById(transformer.orderId).lean();
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found." });
    }

    const { meteringLimits, protectionLimits } = await getPTPretestLimitsMaps();
    const validationError = validatePTPretestForApproval(transformer, order, meteringLimits, protectionLimits);
    if (validationError) {
      return res.status(400).json({
        success: false,
        message: `Cannot approve. ${validationError}`
      });
    }

    // Set approved flag on transformer's PT test
    const ptTestUpdate = { ...transformer.testHistory.pt_pretest_test, approved: true };
    await TransformerModel.findByIdAndUpdate(transformerId, {
      $set: { 
        'testHistory.pt_pretest_test': ptTestUpdate,
        currentStage: 'pt' // Move transformer to Final PT Testing stage
      }
    });

    // Mark failed transformer records as RESOLVED since this transformer has been approved
    try {
      await FailedTransformerModel.updateMany(
        {
          $or: [
            { transformerId: transformer._id },
            { transformerUniqueId: transformer.uniqueId }
          ],
          status: { $in: ["FAILED", "TREATED"] }
        },
        { $set: { status: "RESOLVED" } }
      );
    } catch (ftErr) {
      console.error("Failed to mark failed transformer records as RESOLVED:", ftErr);
    }

    // Check if ALL transformers for the same order are approved now
    const orderId = transformer.orderId;
    const allTransformers = await TransformerModel.find({
      $or: [{ orderId: orderId }, { orderId: orderId.toString() }]
    }).lean();

    const allApproved = allTransformers.length > 0 && allTransformers.every(
      t => t.testHistory && t.testHistory.pt_pretest_test && (t.testHistory.pt_pretest_test.approved === true || t.testHistory.pt_pretest_test.approved === "true")
    );

    if (allApproved) {
      await OrderModel.findByIdAndUpdate(orderId, {
        $set: { 
          status: 'PT Testing Assigned', // Hand off to Final PT Testing dashboard (Active Orders)
          'completionStages.pt_pretest': true,
          currentStage: 'pt' // Move the order to final pt dashboard
        }
      });

      try {
          const order = await OrderModel.findById(orderId);
          await NotificationModel.create({
              recipientRole: 'pt',
              message: `Order PT Pretesting approved. Ready for PT Final Testing.`,
              orderId: orderId,
              jobId: order ? order.jobId : 'Unknown Job',
              type: 'STAGE_TRANSITION'
          });
      } catch (notifErr) {
          console.error("Error creating notification:", notifErr);
      }
    } else {
      // Partially approved - order status remains in progress
      await OrderModel.findByIdAndUpdate(orderId, {
         $set: { status: 'PT Pretesting In Progress' }
      });
    }

    res.status(200).json({ success: true, message: "Transformer approved successfully.", allApproved });
  } catch (error) {
    console.error("Error approving transformer:", error);
    res.status(500).json({ success: false, message: "Server Error", error: error.message });
  }
};

// POST /failed
// Log a failed PT transformer
exports.logFailed = async (req, res) => {
    try {
        const { transformerId, orderId, jobNumber, coreType, failureParameters, failureReason, reportedBy } = req.body;

        if (!transformerId || !orderId || !reportedBy) {
            return res.status(400).json({ success: false, message: "Missing required fields for failure logging." });
        }

        const effectiveCoreType = coreType || "PT_PRETEST";
        const effectiveReason = failureReason || "Marked as failed by tester";

        // Lookup transformer to get uniqueId and update stage
        const transformer = await TransformerModel.findById(transformerId);
        if (!transformer) {
            return res.status(404).json({ success: false, message: "Transformer not found." });
        }

        // Set transformer stage to pt_pretest_failed
        transformer.currentStage = 'pt_pretest_failed';
        await transformer.save();

        // Check duplicate: If failure already exists for same transformerId + coreType, update it.
        const existingFailure = await FailedTransformerModel.findOne({
            transformerId,
            coreType: effectiveCoreType
        });

        if (existingFailure) {
            existingFailure.status = "FAILED";
            existingFailure.stage = "PT_PRETEST_TESTING";
            existingFailure.failureReason = effectiveReason;
            existingFailure.failureParameters = failureParameters || {};
            existingFailure.reportedBy = reportedBy;
            existingFailure.jobNumber = jobNumber;
            existingFailure.transformerUniqueId = transformer.uniqueId;
            existingFailure.orderId = orderId;
            existingFailure.date = Date.now();
            
            // Clear treatment/resolution details since it is failing again
            existingFailure.treatedBy = undefined;
            existingFailure.treatedAt = undefined;
            existingFailure.resolutionRemarks = undefined;

            await existingFailure.save();
            
            return res.status(200).json({
                success: true,
                message: "Failed PT Transformer updated successfully",
                data: existingFailure
            });
        }

        const failedRecord = new FailedTransformerModel({
            transformerId,
            orderId,
            jobNumber,
            coreType: effectiveCoreType,
            failureParameters,
            failureReason: effectiveReason,
            reportedBy,
            transformerUniqueId: transformer.uniqueId,
            stage: "PT_PRETEST_TESTING",
            status: "FAILED"
        });

        await failedRecord.save();

        res.status(201).json({
            success: true,
            message: "Failed PT Transformer logged successfully",
            data: failedRecord
        });
    } catch (error) {
        console.error("Error saving failed PT transformer:", error);
        
        if (error.code === 11000) {
            return res.status(400).json({ success: false, message: "This core has already been marked as failed." });
        }
        res.status(500).json({ success: false, message: "Server error", error: error.message });
    }
};

// GET /all-transformers
// Fetch all transformers for PT Orders for the dashboard
exports.getAllTransformers = async (req, res) => {
    try {
        const ptOrders = await OrderModel.find({ transformerType: 'PT' }).select('_id quantity jobId clientName status assignedDate deadline ratio').lean();
        const orderIds = ptOrders.map(o => o._id);

        const transformers = await TransformerModel.find({ orderId: { $in: orderIds } })
            .populate({
                path: 'orderId',
                select: 'jobId clientName quantity ratio status assignedDate deadline transformerName accuracyClass coreDetails'
            })
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({ success: true, transformers });
    } catch (err) {
        console.error("Error fetching all pt transformers:", err);
        res.status(500).json({ success: false, message: "Server Error", error: err.message });
    }
};

// GET /reports
// Fetch all transformers that have PT test history
exports.getReports = async (req, res) => {
    try {
        const query = {
            'testHistory.pt_pretest_test': { $exists: true, $ne: {} },
            $or: [
                { 'testHistory.pt_pretest_test.approved': true },
                { 'testHistory.pt_pretest_test.approved': "true" }
            ]
        };

        const transformers = await TransformerModel.find(query)
            .populate({
                path: 'orderId',
                match: { transformerType: 'PT' },
                select: 'clientName quantity deadline ratio accuracyClass burden voltageRating jobId coreDetails coreConfigs'
            })
            .sort({ 'testHistory.pt_pretest_test.date': -1 })
            .lean();
            
        const validTransformers = transformers.filter(t => 
             t.orderId !== null &&
             t.testHistory && 
             t.testHistory.pt_pretest_test && 
             Object.keys(t.testHistory.pt_pretest_test).length > 0
        );

        const enrichedTransformers = validTransformers.map(t => {
            const obj = t;
            if (obj.orderId) {
                obj.jobId = obj.orderId.jobId;
                obj.clientName = obj.orderId.clientName;
                obj.accuracyClass = obj.orderId.accuracyClass;
            }
            return obj;
        });

        res.json(enrichedTransformers);
    } catch (error) {
        console.error("Error fetching PT reports:", error);
        res.status(500).json({ message: "Server Error", error: error.message });
    }
};

// GET /assigned-orders
exports.getAssignedOrders = async (req, res) => {
  try {
      const user = req.user;
      const testerName = user.name || user.fullName;

      const query = {
          "assignments.pt_pretest_tester": testerName,
          currentStage: { $in: ['pt_pretest', 'pt', 'final_print', 'dispatch', 'completed'] }
      };

      const transformers = await TransformerModel.find(query).populate('orderId').lean();

      const ordersMap = new Map();
      transformers.forEach(t => {
          if (t.orderId) {
              const oid = t.orderId._id.toString();
               if (!ordersMap.has(oid)) {
                  const order = { ...t.orderId, assignedUnitIds: [], activeUnitsCount: 0 };
                  ordersMap.set(oid, order);
              }
              const order = ordersMap.get(oid);
              if (!order.assignedUnitIds.includes(t.uniqueId)) {
                  order.assignedUnitIds.push(t.uniqueId);
              }
              const isApproved = t.testHistory?.pt_pretest_test?.approved === true || t.testHistory?.pt_pretest_test?.approved === "true";
              const isPretestStage = t.currentStage === 'pt_pretest' || t.currentStage === 'pt_pretest_failed';
              if (isPretestStage && !isApproved) {
                  order.activeUnitsCount++;
              }
          }
      });

      const orders = Array.from(ordersMap.values());
      res.json({ success: true, orders });
  } catch (error) {
      console.error("Error fetching PT assigned orders:", error);
      res.status(500).json({ success: false, error: error.message });
  }
};

// GET /:transformerId
// Fetch existing PT test data for a transformer
exports.getTransformerData = async (req, res) => {
    try {
        const { transformerId } = req.params;
        const transformer = await TransformerModel.findById(transformerId);
        
        if (!transformer) {
            return res.status(404).json({ success: false, message: "Transformer not found" });
        }

        res.status(200).json({
            success: true,
            data: transformer.testHistory?.pt_pretest_test || null
        });

    } catch (err) {
        console.error("Error fetching PT Test:", err);
        res.status(500).json({ success: false, error: err.message });
    }
};
