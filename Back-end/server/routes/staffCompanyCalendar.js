/**
 * The company calendar — /api/v1/staff/company-calendar, for the website panels and RV Team
 * alike. Mounted inside routes/staff.js, behind its protect + staffOrAdmin gate and per-user
 * rate limit. Who sees and changes what: services/companyCalendar/access.js.
 *
 *   GET   /?from=&to=               everything this person may see, at most six weeks
 *   GET   /history?cursor=         every change to what this person may change, newest first
 *   GET   /holidays?year=          this person's holidays in one year, for the year view
 *   GET   /search?q=              events and holidays by their words, a year back and two ahead
 *   GET   /people                   who they may invite
 *   GET   /events/:id               one event, in full
 *   GET   /events/:id/history       every change, for those who can edit it
 *   POST  /events { clientId, … }   make one; the same clientId again answers the first
 *   PATCH /events/:id { rev, onDay?, … }        409 with the current one if someone saved first
 *                                 `following: true` with onDay: that date and every later one
 *   POST  /events/:id/cancel { rev, onDay?, following?, note? }
 *   POST  /events/:id/restore { rev, onDay? }   put back what was cancelled
 *
 *   POST  /events/:id/reply { answer, onDay?, note? }   am I coming; '' takes it back
 *   POST  /availability { kind, audience, from, to, length? }   busy or away, and times that suit all
 *   POST  /calendars { clientId, name, colour, audience, editors }   a shared calendar
 *   PATCH /calendars/:id { rev, … }   POST /calendars/:id/close|reopen { rev }
 *
 * `?v=2`: the caller knows personal events, rules and the rest of the 2027 calendar. Without it
 * (an RV Team app not updated yet) a personal event is an ordinary one that can only be read.
 *   PUT   /salary/:month { date|null, was }    HR and admin: one month's salary date
 *
 * Holidays, leave and home days are changed on HR's own routes (routes/hr/leave.js).
 * Until the owner switches it on (Feature switches: company-calendar), only admins get in.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { hrOrAdmin, isAdminUser } from '../middleware/hrAuth.js';
import { setSalaryDate } from '../services/hr/salaryDate.js';
import { isFeatureOn } from '../services/featureFlagService.js';
import { companyFeed } from '../services/companyCalendar/feed.js';
import { availabilityFor } from '../services/companyCalendar/availability.js';
import { closeCalendar, createCalendar, reopenCalendar, updateCalendar } from '../services/companyCalendar/calendars.js';
import { clashesFor } from '../services/companyCalendar/clashes.js';
import { holidaysOf } from '../services/companyCalendar/hrFacts.js';
import { searchCalendar } from '../services/companyCalendar/search.js';
import { pickList } from '../services/companyCalendar/people.js';
import { cancelEvent, createEvent, eventHistory, getEvent, restoreEvent, updateEvent } from '../services/companyCalendar/events.js';
import { replyToEvent } from '../services/companyCalendar/respond.js';
import { calendarHistory } from '../services/companyCalendar/history.js';
import { fail } from '../services/companyCalendar/access.js';
import { PERSONAL } from '../config/companyCalendar.js';

const router = express.Router();
router.use(asyncHandler(async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const on = isAdminUser(req.user) || (await isFeatureOn('team-panel', 'company-calendar')) || (await isFeatureOn('rv-team', 'company-calendar'));
  if (!on) throw fail('The company calendar is not open yet.', 403);
  next();
}));

/** For app versions that would stop at a type they do not know. */
const forCaller = (req, item) => (req.query.v !== '2' && item.category === PERSONAL ? { ...item, category: 'event', can: { edit: false } } : item);

const str = (v) => (typeof v === 'string' ? v : undefined);
const answer = (res, out, status = 200) => (out.outcome === 'changed'
  ? res.status(409).json({ success: false, message: 'Someone changed this just now. Check it and try again.', ...out })
  : res.status(status).json({ success: true, ...out }));

router.get('/', asyncHandler(async (req, res) => {
  const feed = await companyFeed(req.user, { from: str(req.query.from), to: str(req.query.to) });
  if (req.query.v === '2') feed.you.canAdd.push(PERSONAL);
  res.json({ success: true, ...feed, items: feed.items.map((i) => forCaller(req, i)) });
}));
router.get('/history', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await calendarHistory(req.user, { cursor: str(req.query.cursor) })) });
}));
router.get('/holidays', asyncHandler(async (req, res) => {
  res.json({ success: true, holidays: await holidaysOf(req.user, str(req.query.year)) });
}));
router.get('/search', asyncHandler(async (req, res) => {
  const found = await searchCalendar(req.user, str(req.query.q));
  res.json({ success: true, ...found, items: found.items.map((i) => forCaller(req, i)) });
}));
router.get('/people', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await pickList(req.user)) });
}));
router.get('/events/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, event: forCaller(req, await getEvent(req.user, req.params.id)) });
}));
router.get('/events/:id/history', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await eventHistory(req.user, req.params.id, { before: str(req.query.before) })) });
}));
router.post('/events', asyncHandler(async (req, res) => {
  const out = await createEvent(req.user, req.body || {});
  answer(res, out, out.outcome === 'saved' ? 201 : 200);
}));
router.patch('/events/:id', asyncHandler(async (req, res) => {
  answer(res, await updateEvent(req.user, req.params.id, req.body || {}));
}));
router.post('/events/:id/cancel', asyncHandler(async (req, res) => {
  answer(res, await cancelEvent(req.user, req.params.id, req.body || {}));
}));
router.post('/events/:id/restore', asyncHandler(async (req, res) => {
  answer(res, await restoreEvent(req.user, req.params.id, req.body || {}));
}));
router.post('/events/:id/reply', asyncHandler(async (req, res) => {
  res.json({ success: true, event: forCaller(req, await replyToEvent(req.user, req.params.id, req.body || {})) });
}));
const calendar = (fn, status = 200) => asyncHandler(async (req, res) => { res.status(status).json({ success: true, calendar: await fn(req) }); });
router.post('/calendars', calendar((req) => createCalendar(req.user, req.body || {}), 201));
router.patch('/calendars/:id', calendar((req) => updateCalendar(req.user, req.params.id, req.body || {})));
router.post('/calendars/:id/close', calendar((req) => closeCalendar(req.user, req.params.id, req.body || {})));
router.post('/calendars/:id/reopen', calendar((req) => reopenCalendar(req.user, req.params.id, req.body || {})));
/** Reads, sent as POST because of the list of people. */
router.post('/clashes', asyncHandler(async (req, res) => { res.json({ success: true, ...(await clashesFor(req.user, req.body || {})) }); }));
router.post('/availability', asyncHandler(async (req, res) => { res.json({ success: true, ...(await availabilityFor(req.user, req.body || {})) }); }));
router.put('/salary/:month', hrOrAdmin, asyncHandler(async (req, res) => {
  const { date, was } = req.body || {};
  res.json({ success: true, salary: await setSalaryDate(req.user, req.params.month, { date, was }, req) });
}));

export default router;
