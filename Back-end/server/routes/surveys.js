/**
 * Anonymous staff surveys (/api/v1/surveys).
 *
 *   POST /year-end-2026          public, no login — store one anonymous reply
 *   GET  /year-end-2026/results  admin only — the rolled-up results
 *
 * The submit handler hands the service ONLY req.body: no req.user (there is no
 * auth middleware on it at all), no IP, no headers. See config/yearEndSurvey.js.
 */
import express from 'express';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, admin } from '../middleware/authMiddleware.js';
import { surveySubmitRateLimit } from '../middleware/rateLimitMiddleware.js';
import { PRIVATE_NO_STORE } from '../config/cacheProfiles.js';
import { submitSurvey, getSurveyResults, SurveyInputError } from '../services/yearEndSurveyService.js';

const router = express.Router();

router.post('/year-end-2026', surveySubmitRateLimit, asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', PRIVATE_NO_STORE);
  try {
    const { duplicate } = await submitSurvey(req.body);
    if (duplicate) {
      return res.status(409).json({ success: false, code: 'ALREADY_ANSWERED', message: 'This phone has already sent a reply. Thank you!' });
    }
    return res.status(201).json({ success: true });
  } catch (err) {
    if (err instanceof SurveyInputError) return res.status(400).json({ success: false, message: err.message });
    // errorMiddleware logs req.body on a 5xx; answers never belong in a log line
    // next to the request's IP.
    req.body = {};
    throw err;
  }
}));

router.get('/year-end-2026/results', protect, admin, asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', PRIVATE_NO_STORE);
  res.json({ success: true, data: await getSurveyResults() });
}));

export default router;
