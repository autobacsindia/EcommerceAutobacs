/**
 * WhatsApp order-update configuration — read from env on every call, so switching
 * mode or provider is a Railway variable change plus a restart.
 *
 * WHATSAPP_MODE (default `shadow`):
 *   off     nothing is queued, nothing is sent.
 *   shadow  every check runs and the message that WOULD go out is written to
 *           NotificationLog (status `shadow`) — nothing is sent. Works with no
 *           provider credentials at all, so the wiring can be watched in prod first.
 *   live    sent through the provider. Needs that provider's credentials; without
 *           them the channel is off (one warning per process).
 *
 * WHATSAPP_PROVIDER (default `waplify`):
 *   waplify  WAPLIFY_API_KEY, WAPLIFY_BASE_URL (default https://server.waplify.io),
 *            WAPLIFY_WABA_PHONE_ID (optional — the account's primary number otherwise)
 *   meta     WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_ACCESS_TOKEN (Cloud API direct)
 *
 * The order emails are untouched by every setting here. A missing variable must never
 * crash a worker or delay an email.
 *
 * Secrets (API key, access token, app/webhook secrets) are only ever read here and
 * passed to the client/webhook; nothing logs them.
 */

/** Our order event → the env var naming its approved Meta template, and its default name. */
export const TEMPLATE_ENV = {
  confirmed: ['WHATSAPP_TEMPLATE_ORDER_CONFIRMED', 'order_confirmed_v2'],
  shipped: ['WHATSAPP_TEMPLATE_ORDER_SHIPPED', 'order_shipped'],
  out_for_delivery: ['WHATSAPP_TEMPLATE_OUT_FOR_DELIVERY', 'order_out_for_delivery'],
  delivery_failed: ['WHATSAPP_TEMPLATE_DELIVERY_FAILED', 'order_delivery_failed'],
  delivered: ['WHATSAPP_TEMPLATE_ORDER_DELIVERED', 'order_delivered'],
  cancelled: ['WHATSAPP_TEMPLATE_ORDER_CANCELLED', 'order_cancelled'],
  payment_failed: ['WHATSAPP_TEMPLATE_PAYMENT_FAILED', 'payment_failed'],
  refund_initiated: ['WHATSAPP_TEMPLATE_REFUND_STARTED', 'refund_started'],
  refunded: ['WHATSAPP_TEMPLATE_REFUND_PROCESSED', 'refund_processed'],
  extra_paid: ['WHATSAPP_TEMPLATE_EXTRA_PAYMENT_RECEIVED', 'extra_payment_received'],
  invoice_ready: ['WHATSAPP_TEMPLATE_GST_INVOICE_SENT', 'gst_invoice_sent'],
  // Returns (services/whatsapp/returnWhatsApp.js) — the twins of the return emails.
  return_submitted: ['WHATSAPP_TEMPLATE_RETURN_RECEIVED', 'return_request_received'],
  return_approved: ['WHATSAPP_TEMPLATE_RETURN_APPROVED', 'return_approved'],
  return_pickup_booked: ['WHATSAPP_TEMPLATE_RETURN_PICKUP_BOOKED', 'return_pickup_booked'],
  return_rejected: ['WHATSAPP_TEMPLATE_RETURN_REJECTED', 'return_not_approved'],
  return_pickup_failed: ['WHATSAPP_TEMPLATE_RETURN_CANCELLED', 'return_cancelled'],
  return_refunded: ['WHATSAPP_TEMPLATE_RETURN_REFUNDED', 'return_refunded'],
};

export const WHATSAPP_MODES = Object.freeze(['off', 'shadow', 'live']);
export const WHATSAPP_PROVIDERS = Object.freeze(['waplify', 'meta']);
const DEFAULT_WAPLIFY_BASE_URL = 'https://server.waplify.io';
/** Meta's messaging limit on the number (Waplify dashboard: "Daily limit 2,000 customers"). */
const DEFAULT_DAILY_LIMIT = 2000;

