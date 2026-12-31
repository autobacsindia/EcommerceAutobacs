/**
 * /api/v1/hr — leave, holidays and employee documents (docs/ADR-hr-system.md §4).
 * `protect` (token + sessionVersion) and the HR rate limit run in routes/hr/index.js;
 * every route here adds its own role check from middleware/hrAuth.js.
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import {
  hrOrAdmin, requireEmployeeAccess, loadSelfEmployee, isHrOrAdmin, isAdminUser, isActiveStaffUser,
} from '../../middleware/hrAuth.js';
import {
  listLeaveTypes, createLeaveType, updateLeaveType, seedDefaultLeaveTypes,
} from '../../services/hr/leave/types.js';
import { homeDaysForMany } from '../../services/hr/leave/homeDays.js';
import { listHolidays, createHoliday, deleteHoliday, updateHoliday, leaveOnHoliday } from '../../services/hr/leave/holidays.js';
import {
  getBalances, adjustBalance, yearlyGrant, monthlyGrant, yearEndClose, yearEndPreview, ledgerFor,
} from '../../services/hr/leave/balances.js';
import {
  applyLeave, cancelLeave, decideLeave, leaveInbox, listEmployeeLeave, getLeaveRequest, previewTeamClash, attachCertificate,
} from '../../services/hr/leave/requests.js';
import {
  applyOnDuty, decideOnDuty, cancelOnDuty, onDutyInbox, listEmployeeOnDuty, getOnDutyRequest,
} from '../../services/hr/leave/onDuty.js';
import {
  applyEarlyLeave, cancelEarlyLeave, decideEarlyLeave, earlyLeaveInbox, earlyLeaveOptions, getEarlyLeave, listEmployeeEarlyLeave,
} from '../../services/hr/leave/earlyLeave.js';
import { istToday, yearOf } from '../../services/hr/leave/calendar.js';
import {
  compOffSummary, manualCompOff, compOffBalances, runCompOff,
} from '../../services/hr/leave/compOff.js';
import {
  uploadHrDocument, uploadDocument, listDocuments, documentUrl, deleteDocument,
} from '../../services/hr/documents/index.js';

const router = express.Router();

/** Staff (active) or admin — the people who use the HR app. Customers get 403. */
const staffOrAdmin = (req, res, next) => {
  if (isAdminUser(req.user) || isActiveStaffUser(req.user)) return next();
  return res.status(403).json({ success: false, message: 'Only staff can do this' });
};
const yearParam = (req) => (req.query.year === undefined ? yearOf(istToday()) : Number(req.query.year));
const pageOpts = (req) => ({ cursor: req.query.cursor, limit: req.query.limit });

// ── Leave types ───────────────────────────────────────────────────────────────
router.get('/leave-types', staffOrAdmin, asyncHandler(async (req, res) => {
  // Employees see the active types they can apply for; HR/admin see all.
  const items = await listLeaveTypes({ activeOnly: !isHrOrAdmin(req.user) });
  res.json({ success: true, items, nextCursor: null });
}));
router.post('/leave-types', hrOrAdmin, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, leaveType: await createLeaveType(req.user, req.body || {}, req) });
}));
router.post('/leave-types/seed-defaults', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await seedDefaultLeaveTypes(req.user, req)) });
}));
router.patch('/leave-types/:id', hrOrAdmin, asyncHandler(async (req, res) => {
  const { rev, reason, ...input } = req.body || {};
  res.json({ success: true, leaveType: await updateLeaveType(req.user, req.params.id, input, { rev, reason, req }) });
}));

// ── Holidays ──────────────────────────────────────────────────────────────────
router.get('/holidays', staffOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listHolidays({ year: yearParam(req), home: req.query.home === 'true', ...pageOpts(req) })) });
}));
router.post('/holidays', hrOrAdmin, asyncHandler(async (req, res) => {
  const holiday = await createHoliday(req.user, req.body || {}, req);
  res.status(201).json({ success: true, holiday, onLeave: await leaveOnHoliday(holiday) });
}));
router.patch('/holidays/:id', hrOrAdmin, asyncHandler(async (req, res) => {
  const holiday = await updateHoliday(req.user, req.params.id, req.body || {}, req);
  res.json({ success: true, holiday, onLeave: await leaveOnHoliday(holiday) });
}));
router.delete('/holidays/:id', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, holiday: await deleteHoliday(req.user, req.params.id, req) });
}));

