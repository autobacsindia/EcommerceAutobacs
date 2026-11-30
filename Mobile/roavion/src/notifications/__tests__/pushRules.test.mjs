/**
 * App notifications: where a tap may go, and when we may ask. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeForNotification, shouldOfferPush, isExpoPushToken } from '../pushRules.ts';

const ORDER = '6650f1a2b3c4d5e6f7a8b9c0';

test('an order update opens that order', () => {
  assert.equal(routeForNotification({ type: 'order', orderId: ORDER, url: `/order/${ORDER}` }), `/order/${ORDER}`);
  assert.equal(routeForNotification({ type: 'order', orderId: ORDER }), `/order/${ORDER}`);
});

test('a back-in-stock alert opens the product', () => {
  assert.equal(routeForNotification({ type: 'product', slug: 'seat-cover-black', url: '/product/seat-cover-black' }), '/product/seat-cover-black');
  assert.equal(routeForNotification({ type: 'product', slug: 'seat-cover-black' }), '/product/seat-cover-black');
});

test('anything else opens nothing — no outside links, no other screens', () => {
  for (const data of [
    null, undefined, 'x', 42, {},
    { url: 'https://evil.example' },
    { url: '/checkout' },
    { url: '/order/not-an-id' },
    { url: `/order/${ORDER}/../../checkout` },
    { type: 'order', orderId: '../checkout' },
    { type: 'product', slug: '../../login' },
    { type: 'product', slug: 'a b' },
  ]) {
    assert.equal(routeForNotification(data), null, JSON.stringify(data));
  }
});

test('our "notify me when it ships" card shows only while the answer is open and not dismissed', () => {
  assert.equal(shouldOfferPush('undetermined', false), true);
  assert.equal(shouldOfferPush('undetermined', true), false);
  assert.equal(shouldOfferPush('granted', false), false);
  assert.equal(shouldOfferPush('denied', false), false);
  assert.equal(shouldOfferPush(null, false), false); // Expo Go / web
});

test('only real Expo push tokens are sent to the server', () => {
  assert.equal(isExpoPushToken('ExponentPushToken[abcdefghij12]'), true);
  assert.equal(isExpoPushToken('ExpoPushToken[abcdefghij12]'), true);
  assert.equal(isExpoPushToken('ExponentPushToken[]'), false);
  assert.equal(isExpoPushToken('https://fcm.googleapis.com/x'), false);
  assert.equal(isExpoPushToken(undefined), false);
});
