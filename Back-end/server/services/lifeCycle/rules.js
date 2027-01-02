/**
 * The order life cycle (owner, 2027-01-02). Pure: what an order and its record MEAN is
 * decided here and nowhere else; the service loads and saves.
 */
import { CALL_STATUSES } from '../../config/lifeCycle.js';
import { STAFF_TEAMS as T } from '../../config/staff.js';

const CLOSED = new Set(['cancelled', 'returned']);
export const isClosed = (order) => CLOSED.has(order.status);

/** Placed since the life cycle was switched on. Imported shop history never is. */
export const isInLifeCycle = (order, since) => !!order && !!since && order.source !== 'woocommerce'
  && new Date(order.createdAt) >= new Date(since);

/** Sold by our team (phone, quotation, B2B), not bought on the website. */
export const isTeamSale = (order) => order.source === 'offline';

/**
 * Why the goods may not leave yet; '' when they may. `fitting`: the order is marked for an
 * installer, whoever marked it. A website order without fitting is never held.
 */
export function dispatchBlocked(order, record, { fitting = false } = {}) {
  if (record?.call || record?.release || !(isTeamSale(order) || fitting)) return '';
  return 'GTM has not called this customer yet. Record the call on the order first, or ask a team head or an admin to allow it with a reason.';
}

/** What is waiting now, and on whom. `live`: the teams have the order (paid, or let ship first). */
export function waiting(order, record, { live }) {
  if (!live || isClosed(order)) return [];
  if (!record?.call && CALL_STATUSES.includes(order.status)) {
    return [{ key: 'call', team: T.SALES, text: 'Call the customer: needs, fitting and handover date' }];
  }
  return [];
}
