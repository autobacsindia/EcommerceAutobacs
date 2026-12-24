import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { qrCouponCreateRateLimit } from '../middleware/rateLimitMiddleware.js';
import { getHomeOffer, getMyCoupon, getMyDetails, getPublicCampaign, register, resolveScan } from '../services/qrCouponService.js';

/*
  The customer side of QR coupons. Public; optionalAuth and the browsing limiter are at
  the mount. Nothing here may carry a percentage. Never cached: scans are counted here
  and /mine is personal.
*/
const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// @route  GET /qr-offers — the offer behind the home page's "Generate coupon" button, or null
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, offer: await getHomeOffer() });
}));

// @route  GET /qr-offers/:slug — is it open, minimum order, hours
router.get('/:slug', asyncHandler(async (req, res) => {
  res.json({ success: true, offer: await getPublicCampaign(req.params.slug) });
}));

// @route  GET /qr-offers/:slug/go?s=instagram — called by the storefront's /q/<slug>
router.get('/:slug/go', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await resolveScan(req.params.slug, { source: req.query.s, userAgent: req.get('user-agent') })) });
}));

// @route  GET /qr-offers/:slug/mine — the signed-in customer's own coupon and contact details, or null
router.get('/:slug/mine', asyncHandler(async (req, res) => {
  // The id comes from the session only: nothing in the request can name another person.
  const [coupon, details] = await Promise.all([getMyCoupon(req.params.slug, req.user?._id), getMyDetails(req.user?._id)]);
  res.json({ success: true, coupon, details });
}));

// @route  POST /qr-offers/:slug/coupons — { name, phone, email, requestId, source?, promoOptIn? }
router.post('/:slug/coupons', qrCouponCreateRateLimit, asyncHandler(async (req, res) => {
  const { name, phone, email, requestId, source, promoOptIn } = req.body || {};
  res.status(201).json({ success: true, coupon: await register(req.params.slug, { name, phone, email, requestId, source, promoOptIn }) });
}));

export default router;
