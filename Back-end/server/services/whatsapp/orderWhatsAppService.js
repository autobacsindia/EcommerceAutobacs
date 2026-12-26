/**
 * WhatsApp order updates — the WhatsApp twin of orderStatusEmailService.
 *
 * Every customer order email (confirmed, shipped, out for delivery, missed delivery,
 * delivered, cancelled, payment failed, refund started, refund processed, extra
 * payment received, GST invoice sent) — and every return email (returnWhatsApp.js) — has a
 * WhatsApp message enqueued BESIDE it, as its own `send-order-whatsapp` job. Separate
 * jobs on purpose: a WhatsApp failure never retries, delays or blocks the email, and
 * an email failure never re-sends the WhatsApp message.
 *
 * Sent only when ALL of these hold, checked by the worker at send time:
 *   • the channel is on (config/whatsapp.js: WHATSAPP_MODE live + provider creds);
 *     in SHADOW mode every check below still runs and the message that would have
 *     gone out is logged (NotificationLog status `shadow`) — nothing is sent;
 *   • the customer said yes for this order (Order.whatsappOptIn === true);
 *   • the delivery phone is a valid Indian mobile (utils/identity.toE164India);
 *   • the number has not replied STOP (services/whatsapp/optOutService.js);
 *   • today's send cap is not used up (services/whatsapp/dailyLimit.js);
 *   • the message is still true (stillRelevant — the same rule the email uses);
 *   • it has not been sent before (Order.whatsappNotified, same keys as the email).
 *
 * Every outcome a member of staff would want to see — sent, skipped and why, failed
 * and why — is written to NotificationLog (one row per event key, updated in place),
 * which the staff order page reads (GET /whatsapp/orders/:id/messages).
 *
 * Idempotency is CLAIM-FIRST: the key is added to whatsappNotified atomically before
 * the send, and given back if the send fails transiently. That makes two concurrent
 * jobs for the same event send once. The cost: a worker that dies between the claim
 * and the send loses that one message — chosen over the alternative (a duplicate
 * WhatsApp message on every lost response), and the email still went out.
 */

import orderRepository from '../../repositories/orderRepository.js';
import notificationLogRepository from '../../repositories/notificationLogRepository.js';
// Namespace import: this module is pulled in by many services, and a test that stubs
// the queue module with only the one export it needs must not fail to load here.
import * as queues from '../../queue/queues.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { cancellationReasonLabel } from '../../config/cancellationReasons.js';
import { toE164India } from '../../utils/identity.js';
import { storefrontOrigin, trackOrderUrl } from '../../utils/storefrontUrl.js';
import { notificationKey, stillRelevant, paymentFailedEmailDelayMs } from '../orderNotificationRules.js';
import { sendTemplate, LOG_PROVIDER } from './provider.js';
import { isOptedOut } from './optOutService.js';
import { takeDailySlot } from './dailyLimit.js';
import { STILL_ON_IT_LINES } from '../../utils/orderProgressEmail.js';
import { delayDateLine, parseDelayKey } from '../../utils/parcelDelay.js';
import { shipsFromNotice } from '../../utils/shipsFrom.js';
import { switchedOff } from '../shipsFromSwitch.js';
import { NO_EXTRA_PAYMENT } from '../../utils/noExtraPayment.js';
import { showFittingAdvice } from '../../utils/fittingAdvice.js';
import { customerOwesUs } from '../customerBalance.js';
import { companyInfo } from '../../config/company.js';
import { enqueueOrderPush } from '../appPush/orderPush.js';
import { customerSnapshot } from '../customerMessageLog.js';
import returnRequestRepository from '../../repositories/returnRequestRepository.js';
import { OFFLINE_METHOD_WORDS } from '../../utils/returnEmailTemplates.js';
import { getGoogleReviewUrl } from '../../config/googleReview.js';
import { mintReviewToken, reviewLinkUrl } from '../reviewLinkService.js';

export const WHATSAPP_JOB = 'send-order-whatsapp';

