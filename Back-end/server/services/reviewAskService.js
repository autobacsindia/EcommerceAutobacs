/**
 * The sales inbox's Reviews tab (owner 2026-12-18): every past customer whose order
 * was delivered and who has no Google review on file, for the sales team to ask.
 *
 *   - "Has a review" = a live GoogleReviewSubmission (pending or verified) on the
 *     customer's phone or on that order: the same dupKeys (`p:` / `o:`) the review
 *     screen refuses duplicates on. We cannot read Google itself, so a review the
 *     customer posted without telling us still shows here until someone uploads it.
 *   - Every GTM member sees every customer and their number (owner's choice, the
 *     same day). Nothing is "taken": ReviewAsk only says who asked last, so two people
 *     don't call the same customer twice without knowing. It never blocks.
 *   - A customer asked MAX_ASKS times drops off the list: asking more is nagging.
 *
 * Reads: delivered orders newest first by the existing { status, createdAt } index,
 * keyset-paged on (createdAt, _id); per page one `$in` on the review dupKeys index and
 * one `_id: $in` on ReviewAsk. A page scans at most SCAN_BATCHES × SCAN_BATCH orders,
 * so a run of reviewed customers can never turn one request into a collection scan.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import repo from '../repositories/reviewAskRepository.js';
import { normalizePhone, toE164India } from '../utils/identity.js';
import { getWhatsAppConfig } from '../config/whatsapp.js';
import { getGoogleReviewUrl } from '../config/googleReview.js';
import orderRepository from '../repositories/orderRepository.js';
import { sendOrderWhatsApp, enqueueOrderWhatsApp, templateFor } from './whatsapp/orderWhatsAppService.js';
import { isOptedOut } from './whatsapp/optOutService.js';
import { recordMessageSent } from './salesActivityService.js';
import { formatDateIST } from '../utils/datetime.js';
// The inbox's own gate (salesInboxService.canUseInbox), imported from its source so
// salesInboxService can import this file for the tab badge without a cycle.
import { canViewLeads as canUseInbox } from './teamLeadService.js';

export const REVIEW_PAGE_SIZE = 30;
export const MAX_ASKS = 2;
const SCAN_BATCH = 60;
const SCAN_BATCHES = 5;
const COUNT_BATCH = 200;
// A second tap by the same person within this window (a double click, a retry) is one ask.
const REPEAT_WINDOW_MS = 10 * 60_000;
const VIAS = Object.freeze(['call', 'whatsapp']);

const fail = (message, status) => new AppError(message, status);
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const orderRef = (o) => `AB-${idOf(o).slice(-8).toUpperCase()}`;

function assertInbox(actor) {
  if (!canUseInbox(actor)) throw fail('Only the sales team can see the Reviews list.', 403);
}

export function encodeReviewCursor(order) {
  return Buffer.from(JSON.stringify({ v: 1, c: new Date(order.createdAt).getTime(), i: idOf(order) })).toString('base64url');
}

export function decodeReviewCursor(raw) {
  if (raw == null || raw === '') return null;
  try {
    const c = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    if (c?.v !== 1 || !Number.isFinite(c.c) || !mongoose.isValidObjectId(c.i)) throw new Error('shape');
    return { createdAt: new Date(c.c), _id: new mongoose.Types.ObjectId(c.i) };
  } catch {
    throw fail('This list is out of date. Reload it.', 400);
  }
}

const shapeAsk = (a) => (a ? { byName: a.lastByName || '', at: a.lastAt, via: a.lastVia, count: a.count || 0 } : null);

/**
 * Who in one batch of delivered orders (newest first) is still to be asked: the
 * Reviews list and its tab badge both decide it here, so the two cannot disagree.
 * Returns, aligned with `orders`, `{ phone, ask }` for a customer to list or null.
 * `seen` holds the phones already decided (newer orders); it is updated in place,
 * so only a customer's newest delivered order counts.
 */
