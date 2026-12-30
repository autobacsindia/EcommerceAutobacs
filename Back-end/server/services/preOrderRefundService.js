/**
 * Cancelling a confirmed pre-order WITH a refund (Pre-Order Terms v1.0).
 *
 *   6.1  the customer, within 2 hours of the token: everything back
 *   9.3  the customer, for 15 days after the outer delivery date, if not dispatched
 *   5.4  we cannot fulfil it: accounts or the admin, any time before dispatch
 *
 * Cancelling writes one `due` refund per payment received, in the SAME save that closes the
 * booking, so a cancelled booking can never be missing its refund. As everywhere else on this
 * site, a person then sends the money: accounts or the admin presses Refund. Each refund goes
 * against its own Razorpay payment (the token and the balance are separate payments).
 *
 * ONCE ONLY: a refund is claimed with a compare-and-set, Razorpay is asked for one it already
 * made for this part before a new one is sent (razorpayService.refundPayment), and the webhook
 * and the sweep settle it with another compare-and-set.
 */
import * as Sentry from '@sentry/node';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import razorpayService from './razorpayService.js';
import orderStatusService from './orderStatusService.js';
import { cleanNote, decision, loadBooking, mayDecide, shapeRow, stopLink } from './preOrderStaffService.js';
import { enqueueNotification } from '../queue/queues.js';
import { PRE_ORDER } from '../config/preOrder.js';
import { customerCancelReason, customerPreOrder, expectedNow, isLongDated, refundState } from '../utils/preOrder.js';
import { istDayKey } from '../utils/payLater.js';
import { toPaise } from '../utils/money.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const WHY = {
  two_hours: 'within the 2 hours (clause 6.1)',
  outer_date: 'not dispatched by the outer date (clause 9.3)',
  cannot_fulfil: 'we could not fulfil it (clause 5.4)',
};

async function closeWithRefund(order, { actor, name, why, note, byCustomer }, req) {
  // Dead first, so the customer cannot pay the balance of a cancelled booking.
  for (const part of order.paymentParts.filter((p) => p.status === 'pending')) await stopLink(part);
  const result = await orderStatusService.updateOrderStatus(String(order._id), 'cancelled', {
    userId: actor._id,
    isAdmin: !byCustomer,
    cancelledBy: byCustomer ? 'customer' : 'admin',
    reason: byCustomer ? 'other' : 'out_of_stock',
    notes: `Pre-order ${order.preOrder.bookingId} cancelled with a full refund: ${WHY[why]}`,
    suppressStatusEmail: true, // our own email says what is refunded and when
    preOrderClosing: { refund: why, decision: { ...decision(actor, 'cancelled', note, new Date()), byName: name } },
  });
  if (!result.success) throw fail(result.message, 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_cancelled', why, note });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'cancelled', key: 'cancelled' });
  enqueueNotification('send-staff-preorder-cancelled-alert', { orderId: String(order._id) });
}

/** The customer's own cancel. Asking again after it worked returns the same answer. */
export async function cancelByCustomer(user, orderId, input = {}, req) {
  const userId = String(user._id ?? user.id);
  const order = await loadBooking(orderId);
  if (String(order.user?._id ?? order.user) !== userId) throw fail('Booking not found.', 404);
  if (order.status === 'cancelled' && order.preOrder.cancelledFor) return customerPreOrder(order);
  const why = customerCancelReason(order);
  if (!why) throw fail('The time to cancel this pre-order has passed. Please contact us with your Booking ID.', 409);
  await closeWithRefund(order, {
    actor: { _id: userId }, name: 'Customer', why, byCustomer: true,
    note: cleanNote(input.note, { required: false }) || 'Cancelled on the website',
  }, req);
  return customerPreOrder(await loadBooking(orderId));
}

/** Clause 5.4, or a customer who asked by phone while they still could. */
export async function cancelByStaff(actor, orderId, input = {}, req) {
  if (!mayDecide(actor)) throw fail('Only accounts or the admin can cancel a pre-order.', 403);
  const note = cleanNote(input.note);
  const order = await loadBooking(orderId);
  if (order.status !== 'processing' || order.shipments?.length || !['pending', 'paid'].includes(order.paymentStatus)) {
    throw fail(order.status === 'cancelled' ? 'This booking is already closed.' : 'This booking has been dispatched, so it cannot be cancelled here.', 409);
  }
  const why = customerCancelReason(order) || 'cannot_fulfil';
  await closeWithRefund(order, { actor, name: actor.name || '', why, note, byCustomer: false }, req);
  return shapeRow(await loadBooking(orderId), actor);
}

// ── Sending the money ──────────────────────────────────────────────────────────

const Order = () => orderRepository.model;
const set = (fields) => ({ $set: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`preOrder.refunds.$.${k}`, v])) });
/** Move ONE refund between states, only from the states given. Returns the new order, or null. */
const move = (orderId, partId, from, fields) => Order().findOneAndUpdate(
  { _id: orderId, 'preOrder.refunds': { $elemMatch: { part: partId, ...from } } }, set(fields), { new: true },
);

