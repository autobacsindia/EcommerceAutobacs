/**
 * Instagram comment auto-DM — staff panel API (/api/v1/instagram-autodm).
 *
 *   GET   /status        which settings are on the server (never their values)
 *   GET   /rules         every keyword rule
 *   POST  /rules         create a rule
 *   PATCH /rules/:id     edit a rule, or switch it on/off ({ active })
 *   GET   /log           DMs sent / failed / skipped, newest first, cursor-paginated
 *   GET   /media         our recent posts/reels (to pick which a rule covers)
 *
 * Admins and the marketing team only (adminOrMarketing). No delete: a rule is
 * switched off, so the leads and log rows that name it keep making sense.
 * The webhook Meta calls is NOT here — middleware/instagramWebhook.js, mounted in app.js.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, adminOrMarketing } from '../middleware/authMiddleware.js';
import { adminRouteRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  setupStatus, listRules, createRule, updateRule, listLog, listRecentMedia,
} from '../services/instagram/autoDmAdminService.js';

const router = express.Router();
router.use(protect, adminRouteRateLimit, adminOrMarketing);
router.use((req, res, next) => {
  // Instagram usernames and comments: never cached anywhere shared.
  res.set('Cache-Control', 'private, no-store');
  next();
});

router.get('/status', (req, res) => res.json({ success: true, status: setupStatus() }));

router.get('/rules', asyncHandler(async (req, res) => {
  res.json({ success: true, rules: await listRules() });
}));

router.post('/rules', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, rule: await createRule(req.user, req.body) });
}));

router.patch('/rules/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, rule: await updateRule(req.user, req.params.id, req.body) });
}));

router.get('/log', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listLog(req.query)) });
}));

router.get('/media', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listRecentMedia({ after: req.query.after })) });
}));

export default router;
