/**
 * Paying again after a cancelled/failed payment must reuse the same order,
 * never create a second one — unless the cart or address changed. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  afterCheck, attemptKeyFor, checkoutFingerprint, classifyCreatePaymentError, keyAfterRefusal, markPaid, nextPayAction, recallPending,
  rememberPending, reusableOrderId,
} from '../pendingOrder.ts';

const ADDR = { fullName: 'Asha K', phone: '9876543210', city: 'Kochi', postalCode: '682001' };
const ITEMS = [
  { productId: 'p1', variantId: null, quantity: 1 },
  { productId: 'p2', variantId: 'v9', quantity: 2 },
];

test('same cart and address → same fingerprint, regardless of line order or stray spaces/case', () => {
  const a = checkoutFingerprint(ITEMS, ADDR);
  const b = checkoutFingerprint([...ITEMS].reverse(), { ...ADDR, city: ' kochi ' });
  assert.equal(a, b);
});

test('any change to quantity, variant, item or address → new fingerprint', () => {
  const base = checkoutFingerprint(ITEMS, ADDR);
  assert.notEqual(base, checkoutFingerprint([{ ...ITEMS[0], quantity: 2 }, ITEMS[1]], ADDR));
  assert.notEqual(base, checkoutFingerprint([ITEMS[0], { ...ITEMS[1], variantId: 'v8' }], ADDR));
  assert.notEqual(base, checkoutFingerprint([ITEMS[0]], ADDR));
  assert.notEqual(base, checkoutFingerprint(ITEMS, { ...ADDR, postalCode: '682002' }));
});

test('retry with nothing changed reuses the pending order', () => {
  const fp = checkoutFingerprint(ITEMS, ADDR);
  assert.equal(reusableOrderId({ orderId: 'o1', fingerprint: fp }, fp), 'o1');
});

test('no pending order, or a changed cart → create a new order', () => {
  const fp = checkoutFingerprint(ITEMS, ADDR);
  assert.equal(reusableOrderId(null, fp), null);
  assert.equal(reusableOrderId({ orderId: 'o1', fingerprint: 'other' }, fp), null);
});

test('server refusals: already paid vs expired vs anything else', () => {
  assert.equal(classifyCreatePaymentError({ status: 409, code: 'ORDER_ALREADY_PAID' }), 'already-paid');
  assert.equal(classifyCreatePaymentError({ status: 409, code: 'PAYMENT_CONFIRMING' }), 'confirming');
  assert.equal(classifyCreatePaymentError({ status: 409 }), 'expired');
  assert.equal(classifyCreatePaymentError({ status: 404 }), 'other');
  assert.equal(classifyCreatePaymentError({ status: 0 }), 'other');
  assert.equal(classifyCreatePaymentError(null), 'other');
});

test('a coupon or points change → new fingerprint, so a stale-priced order is never paid', () => {
  const base = checkoutFingerprint(ITEMS, ADDR);
  assert.equal(base, checkoutFingerprint(ITEMS, ADDR, {}));
  assert.equal(base, checkoutFingerprint(ITEMS, ADDR, { couponCode: null, redeemKarmaPoints: 0 }));
  const withCoupon = checkoutFingerprint(ITEMS, ADDR, { couponCode: 'save100' });
  assert.notEqual(base, withCoupon);
  assert.equal(withCoupon, checkoutFingerprint(ITEMS, ADDR, { couponCode: ' SAVE100 ' }));
  assert.notEqual(withCoupon, checkoutFingerprint(ITEMS, ADDR, { couponCode: 'OTHER' }));
  assert.notEqual(base, checkoutFingerprint(ITEMS, ADDR, { redeemKarmaPoints: 50 }));
  assert.notEqual(
    checkoutFingerprint(ITEMS, ADDR, { redeemKarmaPoints: 50 }),
    checkoutFingerprint(ITEMS, ADDR, { redeemKarmaPoints: 80 }),
  );
});

// ── Double-charge fix (2026-12-18): verify fails after a real payment ────────
const RESP = { razorpay_payment_id: 'pay_1', razorpay_order_id: 'order_rp1', razorpay_signature: 'sig' };

test('verify fails, then Pay tapped again → confirm the SAME order, no new order, no second payment', () => {
  const fp = checkoutFingerprint(ITEMS, ADDR);
  const pending = markPaid({ orderId: 'o1', fingerprint: fp }, 'o1', RESP);
  assert.deepEqual(nextPayAction(pending, fp), { kind: 'confirm', orderId: 'o1', response: RESP });
});

test('a paid-but-unconfirmed order wins even if the cart or address changed since', () => {
  const fp = checkoutFingerprint(ITEMS, ADDR);
  const pending = markPaid({ orderId: 'o1', fingerprint: fp }, 'o1', RESP);
  const changed = checkoutFingerprint([{ productId: 'p3', quantity: 1 }], ADDR);
  assert.equal(nextPayAction(pending, changed).kind, 'confirm');
});

test('markPaid keeps the order id even when nothing was pending (payment for another order id)', () => {
  const pending = markPaid(null, 'o7', RESP);
  assert.equal(pending.orderId, 'o7');
  assert.deepEqual(pending.paidResponse, RESP);
});

test('unpaid pending order: reuse when unchanged, check it when changed, create when none', () => {
  const fp = checkoutFingerprint(ITEMS, ADDR);
  assert.deepEqual(nextPayAction({ orderId: 'o1', fingerprint: fp }, fp), { kind: 'reuse', orderId: 'o1' });
  assert.deepEqual(nextPayAction({ orderId: 'o1', fingerprint: fp }, fp + 'x'), { kind: 'check', orderId: 'o1' });
  assert.deepEqual(nextPayAction(null, fp), { kind: 'create' });
});

// ── Idempotency-Key per checkout attempt (2026-12-18) ───────────────────────
test('same cart+address keeps its key across retries; a change gets a new key', () => {
  let n = 0;
  const make = () => `key-${++n}-0000000000000000`;
  const a = attemptKeyFor(null, 'fp1', make);
  const retry = attemptKeyFor(a, 'fp1', make);
  assert.equal(retry.key, a.key);
  const changed = attemptKeyFor(retry, 'fp2', make);
  assert.notEqual(changed.key, a.key);
  assert.equal(changed.fingerprint, 'fp2');
});

test('an expired order gives up its key, so trying again makes a new order; no other refusal does', () => {
  let n = 0;
  const make = () => `key-${++n}`;
  const first = attemptKeyFor(null, 'fp1', make);
  const after = (err) => attemptKeyFor(keyAfterRefusal(first, classifyCreatePaymentError(err)), 'fp1', make).key;
  assert.notEqual(after({ status: 409 }), first.key);
  assert.notEqual(after({ status: 409, code: 'ORDER_CANCELLED' }), first.key);
  // Paid, being confirmed, or no answer: a new order here could charge twice.
  assert.equal(after({ status: 409, code: 'ORDER_ALREADY_PAID' }), first.key);
  assert.equal(after({ status: 409, code: 'PAYMENT_CONFIRMING' }), first.key);
  assert.equal(after({ status: 500 }), first.key);
  assert.equal(after(null), first.key);
});

// ── Payment page closed after paying, then the cart changed (2026-12-21) ─────
test('a new order is created only when the earlier one certainly took no money', () => {
  assert.equal(afterCheck(null), 'create');
  assert.equal(afterCheck({ status: 409 }), 'create'); // expired
  assert.equal(afterCheck({ status: 409, code: 'ORDER_CANCELLED' }), 'create');
  assert.equal(afterCheck({ status: 404 }), 'create');
  assert.equal(afterCheck({ status: 409, code: 'ORDER_ALREADY_PAID' }), 'already-paid');
  assert.equal(afterCheck({ status: 409, code: 'PAYMENT_CONFIRMING' }), 'stop');
  for (const status of [0, 401, 429, 500, 503]) assert.equal(afterCheck({ status }), 'stop');
});

test('the earlier order survives closing checkout, for the same customer only', () => {
  rememberPending('c1', { orderId: 'o1', fingerprint: 'fp', paidResponse: RESP });
  assert.deepEqual(recallPending('c1'), { orderId: 'o1', fingerprint: 'fp' });
  assert.equal(recallPending('c2'), null);
  rememberPending('c1', null);
  assert.equal(recallPending('c1'), null);
});
