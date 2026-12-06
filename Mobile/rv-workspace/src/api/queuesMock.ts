/**
 * Demo data for the team queues (EXPO_PUBLIC_WS_MOCK=1): made-up orders,
 * returns, extra charges, suppliers and errors, in memory. Nothing is sent
 * anywhere. Amounts are fixed demo figures, never worked out here.
 */
import type { QueuesApi } from './queues';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

export function createMockQueuesApi(): QueuesApi {
  return {
    async work(queue) {
      await wait();
      // Accounts' Refunds: the demo order with an item waiting for approval and a refund to retry.
      if (queue === 'refunds') {
        return {
          nextCursor: null,
          orders: [{ id: 'o5', orderNumber: 'AB-24098', customer: { name: 'Nisha Thomas' }, totalAmount: 9300, createdAt: ago(60), enteredAt: ago(22), soldBy: 'Website', city: 'Kottayam', lines: [{ name: 'Roof rail set', quantity: 1 }], summary: 'Refund approval' }],
        };
      }
      return {
        nextCursor: null,
        orders: [
          { id: 'o1', orderNumber: 'AB-10431', customer: { name: 'Sanjay M' }, totalAmount: 18900, createdAt: ago(6), enteredAt: ago(6), soldBy: 'Website', city: 'Chennai', lines: [{ name: 'Rear bumper guard', quantity: 1 }], summary: 'Stock check' },
          { id: 'o2', orderNumber: 'AB-10402', customer: { name: 'Anil P' }, totalAmount: 64200, createdAt: ago(70), enteredAt: ago(70), soldBy: 'Rahul (GTM)', city: 'Pune', lines: [{ name: 'Roof rack', quantity: 1 }], summary: 'Shipped', eta: { overdue: 1, dueToday: 0, missing: 0, earliest: null, noReason: 1 } },
        ],
      };
    },
    async lineAction() { await wait(); },
    async returns(queue) {
      await wait();
      // Accounts' "Returned items": the two demo returns the refund screen opens (api/moneyMock.ts).
      if (queue === 'refund') {
        return {
          nextCursor: null, summary: { count: 2 },
          returns: [
            { id: 'rr1', ref: 'RT-0091', orderId: 'o2', orderNumber: 'AB-10377', customer: 'Meera S', items: [{ name: 'Seat cover set', quantity: 1, reasonLabel: 'Wrong fit' }], status: 'received', stage: 'Refund due', refund: { status: 'pending', amount: 4050 }, createdAt: ago(50), ageDays: 2 },
            { id: 'rr2', ref: 'RT-0094', orderId: 'o2', orderNumber: 'AB-10391', customer: 'Shree Motors', items: [{ name: 'Bull bar', quantity: 1, reasonLabel: 'Damaged on arrival' }], status: 'received', stage: 'Refund due', refund: { status: 'pending', amount: 19100 }, createdAt: ago(80), ageDays: 3 },
          ],
        };
      }
      return { nextCursor: null, returns: [{ id: 'r1', ref: 'RT-0091', orderNumber: 'AB-10377', customer: 'Meera S', items: [{ name: 'Seat cover set', quantity: 1, reasonLabel: 'Wrong fit' }], status: 'pickup_scheduled', createdAt: ago(30), ageDays: 1, refund: { status: 'pending', amount: 8400 } }] };
    },
    async extras() {
      await wait();
      return { nextCursor: null, extras: [{ id: 'x1', orderNumber: 'AB-10418', customer: { name: 'Karthik Rao', city: 'Mysuru' }, salesPerson: 'Rahul (GTM)', amount: 2500, reason: 'Fitting at partner garage', status: 'awaiting_accounts', statusLabel: 'Waiting for accounts', requestedAt: ago(4), can: { decide: true } }] };
    },
    async decideExtra() { await wait(); },
    async payLater() {
      await wait();
      return { nextCursor: null, summary: { owed: 120000, count: 1, overdue: 0 }, orders: [{ id: 'o9', orderNumber: 'AB-10360', amount: 120000, customer: { name: 'Shree Motors', city: 'Hubli' }, salesPerson: 'Priya (Head)', payLater: { label: 'Due in 15 days', dueAt: ago(-24 * 9), overdueDays: 0 } }] };
    },
    async suppliers() {
      await wait();
      return { nextAfter: null, suppliers: [{ id: 's1', name: 'Om Auto Parts', contactPerson: 'Mr. Shah', phone: '+91 98200 00000', active: true, payment: { method: 'bank', accountMasked: 'XXXX4471', bankName: 'HDFC' } }] };
    },
    async enquiries() {
      await wait();
      return { nextAfter: null, enquiries: [{ id: 'e1', ref: 'EQ-0042', status: 'sent', createdAt: ago(20), createdByName: 'Demo Staff', neededBy: null, items: [{ name: 'Fender flares, Thar 2023', qty: 2, unit: 'pcs' }], itemCount: 1, supplierCount: 3, sentCount: 3, repliedCount: 1 }] };
    },
    async siteErrors() {
      await wait();
      return { nextCursor: null, canResolve: true, errors: [{ _id: 'c1', feature: 'checkout', step: 'pay', message: 'Payment window closed before load', count: 4, firstSeenAt: ago(50), lastSeenAt: ago(2), status: 'open' }] };
    },
    async setSiteError() { await wait(); },
  };
}