/** Our event → NotificationLog.event. */
const LOG_EVENT = {
  confirmed: 'order_confirmed',
  shipped: 'order_shipped',
  out_for_delivery: 'order_out_for_delivery',
  delivery_failed: 'order_delivery_failed',
  // A parcel running late (services/parcelDelayNoticeService.js). Sent only once its
  // template is approved at Meta and named in Railway (WHATSAPP_TEMPLATE_ORDER_DELAYED).
  delayed: 'order_delayed',
  delivered: 'order_delivered',
  cancelled: 'order_cancelled',
  payment_failed: 'payment_failed',
  refund_initiated: 'refund_started',
  refunded: 'refund_processed',
  // Progress milestones (services/orderProgressService.js). Sent only once their
  // template is approved at Meta and named in Railway — see config/whatsapp.js.
  preparing: 'order_preparing',
  packed: 'order_packed',
  courier_booked: 'order_courier_booked',
  still_on_it: 'order_still_on_it',
  // Procurement confirmed where the order ships from. Also behind the ships-from switch.
  ships_from: 'order_ships_from',
  // Just before delivery: shipping is paid, do not pay the delivery agent. Behind its own
  // switch (CUSTOMER_NO_EXTRA_PAYMENT) and only to a customer who owes us nothing.
  no_extra_payment: 'order_no_extra_payment',
  // Money and paperwork after the order (extraChargeEffects / gstInvoiceService).
  extra_paid: 'order_extra_payment_received',
  invoice_ready: 'gst_invoice_sent',
  // Returns (services/whatsapp/returnWhatsApp.js): one message per return email.
  return_submitted: 'return_requested',
  return_approved: 'return_approved',
  return_pickup_booked: 'return_pickup_booked',
  return_rejected: 'return_rejected',
  return_pickup_failed: 'return_cancelled',
  return_refunded: 'return_refunded',
  // A salesperson's fresh payment link from the checkout-rescue queue
  // (services/checkoutRescueService.js). Only once WHATSAPP_TEMPLATE_CHECKOUT_RESCUE is set.
  checkout_rescue: 'checkout_rescue',
  // A salesperson asks a delivered customer for a review (services/reviewAskService.js).
  // Only once WHATSAPP_TEMPLATE_REVIEW_REQUEST (or its _GOOGLE twin) is set.
  review_request: 'review_request',
};

/** Events about one return; they need the ReturnRequest (opts.returnId) to send. */
export const isReturnEvent = (status) => typeof status === 'string' && status.startsWith('return_');

/** Plain-English reasons, shown on the staff order page. */
export const SKIP_REASONS = Object.freeze({
  'no-consent': 'Customer did not agree to WhatsApp updates for this order',
  'bad-phone': 'No valid Indian mobile number on the order',
  'opted-out': 'Customer replied STOP on WhatsApp',
  'not-allowlisted': 'Test mode: number not in WHATSAPP_TEST_RECIPIENTS',
  'daily-limit': 'Daily WhatsApp limit reached',
  'balance-due': 'Customer still owes us money, so this message goes by email only',
});

export const WHATSAPP_EVENTS = new Set(Object.keys(LOG_EVENT));

/** The customer-facing order reference used in every email and message. */
export const orderRef = (order) => `AB-${String(order._id).slice(-8).toUpperCase()}`;

/** 1,234 or 1,234.50 — the template already prints the ₹. */
export const formatAmount = (n) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** "Changed my mind" from a reason code; free text passes through. */
const cancelReason = (order) => {
  const label = cancellationReasonLabel(order.cancellationReason);
  return label || 'Not stated';
};

/**
 * The approved template for an event, and (review_request only) the Google review link
 * it carries. review_request has two templates (config/whatsapp.js): the Google one
 * while GOOGLE_REVIEW_URL is set and that template is named, else the plain one. Null
 * template = not approved/named yet, so nothing is sent.
 *
 * `fitting`: this delivered message should carry the fitting suggestion
 * (utils/fittingAdvice.js). Used only once its template is named; same variables, so the
 * present `delivered` template keeps going out until then.
 */
export function templateFor(cfg, status, { fitting = false } = {}) {
  if (status === 'delivered' && fitting && cfg.templates.delivered_fitting) {
    return { template: cfg.templates.delivered_fitting, google: null };
  }
  if (status !== 'review_request') return { template: cfg.templates[status] || null, google: null };
  const google = getGoogleReviewUrl();
  if (google && cfg.templates.review_request_google) return { template: cfg.templates.review_request_google, google };
  return { template: cfg.templates.review_request || null, google: null };
}

