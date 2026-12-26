/**
 * The fitting suggestion on the customer's LAST delivery message (owner, 27 Dec 2026):
 * friendly advice, never a warning or a condition. Pure, and shared by the delivered
 * email and the delivered WhatsApp message, so both decide the same way.
 *
 * Said once per order: on the message that completes the delivery, not on every parcel of
 * a split order. Left out when the bill already shows that we fit the parts ourselves.
 */
import { cancelledQuantityByItem } from './orderCancellation.js';
import { SHIPMENT_STATUS, isFullyDelivered } from './orderFulfilment.js';

export const FITTING_ADVICE = 'We highly recommend having your parts fitted by a qualified and reputed garage.';

/** Our own fitting is sold as a custom line the salesperson types: "Installation", "Fitting charges". */
const OUR_FITTING = /\b(?:install(?:ation|ing)?|fitting|fitment)\b/i;

const weFitIt = (order) => {
  const cancelled = cancelledQuantityByItem(order);
  return (order.items || []).some((item) => item.custom === true
    && OUR_FITTING.test(item.name || '')
    && (item.quantity || 0) > (cancelled.get(String(item._id)) || 0));
};

/** Newest delivery; for parcels marked delivered together, the last one on the order. */
const lastDelivered = (order) => (order.shipments || [])
  .filter((s) => s.status === SHIPMENT_STATUS.DELIVERED)
  .reduce((last, s) => (!last || new Date(s.deliveredAt || 0) >= new Date(last.deliveredAt || 0) ? s : last), null);

/**
 * @param {object} order - document or lean
 * @param {object|null} shipment - the parcel the message is about; null = the whole order
 * @returns {boolean} should this delivered message carry the suggestion?
 */
export function showFittingAdvice(order, shipment = null) {
  if (weFitIt(order)) return false;
  if (!shipment) return true;
  return isFullyDelivered(order) && String(lastDelivered(order)?._id) === String(shipment._id);
}
