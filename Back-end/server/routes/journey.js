/**
 * Customer behaviour, signed-in side (services/journey/*).
 *   POST /journey/link { visit }   the shopper's own open visit → their account. Kept only
 *                                  if they agreed to be remembered.
 */
import express from 'express';
import asyncHandler from '../middleware/asyncHandler.js';
import { protect } from '../middleware/authMiddleware.js';
import { isJourneyOn, linkAccount } from '../services/journey/journeyService.js';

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

export default router;
