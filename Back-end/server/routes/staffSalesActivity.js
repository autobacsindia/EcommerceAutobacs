/**
 * GTM activity and the daily follow-up target — /api/v1/staff/sales-activity.
 * Mounted inside routes/staff.js (protect + staffOrAdmin). Who may see what is decided
 * in services/salesActivityService.js:
 *   GET  /me       the GTM member's own day (any GTM member, the admin)
 *   GET  /team     everyone's numbers by day / date range (admin + GTM head; 403 else)
 *   GET  /month    the team's sales this month against its target, and my own (GTM, admin)
 *   GET  /target   the daily target (GTM, admin)
 *   PUT  /target   change it (admin only)
 *   POST /calls    a Call button tap (GTM, admin)
 *   GET  /on-call  who hears about new leads after office hours (admin + GTM head)
 *   PUT  /on-call  change it { userId } (admin only; empty → the GTM head)
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import {
  myDay, teamActivity, getTarget, setTarget, recordCallTap,
} from '../services/salesActivityService.js';
import { getOnCall, setOnCall } from '../services/leadAutoAssign/leadAlerts.js';
import { monthForPanel } from '../services/gtmSales/progress.js';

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

router.get('/month', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await monthForPanel(req.user)) });
}));

router.get('/target', asyncHandler(async (req, res) => {
  res.json({ success: true, target: await getTarget(req.user) });
}));

router.put('/target', asyncHandler(async (req, res) => {
  res.json({ success: true, target: await setTarget(req.user, req.body || {}) });
}));

router.get('/on-call', asyncHandler(async (req, res) => {
  res.json({ success: true, onCall: await getOnCall(req.user) });
}));

router.put('/on-call', asyncHandler(async (req, res) => {
  res.json({ success: true, onCall: await setOnCall(req.user, req.body || {}) });
}));

router.post('/calls', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await recordCallTap(req.user, req.body || {})) });
}));

export default router;