/**
 * The link a review request points at: the signed "review this product" page for the
 * first product on the order that still has a page (no login needed, like the review
 * email), else that product's own page. Null when nothing on the order can be reviewed.
 * Needs `items.product` populated with `slug`.
 */
export function orderReviewLink(order, origin) {
  const product = (order.items || [])
    .map((item) => (item.product && typeof item.product === 'object' ? item.product : null))
    .find((p) => p?.slug);
  if (!product) return null;
  try {
    return reviewLinkUrl(mintReviewToken(order._id, product._id).token);
  } catch {
    // No signing secret: the product page, where a signed-in customer can review.
    return `${origin}/products/${encodeURIComponent(product.slug)}#reviews`;
  }
}

/**
 * The body variables {{1}}…{{n}} for an event's template, in order — or null when a
 * link the template needs cannot be built (FRONTEND_URL unset), in which case nothing
 * is sent rather than a message with a hole in it.
 *
 * Kept in step with the template wording handed to the owner (see the Phase 2 notes):
 * changing the ORDER of variables here without re-approving the template sends
 * customers the wrong values in the wrong places.
 */
export function buildTemplateParams(order, status, { shipment = null, user = null, amount = null, stage = null, detail = null, ret = null, google = null } = {}) {
  const origin = storefrontOrigin();
  if (!origin) return null;
  const name = (order.shippingAddress?.fullName || user?.name || 'there').trim();
  const ref = orderRef(order);
  const src = shipment || order;
  const trackingNumber = String(src.trackingNumber || '').trim();
  const trackLink = src.carrier?.trackingUrl
    || trackOrderUrl(trackingNumber && trackingNumber === order.trackingNumber ? trackingNumber : undefined);
  // A guest has no account page to land on; /track works for everyone.
  const orderLink = user && !user.isGuest ? `${origin}/orders/${order._id}` : trackOrderUrl();
  const refundAmount = Number.isFinite(Number(amount)) && Number(amount) > 0
    ? Number(amount)
    : Number(order.refundDetails?.amount) || Number(order.totalAmount) || 0;

  switch (status) {
    case 'confirmed':
      return [name, formatAmount(order.totalAmount), ref, orderLink];
    case 'shipped':
      return [name, ref, src.carrier?.name || 'our courier partner', trackingNumber || 'to be shared soon', trackLink];
    case 'out_for_delivery':
      return [name, ref];
    case 'delivery_failed':
      return [name, ref, trackLink];
    case 'delivered':
      return [name, ref, `${origin}/contact`];
    case 'delayed':
      // `stage` carries the delay key ('date-…' / 'late-…'): the message says what
      // was decided, never a staff-only reason.
      if (!parseDelayKey(stage)) return null;
      return [name, ref, delayDateLine(stage), `${origin}/contact`];
    case 'cancelled':
      return [name, ref, cancelReason(order)];
    case 'payment_failed':
      // Same target as the email: a signed-in customer retries from the order page.
      return [name, ref, user && !user.isGuest ? `${origin}/orders/${order._id}` : origin];
    case 'checkout_rescue':
      // The order's own Razorpay link: no link, no message (never a hole in it).
      return order.paymentLinkUrl ? [name, formatAmount(order.totalAmount), order.paymentLinkUrl] : null;
    case 'review_request': {
      const link = orderReviewLink(order, origin);
      if (!link) return null;
      return google ? [name, ref, link, google] : [name, ref, link];
    }
    case 'refund_initiated':
    case 'refunded':
      return [name, formatAmount(refundAmount), ref];
    case 'preparing':
    case 'packed':
      return [name, ref, orderLink];
    case 'courier_booked':
      return [name, ref, src.carrier?.name || 'our courier partner', trackingNumber || 'to be shared soon', trackLink];
    case 'still_on_it':
      return [name, ref, stillOnItLine(stage), orderLink];
    case 'ships_from': {
      // `stage` is the confirm's number; null (nothing sent) once it is no longer true.
      const notice = shipsFromNotice(order, stage);
      return notice ? [name, ref, notice.line, notice.to || 'your address', orderLink] : null;
    }
    case NO_EXTRA_PAYMENT:
      return companyInfo.phone ? [name, ref, companyInfo.phone] : null;
    case 'extra_paid':
      // The amount of THIS extra (never the order total) and what it was for.
      if (!(Number(amount) > 0)) return null;
      return [name, formatAmount(amount), ref, String(detail || '').trim() || 'an extra charge on your order'];
    case 'invoice_ready':
      return [name, String(detail || '').trim() || 'your GST invoice', ref];
    default:
      return isReturnEvent(status) ? returnParams(status, { name, ref, origin, ret }) : null;
  }
}