// ── My leave (the app) ────────────────────────────────────────────────────────
router.get('/me/leave/balances', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, items: await getBalances(req.employee._id, yearParam(req)), nextCursor: null });
}));
router.get('/me/leave', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listEmployeeLeave(req.employee._id, pageOpts(req))) });
}));
// Before submit: is anyone else in my team off on these days? (Read-only; the
// server re-decides at submit and at every approval.)
router.get('/me/leave/team-clash', loadSelfEmployee, asyncHandler(async (req, res) => {
  const q = req.query;
  const flag = (v) => (v === undefined ? undefined : v === 'true');
  res.json({
    success: true,
    ...(await previewTeamClash(req.employee, {
      leaveType: q.leaveType, from: q.from, to: q.to, firstHalfOnly: flag(q.firstHalfOnly), secondHalfOnly: flag(q.secondHalfOnly),
    })),
  });
}));
// My comp-off: balance + each credit with the day worked and its expiry date.
router.get('/me/comp-off', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await compOffSummary(req.employee._id)) });
}));
router.post('/me/leave', loadSelfEmployee, asyncHandler(async (req, res) => {
  const { request, replay } = await applyLeave(req.user, req.employee, req.body || {}, { req });
  res.status(replay ? 200 : 201).json({ success: true, request, replay });
}));
// Medical certificate (PDF or photo, field `file`) for one of my waiting requests.
router.post('/me/leave/:id/certificate', loadSelfEmployee, uploadHrDocument, asyncHandler(async (req, res) => {
  res.json({ success: true, request: await attachCertificate(req.user, req.params.id, req.file, { selfEmployee: req.employee, req }) });
}));
router.post('/me/leave/:id/cancel', loadSelfEmployee, asyncHandler(async (req, res) => {
  const result = await cancelLeave(req.user, req.params.id, { reason: req.body?.reason, req });
  res.json({ success: true, ...result });
}));

// ── One employee's leave (HR/admin; head for own team; self) ─────────────────
router.get('/employees/:employeeId/leave/balances', requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, items: await getBalances(req.employee._id, yearParam(req)), nextCursor: null });
}));
router.get('/employees/:employeeId/leave/ledger', requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, items: await ledgerFor(req.employee._id, yearParam(req)), nextCursor: null });
}));
router.get('/employees/:employeeId/leave', requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listEmployeeLeave(req.employee._id, pageOpts(req))) });
}));
router.post('/employees/:employeeId/leave', hrOrAdmin, requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  const { request, replay } = await applyLeave(req.user, req.employee, req.body || {}, { onBehalf: true, req });
  res.status(replay ? 200 : 201).json({ success: true, request, replay });
}));
router.post('/employees/:employeeId/leave/adjust', hrOrAdmin, requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await adjustBalance(req.user, req.employee, req.body || {}, req)) });
}));

// ── Comp-off (HR) ─────────────────────────────────────────────────────────────
router.get('/employees/:employeeId/comp-off', requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await compOffSummary(req.employee._id)) });
}));
// Grant (halfDays 1|2) or revoke (-1|-2) for one worked day, with a reason.
router.post('/employees/:employeeId/comp-off', hrOrAdmin, requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  const { entry, replay } = await manualCompOff(req.user, req.employee, req.body || {}, { req });
  res.status(replay ? 200 : 201).json({ success: true, entry, replay, summary: await compOffSummary(req.employee._id) });
}));
router.get('/comp-off/balances', hrOrAdmin, asyncHandler(async (req, res) => {
  const out = await compOffBalances();
  res.json({ success: true, ...out, nextCursor: null });
}));
// Run the nightly comp-off reconcile + expiry now (idempotent).
router.post('/comp-off/run', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await runCompOff()) });
}));

// ── Decisions ─────────────────────────────────────────────────────────────────
router.get('/leave/inbox', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await leaveInbox(req.user, pageOpts(req))) });
}));
router.post('/leave/grants', hrOrAdmin, asyncHandler(async (req, res) => {
  const { year, month } = req.body || {};
  const result = month !== undefined ? await monthlyGrant(month) : await yearlyGrant(year);
  res.json({ success: true, ...result });
}));
// Dry run first: per employee/type, before → carried / lapsed. Writes nothing.
router.get('/leave/year-end/preview', hrOrAdmin, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await yearEndPreview(req.query.year)) });
}));
router.post('/leave/year-end', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await yearEndClose(req.body?.year, { actor: req.user, req })) });
}));
router.get('/leave/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, request: await getLeaveRequest(req.user, req.params.id) });
}));
router.post('/leave/:id/decide', asyncHandler(async (req, res) => {
  const { decision, note, rev } = req.body || {};
  res.json({ success: true, ...(await decideLeave(req.user, req.params.id, { decision, note, rev }, { req })) });
}));
router.post('/leave/:id/certificate', hrOrAdmin, uploadHrDocument, asyncHandler(async (req, res) => {
  res.json({ success: true, request: await attachCertificate(req.user, req.params.id, req.file, { req }) });
}));
router.post('/leave/:id/cancel', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await cancelLeave(req.user, req.params.id, { asHr: true, reason: req.body?.reason, req })) });
}));

