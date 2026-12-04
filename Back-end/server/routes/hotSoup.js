import express from 'express';
import { body, query, param } from 'express-validator';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin, admin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { STAFF_TEAM_VALUES } from '../config/staff.js';
import { HEAT_LEVELS, SOUP_SOURCES } from '../config/hotSoup.js';
import { FOLLOWUP_REASON_CODES, FOLLOWUP_NOTE_MAX } from '../config/followUp.js';
import { mySoup, board, trend, assignSoup, PAGE_MAX } from '../services/hotSoup/board.js';
import auditLogger from '../services/auditLogger.js';
import { giveReason, delayView } from '../services/followUp/records.js';

/**
 * Hot soup (/api/v1/staff/hot-soup). Mounted in routes/index.js BEFORE the
 * /staff router, so it carries its own gate: per-user rate limit, a valid
 * session (401) and active staff or an admin (403). The board and trend are
 * admin (everything) or a team head (own team only); anyone else gets 403.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
// Per-user data: never cached by a browser or the edge under a shared key.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// @route GET /staff/hot-soup/me — what I hold right now, hottest first
router.get('/me', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await mySoup(req.user)) });
}));

// @route GET /staff/hot-soup/board?team=&subject=&heat=&person=&holder=unassigned&cursor=&limit=
// team 'unassigned' (or the old 'admins') = only items nobody holds.
router.get('/board', [
  query('team').optional().isIn([...STAFF_TEAM_VALUES, 'unassigned', 'admins']),
  query('holder').optional().isIn(['unassigned']),
  query('subject').optional().isIn(Object.keys(SOUP_SOURCES)),
  query('heat').optional().isIn(HEAT_LEVELS),
  query('person').optional().isMongoId(),
  query('cursor').optional().isString().isLength({ max: 400 }),
  query('limit').optional().isInt({ min: 1, max: PAGE_MAX }).toInt(),
], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await board(req.user, req.query)) });
}));

// @route GET /staff/hot-soup/trend?days=7|30&team=
router.get('/trend', [
  query('days').optional().isIn(['7', '30']),
  query('team').optional().isIn([...STAFF_TEAM_VALUES, 'admins']),
], validateRequest, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await trend(req.user, req.query)) });
}));

// @route POST /staff/hot-soup/assign { key, user } — admin only: give an unassigned
// (or team-held) item to a staff member. Audited: on the row and in the audit log.
router.post('/assign', admin, [
  body('key').isString().isLength({ min: 1, max: 160 }),
  body('user').isMongoId(),
], validateRequest, asyncHandler(async (req, res) => {
  const { item, row, from } = await assignSoup(req.user, { key: req.body.key, userId: req.body.user });
  await auditLogger.logAction(req, 'UPDATE', 'HotSoupAssignment', row._id, {
    key: req.body.key, from: { id: from.id, name: from.name, source: from.source }, to: { id: item.owner.id, name: item.owner.name, team: item.owner.team },
  });
  res.json({ success: true, item });
}));

// @route POST /staff/hot-soup/:id/reason { code, note?, nextAt? } — why it is late, and the next step
router.post('/:id/reason', [
  param('id').isMongoId(),
  body('code').isIn(FOLLOWUP_REASON_CODES),
  body('note').optional().isString().isLength({ max: FOLLOWUP_NOTE_MAX }),
  body('nextAt').optional({ values: 'falsy' }).isISO8601(),
], validateRequest, asyncHandler(async (req, res) => {
  const row = await giveReason(req.user, req.params.id, { code: req.body.code, note: req.body.note, nextAt: req.body.nextAt });
  res.json({ success: true, delay: delayView(row) });
}));

export default router;
