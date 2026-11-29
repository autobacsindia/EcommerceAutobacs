/**
 * Notices, birthdays/anniversaries and the staff directory (Autobacs Team app
 * daily screens; web /hr/announcements). `protect` (token + sessionVersion → 401)
 * and the HR rate limit are applied by routes/hr/index.js.
 *
 * HR / admin (hrOrAdmin → 403 for anyone else):
 *   GET    /announcements                   list, newest first, with read X / Y
 *   POST   /announcements                   JSON or multipart (+ optional `file`); idempotent on clientRequestId
 *   PATCH  /announcements/:id               { pinned }
 *   DELETE /announcements/:id               soft delete
 *   GET    /announcements/:id/reads         who has / hasn't read it
 *   GET    /announcements/:id/attachment    5-minute link
 *
 * Any employee with a profile (loadSelfEmployee → 404 when none):
 *   GET  /me/announcements[?cursor]         { pinned, items, nextCursor }
 *   GET  /me/announcements/summary          { unread, latest }
 *   POST /me/announcements/:id/read         the "read" tick (idempotent)
 *   GET  /me/announcements/:id/attachment   5-minute link
 *   GET  /me/celebrations[?days]            birthdays + work anniversaries
 *   PUT  /me/celebrations                   { optOut } — hide mine from colleagues
 *   GET  /me/directory[?q&team&cursor]      colleagues: name, team, designation, photo, work phone
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { hrOrAdmin, loadSelfEmployee } from '../../middleware/hrAuth.js';
import {
  parseAnnouncementUpload, createAnnouncement, setPinned, deleteAnnouncement, listForHr, readsForHr,
  attachmentForHr, feedFor, summaryFor, markRead, attachmentForEmployee,
} from '../../services/hr/announcements.js';
import { celebrations, directory, PEOPLE_STATUSES } from '../../services/hr/people.js';
import { setCelebrationsOptOut } from '../../services/hr/employeeService.js';

const router = express.Router();

// ── HR / admin ───────────────────────────────────────────────────────────────
router.get('/announcements', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await listForHr({ cursor: req.query.cursor, limit: req.query.limit })) });
}));

router.post('/announcements', hrOrAdmin, parseAnnouncementUpload, asyncHandler(async (req, res) => {
  const out = await createAnnouncement(req.user, req.body || {}, req.file || null, req);
  res.status(out.replay ? 200 : 201).json({ success: true, ...out });
}));

router.patch('/announcements/:id', hrOrAdmin, asyncHandler(async (req, res) => {
  if (typeof req.body?.pinned !== 'boolean') return res.status(400).json({ success: false, message: 'pinned must be true or false' });
  return res.json({ success: true, announcement: await setPinned(req.user, req.params.id, req.body.pinned, req) });
}));

router.delete('/announcements/:id', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await deleteAnnouncement(req.user, req.params.id, req)) });
}));

router.get('/announcements/:id/reads', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await readsForHr(req.params.id)) });
}));

router.get('/announcements/:id/attachment', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await attachmentForHr(req.params.id)) });
}));

// ── the employee's own app ───────────────────────────────────────────────────
router.get('/me/announcements', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await feedFor(req.employee, { cursor: req.query.cursor, limit: req.query.limit })) });
}));

router.get('/me/announcements/summary', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await summaryFor(req.employee)) });
}));

router.post('/me/announcements/:id/read', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await markRead(req.employee, req.params.id)) });
}));

router.get('/me/announcements/:id/attachment', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await attachmentForEmployee(req.employee, req.params.id)) });
}));

/** Colleagues' screens are for people working here now; an exited profile sees nothing. */
const currentOnly = (req, res, next) => (PEOPLE_STATUSES.includes(req.employee?.status) || req.employee?.status === 'onboarding'
  ? next()
  : res.status(404).json({ success: false, message: 'Not found' }));

router.get('/me/celebrations', loadSelfEmployee, currentOnly, asyncHandler(async (req, res) => {
  const out = await celebrations({ days: req.query.days });
  res.json({ success: true, ...out, optOut: !!req.employee.celebrationsOptOut });
}));

router.put('/me/celebrations', loadSelfEmployee, currentOnly, asyncHandler(async (req, res) => {
  if (typeof req.body?.optOut !== 'boolean') return res.status(400).json({ success: false, message: 'optOut must be true or false' });
  return res.json({ success: true, optOut: await setCelebrationsOptOut(req.user, req.employee, req.body.optOut, req) });
}));

router.get('/me/directory', loadSelfEmployee, currentOnly, asyncHandler(async (req, res) => {
  const { q, team, cursor, limit } = req.query;
  res.json({ success: true, ...(await directory({ q, team, cursor, limit })) });
}));

export default router;
