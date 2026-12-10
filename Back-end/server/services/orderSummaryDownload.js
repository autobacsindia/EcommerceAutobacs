/**
 * The ORDER SUMMARY PDF as a download — one builder for every place it is offered.
 *
 * The customer's "Download order summary" (GET /orders/:id/order-summary) and the
 * staff panel's "Download summary" (GET /staff/orders/:id/order-summary) both call
 * buildOrderSummaryDownload(), which renders through the same
 * invoiceService.generateInvoicePdf the paid-order email attaches. There is no
 * second layout: a salesperson forwards on WhatsApp exactly what the customer got.
 *
 * It is an order summary, not a tax invoice (Accounts upload the GST invoice after
 * dispatch). Read-only: no email, no invoice number, no write to the order.
 */
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import { orderAtCurrentPrice } from '../utils/extraCharge.js';
import { generateInvoicePdf, summaryFileName } from './invoiceService.js';

export const SUMMARY_NOT_READY_MESSAGE = 'The order summary is available once payment is confirmed';

/**
 * A summary of what was paid exists once money has changed hands — the PAYMENT
 * axis, not fulfilment (an order can be paid but not yet shipped). A refunded order
 * was paid, so its summary stays available.
 */
export const summaryAvailable = (order) => order?.paymentStatus === 'paid' || order?.paymentStatus === 'refunded';

/**
 * Render the summary PDF for an already-loaded order.
 * Built from the order's own snapshot (line price, name, address, totals). A price
 * change the customer paid outside the website shows on its line and in the totals
 * (a display copy — the order record itself is never rewritten).
 * @param {object} order - with `user` populated (name, email) when it has one
 * @returns {Promise<{pdf: Buffer, filename: string}>}
 */
export async function buildOrderSummaryDownload(order) {
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const extras = await orderExtraChargeRepository.findByOrder(order._id);
  const pdf = await generateInvoicePdf(orderAtCurrentPrice(order, extras), user);
  return { pdf, filename: summaryFileName(order) };
}
