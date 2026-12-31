import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import * as feedback from '../services/supplierFeedbackService.js';

/**
 * Supplier feedback and ratings (/api/v1/supplier-feedback). Procurement writes, the admin
 * reads; services/supplierFeedbackService.js decides. Internal: never for suppliers or customers.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /supplier-feedback/suppliers?q=&status=active|inactive|all&rating=good|mixed|poor|few|none&sort=best|worst|most|name&after=
router.get('/suppliers', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await feedback.listSuppliers(req.user, req.query)) });
}));
// GET /supplier-feedback/suppliers/:id?after=   the rating and every entry behind it
router.get('/suppliers/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await feedback.getSupplier(req.user, req.params.id, req.query)) });
}));
// GET /supplier-feedback/orders?view=waiting|done|unlinked|all&supplier=&q=&from=&to=&after=
router.get('/orders', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await feedback.listOrders(req.user, req.query)) });
}));
router.get('/orders/:orderId', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await feedback.getOrder(req.user, req.params.orderId)) });
}));
// POST /supplier-feedback/orders/:orderId/suppliers/:supplierId { scores: { quality… 1-5 or null }, problems, comment }
router.post('/orders/:orderId/suppliers/:supplierId', asyncHandler(async (req, res) => {
  const { entry, created } = await feedback.give(req.user, req.params.orderId, req.params.supplierId, req.body || {}, req);
  res.status(created ? 201 : 200).json({ success: true, entry });
}));
// PUT /supplier-feedback/entries/:id { scores, problems, comment, reason, rev }   a correction
router.put('/entries/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, entry: await feedback.correct(req.user, req.params.id, req.body || {}, req) });
}));

export default router;
