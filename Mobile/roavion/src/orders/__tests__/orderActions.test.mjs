/** Order screen buttons: pay now, refill cart, delete, review a line, confirm polling. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  awaitingConfirmation, canDeleteOrder, canPayNow, canRefillCart, canReviewLine, isUnpaidCheckoutExpired, keepConfirming,
  lineFulfilment, refillLines, refillResultText, safePayUrl, CONFIRM_WINDOW_MS,
} from '../orderActions.ts';

const line = (o = {}) => ({ productId: 'p1', variantId: null, quantity: 1, custom: false, itemId: 'i1', ...o });
const order = (o = {}) => ({
  status: 'awaiting_payment', paymentStatus: 'pending', holdsReleasedAt: null, payment: null,
  items: [line()], shipments: [], cancellations: [], ...o,
});

test('pay now: unpaid, open orders only (same as the website Retry Payment)', () => {
  assert.equal(canPayNow(order()), true);
  assert.equal(canPayNow(order({ payment: { method: 'razorpay', status: 'failed' } })), true);
  assert.equal(canPayNow(order({ payment: { method: 'razorpay', status: 'pending' } })), true);
  assert.equal(canPayNow(order({ payment: { method: 'razorpay', status: 'completed' } })), false);
  assert.equal(canPayNow(order({ payment: { method: 'cod', status: 'pending' } })), false);
  assert.equal(canPayNow(order({ paymentStatus: 'paid' })), false, 'never offer to pay a paid order');
  assert.equal(canPayNow(order({ holdsReleasedAt: '2026-12-19T10:00:00Z' })), false, 'expired checkout');
  assert.equal(canPayNow(order({ status: 'processing' })), false);
  for (const s of ['shipped', 'delivered', 'cancelled', 'returned']) assert.equal(canPayNow(order({ status: s })), false, s);
});

test('expired checkout = never paid and holds released', () => {
  assert.equal(isUnpaidCheckoutExpired(order({ holdsReleasedAt: 'x' })), true);
  assert.equal(isUnpaidCheckoutExpired(order({ holdsReleasedAt: 'x', paymentStatus: 'paid' })), false);
  assert.equal(isUnpaidCheckoutExpired(order()), false);
});

test('refill cart: only a never-paid order that can no longer be paid; service lines and removed products skipped', () => {
  const items = [line(), line({ productId: null, itemId: 'i2' }), line({ custom: true, itemId: 'i3' }), line({ productId: 'p4', variantId: 'v4', quantity: 2, itemId: 'i4' })];
  assert.deepEqual(refillLines({ items }), [
    { productId: 'p1', quantity: 1, variantId: null },
    { productId: 'p4', quantity: 2, variantId: 'v4' },
  ]);
  assert.equal(canRefillCart(order({ holdsReleasedAt: 'x' })), true);
  assert.equal(canRefillCart(order({ status: 'cancelled' })), true);
  assert.equal(canRefillCart(order()), false, 'still payable: pay now instead, never both');
  assert.equal(canRefillCart(order({ paymentStatus: 'failed' })), false, 'failed payment can still be retried');
  assert.equal(canRefillCart(order({ status: 'cancelled', paymentStatus: 'paid' })), false);
  assert.equal(canRefillCart(order({ status: 'cancelled', items: [line({ productId: null })] })), false);
});

test('refill result wording', () => {
  assert.equal(refillResultText(0, 2).tone, 'error');
  assert.deepEqual(refillResultText(2, 1), { message: '2 item(s) added. 1 couldn’t be added — they may be out of stock.', tone: 'info' });
  assert.equal(refillResultText(3, 0).message, 'Items are back in your cart');
});

test('delete: cancelled orders only, as on the website', () => {
  assert.equal(canDeleteOrder('cancelled'), true);
  assert.equal(canDeleteOrder('CANCELLED'), true);
  for (const s of ['awaiting_payment', 'processing', 'delivered', '', undefined]) assert.equal(canDeleteOrder(s), false, String(s));
});

test('review: per line, once THAT line is delivered', () => {
  // Older order with no parcels: order status decides.
  assert.equal(canReviewLine(order({ status: 'delivered' }), line()), true);
  assert.equal(canReviewLine(order({ status: 'returned' }), line()), true);
  assert.equal(canReviewLine(order({ status: 'shipped' }), line()), false);
  assert.equal(canReviewLine(order({ status: 'delivered' }), line({ productId: null })), false);
  assert.equal(canReviewLine(order({ status: 'delivered' }), line({ custom: true })), false);
  // Split order still "shipped": the delivered line is reviewable, the other is not.
  const split = order({
    status: 'shipped',
    items: [line(), line({ productId: 'p2', itemId: 'i2' })],
    shipments: [
      { status: 'delivered', lines: [{ itemId: 'i1', quantity: 1 }] },
      { status: 'shipped', lines: [{ itemId: 'i2', quantity: 1 }] },
    ],
  });
  assert.equal(canReviewLine(split, split.items[0]), true);
  assert.equal(canReviewLine(split, split.items[1]), false);
});

test('line fulfilment: least advanced parcel wins; owed units keep it pending; cancelled units do not count', () => {
  const o = (shipments, cancellations = []) => ({ shipments, cancellations });
  assert.equal(lineFulfilment(o([]), 'i1', 1), null);
  assert.equal(lineFulfilment(o([{ status: 'lost', lines: [{ itemId: 'i1', quantity: 1 }] }]), 'i1', 1), 'pending');
  assert.equal(lineFulfilment(o([{ status: 'delivered', lines: [{ itemId: 'i1', quantity: 1 }] }]), 'i1', 2), 'pending');
  assert.equal(lineFulfilment(o([{ status: 'delivered', lines: [{ itemId: 'i1', quantity: 1 }] }], [{ lines: [{ itemId: 'i1', quantity: 1 }] }]), 'i1', 2), 'delivered');
  assert.equal(lineFulfilment(o([
    { status: 'delivered', lines: [{ itemId: 'i1', quantity: 1 }] },
    { status: 'packed', lines: [{ itemId: 'i1', quantity: 1 }] },
  ]), 'i1', 2), 'packed');
});

test('after paying: watch the order until the server shows it paid, never past the window', () => {
  const t0 = 1_000_000;
  assert.equal(awaitingConfirmation(order()), true);
  assert.equal(awaitingConfirmation(order({ status: 'processing' })), false);
  assert.equal(awaitingConfirmation(order({ paymentStatus: 'paid' })), false);
  assert.equal(keepConfirming(order(), null, t0), false);
  assert.equal(keepConfirming(order(), t0, t0 + 4000), true);
  assert.equal(keepConfirming(order(), t0, t0 + CONFIRM_WINDOW_MS + 1), false);
  assert.equal(keepConfirming(order({ status: 'processing', paymentStatus: 'paid' }), t0, t0 + 4000), false);
});

test('extra charge pay link: https only', () => {
  assert.equal(safePayUrl('https://rzp.io/l/abc'), 'https://rzp.io/l/abc');
  for (const u of ['http://rzp.io/l/abc', 'javascript:alert(1)', 'upi://pay', '', null, undefined, 'not a url']) assert.equal(safePayUrl(u), null, String(u));
});
