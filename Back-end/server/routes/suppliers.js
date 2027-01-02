import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import * as suppliers from '../services/supplierService.js';
import { SHIPS_FROM_CITIES } from '../config/shipsFromCities.js';
import * as credit from '../services/supplierLedgerService.js';
import { uploadPaymentProof, concurrentUploadGuard, attachmentSizeGuard, handleAttachmentError } from '../middleware/uploadMiddleware.js';

/**
 * The supplier directory (/api/v1/suppliers). Procurement and the admin add and
 * edit; accounts views. Who may do what is decided in services/supplierService.js.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
// Bank details: never cached by a browser or proxy.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /suppliers?q=&prefix=&status=active|inactive|all&method=bank|upi&changed=recent&sort=name|newest|updated&after=
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await suppliers.list(req.user, req.query)) });
}));

// GET /suppliers/ships-from-cities   the fixed list a "ships from" city is picked from — before /:id
router.get('/ships-from-cities', (req, res) => {
  res.json({ success: true, cities: SHIPS_FROM_CITIES });
});

// ── Where a supplier is: state → district → town (services/locations) — before /:id ──
// GET  /suppliers/locations                    states with their districts, and may this person add a town
router.get('/locations', (req, res) => {
  res.json({ success: true, ...suppliers.locationList(req.user) });
});
// GET  /suppliers/locations/places?district=564   that district's towns
router.get('/locations/places', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await suppliers.districtPlaces(req.user, req.query.district)) });
}));
// POST /suppliers/locations/places { stateCode, districtCode, name }   a town the list does not have
router.post('/locations/places', asyncHandler(async (req, res) => {
  const out = await suppliers.addLocationPlace(req.user, req.body || {}, req);
  res.status(out.created ? 201 : 200).json({ success: true, ...out });
}));

// ── Supplier credit (services/supplierLedgerService.js) — before /:id ───────────
// GET /suppliers/credit/pending?after=   accounts' queue
router.get('/credit/pending', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await credit.pending(req.user, req.query)) });
}));
// GET /suppliers/credit/owing   every supplier who owes us something
router.get('/credit/owing', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await credit.owing(req.user)) });
}));
// GET /suppliers/credit/by-order/:orderId?after=     an order's supplier credit (order page)
router.get('/credit/by-order/:orderId', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await credit.forOrder(req.user, req.params.orderId, req.query)) });
}));
// GET /suppliers/credit/by-product/:productId?after= a product's supplier credit (product page)
router.get('/credit/by-product/:productId', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await credit.forProduct(req.user, req.params.productId, req.query)) });
}));
// GET /suppliers/credit/products?q=   the product search on "Add credit entry"
router.get('/credit/products', asyncHandler(async (req, res) => {
  res.json({ success: true, products: await credit.productLookup(req.user, req.query.q) });
}));
// GET /suppliers/credit/report.csv?from=YYYY-MM-DD&to=YYYY-MM-DD
router.get('/credit/report.csv', asyncHandler(async (req, res) => {
  const csv = await credit.report(req.user, req.query, req);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="supplier-credit-${String(req.query.from).slice(0, 10)}-to-${String(req.query.to).slice(0, 10)}.csv"`);
  res.send(csv);
}));
// POST /suppliers/credit/claims { paymentRequestId, amount?, note? }   "Supplier must refund"
router.post('/credit/claims', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, entry: await credit.claimRefund(req.user, req.body?.paymentRequestId, req.body, req) });
}));
// POST /suppliers/credit/order-refunds — multipart: paymentRequestId, amount, date, method, reference, note?, formKey, proof (files)
//   "Supplier refunded" on the order: money a supplier gave back on one paid payment. Waits for accounts.
router.post('/credit/order-refunds', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, entry: await credit.recordOrderRefund(req.user, req.body || {}, req.files || [], req) });
}));
// GET /suppliers/credit/:entryId/files/:fileId — a refund's proof
router.get('/credit/:entryId/files/:fileId', asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await credit.getFile(req.user, req.params.entryId, req.params.fileId);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));
// POST /suppliers/credit/:entryId/approve|decline|cancel { note }
for (const action of ['approve', 'decline', 'cancel']) {
  router.post(`/credit/:entryId/${action}`, asyncHandler(async (req, res) => {
    res.json({ success: true, entry: await credit[action](req.user, req.params.entryId, req.body || {}, req) });
  }));
}

// POST /suppliers/credit/:entryId/edit { reason, rev, formKey, amount?, currency?, date?, reference?, note?, paymentRequestId? }
//   pending: changed in place; approved: a correction for the difference (both wait for accounts)
router.post('/credit/:entryId/edit', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await credit.edit(req.user, req.params.entryId, req.body || {}, req)) });
}));

router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, supplier: await suppliers.create(req.user, req.body, req) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, supplier: await suppliers.get(req.user, req.params.id) });
}));

// POST /suppliers/:id/account-number   the full number, once, logged ("X viewed …").
// A POST so it is never prefetched, cached or replayed by a link.
router.post('/:id/account-number', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await suppliers.revealAccount(req.user, req.params.id, req)) });
}));

router.put('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, supplier: await suppliers.update(req.user, req.params.id, req.body, req) });
}));

// GET /suppliers/:id/credit?after=   balance + history
router.get('/:id/credit', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await credit.forSupplier(req.user, req.params.id, req.query)) });
}));
// POST /suppliers/:id/credit/repayments { currency, amount, date, reference, note, formKey }
router.post('/:id/credit/repayments', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, entry: await credit.recordRepayment(req.user, req.params.id, req.body || {}, req) });
}));
// POST /suppliers/:id/credit/entries — multipart: type (credit_given|repaid|adjustment_up|adjustment_down),
//   currency?, amount, date, reason, reference?, paymentNumber?, orderId?, productIds? (JSON array), formKey, proof (files)
//   Supplier credit added straight from the Suppliers tab. Waits for accounts.
router.post('/:id/credit/entries', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentProof, handleAttachmentError, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, entry: await credit.addEntry(req.user, req.params.id, req.body || {}, req.files || [], req) });
}));
// POST /suppliers/:id/credit/write-offs { currency, amount, note, formKey }   admin only
router.post('/:id/credit/write-offs', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, entry: await credit.writeOff(req.user, req.params.id, req.body || {}, req) });
}));

// POST /suppliers/:id/active { active: boolean }
router.post('/:id/active', asyncHandler(async (req, res) => {
  res.json({ success: true, supplier: await suppliers.setActive(req.user, req.params.id, req.body?.active === true, req) });
}));

export default router;
