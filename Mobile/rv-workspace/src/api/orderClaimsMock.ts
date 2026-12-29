/** Demo data for order claims (EXPO_PUBLIC_WS_MOCK=1): made-up, in memory, nothing is sent. */
import type { ClaimOrder, OrderClaim } from '../lib/orderClaims';
import { mockMe } from './mock';
import type { OrderClaimsApi } from './orderClaims';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const ORDER: ClaimOrder = { id: 'o1', orderNumber: '#1A2B3C4D', date: ago(20), totalAmount: 40000, customer: 'Karthik Rao', city: 'Kochi, Kerala', items: ['Roof rack'], block: null };
const blank = { customerEmail: '', orderRef: '', note: '', reason: '', decidedByName: '', order: null, points: null, movedTo: null };

export function createMockOrderClaimsApi(): OrderClaimsApi {
  const me = mockMe();
  const seller = me.staff?.team === 'sales';
  let claims: OrderClaim[] = [
    { ...blank, id: 'c3', status: 'waiting', submittedBy: { id: 'u1', name: 'Rahul (GTM)' }, customerName: 'Karthik Rao', customerPhone: '9876500000', note: 'He called to check the fitting.', createdAt: ago(2), order: ORDER },
    { ...blank, id: 'c2', status: 'approved', submittedBy: { id: 'u1', name: 'Rahul (GTM)' }, customerName: 'Meera S', customerPhone: '', createdAt: ago(50), order: { ...ORDER, id: 'o2', orderNumber: '#99AA88BB' }, points: 864.41, decidedByName: 'Demo Head' },
    { ...blank, id: 'c1', status: 'rejected', submittedBy: { id: 'u1', name: 'Rahul (GTM)' }, customerName: '', customerPhone: '', orderRef: '5521', createdAt: ago(90), reason: 'This was a WhatsApp order from another person.', decidedByName: 'Demo Head' },
  ];
  const change = (id: string, patch: Partial<OrderClaim>) => {
    claims = claims.map((c) => (c.id === id ? { ...c, ...patch } : c));
    return claims.find((c) => c.id === id)!;
  };
  return {
    async policy() { await wait(); return { canSubmit: seller, canDecide: !seller }; },
    async list({ status }) {
      await wait();
      return { claims: claims.filter((c) => status === 'all' || c.status === status), nextCursor: null, waitingCount: claims.filter((c) => c.status === 'waiting').length };
    },
    async match({ orderRef, phone }) { await wait(); return /1a2b|98765/i.test(orderRef + phone) ? [ORDER] : []; },
    async submit(form, claimId, orderId) {
      await wait();
      const c: OrderClaim = { ...blank, ...form, id: claimId, status: 'waiting', submittedBy: { id: 'u1', name: 'Demo Staff' }, createdAt: ago(0), order: orderId ? ORDER : null };
      claims = [c, ...claims];
      return c;
    },
    async orders(id, search) {
      await wait();
      const has = search ? /1a2b|98765/i.test(search) : !!claims.find((c) => c.id === id)?.order;
      return has ? [{ ...ORDER, phoneMatches: true, estimate: { points: 864.41, paymentChecked: true } }] : [];
    },
    async approve(id) { await wait(); return change(id, { status: 'approved', points: 864.41, order: ORDER, decidedByName: 'Demo Staff' }); },
    async reject(id, reason) { await wait(); return change(id, { status: 'rejected', reason, decidedByName: 'Demo Staff' }); },
  };
}
