const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { ReturnFormModel } = require('../models/ReturnFormModel');
const { FailedCoreModel } = require('../models/FailedCoreModel');
const { isAuthenticated } = require('../middlewares/authMiddleware');
const { escapeRegExp } = require('../utils/regexHelper');

// POST /api/return-forms
// Create a new return form and update failed core statuses
router.post('/', isAuthenticated, async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
        const { vendorName, vendorId, returnDate, cores, remarks } = req.body;

        // 1. Generate unique return number atomically (seeding from existing count if counter is new)
        const { CounterModel } = require('../models/CounterModel');
        const year = new Date().getFullYear();
        const counterId = `return_form_${year}`;
        const existingCounter = await CounterModel.findOne({ id: counterId }).session(session);
        if (!existingCounter) {
            const existingCount = await ReturnFormModel.countDocuments().session(session);
            await CounterModel.findOneAndUpdate(
                { id: counterId },
                { $setOnInsert: { id: counterId, seq: existingCount } },
                { upsert: true, session }
            );
        }
        const seqDoc = await CounterModel.findOneAndUpdate(
            { id: counterId },
            { $inc: { seq: 1 } },
            { new: true, session }
        );
        const returnNumber = `RF-${year}-${String(seqDoc.seq).padStart(4, '0')}`;

        // 2. Create Return Form
        const returnForm = new ReturnFormModel({
            returnNumber,
            vendorName,
            vendorId: vendorId || null,
            returnDate: returnDate || new Date(),
            cores,
            remarks,
            createdBy: req.user.name || req.user.fullName || "System"
        });

        await returnForm.save({ session });

        // 3. Update all linked FailedCores & original test records
        const coreIds = cores.map(c => c.failedCoreId).filter(Boolean);
        await FailedCoreModel.updateMany(
            { _id: { $in: coreIds } },
            {
                $set: {
                    status: 'RETURNED',
                    returnStatus: 'RETURNED',
                    returnedDate: returnDate || new Date(),
                    returnFormId: returnForm._id,
                    returnedBy: req.user.name || req.user.fullName || "System"
                }
            },
            { session }
        );

        const { MeteringCoreTestModel } = require('../models/MeteringCoreTestModel');
        const { ProtectionCoreTestModel } = require('../models/ProtectionCoreTestModel');
        const updatedFailedCores = await FailedCoreModel.find({ _id: { $in: coreIds } }).session(session).lean();
        for (const fc of updatedFailedCores) {
            if (!fc.orderId || !fc.internalCoreNo) continue;
            const Model = fc.coreType === 'METERING' ? MeteringCoreTestModel : ProtectionCoreTestModel;
            await Model.updateOne(
                { orderId: fc.orderId, "readings.internalCoreNo": fc.internalCoreNo },
                { $set: { "readings.$.status": "RETURNED" } },
                { session }
            );
        }

        await session.commitTransaction();
        session.endSession();

        res.status(201).json({
            success: true,
            message: "Return form generated and cores updated",
            data: returnForm
        });

    } catch (error) {
        await session.abortTransaction();
        session.endSession();
        console.error("Return Form Logic Error:", error);
        res.status(400).json({ success: false, message: error.message });
    }
});

// GET /api/return-forms
router.get('/', isAuthenticated, async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 0;
        const skip = parseInt(req.query.skip) || 0;
        const search = req.query.search || '';

        let query = {};
        if (search) {
            const searchRegex = new RegExp(escapeRegExp(search), 'i');
            query.$or = [
                { returnNumber: searchRegex },
                { vendorName: searchRegex }
            ];
        }

        if (req.query.paginated === 'true') {
            const data = await ReturnFormModel.find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean();
            
            const totalCount = await ReturnFormModel.countDocuments(query);
            res.json({ success: true, data, totalCount });
        } else {
            const data = await ReturnFormModel.find().sort({ createdAt: -1 }).limit(1000).lean();
            res.json({ success: true, data });
        }
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;
