/**
 * What staff do with a confirmed pre-order (Pre-Order Terms v1.0, clauses 5.3, 8.2).
 *
 *   markReady   the product is here: staff enter the freight, the customer is asked for the
 *               balance (locked price − token + freight) with one Razorpay link, due in 7 days.
 *   giveMoreTime  a later due date, with a reason; a fresh link when the old one has ended.
 *   keepToken   only after the due date has passed: close the booking and keep the token.
 *
 * NOTHING HERE EVER LAPSES A BOOKING BY ITSELF. sweepPreOrders reminds the customer and tells
 * accounts and the admin that a decision is waiting; a person decides, with a written reason.
 *
 * Money: the balance is computed here from the order's own numbers and confirmed only by the
 * verified webhook (razorpayService.processPaymentPart) or the reconciliation sweep.
 */
import mongoose from 'mongoose';
import * as Sentry from '@sentry/node';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import orderRepository from '../repositories/orderRepository.js';
import razorpayService from './razorpayService.js';
import orderStatusService from './orderStatusService.js';
import { claimOnce } from './preOrderEmailService.js';
import { enqueueNotification } from '../queue/queues.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { PRE_ORDER } from '../config/preOrder.js';
import {
  balanceOf, isConfirmedPreOrder, lateCancelOpen, preOrderStage, refundState, refundTotal, vehicleLabel,
  expectedNow, isLongDated,
} from '../utils/preOrder.js';
import { inChaseHours, istDayKey } from '../utils/payLater.js';
import { publicEmail } from '../utils/customerContact.js';
import { storefrontOrigin } from '../utils/storefrontUrl.js';
import { fromPaise, toPaise } from '../utils/money.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const PAGE_SIZE = 25;
const SWEEP_BATCH = 100;
/** Guards against a typing slip such as ₹45,00,000 for ₹4,500. */
const MAX_FREIGHT = 200000;

const isAdmin = (u) => u?.role === 'admin';
const onTeam = (u, ...teams) => u?.role === 'staff' && u.staff?.active === true && teams.includes(u.staff.team);

export const mayView = (u) => isAdmin(u)
  || onTeam(u, STAFF_TEAMS.ACCOUNTS, STAFF_TEAMS.OPERATIONS, STAFF_TEAMS.PROCUREMENT, STAFF_TEAMS.SALES);
/** Freight and "ready" come from the people who pack and send. */
export const mayMarkReady = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS, STAFF_TEAMS.OPERATIONS);
/** Due dates and a customer's token are money decisions. */
export const mayDecide = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS);

