const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { FailedCoreModel } = require('../models/FailedCoreModel');
const { escapeRegExp } = require('../utils/regexHelper');
const { OrderModel } = require('../models/OrderModel');
const { isAuthenticated } = require('../middlewares/authMiddleware');

const failedCoreService = require('../services/failedCoreService');
const AppError = require('../utils/AppError');
const {ACTIVE_CORE} = require('../utils/failureQueues');

// POST /api/failed-cores
// Transaction-safe creation of failure record via Service
router.post('/', isAuthenticated, async (req, res, next) => {
    try {
        const {
            orderId,
            internalCoreNo,
            failureReason,
            failureStage,
            dynamicValues
        } = req.body;

        console.log("[DEBUG] Failed Core Request Body:", req.body);

        // 1. Basic Input Validation
        if (!orderId || !internalCoreNo || !failureReason) {
            console.log("[DEBUG] Validation Failed. orderId:", orderId, " core:", internalCoreNo, " reason:", failureReason);
            return next(new AppError("Missing required fields: orderId, internalCoreNo, failureReason", 400, "VALIDATION_ERROR"));
        }

        // 2. Delegate to Service
        const failedCore = await failedCoreService.recordFailure(
            orderId,
            internalCoreNo,
            { failureReason, failureStage, dynamicValues }
        );

        res.status(201).json({
            success: true,
            message: "Failed core recorded successfully",
            data: failedCore
        });

    } catch (error) {
        // Pass to Global Error Handler (or handle specific service errors)
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                error: error.errorCode,
                message: error.message
            });
        }
        console.error("Failed Core Route Error:", error);
        res.status(500).json({ success: false, message: "Internal Server Error during failure recording." });
    }
});

// PUT /api/failed-cores/:id/return
// Marks a failed core as returned to vendor
router.put('/:id/return', isAuthenticated, async (req, res, next) => {
    try {
        const failedCoreId = req.params.id;
        const returnedBy = req.user.name || req.user.fullName || "User"; // Assuming auth sets req.user

        const updatedCore = await failedCoreService.returnToVendor(failedCoreId, returnedBy);

        res.status(200).json({
            success: true,
            message: "Core marked as returned to vendor",
            data: updatedCore
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                error: error.errorCode,
                message: error.message
            });
        }
        console.error("Return to Vendor Error:", error);
        res.status(500).json({ success: false, message: "Internal Server Error during core return." });
    }
});

// POST /api/failed-cores/bulk-return
// Marks multiple failed cores as returned to vendor
router.post('/bulk-return', isAuthenticated, async (req, res, next) => {
    try {
        const { coreIds } = req.body;
        if (!Array.isArray(coreIds) || coreIds.length === 0) {
            return res.status(400).json({ success: false, message: "No core IDs provided." });
        }

        const returnedBy = req.user.name || req.user.fullName || "User";

        const results = [];
        const errors = [];

        for (const id of coreIds) {
            try {
                const updatedCore = await failedCoreService.returnToVendor(id, returnedBy);
                results.push(updatedCore);
            } catch (err) {
                errors.push({ id, error: err.message });
            }
        }

        res.status(200).json({
            success: true,
            message: `Successfully returned ${results.length} cores.`,
            data: results,
            errors: errors.length > 0 ? errors : undefined
        });
    } catch (error) {
        console.error("Bulk Return to Vendor Error:", error);
        res.status(500).json({ success: false, message: "Internal Server Error during bulk core return." });
    }
});

// PUT /api/failed-cores/:id/undo-return
// Undoes the return of a failed core
router.put('/:id/undo-return', isAuthenticated, async (req, res, next) => {
    try {
        const failedCoreId = req.params.id;
        const updatedCore = await failedCoreService.undoReturnToVendor(failedCoreId);

        res.status(200).json({
            success: true,
            message: "Core return undone successfully",
            data: updatedCore
        });
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.statusCode).json({
                success: false,
                error: error.errorCode,
                message: error.message
            });
        }
        console.error("Undo Return Error:", error);
        res.status(500).json({ success: false, message: "Internal Server Error during core return undo." });
    }
});

