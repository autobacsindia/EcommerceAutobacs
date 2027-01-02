/**
 * Order claims: "a customer called me about a website order, please credit it to me".
 *
 *   submit   an active GTM seller (config/staff.js canSell). Every detail is optional
 *            (owner, 2026-12-29); only an empty form is refused. An order ID or a phone
 *            number is matched to a real order when one exists; no match is fine.
 *   decide   the marketing head or an admin, never on their own claim.
 *   see      the sender (their own) and the deciders (all).
 *
 * ── Points ───────────────────────────────────────────────────────────────────
 * This file never works out points. Approving credits the linked order to the
 * salesperson through orderAttributionService (the same record "Sold by" writes), and
 * the Roav Points ledger does the rest: idempotent per order, and lowered by later
 * refunds, cancellations and cheaper product changes like any other sale. The estimate
 * shown before approving is that same engine run without saving.
 *
 * ── One order, one credit ────────────────────────────────────────────────────
 * The claim and the order change in ONE transaction, each compare-and-set: the claim
 * must still be waiting, and the order must still be paid, live and credited to nobody.
 * Two claims on one order, a double click or a coupon crediting it first → one winner.
 */
import mongoose from 'mongoose';
import * as repo from '../repositories/orderClaimRepository.js';
import { ledgerAggregate } from '../repositories/incentiveRepository.js';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import { canSell } from '../config/staff.js';
import { normalizePhone } from '../utils/identity.js';
import { orderNumber } from '../utils/invoiceFormat.js';
import { stripOrderPrefix } from '../utils/orderRef.js';
import { mayReview } from './googleReviewService.js';
import { creditSellerInSession } from './orderAttributionService.js';
import { processOrderById, previewOrderPoints } from './incentives/ledgerService.js';

const PAGE = 20;
const MAX_PAGE = 50;
const LIMITS = { customerName: 100, customerEmail: 200, orderRef: 60, note: 1000, reason: 500 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const idOf = (v) => (v?._id ? String(v._id) : v ? String(v) : null);
const oneLine = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, max);

export const maySubmit = (u) => canSell(u);
/** The same people who check Google review claims: the marketing head and the admin. */
export const mayDecide = mayReview;

function assertDecider(actor) {
  if (!mayDecide(actor)) throw fail('Only the marketing head or an admin can check order claims.', 403);
}

// ── Orders ───────────────────────────────────────────────────────────────────

/** Why this order cannot be credited to `claimantId` right now, or null when it can. */
export function blockOf(order, claimantId) {
  if (order.salesUser && idOf(order.salesUser) === idOf(claimantId)) return { code: 'yours', text: 'This order is already credited to this salesperson.' };
  if (order.salesUser || order.salesRep) {
    const name = order.salesUser?.name || order.salesRep?.name || 'another salesperson';
    return { code: 'credited', text: `This order is already credited to ${name}.` };
  }
  if (order.source !== 'web') return { code: 'not_website', text: 'This is not a website order.' };
  if (order.status === 'cancelled' || order.paymentStatus === 'cancelled') return { code: 'cancelled', text: 'This order was cancelled, so it earns no points.' };
  if (order.paymentStatus === 'refunded') return { code: 'refunded', text: 'This order was refunded, so it earns no points.' };
  if (order.paymentStatus !== 'paid') return { code: 'unpaid', text: 'This order is not paid yet. It can be approved after the payment is confirmed.' };
  return null;
}

/** What a person needs to recognise the order. No phone, email or address lines. */
const orderCard = (o, claimantId) => ({
  id: idOf(o._id),
  orderNumber: orderNumber(o),
  date: o.listDate || o.createdAt,
  totalAmount: o.totalAmount,
  status: o.status,
  paymentStatus: o.paymentStatus,
  customer: o.shippingAddress?.fullName || '',
  city: [o.shippingAddress?.city, o.shippingAddress?.state].filter(Boolean).join(', '),
  items: (o.items || []).slice(0, 10).map((i) => `${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`),
  block: blockOf(o, claimantId),
});

const tenDigits = (phone) => {
  const d = normalizePhone(oneLine(phone, 30));
  return d?.length === 10 ? d : null;
};

/**
 * Orders matching what was typed. An order ID is tried first ("AB-1A2B3C4D", "#1A2B3C4D",
 * an old website number, a full id); the phone is used when the ID finds nothing.
 * @returns {Promise<{ by: 'order'|'phone'|null, orders: object[] }>}
 */
