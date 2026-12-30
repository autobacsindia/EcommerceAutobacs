import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  approve, listAll, listMine, matchForForm, mayDecide, maySubmit, ordersFor, reject, submit,
} from '../services/orderClaimService.js';

/**
 * Order claims (/api/v1/order-claims): a GTM seller claims a website order they
 * handled; the marketing head or an admin decides. Who may do what is checked in
 * services/orderClaimService.js on every call.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /order-claims/policy — what this person may do
router.get('/policy', (req, res) => {
  res.json({ success: true, canSubmit: maySubmit(req.user), canDecide: mayDecide(req.user) });
});

// POST /order-claims/match { orderRef?, phone? } — the real orders these details name
// (a POST so a customer's phone number never sits in a URL or a log)
router.post('/match', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await matchForForm(req.user, req.body || {})) });
}));

// POST /order-claims { claimId, customerName?, customerPhone?, customerEmail?, orderRef?, note?, orderId? }
router.post('/', asyncHandler(async (req, res) => {
  const { claim, created } = await submit(req.user, req.body || {}, req);
  res.status(created ? 201 : 200).json({ success: true, claim });
}));

// GET /order-claims/mine?status=&cursor=
router.get('/mine', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listMine(req.user, req.query)) });
}));

// GET /order-claims?status=&cursor= — everyone's (marketing head, admin)
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listAll(req.user, req.query)) });
}));

// POST /order-claims/:id/orders { search? } — the orders to choose from, with the points each would give
router.post('/:id/orders', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await ordersFor(req.user, req.params.id, req.body || {})) });
}));

// POST /order-claims/:id/approve { orderId }
router.post('/:id/approve', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await approve(req.user, req.params.id, req.body || {}, req)) });
}));

// POST /order-claims/:id/reject { reason }
router.post('/:id/reject', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await reject(req.user, req.params.id, req.body || {}, req)) });
}));

export default router;
