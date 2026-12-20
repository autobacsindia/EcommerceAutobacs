import express from 'express';
import { body } from 'express-validator';
import { optionalAuth } from '../middleware/authMiddleware.js';
import { rateLimit } from '../middleware/rateLimitMiddleware.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { getClientIp } from '../middleware/rate-limit/clientIp.js';
import { MAX_MESSAGE_CHARS, HISTORY_MESSAGES_IN_PROMPT } from '../config/rexaWeb.js';
import { status, chat, friendlyMessage } from '../services/rexaWeb/rexaWebService.js';
import { isPersonaId } from '../services/rexaWeb/persona.js';
import { isFeatureOn } from '../services/featureFlagService.js';

/**
 * Rexa, the customer chat on the website (/api/v1/rexa). Guests and signed-in
 * shoppers (optionalAuth). Read only — every tool is a lookup.
 *
 * Two limits, both keyed on the real visitor (getClientIp → the trusted storefront
 * proxy header / cf-connecting-ip, never req.ip): a short burst limiter here, and the
 * daily question cap + monthly budget in the service (the cost guard).
 */
const router = express.Router();
router.use(optionalAuth);
// Per-visitor answers: never cached by a browser or the edge.
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const burstLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 8,
  message: 'Rexa needs a short breather. Try again in a minute.',
  keyGenerator: (req) => `rate_limit:rexa-web:${getClientIp(req) || 'unknown'}`,
});

// @route GET /rexa/status — on/off and whether the visitor is signed in
// The Developer head's "Rexa chat bot" switch (/team/features) turns her off without a
// deploy: `enabled: false` makes the website show the FAQ help bot instead.
router.get('/status', async (req, res, next) => {
  try {
    const base = status(req.user || null);
    const on = base.enabled ? await isFeatureOn('storefront', 'rexa-chat') : false;
    res.json({ success: true, ...base, enabled: base.enabled && on });
  } catch (err) { next(err); }
});

/*
 * @route POST /rexa/chat/stream — one question as Server-Sent Events.
 * "/stream" in the path keeps compression off (app.js), so words are not buffered.
 * The browser closing the panel aborts the API call: no spend on an answer nobody reads.
 */
router.post('/chat/stream', burstLimit, [
  body('message').isString().trim().isLength({ min: 1, max: MAX_MESSAGE_CHARS })
    .withMessage(`Type a question (up to ${MAX_MESSAGE_CHARS} characters)`),
  body('history').optional().isArray({ max: HISTORY_MESSAGES_IN_PROMPT * 2 }).withMessage('Invalid history'),
  // Which character answers: an allowlist. Missing → Rexa (older widgets, the phone app).
  // Checked on the whole body: field validators would test each element of an array.
  body().custom((b) => b?.persona === undefined || isPersonaId(b.persona)).withMessage('Unknown assistant'),
], validateRequest, async (req, res) => {
  const controller = new AbortController();
  const startedAt = Date.now();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });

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
    if (!res.writableEnded && !controller.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const beat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15000);
  let turn = { outcome: 'error' };
  try {
    emit('status', { phase: 'thinking' });
    turn = await chat(req.user || null, getClientIp(req), {
      message: req.body.message, history: req.body.history, persona: req.body.persona,
    }, emit, { signal: controller.signal });
  } catch (err) {
    console.error(`[Rexa web] chat failed: ${err.message}`);
    emit('error', { code: 'unavailable', message: friendlyMessage('unavailable', req.body.persona) });
  } finally {
    clearInterval(beat);
    if (!res.writableEnded) res.end();
    // Counts only — never the question, the answer or a tool result.
    console.log(`[Rexa web] ${turn.outcome} in ${Date.now() - startedAt}ms`
      + `${turn.rounds ? ` rounds=${turn.rounds}` : ''}${Number.isFinite(turn.firstTokenMs) ? ` ttft=${turn.firstTokenMs}ms` : ''}`
      + ` ${req.user ? 'customer' : 'guest'} persona=${req.body.persona || 'rexa'}`);
  }
});

export default router;
