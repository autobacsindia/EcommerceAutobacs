/**
 * Weekly role scorecard — /api/v1/staff/scorecard. Mounted inside routes/staff.js
 * (protect + staffOrAdmin). services/roleScorecardService.js decides whom each
 * person sees: a member themself, a head their team, the admin every team.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { roleScorecard } from '../services/roleScorecardService.js';

const router = express.Router();

// @route  GET /staff/scorecard?week=YYYY-MM-DD&team=&cursor=
router.get('/', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await roleScorecard(req.user, req.query)) });
}));

export default router;