/**
 * The return messages, read off the return AS IT IS NOW (like the return email), so a
 * corrected AWB or refund amount is what the customer sees. Null when the return is
 * missing or a value the message is about is missing — nothing is sent rather than a
 * message with a hole in it.
 */
function returnParams(status, { name, ref, origin, ret }) {
  if (!ret) return null;
  switch (status) {
    case 'return_submitted':
    case 'return_approved':
      return [name, ref];
    case 'return_pickup_booked': {
      const awb = String(ret.courier?.trackingNumber || '').trim();
      if (!awb) return null;
      return [name, ref, String(ret.courier?.provider || '').trim() || 'our courier partner', awb];
    }
    case 'return_rejected':
      return [name, ref, String(ret.rejectionReason || '').trim().slice(0, 200) || 'please see the email we sent you'];
    case 'return_pickup_failed':
      return [name, ref, `${origin}/contact`];
    case 'return_refunded': {
      const amt = Number(ret.refund?.finalAmount);
      if (!(amt > 0)) return null;
      const how = ret.refund?.method === 'offline'
        ? `by ${OFFLINE_METHOD_WORDS[ret.refund?.offlineMethod] || 'an offline payment'}`
        : 'to your original payment method';
      return [name, formatAmount(amt), ref, how];
    }
    default:
      return null;
  }
}

/** still_on_it: where the order is, in the same words as the email. */
const stillOnItLine = (stage) => STILL_ON_IT_LINES[stage] || 'our team is working on it';

/** Best-effort audit row; a logging failure must never fail or re-send the message. */
const logMessage = async (fields) => {
  try {
    await notificationLogRepository.upsertByNotificationId(fields.notificationId, fields);
  } catch (err) {
    console.error(`[WhatsApp] Could not write notification log ${fields.notificationId}: ${err.message}`);
  }
};

/**
 * Send the WhatsApp message for one order event, at most once.
 *
 * @param {string} orderId
 * @param {string} status - one of WHATSAPP_EVENTS
 * @param {object} [opts]
 * @param {string} [opts.shipmentId] - one parcel, like the email
 * @param {string|number} [opts.occurrence] - step number / refund id, like the email
 * @param {number} [opts.amount] - refund / extra amount in ₹
 * @param {string} [opts.detail] - extra_paid: what it was for; invoice_ready: invoice number
 * @param {boolean} [opts.finalAttempt] - the queue's last try: a transient failure is
 *   recorded as failed (and kept claimed) instead of thrown for another retry
 * @param {object} [deps] - injected for tests
 * @returns {Promise<{status: string, messageId?: string}>}
 *   sent | shadow | disabled | off | unsupported | no-template | not-found | skipped | stale |
 *   no-consent | bad-phone | opted-out | not-allowlisted | balance-due | no-link | daily-limit | failed
 * @throws on a TRANSIENT send failure, so BullMQ retries (the claim is released first)
 */
