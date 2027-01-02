import orderLifeCycleRepository from '../../repositories/orderLifeCycleRepository.js';
import { lifeCycleSince } from './switch.js';

/** Order id → the handover date, for one page of an order list. A hint: a failed read leaves it out. */
export async function handoverDates(orderIds) {
  try {
    if (!orderIds.length || !await lifeCycleSince()) return new Map();
    const rows = await orderLifeCycleRepository.forOrders(orderIds);
    return new Map(rows.filter((r) => r.call).map((r) => [String(r._id), r.call.handoverDate]));
  } catch (err) {
    console.error('[LifeCycle] handover dates could not be read:', err.message);
    return new Map();
  }
}
