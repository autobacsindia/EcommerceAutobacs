/**
 * What a GTM seller may edit on a sales order right now, and the next step when
 * something is locked. Pure: the services behind each edit re-check every rule in
 * their own write, so this only decides what the "Edit" window says.
 *
 *   delivery  name, numbers, street, city: until a parcel leaves
 *             (services/orderAddressService.js)
 *   products  items, price, quantity, discount: only through the order's quotation,
 *             while nothing is paid (salesQuotationService.updateQuotation). After
 *             that the order is a financial record and money moves through Accounts.
 */
import { isPayLaterDue } from '../config/payLater.js';
import { isAddressEditable, lockedReason, addressChangeLines } from './orderAddressService.js';

const PAID_NEXT = 'To charge more, add an extra charge inside the order. To give money back, ask Accounts. If a product is out of stock, the Marketing head can change it.';

/** Why the products and prices are locked, or null while the quotation may be edited. */
function productsLockedReason(order, quotation) {
  if (order.status === 'cancelled') return 'This order is cancelled, so its products and prices can no longer be changed.';
  if (['paid', 'refunded'].includes(order.paymentStatus)) return `This order is paid, so its products and prices are locked. ${PAID_NEXT}`;
  if (isPayLaterDue(order)) {
    return isAddressEditable(order)
      ? 'Accounts approved this order to ship before payment at this price, so its products and prices are locked. Ask Accounts if the price must change.'
      : 'This order has been sent, so its products and prices are locked. Ask Accounts if the price must change.';
  }
  if ((order.paymentParts || []).some((p) => p.status === 'paid')) return 'Part of this order is already paid, so its products and prices are locked. Ask Accounts if the price must change.';
  if (order.bankTransferPendingAt) return 'A bank transfer is waiting for Accounts to check. Wait until they confirm or reject it.';
  if (order.status !== 'awaiting_payment' || order.paymentStatus !== 'pending') return 'This order is closed for payment, so its products and prices can no longer be changed.';
  if (!quotation) return 'This older order has no quotation to edit. Cancel it and make a new quotation for the customer.';
  return null;
}

/** @returns {{ delivery: object, products: object, changes: object[] }} */
export function salesOrderEditState(order, quotation) {
  const delivery = isAddressEditable(order);
  const productsReason = productsLockedReason(order, quotation);
  return {
    delivery: { allowed: delivery, reason: delivery ? null : lockedReason(order) },
    products: { allowed: !productsReason, reason: productsReason, quotationId: productsReason ? null : String(quotation._id) },
    // Newest first: who changed the delivery details, when, why, and old → new.
    changes: [...(order.addressChanges || [])].reverse().map((c) => ({
      at: c.at, by: c.byName || '', reason: c.reason || '', fields: addressChangeLines(c),
    })),
  };
}
