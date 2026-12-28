/**
 * Live visitor counts (services/presence/*). No login, nothing personal: the only
 * thing kept is a random id and when it was last seen, for under a minute.
 *
 *   POST /presence/beat   { t?: token, p?: productId, left?: productId }
 *                         → { on, token?, site, product, week, viewers, every }
 *   POST /presence/leave  { t: token, p?: productId } → 204   (navigator.sendBeacon)
 *
 * Browsers call this host DIRECTLY rather than through the website's /api proxy, which
 * would run a Vercel function per beat. That is why app.js mounts it on its own, ahead of
 * CSRF (it reads no cookie and changes nothing of the caller's) and of the performance
 * metrics (thousands of tiny calls would hide slow real ones), and why the body is
 * text/plain JSON: no CORS preflight, and the only type sendBeacon sends reliably.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { rateLimit } from '../middleware/rate-limit/core.js';
import { getClientIpKey } from '../middleware/rate-limit/clientIp.js';
import { isBot } from '../utils/clientErrorScrub.js';
import { MAX_BEATS_PER_MINUTE_PER_IP, MAX_NEW_IDS_PER_10_MIN_PER_IP } from '../config/livePresence.js';
import { issueVisitorToken, readVisitorToken } from '../services/presence/visitorToken.js';
import { beat, leave, isLiveCountOn } from '../services/presence/presenceService.js';

const router = express.Router();

const callLimit = rateLimit({
  windowMs: 60 * 1000,
  max: MAX_BEATS_PER_MINUTE_PER_IP,
  keyGenerator: (req) => `rate_limit:presence:${getClientIpKey(req)}`,
});
const newIdLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: MAX_NEW_IDS_PER_10_MIN_PER_IP,
  keyGenerator: (req) => `rate_limit:presence-new:${getClientIpKey(req)}`,
});

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Read the body BEFORE the limiter waits on Redis: a page that is closing hangs up
// straight after its beacon, and by then the body can no longer be read.
router.use(express.text({ type: () => true, limit: '1kb' }));
router.use(callLimit);
router.use((req, res, next) => {
  try {
    const body = JSON.parse(req.body);
    req.visit = body && typeof body === 'object' ? body : {};
  } catch {
    return res.status(400).json({ success: false, message: 'Invalid request' });
  }
  return next();
});

/** Redis down, timed out…: the page just hides its badge. Quiet, because it repeats per visitor. */
const unavailable = (res, err) => {
  if (process.env.NODE_ENV !== 'production') console.warn('[presence] unavailable:', err?.message);
  res.status(503).json({ success: false, message: 'Live count unavailable' });
};

router.post('/beat', asyncHandler(async (req, res, next) => {
  if (isBot(req.get('user-agent')) || !(await isLiveCountOn())) return res.json({ on: false });
  req.visitor = readVisitorToken(req.visit.t);
  // Asking for a new id has its own, tighter limit.
  return req.visitor && !req.visitor.expired ? next() : newIdLimit(req, res, next);
}), asyncHandler(async (req, res) => {
  const { visitor, visit } = req;
  const fresh = !visitor || visitor.expired ? issueVisitorToken() : null;
  try {
    const counts = await beat({
      id: fresh?.id ?? visitor.id,
      replacesId: fresh && visitor ? visitor.id : null,
      productId: visit.p,
      leftProductId: visit.left,
    });
    return res.json({ on: true, ...counts, ...(fresh && { token: fresh.token }) });
  } catch (err) {
    return unavailable(res, err);
  }
}));

router.post('/leave', asyncHandler(async (req, res) => {
  const visitor = readVisitorToken(req.visit.t);
  try {
    if (visitor) await leave({ id: visitor.id, productId: req.visit.p });
  } catch (err) {
    return unavailable(res, err);
  }
  return res.status(204).end();
}));

export default router;
