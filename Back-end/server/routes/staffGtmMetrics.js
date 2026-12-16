/**
 * GTM metrics — /api/v1/staff/gtm-metrics. Mounted inside routes/staff.js (protect +
 * staffOrAdmin). The admin and the GTM head only: services/gtmMetricsService.js
 * refuses everyone else with 403.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { gtmMetrics } from '../services/gtmMetricsService.js';

const router = express.Router();

// @route  GET /staff/gtm-metrics?days=7|30|90
router.get('/', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await gtmMetrics(req.user, req.query)) });
}));

export default router;
