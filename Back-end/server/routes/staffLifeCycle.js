/**
 * The order life cycle — /api/v1/staff/life-cycle. Mounted inside routes/staff.js, behind
 * its protect + staffOrAdmin gate and authenticated rate limit. Thin shell over
 * services/lifeCycle/service.js, which owns who may do what.
 *
 *   GET  /calls?cursor=   customers GTM still has to call
 *   GET  /:id             one order's record, or null when the order is not in the life cycle
 *   PUT  /:id/call        { rev, requestId, needs, fitting, handoverDate }
 *   GET  /feedback?cursor=   customers who have it and were not asked how it went (GTM, admin)
 *   PUT  /:id/feedback    { rev, requestId, result: good|problem, note } → what the customer said
 *   POST /:id/release     { rev, requestId, reason } → a head or an admin lets the goods leave before the call
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import * as lifeCycle from '../services/lifeCycle/service.js';

const router = express.Router();

// Customer names and phones: never cached by a browser or a proxy.
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

router.get('/calls', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await lifeCycle.listCalls(req.user, req.query)) });
}));
router.get('/feedback', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await lifeCycle.listFeedback(req.user, req.query)) });
}));
router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, lifeCycle: await lifeCycle.getForOrder(req.user, req.params.id) });
}));
router.put('/:id/call', asyncHandler(async (req, res) => {
  res.json({ success: true, lifeCycle: await lifeCycle.recordCall(req.user, req.params.id, req.body || {}, req) });
}));

router.put('/:id/feedback', asyncHandler(async (req, res) => {
  res.json({ success: true, lifeCycle: await lifeCycle.recordFeedback(req.user, req.params.id, req.body || {}, req) });
}));
router.post('/:id/release', asyncHandler(async (req, res) => {
  res.json({ success: true, lifeCycle: await lifeCycle.releaseDispatch(req.user, req.params.id, req.body || {}, req) });
}));

export default router;
