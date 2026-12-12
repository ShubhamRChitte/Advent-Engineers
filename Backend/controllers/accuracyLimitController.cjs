const AccuracyLimit = require('../models/AccuracyLimit.cjs');

// GET all limits
exports.getAllLimits = async (req, res) => {
    try {
        const limits = await AccuracyLimit.find();
        res.json(limits);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// GET limits by core type
exports.getLimitsByCoreType = async (req, res) => {
    try {
        const { coreType } = req.params;
        const { transformerType } = req.query;

        let query = { coreType };
        if (transformerType) {
            query.transformerType = transformerType;
        }

        const limits = await AccuracyLimit.find(query);
        res.json(limits);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// POST create or update limit (UPSERT)
exports.upsertLimit = async (req, res) => {
    try {
        const { transformerType, coreType, accuracyClass, protectionClass, limits, maxCurrentError, maxPhaseError, maxCompositeError, psRatioErrorLimit, psExcitationMultiplier } = req.body;

        const nonnegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
        const validClass = value => typeof value === 'string' && /^[a-z0-9.]+$/i.test(value);
        const valid = ['CT', 'PT'].includes(transformerType || 'CT') && (
            coreType === 'metering' ? validClass(accuracyClass) && Array.isArray(limits) && limits.length > 0 &&
                new Set(limits.map(l => l.load)).size === limits.length && limits.every(l => /^\d+(\.\d+)?%$/.test(l.load) && nonnegative(l.ratioLimit) && (l.phaseLimit === null || nonnegative(l.phaseLimit))) :
            coreType === 'protection' ? validClass(protectionClass) && nonnegative(maxCurrentError) && nonnegative(maxCompositeError) && (maxPhaseError === null || nonnegative(maxPhaseError)) :
            coreType === 'ps' && nonnegative(psRatioErrorLimit) && nonnegative(psExcitationMultiplier) && psExcitationMultiplier > 0
        );
        if (!valid) return res.status(400).json({ message: 'Provide a valid class and finite, non-negative accuracy limits.' });

        let query = { coreType, transformerType: transformerType || 'CT' };
        if (coreType === 'metering') {
            query.accuracyClass = accuracyClass;
        } else if (coreType === 'protection') {
            query.protectionClass = protectionClass;
        }
        // ps only has one type so query is just { coreType: 'ps' }

        let updateData = { coreType, transformerType: transformerType || 'CT', updatedBy: req.user._id };

        if (coreType === 'metering') {
            updateData.accuracyClass = accuracyClass;
            updateData.limits = limits;
        } else if (coreType === 'protection') {
            updateData.protectionClass = protectionClass;
            updateData.maxCurrentError = maxCurrentError;
            updateData.maxPhaseError = maxPhaseError;
            updateData.maxCompositeError = maxCompositeError;
        } else if (coreType === 'ps') {
            updateData.psRatioErrorLimit = psRatioErrorLimit;
            updateData.psExcitationMultiplier = psExcitationMultiplier;
        }

        const limit = await AccuracyLimit.findOneAndUpdate(
            query,
            updateData,
            { returnDocument: 'after', upsert: true, runValidators: true }
        );

        res.status(200).json(limit);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

// DELETE limit
exports.deleteLimit = async (req, res) => {
    try {
        const { id } = req.params;
        await AccuracyLimit.findByIdAndDelete(id);
        res.json({ message: 'Limit deleted successfully' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};
