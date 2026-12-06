/**
 * In-app notification list rules. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  routeForInboxItem, badgeLabel, flattenPages, unreadFromPages, applyRead, relativeTime, dayBucket,
} from '../inboxRules.ts';

const ORDER = '6650f1a2b3c4d5e6f7a8b9c0';
const row = (id, over = {}) => ({
  id, type: 'order', title: 't', body: 'b', url: `/order/${ORDER}`, orderId: ORDER, slug: null, read: false,
  createdAt: '2026-12-04T10:00:00.000Z', ...over,
});

test('a row opens the order or product it is about, nothing else', () => {
  assert.equal(routeForInboxItem(row('a')), `/order/${ORDER}`);
  assert.equal(routeForInboxItem({ type: 'product', url: '/product/seat-cover', orderId: null, slug: 'seat-cover' }), '/product/seat-cover');
  assert.equal(routeForInboxItem({ type: 'order', url: 'https://evil.example', orderId: 'x', slug: null }), null);
  assert.equal(routeForInboxItem({ type: 'order', url: '/checkout', orderId: null, slug: null }), null);
});

test('badge label', () => {
  assert.equal(badgeLabel(0), '');
  assert.equal(badgeLabel(-1), '');
  assert.equal(badgeLabel(Number.NaN), '');
  assert.equal(badgeLabel(7), '7');
  assert.equal(badgeLabel(99), '99');
  assert.equal(badgeLabel(100), '99+');
});

test('pages flatten in order with no duplicate rows', () => {
  const pages = [
    { items: [row('3'), row('2')], nextCursor: '2', unread: 3 },
    { items: [row('2'), row('1')], nextCursor: null, unread: 3 },
  ];
  assert.deepEqual(flattenPages(pages).map((r) => r.id), ['3', '2', '1']);
  assert.deepEqual(flattenPages(undefined), []);
  assert.equal(unreadFromPages(pages), 3);
  assert.equal(unreadFromPages(undefined), 0);
});

test('applyRead marks only the given rows, sets the server count on the first page', () => {
  const pages = [{ items: [row('a'), row('b')], nextCursor: null, unread: 2 }];
  const one = applyRead(pages, ['a'], 1);
  assert.deepEqual(one[0].items.map((r) => r.read), [true, false]);
  assert.equal(one[0].unread, 1);
  assert.equal(pages[0].items[0].read, false, 'input not mutated');
  const all = applyRead(pages, 'all', 0);
  assert.deepEqual(all[0].items.map((r) => r.read), [true, true]);
  assert.equal(all[0].unread, 0);
});

test('relative time and day buckets', () => {
  const now = Date.parse('2026-12-04T12:00:00.000Z');
  assert.equal(relativeTime('2026-12-04T11:59:40.000Z', now), 'Just now');
  assert.equal(relativeTime('2026-12-04T11:55:00.000Z', now), '5 min ago');
  assert.equal(relativeTime('2026-12-04T09:00:00.000Z', now), '3 h ago');
  assert.equal(relativeTime('2026-12-03T06:00:00.000Z', now), 'Yesterday');
  assert.equal(relativeTime('nonsense', now), '');
  assert.equal(relativeTime('2026-12-05T12:00:00.000Z', now), 'Just now', 'clock skew never shows negative');
  assert.equal(dayBucket(new Date(now).toISOString(), now), 'Today');
  assert.equal(dayBucket(new Date(now - 30 * 86_400_000).toISOString(), now), 'Earlier');
  assert.equal(dayBucket('nonsense', now), 'Earlier');
});
