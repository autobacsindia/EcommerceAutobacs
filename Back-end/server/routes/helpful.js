/**
 * "Was this helpful?" on the storefront's FAQs and chat.
 *
 *   POST /helpful           public: one Yes / No, with an optional comment
 *   GET  /helpful/summary   GTM + admin: Yes / No totals
 *   GET  /helpful/comments  GTM + admin: comments, newest first (cursor pages)
 */
import express from 'express';
import { body, query } from 'express-validator';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, adminOrTeams } from '../middleware/authMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { adminRouteRateLimit, helpfulVoteRateLimit } from '../middleware/rateLimitMiddleware.js';
import { HELPFUL_COMMENT_MAX, HELPFUL_ITEMS, HELPFUL_VOTER_RE } from '../config/helpfulFeedback.js';
import { helpfulComments, helpfulSummary, recordHelpfulVote } from '../services/helpfulFeedbackService.js';

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// Whole-body checks: a field validator would test each element of an array one by one.
router.post('/', helpfulVoteRateLimit, [
  body().custom((b) => HELPFUL_ITEMS.includes(b?.item)).withMessage('Unknown question'),
  body().custom((b) => typeof b?.helpful === 'boolean').withMessage('Answer yes or no'),
  body().custom((b) => typeof b?.voter === 'string' && HELPFUL_VOTER_RE.test(b.voter)).withMessage('Invalid request'),
  body().custom((b) => b?.comment === undefined || (typeof b.comment === 'string' && b.comment.length <= HELPFUL_COMMENT_MAX))
    .withMessage(`Keep the comment under ${HELPFUL_COMMENT_MAX} characters`),
], validateRequest, asyncHandler(async (req, res) => {
  const { item, helpful, voter, comment } = req.body;
  await recordHelpfulVote({ item, helpful, voter, comment });
  res.json({ success: true });
}));

// The same people who answer product questions, on the same page.
const readers = [protect, adminRouteRateLimit, adminOrTeams('sales')];

router.get('/summary', readers, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await helpfulSummary() });
}));

router.get('/comments', readers, [
  query('cursor').optional().isString().isLength({ max: 300 }),
], validateRequest, asyncHandler(async (req, res) => {
  const page = await helpfulComments(req.query.cursor);
  res.json({ success: true, data: page.items, nextCursor: page.nextCursor });
}));

export default router;
