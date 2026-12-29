/**
 * /api/v1/hr — the old overtime routes, kept only so RV Team versions already
 * on staff phones get a clean answer (services/hr/attendance/noOvertime.js).
 *
 *   GET  /overtime/pending                                an empty list
 *   POST /attendance/:dayId/overtime/decide               410, nothing changes
 *   POST /employees/:employeeId/attendance/:date/overtime 410, nothing changes
 */
import express from 'express';
import { OVERTIME_OFF_MESSAGE } from '../../services/hr/attendance/noOvertime.js';

const router = express.Router();

router.get('/overtime/pending', (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, items: [], nextCursor: null });
});

const gone = (req, res) => res.status(410).json({ success: false, message: OVERTIME_OFF_MESSAGE });
router.post('/attendance/:dayId/overtime/decide', gone);
router.post('/employees/:employeeId/attendance/:date/overtime', gone);

export default router;
