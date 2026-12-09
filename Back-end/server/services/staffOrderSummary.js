/**
 * GET /staff/orders/:id/order-summary — the staff panel's "Download summary".
 * Same PDF as the customer's download and the paid-order email
 * (services/orderSummaryDownload.js). Read-only: sends nothing, writes nothing.
 */
import orderRepository from '../repositories/orderRepository.js';
import { canViewAllOrders } from '../middleware/authMiddleware.js';
import { canView as canViewInTeamPanel } from './teamWorkflowService.js';
import { buildOrderSummaryDownload, summaryAvailable, SUMMARY_NOT_READY_MESSAGE } from './orderSummaryDownload.js';
import AppError from '../utils/AppError.js';

/**
 * The summary for a staff member (or admin) who may already open this order in
 * the panel: anyone who reads every order (admin, marketing), or the team-panel
 * rule (the order's GTM seller, the GTM head, procurement/accounts/operations for
 * orders on their lists, the marketing head for workflow orders).
 * An order they can't see answers 404, like the order page itself.
 */
export async function staffOrderSummary(actor, orderId) {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]);
  if (!order || !(canViewAllOrders(actor) || canViewInTeamPanel(actor, order))) {
    throw new AppError('Order not found.', 404, { expose: true });
  }
  if (!summaryAvailable(order)) throw new AppError(SUMMARY_NOT_READY_MESSAGE, 409, { expose: true });
  return buildOrderSummaryDownload(order);
}
