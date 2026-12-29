/**
 * Checkout summary: the app shows the SERVER's numbers and only sends intent.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { couponRefusal, referralNote, toCheckoutQuote, summaryRows, pointsToRequest, normaliseCoupon, quoteBody, isDeliveryPin } from '../summary.ts';

const RAW = {
  subtotal: 1180, subtotalBeforeTax: 1000, couponDiscount: 100, karmaDiscount: 50, karmaPointsUsed: 50,
  maxRedeemablePoints: 80, tax: 153, shippingCost: 120, totalAmount: 1123,
  appliedCoupon: { code: 'SAVE100', type: 'fixed', value: 100 }, couponError: null,
  deliveryFees: { needsPin: false, total: 120 }, savings: { deliveryFees: 0 },
};

test('maps the server quote without inventing numbers', () => {
  const q = toCheckoutQuote(RAW);
  assert.equal(q.totalAmount, 1123);
  assert.equal(q.appliedCoupon, 'SAVE100');
  assert.equal(q.maxRedeemablePoints, 80);
  assert.equal(q.offersAllowed, true);
});

test('an empty or broken quote reads as zeros, never NaN', () => {
  for (const raw of [null, undefined, {}, { totalAmount: 'abc', tax: NaN }]) {
    const q = toCheckoutQuote(raw);
    assert.equal(q.totalAmount, 0);
    assert.equal(q.tax, 0);
    assert.equal(q.appliedCoupon, null);
    assert.equal(q.couponError, null);
  }
});

test('rows: coupon and points only when the SERVER took money off', () => {
  const keys = (raw) => summaryRows(toCheckoutQuote(raw)).map((r) => r.key);
  assert.deepEqual(keys(RAW), ['items', 'coupon', 'karma', 'gst', 'delivery']);
  assert.deepEqual(keys({ ...RAW, couponDiscount: 0, karmaDiscount: 0 }), ['items', 'gst', 'delivery']);
});

test('rows: discounts are negative amounts', () => {
  const rows = summaryRows(toCheckoutQuote(RAW));
  assert.equal(rows.find((r) => r.key === 'coupon').amount, -100);
  assert.equal(rows.find((r) => r.key === 'karma').amount, -50);
});

test('delivery row: needs PIN, charged, free, free by offer', () => {
  const row = (raw) => summaryRows(toCheckoutQuote(raw)).find((r) => r.key === 'delivery');
  assert.equal(row({ ...RAW, deliveryFees: { needsPin: true }, shippingCost: 0 }).note, 'Enter your PIN code');
  assert.equal(row(RAW).amount, 120);
  assert.equal(row({ ...RAW, shippingCost: 0, deliveryFees: null }).note, 'Free');
  assert.equal(row({ ...RAW, shippingCost: 0, savings: { deliveryFees: 120 } }).note, 'Free (offer)');
});

test('a B2B quote says offers are not allowed', () => {
  assert.equal(toCheckoutQuote({ offersAllowed: false }).offersAllowed, false);
});

test('points: off → 0; on → the server maximum, whole and never negative', () => {
  assert.equal(pointsToRequest(false, 80), 0);
  assert.equal(pointsToRequest(true, 80), 80);
  assert.equal(pointsToRequest(true, 80.9), 80);
  assert.equal(pointsToRequest(true, -5), 0);
  assert.equal(pointsToRequest(true, NaN), 0);
});

test('coupon is trimmed and upper-cased like the server does', () => {
  assert.equal(normaliseCoupon('  save100 '), 'SAVE100');
  assert.equal(normaliseCoupon('   '), '');
});

test('PIN: six digits, not starting with 0', () => {
  assert.equal(isDeliveryPin('682001'), true);
  assert.equal(isDeliveryPin(' 682001 '), true);
  assert.equal(isDeliveryPin('068200'), false);
  assert.equal(isDeliveryPin('68200'), false);
  assert.equal(isDeliveryPin('68200a'), false);
});

test('quote body never carries a price, only items, coupon, points and PIN', () => {
  const body = quoteBody({
    items: [{ productId: 'p1', variantId: null, quantity: 2 }, { productId: 'p2', variantId: 'v1', quantity: 1 }],
    couponCode: 'SAVE100', redeemKarmaPoints: 50.7, pin: '682001',
  });
  assert.deepEqual(body, {
    items: [{ product: 'p1', quantity: 2 }, { product: 'p2', quantity: 1, variantId: 'v1' }],
    couponCode: 'SAVE100', redeemKarmaPoints: 50, deliveryPin: '682001',
  });
  const bare = quoteBody({ items: [], couponCode: null, redeemKarmaPoints: 0, pin: '12' });
  assert.deepEqual(bare, { items: [], redeemKarmaPoints: 0 });
});

test('money text keeps paise only when there are any, and marks discounts', async () => {
  const { rupeesExact } = await import('../summary.ts');
  assert.equal(rupeesExact(1123), '₹1,123');
  assert.equal(rupeesExact(1123.5), '₹1,123.50');
  assert.equal(rupeesExact(-100), '− ₹100');
  assert.equal(rupeesExact(NaN), '₹0');
});

test('a refused coupon says why; a referral code with no discount never stops the order', () => {
  const refused = toCheckoutQuote({ ...RAW, couponError: 'Minimum order ₹5,000', couponErrorCode: 'min_order' });
  assert.equal(couponRefusal(refused), 'Minimum order ₹5,000');
  assert.equal(referralNote(refused, 'SAVE100'), null);

  const soft = toCheckoutQuote({ ...RAW, couponError: 'Already used once', couponErrorCode: 'affiliate_no_discount' });
  assert.equal(couponRefusal(soft), null);
  assert.equal(referralNote(soft, 'RAVI10'), 'Already used once — no discount on this order, but RAVI10 still credits whoever referred you.');
  assert.equal(referralNote(soft, null), null);

  for (const q of [null, undefined, toCheckoutQuote(RAW)]) {
    assert.equal(couponRefusal(q), null);
    assert.equal(referralNote(q, 'X'), null);
  }
  // An older server sends no code: the message is still a refusal.
  assert.equal(couponRefusal(toCheckoutQuote({ couponError: 'Expired' })), 'Expired');
});
