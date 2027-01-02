/**
 * /api/v1/hr/employees + /api/v1/hr/me — employee profiles.
 * Auth (protect → sessionVersion) and the HR rate limit are applied in
 * routes/hr/index.js; per-route access is middleware/hrAuth.js.
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { hrOrAdmin, requireEmployeeAccess, loadSelfEmployee } from '../../middleware/hrAuth.js';
import {
  listEmployees, createEmployee, updateEmployee, setOnboardingItem, shapeEmployee, employeeWithManager,
} from '../../services/hr/employeeService.js';
import { setupMany } from '../../services/hr/attendance/bulkSetup.js';
import { getChoices, setChoices } from '../../services/hr/notify/alertChoices.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { validateEmployeeLogin } from '../../validators/staff.validator.js';
import { searchStaffLogins, getEmployeeLogin, setEmployeeLogin, createEmployeeLogin } from '../../services/hr/employeeLogin.js';

const router = express.Router();

// The caller's own profile (the app's "Me" tab).
router.get('/me', loadSelfEmployee, (req, res) => {
  res.json({ success: true, employee: shapeEmployee(req.employee) });
});

router.get('/employees', hrOrAdmin, asyncHandler(async (req, res) => {
  const { status, team, q, cursor, limit } = req.query;
  res.json({ success: true, ...(await listEmployees({ status, team, q, cursor, limit })) });
}));

router.post('/employees', hrOrAdmin, asyncHandler(async (req, res) => {
  const employee = await createEmployee(req.user, req.body || {}, req);
  res.status(201).json({ success: true, employee });
}));

// { employeeIds, set: { shift?, shiftFrom?, workSites?, anywhereAllowed?, manualAttendance? }, reason }
router.post('/employees/attendance-setup', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await setupMany(req.user, req.body || {}, req)) });
}));

// Staff logins HR can link to a profile (the "Link login" picker).
router.get('/logins', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, items: await searchStaffLogins(req.query.q) });
}));

router.get('/employees/:employeeId', requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  res.json({ success: true, employee: await employeeWithManager(shapeEmployee(req.employee)) });
}));

router.patch('/employees/:employeeId', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  const { rev, reason, ...input } = req.body || {};
  const employee = await updateEmployee(req.user, req.employee._id, input, { rev, reason, req });
  res.json({ success: true, employee });
}));

// { clock?, team?, tasks?, news? } — the optional phone alerts of an admin or HR person.
router.get('/employees/:employeeId/alerts', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  res.json({ success: true, alerts: await getChoices(req.user, req.employee) });
}));
router.put('/employees/:employeeId/alerts', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  res.json({ success: true, alerts: await setChoices(req.user, req.employee, req.body || {}, req) });
}));

router.get('/employees/:employeeId/login', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  res.json({ success: true, login: await getEmployeeLogin(req.employee) });
}));

// { username, password, team?, isHead?, subRole?, phone?, rev } — make a login and link it.
router.post('/employees/:employeeId/login', hrOrAdmin, requireEmployeeAccess('profile'), validateEmployeeLogin, validateRequest, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, ...(await createEmployeeLogin(req.user, req.employee, req.body, req)) });
}));

// { user: <login id> | null, rev, reason? } — link, change or unlink the app login.
router.put('/employees/:employeeId/login', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  const { user, rev, reason } = req.body || {};
  res.json({ success: true, ...(await setEmployeeLogin(req.user, req.employee._id, { user, rev, reason }, req)) });
}));

router.put('/employees/:employeeId/onboarding/:key', hrOrAdmin, requireEmployeeAccess('profile'), asyncHandler(async (req, res) => {
  const employee = await setOnboardingItem(req.user, req.employee._id, req.params.key, req.body?.done === true, req);
  res.json({ success: true, employee });
}));

export default router;
