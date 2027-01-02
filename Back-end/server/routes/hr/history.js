/**
 * /api/v1/hr/history — who changed what in HR, and when. Read only: the log is
 * append-only (models/hr/HrAuditLog.js). HR and admins only, never a team head
 * or the employee: a row can describe pay, a resignation or a face check.
 *
 *   GET /history?employee=&cursor=&limit=
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { hrOrAdmin } from '../../middleware/hrAuth.js';
import { listHrHistory } from '../../services/hr/history.js';

const router = express.Router();

router.get('/history', hrOrAdmin, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { employee, cursor, limit } = req.query;
  res.json({ success: true, ...(await listHrHistory({ employee, cursor, limit })) });
}));

export default router;