export function cleanNote(value, { required = true } = {}) {
  const note = String(typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();
  if (!note && !required) return '';
  if (note.length < PRE_ORDER.NOTE_MIN) throw fail('Write a short reason.');
  if (note.length > PRE_ORDER.NOTE_MAX) throw fail(`Keep the reason under ${PRE_ORDER.NOTE_MAX} characters.`);
  return note;
}

export const decision = (actor, action, note, at) => ({ action, at, by: actor._id, byName: actor.name || '', note });

export async function loadBooking(orderId) {
  if (!mongoose.isValidObjectId(orderId)) throw fail('Booking not found.', 404);
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email phone' }]);
  if (!isConfirmedPreOrder(order)) throw fail('Booking not found.', 404);
  return order;
}

const STAGE_PROBLEM = {
  can_cancel: 'The customer can still cancel for free. Please wait until the 2 hours are over.',
  waiting_stock: 'This booking has not been marked ready to dispatch yet.',
  balance_due: 'The balance has already been requested for this booking.',
  overdue: 'The balance has already been requested for this booking.',
  paid: 'This booking is already paid in full.',
  closed: 'This booking is closed.',
};

// ── Balance link ───────────────────────────────────────────────────────────────

/** One Razorpay link for exactly what is owed, payable past `dueAt`. Not saved here. */
async function makeBalanceLink(order, amount, dueAt, actor, now) {
  const ref = (order.paymentParts || []).length + 1;
  const ttl = Math.max(PRE_ORDER.BALANCE_LINK_TTL_MS, new Date(dueAt).getTime() - now.getTime() + PRE_ORDER.DAY_MS);
  const phone = order.shippingAddress?.phone || order.user?.phone;
  const origin = storefrontOrigin();
  let link;
  try {
    link = await razorpayService.createPaymentLink(order, {
      name: order.shippingAddress?.fullName || order.user?.name,
      // Our own email explains the amount, so Razorpay writes only when there is no phone.
      email: phone ? undefined : publicEmail(order.user?.email) || undefined,
      phone,
    }, {
      part: { amount, ref, index: 2, of: 2, label: `pre-order ${order.preOrder.bookingId}, balance and freight` },
      ttlSeconds: Math.floor(ttl / 1000),
      callbackUrl: origin ? `${origin}/orders/${order._id}` : null,
    });
  } catch (err) {
    if (/maximum amount/i.test(err.message || '')) {
      throw fail(`Razorpay does not allow ₹${amount.toLocaleString('en-IN')} in one payment on our account. Ask accounts to raise the limit. The customer has not been told anything.`, 422);
    }
    console.error(`[PreOrder] balance link failed for ${order._id}:`, err.message);
    throw fail('Could not create the payment link. Please try again.', 502);
  }
  return {
    amount, linkId: link.id, linkUrl: link.shortUrl, expiresAt: new Date(now.getTime() + ttl),
    status: 'pending', createdBy: actor._id, createdAt: now,
  };
}

/** Stop the waiting link. If Razorpay will not, it was probably just paid: the payment wins. */
export async function stopLink(part) {
  try {
    await razorpayService.cancelPaymentLink(part.linkId);
  } catch {
    let status = 'unknown';
    try { ({ status } = await razorpayService.fetchPaymentLinkStatus(part.linkId)); } catch { /* unknown */ }
    if (status === 'cancelled' || status === 'expired') return;
    throw fail('The customer may have just paid. Please reload in a minute.', 409);
  }
}

// ── 1. Ready to dispatch ───────────────────────────────────────────────────────

export async function markReady(actor, orderId, input = {}, req) {
  if (!mayMarkReady(actor)) throw fail('Only operations, accounts or the admin can mark a pre-order ready.', 403);
  const typed = input.freight;
  const freight = typeof typed === 'number' || (typeof typed === 'string' && typed.trim()) ? Number(typed) : NaN;
  if (!Number.isFinite(freight) || freight < 0) throw fail('Enter the freight in rupees. Write 0 if there is none.');
  if (freight > MAX_FREIGHT) throw fail(`Freight cannot be more than ₹${MAX_FREIGHT.toLocaleString('en-IN')}. Please check the amount.`);
  const note = cleanNote(input.note, { required: false });

  const now = new Date();
  const order = await loadBooking(orderId);
  const stage = preOrderStage(order, now);
  if (stage !== 'waiting_stock') throw fail(STAGE_PROBLEM[stage], 409);

  // One person at a time, so a double click never makes two payable links.
  const Order = orderRepository.model;
  const claim = await Order.updateOne(
    {
      _id: order._id, status: 'processing', paymentStatus: 'pending', 'preOrder.readyAt': null,
      $or: [{ 'preOrder.readyClaimedAt': null }, { 'preOrder.readyClaimedAt': { $lt: new Date(now.getTime() - PRE_ORDER.CLAIM_STALE_MS) } }],
    },
    { $set: { 'preOrder.readyClaimedAt': now } },
  );
  if (!claim.modifiedCount) throw fail('Someone is already doing this. Please reload.', 409);
  const release = () => Order.updateOne({ _id: order._id, 'preOrder.readyClaimedAt': now }, { $unset: { 'preOrder.readyClaimedAt': '' } });

  const freightPaise = toPaise(freight);
  const amount = fromPaise(toPaise(balanceOf(order)) + freightPaise);
  const total = fromPaise(toPaise(order.preOrder.lockedPrice) + freightPaise);
  const dueAt = new Date(now.getTime() + PRE_ORDER.BALANCE_DAYS * PRE_ORDER.DAY_MS);
  let part;
  try {
    part = await makeBalanceLink(order, amount, dueAt, actor, now);
  } catch (err) {
    await release();
    throw err;
  }
  const saved = await Order.findOneAndUpdate(
    {
      _id: order._id, status: 'processing', paymentStatus: 'pending',
      'preOrder.readyAt': null, 'preOrder.readyClaimedAt': now, paymentParts: { $size: (order.paymentParts || []).length },
    },
    {
      $set: {
        totalAmount: total, shippingCost: fromPaise(freightPaise),
        'preOrder.readyAt': now, 'preOrder.freight': fromPaise(freightPaise), 'preOrder.balanceDueAt': dueAt,
      },
      $unset: { 'preOrder.readyClaimedAt': '' },
      $push: { paymentParts: part, 'preOrder.decisions': decision(actor, 'ready', note, now) },
    },
    { new: true, runValidators: true },
  );
  if (!saved) {
    await razorpayService.cancelPaymentLink(part.linkId).catch((err) => console.error(`[PreOrder] unused link ${part.linkId} not cancelled:`, err.message));
    throw fail('This booking changed just now. Please reload.', 409);
  }
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_ready', freight: fromPaise(freightPaise), balance: amount });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'ready', key: 'ready' });
  return shapeRow(await loadBooking(orderId), actor);
}

// ── 2. More time ───────────────────────────────────────────────────────────────

export async function giveMoreTime(actor, orderId, input = {}, req) {
  if (!mayDecide(actor)) throw fail('Only accounts or the admin can give more time.', 403);
  const days = Number(input.days);
  if (!Number.isInteger(days) || days < 1 || days > PRE_ORDER.MAX_MORE_DAYS) throw fail(`Choose between 1 and ${PRE_ORDER.MAX_MORE_DAYS} days.`);
  const note = cleanNote(input.note);
  const now = new Date();
  const order = await loadBooking(orderId);
  const stage = preOrderStage(order, now);
  if (!['balance_due', 'overdue'].includes(stage)) throw fail(STAGE_PROBLEM[stage], 409);

  const oldDue = order.preOrder.balanceDueAt;
  const dueAt = new Date(Math.max(new Date(oldDue).getTime(), now.getTime()) + days * PRE_ORDER.DAY_MS);
  const Order = orderRepository.model;
  // The due date we read is the guard: two people adding days at once cannot both win.
  const guard = { _id: order._id, status: 'processing', paymentStatus: 'pending', 'preOrder.balanceDueAt': oldDue };
  const live = order.paymentParts.find((p) => p.status === 'pending');
  const set = { 'preOrder.balanceDueAt': dueAt };
  const push = { 'preOrder.decisions': decision(actor, 'more_time', `${days} more day${days === 1 ? '' : 's'}: ${note}`, now) };

  if (!live || new Date(live.expiresAt) < dueAt) {
    if (live) {
      await stopLink(live);
      await Order.updateOne(
        { _id: order._id, paymentParts: { $elemMatch: { _id: live._id, status: 'pending' } } },
        { $set: { 'paymentParts.$.status': 'cancelled', 'paymentParts.$.cancelledAt': now } },
      );
    }
    push.paymentParts = await makeBalanceLink(order, balanceOf(order), dueAt, actor, now);
    guard.paymentParts = { $size: order.paymentParts.length };
  }
  const saved = await Order.findOneAndUpdate(guard, { $set: set, $push: push }, { new: true, runValidators: true });
  if (!saved) {
    if (push.paymentParts) await razorpayService.cancelPaymentLink(push.paymentParts.linkId).catch((err) => console.error('[PreOrder] unused link not cancelled:', err.message));
    throw fail('This booking changed just now. Please reload.', 409);
  }
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_more_time', days, dueAt, note });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'more_time', key: `more_time_${dueAt.getTime()}` });
  return shapeRow(await loadBooking(orderId), actor);
}

// ── 3. Close and keep the token ────────────────────────────────────────────────

export async function keepToken(actor, orderId, input = {}, req) {
  if (!mayDecide(actor)) throw fail('Only accounts or the admin can close a pre-order.', 403);
  const note = cleanNote(input.note);
  if (input.confirm !== true) throw fail('Please confirm that the token will not be refunded.');
  const now = new Date();
  const order = await loadBooking(orderId);
  const stage = preOrderStage(order, now);
  if (stage !== 'overdue') {
    throw fail(stage === 'balance_due' ? 'The customer still has time to pay the balance.' : STAGE_PROBLEM[stage], 409);
  }
  if (lateCancelOpen(order, now)) throw fail('The outer delivery date has passed, so the customer may still ask for a full refund. The token cannot be kept now.', 409);
  // The link must be dead first, or the customer could pay for a closed booking.
  for (const part of order.paymentParts.filter((p) => p.status === 'pending')) await stopLink(part);

  const result = await orderStatusService.updateOrderStatus(String(order._id), 'cancelled', {
    userId: actor._id,
    isAdmin: true,
    reason: 'payment_issue',
    notes: `Pre-order ${order.preOrder.bookingId} closed, token kept (clause 5.3): ${note}`,
    suppressStatusEmail: true, // the customer gets our own email, which explains the token
    preOrderClosing: { decision: decision(actor, 'token_kept', note, now) },
  });
  if (!result.success) throw fail(result.message, 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_token_kept', token: order.preOrder.token, note });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'token_kept', key: 'token_kept' });
  return shapeRow(await loadBooking(orderId), actor);
}

// ── List ───────────────────────────────────────────────────────────────────────

const CONFIRMED = { 'preOrder.confirmedAt': { $type: 'date' } };
const OPEN = { ...CONFIRMED, status: 'processing', paymentStatus: 'pending' };
export const PRE_ORDER_VIEWS = Object.freeze(['waiting', 'balance', 'overdue', 'paid', 'refund', 'closed']);
const viewFilter = (view, now) => ({
  waiting: { ...OPEN, 'preOrder.readyAt': null },
  balance: { ...OPEN, 'preOrder.balanceDueAt': { $gt: now } },
  overdue: { ...OPEN, 'preOrder.balanceDueAt': { $lte: now } },
  paid: { ...CONFIRMED, status: { $ne: 'cancelled' }, paymentStatus: { $ne: 'pending' } },
  refund: { ...CONFIRMED, status: 'cancelled', 'preOrder.refunds.status': { $in: ['due', 'processing', 'failed'] } },
  closed: { ...CONFIRMED, status: 'cancelled' },
}[view]);

const LIST_SELECT = 'status paymentStatus totalAmount shippingAddress.fullName shippingAddress.phone shippingAddress.city '
  + 'user items.name items.variantLabel preOrder paymentParts transfersIn shipments._id createdAt';

/** One booking for the staff list, with what THIS person may do to it now. */
export function shapeRow(o, actor, now = new Date()) {
  const p = o.preOrder;
  const stage = preOrderStage(o, now);
  const waiting = (o.paymentParts || []).find((x) => x.status === 'pending' && new Date(x.expiresAt) > now);
  const item = o.items?.[0];
  const held = o.status === 'processing' && !o.shipments?.length; // ours to dispatch or to cancel
  const refund = refundState(p);
  return {
    id: String(o._id),
    bookingId: p.bookingId,
    stage,
    customer: { name: o.shippingAddress?.fullName || o.user?.name || '', phone: o.shippingAddress?.phone || o.user?.phone || '', city: o.shippingAddress?.city || '' },
    product: [item?.name, item?.variantLabel].filter(Boolean).join(', '),
    vehicle: vehicleLabel(p.vehicle),
    modifications: p.vehicle?.modifications || '',
    price: p.lockedPrice,
    token: p.token,
    freight: p.freight ?? null,
    balance: ['paid', 'closed'].includes(stage) ? 0 : balanceOf(o),
    confirmedAt: p.confirmedAt,
    cancelUntil: p.cancelUntil,
    outerDate: p.outerDate,
    expectedBy: expectedNow(p),
    /** The refund date is fixed: a new date only tells the customer when to expect it. */
    refundDateFixed: isLongDated(p),
    readyAt: p.readyAt || null,
    balanceDueAt: p.balanceDueAt || null,
    payUrl: waiting?.linkUrl || null,
    lateCancel: lateCancelOpen(o, now),
    refund: refund && {
      state: refund, amount: refundTotal(p),
      problem: p.refunds.find((r) => r.status === 'failed')?.failureReason || '',
    },
    decisions: (p.decisions || []).map((d) => ({ action: d.action, at: d.at, by: d.byName, note: d.note })),
    can: {
      ready: stage === 'waiting_stock' && mayMarkReady(actor),
      moreTime: ['balance_due', 'overdue'].includes(stage) && mayDecide(actor),
      keepToken: stage === 'overdue' && !lateCancelOpen(o, now) && mayDecide(actor),
      extend: held && new Date(p.outerDate) > now && mayDecide(actor),
      cancel: held && mayDecide(actor),
      refund: ['due', 'failed'].includes(refund) && mayDecide(actor),
      recordRefund: ['due', 'failed'].includes(refund) && isAdmin(actor),
    },
  };
}

const encodeCursor = (o) => Buffer.from(`${new Date(o.preOrder.confirmedAt).toISOString()}|${o._id}`).toString('base64url');
function decodeCursor(cursor) {
  if (!cursor) return null;
  const [iso, id] = Buffer.from(String(cursor), 'base64url').toString().split('|');
  const at = new Date(iso);
  if (Number.isNaN(at.getTime()) || !mongoose.isValidObjectId(id)) throw fail('This list has changed. Please reload.');
  return { at, id: new mongoose.Types.ObjectId(id) };
}

/** Newest booking first, keyset-paged on the partial index order_pre_order. */
export async function listPreOrders(actor, { view = 'waiting', cursor } = {}) {
  if (!mayView(actor)) throw fail('Not authorized.', 403);
  if (!PRE_ORDER_VIEWS.includes(view)) throw fail('Unknown list.');
  const now = new Date();
  const after = decodeCursor(cursor);
  const base = viewFilter(view, now);
  const rows = await orderRepository.model.find(after
    ? { $and: [base, { $or: [{ 'preOrder.confirmedAt': { $lt: after.at } }, { 'preOrder.confirmedAt': after.at, _id: { $lt: after.id } }] }] }
    : base)
    .select(LIST_SELECT)
    .populate({ path: 'user', select: 'name phone' })
    .sort({ 'preOrder.confirmedAt': -1, _id: -1 })
    .limit(PAGE_SIZE + 1)
    .lean();
  const page = rows.slice(0, PAGE_SIZE);
  return {
    bookings: page.map((o) => shapeRow(o, actor, now)),
    nextCursor: rows.length > PAGE_SIZE ? encodeCursor(page[page.length - 1]) : null,
  };
}

// ── Hourly sweep ───────────────────────────────────────────────────────────────

const daysLeft = (dueAt, now) => (new Date(dueAt).getTime() - now.getTime()) / PRE_ORDER.DAY_MS;
const isSent = (order, key) => !!order.preOrder.sent?.[key]?.sentAt;

/** What this booking needs now. At most one email per run; every key is sent once, ever. */
function dueEmail(order, stage, now) {
  const old = (d) => d && now.getTime() - new Date(d).getTime() > PRE_ORDER.CLAIM_STALE_MS;
  // The queue lost it, or the mail provider was down for longer than the job retries.
  if (old(order.preOrder.confirmedAt) && !order.preOrder.readyAt && !isSent(order, 'confirmation')) return { kind: 'confirmation', key: 'confirmation' };
  if (['balance_due', 'overdue'].includes(stage) && old(order.preOrder.readyAt) && !isSent(order, 'ready')) return { kind: 'ready', key: 'ready' };
  if (!inChaseHours(now)) return null;
  // Clause 9.3: tell the customer that they may now cancel, once for each outer date.
  const late = `outer_date_${istDayKey(order.preOrder.outerDate)}`;
  if (lateCancelOpen(order, now) && !isSent(order, late)) return { kind: 'outer_date', key: late };
  if (stage !== 'balance_due') return null;
  const left = daysLeft(order.preOrder.balanceDueAt, now);
  const step = [...PRE_ORDER.REMIND_DAYS_LEFT].sort((a, b) => a - b).find((d) => left <= d);
  // A new due date is a new pair of reminders.
  const key = step && `reminder_${step}_${istDayKey(order.preOrder.balanceDueAt)}`;
  return key && !isSent(order, key) ? { kind: 'reminder', key } : null;
}

export async function sweepPreOrders({ now = new Date() } = {}) {
  const stats = { checked: 0, emails: 0, overdue: 0, late: 0, failed: 0 };
  const overdueIds = [];
  const lateIds = [];
  // Paid bookings too: they still have an outer date to meet.
  const held = { ...CONFIRMED, status: 'processing', paymentStatus: { $in: ['pending', 'paid'] } };
  let last = null;
  for (;;) {
    const batch = await orderRepository.model.find(last ? { ...held, _id: { $gt: last } } : held)
      .select('_id status paymentStatus preOrder shipments._id').sort({ _id: 1 }).limit(SWEEP_BATCH).lean();
    for (const order of batch) {
      stats.checked += 1;
      try {
        const stage = preOrderStage(order, now);
        const email = dueEmail(order, stage, now);
        if (email) {
          enqueueNotification('send-preorder-email', { orderId: String(order._id), ...email });
          stats.emails += 1;
        }
        // Accounts and the admin hear at once, then weekly until somebody decides.
        if (stage === 'overdue' && inChaseHours(now)) {
          const week = Math.floor(-daysLeft(order.preOrder.balanceDueAt, now) / 7);
          const claim = await claimOnce(order._id, `overdue_${istDayKey(order.preOrder.balanceDueAt)}_${week}`, now);
          if (claim) { await claim.done(); overdueIds.push(String(order._id)); stats.overdue += 1; }
        }
        // Two weeks before the outer date, and again when it passes, while there is time to act.
        const toOuter = daysLeft(order.preOrder.outerDate, now);
        if (toOuter <= PRE_ORDER.WARN_DAYS_BEFORE_OUTER && !order.shipments?.length && inChaseHours(now)) {
          const key = `${toOuter > 0 ? 'outer_near' : 'outer_passed'}_${istDayKey(order.preOrder.outerDate)}`;
          const claim = isSent(order, key) ? null : await claimOnce(order._id, key, now);
          if (claim) { await claim.done(); lateIds.push(String(order._id)); stats.late += 1; }
        }
      } catch (err) {
        stats.failed += 1;
        console.error(`[PreOrder] sweep, order ${order._id}:`, err.message);
        Sentry.captureException(err, { extra: { orderId: String(order._id) } });
      }
    }
    if (batch.length < SWEEP_BATCH) break;
    last = batch[batch.length - 1]._id;
  }
  if (overdueIds.length) enqueueNotification('send-staff-preorder-overdue-alert', { orderIds: overdueIds });
  if (lateIds.length) enqueueNotification('send-staff-preorder-late-alert', { orderIds: lateIds });
  return stats;
}
