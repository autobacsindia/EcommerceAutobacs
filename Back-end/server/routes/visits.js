/**
 * Customer behaviour: batches from the website (services/journey/*).
 *
 *   POST /visits/batch   → 204, or { on: false } when switched off
 *   POST /visits/forget  { v: visitor id, s?: visit id } → 204
 *
 * Called by browsers directly, like routes/presence.js and for the same reasons: no login,
 * no cookie is read, plain-text JSON so sendBeacon works, mounted ahead of CSRF and of the
 * performance metrics. Nothing here can slow or fail a shop page: the browser never waits.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { rateLimit } from '../middleware/rate-limit/core.js';
import { getClientIpKey } from '../middleware/rate-limit/clientIp.js';
import { isBot } from '../utils/clientErrorScrub.js';
import { MAX_BATCHES_PER_MINUTE_PER_IP, MAX_BODY, MAX_NEW_VISITS_PER_10_MIN_PER_IP } from '../config/journey.js';
import { cleanBatch } from '../services/journey/cleanBatch.js';
import { forgetVisitor, isJourneyOn, isKnownVisit, takeBatch } from '../services/journey/journeyService.js';

const router = express.Router();

const callLimit = rateLimit({
  windowMs: 60 * 1000,
  max: MAX_BATCHES_PER_MINUTE_PER_IP,
  keyGenerator: (req) => `rate_limit:visits:${getClientIpKey(req)}`,
});
const newVisitLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: MAX_NEW_VISITS_PER_10_MIN_PER_IP,
  keyGenerator: (req) => `rate_limit:visits-new:${getClientIpKey(req)}`,
});

router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Before the limiter: a page that is closing hangs up straight after its beacon.
router.use(express.text({ type: () => true, limit: MAX_BODY }));
router.use(callLimit);
router.use((req, res, next) => {
  try {
    req.payload = JSON.parse(req.body);
    return next();
  } catch {
    return res.status(400).json({ success: false, message: 'Invalid request' });
  }
});

const unavailable = (res, err) => {
  if (process.env.NODE_ENV !== 'production') console.warn('[visits] unavailable:', err?.message);
  res.status(503).json({ success: false, message: 'Unavailable' });
};

router.post('/batch', asyncHandler(async (req, res, next) => {
  if (isBot(req.get('user-agent')) || !(await isJourneyOn())) return res.json({ on: false });
  req.batch = cleanBatch(req.payload);
  if (!req.batch) return res.status(400).json({ success: false, message: 'Invalid request' });
  try {
    return (await isKnownVisit(req.batch.visit)) ? next() : newVisitLimit(req, res, next);
  } catch (err) {
    return unavailable(res, err);
  }
}), asyncHandler(async (req, res) => {
  try {
    await takeBatch(req.batch, req.get('user-agent'));
  } catch (err) {
    return unavailable(res, err);
  }
  return res.status(204).end();
}));

const ID = /^[A-Za-z0-9_-]{16}$/;
// Works with the switch off too: a "no" is always honoured. The id is a random secret
// only that browser holds.
router.post('/forget', asyncHandler(async (req, res) => {
  const { v, s } = req.payload ?? {};
  if (typeof v !== 'string' || !ID.test(v)) return res.status(400).json({ success: false, message: 'Invalid request' });
  try {
    await forgetVisitor({ visitor: v, visit: typeof s === 'string' && ID.test(s) ? s : null });
  } catch (err) {
    return unavailable(res, err);
  }
  return res.status(204).end();
}));

export default router;