export async function sendOrderWhatsApp(orderId, status, opts = {}, deps = {}) {
  const { shipmentId = null, occurrence = null, amount = null, detail = null, returnId = null, finalAttempt = false } = opts;
  const send = deps.send || sendTemplate;

  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg) return { status: 'disabled' };
  if (!WHATSAPP_EVENTS.has(status)) return { status: 'unsupported' };
  if (await switchedOff(status)) return { status: 'off' };

  const order = await orderRepository.findById(orderId, [
    { path: 'user', select: 'name email isGuest' },
    // The review request links to a product's review page.
    ...(status === 'review_request' ? [{ path: 'items.product', select: 'slug' }] : []),
  ]);
  if (!order) return { status: 'not-found' };

  const key = notificationKey(status, shipmentId, occurrence);
  if (order.whatsappNotified?.includes(key)) return { status: 'skipped' };

  const shipment = shipmentId
    ? (order.shipments || []).find((s) => String(s._id) === String(shipmentId))
    : null;
  if (shipmentId && !shipment) return { status: 'not-found' };
  if (!stillRelevant(order, status, shipment, occurrence)) return { status: 'stale' };

  // A return message needs its return, and the return must belong to this order.
  let ret = null;
  if (isReturnEvent(status)) {
    ret = returnId ? await returnRequestRepository.findById(returnId).lean() : null;
    if (!ret || String(ret.order) !== String(order._id)) return { status: 'not-found' };
  }

  // A progress event whose template has not been approved yet sends nothing rather
  // than a template name Meta would reject (config/whatsapp.js OPTIONAL_TEMPLATES).
  const picked = templateFor(cfg, status, {
    fitting: status === 'delivered' && showFittingAdvice(order, shipment),
  });
  if (!picked.template) return { status: 'no-template' };

  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const notificationId = `wa:${order._id}:${key}`;
  const providerName = LOG_PROVIDER[cfg.provider] || 'waplify';
  // Who it was for, copied onto the row for the "Messages sent to customers" page.
  const who = Object.fromEntries(Object.entries(customerSnapshot({ order, user })).filter(([, v]) => v !== undefined));
  const logBase = (recipient, template) => ({
    ...who,
    orderId: order._id,
    ...(user?._id ? { userId: user._id } : {}),
    type: 'whatsapp',
    event: LOG_EVENT[status],
    recipient: recipient || '(none)',
    provider: providerName,
    metadata: { template: template || picked.template, mode: cfg.mode, key },
  });
  // A "not sent, and here is why" row for the staff order page. Same id as the send
  // row, so a retried job updates it rather than adding another.
  const skip = async (reason, recipient = null) => {
    await logMessage({ ...logBase(recipient), notificationId, status: 'skipped', errorMessage: SKIP_REASONS[reason] });
    return { status: reason };
  };

  // Consent is per order and must be an explicit yes. Absent (every order placed
  // before this feature) is a no.
  if (order.whatsappOptIn !== true) return skip('no-consent');

  const to = toE164India(order.shippingAddress?.phone);
  if (!to) {
    console.warn(`[WhatsApp] ${status} for order ${orderId} skipped: no valid Indian mobile on the order`);
    return skip('bad-phone');
  }
  if (await isOptedOut(to)) return skip('opted-out', to);
  if (cfg.testRecipients && !cfg.testRecipients.has(to)) return skip('not-allowlisted', to);

  if (status === NO_EXTRA_PAYMENT && await customerOwesUs(order)) return skip('balance-due', to);

  const params = buildTemplateParams(order, status, { shipment, user, amount, stage: occurrence, detail, ret, google: picked.google });
  if (!params) {
    console.warn(`[WhatsApp] Cannot build the ${status} message for order ${orderId} (FRONTEND_URL unset or a value missing) — skipped`);
    return { status: 'no-link' };
  }

  const { template } = picked;
  const base = logBase(to, template);

  // Shadow: everything above ran for real; record what would have gone out and stop.
  // No claim, so switching to live later is not blocked by a shadow "send".
  if (cfg.mode !== 'live') {
    await logMessage({
      ...base, notificationId, status: 'shadow',
      metadata: { ...base.metadata, params: params.map(String) },
    });
    console.log(`[WhatsApp][shadow] would send ${template} (${status}) for order ${orderId}`);
    return { status: 'shadow' };
  }

  // Claim before sending: of two racing jobs only one gets past this line.
  const claimed = await orderRepository.claimWhatsAppNotified(order._id, key);
  if (!claimed) return { status: 'skipped' };

  // After the claim, so a job that lost the race never uses up a slot.
  const slot = await takeDailySlot(cfg.dailyLimit);
  if (!slot.allowed) {
    // Kept claimed: retrying in minutes cannot help, and a burst of retries tomorrow
    // morning would be worse than one missed update (the email still went out).
    console.error(`[WhatsApp] Daily limit (${cfg.dailyLimit}) reached — ${status} for order ${orderId} not sent`);
    await logMessage({ ...base, notificationId, status: 'failed', errorMessage: SKIP_REASONS['daily-limit'] });
    return { status: 'daily-limit' };
  }

  try {
    const { messageId } = await send({
      to, template, language: cfg.language, params, contactName: order.shippingAddress?.fullName || user?.name || '',
    }, cfg);
    await logMessage({
      ...base, notificationId, status: 'success', providerId: messageId, errorMessage: null,
      deliveryStatus: 'accepted', deliveryStatusAt: new Date(),
    });
    return { status: 'sent', messageId };
  } catch (err) {
    const reason = String(err?.message || 'unknown error').slice(0, 500);
    if (err?.transient !== false && !finalAttempt) {
      // Could be a blip: give the key back and let BullMQ retry the job. The row says
      // "retrying" meanwhile, so staff never see a silent gap.
      await orderRepository.releaseWhatsAppNotified(order._id, key).catch((releaseErr) =>
        console.error(`[WhatsApp] Could not release ${key} on order ${orderId}: ${releaseErr.message}`));
      console.warn(`[WhatsApp] ${status} for order ${orderId} failed, will retry: ${reason}`);
      await logMessage({ ...base, notificationId, status: 'retrying', errorMessage: reason });
      throw err;
    }
    // Refused for good (bad number, template not approved, …) or out of retries.
    // Keep the claim — a later re-run must not send it after all — and record why.
    console.error(`[WhatsApp] ${status} for order ${orderId} failed${finalAttempt ? ' after all retries' : ' permanently'}: ${reason}`);
    await logMessage({ ...base, notificationId, status: 'failed', errorMessage: reason });
    return { status: 'failed' };
  }
}

