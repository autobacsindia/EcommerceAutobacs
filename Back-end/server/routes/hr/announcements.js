/**
 * /api/v1/hr/* — HR announcements (services/hr/announcements.js).
 * `protect` + hrRateLimit are applied by routes/hr/index.js.
 *
 * HR / admin (hrOrAdmin on every route):
 *   GET    /announcements?status=&cursor=&limit=   newest first, with seen counts
 *   POST   /announcements                           multipart: title, body, pinned, audience (JSON), file?
 *   GET    /announcements/:id
 *   PATCH  /announcements/:id                       same fields, all optional; removeAttachment=true
 *   POST   /announcements/:id/archive | /restore
 *   GET    /announcements/:id/seen                  seen count + who has not seen it
 *   GET    /announcements/:id/attachment            5-minute presigned URL
 *
 * Staff (the caller's own HR profile; posts not aimed at them are a 404):
 *   GET    /me/announcements?cursor=&limit=         pinned first, newest first
 *   GET    /me/announcements/unread-count
 *   GET    /me/announcements/:id
 *   POST   /me/announcements/:id/seen
 *   GET    /me/announcements/:id/attachment
 */
import express from 'express';
import { asyncHandler } from '../../middleware/errorMiddleware.js';
import { hrOrAdmin, loadSelfEmployee } from '../../middleware/hrAuth.js';
import { uploadHrDocument } from '../../services/hr/documents/index.js';
import {
  createAnnouncement, updateAnnouncement, setArchived, listForHr, getForHr, seenReport, hrAttachmentUrl,
  listForStaff, unreadForStaff, getForStaff, markSeen, staffAttachmentUrl,
} from '../../services/hr/announcements.js';

const router = express.Router();
const noStore = (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
const str = (v) => (typeof v === 'string' ? v : undefined);
// Only parse multipart when it IS multipart, so a JSON PATCH works too.
const maybeFile = (req, res, next) => (req.is('multipart/form-data') ? uploadHrDocument(req, res, next) : next());

// ── staff (registered first so /me/... is never read as /:id) ────────────────
router.get('/me/announcements', noStore, loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...await listForStaff(req.employee, { cursor: str(req.query.cursor), limit: str(req.query.limit) }) });
}));
router.get('/me/announcements/unread-count', noStore, loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, unread: await unreadForStaff(req.employee) });
}));
router.get('/me/announcements/:id', noStore, loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, announcement: await getForStaff(req.employee, req.params.id) });
}));
router.post('/me/announcements/:id/seen', loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...await markSeen(req.employee, req.params.id) });
}));
router.get('/me/announcements/:id/attachment', noStore, loadSelfEmployee, asyncHandler(async (req, res) => {
  res.json({ success: true, ...await staffAttachmentUrl(req.employee, req.params.id) });
}));

// ── HR ───────────────────────────────────────────────────────────────────────
router.get('/announcements', noStore, hrOrAdmin, asyncHandler(async (req, res) => {
  const q = req.query;
  res.json({ success: true, ...await listForHr({ cursor: str(q.cursor), limit: str(q.limit), status: str(q.status) }) });
}));
router.post('/announcements', hrOrAdmin, maybeFile, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, announcement: await createAnnouncement(req.user, req.body || {}, req.file, req) });
}));
router.get('/announcements/:id', noStore, hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, announcement: await getForHr(req.params.id) });
}));
router.patch('/announcements/:id', hrOrAdmin, maybeFile, asyncHandler(async (req, res) => {
  res.json({ success: true, announcement: await updateAnnouncement(req.user, req.params.id, req.body || {}, req.file, req) });
}));
router.post('/announcements/:id/archive', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, announcement: await setArchived(req.user, req.params.id, true, req) });
}));
router.post('/announcements/:id/restore', hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, announcement: await setArchived(req.user, req.params.id, false, req) });
}));
router.get('/announcements/:id/seen', noStore, hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...await seenReport(req.params.id) });
}));
router.get('/announcements/:id/attachment', noStore, hrOrAdmin, asyncHandler(async (req, res) => {
  res.json({ success: true, ...await hrAttachmentUrl(req.params.id) });
}));

export default router;
