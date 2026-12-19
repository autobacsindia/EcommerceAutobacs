/** Delivery wording: server windows, fee mode and ₹0-delivery waivers. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  windowDays, windowDates, istDayPlus, toWindow, toPublicDeliveryFees, deliveryOfferLive,
  shippingStatement, zeroDeliveryIds, idsForRequest, MAX_DELIVERY_IDS,
} from '../delivery.ts';

test('day counts read like the website', () => {
  assert.equal(windowDays({ minDays: 7, maxDays: 10 }), '7–10 days');
  assert.equal(windowDays({ minDays: 5, maxDays: 5 }), '5 days');
});

test('dates are India days and skip Sunday', () => {
  // Fri 18 Dec 2026, 20:00 UTC = Sat 19 Dec 01:30 IST.
  const now = Date.parse('2026-12-18T20:00:00Z');
  assert.equal(istDayPlus(now, 0).toISOString().slice(0, 10), '2026-12-19');
  // +1 lands on Sunday 20 Dec → Monday 21 Dec.
  assert.equal(istDayPlus(now, 1).toISOString().slice(0, 10), '2026-12-21');
  assert.equal(windowDates({ minDays: 7, maxDays: 10 }, now), 'Sat 26 Dec – Tue 29 Dec');
});

test('a malformed window is no window', () => {
  assert.equal(toWindow(null), null);
  assert.equal(toWindow({ minDays: 0, maxDays: 3 }), null);
  assert.equal(toWindow({ minDays: 9, maxDays: 3 }), null);
  assert.deepEqual(toWindow({ minDays: 7, maxDays: 10, heavy: true }), { minDays: 7, maxDays: 10, heavy: true });
});

test('fee mode and the ₹0 offer', () => {
  assert.equal(toPublicDeliveryFees(null), null);
  const fees = toPublicDeliveryFees({ chargeAtCheckout: true, offer: { code: 'christmas', live: true, endsAt: '2026-12-26T00:00:00Z' } });
  assert.equal(deliveryOfferLive(fees, Date.parse('2026-12-19T00:00:00Z')), true);
  assert.equal(deliveryOfferLive(fees, Date.parse('2026-12-26T00:00:00Z')), false);
  // Fees off: there is nothing to waive, so no offer line.
  assert.equal(deliveryOfferLive({ ...fees, chargeAtCheckout: false }), false);
  assert.equal(shippingStatement(true), 'Delivery fees shown at checkout');
  assert.equal(shippingStatement(false), 'No delivery fee');
});

test('waivers only count while the server says the offer is live', () => {
  assert.equal(zeroDeliveryIds({ live: false, products: { a: { total: 10 } } }).size, 0);
  assert.deepEqual([...zeroDeliveryIds({ live: true, products: { a: { total: 10 }, b: null } })], ['a']);
  assert.equal(zeroDeliveryIds(undefined).size, 0);
});

test('one request per list, capped', () => {
  const many = Array.from({ length: 80 }, (_, i) => `id${i}`);
  assert.equal(idsForRequest([...many, 'id1', '']).length, MAX_DELIVERY_IDS);
  assert.deepEqual(idsForRequest(['a', 'a', '', 'b']), ['a', 'b']);
});
