/**
 * How far someone with a QR coupon got, from what the system really records:
 *
 *   took       filled in the form and got the code (QrRegistration.createdAt)
 *   cart       the code is in their signed-in cart NOW. Nothing records the moment it was
 *              applied, and removing it or emptying the cart leaves no trace; `at` is the
 *              cart's last change
 *   checkout   placed an order with it (Order.createdAt), whether or not they paid
 *
 * A try the shop refused (below ₹25,000, wrong account) is not recorded anywhere.
 */
import orderRepository from '../../repositories/orderRepository.js';
import userRepository from '../../repositories/userRepository.js';
import cartRepository from '../../repositories/cartRepository.js';
import { orderNumber } from '../../utils/invoiceFormat.js';

/**
 * unused · waiting (order placed, not paid) · used (paid) · returned (that order was
 * cancelled or refunded) · expired
 */
export function statusOf(r, o, now) {
  if (o && (o.paymentStatus === 'refunded' || (o.status === 'cancelled' && o.paymentStatus === 'paid'))) return 'returned';
  if (o?.paymentStatus === 'paid') return 'used';
  if (o && o.status === 'awaiting_payment' && !o.holdsReleasedAt && !['expired', 'cancelled'].includes(o.paymentStatus)) return 'waiting';
  return r.expiresAt < now ? 'expired' : 'unused';
}

/** Registration id → { status, order, stage: { key, at } }. At most three reads for a whole page. */
export async function readRegistrations(rows, now = new Date()) {
  const orderIds = rows.map((r) => r.order).filter(Boolean);
  const [orders, users] = await Promise.all([
    orderIds.length
      ? orderRepository.find({ _id: { $in: orderIds } }, { select: 'wpId paymentStatus status totalAmount holdsReleasedAt createdAt', limit: orderIds.length })
      : [],
    // The coupon only works on the account with this same e-mail, so that is whose cart to read.
    userRepository.findIdsByEmails(rows.map((r) => r.email)),
  ]);
  const carts = await cartRepository.findCouponsInCarts(users.map((u) => u._id), rows.map((r) => r.code));
  const orderById = new Map(orders.map((o) => [String(o._id), o]));
  const cartByEmail = new Map(users.map((u) => [u.email, carts.get(String(u._id))]));
  return new Map(rows.map((r) => {
    const o = r.order ? orderById.get(String(r.order)) : null;
    const cart = cartByEmail.get(r.email);
    const inCart = cart?.code === r.code;
    return [String(r._id), {
      status: statusOf(r, o, now),
      order: o ? { id: String(o._id), number: orderNumber(o), total: o.totalAmount, discount: r.discount ?? 0, createdAt: o.createdAt } : null,
      stage: o ? { key: 'checkout', at: o.createdAt } : inCart ? { key: 'cart', at: cart.at } : { key: 'took', at: r.createdAt },
    }];
  }));
}