/**
 * Progress milestones (services/orderProgressService.js). NO default name on purpose:
 * these templates are not approved at Meta yet, and sending an unapproved name fails
 * every message. Each one stays silent until its variable is set in Railway.
 * Body variables, in order — submit the templates with exactly these:
 *   preparing       {{1}} name, {{2}} order ref, {{3}} order link
 *   packed          {{1}} name, {{2}} order ref, {{3}} order link
 *   courier_booked  {{1}} name, {{2}} order ref, {{3}} courier, {{4}} tracking no., {{5}} tracking link
 *   still_on_it     {{1}} name, {{2}} order ref, {{3}} where it is (one line), {{4}} order link
 *   delayed         {{1}} name, {{2}} order ref, {{3}} expected delivery (a date, or
 *                   "to be confirmed — we will update you soon"), {{4}} contact link
 *                   (services/parcelDelayNoticeService.js; text in the PR / owner notes)
 *   ships_from      {{1}} name, {{2}} order ref, {{3}} ships from, {{4}} ships to, {{5}} order link
 *                   (services/shipsFromService.js; draft text in docs/whatsapp-templates.md)
 *   no_extra_payment {{1}} name, {{2}} order ref, {{3}} our support number
 *                   (utils/noExtraPayment.js; draft text in docs/whatsapp-templates.md)
 *   delivered_fitting {{1}} name, {{2}} order ref, {{3}} contact link. `delivered` plus the
 *                   fitting suggestion; replaces it on the last delivery message only
 *                   (utils/fittingAdvice.js; text in docs/whatsapp-templates.md)
 */
export const OPTIONAL_TEMPLATE_ENV = {
  preparing: 'WHATSAPP_TEMPLATE_ORDER_PREPARING',
  packed: 'WHATSAPP_TEMPLATE_ORDER_PACKED',
  courier_booked: 'WHATSAPP_TEMPLATE_COURIER_BOOKED',
  still_on_it: 'WHATSAPP_TEMPLATE_STILL_ON_IT',
  delayed: 'WHATSAPP_TEMPLATE_ORDER_DELAYED',
  ships_from: 'WHATSAPP_TEMPLATE_SHIPS_FROM',
  no_extra_payment: 'WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT',
  delivered_fitting: 'WHATSAPP_TEMPLATE_DELIVERED_FITTING',
  // Checkout rescue (services/checkoutRescueService.js): a salesperson sends a fresh
  // payment link to a customer whose website payment failed / expired / was cancelled.
  //   {{1}} name, {{2}} amount (the template prints the ₹), {{3}} payment link
  checkout_rescue: 'WHATSAPP_TEMPLATE_CHECKOUT_RESCUE',
  // Review request (services/reviewAskService.js): a salesperson asks a delivered
  // customer for a review, once per order. Two templates because WhatsApp refuses an
  // empty variable, so "and on Google" cannot be left blank in one template:
  //   review_request         {{1}} name, {{2}} order ref, {{3}} review link
  //   review_request_google  {{1}} name, {{2}} order ref, {{3}} review link, {{4}} Google review link
  // The Google one is used only while GOOGLE_REVIEW_URL is set (config/googleReview.js).
  review_request: 'WHATSAPP_TEMPLATE_REVIEW_REQUEST',
  review_request_google: 'WHATSAPP_TEMPLATE_REVIEW_REQUEST_GOOGLE',
  // A customer rang and their salesperson could not pick up (services/calls/callBackText.js).
  //   {{1}} name, {{2}} salesperson's first name
  missed_call: 'WHATSAPP_TEMPLATE_MISSED_CALL',
};

const DEFAULT_GRAPH_VERSION = 'v23.0';

const warned = new Set();
const warnOnce = (key, msg) => {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(msg);
};

/** off | shadow | live. Unset → shadow; anything unrecognised → shadow (never live by accident). */
export function getWhatsAppMode() {
  const raw = String(process.env.WHATSAPP_MODE || '').trim().toLowerCase();
  if (!raw) return 'shadow';
  if (WHATSAPP_MODES.includes(raw)) return raw;
  warnOnce(`mode:${raw}`, `[WhatsApp] WHATSAPP_MODE="${raw}" not recognised — using shadow (nothing is sent)`);
  return 'shadow';
}

