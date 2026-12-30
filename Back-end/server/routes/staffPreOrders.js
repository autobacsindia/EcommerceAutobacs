/**
 * Pre-order bookings in the team panel — /api/v1/staff/pre-orders. Mounted inside
 * routes/staff.js, behind its protect + staffOrAdmin gate and authenticated rate limit.
 * Who may do what is decided in services/preOrderStaffService.js.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import * as preOrders from '../services/preOrderStaffService.js';
import { decideOnOrder, listOnOrderApprovals } from '../services/onOrderService.js';
import * as refunds from '../services/preOrderRefundService.js';

const router = express.Router();

// @route  GET /staff/pre-orders?view=waiting|balance|overdue|paid|closed&cursor=
router.get('/', asyncHandler(async (req, res) => {
  const { view, cursor } = req.query;
  res.json({ success: true, ...(await preOrders.listPreOrders(req.user, { view, cursor })) });
}));

// @route  GET /staff/pre-orders/approvals?cursor= — on-order bookings waiting for the viewer's team
router.get('/approvals', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listOnOrderApprovals(req.user, { cursor: req.query.cursor })) });
}));

// @route  POST /staff/pre-orders/approvals/:id { step, version, decision: approve|reject, note? }
router.post('/approvals/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await decideOnOrder(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/pre-orders/:id/ready { freight, note? } — operations, accounts, admin
router.post('/:id/ready', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await preOrders.markReady(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/pre-orders/:id/more-time { days, note } — accounts, admin
router.post('/:id/more-time', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await preOrders.giveMoreTime(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/pre-orders/:id/keep-token { note, confirm: true } — accounts, admin
router.post('/:id/keep-token', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await preOrders.keepToken(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/pre-orders/:id/extend { days, note } — accounts, admin; the customer reads the note
router.post('/:id/extend', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await refunds.extendOuterDate(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/pre-orders/:id/cancel { note } — accounts, admin: cancel with a full refund
router.post('/:id/cancel', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await refunds.cancelByStaff(req.user, req.params.id, req.body || {}, req) });
}));

// @route  POST /staff/pre-orders/:id/refund { reference? } — accounts, admin: send the money back
router.post('/:id/refund', asyncHandler(async (req, res) => {
  res.json({ success: true, booking: await refunds.sendRefunds(req.user, req.params.id, req.body || {}, req) });
}));

export default router;
