import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import * as money from '../services/customerMoneyService.js';

/**
 * What customers paid us and what we sent back (/api/v1/customer-money): the
 * Procurement head's view of it, GET only. The service refuses everyone else.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /customer-money?view=received|refunds&status=&q=&from=&to=&min=&max=&sort=newest|oldest&cursor=
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await money.list(req.user, req.query)) });
}));

// GET /customer-money/transfers/:id/files/:fileId — a bank-transfer screenshot (before /:orderId)
router.get('/transfers/:id/files/:fileId', asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await money.file(req.user, req.params.id, req.params.fileId);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

// GET /customer-money/:orderId — one order's payments, refunds and history
router.get('/:orderId', asyncHandler(async (req, res) => {
  res.json({ success: true, order: await money.detail(req.user, req.params.orderId) });
}));

export default router;
