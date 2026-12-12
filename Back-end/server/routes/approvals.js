/**
 * The Approvals tab: what the caller may approve right now, one count per kind.
 * See services/approvalsHubService.js — every decision still goes through the
 * owning service's own endpoint.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { approvalsFor } from '../services/approvalsHubService.js';

const router = express.Router();

// @route   GET /approvals/summary
// @desc    The approval kinds the caller may decide, each with a count and the oldest waiting date
// @access  Private (staff and admin; each section is gated by its owning service's rule)
router.get('/summary', protect, staffOrAdmin, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await approvalsFor(req.user)) });
}));

export default router;