/** After a refund reached `completed`, once: the payment record, and the order when it was the last. */
async function afterCompleted(order, partId) {
  const r = order.preOrder.refunds.find((x) => String(x.part) === String(partId));
  if (r.payment) await paymentRepository.recordRefund(r.payment, r.amount, 'order_cancelled');
  if (refundState(order.preOrder) !== 'completed') return;
  await Order().updateOne({ _id: order._id }, { $set: { paymentStatus: 'refunded' } });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'refunded', key: 'refunded' });
}

/** Razorpay's final word on one refund, from the webhook or the sweep. A replay changes nothing. */
export async function settlePreOrderRefund(orderId, partId, entity, finalStatus) {
  const done = finalStatus === 'completed';
  const saved = await move(orderId, partId, { status: done ? { $in: ['processing', 'failed'] } : 'processing' }, {
    status: finalStatus, refundId: entity.id,
    ...(done ? { completedAt: new Date() } : { failureReason: entity.error?.description || 'Razorpay could not send this refund.' }),
  });
  if (!saved) return false;
  if (done) await afterCompleted(saved, partId);
  else {
    console.error(`[PreOrder] refund ${entity.id} failed on ${orderId}`);
    enqueueNotification('send-staff-preorder-cancelled-alert', { orderId: String(orderId) });
  }
  return true;
}

/**
 * Accounts or the admin sends the refund. Pressing it twice, or again after a lost reply,
 * never pays twice. `reference` (admin only) records money already sent back another way, for
 * a payment Razorpay will no longer refund.
 */
export async function sendRefunds(actor, orderId, input = {}, req) {
  if (!mayDecide(actor)) throw fail('Only accounts or the admin can send this refund.', 403);
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (reference && actor.role !== 'admin') throw fail('Only the admin can record a refund made outside Razorpay.', 403);
  if (reference && (reference.length < 4 || reference.length > 120)) throw fail('Enter the UTR or receipt number of the refund.');
  const order = await loadBooking(orderId);
  const now = new Date();
  const stale = new Date(now.getTime() - PRE_ORDER.CLAIM_STALE_MS);
  // `processing` with no Razorpay id for a while: the server died before the answer came.
  const open = (r) => ['due', 'failed'].includes(r.status) || (r.status === 'processing' && !r.refundId && r.startedAt < stale);
  const todo = (order.preOrder.refunds || []).filter(open);
  if (!todo.length) throw fail('There is nothing to refund on this booking.', 409);

  const problems = [];
  for (const r of todo) {
    const who = { by: actor._id, byName: actor.name || '' };
    const from = r.status === 'processing' ? { status: 'processing', refundId: null, startedAt: r.startedAt } : { status: r.status };
    if (reference) {
      const saved = await move(order._id, r.part, from, { status: 'completed', reference, completedAt: now, ...who });
      if (saved) await afterCompleted(saved, r.part);
      continue;
    }
    const claimed = await move(order._id, r.part, from, { status: 'processing', startedAt: now, failureReason: '', ...who });
    if (!claimed) continue; // someone else is sending this one
    try {
      const sent = await razorpayService.refundPayment(r.gatewayPaymentId, toPaise(r.amount), {
        orderId: String(order._id), preOrderPartId: String(r.part), reason: 'pre_order_cancelled',
      });
      if (sent.status === 'processed') await settlePreOrderRefund(order._id, r.part, { id: sent.refundId }, 'completed');
      else await move(order._id, r.part, { status: 'processing' }, { refundId: sent.refundId });
    } catch (err) {
      await move(order._id, r.part, { status: 'processing', refundId: null }, { status: 'failed', failureReason: String(err.message).slice(0, 500) });
      problems.push(err.message);
    }
  }
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_refund', reference: reference || undefined, failed: problems.length });
  if (problems.length) throw fail(`Not everything was refunded: ${problems[0]}`, 502);
  return shapeRow(await loadBooking(orderId), actor);
}

