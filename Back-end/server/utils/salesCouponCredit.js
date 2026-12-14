/**
 * Credit a website order to the salesperson whose one-time coupon priced it.
 *
 * The order snapshotted the seller at creation (Order.salesCoupon). This turns that
 * into the ordinary salesman credit — `salesUser` plus one `salesAttribution` history
 * row, exactly what admin's "Sold by" writes (services/orderAttributionService.js) —
 * so Roav Points (services/incentives/ledgerService.js earnersFor) and every sales
 * count pick it up with no second path.
 *
 * Called only where the payment has been VERIFIED (razorpayService), on the order
 * document about to be saved inside the payment transaction. So:
 *   - an unpaid order never carries a seller (pay-later, bank transfers and payment
 *     links key on `salesUser`, and the money truth is the verified payment);
 *   - idempotent: a webhook retry, the callback racing the webhook or the
 *     reconciliation sweep finds `salesUser` already set and changes nothing;
 *   - never overrides a seller already on the order.
 *
 * Pure: mutates `order` in memory, returns true when it changed it. No database.
 */
export function creditSalesCoupon(order, now = new Date()) {
  const sc = order?.salesCoupon;
  if (!sc?.seller || order.salesUser) return false;
  order.salesUser = sc.seller;
  order.salesAttribution = [
    ...(order.salesAttribution || []),
    {
      at: now,
      by: null,
      byName: 'Salesman coupon',
      from: null,
      fromName: 'Website order',
      to: sc.seller,
      toName: sc.sellerName || '',
      note: `Paid with ${sc.sellerName || 'a salesperson'}'s one-time coupon ${sc.code}.`,
      changeId: `coupon:${order._id}`,
    },
  ];
  return true;
}
