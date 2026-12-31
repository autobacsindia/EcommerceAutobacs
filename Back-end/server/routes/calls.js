import express from 'express';
import { Readable } from 'stream';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  canSeeCalls, canSeeAllCalls, listCalls, callsSummary, markCalledBack, recordingUrlFor,
} from '../services/calls/callLogService.js';
import { fetchRecording, RecordingUnavailable } from '../services/calls/exotelProvider.js';
import { availabilityBoard, setAvailability } from '../services/calls/availability.js';
import { syncExotelAgents } from '../services/calls/exotelAgents.js';
import { callReport } from '../services/calls/callReport.js';
import { liveCalls } from '../services/calls/ringAlert.js';
import auditLogger from '../services/auditLogger.js';
import { chatPeople } from '../services/rexa/chatOwnerService.js';

/**
 * Customer phone calls for staff (/api/v1/staff/calls) — the sales panel's and the
 * admin panel's "Calls" page. Calls arrive from Exotel (middleware/exotelWebhook.js);
 * the rules are in services/calls/callLogService.js.
 *
 * Mounted in routes/index.js BEFORE the /staff router, so it carries its own gate:
 * a valid session (401), active staff or the admin (403), then the GTM team or the
 * admin only (403) — calls hold customers' phone numbers and recordings.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
router.use((req, res, next) => {
  if (!canSeeCalls(req.user)) {
    return res.status(403).json({ success: false, message: 'Calls are for the GTM team and the admin' });
  }
  res.set('Cache-Control', 'private, no-store');
  return next();
});

// GET /staff/calls/summary — badges: to call back, missed today, answered today
router.get('/summary', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await callsSummary(req.user)) });
}));

// GET /staff/calls/people — the salesperson filter (GTM head / admin only)
router.get('/people', asyncHandler(async (req, res) => {
  if (!canSeeAllCalls(req.user)) {
    return res.status(403).json({ success: false, message: 'Only the GTM head or the admin can see everyone\'s calls' });
  }
  res.json({ success: true, ...(await chatPeople(req.user).then((people) => ({ people }))) });
  return undefined;
}));

// GET /staff/calls/report?from=&to= — the team's calls (GTM head / admin only)
router.get('/report', asyncHandler(async (req, res) => {
  const q = (k) => (typeof req.query[k] === 'string' ? req.query[k] : undefined);
  res.json({ success: true, ...(await callReport(req.user, { from: q('from'), to: q('to') })) });
}));

// GET /staff/calls/live — calls ringing right now, for the "who is calling" card
router.get('/live', asyncHandler(async (req, res) => {
  res.json({ success: true, calls: await liveCalls(req.user) });
}));

// GET /staff/calls/availability — who in sales can take a call now
router.get('/availability', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await availabilityBoard(req.user)) });
}));

// PUT /staff/calls/availability { status, minutes?, userId? } — mine; the head / admin: anyone's
router.put('/availability', asyncHandler(async (req, res) => {
  const { userId, status, minutes } = req.body || {};
  const { person, before } = await setAvailability(req.user, { userId, status, minutes });
  void auditLogger.logAction(req, 'UPDATE', 'SalesAvailability', person.userId, { from: before, to: status, until: person.until });
  void syncExotelAgents(); // never throws; the minute sweep repeats it
  res.json({ success: true, person });
}));

// GET /staff/calls?view=calls|callback&status=answered|missed&agent=<userId>&cursor=…
router.get('/', asyncHandler(async (req, res) => {
  const q = (k) => (typeof req.query[k] === 'string' ? req.query[k] : undefined);
  res.json({ success: true, ...(await listCalls(req.user, {
    view: q('view'), status: q('status'), agent: q('agent'), cursor: q('cursor'), limit: q('limit'),
  })) });
}));

// POST /staff/calls/:id/called-back { result?: 'answered' | 'no_answer' } — closes a missed call, or notes the try
router.post('/:id/called-back', asyncHandler(async (req, res) => {
  res.json({ success: true, call: await markCalledBack(req.user, req.params.id, { result: req.body?.result }) });
}));

// GET /staff/calls/:id/recording — the audio, fetched from Exotel with the API key on
// the server (Exotel recordings are private). Range is passed through for seeking.
router.get('/:id/recording', asyncHandler(async (req, res) => {
  const url = await recordingUrlFor(req.user, req.params.id);
  let upstream;
  try {
    upstream = await fetchRecording(url, { range: req.get('range') || null });
  } catch (err) {
    if (err instanceof RecordingUnavailable) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    throw err;
  }
  res.status(upstream.status);
  res.set('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h);
    if (v) res.set(h, v);
  }
  res.set('Content-Disposition', 'inline');
  if (!upstream.body) return res.end();
  const body = Readable.fromWeb(upstream.body);
  body.on('error', () => res.destroy());
  req.on('close', () => body.destroy());
  body.pipe(res);
  return undefined;
}));

export default router;
