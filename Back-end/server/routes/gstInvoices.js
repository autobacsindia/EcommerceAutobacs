import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  concurrentUploadGuard, attachmentSizeGuard, uploadGstInvoice, handleAttachmentError,
} from '../middleware/uploadMiddleware.js';
import * as gstInvoices from '../services/gstInvoiceService.js';

/**
 * The real GST invoice for a dispatched order (/api/v1/gst-invoices).
 * Accounts makes it in Zoho and uploads it here; see services/gstInvoiceService.js.
 *
 * Staff routes need a staff login; the service allows accounts and the admin only.
 * The customer route needs a login and serves the caller's OWN order only.
 * Every response is private: invoices carry a customer's name, address and GSTIN.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const sendPdf = (res, { buffer, name }, disposition = 'inline') => {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${disposition}; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
};

// GET /gst-invoices/mine/:orderId/file — the customer's own invoice (404 for anything else)
router.get('/mine/:orderId/file', asyncHandler(async (req, res) => {
  sendPdf(res, await gstInvoices.customerFile(req.user, req.params.orderId), 'attachment');
}));

// GET /gst-invoices/mine/:orderId/link — a 5-minute private link (the phone app opens it in the browser)
router.get('/mine/:orderId/link', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await gstInvoices.customerLink(req.user, req.params.orderId)) });
}));

// ── Staff (accounts / admin) ────────────────────────────────────────────────
router.use(staffOrAdmin);

// GET /gst-invoices/pending?show=missing|unsent&cursor= — dispatched orders still waiting
router.get('/pending', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await gstInvoices.pending(req.user, req.query)) });
}));

router.get('/orders/:orderId', asyncHandler(async (req, res) => {
  res.json({ success: true, invoice: await gstInvoices.getState(req.user, req.params.orderId) });
}));

router.get('/orders/:orderId/file', asyncHandler(async (req, res) => {
  sendPdf(res, await gstInvoices.staffFile(req.user, req.params.orderId));
}));

// POST /gst-invoices/orders/:orderId — multipart: invoice (PDF), number, date, replace?, version?, note?
router.post('/orders/:orderId', concurrentUploadGuard, attachmentSizeGuard, uploadGstInvoice, handleAttachmentError, asyncHandler(async (req, res) => {
  res.json({ success: true, invoice: await gstInvoices.upload(req.user, req.params.orderId, req.body || {}, req.file || null, req) });
}));

// POST /gst-invoices/orders/:orderId/send { expectedSends, confirmResend?, note? }
router.post('/orders/:orderId/send', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await gstInvoices.send(req.user, req.params.orderId, req.body || {}, req)) });
}));

export default router;
