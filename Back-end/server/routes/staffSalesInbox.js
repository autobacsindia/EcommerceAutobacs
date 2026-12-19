/**
 * The GTM sales inbox — /api/v1/staff/sales-inbox. Mounted inside routes/staff.js
 * (protect + staffOrAdmin). Who may see what is decided per source in
 * services/salesInboxService.js, by the same functions the four separate lead screens use.
 *   GET /          one page of the merged list (?tab=&view=all|mine&q=&cursor=)
 *   GET /counts    the "new waiting" number for each tab
 *   GET /reviews   past customers to ask for a Google review (?cursor=)
 *   POST /reviews/:orderId/asked  { via } — someone called / messaged them
 *   GET  /reviews/stats             review asked / delivered, last 30 days (sales report)
 *   GET  /reviews/:orderId/whatsapp the order's review WhatsApp: sent by whom, or why it can't go
 *   POST /reviews/:orderId/whatsapp send it (once per order; a second click says when it went)
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { listInbox, inboxCounts } from '../services/salesInboxService.js';
import {
  listReviewAsks, recordReviewAsk, reviewWhatsAppStatus, sendReviewWhatsApp, reviewAskStats,
} from '../services/reviewAskService.js';

const router = express.Router();
router.use((req, res, next) => {
  // Per-person lists and numbers: never cached by a browser or the edge.
  res.set('Cache-Control', 'private, no-store');
  next();
});

router.get('/counts', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await inboxCounts(req.user)) });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listReviewAsks(req.user, req.query)) });
}));

router.get('/reviews/stats', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await reviewAskStats(req.user)) });
}));

router.get('/reviews/:orderId/whatsapp', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await reviewWhatsAppStatus(req.user, req.params.orderId)) });
}));

router.post('/reviews/:orderId/whatsapp', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await sendReviewWhatsApp(req.user, req.params.orderId)) });
}));

router.post('/reviews/:orderId/asked', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await recordReviewAsk(req.user, req.params.orderId, req.body || {})) });
}));

router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listInbox(req.user, req.query)) });
}));

export default router;
