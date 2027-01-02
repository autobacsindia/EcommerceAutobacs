/**
 * Department Google accounts — /api/v1/google-connections
 *
 *   GET    /mine              the accounts I may use (any staff; empty while the switch is off)
 *   GET    /                  every account, its state and who may use it
 *   POST   /                  { account, service, teams }   add one to the list
 *   PATCH  /:id               { rev, teams?, allow?, deny? }   who may use it
 *   POST   /:id/connect       → { url }   Google's sign-in page
 *   POST   /finish            { state, code }   back from Google
 *   POST   /:id/disconnect    takes effect at once
 *   DELETE /:id               only one that is not connected
 *
 * Everything but /mine is for admins. No answer ever holds a Google pass, and every change is in
 * the audit log. Google sends the browser to a page of ours (/admin/google-accounts/return),
 * which posts to /finish with the admin's own login, so no address here works without one.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { admin, protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { adminRouteRateLimit } from '../middleware/rateLimitMiddleware.js';
import auditLogger from '../services/auditLogger.js';
import { addConnection, disconnect, finishConnect, mine, overview, removeConnection, startConnect, updateAccess } from '../services/googleConnections/manage.js';

const router = express.Router();
router.use(protect, adminRouteRateLimit);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const log = (req, action, id, details) => auditLogger.logAction(req, action, 'GoogleConnection', id, details);

router.get('/mine', staffOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, connections: await mine(req.user) });
}));

router.use(admin);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await overview()) });
}));
router.post('/', asyncHandler(async (req, res) => {
  const connection = await addConnection(req.body);
  await log(req, 'CREATE', connection.id, { teams: connection.teams });
  res.status(201).json({ success: true, connection });
}));
router.post('/finish', asyncHandler(async (req, res) => {
  const connection = await finishConnect(req.user, req.body);
  await log(req, 'UPDATE', connection.id, { change: 'connected' });
  res.json({ success: true, connection });
}));
router.patch('/:id', asyncHandler(async (req, res) => {
  const { connection, change } = await updateAccess(req.params.id, req.body);
  await log(req, 'UPDATE', connection.id, { change: 'access', ...change });
  res.json({ success: true, connection });
}));
router.post('/:id/connect', asyncHandler(async (req, res) => {
  res.json({ success: true, url: await startConnect(req.user, req.params.id) });
}));
router.post('/:id/disconnect', asyncHandler(async (req, res) => {
  const out = await disconnect(req.params.id);
  await log(req, 'UPDATE', req.params.id, { change: 'disconnected', cancelledAtGoogle: out.cancelledAtGoogle });
  res.json({ success: true, ...out });
}));
router.delete('/:id', asyncHandler(async (req, res) => {
  await removeConnection(req.params.id);
  await log(req, 'DELETE', req.params.id);
  res.json({ success: true });
}));

export default router;
