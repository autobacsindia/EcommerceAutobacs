/**
 * "WhatsApp: sent / failed – reason" for the staff order page.
 *
 * Reads the NotificationLog rows orderWhatsAppService writes for every outcome, plus
 * the two facts staff ask about first: did the customer agree, and have they replied
 * STOP. The phone number is masked — staff already see it on the order; this card
 * does not need to repeat it.
 */

import mongoose from 'mongoose';
import orderRepository from '../../repositories/orderRepository.js';
import notificationLogRepository from '../../repositories/notificationLogRepository.js';
import { getWhatsAppMode, getWhatsAppProvider } from '../../config/whatsapp.js';
import { toE164India } from '../../utils/identity.js';
import { isOptedOut } from './optOutService.js';

/** Staff-facing words for each NotificationLog.event. */
export const EVENT_LABELS = Object.freeze({
  order_confirmed: 'Order confirmed',
  order_shipped: 'Shipped',
  order_out_for_delivery: 'Out for delivery',
  order_delivery_failed: 'Delivery attempt failed',
  order_delivered: 'Delivered',
  order_cancelled: 'Cancelled',
  payment_failed: 'Payment failed',
  refund_started: 'Refund started',
  refund_processed: 'Refund processed',
  order_preparing: 'Preparing',
  order_packed: 'Packed',
  order_courier_booked: 'Courier booked',
  order_still_on_it: 'Still on it',
  order_ships_from: 'Where it ships from',
  order_no_extra_payment: 'Do not pay the delivery agent',
  order_extra_payment_received: 'Extra payment received',
  gst_invoice_sent: 'GST invoice sent',
  return_requested: 'Return request received',
  return_approved: 'Return approved',
  return_pickup_booked: 'Return pickup booked',
  return_rejected: 'Return not approved',
  return_cancelled: 'Return cancelled (pickup failed)',
  return_refunded: 'Return refunded',
});

const mask = (phone) => (phone && phone.startsWith('+') ? `…${phone.slice(-4)}` : '');

/** One row → what the card shows. */
export function shapeRow(row) {
  let state;
  if (row.status === 'success') state = row.deliveryStatus === 'failed' ? 'failed' : 'sent';
  else state = row.status; // failed | retrying | shadow | skipped
  return {
    id: String(row._id),
    event: row.event,
    label: EVENT_LABELS[row.event] || row.event,
    state,
    delivery: row.deliveryStatus || null, // accepted | sent | delivered | read | failed
    reason: state === 'sent' || state === 'shadow' ? null : (row.errorMessage || null),
    to: mask(row.recipient),
    template: row.metadata?.template || null,
    at: row.deliveryStatusAt || row.updatedAt || row.createdAt,
  };
}

/**
 * @param {string} orderId
 * @returns {Promise<null | {mode: string, provider: string, consent: boolean|null, optedOut: boolean, messages: object[]}>}
 *   null when the id is malformed or the order does not exist
 */
export async function getOrderWhatsAppStatus(orderId) {
  if (!mongoose.isValidObjectId(orderId)) return null;
  const order = await orderRepository.findForWhatsAppStatus(orderId);
  if (!order) return null;
  const phone = toE164India(order.shippingAddress?.phone);
  const [rows, optedOut] = await Promise.all([
    notificationLogRepository.listWhatsAppForOrder(order._id),
    phone ? isOptedOut(phone) : false,
  ]);
  return {
    mode: getWhatsAppMode(),
    provider: getWhatsAppProvider(),
    consent: typeof order.whatsappOptIn === 'boolean' ? order.whatsappOptIn : null,
    optedOut,
    messages: rows.map(shapeRow),
  };
}

export default { getOrderWhatsAppStatus, shapeRow, EVENT_LABELS };
