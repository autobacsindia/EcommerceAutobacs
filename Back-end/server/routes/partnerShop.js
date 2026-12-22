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

const router = express.Router();
const ok = (res, body, status = 200) => res.status(status).json({ success: true, ...body });
const sid = (req) => req.supplier._id;

// Signed in first, so the search limit can be per account and not per shared office network.
router.use(protectSupplier, requireSupplierRole('buyer'));
const buy = requireSupplierStatus(S.APPROVED);
const searchLimit = rateLimit({ windowMs: 60 * 1000, max: 60, message: 'Too many searches. Please slow down.', keyGenerator: (req) => `partner:shop:search:${sid(req)}` });

router.get('/products', buy, searchLimit, asyncHandler(async (req, res) => ok(res, await catalogue.list(req.query))));
router.get('/products/:id', buy, asyncHandler(async (req, res) => ok(res, { product: await catalogue.get(req.params.id) })));

router.get('/cart', buy, asyncHandler(async (req, res) => ok(res, await cart.get(sid(req)))));
router.put('/cart/items', buy, asyncHandler(async (req, res) => ok(res, await cart.setItem(sid(req), req.body))));
router.delete('/cart', buy, asyncHandler(async (req, res) => ok(res, await cart.clear(sid(req)))));

export default router;
