/**
 * Carkart, our wholesale shop, for bulk buyers in the Partner app. Mounted at
 * /api/v1/partner/shop by routes/partner.js, which sets `Cache-Control: private,
 * no-store` and answers PartnerErrors.
 *
 * Every route here needs a signed-in, approved account with the buyer role, checked
 * on the server on each request: a warehouse-only partner gets 403 and never sees a
 * trade price. Suspended buyers can still read their quotes and orders.
 */
import express from 'express';
import asyncHandler from '../middleware/asyncHandler.js';
import { rateLimit } from '../middleware/rate-limit/index.js';
import { protectSupplier, requireSupplierRole, requireSupplierStatus } from '../middleware/supplierAuth.js';
import { SUPPLIER_ACCOUNT_STATUS as S } from '../repositories/supplierAccountRepository.js';
import * as catalogue from '../services/supplierPortal/shop/catalogue.js';
import * as cart from '../services/supplierPortal/shop/cart.js';
import * as orders from '../services/supplierPortal/shop/orders.js';
import * as quotes from '../services/partnerQuotationService.js';

const router = express.Router();
const ok = (res, body, status = 200) => res.status(status).json({ success: true, ...body });
const sid = (req) => req.supplier._id;

// Signed in first, so the search limit can be per account and not per shared office network.
router.use(protectSupplier, requireSupplierRole('buyer'));
const buy = requireSupplierStatus(S.APPROVED);
const read = requireSupplierStatus(S.APPROVED, S.SUSPENDED);
const searchLimit = rateLimit({ windowMs: 60 * 1000, max: 60, message: 'Too many searches. Please slow down.', keyGenerator: (req) => `partner:shop:search:${sid(req)}` });

router.get('/products', buy, searchLimit, asyncHandler(async (req, res) => ok(res, await catalogue.list(req.query))));
router.get('/products/:id', buy, asyncHandler(async (req, res) => ok(res, { product: await catalogue.get(req.params.id) })));

router.get('/cart', buy, asyncHandler(async (req, res) => ok(res, await cart.get(sid(req)))));
router.put('/cart/items', buy, asyncHandler(async (req, res) => ok(res, await cart.setItem(sid(req), req.body))));
router.delete('/cart', buy, asyncHandler(async (req, res) => ok(res, await cart.clear(sid(req)))));

// ── Send the cart → a quotation; sales answers; the buyer accepts → a B2B order ──
const sendLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: 'Too many orders at once. Try again in a few minutes.', keyGenerator: (req) => `partner:shop:send:${sid(req)}` });
router.get('/send-details', buy, asyncHandler(async (req, res) => ok(res, await quotes.sendDetails(sid(req)))));
router.post('/send', buy, sendLimit, asyncHandler(async (req, res) => {
  const out = await quotes.sendOrder(sid(req), req.body, req);
  ok(res, out, out.replayed ? 200 : 201);
}));
router.get('/quotes', read, asyncHandler(async (req, res) => ok(res, await quotes.listForBuyer(sid(req), { cursor: req.query.cursor }))));
router.get('/quotes/:id', read, asyncHandler(async (req, res) => ok(res, { quote: await quotes.getForBuyer(sid(req), req.params.id) })));
router.post('/quotes/:id/accept', buy, sendLimit, asyncHandler(async (req, res) => {
  const out = await quotes.acceptForBuyer(sid(req), req.params.id, req.body, req);
  ok(res, out, out.replayed ? 200 : 201);
}));

router.get('/orders', read, asyncHandler(async (req, res) => ok(res, await orders.list(sid(req), { cursor: req.query.cursor }))));
router.get('/orders/:id', read, asyncHandler(async (req, res) => ok(res, { order: await orders.get(sid(req), req.params.id) })));
router.post('/orders/:id/again', buy, asyncHandler(async (req, res) => ok(res, await orders.again(sid(req), req.params.id))));
// A 5-minute private link the phone opens in its browser; `file` streams the same PDF.
router.get('/orders/:id/invoice', read, asyncHandler(async (req, res) => ok(res, await orders.invoiceLink(sid(req), req.params.id))));
router.get('/orders/:id/invoice/file', read, asyncHandler(async (req, res) => {
  const { buffer, name } = await orders.invoiceFile(sid(req), req.params.id);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name.replace(/[^\w. -]/g, '_')}"` });
  res.send(buffer);
}));

export default router;
