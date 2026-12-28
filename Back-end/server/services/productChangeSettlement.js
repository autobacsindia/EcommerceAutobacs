/**
 * The customer paid the difference for a changed product. Called INSIDE the transaction
 * that marks the extra charge paid (razorpayService.processExtraPayment on the verified
 * webhook, bankTransferService on Accounts' confirmation), so "paid" and "may be bought"
 * can never disagree. Kept low in the import graph: both callers sit below the services.
 */
import orderRepository from '../repositories/orderRepository.js';
import { RECEIVED_PURPOSES } from '../config/extraCharges.js';
import { gstSplitPaise, toPaise } from '../utils/extraCharge.js';

/**
 * @param {object} extra   the extra charge document, already set to paid, not yet saved
 * @param {object} order   its order, read in the same session
 * @param {{ session, paidAt: Date }} options
 */
export async function applyPaidProductChange(extra, order, { session, paidAt }) {
  // Money to be returned (paid after it was cancelled, or the order closed) changes no price.
  if (!extra.productChange?.lineId || extra.refund) return false;
  const { gstRate } = RECEIVED_PURPOSES.product;
  const split = gstSplitPaise(toPaise(extra.amount), gstRate);
  // The same details a price change has, so every screen, the margin, Roav Points and the
  // order summary show the line at its new price (utils/extraCharge.js).
  extra.received = {
    on: paidAt, purpose: 'product', gstRate, taxable: split.taxable / 100, gst: split.gst / 100,
    reference: '', proof: [], orderTotal: order.totalAmount,
    item: { lineId: extra.productChange.lineId, name: extra.productChange.name || '' },
  };
  const now = new Date();
  await orderRepository.model.updateOne(
    { _id: extra.order, 'workflow.lines': { $elemMatch: { itemId: extra.productChange.lineId, customerPaymentExtra: extra._id } } },
    {
      $unset: { 'workflow.lines.$[l].customerPaymentAt': '', 'workflow.lines.$[l].customerPaymentExtra': '' },
      $push: {
        'workflow.history': {
          $each: [{ at: now, action: 'product_change_paid', itemId: extra.productChange.lineId, note: `Extra ${extra.sequence} paid` }],
          $slice: -300,
        },
      },
    },
    { session, arrayFilters: [{ 'l.itemId': extra.productChange.lineId, 'l.customerPaymentExtra': extra._id }] },
  );
  return true;
}
