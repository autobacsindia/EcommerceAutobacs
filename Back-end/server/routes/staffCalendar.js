/**
 * The sales calendar — /api/v1/staff/calendar, for the web panel and RV Workspace alike.
 * Mounted inside routes/staff.js, behind its protect + staffOrAdmin gate and per-user
 * rate limit. Who sees and changes what: services/salesCalendar/access.js.
 *
 *   GET    /?from=&to=&people=        everything with a date, at most six weeks
 *   GET    /customers?q=              leads to pick in the form
 *   GET    /leads/:kind/:id           one lead for the pop-up (kind: lead | meta)
 *   GET    /events/:id                one calendar event, in full
 *   POST   /events                    make one (clientId: a double tap makes one), or plan a lead's follow-up
 *   PATCH  /events/:id  { rev, … }    change it; 409 with the current one if someone saved first
 *   POST   /events/:id/done { rev, done, outcome?, note? }
 *   DELETE /events/:id?rev=
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { calendarFeed } from '../services/salesCalendar/feed.js';
import { createEvent, deleteEvent, getEvent, setDone, updateEvent } from '../services/salesCalendar/events.js';
import { getLeadItem, searchLeads } from '../services/salesCalendar/leads.js';

const router = express.Router();
// Each person's own view: never kept by a browser or the edge.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const str = (v) => (typeof v === 'string' ? v : undefined);
const CHANGED = 'Someone changed this just now. Check it and try again.';
const answer = (res, out, status = 200) => (out.outcome === 'changed'
  ? res.status(409).json({ success: false, message: CHANGED, ...out })
  : res.status(status).json({ success: true, ...out }));

router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await calendarFeed(req.user, { from: str(req.query.from), to: str(req.query.to), people: str(req.query.people) })) });
}));
router.get('/customers', asyncHandler(async (req, res) => {
  res.json({ success: true, customers: await searchLeads(req.user, str(req.query.q)) });
}));
router.get('/leads/:kind/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, event: await getLeadItem(req.user, req.params.kind, req.params.id) });
}));
router.get('/events/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, event: await getEvent(req.user, req.params.id) });
}));
router.post('/events', asyncHandler(async (req, res) => {
  const out = await createEvent(req.user, req.body || {});
  answer(res, out, out.outcome === 'saved' ? 201 : 200);
}));
router.patch('/events/:id', asyncHandler(async (req, res) => {
  answer(res, await updateEvent(req.user, req.params.id, req.body || {}));
}));
router.post('/events/:id/done', asyncHandler(async (req, res) => {
  answer(res, await setDone(req.user, req.params.id, req.body || {}));
}));
router.delete('/events/:id', asyncHandler(async (req, res) => {
  answer(res, await deleteEvent(req.user, req.params.id, /^\d+$/.test(str(req.query.rev) || '') ? Number(req.query.rev) : undefined));
}));

export default router;
