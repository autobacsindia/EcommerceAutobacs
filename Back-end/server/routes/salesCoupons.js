import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import { createSalesCoupon, listMySalesCoupons } from '../services/salesCouponService.js';

/*
  GTM salesman coupons (services/salesCouponService.js): a salesperson makes a
  one-time code for chosen products and sees their own. The service checks
  canSell() on every call — only GTM sellers, only their own coupons.
*/
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);

// @route  GET /staff/sales-coupons?cursor= — my coupons, newest first
router.get('/', asyncHandler(async (req, res) => {
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.slice(0, 64) : null;
  res.json({ success: true, ...(await listMySalesCoupons(req.user, { cursor })) });
}));

// @route  POST /staff/sales-coupons — { productIds[], type: percentage|fixed, value, expiresAt? }
router.post('/', asyncHandler(async (req, res) => {
  const { productIds, type, value, expiresAt } = req.body || {};
  const coupon = await createSalesCoupon(req.user, { productIds, type, value, expiresAt }, req);
  res.status(201).json({ success: true, coupon });
}));

export default router;
