import { canRefillCartFromOrder, isUnpaidCheckoutExpired, refillLines, type RefillableOrder } from './unpaidOrderRefill';

const items: RefillableOrder['items'] = [
  { product: { _id: 'p1' }, quantity: 2, variantId: 'v1' },
  { product: { _id: 'p2' }, quantity: 1 },
  { product: { _id: 'svc' }, quantity: 1, custom: true }, // staff-added fitting: never re-added
  { product: null, quantity: 1 }, // product deleted since
];
const order = (o: Partial<RefillableOrder>): RefillableOrder => ({ status: 'awaiting_payment', paymentStatus: 'pending', items, ...o });

describe('unpaid order refill', () => {
  it('re-adds every real product line at its own quantity and exact model', () => {
    expect(refillLines(order({}))).toEqual([
      { productId: 'p1', quantity: 2, variantId: 'v1' },
      { productId: 'p2', quantity: 1, variantId: null },
    ]);
  });

  it('is offered once the checkout expired (holds released) — and Retry Payment is not', () => {
    const o = order({ holdsReleasedAt: '2026-12-12T10:00:00Z' });
    expect(isUnpaidCheckoutExpired(o)).toBe(true);
    expect(canRefillCartFromOrder(o)).toBe(true);
  });

  it('is offered for a cancelled unpaid order', () => {
    expect(canRefillCartFromOrder(order({ status: 'cancelled' }))).toBe(true);
  });

  it('is NOT offered while the order can still be paid (Retry Payment is the way)', () => {
    expect(canRefillCartFromOrder(order({}))).toBe(false);
    expect(canRefillCartFromOrder(order({ paymentStatus: 'failed' }))).toBe(false);
    // An expired Razorpay link is re-issued by Retry Payment.
    expect(canRefillCartFromOrder(order({ paymentStatus: 'expired' }))).toBe(false);
  });

  it('is never offered on a paid or refunded order', () => {
    expect(canRefillCartFromOrder(order({ status: 'cancelled', paymentStatus: 'paid' }))).toBe(false);
    expect(canRefillCartFromOrder(order({ status: 'cancelled', paymentStatus: 'refunded', holdsReleasedAt: 'x' }))).toBe(false);
    expect(isUnpaidCheckoutExpired(order({ paymentStatus: 'paid', holdsReleasedAt: 'x' }))).toBe(false);
  });

  it('is not offered when nothing could be re-added', () => {
    expect(canRefillCartFromOrder(order({ status: 'cancelled', items: [{ product: null, quantity: 1 }] }))).toBe(false);
  });
});
