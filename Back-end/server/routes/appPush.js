import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect } from '../middleware/authMiddleware.js';
import { registerDevice, unregisterDevice } from '../services/appPush/appPushService.js';

/**
 * The customer app's phones for notifications (/api/v1/app-push).
 * The app registers on every launch while signed in with notifications allowed,
 * and unregisters on sign-out (before the session ends, so `protect` still passes).
 */
const router = express.Router();
router.use(protect);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// POST /app-push/devices { token, platform: 'ios'|'android' }
router.post('/devices', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await registerDevice(req.user, req.body || {})) });
}));

// DELETE /app-push/devices/:token (URL-encoded; the app's DELETE carries no body)
router.delete('/devices/:token', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await unregisterDevice(req.user, req.params.token)) });
}));

export default router;
