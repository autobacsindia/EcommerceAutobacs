/**
 * Exotel call reports — GET (or POST) /api/v1/webhooks/exotel/:token/:stage
 *
 * Set as two Passthru applets in the Exotel call flow ("roavion1 Landing Flow"):
 *   …/exotel/<EXOTEL_WEBHOOK_TOKEN>/start  — first, before the Greeting
 *   …/exotel/<EXOTEL_WEBHOOK_TOKEN>/end    — after Connect, on BOTH of its exits
 *                                            ("after the call" and "nobody answered")
 * "Make Passthru Async" ON for both, so our server never holds up a customer's call.
 *
 * Exotel signs nothing (developer.exotel.com "Authentication"), so the secret in the
 * path is the check: compared in constant time; wrong → 404, unset or too short → 503.
 * NEVER 200 on a failed check, so a forged request cannot write a call. The token is
 * in the URL, so it is kept out of every log line here; rotate it by changing the env
 * var and the two Passthru URLs together.
 *
 * Mounted in app.js BEFORE csrfProtection (a server-to-server call carries no CSRF
 * token). One row per CallSid (services/calls/callLogService.js), so Exotel sending a
 * report twice, or the two reports arriving out of order, is harmless. A database
 * error answers 500 (the flow carries on either way; Passthru is async).
 */
import crypto from 'crypto';
import express from 'express';
import { parseExotelPassthru } from '../services/calls/exotelProvider.js';
import { recordCallEvent } from '../services/calls/callLogService.js';

const MIN_TOKEN_LENGTH = 24;
const STAGES = new Set(['start', 'end']);

const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
/** Constant-time compare; hashing first makes both sides the same length. */
export function tokenMatches(given, expected) {
  if (!expected || !given) return false;
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

const router = express.Router();

router.all('/:token/:stage', async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).set('Allow', 'GET, POST').send('Method Not Allowed');
  }
  res.set('Cache-Control', 'no-store');
  const expected = String(process.env.EXOTEL_WEBHOOK_TOKEN || '');
  if (expected.length < MIN_TOKEN_LENGTH) {
    console.warn('[ExotelWebhook] EXOTEL_WEBHOOK_TOKEN not set (or shorter than 24 characters) — rejecting');
    return res.status(503).send('Not configured');
  }
  if (!tokenMatches(req.params.token, expected)) {
    console.warn('[ExotelWebhook] wrong token — rejected');
    return res.status(404).send('Not found');
  }
  if (!STAGES.has(req.params.stage)) return res.status(404).send('Not found');

  const params = req.method === 'POST' && req.body && typeof req.body === 'object' ? { ...req.query, ...req.body } : req.query;
  const event = parseExotelPassthru(params, req.params.stage);
  if (!event) return res.status(400).send('CallSid missing');

  try {
    await recordCallEvent(event);
    return res.status(200).type('text/plain').send('OK');
  } catch (err) {
    console.error(`[ExotelWebhook] could not record call ${event.callId}: ${err?.message || err}`);
    return res.status(500).send('Error');
  }
});

// Anything else under /webhooks/exotel (no token, wrong shape): not found.
router.use((req, res) => res.status(404).send('Not found'));

export default router;