async function findOrders({ orderRef, phone }) {
  const load = async (rows) => {
    const ids = rows.map((r) => idOf(r._id));
    const byId = new Map((ids.length ? await repo.ordersByIds(ids) : []).map((o) => [idOf(o._id), o]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  };
  const ref = stripOrderPrefix(oneLine(orderRef, LIMITS.orderRef).replace(/^#/, '').replace(/^AB\s+/i, 'AB-').replace(/\s/g, '')).toLowerCase();
  if (ref) {
    let rows = [];
    if (repo.isId(ref)) rows = [{ _id: ref }];
    if (!rows.length && /^\d{1,10}$/.test(ref)) rows = await repo.orderIdByWpId(Number(ref));
    if (!rows.length && /^[a-f0-9]{8}$/.test(ref)) rows = await repo.orderIdsByTail(ref);
    const orders = await load(rows);
    if (orders.length) return { by: 'order', orders };
  }
  const ten = tenDigits(phone);
  if (ten) {
    const orders = await load(await repo.orderIdsByPhone(ten));
    if (orders.length) return { by: 'phone', orders };
  }
  return { by: null, orders: [] };
}

/** GTM's "Find the order" while filling in the form. */
export async function matchForForm(actor, { orderRef, phone } = {}) {
  if (!maySubmit(actor)) throw fail('Only the GTM team can claim a website order.', 403);
  const { by, orders } = await findOrders({ orderRef, phone });
  return { by, orders: orders.map((o) => orderCard(o, actor._id)) };
}

// ── Shapes ───────────────────────────────────────────────────────────────────

/** Points the ledger holds now, per order and person: later refunds are already taken off. */
async function ledgerPoints(claims) {
  const orders = claims.filter((c) => c.status === 'approved' && c.order).map((c) => c.order);
  if (!orders.length) return new Map();
  const rows = await ledgerAggregate([
    { $match: { order: { $in: orders } } }, // index incentive_ledger_order
    { $group: { _id: { o: '$order', e: '$earnerKey' }, centi: { $sum: '$centi' } } },
  ]);
  return new Map(rows.map((r) => [`${r._id.o}|${r._id.e}`, r.centi / 100]));
}

async function shapeAll(claims, { forDecider }) {
  const ids = [...new Set(claims.map((c) => idOf(c.order)).filter(Boolean))].map((id) => new mongoose.Types.ObjectId(id));
  const [orders, points, live] = await Promise.all([
    ids.length ? repo.ordersByIds(ids) : [],
    ledgerPoints(claims),
    ids.length && forDecider ? repo.liveOnOrders(ids) : [],
  ]);
  const byId = new Map(orders.map((o) => [idOf(o._id), o]));
  return claims.map((c) => {
    const id = idOf(c._id);
    const order = byId.get(idOf(c.order));
    const card = order ? orderCard(order, c.submittedBy) : null;
    if (card && c.status === 'approved') card.block = null; // decided: "already credited" is the point of it
    return {
      id,
      status: c.status,
      submittedBy: { id: idOf(c.submittedBy), name: c.submittedByName || '' },
      customerName: c.customerName, customerPhone: c.customerPhone, customerEmail: c.customerEmail,
      orderRef: c.orderRef, note: c.note, reason: c.reason,
      decidedByName: c.decidedByName, decidedAt: c.decidedAt, createdAt: c.createdAt,
      order: card,
      // null = not counted yet (the ledger adds them within minutes of the payment check).
      points: c.status === 'approved' ? points.get(`${idOf(c.order)}|u:${idOf(c.submittedBy)}`) ?? null : null,
      // Approved, but "Sold by" was changed afterwards.
      movedTo: c.status === 'approved' && order && idOf(order.salesUser) !== idOf(c.submittedBy)
        ? order.salesUser?.name || 'nobody' : null,
      ...(forDecider && {
        alsoClaimedBy: [...new Set(live.filter((x) => idOf(x.order) === idOf(c.order) && idOf(x._id) !== id
          && idOf(x.submittedBy) !== idOf(c.submittedBy)).map((x) => x.submittedByName || 'Another salesperson'))],
      }),
    };
  });
}
const shapeOne = async (c, opts) => (await shapeAll([c], opts))[0];

// ── Submit ───────────────────────────────────────────────────────────────────

/**
 * @param {object} input { claimId, customerName?, customerPhone?, customerEmail?, orderRef?, note?, orderId? }
 *   `claimId` an ObjectId made once per form, so a retry is the same claim.
 *   `orderId` the order picked from "Find the order"; it must match what was typed.
 */
export async function submit(actor, input = {}, req) {
  if (!maySubmit(actor)) throw fail('Only the GTM team can claim a website order.', 403);
  if (!repo.isId(input.claimId)) throw fail('Refresh the page and try again.');
  const claimId = String(input.claimId).toLowerCase();

  const replay = async () => {
    const mine = await repo.findById(claimId);
    if (!mine) return null;
    if (idOf(mine.submittedBy) !== idOf(actor._id)) throw fail('Refresh the page and try again.', 409);
    return { claim: await shapeOne(mine, { forDecider: false }), created: false };
  };
  const again = await replay();
  if (again) return again;

  const customerName = oneLine(input.customerName, LIMITS.customerName);
  const phoneTyped = oneLine(input.customerPhone, 30);
  const customerEmail = oneLine(input.customerEmail, LIMITS.customerEmail).toLowerCase();
  const orderRef = oneLine(input.orderRef, LIMITS.orderRef);
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, LIMITS.note) : '';
  if (!customerName && !phoneTyped && !customerEmail && !orderRef && !note) throw fail('Fill in at least one detail.');
  const customerPhone = phoneTyped ? tenDigits(phoneTyped) : '';
  if (phoneTyped && !customerPhone) throw fail('Check the phone number: it needs 10 digits. Or leave it empty.');
  if (customerEmail && !EMAIL_RE.test(customerEmail)) throw fail('Check the email address, or leave it empty.');

  const { by, orders } = await findOrders({ orderRef, phone: customerPhone });
  let order = null;
  if (input.orderId) {
    order = orders.find((o) => idOf(o._id) === String(input.orderId));
    if (!order) throw fail('That order does not match the details. Find the order again.', 409);
  } else if (by === 'order' && orders.length === 1) {
    [order] = orders; // the typed order ID names exactly one order
  }
  if (order && blockOf(order, actor._id)?.code === 'yours') throw fail(`Order ${orderNumber(order)} is already credited to you. There is nothing to claim.`, 409);
  if (order && await repo.waitingFor(actor._id, order._id)) throw fail(`You already sent a claim for order ${orderNumber(order)}. It is waiting for the marketing head.`, 409);

  let doc;
  try {
    doc = await repo.create({
      _id: claimId, submittedBy: actor._id, submittedByName: actor.name || '',
      customerName, customerPhone, customerEmail, orderRef, note, order: order?._id || null,
    });
  } catch (err) {
    const raced = err?.code === 11000 ? await replay() : null; // our own double click
    if (raced) return raced;
    throw err;
  }
  auditLogger.logAction(req, 'CREATE', 'OrderClaim', claimId, { order: order ? orderNumber(order) : undefined });
  return { claim: await shapeOne(doc.toObject(), { forDecider: false }), created: true };
}

// ── Decide ───────────────────────────────────────────────────────────────────

async function loadForDecision(actor, id) {
  assertDecider(actor);
  const claim = repo.isId(id) ? await repo.findById(id) : null;
  if (!claim) throw fail('Claim not found.', 404);
  if (idOf(claim.submittedBy) === idOf(actor._id)) throw fail('You cannot decide your own claim. Ask an admin.', 403);
  return claim;
}

/**
 * The orders this claim could be linked to, each with the points it would give the
 * salesperson. With no search text: the order already matched, else what the typed
 * order ID or phone finds.
 */
export async function ordersFor(actor, id, { search } = {}) {
  const claim = await loadForDecision(actor, id);
  const q = oneLine(search, LIMITS.orderRef);
  let orders;
  if (q) ({ orders } = await findOrders({ orderRef: q, phone: q }));
  else if (claim.order) orders = await repo.ordersByIds([claim.order]);
  else ({ orders } = await findOrders({ orderRef: claim.orderRef, phone: claim.customerPhone }));
  return {
    orders: await Promise.all(orders.map(async (o) => {
      const card = orderCard(o, claim.submittedBy);
      return {
        ...card,
        phoneMatches: !!claim.customerPhone && normalizePhone(o.shippingAddress?.phone || '') === claim.customerPhone,
        estimate: card.block ? null : await previewOrderPoints(o._id, claim.submittedBy),
      };
    })),
  };
}

/** The claim, when it is already approved for this very order: a second click gets the same answer. */
async function approvedAlready(claimId, orderId) {
  const now = await repo.findById(claimId);
  return now?.status === 'approved' && idOf(now.order) === String(orderId)
    ? { claim: await shapeOne(now, { forDecider: true }), changed: false } : null;
}

/** Approve: link the order, credit it to the salesperson, then let the ledger add the points. */
export async function approve(actor, id, { orderId } = {}, req) {
  const claim = await loadForDecision(actor, id);
  if (claim.status === 'approved' && idOf(claim.order) === String(orderId)) {
    return { claim: await shapeOne(claim, { forDecider: true }), changed: false }; // a second click
  }
  if (claim.status !== 'waiting') throw fail('This claim was already decided. Refresh to see it.', 409);
  if (!repo.isId(orderId)) throw fail('Choose the order first. Points need a real order.');
  const [order] = await repo.ordersByIds([orderId]);
  if (!order) throw fail('Order not found.', 404);
  const block = blockOf(order, claim.submittedBy);
  if (block) {
    // The other half of a double click may have credited the order after we read the claim.
    const same = await approvedAlready(claim._id, orderId);
    if (same) return same;
    throw fail(block.text, 409);
  }
  const seller = await repo.sellerById(claim.submittedBy);
  if (!canSell(seller)) throw fail(`${claim.submittedByName || 'This person'} is no longer an active GTM seller, so the order cannot be credited to them.`, 409);

  const session = await mongoose.startSession();
  let decided = null;
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      decided = await repo.decide(claim._id, {
        status: 'approved', order: order._id, decidedBy: actor._id, decidedByName: actor.name || '', decidedAt: now,
      }, session);
      if (!decided) throw fail('This claim was already decided. Refresh to see it.', 409);
      const credited = await creditSellerInSession(session, order._id, {
        seller, by: actor, at: now, changeId: `claim:${claim._id}`,
        note: `${seller.name || 'The salesperson'} handled this website order. Claim approved by ${actor.name || 'the marketing head'}.`,
      });
      if (!credited) throw fail('This order just changed. Refresh and try again.', 409);
    });
  } catch (err) {
    // The other half of a double click got there first: the same answer.
    const same = err?.statusCode === 409 ? await approvedAlready(claim._id, orderId) : null;
    if (same) return same;
    throw err;
  } finally {
    await session.endSession();
  }

  auditLogger.logAction(req, 'UPDATE', 'Order', idOf(order._id), {
    change: 'sales_attribution', from: null, to: idOf(seller._id), changeId: `claim:${claim._id}`,
  });
  // Points now rather than at the next sweep. A failure here loses nothing: the
  // 10-minute sweep reads the same order and writes the same rows.
  try {
    await processOrderById(order._id);
  } catch (err) {
    console.error(`[orderClaims] points for order ${idOf(order._id)} left to the sweep: ${err.message}`);
  }
  return { claim: await shapeOne(decided, { forDecider: true }), changed: true };
}

