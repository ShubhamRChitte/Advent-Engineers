const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { TransformerModel } = require('../models/TransformerModel');
const { OrderModel } = require('../models/OrderModel');
const { MeteringCoreTestModel } = require('../models/MeteringCoreTestModel');
const { ProtectionCoreTestModel } = require('../models/ProtectionCoreTestModel');
const { isAuthenticated, isAdmin } = require('../middlewares/authMiddleware');
const { STAGES, canTestStage, stageReadiness, pendingStages } = require('../utils/stageApproval');

// GET /api/transformers/order/:orderId
// Returns all transformers for a specific order with their Core Test Readings attached
router.get('/order/:orderId', isAuthenticated, async (req, res) => {
    try {
        const { orderId } = req.params;
        const { MeteringCoreTestModel } = require('../models/MeteringCoreTestModel');
        const { ProtectionCoreTestModel } = require('../models/ProtectionCoreTestModel');
        
        const mongoose = require('mongoose');
        let queryOrderId = orderId;
        if (mongoose.Types.ObjectId.isValid(orderId)) {
            queryOrderId = new mongoose.Types.ObjectId(orderId);
        }

        // Fetch Order to get jobId for triple-match
        const order = await OrderModel.findOne({ 
            $or: [{ _id: queryOrderId }, { jobId: orderId }] 
        }).lean();
        const jobNo = order ? order.jobId : (orderId.startsWith('JOB-') ? orderId : null);

        const tripleQuery = {
            $or: [
                { orderId: queryOrderId },
                { orderId: orderId.toString() },
                ...(jobNo ? [{ jobId: jobNo }] : [])
            ]
        };

        // 1. Fetch Transformers
        const transformers = await TransformerModel.find(tripleQuery).populate('orderId').sort({ internalCoreNo: 1 }).lean();

        // 2. Fetch Core Test Data
        const meteringTests = await MeteringCoreTestModel.find(tripleQuery).lean();
        const protectionTests = await ProtectionCoreTestModel.find(tripleQuery).lean();

        // 3. Attach Readings to Transformers
        const transformersWithReadings = transformers.map(transformer => {
            // Find matching test data based on internalCoreNo matching uniqueId
            // Note: uniqueId format is typically TR-JOB-xxxx-yyy, internalCoreNo in tests might vary
            // We'll try exact match first, then check if uniqueId contains internalCoreNo

            let coreTestReadings = null;
            let testType = null;

            // Check Metering
            const meteringMatch = meteringTests.find(test =>
                Array.isArray(test.readings) && test.readings.some(r => r.internalCoreNo === transformer.uniqueId || transformer.uniqueId.includes(r.internalCoreNo))
            );

            if (meteringMatch) {
                // Extract the specific reading for this transformer
                const reading = meteringMatch.readings.find(r => r.internalCoreNo === transformer.uniqueId || transformer.uniqueId.includes(r.internalCoreNo));
                if (reading) {
                    coreTestReadings = {
                        type: 'Metering',
                        ...reading,
                        testLimits: meteringMatch.testLimits // Include limits for context
                    };
                    testType = 'Metering';
                }
            }

            // Check Protection (if not found in Metering)
            if (!coreTestReadings) {
                const protectionMatch = protectionTests.find(test =>
                    Array.isArray(test.readings) && test.readings.some(r => r.internalCoreNo === transformer.uniqueId || transformer.uniqueId.includes(r.internalCoreNo))
                );

                if (protectionMatch) {
                    const reading = protectionMatch.readings.find(r => r.internalCoreNo === transformer.uniqueId || transformer.uniqueId.includes(r.internalCoreNo));
                    if (reading) {
                        coreTestReadings = {
                            type: 'Protection',
                            ...reading,
                            testSpecification: protectionMatch.testSpecification // Include specs
                        };
                        testType = 'Protection';
                    }
                }
            }

            return {
                ...transformer,
                coreTestReadings,
                coreTestType: testType
            };
        });

        res.json(transformersWithReadings);
    } catch (error) {
        console.error("Error fetching transformers:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// PUT /api/transformers/:uniqueId/approve-stage
// Moves transformer to next stage and checks if the Tester's assignment is complete
router.put('/:uniqueId/approve-stage', isAuthenticated, async (req, res) => {
    try {
        const { uniqueId } = req.params;
        const { stage } = req.body || {};
        const user = req.user;
        const testerName = user.name || user.fullName;

        // 1. Find Transformer
        const transformer = await TransformerModel.findOne({ uniqueId });
        if (!transformer) {
            return res.status(404).json({ success: false, message: "Transformer not found" });
        }

        if (!STAGES[stage]) return res.status(400).json({ success: false, message: 'Invalid testing stage.' });
        if (!canTestStage(user, transformer, stage)) return res.status(403).json({ success: false, message: 'Only the assigned testing engineer or admin can approve this stage.' });
        const parentOrder = await OrderModel.findById(transformer.orderId);
        if (!parentOrder) return res.status(404).json({ success: false, message: 'Order not found.' });
        const nextStage = req.body.nextStage === 'admin_review' ? 'admin_review' :
            (stage === 'primary' && parentOrder.assignments.some(a => a.stage === 'heating') && !transformer.isHeatingApproved ? 'heating' : STAGES[stage].next);
        // Accept the legacy primary -> final button, but never bypass required heating.
        if (req.body.nextStage && req.body.nextStage !== nextStage && !(stage === 'primary' && req.body.nextStage === 'final' && nextStage === 'heating')) {
            return res.status(409).json({ success: false, message: 'Invalid stage transition.' });
        }
        if (nextStage === 'admin_review') {
            const pending = await require('../schema/StrictApprovalSchema').exists({ unitId: uniqueId, testType: STAGES[stage].label, status: 'Pending' });
            if (!pending) return res.status(409).json({ success: false, message: 'Request strict approval first.' });
            if (transformer.currentStage === 'admin_review') return res.json({ success: true });
        }
        if (transformer.currentStage !== stage) return res.status(409).json({ success: false, message: 'Transformer is no longer in this stage. Refresh the order.' });
        if (nextStage !== 'admin_review') {
            const reason = await stageReadiness(transformer, parentOrder, stage);
            if (reason) return res.status(409).json({ success: false, message: reason });
        }

        // 2. Update Transformer Stage & Timestamp
        transformer.currentStage = nextStage; // e.g., 'primary'

        if (!transformer.testHistory) {
            transformer.testHistory = {};
        }

        // Update History Timestamp for the completed stage
        if (stage === 'secondary') {
            if (!transformer.testHistory.secondary_test) {
                transformer.testHistory.secondary_test = {};
            }
            transformer.testHistory.secondary_test.status = nextStage === 'admin_review' ? 'Failed' : 'Completed';
            transformer.testHistory.secondary_test.timestamp = new Date();
            transformer.testHistory.secondary_test.tester = testerName;
            
            // --- TIMER COMPLETION LOGIC ---
            const stageData = transformer.testHistory.secondary_test;
            if (stageData.timerStatus === "In Progress" && stageData.startTime) {
                const elapsedMs = Date.now() - new Date(stageData.startTime).getTime();
                stageData.accumulatedTimeMs = (stageData.accumulatedTimeMs || 0) + elapsedMs;
            }
            stageData.timerStatus = "Completed";
            stageData.startTime = null;
            // ------------------------------
            
            if (nextStage === 'primary') {
                transformer.testHistory.primary_test = {
                    metering_results: [],
                    ps_results: [],
                    protection_results: [],
                    tester: null,
                    status: 'Pending',
                    timestamp: null
                };
                
                // Clear final_test as well to ensure a fresh start for primary and above
                transformer.testHistory.final_test = {
                    metering_results: [],
                    ps_results: [],
                    protection_results: [],
                    status: 'Pending',
                    tester: null,
                    timestamp: null
                };
                transformer.markModified('testHistory');
            }
        } else if (stage === 'primary') {
            if (!transformer.testHistory.primary_test) {
                transformer.testHistory.primary_test = {};
            }
            transformer.testHistory.primary_test.status = nextStage === 'admin_review' ? 'Failed' : 'Completed';
            transformer.testHistory.primary_test.timestamp = new Date();
            transformer.testHistory.primary_test.tester = testerName;
        } else if (stage === 'final') {
            if (!transformer.testHistory.final_test) {
                transformer.testHistory.final_test = {};
            }
            transformer.testHistory.final_test.status = nextStage === 'admin_review' ? 'Failed' : 'Completed';
            transformer.testHistory.final_test.timestamp = new Date();
            transformer.testHistory.final_test.tester = testerName;
        }

        transformer.markModified('testHistory');
        const saved = await TransformerModel.updateOne({ _id: transformer._id, currentStage: stage, updatedAt: transformer.updatedAt }, {
            $set: { currentStage: nextStage, testHistory: transformer.toObject().testHistory }
        }, { runValidators: true });
        if (!saved.modifiedCount) return res.status(409).json({ success: false, message: 'The transformer changed during approval. Refresh and try again.' });

        // Mark failed transformer records as RESOLVED since this stage has been approved
        try {
            const { FailedTransformerModel } = require('../models/FailedTransformerModel');
            if (nextStage !== 'admin_review') await FailedTransformerModel.updateMany(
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

        // 3. Check Order Assignment Completion
        // We need to check if ALL units assigned to this tester for this stage are now completed.

        // FIX: Handle potential string orderId (CastError)
        let order = null;
        const mongoose = require('mongoose');

        if (mongoose.Types.ObjectId.isValid(transformer.orderId)) {
            order = await OrderModel.findById(transformer.orderId);
        }

        if (!order) {
            // Fallback: If orderId is a string (e.g. "JOB-2026-...") or findById failed
            // Try to find by jobId
            order = await OrderModel.findOne({ jobId: transformer.orderId });
        }

        if (order) {
            if (order.assignments) {
                // Find the specific assignment entry for this tester and stage
                const assignment = order.assignments.find(a =>
                    (a.testerName === testerName || a.testerName === user.fullName) &&
                    a.stage === stage
                );

                if (assignment && assignment.unitRange) {
                    // Verify if ALL transformers in this range are now done
                    const { from, to } = assignment.unitRange;
                    const jobId = order.jobId;

                    const idsInRange = [];
                    for (let i = from; i <= to; i++) {
                        idsInRange.push(`TR-${jobId}-${String(i).padStart(3, '0')}`);
                    }

                    const pendingCountInRange = await TransformerModel.countDocuments({
                        uniqueId: { $in: idsInRange },
                        currentStage: stage
                    });

                    if (pendingCountInRange === 0) {
                        assignment.status = "Completed";
                        console.log(`Assignment for ${testerName} on ${jobId} (${stage}) marked as Completed.`);
                    }
                }
            }

            // 3. Send Notification to Next Stage (As soon as the FIRST unit arrives)
            if (nextStage !== 'admin_review' && nextStage !== 'shipped') {
                const { NotificationModel } = require('../models/NotificationModel');
                const existingNotification = await NotificationModel.findOne({
                    orderId: order._id,
                    recipientRole: nextStage,
                    type: 'ASSIGNMENT'
                });

                if (!existingNotification) {
                    const { notifyNextStage } = require('../services/notificationService');
                    // We call notifyNextStage which will handle creating notifications for assigned testers
                    // But we'll override the message style in the service or just call it here manually
                    // To follow the user's request for "only order information"
                    const nextStageAssignments = Array.isArray(order.assignments) 
                        ? order.assignments.filter(a => a.stage === nextStage)
                        : [];
                    for (const assignment of nextStageAssignments) {
                        await NotificationModel.create({
                            recipientName: assignment.testerName,
                            recipientRole: nextStage,
                            message: `New testing task assigned: Job ${order.jobId} (${order.clientName || 'Active Order'})`,
                            type: 'ASSIGNMENT',
                            orderId: order._id,
                            jobId: order.jobId
                        });
                    }
                    console.log(`[NOTIFICATION] First unit reached ${nextStage}. Assignment notification sent for ${order.jobId}.`);
                }
            }

            // Always ensure order.currentStage is updated to nextStage if unit reached nextStage
            // The order advances only when every unit has completed the current stage.

            // 4. GLOBAL ORDER STAGE TRANSITION (If ALL units are done)
            const tripleQuery = {
                $or: [
                    { orderId: order._id },
                    { orderId: order._id.toString() },
                    { jobId: order.jobId }
                ],
                currentStage: { $in: pendingStages(stage) }
            };
            const pendingTotalCount = await TransformerModel.countDocuments(tripleQuery);

            if (pendingTotalCount === 0 && nextStage !== 'admin_review') {
                // Also check if any unit is in admin_review. If so, order must wait for transition.
                const adminReviewCount = await TransformerModel.countDocuments({
                    $or: [
                        { orderId: order._id },
                        { orderId: order._id.toString() },
                        { jobId: order.jobId }
                    ],
                    currentStage: 'admin_review'
                });

                if (adminReviewCount === 0) {
                    console.log(`Order ${order.jobId} transitioning from ${stage} to ${nextStage}`);

                    // Also update completionStages flags
                    if (order.completionStages) {
                        if (stage === 'core') order.completionStages.core = true;
                        if (stage === 'secondary') order.completionStages.secondary = true;
                        if (stage === 'primary') order.completionStages.primary = true;
                        if (stage === 'heating') order.completionStages.heating = true;
                        if (stage === 'final') order.completionStages.final = true;
                    }

                    const { clearNotifications, handleOrderCompletion } = require('../services/notificationService');
                    
                    // Clear notifications for the current stage/order
                    await clearNotifications(order._id, stage);

                    if (stage === 'final') {
                        const oldStatus = order.status;
                        order.currentStage = 'completed';
                        order.status = 'COMPLETED'; // Normalize to Uppercase
                        
                        // Trigger completion notification with old status for transition check
                        await handleOrderCompletion(order, oldStatus);
                    } else {
                        order.currentStage = nextStage;
                        // Notification already sent above when the first unit arrived
                    }
                }
            }

            await order.save();
            await require('../utils/secondaryCompletion').reconcileSecondary(order._id);
        }

        res.json({ success: true, message: "Transformer approved and stage updated." });

    } catch (error) {
        console.error("Error approving stage:", error);
        try {
            const fs = require('fs');
            const path = require('path');
            fs.writeFileSync(path.join(__dirname, '../error_log.txt'), `--- ERROR IN transformerRoutes.js ---\n${error.stack || error.message}`);
        } catch (fsErr) {
            console.error("Failed to write local error log:", fsErr);
        }
        res.status(500).json({ success: false, error: error.message });
    }
});

// GET /api/transformers/admin-review
// Fetch all transformers currently pending admin review
router.get('/admin-review', isAdmin, async (req, res) => {
    try {
        const transformers = await TransformerModel.find({ currentStage: 'admin_review' })
            .sort({ updatedAt: -1 })
            .limit(200)
            .populate('orderId')
            .lean();
        res.json({ success: true, data: transformers });
    } catch (error) {
        console.error("Error fetching admin review transformers:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// PUT /api/transformers/:uniqueId/approve-retest
// Allows Admin to approve a retest for a transformer locked in 'admin_review'
router.put('/:uniqueId/approve-retest', isAdmin, async (req, res) => {
    try {
        const { uniqueId } = req.params;
        const { newTester } = req.body; // Optional: If admin wants to reassign

        // 1. Find Transformer
        const transformer = await TransformerModel.findOne({ uniqueId });
        if (!transformer) {
            return res.status(404).json({ success: false, message: "Transformer not found" });
        }

        if (transformer.currentStage !== 'admin_review' || !transformer.adminReviewDetails) {
            return res.status(400).json({ success: false, message: "Transformer is not pending admin review." });
        }

        const targetStage = transformer.adminReviewDetails.returnTargetStage || "primary";

        // 2. Reassign if requested (Updates the specific transformer's assignment for that stage)
        if (newTester) {
            transformer.assignments = transformer.assignments || {};
            transformer.assignments[`${targetStage}_tester`] = newTester;
        }

        // 3. Update Stage back to the target testing stage
        transformer.currentStage = targetStage;

        // 3.5 Clear history for the target stage so it's tested fresh
        if (targetStage === 'primary') {
            transformer.testHistory.primary_test = {
                metering_results: [],
                ps_results: [],
                protection_results: [],
                tester: null,
                status: 'Pending',
                timestamp: null
            };
            transformer.testHistory.final_test = {
                metering_results: [],
                ps_results: [],
                protection_results: [],
                status: 'Pending',
                tester: null,
                timestamp: null
            };
            transformer.markModified('testHistory');
        } else if (targetStage === 'final') {
            transformer.testHistory.final_test = {
                metering_results: [],
                ps_results: [],
                protection_results: [],
                status: 'Pending',
                tester: null,
                timestamp: null
            };
            transformer.markModified('testHistory');
        }

        // 4. Clear Review Details
        transformer.adminReviewDetails = undefined;

        await transformer.save();

        // 5. Update the FailedCore record to show 'APPROVED' for audit trail
        const { FailedCoreModel } = require('../models/FailedCoreModel'); // Ensure this is imported
        await FailedCoreModel.updateMany(
            {
                internalCoreNo: uniqueId,
                // We only want to approve the most recent failure that caused this lock
                adminApprovalStatus: { $in: ["PENDING", "NOT_REQUIRED"] }
            },
            {
                $set: {
                    adminApprovalStatus: "APPROVED",
                    retestStatus: "PENDING" // Now waiting for the retest
                }
            }
        );

        res.json({
            success: true,
            message: `Retest approved. Transformer moved to ${targetStage} stage.`,
            stage: targetStage
        });

    } catch (error) {
        console.error("Error approving retest:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /api/transformers/:uniqueId/update-timer
// Handles start, pause, complete actions for a transformer's test stage timer
router.post('/:uniqueId/update-timer', isAuthenticated, async (req, res) => {
    try {
        const { uniqueId } = req.params;
        const { action, stage } = req.body; // stage: 'secondary_test', 'primary_test', etc.

        if (!action || !stage) {
            return res.status(400).json({ success: false, message: "action and stage are required" });
        }

        const transformer = await TransformerModel.findOne({ uniqueId });
        if (!transformer) {
            return res.status(404).json({ success: false, message: "Transformer not found" });
        }

        if (!transformer.testHistory) {
            transformer.testHistory = {};
        }
        if (!transformer.testHistory[stage]) {
            transformer.testHistory[stage] = {};
        }
        const stageData = transformer.testHistory[stage];

        if (action === 'start') {
            // Allocate time if not already set
            if (!stageData.allocatedMinutes) {
                const order = await OrderModel.findById(transformer.orderId);
                const noOfCores = order?.noOfCores || 1;

                if (stage === 'primary_test') {
                    const { SettingsModel } = require('../models/SettingsModel');
                    let timeSetting;
                    
                    if (noOfCores === 1) {
                        timeSetting = await SettingsModel.findOne({ key: 'ct_after_primary_single_minutes' });
                        if (!timeSetting) {
                            timeSetting = await SettingsModel.create({ key: 'ct_after_primary_single_minutes', value: 5 });
                        }
                    } else {
                        timeSetting = await SettingsModel.findOne({ key: 'ct_after_primary_multi_minutes' });
                        if (!timeSetting) {
                            timeSetting = await SettingsModel.create({ key: 'ct_after_primary_multi_minutes', value: 20 });
                        }
                    }
                    stageData.allocatedMinutes = parseInt(timeSetting.value, 10);
                } else if (stage === 'secondary_test') {
                    const { SettingsModel } = require('../models/SettingsModel');
                    let timeSetting = await SettingsModel.findOne({ key: 'ct_secondary_minutes' });
                    if (!timeSetting) {
                        timeSetting = await SettingsModel.create({ key: 'ct_secondary_minutes', value: 5 });
                    }
                    stageData.allocatedMinutes = noOfCores * parseInt(timeSetting.value, 10);
                } else if (stage === 'final_test') {
                    const { SettingsModel } = require('../models/SettingsModel');
                    let timeSetting = await SettingsModel.findOne({ key: 'ct_final_minutes' });
                    if (!timeSetting) {
                        timeSetting = await SettingsModel.create({ key: 'ct_final_minutes', value: 22 });
                    }
                    stageData.allocatedMinutes = parseInt(timeSetting.value, 10);
                } else {
                    // Other stages fallback
                    stageData.allocatedMinutes = noOfCores * 5;
                }
            }
            
            // Only start if not already running
            if (stageData.timerStatus !== "In Progress") {
                stageData.startTime = new Date();
                stageData.timerStatus = "In Progress";
            }
        } else if (action === 'pause') {
            if (stageData.timerStatus === "In Progress" && stageData.startTime) {
                const elapsedMs = Date.now() - new Date(stageData.startTime).getTime();
                stageData.accumulatedTimeMs = (stageData.accumulatedTimeMs || 0) + elapsedMs;
                stageData.timerStatus = "Paused";
                stageData.startTime = null; // Reset start time
            }
        } else if (action === 'complete') {
            if (stageData.timerStatus === "In Progress" && stageData.startTime) {
                const elapsedMs = Date.now() - new Date(stageData.startTime).getTime();
                stageData.accumulatedTimeMs = (stageData.accumulatedTimeMs || 0) + elapsedMs;
            }
            stageData.timerStatus = "Completed";
            stageData.startTime = null;
        } else {
            return res.status(400).json({ success: false, message: "Invalid action" });
        }

        // Inform Mongoose that the nested object changed
        transformer.markModified(`testHistory.${stage}`);
        await transformer.save();

        res.json({ success: true, message: `Timer updated to ${action}`, data: stageData });

    } catch (error) {
        console.error("Error updating transformer timer:", error);
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