/** waplify | meta. Unset → waplify; anything unrecognised → waplify. */
export function getWhatsAppProvider() {
  const raw = String(process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  if (!raw) return 'waplify';
  if (WHATSAPP_PROVIDERS.includes(raw)) return raw;
  warnOnce(`provider:${raw}`, `[WhatsApp] WHATSAPP_PROVIDER="${raw}" not recognised — using waplify`);
  return 'waplify';
}

const positiveInt = (raw, fallback) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/** The chosen provider's credentials, or null when any required one is missing. */
function providerCredentials(provider) {
  if (provider === 'meta') {
    const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    const accessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    if (!phoneNumberId || !accessToken) return null;
    return {
      phoneNumberId,
      accessToken,
      graphVersion: String(process.env.WHATSAPP_GRAPH_VERSION || '').trim() || DEFAULT_GRAPH_VERSION,
    };
  }
  const apiKey = String(process.env.WAPLIFY_API_KEY || '').trim();
  if (!apiKey) return null;
  const baseUrl = (String(process.env.WAPLIFY_BASE_URL || '').trim() || DEFAULT_WAPLIFY_BASE_URL).replace(/\/+$/, '');
  const wabaPhoneId = String(process.env.WAPLIFY_WABA_PHONE_ID || '').trim();
  return { apiKey, baseUrl, ...(wabaPhoneId ? { wabaPhoneId } : {}) };
}

/** Parse WHATSAPP_TEST_RECIPIENTS ("+9198…, 98…") into a Set of E.164 numbers, or null. */
const parseAllowlist = (raw, toE164) => {
  const list = String(raw || '')
    .split(',')
    .map((s) => toE164(s.trim()))
    .filter(Boolean);
  return list.length ? new Set(list) : null;
};

/**
 * The sending config, or null when the channel is off.
 *
 * In shadow mode the provider's credentials are spread in when present but are not
 * required — nothing is sent. In live mode missing credentials turn the channel off.
 *
 * @param {(phone: string) => string|null} toE164 - number normaliser (utils/identity.toE164India)
 * @returns {null | {
 *   mode: 'shadow'|'live', provider: 'waplify'|'meta', dailyLimit: number,
 *   language: string, templates: Record<string,string>, testRecipients: Set<string>|null,
 *   phoneNumberId?: string, accessToken?: string, graphVersion?: string,
 *   apiKey?: string, baseUrl?: string, wabaPhoneId?: string
 * }}
 */
export function getWhatsAppConfig(toE164) {
  const mode = getWhatsAppMode();
  if (mode === 'off') return null;
  const provider = getWhatsAppProvider();
  const creds = providerCredentials(provider);
  if (mode === 'live' && !creds) {
    warnOnce(`creds:${provider}`, provider === 'meta'
      ? '[WhatsApp] WHATSAPP_MODE=live but WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN not set — WhatsApp order updates are OFF (emails unaffected)'
      : '[WhatsApp] WHATSAPP_MODE=live but WAPLIFY_API_KEY not set — WhatsApp order updates are OFF (emails unaffected)');
    return null;
  }
  const templates = {};
  for (const [event, [envName, fallback]] of Object.entries(TEMPLATE_ENV)) {
    templates[event] = String(process.env[envName] || '').trim() || fallback;
  }
  for (const [event, envName] of Object.entries(OPTIONAL_TEMPLATE_ENV)) {
    const name = String(process.env[envName] || '').trim();
    if (name) templates[event] = name;
  }
  return {
    ...(creds || {}),
    mode,
    provider,
    dailyLimit: positiveInt(process.env.WHATSAPP_DAILY_LIMIT, DEFAULT_DAILY_LIMIT),
    language: String(process.env.WHATSAPP_TEMPLATE_LANGUAGE || '').trim() || 'en',
    templates,
    // While on Meta's test number, only these numbers can receive. Set it and every
    // other customer is skipped quietly instead of failing at Meta.
    testRecipients: toE164 ? parseAllowlist(process.env.WHATSAPP_TEST_RECIPIENTS, toE164) : null,
  };
}

/** For tests: forget which one-time warnings were already logged. */
export function _resetWhatsAppWarning() {
  warned.clear();
}

export default { getWhatsAppConfig, getWhatsAppMode, getWhatsAppProvider, TEMPLATE_ENV, OPTIONAL_TEMPLATE_ENV };