// ── Enqueue ──────────────────────────────────────────────────────────────────────

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

/**
 * Queue the WhatsApp message for an order event. Call it right beside the email
 * enqueue for the same event, with the same shipment/occurrence, so both channels key
 * the event identically.
 *
 * Best-effort and never throws: a Redis outage or an unconfigured channel must not
 * fail the staff click or Razorpay webhook that triggered it. Deterministic jobId, so
 * a double-fired hook queues one job; whatsappNotified is the durable guard after it.
 *
 * @param {string|object} orderId
 * @param {string} status
 * @param {{shipmentId?: string, occurrence?: string|number, amount?: number, delayMs?: number}} [opts]
 */
export function enqueueOrderWhatsApp(orderId, status, opts = {}) {
  // The app notification for the same event rides on this call — every customer
  // order event already reaches here — and is queued BEFORE any WhatsApp check, so
  // it goes out whether or not WhatsApp is set up or the customer opted in. Its own
  // job and its own idempotency (services/appPush/orderPush.js); WhatsApp below is
  // unchanged.
  enqueueOrderPush(orderId, status, opts);
  if (!WHATSAPP_EVENTS.has(status) || !queueConfigured()) return null;
  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg || !templateFor(cfg, status).template) return null;
  const { shipmentId = null, occurrence = null, amount = null, detail = null, returnId = null } = opts;
  const id = String(orderId);
  // BullMQ refuses ':' in a custom job id.
  const jobId = `wa|${id}|${notificationKey(status, shipmentId, occurrence).replace(/:/g, '|')}`;
  const delay = opts.delayMs ?? (status === 'payment_failed' ? paymentFailedEmailDelayMs() : 0);
  try {
    return queues.getNotificationsQueue()
      .add(
        WHATSAPP_JOB,
        {
          orderId: id, status,
          ...(shipmentId ? { shipmentId: String(shipmentId) } : {}),
          ...(occurrence != null ? { occurrence } : {}),
          ...(amount != null ? { amount } : {}),
          ...(detail ? { detail: String(detail).slice(0, 200) } : {}),
          ...(returnId ? { returnId: String(returnId) } : {}),
        },
        {
          jobId,
          ...(delay > 0 ? { delay } : {}),
          // Meta throttles in bursts: fewer, further-apart retries than an email.
          attempts: 5,
          backoff: { type: 'exponential', delay: 30_000 },
        },
      )
      .catch((err) => console.error(`[WhatsApp] Failed to enqueue ${status} for order ${id}:`, err.message));
  } catch (err) {
    console.error(`[WhatsApp] Failed to enqueue ${status} for order ${id}:`, err.message);
    return null;
  }
}

export default { sendOrderWhatsApp, enqueueOrderWhatsApp, buildTemplateParams, WHATSAPP_JOB };
