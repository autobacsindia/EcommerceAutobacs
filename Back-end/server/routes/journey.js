/**
 * Customer behaviour, signed-in side (services/journey/*).
 *   POST /journey/link { visit }   the shopper's own open visit → their account. Kept only
 *                                  if they agreed to be remembered.
 *   GET  /journey/report     totals, funnel, lists and advice: admin, marketing, Developer head
 *   GET  /journey/products   which products people look at: same people
 *   GET  /journey/history    the saved daily totals: same people
 *   GET  /journey/visits     single visits step by step, without names: admin and marketing head
 *   GET  /journey/customers  named customers who did not finish: admin and marketing head
 */
import express from 'express';
import asyncHandler from '../middleware/asyncHandler.js';
import { admin, protect } from '../middleware/authMiddleware.js';
import { isJourneyOn, linkAccount } from '../services/journey/journeyService.js';
import { canSeeCustomers, canSeeReport, getCustomers, getHistory, getProductVisits, getReport, getVisits } from '../services/journey/reportService.js';

const router = express.Router();

router.post('/link', protect, asyncHandler(async (req, res) => {
  const { visit } = req.body ?? {};
  if (typeof visit !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(visit)) {
    return res.status(400).json({ success: false, message: 'Invalid visit' });
  }
  // Staff are not shoppers. Redis being down only means this visit stays anonymous.
  const linked = req.user.role === 'customer' && (await isJourneyOn())
    ? await linkAccount(visit, req.user._id).catch(() => false)
    : false;
  return res.json({ success: true, linked });
}));

/** Admins keep the full admin gate; staff are let in by `may`. */
const only = (may) => (req, res, next) => {
  if (req.user?.role === 'admin') return admin(req, res, next);
  return may(req.user) ? next() : res.status(403).json({ success: false, message: 'Not authorized' });
};
const send = (read) => asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, data: await read(req.query, req.user) });
});

router.get('/report', protect, only(canSeeReport), send(async (query, user) => ({
  ...await getReport(query), seesCustomers: canSeeCustomers(user), // per person, so never in the shared cache
})));
router.get('/products', protect, only(canSeeReport), send((query) => getProductVisits(query)));
router.get('/history', protect, only(canSeeReport), send((query) => getHistory(query)));
router.get('/visits', protect, only(canSeeCustomers), send((query) => getVisits(query)));
router.get('/customers', protect, only(canSeeCustomers), send(async (query) => ({ customers: await getCustomers(query) })));

export default router;