async function stillToAsk(orders, seen) {
  const phones = orders.map((o) => normalizePhone(o.shippingAddress?.phone || ''));
  const keys = orders.flatMap((o, i) => [`o:${idOf(o)}`, ...(phones[i] ? [`p:${phones[i]}`] : [])]);
  const [reviewed, asks] = await Promise.all([repo.liveReviewKeys(keys), repo.asksFor(phones.filter(Boolean))]);
  const done = new Set(reviewed);
  const askBy = new Map(asks.map((a) => [a._id, a]));
  return orders.map((o, i) => {
    const phone = phones[i];
    if (!phone || seen.has(phone)) return null; // no number to ask on; or this customer's newer order already decided
    seen.add(phone);
    if (done.has(`o:${idOf(o)}`) || done.has(`p:${phone}`)) return null;
    const ask = askBy.get(phone);
    if ((ask?.count || 0) >= MAX_ASKS) return null;
    return { phone, ask };
  });
}

/** Phones on the pages before `after`, so a repeat customer is listed once across pages too. */
async function phonesBefore(after) {
  if (!after) return new Set();
  return new Set((await repo.deliveredPhonesUpTo(after)).map((p) => normalizePhone(p)).filter(Boolean));
}

/**
 * GET /staff/sales-inbox/reviews?cursor= → { rows, nextCursor }.
 * Row: { key, kind: 'review', id (order), orderRef, name, phone, deliveredAt, lastAsk }.
 */
export async function listReviewAsks(actor, { cursor } = {}) {
  assertInbox(actor);
  let after = decodeReviewCursor(cursor);
  const rows = [];
  const seen = await phonesBefore(after);
  let more = true;
  let lastScanned = null;

  for (let batch = 0; batch < SCAN_BATCHES && rows.length < REVIEW_PAGE_SIZE && more; batch += 1) {
    const orders = await repo.deliveredOrders(after, SCAN_BATCH); // bounded: SCAN_BATCHES pages at most
    more = orders.length === SCAN_BATCH;
    if (!orders.length) break;
    const verdicts = await stillToAsk(orders, seen);

    for (let i = 0; i < orders.length; i += 1) {
      const o = orders[i];
      lastScanned = o;
      const v = verdicts[i];
      if (!v) continue;
      rows.push({
        key: `review:${idOf(o)}`,
        kind: 'review',
        id: idOf(o),
        orderRef: orderRef(o),
        name: o.shippingAddress?.fullName || '',
        phone: v.phone,
        deliveredAt: o.deliveredAt || null,
        at: o.deliveredAt || o.createdAt,
        lastAsk: shapeAsk(v.ask),
      });
      if (rows.length >= REVIEW_PAGE_SIZE) { more = more || i < orders.length - 1; break; }
    }
    after = lastScanned ? { createdAt: new Date(lastScanned.createdAt), _id: lastScanned._id } : after;
  }
  return { rows, nextCursor: more && lastScanned ? encodeReviewCursor(lastScanned) : null, maxAsks: MAX_ASKS };
}

/**
 * The Reviews tab badge: how many customers the list shows, across all its pages,
 * counted up to `cap` (the badge reads "99+" there, so counting on is wasted work).
 * Same rules as listReviewAsks (stillToAsk). Measured 2026-12-18 on the test cluster:
 * 376 delivered orders, the whole walk 4 ms on the { status, createdAt } index, so
 * no cache and no new index; it stops early once `cap` customers are found.
 */
export async function countReviewAsks(cap) {
  const seen = new Set();
  let after = null;
  let total = 0;
  for (;;) {
    const orders = await repo.deliveredOrders(after, COUNT_BATCH);
    if (!orders.length) return total;
    total += (await stillToAsk(orders, seen)).filter(Boolean).length;
    if (total >= cap) return cap;
    if (orders.length < COUNT_BATCH) return total;
    const last = orders[orders.length - 1];
    after = { createdAt: new Date(last.createdAt), _id: last._id };
  }
}

