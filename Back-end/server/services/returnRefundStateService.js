/**
 * Whether each returned order's refund has actually gone out — what the team
 * workflow's "Returned — refund pending / refunded" label is derived from
 * (utils/teamWorkflow.returnRefundState). One indexed read per page of orders, and
 * none at all when no order on the page is returned.
 */
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import { returnRefundState } from '../utils/teamWorkflow.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** @returns {Promise<Map<string, string>>} order id → RETURN_REFUND value, returned orders only */
export async function returnRefundByOrder(orders) {
  const returned = (orders || []).filter((o) => o?.status === 'returned');
  if (!returned.length) return new Map();
  const rows = await returnRequestRepository.findRefundStateForOrders(returned.map((o) => o._id));
  const byOrder = new Map();
  for (const r of rows) {
    const id = idOf(r.order);
    if (!byOrder.has(id)) byOrder.set(id, []);
    byOrder.get(id).push(r);
  }
  return new Map(returned.map((o) => [idOf(o._id), returnRefundState(o, byOrder.get(idOf(o._id)) || [])]));
}

/** The workflowView options for one order, from a map built above. */
export const viewOptions = (refunds, o) => {
  const returnRefund = refunds?.get(idOf(o?._id));
  return returnRefund ? { returnRefund } : {};
};
