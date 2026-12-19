/**
 * The checkout-rescue queue — /api/v1/staff/checkout-rescue. Mounted inside
 * routes/staff.js, behind its protect + staffOrAdmin gate and authenticated rate
 * limit. Thin shell over services/checkoutRescueService.js, which owns who may do what.
 *
 *   GET  /                    the queue (everyone in GTM, admin)
 *   GET  /:leadId/quote       today's price for a fresh link (writes nothing)
 *   POST /:leadId/send        { expectedTotal } → fresh order + link + WhatsApp template
 *                             (GTM sellers; the server prices again and never uses
 *                             expectedTotal as a price)
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { listRescueQueue, quoteRescue, sendRescue } from '../services/checkoutRescueService.js';

const router = express.Router();

router.get('/', asyncHandler(async (req, res) => {
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.slice(0, 200) : undefined;
  res.json({ success: true, ...(await listRescueQueue(req.user, { cursor })) });
}));

router.get('/:leadId/quote', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await quoteRescue(req.user, req.params.leadId)) });
}));

router.post('/:leadId/send', asyncHandler(async (req, res) => {
  const result = await sendRescue(req.user, req.params.leadId, { expectedTotal: req.body?.expectedTotal }, req);
  res.json({ success: true, ...result });
}));

export default router;
