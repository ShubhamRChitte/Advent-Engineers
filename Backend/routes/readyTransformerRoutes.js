const express = require("express");
const router = express.Router();
const { isAuthenticated } = require("../middlewares/authMiddleware");
const {
  addReadyTransformer,
  batchAddReadyTransformers,
  getAllReadyTransformers,
  getAvailableReadyTransformers,
  reserveReadyTransformer,
  useReadyTransformer,
  getReadyStockAnalytics,
  getAvailableForOrder,
  getAssignedToOrder,
  assignToOrder,
  testIndividualReadyTransformer
} = require("../controllers/readyTransformerController");

router.get("/", isAuthenticated, getAllReadyTransformers);
router.post('/clear-used-history', isAuthenticated, async (req, res) => {
  const departments = req.user.departments?.length ? req.user.departments : Array.isArray(req.user.department) ? req.user.department : String(req.user.department || '').split(',').map(value => value.trim());
  if (req.user.designation !== 'Admin' && req.user.role !== 'admin' && !departments.includes('Core Test')) return res.status(403).json({success: false, message: 'Only admin or Core Testing can clear used history.'});
  try {
    const result = await require('../models/ReadyTransformerModel').updateMany({status: 'used', historyClearedAt: null}, {$set: {historyClearedAt: new Date(), historyClearedBy: req.user._id}});
    if (global.io) global.io.emit('readyStockUpdated');
    res.json({success: true, cleared: result.modifiedCount, message: 'Used entries cleared from history. Reserved cores and test records are retained.'});
  } catch (error) {res.status(500).json({success: false, message: 'Unable to clear used history.'});}
});
router.post("/add", isAuthenticated, addReadyTransformer);
router.post("/batch-add", isAuthenticated, batchAddReadyTransformers);
router.post("/test-individual/:id", isAuthenticated, testIndividualReadyTransformer);
router.post("/reassign-id/:id", isAuthenticated, require("../controllers/readyTransformerController").reassignCoreId);

router.get("/available", isAuthenticated, getAvailableReadyTransformers);
router.post("/reserve/:id", isAuthenticated, reserveReadyTransformer);
router.post("/use/:id", isAuthenticated, useReadyTransformer);
router.get("/analytics", isAuthenticated, getReadyStockAnalytics);

// New order-based ready core assignment routes
router.get("/available-for-order/:orderId", isAuthenticated, getAvailableForOrder);
router.get("/assigned-to-order/:orderId", isAuthenticated, getAssignedToOrder);
router.post("/assign-to-order", isAuthenticated, assignToOrder);

module.exports = router;