/**
 * POST /staff/sales-inbox/reviews/:orderId/asked { via: 'call' | 'whatsapp' } — the
 * Call or WhatsApp button was pressed for this customer. The phone is read from our
 * own order, never from the browser. A repeat by the same person within
 * REPEAT_WINDOW_MS is not a second ask. → { lastAsk }
 */
export async function recordReviewAsk(actor, orderId, body = {}, now = new Date()) {
  assertInbox(actor);
  const via = typeof body.via === 'string' ? body.via : '';
  if (!VIAS.includes(via)) throw fail('Was it a call or a WhatsApp message?', 400);
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 400);
  const order = await repo.orderForAsk(orderId);
  if (!order || order.status !== 'delivered') throw fail('Order not found.', 404);
  const phone = normalizePhone(order.shippingAddress?.phone || '');
  if (!phone) throw fail('This order has no phone number.', 400);

  const set = { lastAt: now, lastBy: actor._id, lastByName: String(actor.name || '').slice(0, 100), lastVia: via, lastOrder: order._id };
  try {
    const saved = await repo.addAsk(phone, actor._id, new Date(now.getTime() - REPEAT_WINDOW_MS), set);
    return { lastAsk: shapeAsk(saved), counted: true };
  } catch (err) {
    // The filter missed an existing document (this person, just now), so the upsert
    // collided on _id: a repeat, not a new ask.
    if (err?.code !== 11000) throw err;
    return { lastAsk: shapeAsk(await repo.askOf(phone)), counted: false };
  }
}

// ── The review request on WhatsApp: one per delivered order ─────────────────────
//
// A salesperson presses "Send review request" on a delivered order (the Reviews tab,
// or the order panel). The message is an approved WhatsApp TEMPLATE
// (`review_request`, config/whatsapp.js) sent through the same path as every other
// order message (orderWhatsAppService.sendOrderWhatsApp): consent, STOP, test-number
// list, daily cap and the order's once-only key all apply. It links to the order's
// product review page and, while GOOGLE_REVIEW_URL is set, to our Google page too.
//
// One per order, ever: ReviewWhatsApp's _id is the order id, claimed before the send.
// A second click reads "already sent on <date> by <name>". Nothing that did not go
// out keeps the claim, so a click that failed for a reason that can change (template
// not approved yet, practice mode, today's limit) can be tried again later.

export const REVIEW_EVENT = 'review_request';
const REPORT_DAYS = 30;
const REPORT_CAP = 2000;
const DAY_MS = 24 * 3_600_000;

const shapeSent = (r) => (r ? { at: r.at, byName: r.byName || '', status: r.status } : null);
const sentWords = (r) => `Already sent on ${formatDateIST(r.at)}${r.byName ? ` by ${r.byName}` : ''}.`;

/** Why a review WhatsApp cannot go to this order's customer right now, in plain words, or null. */
async function whyNotSendable(order) {
  if (order.status !== 'delivered') return 'Only a delivered order can be asked for a review.';
  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg) return 'WhatsApp sending is switched off.';
  if (cfg.mode !== 'live') return 'WhatsApp is in practice mode, so nothing is sent yet.';
  if (!templateFor(cfg, REVIEW_EVENT).template) return 'The WhatsApp review message is waiting for Meta approval. Call the customer for now.';
  if (order.whatsappOptIn !== true) return 'This customer did not tick "updates on WhatsApp" at checkout. Call them instead.';
  const to = toE164India(order.shippingAddress?.phone);
  if (!to) return 'No valid Indian mobile number on this order. Call them instead.';
  if (await isOptedOut(to)) return 'This customer replied STOP on WhatsApp. Call them instead.';
  return null;
}

async function loadOrderForWhatsApp(orderId) {
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 400);
  const order = await repo.orderForReviewWhatsApp(orderId);
  if (!order) throw fail('Order not found.', 404);
  return order;
}

