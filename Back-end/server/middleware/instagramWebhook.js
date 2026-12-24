/**
 * Instagram webhook — /api/v1/webhooks/instagram
 * (comment keyword → auto-DM + lead; direct messages → sales inbox + AI salesman)
 *
 * Mounted in app.js with express.raw() BEFORE csrfProtection and the JSON parser, like
 * the WhatsApp webhook: the signature is over the exact bytes Meta sent, and a
 * server-to-server call carries no CSRF token.
 *
 *   GET  — Meta's subscribe handshake. Echo `hub.challenge` only when
 *          `hub.verify_token` equals INSTAGRAM_VERIFY_TOKEN; otherwise 403.
 *   POST — events. `X-Hub-Signature-256` must equal "sha256=" + HMAC-SHA256(raw body,
 *          INSTAGRAM_APP_SECRET), constant-time compared. Missing/wrong → 401; secret
 *          unset → 503. NEVER 200, so a forged comment cannot trigger a DM or a lead.
 *
 * A verified POST only pulls the comments out, drops our own account's, and queues
 * one job per comment (services/instagram/autoDmService.js) — the DM, the lead and
 * the log happen in the worker, so Meta gets its 200 fast. Direct messages are stored
 * once each (services/instagram/dmService.js). The two features have separate switches,
 * INSTAGRAM_AUTODM_ENABLED and INSTAGRAM_AI_MODE; with both off a verified event is
 * answered 200 and ignored.
 *
 * If storing or queuing fails (database or Redis down) the answer is 500 so Meta re-delivers; re-delivery is
 * safe — the job id and the unique comment row make the same comment one DM.
 * Comment and message text is never logged.
 */
import { isValidSignature, safeEqual } from './whatsappWebhook.js';
import { instagramConfig } from '../config/instagramAutoDm.js';
import { readsInstagramDms } from '../config/instagramAssistant.js';
import { handleDmEvents } from '../services/instagram/dmService.js';
import { extractComments, isOwnComment, enqueueComment } from '../services/instagram/autoDmService.js';

function handleVerify(req, res) {
  const expected = instagramConfig().verifyToken;
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (expected && mode === 'subscribe' && typeof token === 'string' && safeEqual(token, expected)
      && typeof challenge === 'string') {
    return res.status(200).type('text/plain').send(challenge);
  }
  return res.status(403).send('Forbidden');
}

async function handleEvent(req, res) {
  const config = instagramConfig();
  if (!config.appSecret) {
    console.warn('[InstagramWebhook] INSTAGRAM_APP_SECRET not set — rejecting event');
    return res.status(503).json({ success: false, message: 'Not configured' });
  }
  if (!isValidSignature(req.body, req.get('x-hub-signature-256'), config.appSecret)) {
    console.warn('[InstagramWebhook] Invalid or missing signature — rejected');
    return res.status(401).json({ success: false, message: 'Invalid signature' });
  }

  let payload;
  try {
    payload = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.status(400).json({ success: false, message: 'Invalid JSON' });
  }

  if (!config.enabled && !readsInstagramDms()) return res.status(200).json({ success: true, ignored: 'disabled' });

  const comments = config.enabled ? extractComments(payload).filter((c) => !isOwnComment(c, config)) : [];
  try {
    for (const c of comments) await enqueueComment(c);
    const dms = await handleDmEvents(payload);
    return res.status(200).json({ success: true, queued: comments.length, messages: dms.messages });
  } catch (err) {
    console.error('[InstagramWebhook] Could not take the event — asking Meta to retry:', err.message);
    return res.status(500).json({ success: false });
  }
}

export default function instagramWebhook(req, res, next) {
  if (req.method === 'GET') return handleVerify(req, res);
  if (req.method === 'POST') return handleEvent(req, res).catch(next);
  return res.status(405).set('Allow', 'GET, POST').send('Method Not Allowed');
}
