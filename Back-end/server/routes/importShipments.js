import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import { concurrentUploadGuard, attachmentSizeGuard, uploadImportStageFile, handleAttachmentError } from '../middleware/uploadMiddleware.js';
import * as imports from '../services/importShipmentService.js';

/**
 * Import shipments (/api/v1/import-shipments): where an overseas purchase is.
 * Procurement and the admin move it; accounts, operations and GTM see it. Who may
 * do what is decided in services/importShipmentService.js on every call.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /import-shipments?stage=&mode=&cursor= — newest first, 25 a page
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await imports.list(req.user, req.query)) });
}));

// GET /import-shipments/order/:orderId — an order's trackers (staff order page)
router.get('/order/:orderId', asyncHandler(async (req, res) => {
  res.json({ success: true, shipments: await imports.forOrder(req.user, req.params.orderId) });
}));

// POST /import-shipments { requestId, mode?, trackingNumber?, carrier?, note? } — mark a PR as an import
router.post('/', asyncHandler(async (req, res) => {
  const { requestId, ...input } = req.body || {};
  res.status(201).json({ success: true, shipment: await imports.start(req.user, requestId, input, req) });
}));

// GET /import-shipments/:id — with its full history
router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, shipment: await imports.get(req.user, req.params.id) });
}));

// POST /import-shipments/:id/stage — multipart or JSON: stage, rev, note?, mode?, trackingNumber?, carrier?, file?
router.post('/:id/stage', concurrentUploadGuard, attachmentSizeGuard, uploadImportStageFile, handleAttachmentError, asyncHandler(async (req, res) => {
  res.json({ success: true, shipment: await imports.advance(req.user, req.params.id, req.body || {}, req.file || null, req) });
}));

// POST /import-shipments/:id/correct { stage, reason, rev } — admin / procurement head
router.post('/:id/correct', asyncHandler(async (req, res) => {
  res.json({ success: true, shipment: await imports.correct(req.user, req.params.id, req.body || {}, req) });
}));

// PUT /import-shipments/:id { mode?, trackingNumber?, carrier?, rev }
router.put('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, shipment: await imports.updateDetails(req.user, req.params.id, req.body || {}) });
}));

// GET /import-shipments/:id/files/:fileId — a customs paper / AWB / BL, streamed (never a public link)
router.get('/:id/files/:fileId', asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await imports.getFile(req.user, req.params.id, req.params.fileId);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

export default router;