/**
 * GET /staff/sales-inbox/reviews/:orderId/whatsapp → { delivered, sent, blocked, googleIncluded }.
 * `sent` = who sent it and when (null if never); `blocked` = why the button would not
 * send right now (null when it would).
 */
export async function reviewWhatsAppStatus(actor, orderId) {
  assertInbox(actor);
  const order = await loadOrderForWhatsApp(orderId);
  const sent = await repo.reviewWhatsAppOf(order._id);
  const delivered = order.status === 'delivered';
  if (sent && sent.status !== 'sending') return { delivered, sent: shapeSent(sent), blocked: null, googleIncluded: false };
  const cfg = getWhatsAppConfig(toE164India);
  return {
    delivered,
    sent: null,
    blocked: sent ? 'Someone is sending it right now.' : await whyNotSendable(order),
    googleIncluded: !!(cfg && templateFor(cfg, REVIEW_EVENT).google),
  };
}

/** What the person who pressed the button is told, per sendOrderWhatsApp result. */
const NOT_SENT_WORDS = Object.freeze({
  disabled: 'WhatsApp sending is switched off.',
  shadow: 'WhatsApp is in practice mode, so it did not send.',
  'no-template': 'The WhatsApp review message is waiting for Meta approval. Call the customer for now.',
  'no-consent': 'This customer did not tick "updates on WhatsApp" at checkout. Call them instead.',
  'bad-phone': 'No valid Indian mobile number on this order. Call them instead.',
  'opted-out': 'This customer replied STOP on WhatsApp. Call them instead.',
  'not-allowlisted': 'Test mode: only the test numbers get WhatsApp messages.',
  'daily-limit': "Today's WhatsApp limit is used up. Try again tomorrow.",
  'no-link': 'Nothing on this order has a review page to link to. Call the customer instead.',
  stale: 'This order is no longer delivered (returned or refunded), so it was not sent.',
  'not-found': 'Order not found.',
});

/**
 * POST /staff/sales-inbox/reviews/:orderId/whatsapp → { outcome, message, sent }.
 *   outcome: sent | retrying | already | not_sent
 * Never optimistic: `sent` is what was saved, and only a message WhatsApp accepted (or
 * one the queue is retrying) counts. A send also counts as an "ask" on the Reviews tab
 * and as a WhatsApp message in the sales activity report.
 */
