/**
 * Pre-order emails to the customer. Each is sent at most once: its key is claimed on the
 * order first (`preOrder.sent.<key>`). A refused or failed send gives the claim back, so
 * the job's retry or the hourly sweep can try again. A claim older than CLAIM_STALE_MS
 * that never became "sent" belongs to a worker that died, and is retried.
 */
import orderRepository from '../repositories/orderRepository.js';
import emailHandler from './emailHandler.js';
import { orderUpdatesEmailTo } from '../utils/orderUpdatesEmail.js';
import { isInternalEmail } from '../utils/customerContact.js';
import { lateCancelOpen, preOrderStage } from '../utils/preOrder.js';
import { PRE_ORDER } from '../config/preOrder.js';

/** Which booking stages an email still makes sense in. Checked when it is SENT, not when it is queued. */
const STILL_TRUE = {
  confirmation: (stage) => stage !== 'unpaid' && stage !== 'closed',
  ready: (stage) => ['balance_due', 'overdue'].includes(stage),
  reminder: (stage) => stage === 'balance_due',
  more_time: (stage) => stage === 'balance_due',
  token_kept: (stage) => stage === 'closed',
  extended: (stage) => stage !== 'closed',
  outer_date: (stage, order) => lateCancelOpen(order),
  cancelled: (stage) => stage === 'closed',
  refunded: (stage) => stage === 'closed',
};

/** Mongo field names cannot carry a dot; keys are built from our own words and dates. */
const field = (key) => `preOrder.sent.${key}`;

/**
 * Claim `key` on the order. Returns null when it was already sent (or is being sent now).
 */
export async function claimOnce(orderId, key, now = new Date()) {
  const Order = orderRepository.model;
  const stale = new Date(now.getTime() - PRE_ORDER.CLAIM_STALE_MS);
  const claimed = await Order.updateOne(
    {
      _id: orderId,
      [`${field(key)}.sentAt`]: null,
      $or: [{ [`${field(key)}.claimedAt`]: null }, { [`${field(key)}.claimedAt`]: { $lt: stale } }],
    },
    { $set: { [`${field(key)}.claimedAt`]: now } },
  );
  if (!claimed.modifiedCount) return null;
  return {
    done: () => Order.updateOne({ _id: orderId }, { $set: { [`${field(key)}.sentAt`]: new Date() } }),
    release: () => Order.updateOne({ _id: orderId }, { $unset: { [field(key)]: '' } }),
  };
}

/**
 * @param {string} orderId
 * @param {'confirmation'|'ready'|'reminder'|'more_time'|'token_kept'|'extended'|'outer_date'|'cancelled'|'refunded'} kind
 * @param {string} [key]  what makes this send unique; a second reminder has its own
 * @returns {Promise<{ status: string }>} throws only on a failure worth retrying
 */
export async function emailPreOrder(orderId, kind, key = kind) {
  const order = await orderRepository.model.findById(orderId).populate('user', 'name email').lean();
  if (!order?.preOrder || !STILL_TRUE[kind]?.(preOrderStage(order), order)) return { status: 'not-current' };
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  // These carry the contract, amounts and deadlines, so an "order updates: WhatsApp only"
  // choice does not stop them: they go to the account email instead.
  const to = String(orderUpdatesEmailTo(order, user) ?? user?.email ?? '').trim();
  if (!to || isInternalEmail(to)) {
    console.error(`[PreOrder] ${order.preOrder.bookingId} has no email address for "${kind}" — tell the customer another way`);
    return { status: 'no-recipient' };
  }

  const claim = await claimOnce(order._id, key);
  if (!claim) return { status: 'already-sent' };
  let result;
  try {
    result = await emailHandler.sendPreOrder({ kind, key, to, order, user });
  } catch (err) {
    await claim.release();
    throw err;
  }
  if (result?.success) {
    await claim.done();
    return { status: 'sent' };
  }
  await claim.release();
  if (result?.retryable === false || result?.skipped) return { status: 'not-sent' };
  throw new Error(`Pre-order ${kind} email failed for order ${orderId}: ${result?.error || 'unknown error'}`);
}

export default { emailPreOrder, claimOnce };
