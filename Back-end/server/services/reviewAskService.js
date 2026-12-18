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
import { normalizePhone } from '../utils/identity.js';
import { canUseInbox } from './salesInboxService.js';

export const REVIEW_PAGE_SIZE = 30;
export const MAX_ASKS = 2;
const SCAN_BATCH = 60;
const SCAN_BATCHES = 5;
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
 * GET /staff/sales-inbox/reviews?cursor= → { rows, nextCursor }.
 * Row: { key, kind: 'review', id (order), orderRef, name, phone, deliveredAt, lastAsk }.
 */
export async function listReviewAsks(actor, { cursor } = {}) {
  assertInbox(actor);
  let after = decodeReviewCursor(cursor);
  const rows = [];
  const seen = new Set();
  let more = true;
  let lastScanned = null;

  for (let batch = 0; batch < SCAN_BATCHES && rows.length < REVIEW_PAGE_SIZE && more; batch += 1) {
    const orders = await repo.deliveredOrders(after, SCAN_BATCH); // bounded: SCAN_BATCHES pages at most
    more = orders.length === SCAN_BATCH;
    if (!orders.length) break;

    const phones = orders.map((o) => normalizePhone(o.shippingAddress?.phone || ''));
    const keys = orders.flatMap((o, i) => [`o:${idOf(o)}`, ...(phones[i] ? [`p:${phones[i]}`] : [])]);
    const [reviewed, asks] = await Promise.all([repo.liveReviewKeys(keys), repo.asksFor(phones.filter(Boolean))]);
    const done = new Set(reviewed);
    const askBy = new Map(asks.map((a) => [a._id, a]));

    for (let i = 0; i < orders.length; i += 1) {
      const o = orders[i];
      lastScanned = o;
      const phone = phones[i];
      if (!phone || seen.has(phone)) continue; // no number to ask on; or this customer's newer order is already listed
      seen.add(phone);
      if (done.has(`o:${idOf(o)}`) || done.has(`p:${phone}`)) continue;
      const ask = askBy.get(phone);
      if ((ask?.count || 0) >= MAX_ASKS) continue;
      rows.push({
        key: `review:${idOf(o)}`,
        kind: 'review',
        id: idOf(o),
        orderRef: orderRef(o),
        name: o.shippingAddress?.fullName || '',
        phone,
        deliveredAt: o.deliveredAt || null,
        at: o.deliveredAt || o.createdAt,
        lastAsk: shapeAsk(ask),
      });
      if (rows.length >= REVIEW_PAGE_SIZE) { more = more || i < orders.length - 1; break; }
    }
    after = lastScanned ? { createdAt: new Date(lastScanned.createdAt), _id: lastScanned._id } : after;
  }
  return { rows, nextCursor: more && lastScanned ? encodeReviewCursor(lastScanned) : null, maxAsks: MAX_ASKS };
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

export default { listReviewAsks, recordReviewAsk, MAX_ASKS };
