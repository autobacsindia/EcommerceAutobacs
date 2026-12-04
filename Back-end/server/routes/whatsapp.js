import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import { getOrderWhatsAppStatus } from '../services/whatsapp/whatsappStatusService.js';

/**
 * WhatsApp order updates, staff side (/api/v1/whatsapp).
 * Read-only: what was sent, skipped or failed for an order, and why.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /whatsapp/orders/:orderId/messages
router.get('/orders/:orderId/messages', asyncHandler(async (req, res) => {
  const status = await getOrderWhatsAppStatus(req.params.orderId);
  if (!status) return res.status(404).json({ success: false, message: 'Order not found' });
  return res.json({ success: true, ...status });
}));

export default router;