/** Hourly: ask Razorpay about refunds whose webhook never came. It only reads, never sends. */
export async function recheckRefunds({ limit = 50 } = {}) {
  let settled = 0;
  const orders = await Order().find({
    'preOrder.confirmedAt': { $type: 'date' }, status: 'cancelled',
    'preOrder.refunds': { $elemMatch: { status: 'processing', refundId: { $type: 'string' } } },
  }).select('preOrder.refunds').sort({ 'preOrder.confirmedAt': 1 }).limit(limit).lean();
  for (const order of orders) {
    for (const r of order.preOrder.refunds.filter((x) => x.status === 'processing' && x.refundId)) {
      try {
        const found = (await razorpayService.listPaymentRefunds(r.gatewayPaymentId)).find((x) => x.id === r.refundId);
        const final = { processed: 'completed', failed: 'failed' }[found?.status];
        if (final && await settlePreOrderRefund(order._id, r.part, found, final)) settled += 1;
      } catch (err) {
        console.error(`[PreOrder] refund check ${r.refundId}:`, err.message);
        Sentry.captureException(err, { extra: { orderId: String(order._id) } });
      }
    }
  }
  return { checked: orders.length, settled };
}

// ── The outer date ─────────────────────────────────────────────────────────────

/** A later expected date for a long-dated booking. The refund date does not move (clause 9.3). */
async function giveNewExpectedDate(actor, order, { days, note, now }, req) {
  const old = order.preOrder.newExpectedBy || null;
  const newExpectedBy = new Date(new Date(expectedNow(order.preOrder)).getTime() + days * PRE_ORDER.DAY_MS);
  const saved = await Order().findOneAndUpdate(
    { _id: order._id, status: 'processing', 'preOrder.newExpectedBy': old },
    { $set: { 'preOrder.newExpectedBy': newExpectedBy }, $push: { 'preOrder.decisions': decision(actor, 'extended', note, now) } },
    { new: true, runValidators: true },
  );
  if (!saved) throw fail('This booking changed just now. Please reload.', 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_new_expected_date', days, newExpectedBy, note });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'extended', key: `extended_${istDayKey(newExpectedBy)}` });
  return shapeRow(await loadBooking(String(order._id)), actor);
}

/** Clause 9.4: an event outside our control moves the outer date. The customer is told what and until when. */
export async function extendOuterDate(actor, orderId, input = {}, req) {
  if (!mayDecide(actor)) throw fail('Only accounts or the admin can move the outer date.', 403);
  const days = Number(input.days);
  if (!Number.isInteger(days) || days < 1 || days > PRE_ORDER.MAX_EXTEND_DAYS) throw fail(`Choose between 1 and ${PRE_ORDER.MAX_EXTEND_DAYS} days.`);
  const note = cleanNote(input.note);
  const now = new Date();
  const order = await loadBooking(orderId);
  if (order.status !== 'processing') throw fail('This booking is closed or already dispatched.', 409);
  // Its refund date is the expected date the customer saw before paying: that stays.
  if (isLongDated(order.preOrder)) return giveNewExpectedDate(actor, order, { days, note, now }, req);
  const old = order.preOrder.outerDate;
  // The customer's right to a refund has already started: we may not take it back.
  if (new Date(old) <= now) throw fail('The outer date has already passed, so it cannot be moved. The customer may cancel for a refund.', 409);
  const outerDate = new Date(new Date(old).getTime() + days * PRE_ORDER.DAY_MS);
  const saved = await Order().findOneAndUpdate(
    { _id: order._id, status: 'processing', 'preOrder.outerDate': old },
    { $set: { 'preOrder.outerDate': outerDate }, $push: { 'preOrder.decisions': decision(actor, 'extended', note, now) } },
    { new: true, runValidators: true },
  );
  if (!saved) throw fail('This booking changed just now. Please reload.', 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'preorder_outer_date', days, outerDate, note });
  enqueueNotification('send-preorder-email', { orderId: String(order._id), kind: 'extended', key: `extended_${istDayKey(outerDate)}` });
  return shapeRow(await loadBooking(orderId), actor);
}
