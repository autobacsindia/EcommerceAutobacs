import express from 'express';
import { body } from 'express-validator';
import mongoose from 'mongoose';
import { asyncHandler } from '../middleware/errorMiddleware.js';
import { protect, staffOrAdmin } from '../middleware/authMiddleware.js';
import { authenticatedUserRateLimit, rateLimit } from '../middleware/rateLimitMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { getClientIp } from '../middleware/rate-limit/clientIp.js';
import { MAX_MESSAGE_CHARS } from '../config/sprocket.js';
import {
  status, briefing, chat, latestConversation, giveFeedback, friendlyError,
} from '../services/sprocket/sprocketService.js';

/**
 * Sprocket, the staff AI assistant (/api/v1/staff/sprocket). Mounted in
 * routes/index.js BEFORE the /staff router, so it carries its own gate: a
 * valid session (401) and active staff or the admin (403). Read only.
 *
 * Two limits: the daily message cap (services/sprocket/limits.js, the cost
 * guard) and a short burst limiter here (a stuck key or a script cannot fire
 * 100 messages in a minute). Both key on the signed-in user, never req.ip.
 */
const router = express.Router();
router.use(authenticatedUserRateLimit, protect, staffOrAdmin);
// Per-person answers: never cached by a browser or the edge.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const burstLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  message: 'Sprocket needs a short breather. Try again in a minute.',
  keyGenerator: (req) => `rate_limit:sprocket:${req.user?.id || getClientIp(req)}`,
});

const isObjectId = (v) => mongoose.Types.ObjectId.isValid(v) && String(v).length === 24;

// @route GET /staff/sprocket/status — on/off, greeting, today's message count
router.get('/status', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await status(req.user)) });
}));

// @route GET /staff/sprocket/briefing — today's briefing (generated on first open, then cached)
router.get('/briefing', burstLimit, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await briefing(req.user)) });
}));

// @route POST /staff/sprocket/briefing/refresh — a fresh briefing (counts as a message)
router.post('/briefing/refresh', burstLimit, asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await briefing(req.user, { refresh: true })) });
}));

// @route GET /staff/sprocket/conversation — my latest chat
router.get('/conversation', asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await latestConversation(req.user)) });
}));

// @route POST /staff/sprocket/feedback — thumbs up / down on one answer
router.post('/feedback', [
  body('conversationId').custom(isObjectId).withMessage('Invalid conversation'),
  body('messageId').custom(isObjectId).withMessage('Invalid message'),
  body('feedback').optional({ values: 'null' }).isIn(['up', 'down']).withMessage('Unknown feedback'),
], validateRequest, asyncHandler(async (req, res) => {
  const ok = await giveFeedback(req.user, req.body);
  if (!ok) return res.status(404).json({ success: false, message: 'Message not found' });
  return res.json({ success: true });
}));

/*
 * @route POST /staff/sprocket/chat/stream — one chat turn as Server-Sent Events.
 * "/stream" in the path keeps compression off (app.js), so deltas are not buffered.
 * The browser closing the tab aborts the API call: no spend on an answer nobody reads.
 */
router.post('/chat/stream', burstLimit, [
  body('message').isString().isLength({ min: 1, max: MAX_MESSAGE_CHARS }).withMessage('Type a question (up to 2,000 characters)'),
  body('conversationId').optional({ values: 'null' }).custom(isObjectId).withMessage('Invalid conversation'),
], validateRequest, async (req, res) => {
  const controller = new AbortController();
  const startedAt = Date.now();
  // What this turn sent — counts only, for the one log line at the end.
  const sent = { delta: 0, tool: 0, done: 0, error: 0 };
  let clientGoneAt = 0;
  // `close` on the response fires when the client goes away before we end it.
  res.on('close', () => {
    if (!res.writableEnded) { clientGoneAt = Date.now(); controller.abort(); }
  });

  // writeHead() drops headers set by cors(), so repeat the credentialed CORS pair.
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...(req.headers.origin
      ? { 'Access-Control-Allow-Origin': req.headers.origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' }
      : {}),
  });
  const emit = (event, data) => {
    if (event in sent) sent[event] += 1;
    if (!res.writableEnded && !controller.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // Keep proxies from closing a quiet stream while a tool runs.
  const beat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15000);
  try {
    emit('status', { phase: 'thinking' });
    await chat(req.user, { message: req.body.message, conversationId: req.body.conversationId }, emit, { signal: controller.signal });
  } catch (err) {
    console.error(`[Sprocket] chat failed: ${err.message}`);
    emit('error', { message: friendlyError('unavailable') });
  } finally {
    clearInterval(beat);
    if (!res.writableEnded) res.end();
    console.log(chatSummary({ sent, ms: Date.now() - startedAt, clientGoneMs: clientGoneAt ? clientGoneAt - startedAt : 0 }));
  }
});

/**
 * One line per chat turn, so a failure the browser shows can be matched to what the
 * server did. Counts and timings only — never the question, the answer or a tool result.
 */
export function chatSummary({ sent, ms, clientGoneMs = 0 }) {
  const outcome = sent.done ? 'done' : sent.error ? 'error' : clientGoneMs ? 'client_gone' : 'no_end';
  const gone = clientGoneMs ? ` client_gone_after=${clientGoneMs}ms` : '';
  return `[Sprocket] chat ${outcome} in ${ms}ms: ${sent.delta} text parts, ${sent.tool} tool steps${gone}`;
}

export default router;
