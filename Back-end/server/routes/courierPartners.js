import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  concurrentUploadGuard, attachmentSizeGuard, uploadPaymentRequestFiles, uploadCourierExpenseFiles, uploadCourierQr, handleAttachmentError,
} from '../middleware/uploadMiddleware.js';
import * as partners from '../services/courierPartnerService.js';
import * as pr from '../services/paymentRequestService.js';
import * as expenses from '../services/courierExpenseService.js';

/**
 * Courier partners and what we owe them (/api/v1/courier-partners), kept apart from
 * suppliers. Who may do what is decided in the services on every call:
 *   partners: procurement, operations, admin manage; accounts views
 *     (services/courierPartnerService.js).
 *   payments: recorded by procurement / operations, approved by accounts, paid by the
 *     admin — ordinary payment requests (approve / hold / pay at /payment-requests/:id/*,
 *     several at once at POST /payment-requests/pay-batch).
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
// Bank details: never cached by a browser or proxy.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /courier-partners?q=&prefix=&status=active|inactive|all&sort=name|newest&after=
//   Each partner carries what we owe it (`totals`): one aggregate for the page.
router.get('/', asyncHandler(async (req, res) => {
  const page = await partners.list(req.user, req.query);
  const totals = await pr.courierTotals(req.user, page.partners.map((p) => p.id));
  res.json({ success: true, ...page, partners: page.partners.map((p) => ({ ...p, totals: totals.get(p.id) })) });
}));

// GET /courier-partners/payments?tab=pending|waiting|approved|on_hold|paid|closed|incomplete|all
//   &partner=&q=&from=&to=&min=&max=&sort=newest|oldest|amount_desc|amount_asc&cursor=
router.get('/payments', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await pr.courierPayments(req.user, req.query)) });
}));

// POST /courier-partners/expenses — multipart: courierPartnerId?, amount?, orderId?, paid (true|false),
//   paidOn? (YYYY-MM-DD), method?, reference?, description?, clientId, team? (admin), bill, proof
//   Payments → Courier expenses. Every field is optional; without a partner or an amount it
//   is kept as "Details missing" and completed with the PUT below.
router.post('/expenses', concurrentUploadGuard, attachmentSizeGuard, uploadCourierExpenseFiles, handleAttachmentError, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, request: await expenses.record(req.user, req.body || {}, req.files || {}, req) });
}));

// PUT /courier-partners/expenses/:id — the same fields (one left out keeps its value), rev, formKey,
//   and reason once it has gone to accounts
router.put('/expenses/:id', concurrentUploadGuard, attachmentSizeGuard, uploadCourierExpenseFiles, handleAttachmentError, asyncHandler(async (req, res) => {
  res.json({ success: true, request: await expenses.edit(req.user, req.params.id, req.body || {}, req.files || {}, req) });
}));

// GET /courier-partners/to-pay — admin / accounts: one row per partner with approved payments
router.get('/to-pay', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await pr.courierPayGroups(req.user)) });
}));

// GET /courier-partners/to-pay/:id — that partner's approved and held payments
router.get('/to-pay/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, group: await pr.courierPayGroup(req.user, req.params.id) });
}));

router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, partner: await partners.create(req.user, req.body || {}, req) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const partner = await partners.get(req.user, req.params.id);
  const totals = await pr.courierTotals(req.user, [partner.id]);
  res.json({ success: true, partner: { ...partner, totals: totals.get(partner.id) } });
}));

router.put('/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, partner: await partners.update(req.user, req.params.id, req.body || {}, req) });
}));

// POST /courier-partners/:id/active { active: boolean }
router.post('/:id/active', asyncHandler(async (req, res) => {
  res.json({ success: true, partner: await partners.setActive(req.user, req.params.id, req.body?.active === true, req) });
}));

// POST /courier-partners/:id/qr — multipart: qr (one photo), reason (accounts)
//   Save / replace their payment QR; QR becomes how we pay them.
router.post('/:id/qr', concurrentUploadGuard, attachmentSizeGuard, uploadCourierQr, handleAttachmentError, asyncHandler(async (req, res) => {
  res.json({ success: true, partner: await partners.setQr(req.user, req.params.id, req.files?.qr?.[0], req.body || {}, req) });
}));

// GET /courier-partners/:id/qr — the saved QR picture
router.get('/:id/qr', asyncHandler(async (req, res) => {
  const { buffer, contentType, name } = await partners.getQr(req.user, req.params.id);
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${String(name).replace(/[^\w.-]+/g, '_')}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}));

// POST /courier-partners/:id/payments — multipart: amount (₹), description, clientId, team? (admin), bill (files)
//   Record a payment owed to this partner. It waits for accounts to approve.
router.post('/:id/payments', concurrentUploadGuard, attachmentSizeGuard, uploadPaymentRequestFiles, handleAttachmentError, asyncHandler(async (req, res) => {
  const input = { ...(req.body || {}), courierPartnerId: req.params.id, currency: 'INR' };
  delete input.supplierId;
  delete input.payee;
  delete input.category;
  res.status(201).json({ success: true, request: await pr.createExpense(req.user, input, req.files || {}, req) });
}));

export default router;