export async function sendReviewWhatsApp(actor, orderId, now = new Date(), deps = {}) {
  assertInbox(actor);
  const order = await loadOrderForWhatsApp(orderId);
  const existing = await repo.reviewWhatsAppOf(order._id);
  if (existing) {
    return existing.status === 'sending'
      ? { outcome: 'already', message: `${existing.byName || 'Someone'} is sending it right now.`, sent: shapeSent(existing) }
      : { outcome: 'already', message: sentWords(existing), sent: shapeSent(existing) };
  }
  if (order.status !== 'delivered') throw fail('Only a delivered order can be asked for a review.', 409);
  const phone = normalizePhone(order.shippingAddress?.phone || '');
  if (!phone) throw fail('This order has no phone number.', 400);

  const byName = String(actor.name || '').slice(0, 100);
  try {
    await repo.claimReviewWhatsApp(order._id, { at: now, by: actor._id, byName });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const won = await repo.reviewWhatsAppOf(order._id); // the other click got there first
    return { outcome: 'already', message: won ? sentWords(won) : 'Already sent.', sent: shapeSent(won) };
  }

  const send = deps.sendOrderWhatsApp || sendOrderWhatsApp;
  let result;
  try {
    result = await send(order._id, REVIEW_EVENT);
  } catch (err) {
    // A blip: the queue retries; the order's once-only key keeps it to one message.
    (deps.enqueueOrderWhatsApp || enqueueOrderWhatsApp)(order._id, REVIEW_EVENT);
    console.warn(`[ReviewWhatsApp] order ${order._id} will be retried: ${err.message}`);
    result = { status: 'retrying' };
  }

  const status = result?.status;
  if (status === 'sent' || status === 'retrying' || status === 'skipped') {
    // 'skipped' = the order's once-only key was already used: it went out before.
    const saved = await repo.setReviewWhatsAppStatus(order._id, status === 'retrying' ? 'retrying' : 'sent');
    await countAsAsk(actor, order, phone, now);
    if (status === 'sent') await recordMessageSent({ user: actor, phone: toE164India(phone), key: `review:${order._id}`, at: now });
    return {
      outcome: status === 'retrying' ? 'retrying' : 'sent',
      message: status === 'retrying' ? 'WhatsApp did not answer, so it will try again in a minute.' : 'Review request sent on WhatsApp.',
      sent: shapeSent(saved),
    };
  }
  if (status === 'failed') {
    // Refused for good; the once-only key stays used, so it cannot be sent again.
    const saved = await repo.setReviewWhatsAppStatus(order._id, 'failed');
    return { outcome: 'not_sent', message: 'WhatsApp refused this message. Call the customer instead.', sent: shapeSent(saved) };
  }
  // Nothing went out: give the claim back so a later click can try again. The daily cap
  // keeps the order's once-only key used (orderWhatsAppService), so free it too.
  if (status === 'daily-limit') {
    await orderRepository.releaseWhatsAppNotified(order._id, REVIEW_EVENT)
      .catch((e) => console.error(`[ReviewWhatsApp] could not free the key on order ${order._id}: ${e.message}`));
  }
  await repo.releaseReviewWhatsApp(order._id);
  return { outcome: 'not_sent', message: NOT_SENT_WORDS[status] || `WhatsApp did not send (${status}).`, sent: null };
}

/** The review WhatsApp is also an ask on the Reviews tab (best effort: the message already went). */
async function countAsAsk(actor, order, phone, now) {
  try {
    await recordReviewAsk(actor, order._id, { via: 'whatsapp' }, now);
  } catch (err) {
    console.warn(`[ReviewWhatsApp] could not record the ask for order ${order._id}: ${err.message}`);
  }
}

/**
 * GET /staff/sales-inbox/reviews/stats → { days, delivered, asked, googleLinkSet }.
 * Of the orders delivered in the last 30 days, how many customers were asked for a
 * review: a review WhatsApp sent for that order, or a Call/WhatsApp ask on the Reviews
 * tab for that customer after the delivery. Bounded at REPORT_CAP orders.
 */
export async function reviewAskStats(actor, now = new Date()) {
  assertInbox(actor);
  const since = new Date(now.getTime() - REPORT_DAYS * DAY_MS);
  const orders = await repo.deliveredSince(since, REPORT_CAP);
  const phones = orders.map((o) => normalizePhone(o.shippingAddress?.phone || ''));
  const [sends, asks] = await Promise.all([
    orders.length ? repo.reviewWhatsAppsFor(orders.map((o) => o._id)) : [],
    phones.some(Boolean) ? repo.asksFor([...new Set(phones.filter(Boolean))]) : [],
  ]);
  const sentFor = new Set(sends.filter((r) => r.status === 'sent' || r.status === 'retrying').map((r) => idOf(r._id)));
  const askBy = new Map(asks.map((a) => [a._id, a]));
  const asked = orders.filter((o, i) => {
    if (sentFor.has(idOf(o))) return true;
    const a = phones[i] && askBy.get(phones[i]);
    return !!a && new Date(a.lastAt) >= new Date(o.deliveredAt);
  }).length;
  return { days: REPORT_DAYS, delivered: orders.length, asked, capped: orders.length >= REPORT_CAP, googleLinkSet: !!getGoogleReviewUrl() };
}

export default {
  listReviewAsks, countReviewAsks, recordReviewAsk, reviewWhatsAppStatus, sendReviewWhatsApp, reviewAskStats, MAX_ASKS,
};
