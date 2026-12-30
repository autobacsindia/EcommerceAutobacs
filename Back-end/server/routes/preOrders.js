/** Pre-order bookings: what one costs, and making one. Rules: services/preOrderService.js. */
import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { body, query } from 'express-validator';
import AppError from '../utils/AppError.js';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, optionalAuth } from '../middleware/authMiddleware.js';
import { validateOrderAddress } from '../middleware/validators/order.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { claimOrderKey, completeOrderKey, parseIdempotencyKey, releaseOrderKey } from '../services/orderIdempotency.js';
import orderRepository from '../repositories/orderRepository.js';
import { cancelByCustomer } from '../services/preOrderRefundService.js';
import { acceptByCustomer, cancelByKey, getForCustomer } from '../services/onOrderService.js';
import { createBooking, getPreOrderQuote, shapeBooking } from '../services/preOrderService.js';
import { extractMetaTracking } from '../utils/metaTracking.js';

const router = express.Router();

const ids = (check) => [
  check('productId').custom((v) => mongoose.isValidObjectId(v)).withMessage('Choose a product'),
  check('variantId').optional({ values: 'falsy' }).custom((v) => mongoose.isValidObjectId(v)).withMessage('Choose a model'),
];

const ipHash = (req) => {
  const ip = req.headers['cf-connecting-ip'] || req.ip;
  return ip ? crypto.createHash('sha256').update(String(ip)).digest('hex') : null;
};

// @route   GET /pre-orders/quote?productId=&variantId=
// @access  Public (a signed-in business account sees its own price)
router.get('/quote', optionalAuth, ids(query), validateRequest, asyncHandler(async (req, res) => {
  const { productId, variantId } = req.query;
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, quote: await getPreOrderQuote(req.user, { productId, variantId }) });
}));

// @route   POST /pre-orders
// @access  Private. An Idempotency-Key makes a retry return the first booking.
router.post('/', protect, ids(body), validateOrderAddress, validateRequest, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const key = parseIdempotencyKey(req.headers['idempotency-key']);
  if (key) {
    const claim = await claimOrderKey(userId, key);
    if (claim.state === 'inflight') throw new AppError('Your booking is still being made. Please wait a moment.', 409, { expose: true });
    if (claim.state === 'done') {
      const existing = await orderRepository.findById(claim.orderId);
      if (existing && String(existing.user) === String(userId)) {
        return res.json({ success: true, booking: shapeBooking(existing), replayed: true });
      }
    }
  }
  try {
    const booking = await createBooking(req.user, req.body, {
      ipHash: ipHash(req), tracking: extractMetaTracking(req), sessionId: req.headers['x-session-id'],
    });
    if (key) await completeOrderKey(userId, key, booking.orderId);
    return res.status(201).json({ success: true, booking });
  } catch (err) {
    if (key) await releaseOrderKey(userId, key);
    throw err;
  }
}));

// ── On-order bookings: the customer's private link (services/onOrderService.js) ──
// The key in the address is the permission: these customers often have no password.

// @route   GET /pre-orders/on-order/:key
router.get('/on-order/:key', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, booking: await getForCustomer(req.params.key) });
}));

// @route   POST /pre-orders/on-order/:key { vehicle, acceptPreOrderTerms, termsVersion, shownPrice }
// Safe to repeat: one order, and one payable link at a time.
router.post('/on-order/:key', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await acceptByCustomer(req.params.key, req.body || {}, { ipHash: ipHash(req), req })) });
}));

// @route   POST /pre-orders/on-order/:key/cancel { note? } — only while the terms allow it
router.post('/on-order/:key/cancel', asyncHandler(async (req, res) => {
  res.json({ success: true, preOrder: await cancelByKey(req.params.key, req.body || {}, req) });
}));

// @route   POST /pre-orders/:orderId/cancel { note? }
// @access  Private: the customer's own booking, only while the terms allow it. Safe to repeat.
router.post('/:orderId/cancel', protect, asyncHandler(async (req, res) => {
  res.json({ success: true, preOrder: await cancelByCustomer(req.user, req.params.orderId, req.body || {}, req) });
}));

export default router;
