import { orderAttemptFingerprint, orderAttemptKeyFor, randomKey } from './orderAttemptKey';

const items = [
  { productId: 'p1', quantity: 2 },
  { productId: 'p2', variantId: 'v9', quantity: 1 },
];
const address = { fullName: 'A B', postalCode: '682001', phone: '9999999999' };

describe('order attempt key (one order per checkout attempt)', () => {
  it('the same cart, address and pricing keep the same key (a retry replays the first order)', () => {
    const f = orderAttemptFingerprint(items, address, { couponCode: 'save10' });
    const first = orderAttemptKeyFor(null, f, () => 'key-aaaaaaaaaaaaaaaa');
    const again = orderAttemptKeyFor(first, orderAttemptFingerprint([...items].reverse(), { ...address, fullName: ' a b ' }, { couponCode: 'SAVE10' }), () => 'key-bbbbbbbbbbbbbbbb');
    expect(again.key).toBe('key-aaaaaaaaaaaaaaaa');
  });

  it.each([
    ['quantity', orderAttemptFingerprint([{ productId: 'p1', quantity: 3 }, items[1]], address)],
    ['address', orderAttemptFingerprint(items, { ...address, postalCode: '682002' })],
    ['coupon', orderAttemptFingerprint(items, address, { couponCode: 'X' })],
    ['points', orderAttemptFingerprint(items, address, { redeemKarmaPoints: 50 })],
  ])('a changed %s gets a fresh key (never answered with the old order)', (_label, changed) => {
    const first = orderAttemptKeyFor(null, orderAttemptFingerprint(items, address), () => 'key-aaaaaaaaaaaaaaaa');
    expect(orderAttemptKeyFor(first, changed, () => 'key-bbbbbbbbbbbbbbbb').key).toBe('key-bbbbbbbbbbbbbbbb');
  });

  it('random keys have the shape the server accepts', () => {
    expect(randomKey()).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  });
});
