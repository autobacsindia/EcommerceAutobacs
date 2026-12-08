import express from 'express';
import { query } from 'express-validator';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, admin } from '../middleware/authMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { toPayList, TYPES } from '../services/adminToPayService.js';

/**
 * Admin → Payments → "To pay" (/api/v1/admin/to-pay): everything the admin has to pay,
 * across payment requests, customer refunds and affiliate payouts, with its status.
 * Admins only; READ-ONLY (it pays nothing — each row opens its own existing screen);
 * never cached: it is a live money queue.
 *
 *   ?type=<one of TYPES>   only that kind (the summary still counts every kind)
 *   ?cursor=<opaque>       the next page
 */
const router = express.Router();
router.use(protect, admin);

router.get('/', [
  query('type').optional().isIn(Object.keys(TYPES)).withMessage('Unknown type'),
  query('cursor').optional().isString().isLength({ max: 300 }).withMessage('Invalid page cursor'),
  validateRequest,
], asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, ...(await toPayList(req.user, req.query)) });
}));

export default router;
