import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect } from '../middleware/authMiddleware.js';
import { listInbox, markRead } from '../services/appPush/appInboxService.js';

/**
 * The customer app's notification list (/api/v1/app-inbox). Signed-in only; a
 * customer only ever sees and changes their own rows (every query filters on
 * req.user._id). Per-user data, so never cached anywhere.
 */
const router = express.Router();
router.use(protect);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

// GET /app-inbox?cursor=<id>&limit=<1..50>  → { items, nextCursor, unread }
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listInbox(req.user._id, { cursor: req.query.cursor, limit: req.query.limit })) });
}));

// POST /app-inbox/read { ids: [...] } | { all: true }  → { updated, unread }
router.post('/read', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await markRead(req.user._id, req.body || {})) });
}));

export default router;
