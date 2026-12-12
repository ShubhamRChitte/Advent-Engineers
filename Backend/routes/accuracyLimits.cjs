const express = require('express');
const router = express.Router();
const accuracyLimitController = require('../controllers/accuracyLimitController.cjs');
const { isAuthenticated, isAdmin } = require('../middlewares/authMiddleware');

// Get all limits
router.get('/', isAuthenticated, accuracyLimitController.getAllLimits);

// Get limits by type
router.get('/:coreType', isAuthenticated, accuracyLimitController.getLimitsByCoreType);

// Create or Update limit
router.post('/', isAdmin, accuracyLimitController.upsertLimit);

// Delete limit
router.delete('/:id', isAdmin, accuracyLimitController.deleteLimit);

module.exports = router;
