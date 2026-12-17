/**
 * GTM activity and the daily follow-up target — /api/v1/staff/sales-activity.
 * Mounted inside routes/staff.js (protect + staffOrAdmin). Who may see what is decided
 * in services/salesActivityService.js:
 *   GET  /me       the GTM member's own day (any GTM member, the admin)
 *   GET  /team     everyone's numbers by day / date range (admin + GTM head; 403 else)
 *   GET  /target   the daily target (GTM, admin)
 *   PUT  /target   change it (admin only)
 *   POST /calls    a Call button tap (GTM, admin)
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import {
  myDay, teamActivity, getTarget, setTarget, recordCallTap,
} from '../services/salesActivityService.js';

const router = express.Router();
router.use((req, res, next) => {
  // Per-person numbers: never cached by a browser or the edge.
  res.set('Cache-Control', 'private, no-store');
  next();
});

router.get('/me', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await myDay(req.user)) });
}));

router.get('/team', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await teamActivity(req.user, req.query)) });
}));

router.get('/target', asyncHandler(async (req, res) => {
  res.json({ success: true, target: await getTarget(req.user) });
}));

router.put('/target', asyncHandler(async (req, res) => {
  res.json({ success: true, target: await setTarget(req.user, req.body || {}) });
}));

router.post('/calls', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await recordCallTap(req.user, req.body || {})) });
}));

export default router;
