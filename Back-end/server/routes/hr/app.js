/**
 * Autobacs Team app helpers (/api/v1/hr/me/app, /me/push-token).
 * `protect` + hrRateLimit are applied by routes/hr/index.js.
 *
 *   GET    /me/app         what this login may do in the app (Approvals tab)
 *   PUT    /me/push-token  { deviceId, token, platform } — this install's Expo token
 *   DELETE /me/push-token  { deviceId } — on sign-out
 *   GET    /me/notifications?cursor=&limit=   my notification list (newest first)
 *   GET    /me/notifications/unread-count     { unread } for the bell + icon badge
 *   POST   /me/notifications/read  { ids? }   mark read (no ids = all)
 *
 * `canApprove` mirrors the server's real checks; it only decides whether the
 * app SHOWS the tab. Every decide route still checks on its own (404/403).
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { loadSelfEmployee, isAdminUser, isHrOrAdmin, isActiveStaffUser } from '../../middleware/hrAuth.js';
import { registerPushToken, unregisterPushToken } from '../../services/hr/notify/index.js';
import { listNotifications, markNotificationsRead, unreadCount } from '../../services/hr/notify/inbox.js';

const router = express.Router();

/** Pure so it is unit-tested with the route checks it mirrors. */
export function appCapabilities(user) {
  const hr = isHrOrAdmin(user);
  const head = isActiveStaffUser(user) && user.staff?.isHead === true;
  return {
    canApprove: {
      leave: hr || head, // GET /leave/inbox: head step for their team, HR step for HR
      fixDay: hr, // POST /corrections/:id/decide is HR/admin only
      overtime: false, // not used any more; older app versions hide the section on false
    },
    // Today dashboard (GET /team/today). A manager who is not a head is also
    // allowed by the server; the app shows the entry for HR and heads.
    canSeeToday: hr || head,
    isHr: hr,
    isHead: head,
    // Admins may open the company calendar while it is still switched off for staff.
    isAdmin: isAdminUser(user),
  };
}

router.get('/me/app', (req, res) => {
  res.json({ success: true, ...appCapabilities(req.user) });
});

const send = (res, err, next) => (err?.statusCode && err.expose
  ? res.status(err.statusCode).json({ success: false, message: err.message })
  : next(err));

router.put('/me/push-token', loadSelfEmployee, asyncHandler(async (req, res, next) => {
  try {
    res.json({ success: true, ...await registerPushToken(req.employee, req.user, req.body || {}) });
  } catch (err) { send(res, err, next); }
}));

router.delete('/me/push-token', loadSelfEmployee, asyncHandler(async (req, res, next) => {
  try {
    res.json({ success: true, ...await unregisterPushToken(req.employee, req.body?.deviceId) });
  } catch (err) { send(res, err, next); }
}));

router.get('/me/notifications', loadSelfEmployee, asyncHandler(async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, ...await listNotifications(req.employee, { cursor: req.query.cursor, limit: req.query.limit }) });
  } catch (err) { send(res, err, next); }
}));

router.get('/me/notifications/unread-count', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, unread: await unreadCount(req.employee) });
}));

router.post('/me/notifications/read', loadSelfEmployee, asyncHandler(async (req, res, next) => {
  try {
    res.json({ success: true, ...await markNotificationsRead(req.employee, req.body?.ids ?? null) });
  } catch (err) { send(res, err, next); }
}));

export default router;
