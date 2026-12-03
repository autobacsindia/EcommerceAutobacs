import express from 'express';
import { body, param, query } from 'express-validator';
import asyncHandler from '../middleware/asyncHandler.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  registerDevice, unregisterDevice, listNotifications, setRead, readAll, getSettings, setSettings, countUnread,
} from '../services/workspacePush/index.js';

/**
 * RV Workspace app notifications (/api/v1/staff/workspace). Mounted inside
 * routes/staff.js AFTER its signed-in gate (rate limit, protect, staffOrAdmin),
 * so every route is an active staff member or an admin, and every one reads or
 * changes only the caller's own phones, lines and settings.
 */
const router = express.Router();
// Per-user data: never cached by a browser or the edge under a shared key.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// PUT /staff/workspace/push-token { token, platform } — this phone's Expo token (every launch)
router.put('/push-token', [
  body('token').isString().isLength({ max: 250 }),
  body('platform').isIn(['ios', 'android']),
], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await registerDevice(req.user, req.body)) });
}));

// DELETE /staff/workspace/push-token { token } — on sign-out, so a shared phone stops showing your work
router.delete('/push-token', [body('token').isString().isLength({ max: 250 })], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await unregisterDevice(req.user, req.body?.token)) });
}));

// GET /staff/workspace/notifications?state=all|unread&cursor=
router.get('/notifications', [
  query('state').optional().isIn(['all', 'unread']),
  query('cursor').optional().isMongoId(),
], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listNotifications(req.user, req.query)) });
}));

// GET /staff/workspace/notifications/unread — the bell's badge (capped; "99+")
router.get('/notifications/unread', asyncHandler(async (req, res) => {
  res.json({ success: true, unread: await countUnread(req.user) });
}));

// POST /staff/workspace/notifications/read-all { upTo } — up to the newest line the screen had
router.post('/notifications/read-all', [body('upTo').isMongoId()], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await readAll(req.user, req.body.upTo)) });
}));

// PATCH /staff/workspace/notifications/:id { read }
router.patch('/notifications/:id', [param('id').isMongoId(), body('read').isBoolean()], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setRead(req.user, req.params.id, req.body.read)) });
}));

// GET /staff/workspace/notification-settings — which groups stay off my phone
router.get('/notification-settings', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await getSettings(req.user)) });
}));

// PUT /staff/workspace/notification-settings { muted: [group] }
router.put('/notification-settings', [body('muted').isArray({ max: 20 })], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setSettings(req.user, req.body)) });
}));

export default router;