export async function reject(actor, id, { reason } = {}, req) {
  const why = oneLine(reason, LIMITS.reason);
  const claim = await loadForDecision(actor, id);
  if (why.length < 3) throw fail('Write the reason, so the salesperson knows what was wrong.');
  if (claim.status === 'rejected') return { claim: await shapeOne(claim, { forDecider: true }), changed: false };
  const decided = await repo.decide(claim._id, {
    status: 'rejected', reason: why, decidedBy: actor._id, decidedByName: actor.name || '', decidedAt: new Date(),
  });
  if (!decided) throw fail('This claim was already decided. Refresh to see it.', 409);
  auditLogger.logAction(req, 'UPDATE', 'OrderClaim', idOf(claim._id), { change: 'rejected', reason: why });
  return { claim: await shapeOne(decided, { forDecider: true }), changed: true };
}

// ── Lists ────────────────────────────────────────────────────────────────────

const STATUSES = ['waiting', 'approved', 'rejected'];

async function listPage(filter, { status, cursor, limit }, opts) {
  const q = { ...filter };
  if (status && status !== 'all') {
    if (!STATUSES.includes(status)) throw fail('Unknown status');
    q.status = status;
  }
  if (cursor) {
    if (!repo.isId(cursor)) throw fail('Invalid cursor');
    q._id = { $lt: new mongoose.Types.ObjectId(String(cursor)) };
  }
  const size = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);
  const rows = await repo.page(q, size + 1);
  const items = rows.slice(0, size);
  return { claims: await shapeAll(items, opts), nextCursor: rows.length > size ? idOf(items[items.length - 1]._id) : null };
}

export function listMine(actor, query = {}) {
  if (!maySubmit(actor)) throw fail('Only the GTM team can claim a website order.', 403);
  return listPage({ submittedBy: actor._id }, query, { forDecider: false });
}

export async function listAll(actor, query = {}) {
  assertDecider(actor);
  const [result, waitingCount] = await Promise.all([
    listPage({}, query, { forDecider: true }), repo.countWaiting(actor._id),
  ]);
  return { ...result, waitingCount };
}
