import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit, salesCouponCreateRateLimit } from '../middleware/rateLimitMiddleware.js';
import { createSalesCoupon, listMySalesCoupons, recordSalesCouponShare } from '../services/salesCouponService.js';
import { pickCouponCustomer, pickResponse } from '../services/couponFollowUp/pick.js';

/*
  GTM salesman coupons (services/salesCouponService.js): a salesperson makes a
  one-time code for one customer and sees their own. The service checks
  canSell() on every call — only GTM sellers, only their own coupons. There is no
  edit route on purpose: a made coupon's money terms never change.
*/
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);

// @route  GET /staff/sales-coupons?cursor= — my coupons, newest first
router.get('/', asyncHandler(async (req, res) => {
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.slice(0, 64) : null;
  res.json({ success: true, ...(await listMySalesCoupons(req.user, { cursor })) });
}));

// @route  POST /staff/sales-coupons — { name, customerPhone, customerName?, type: percentage|fixed, value, minOrder?, expiresInMinutes? }
router.post('/', salesCouponCreateRateLimit, asyncHandler(async (req, res) => {
  const { name, customerPhone, customerName, type, value, minOrder, expiresInMinutes } = req.body || {};
  const coupon = await createSalesCoupon(req.user, { name, customerPhone, customerName, type, value, minOrder, expiresInMinutes }, req);
  res.status(201).json({ success: true, coupon });
}));

// @route  POST /staff/sales-coupons/:id/share — { channel: whatsapp|email|download|copy } (history only)
router.post('/:id/share', asyncHandler(async (req, res) => {
  const channel = typeof req.body?.channel === 'string' ? req.body.channel : '';
  res.json({ success: true, ...(await recordSalesCouponShare(req.user, req.params.id, channel)) });
}));

// @route  POST /staff/sales-coupons/:id/follow-up — my coupon's customer did not buy: follow them up as a lead
router.post('/:id/follow-up', asyncHandler(async (req, res) => {
  const { status, body } = pickResponse(await pickCouponCustomer(req.user, 'gift', req.params.id));
  res.status(status).json(body);
}));

export default router;
