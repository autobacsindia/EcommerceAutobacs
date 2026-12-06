/**
 * Waplify (https://docs.waplify.io) — send ONE approved WhatsApp template message.
 *
 *   POST {baseUrl}/api/v1/messages/send
 *   Authorization: Bearer <WAPLIFY_API_KEY>
 *   { template_name, contact_phone: "91…" (no +), contact_name?, body_data: {"1": …}, waba_phone_id? }
 *   200 → { status: "success", message_id: "wamid…", … }   ("success" = accepted, not delivered)
 *
 * Provider-only, exactly like whatsappClient.js (Meta): no database, no idempotency,
 * no retries. orderWhatsAppService owns "send once"; BullMQ owns retrying. A blind
 * retry in here would double-send whenever Waplify accepted the message but the
 * response was lost.
 *
 * Errors are classified so the caller knows whether a retry can help:
 *   transient  — network error, timeout, HTTP 429 (Waplify allows 100 requests/min per
 *                key) or 5xx
 *   permanent  — 400 (template not approved, missing variable, bad number), 401/403
 *                (API key wrong or revoked), 404 (template not found), anything else
 */

import { WhatsAppSendError, cleanParam } from './whatsappClient.js';

const TIMEOUT_MS = 10_000;

/** Short, safe reason for a 401/403 — never echo anything that could carry the key. */
const AUTH_REASON = 'Waplify refused the API key (check WAPLIFY_API_KEY in Railway)';

/**
 * @param {object} args
 * @param {string} args.to - E.164, e.g. +919876543210
 * @param {string} args.template - approved template name (case-sensitive)
 * @param {string[]} args.params - body variables {{1}}…{{n}}, in order
 * @param {string} [args.contactName] - shown in Waplify's contact list
 * @param {{apiKey: string, baseUrl: string, wabaPhoneId?: string}} cfg
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{messageId: string}>}
 * @throws {WhatsAppSendError}
 */
export async function sendWaplifyTemplate({ to, template, params, contactName }, cfg, fetchImpl = fetch) {
  const url = `${cfg.baseUrl}/api/v1/messages/send`;
  const bodyData = {};
  params.forEach((p, i) => { bodyData[String(i + 1)] = cleanParam(p); });
  const name = cleanParam(contactName).slice(0, 100);
  const body = {
    template_name: template,
    contact_phone: String(to).replace(/^\+/, ''),
    ...(name ? { contact_name: name } : {}),
    ...(params.length ? { body_data: bodyData } : {}),
    ...(cfg.wabaPhoneId ? { waba_phone_id: cfg.wabaPhoneId } : {}),
  };

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    // Network failure or timeout: Waplify may or may not have the message. Retrying can
    // in rare cases double-send; never retrying would silently drop many more.
    throw new WhatsAppSendError(`Waplify request failed: ${err.message}`, { transient: true });
  }

  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  const messageId = json?.message_id;
  if (res.ok && json?.status === 'success' && messageId) return { messageId: String(messageId) };

  const transient = res.status === 429 || res.status >= 500;
  const detail = res.status === 401 || res.status === 403
    ? AUTH_REASON
    : String(json?.message || json?.detail || json?.error || `HTTP ${res.status}`).slice(0, 300);
  throw new WhatsAppSendError(
    `Waplify send rejected (HTTP ${res.status}): ${detail}`,
    { transient, code: null, httpStatus: res.status },
  );
}

export default { sendWaplifyTemplate };
