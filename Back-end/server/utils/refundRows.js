/**
 * The rows of the admin Refunds list, from a page of orders (orderRepository.findWithRefunds).
 * Moved here unchanged from controllers/orderController.getRefunds so the admin's
 * "everything to pay" list (services/adminToPayService.js) shows the SAME rows as the
 * Refunds screen — one definition of "a refund waiting", not two.
 *
 * Display only: it reads what the order already records and prices nothing.
 */
import { needsRefundRepair } from '../services/cancellationService.js';
import { remainingCancellable } from './orderCancellation.js';
import { fromPaise } from './money.js';
import { refundableValuePaise } from './orderTransfer.js';

/** `statusFilter`: one refund status, or '' / 'all' for every listed one. */
export function refundRowsOf(orders, statusFilter = '') {
  const wants = (status) => !statusFilter || statusFilter === 'all' || statusFilter === status;

  /*
    One order can produce several rows:
      - the order-level refund (refundDetails, or a legacy cancelled+paid order) — one row
      - an order cancelled LINE BY LINE — one row per cancellation, each with its own
        Process Refund (POST /orders/:id/cancellations/:cid/refund)
      - an order the old whole-order cancel left with unrecorded lines — one "repair"
        row, processed through POST /orders/:id/refund-all
    Rows are filtered to the requested status here because the query matches ORDERS.
  */
  const orderRow = (order) => {
    // Legacy cancelled+paid orders surface here with no refundDetails subdoc — present
    // them as a pending, full refund of the order total.
    const rd = order.refundDetails || {};
    return {
      _id: order._id,
      order: {
        _id: order._id,
        /*
          Orders carry NO `orderNumber` field — this was `order.orderNumber || order._id`,
          whose left side is permanently undefined, so it has always sent the `_id`. Kept
          under the same key, and sent unchanged, because the refunds screen renders it
          verbatim as "#<full id>". (The admin ORDERS table shortens to the last 8 hex
          chars; this one does not, and the search lane accepts either.)
        */
        orderNumber: order._id
      },
      user: {
        name: order.user ? order.user.name : 'Unknown'
      },
      amount: rd.amount ?? order.totalAmount ?? 0,
      refundType: rd.refundType || 'full',
      refundMethod: rd.refundMethod || 'original_payment',
      // Offline detail, so the queue can tell a payout settled by hand from a gateway
      // one at a glance — and so a reverted record is visible without opening the order.
      offlineMethod: rd.offlineMethod || null,
      offlineReference: rd.offlineReference || null,
      revertedAt: rd.revertedAt || null,
      status: rd.status || 'pending',
      requestedAt: rd.requestedAt || order.updatedAt
    };
  };

  const nameOf = (order, itemId) => {
    const item = (order.items || []).find((i) => String(i._id) === String(itemId));
    if (!item) return 'Item';
    return item.variantLabel ? `${item.name} (${item.variantLabel})` : (item.name || 'Item');
  };

  const refunds = [];
  for (const order of orders) {
    const hasLines = (order.cancellations || []).length > 0;
    const orderLevel = order.refundDetails?.requestedAt || !hasLines;
    if (orderLevel) {
      const row = orderRow(order);
      if (wants(row.status)) refunds.push({ ...row, kind: 'order' });
    }

    for (const c of order.cancellations || []) {
      const r = c.refund || {};
      if (!r.status || r.status === 'not_applicable' || !wants(r.status)) continue;
      refunds.push({
        _id: `${order._id}-${c._id}`,
        kind: 'cancellation',
        cancellationId: c._id,
        order: { _id: order._id, orderNumber: order._id },
        user: { name: order.user ? order.user.name : 'Unknown' },
        // What was actually sent once claimed (the headroom cap can lower it); before
        // that, the server-priced value of the cancelled lines.
        amount: fromPaise(r.amountPaise > 0 ? r.amountPaise : refundableValuePaise(c)),
        refundType: 'cancelled_items',
        items: (c.lines || []).map((l) => `${nameOf(order, l.itemId)} × ${l.quantity}`),
        refundMethod: r.offlineMethod ? 'offline' : 'original_payment',
        offlineMethod: r.offlineMethod || null,
        offlineReference: r.offlineReference || null,
        revertedAt: r.revertedAt || null,
        failureReason: r.failureReason || null,
        status: r.status,
        requestedAt: c.cancelledAt || order.updatedAt,
      });
    }

    if (wants('pending') && needsRefundRepair(order)) {
      refunds.push({
        _id: `${order._id}-repair`,
        kind: 'repair',
        order: { _id: order._id, orderNumber: order._id },
        user: { name: order.user ? order.user.name : 'Unknown' },
        amount: null, // priced by the server when Refund records the lines
        refundType: 'cancelled_items',
        items: remainingCancellable(order).map((l) => `${nameOf(order, l.itemId)} × ${l.quantity}`),
        refundMethod: 'original_payment',
        status: 'pending',
        requestedAt: order.cancelledAt || order.updatedAt,
      });
    }
  }

  return refunds;
}

export default { refundRowsOf };