// PUT /api/failed-cores/:id/reuse
// Marks a failed core as REUSED and adds it to Ready Stock for individual core testing
router.put('/:id/reuse', isAuthenticated, async (req, res) => {
    try {
        const failedCoreId = req.params.id;
        const failedCore = await FailedCoreModel.findById(failedCoreId);

        if (!failedCore) {
            return res.status(404).json({ success: false, message: "Failed core record not found" });
        }

        // 1. Update FailedCore status
        failedCore.status = "REUSED";
        await failedCore.save();

        // 2. Add or update ReadyTransformer record for ready stock individual testing
        const ReadyTransformerModel = require('../models/ReadyTransformerModel');
        let coreTypeFormatted = 'Metering';
        const typeUpper = (failedCore.coreType || '').toUpperCase();
        if (typeUpper.includes('PS')) coreTypeFormatted = 'PS';
        else if (typeUpper.includes('PROTECT')) coreTypeFormatted = 'Protection';

        let readyCore = await ReadyTransformerModel.findOne({ coreId: failedCore.internalCoreNo });
        const initialVendor = failedCore.vendorName || failedCore.coreVendorNo || failedCore.vendorCoreNo || '';
        const initialVendorCoreNo = failedCore.vendorCoreNo || failedCore.coreVendorNo || '';

        if (readyCore) {
            readyCore.status = 'pending_test';
            readyCore.historyClearedAt = null;
            readyCore.createdFrom = 'REUSE';
            readyCore.linkedOrderId = null;
            readyCore.reservedBy = null;
            readyCore.usedInReplacementOf = null;
            readyCore.initialVendorName = initialVendor;
            readyCore.vendorCoreNo = initialVendorCoreNo;
            readyCore.testResults = {};
            await readyCore.save();
        } else {
            readyCore = new ReadyTransformerModel({
                coreId: failedCore.internalCoreNo,
                batchId: failedCore.jobId ? `REUSE-${failedCore.jobId}` : `REUSE-${Date.now()}`,
                coreType: coreTypeFormatted,
                createdFrom: 'REUSE',
                status: 'pending_test',
                initialVendorName: initialVendor,
                vendorCoreNo: initialVendorCoreNo,
                specifications: {
                    ratio: 'N/A',
                    class: '0.5',
                    turns: 'N/A'
                },
                testResults: {}
            });
            await readyCore.save();
        }

        if (global.io) {
            global.io.emit("readyStockUpdated");
            global.io.emit("failedCoreLogged");
        }

        res.status(200).json({
            success: true,
            message: "Core marked for reuse and added to Ready Stock for individual testing.",
            data: { failedCore, readyCore }
        });
    } catch (error) {
        console.error("Error reusing failed core:", error);
        res.status(500).json({ success: false, message: "Server error during core reuse." });
    }
});

// GET /api/failed-cores
// Fetch failed cores with advanced filtering and pagination
router.get('/', isAuthenticated, async (req, res) => {
    try {
        console.log(`[DEBUG] Fetching failed cores. Query:`, req.query);
        
        const {
            page = 1,
            limit = 50,
            search,
            orderId,
            vendorId,
            coreType,
            failureStage,
            status,
            startDate,
            endDate
        } = req.query;

        const query = {$and: [ACTIVE_CORE]};

        // 1. Exact Filters
        if (orderId && orderId !== 'undefined' && orderId !== 'null') query.orderId = orderId;
        if (vendorId && vendorId !== 'undefined') query.vendorId = vendorId;
        if (coreType && coreType !== 'undefined') query.coreType = coreType;
        if (failureStage && failureStage !== 'undefined') query.failureStage = failureStage;
        if (status && status !== 'undefined') query.status = status;

        // 2. Search (Multi-field)
        if (search && search.trim() !== "") {
            const searchRegex = new RegExp(escapeRegExp(search.trim()), 'i');
            query.$or = [
                { internalCoreNo: searchRegex },
                { vendorCoreNo: searchRegex },
                { clientName: searchRegex },
                { orderNumber: searchRegex },
                { vendorName: searchRegex },
                { jobId: searchRegex }
            ];
        }

        // 3. Date Range
        if (startDate || endDate) {
            query.failedAt = {};
            if (startDate && startDate !== 'null') query.failedAt.$gte = new Date(startDate);
            if (endDate && endDate !== 'null') query.failedAt.$lte = new Date(endDate);
            
            // Cleanup empty ranges
            if (Object.keys(query.failedAt).length === 0) delete query.failedAt;
        }

        // 4. Pagination Validation (Prevents 500 errors from NaN/Negative values)
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.max(1, Math.min(2000, parseInt(limit) || 50));
        const skip = (pageNum - 1) * limitNum;

        // 5. Execute Query
        const [data, total] = await Promise.all([
            FailedCoreModel.find(query)
                .sort({ failedAt: -1, createdAt: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean(),
            FailedCoreModel.countDocuments(query)
        ]);

        res.status(200).json({
            success: true,
            count: data.length,
            total,
            data,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                pages: Math.ceil(total / limitNum)
            }
        });

    } catch (error) {
        console.error("Critical: Failed Cores Fetch API Error:", {
            message: error.message,
            stack: error.stack,
            query: req.query
        });
        res.status(500).json({ 
            success: false, 
            message: "Internal server error while fetching failed cores summary.",
            debug: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// GET /api/failed-cores/order/:orderId
// Fetch all failed core records for a specific order
router.get('/order/:orderId', isAuthenticated, async (req, res) => {
    try {
        const { orderId } = req.params;
        if (!orderId || orderId === 'undefined' || orderId === 'null') {
            return res.status(400).json({ success: false, message: "Valid Order ID required" });
        }

        const failedCores = await FailedCoreModel.find({orderId, ...ACTIVE_CORE}).lean();
        res.status(200).json({
            success: true,
            count: failedCores.length,
            data: failedCores
        });
    } catch (error) {
        console.error("Error fetching failed cores for order:", error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /api/failed-cores/count
// Quick count for badges (e.g., Navbar)
router.get('/count', isAuthenticated, async (req, res) => {
    try {
        const count = await FailedCoreModel.countDocuments(ACTIVE_CORE);
        res.json({ success: true, count });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
