/**
 * Resignation / exit (services/hr/exit/exitService.js). HR/admin only;
 * status changes only, nothing here deletes.
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { hrOrAdmin, requireEmployeeAccess } from '../../middleware/hrAuth.js';
import {
  recordExit, updateExit, withdrawExit, completeExit, exitForEmployee, listExits,
} from '../../services/hr/exit/exitService.js';
import { rejoin } from '../../services/hr/exit/rejoin.js';

const router = express.Router();
const noStore = (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };

router.get('/exits', hrOrAdmin, noStore, asyncHandler(async (req, res) => {
  const { status, cursor, limit } = req.query;
  res.json({ success: true, ...(await listExits({ status: status === 'all' ? 'all' : 'open', cursor, limit })) });
}));

router.get('/employees/:employeeId/exit', hrOrAdmin, requireEmployeeAccess('profile'), noStore, asyncHandler(async (req, res) => {
  res.json({ success: true, exit: await exitForEmployee(req.employee._id) });
}));

// { type, resignedOn, lastDay, reason, assets? }
router.post('/employees/:employeeId/exit', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, exit: await recordExit(req.user, req.employee, req.body || {}, { req }) });
}));

// { rejoinDate, reason } — someone who left comes back to the same record.
router.post('/employees/:employeeId/rejoin', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  res.json({ success: true, employee: await rejoin(req.user, req.employee, req.body || {}, { req }) });
}));

// { rev, lastDay?, assets?, reason }
router.patch('/exits/:id', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, exit: await updateExit(req.user, req.params.id, req.body || {}, { req }) });
}));

router.post('/exits/:id/withdraw', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await withdrawExit(req.user, req.params.id, req.body || {}, { req })) });
}));

router.post('/exits/:id/complete', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await completeExit(req.user, req.params.id, req.body || {}, { req })) });
}));

export default router;
