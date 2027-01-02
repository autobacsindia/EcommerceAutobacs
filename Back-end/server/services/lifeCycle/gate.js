/**
 * The stop before dispatch (owner, 2027-01-02): goods our team sold, or that need fitting,
 * do not leave until GTM has called the customer. A website order without fitting is never
 * held. Asked by services/shipmentService.js, the one door every parcel leaves through, so
 * no screen, old app or bulk action can go around it.
 */
import orderInstallerRepository from '../../repositories/orderInstallerRepository.js';
import orderLifeCycleRepository from '../../repositories/orderLifeCycleRepository.js';
import orderRepository from '../../repositories/orderRepository.js';
import { dispatchBlocked, isInLifeCycle } from './rules.js';
import { lifeCycleSince } from './switch.js';

/** Why this order's goods may not leave now, in words for the person trying; '' when they may. */
export async function dispatchStop(order) {
  const since = await lifeCycleSince();
  if (!isInLifeCycle(order, since)) return '';
  const [record, installer] = await Promise.all([
    orderLifeCycleRepository.findByOrder(order._id), orderInstallerRepository.findByOrder(order._id),
  ]);
  return dispatchBlocked(order, record, { fitting: !!installer && installer.status !== 'removed' });
}

/** The same for a caller that has only the id: the order is not read while the switch is off. */
export async function dispatchStopById(orderId) {
  if (!await lifeCycleSince()) return '';
  const order = await orderRepository.findById(orderId);
  return order ? dispatchStop(order) : '';
}