// ── On-duty (work away from the office; counts as present) ────────────────────
// Same people and rules as leave: self, the team head for their team, HR/admin.
router.get('/me/on-duty', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listEmployeeOnDuty(req.employee._id, pageOpts(req))) });
}));
router.post('/me/on-duty', loadSelfEmployee, asyncHandler(async (req, res) => {
  const { request, replay } = await applyOnDuty(req.user, req.employee, req.body || {}, { req });
  res.status(replay ? 200 : 201).json({ success: true, request, replay });
}));
router.post('/me/on-duty/:id/cancel', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await cancelOnDuty(req.user, req.params.id, { reason: req.body?.reason, req })) });
}));
router.get('/employees/:employeeId/on-duty', requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listEmployeeOnDuty(req.employee._id, pageOpts(req))) });
}));
router.post('/employees/:employeeId/on-duty', hrOrAdmin, requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  const { request, replay } = await applyOnDuty(req.user, req.employee, req.body || {}, { onBehalf: true, req });
  res.status(replay ? 200 : 201).json({ success: true, request, replay });
}));
// Home days for several people at once: { batchId, employeeIds, from, to, reason }.
router.post('/on-duty/home-days', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await homeDaysForMany(req.user, req.body || {}, req)) });
}));
router.get('/on-duty/inbox', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await onDutyInbox(req.user, pageOpts(req))) });
}));
router.get('/on-duty/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, request: await getOnDutyRequest(req.user, req.params.id) });
}));
router.post('/on-duty/:id/decide', asyncHandler(async (req, res) => {
  const { decision, note, rev } = req.body || {};
  res.json({ success: true, ...(await decideOnDuty(req.user, req.params.id, { decision, note, rev }, { req })) });
}));
router.post('/on-duty/:id/cancel', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await cancelOnDuty(req.user, req.params.id, { asHr: true, reason: req.body?.reason, req })) });
}));

// ── Leave early (go home up to a set time before closing; no early mark) ──────
// One answer: the team head, or HR for anyone. `options` = what the form may offer that day.
router.get('/me/early-leave/options', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, options: await earlyLeaveOptions(req.employee, req.query.date === undefined ? istToday() : String(req.query.date)) });
}));
router.get('/me/early-leave', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listEmployeeEarlyLeave(req.employee._id, pageOpts(req))) });
}));
router.post('/me/early-leave', loadSelfEmployee, asyncHandler(async (req, res) => {
  const { request, replay } = await applyEarlyLeave(req.user, req.employee, req.body || {}, { req });
  res.status(replay ? 200 : 201).json({ success: true, request, replay });
}));
router.post('/me/early-leave/:id/cancel', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await cancelEarlyLeave(req.user, req.params.id, { reason: req.body?.reason, req })) });
}));
router.get('/employees/:employeeId/early-leave', requireEmployeeAccess('leave'), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listEmployeeEarlyLeave(req.employee._id, pageOpts(req))) });
}));
router.get('/early-leave/inbox', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await earlyLeaveInbox(req.user, pageOpts(req))) });
}));
router.get('/early-leave/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, request: await getEarlyLeave(req.user, req.params.id) });
}));
router.post('/early-leave/:id/decide', asyncHandler(async (req, res) => {
  const { decision, note, rev } = req.body || {};
  res.json({ success: true, ...(await decideEarlyLeave(req.user, req.params.id, { decision, note, rev }, { req })) });
}));
router.post('/early-leave/:id/cancel', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await cancelEarlyLeave(req.user, req.params.id, { asHr: true, reason: req.body?.reason, req })) });
}));

// ── Documents (scope `documents`: self, HR, admin — never a team head) ───────
router.get('/employees/:employeeId/documents', requireEmployeeAccess('documents'), asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listDocuments(req.employee._id, pageOpts(req))) });
}));
router.post('/employees/:employeeId/documents', requireEmployeeAccess('documents'), uploadHrDocument, asyncHandler(async (req, res) => {
  const { kind, note } = req.body || {};
  res.status(201).json({ success: true, document: await uploadDocument(req.user, req.employee, req.file, { kind, note }, req) });
}));
router.get('/documents/:docId/url', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await documentUrl(req.user, req.params.docId)) });
}));
router.delete('/documents/:docId', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, document: await deleteDocument(req.user, req.params.docId, { reason: req.body?.reason, req }) });
}));

export default router;
