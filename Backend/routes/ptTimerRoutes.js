const express = require('express');
const router = express.Router();
const { PTTimerModel } = require('../models/PTTimerModel');
const { TransformerModel } = require('../models/TransformerModel');
const { SettingsModel } = require('../models/SettingsModel');
const { isAuthenticated } = require('../middlewares/authMiddleware');

// Default time limits (minutes) used if no SettingsModel entry exists
const DEFAULT_LIMITS = {
  pt_pretest: 7,
  pt:         30
};

const SETTINGS_KEYS = {
  pt_pretest: 'pt_pretest_minutes',
  pt:         'pt_final_minutes'
};

// Helper: get expected minutes for a stage from DB settings
async function getExpectedMinutes(stage) {
  const key = SETTINGS_KEYS[stage];
  if (!key) return DEFAULT_LIMITS[stage] || 7;

  // Use findOneAndUpdate with $setOnInsert so:
  //  - If key doesn't exist → create it with the current DEFAULT_LIMITS value
  //  - If key exists (even with old value) → return it unchanged (admin controls it)
  const setting = await SettingsModel.findOneAndUpdate(
    { key },
    { $setOnInsert: { key, value: DEFAULT_LIMITS[stage] } },
    { new: true, upsert: true }
  );
  return parseInt(setting.value, 10) || DEFAULT_LIMITS[stage];
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pt-timer/start
// Called when a tester opens a transformer for PT testing.
// RESUMES an existing "In Progress" record if one exists (preserves original startTime).
// Only creates a new record if no active record is found.
// ─────────────────────────────────────────────────────────────────────────────
router.post('/start', isAuthenticated, async (req, res) => {
  try {
    const { transformerId, orderId, jobId, stage } = req.body;

    if (!transformerId || !orderId || !stage) {
      return res.status(400).json({ success: false, message: 'transformerId, orderId, and stage are required.' });
    }

    if (!['pt_pretest', 'pt'].includes(stage)) {
      return res.status(400).json({ success: false, message: 'stage must be pt_pretest or pt.' });
    }

    // Check for an existing active record — RESUME it
    const existing = await PTTimerModel.findOne({ transformerId, stage, status: 'In Progress' });
    if (existing) {
      if (stage === 'pt_pretest') {
        if (!existing.lastResumedAt) {
          existing.lastResumedAt = existing.startTime || new Date();
          await existing.save();
        }
        return res.status(200).json({
          success: true,
          resumed: true,
          data: {
            recordId:          existing._id,
            startTime:         existing.startTime,
            lastResumedAt:     existing.lastResumedAt,
            accumulatedTimeMs: existing.accumulatedTimeMs || 0,
            expectedMinutes:   existing.expectedMinutes
          }
        });
      }
      // Return the original startTime so the frontend countdown continues from where it was
      return res.status(200).json({
        success: true,
        resumed: true,
        data: {
          recordId:        existing._id,
          startTime:       existing.startTime,
          expectedMinutes: existing.expectedMinutes
        }
      });
    }

    // For PT Pretesting only: resume a paused timer (or a legacy saved-but-unapproved completed record)
    if (stage === 'pt_pretest') {
      let reusable = await PTTimerModel.findOne({ transformerId, stage, status: 'Paused' }).sort({ createdAt: -1 });
      if (!reusable) {
        const legacyCompleted = await PTTimerModel.findOne({ transformerId, stage, status: 'Completed' }).sort({ createdAt: -1 });
        if (legacyCompleted) {
          const transformer = await TransformerModel.findById(transformerId).select('testHistory.pt_pretest_test.approved').lean();
          const isApproved = transformer?.testHistory?.pt_pretest_test?.approved === true || transformer?.testHistory?.pt_pretest_test?.approved === 'true';
          if (!isApproved) {
            reusable = legacyCompleted;
          }
        }
      }

      if (reusable) {
        const now = new Date();
        // Preserve cumulative active time from prior sessions (excluding paused interval)
        if (reusable.status === 'Completed' && !(reusable.accumulatedTimeMs > 0) && reusable.actualTimeMs > 0) {
          reusable.accumulatedTimeMs = reusable.actualTimeMs;
        }
        reusable.lastResumedAt = now;
        reusable.endTime = null;
        reusable.status = 'In Progress';
        await reusable.save();

        return res.status(200).json({
          success: true,
          resumed: true,
          data: {
            recordId:          reusable._id,
            startTime:         reusable.startTime,
            lastResumedAt:     reusable.lastResumedAt,
            accumulatedTimeMs: reusable.accumulatedTimeMs || 0,
            expectedMinutes:   reusable.expectedMinutes
          }
        });
      }
    }

    // No active record — create a fresh one
    const user = req.user;
    const testerName = user.name || user.fullName || 'PT Tester';
    const role = stage === 'pt_pretest' ? 'pt-pretester' : 'pt-tester';
    const expectedMinutes = await getExpectedMinutes(stage);
    const now = new Date();

    const record = await PTTimerModel.create({
      transformerId,
      orderId,
      jobId: jobId || 'UNKNOWN',
      testerId:    user._id ? user._id.toString() : '',
      testerName,
      role,
      stage,
      startTime:         now,
      lastResumedAt:     stage === 'pt_pretest' ? now : undefined,
      accumulatedTimeMs: 0,
      expectedMinutes,
      status: 'In Progress'
    });

    res.status(201).json({
      success: true,
      resumed: false,
      data: {
        recordId:          record._id,
        startTime:         record.startTime,
        lastResumedAt:     stage === 'pt_pretest' ? record.lastResumedAt : undefined,
        accumulatedTimeMs: stage === 'pt_pretest' ? 0 : undefined,
        expectedMinutes:   record.expectedMinutes
      }
    });
  } catch (err) {
    console.error('[PTTimer] Error starting timer:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pt-timer/pause
// PT Pretesting only: pauses an active timer on Save while preserving
// accumulated active time and original expectedMinutes.
// ─────────────────────────────────────────────────────────────────────────────
router.post('/pause', isAuthenticated, async (req, res) => {
  try {
    const { transformerId, stage } = req.body;

    if (!transformerId || stage !== 'pt_pretest') {
      return res.status(400).json({ success: false, message: 'transformerId and stage=pt_pretest are required.' });
    }

    const record = await PTTimerModel.findOne({ transformerId, stage, status: 'In Progress' }).sort({ createdAt: -1 });
    if (!record) {
      return res.status(200).json({ success: true, message: 'No active timer to pause. Skipped.' });
    }

    const now = new Date();
    const sessionStart = record.lastResumedAt || record.startTime || now;
    const sessionElapsedMs = Math.max(0, now - new Date(sessionStart));
    const totalActiveMs = (record.accumulatedTimeMs || 0) + sessionElapsedMs;
    const expectedMs = (record.expectedMinutes || DEFAULT_LIMITS[stage]) * 60 * 1000;
    const delayMs = Math.max(0, totalActiveMs - expectedMs);

    record.accumulatedTimeMs = totalActiveMs;
    record.actualTimeMs      = totalActiveMs;
    record.delayMs           = delayMs;
    record.isDelayed         = delayMs > 0;
    record.endTime           = now;
    record.lastResumedAt     = null;
    record.status            = 'Paused';
    await record.save();

    res.status(200).json({
      success: true,
      data: {
        accumulatedTimeMs: totalActiveMs,
        actualTimeMs:      totalActiveMs,
        delayMs,
        isDelayed:         record.isDelayed,
        expectedMinutes:   record.expectedMinutes
      }
    });
  } catch (err) {
    console.error('[PTTimer] Error pausing timer:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/pt-timer/end
// Called when tester submits or approves a transformer.
// Calculates actualTimeMs, delayMs, isDelayed and marks Completed.
// ─────────────────────────────────────────────────────────────────────────────
router.post('/end', isAuthenticated, async (req, res) => {
  try {
    const { transformerId, stage } = req.body;

    if (!transformerId || !stage) {
      return res.status(400).json({ success: false, message: 'transformerId and stage are required.' });
    }

    // PT Pretesting finalizes either an active or paused record using cumulative active time.
    // PT Final Testing keeps its exact existing behavior (In Progress only).
    const statusQuery = stage === 'pt_pretest' ? { $in: ['In Progress', 'Paused'] } : 'In Progress';
    const record = await PTTimerModel.findOne({ transformerId, stage, status: statusQuery }).sort({ createdAt: -1 });
    if (!record) {
      // Silently succeed — timer may not have started (e.g. already-approved unit re-opened)
      return res.status(200).json({ success: true, message: 'No active timer found. Skipped.' });
    }

    const endTime = new Date();
    let actualTimeMs;
    if (stage === 'pt_pretest') {
      if (record.status === 'In Progress') {
        const sessionStart = record.lastResumedAt || record.startTime || endTime;
        const sessionElapsedMs = Math.max(0, endTime - new Date(sessionStart));
        actualTimeMs = (record.accumulatedTimeMs || 0) + sessionElapsedMs;
        record.endTime = endTime;
      } else {
        actualTimeMs = record.accumulatedTimeMs || record.actualTimeMs || 0;
        record.endTime = record.endTime || endTime;
      }
      record.accumulatedTimeMs = actualTimeMs;
      record.lastResumedAt = null;
    } else {
      actualTimeMs = endTime - new Date(record.startTime);
      record.endTime = endTime;
    }

    const expectedMs = (record.expectedMinutes || DEFAULT_LIMITS[stage]) * 60 * 1000;
    const delayMs    = Math.max(0, actualTimeMs - expectedMs);

    record.actualTimeMs = actualTimeMs;
    record.delayMs      = delayMs;
    record.isDelayed    = delayMs > 0;
    record.status       = 'Completed';
    await record.save();

    res.status(200).json({
      success: true,
      data: {
        actualTimeMs,
        delayMs,
        isDelayed: record.isDelayed
      }
    });
  } catch (err) {
    console.error('[PTTimer] Error ending timer:', err);
    res.status(500).json({ success: false, message: 'Server error', error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/pt-timer/settings
// Returns current time limits for both PT stages.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/settings', isAuthenticated, async (req, res) => {
  try {
    const [pretestMin, finalMin] = await Promise.all([
      getExpectedMinutes('pt_pretest'),
      getExpectedMinutes('pt')
    ]);

    res.json({
      success: true,
      data: {
        pt_pretest_minutes: pretestMin,
        pt_final_minutes:   finalMin
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/pt-timer/dashboard
// Returns aggregated data for the admin PT Delay Dashboard.
// Query params: stage (optional: 'pt_pretest' | 'pt'), startDate, endDate
// ─────────────────────────────────────────────────────────────────────────────
router.get('/dashboard', isAuthenticated, async (req, res) => {
  try {
    const { stage, startDate, endDate } = req.query;

    // Build base filter — only completed records
    const filter = { status: 'Completed' };
    if (stage && ['pt_pretest', 'pt'].includes(stage)) {
      filter.stage = stage;
    }
    if (startDate || endDate) {
      filter.startTime = {};
      if (startDate) filter.startTime.$gte = new Date(startDate);
      if (endDate)   filter.startTime.$lte = new Date(new Date(endDate).setHours(23, 59, 59, 999));
    }

    // Only include timers for transformers that are NOT completed/shipped
    const activeTransformers = await TransformerModel.find({ currentStage: { $ne: 'shipped' } }).select('_id').lean();
    const activeTransformerIds = activeTransformers.map(t => t._id);
    filter.transformerId = { $in: activeTransformerIds };

    // Fetch all matching completed records (with populated jobId already stored)
    const records = await PTTimerModel.find(filter)
      .sort({ startTime: -1 })
      .lean();

    // ── 1. Flat record list ─────────────────────────────────────────────────
    const flatList = records.map(r => ({
      _id:             r._id,
      jobId:           r.jobId,
      testerName:      r.testerName,
      role:            r.role,
      stage:           r.stage,
      startTime:       r.startTime,
      endTime:         r.endTime,
      expectedMinutes: r.expectedMinutes,
      actualTimeMs:    r.actualTimeMs,
      delayMs:         r.delayMs,
      isDelayed:       r.isDelayed,
      transformerId:   r.transformerId
    }));

    // ── 2. Job-wise aggregation ─────────────────────────────────────────────
    const jobMap = {};
    records.forEach(r => {
      const key = r.jobId;
      if (!jobMap[key]) {
        jobMap[key] = {
          jobId:        r.jobId,
          totalUnits:   0,
          delayedUnits: 0,
          totalDelayMs: 0
        };
      }
      jobMap[key].totalUnits++;
      if (r.isDelayed) {
        jobMap[key].delayedUnits++;
        jobMap[key].totalDelayMs += r.delayMs;
      }
    });
    const jobWise = Object.values(jobMap);

    // ── 3. Tester-wise aggregation ──────────────────────────────────────────
    const testerMap = {};
    records.forEach(r => {
      const key = `${r.testerName}__${r.role}`;
      if (!testerMap[key]) {
        testerMap[key] = {
          testerName:    r.testerName,
          role:          r.role,
          totalUnits:    0,
          delayedUnits:  0,
          totalDelayMs:  0,
          totalActualMs: 0
        };
      }
      testerMap[key].totalUnits++;
      testerMap[key].totalActualMs += r.actualTimeMs || 0;
      if (r.isDelayed) {
        testerMap[key].delayedUnits++;
        testerMap[key].totalDelayMs += r.delayMs;
      }
    });
    const testerWise = Object.values(testerMap).map(t => ({
      ...t,
      avgActualMs: t.totalUnits > 0 ? Math.round(t.totalActualMs / t.totalUnits) : 0,
      avgDelayMs:  t.delayedUnits > 0 ? Math.round(t.totalDelayMs / t.delayedUnits) : 0
    }));

    res.json({
      success: true,
      data: { flatList, jobWise, testerWise, totalRecords: records.length }
    });
  } catch (err) {
    console.error('[PTTimer] Error fetching dashboard:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
