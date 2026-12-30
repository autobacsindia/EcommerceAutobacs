/**
 * Karma history rules. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { karmaTypeLabel, karmaValue, signedPoints, toKarmaHistoryPage } from '../karmaRules.ts';

test('history page reads entries and knows when more exist', () => {
  const res = {
    entries: [
      { _id: 'e1', type: 'earn', points: 120, balanceAfter: 120, description: 'Order AB-1', createdAt: '2026-12-01T10:00:00Z' },
      { _id: 'e2', type: 'redeem', points: -40, balanceAfter: 80, createdAt: '2026-12-02T10:00:00Z' },
      { type: 'earn', points: 5 },
    ],
    page: 1,
    pages: 2,
  };
  const p = toKarmaHistoryPage(res, 1);
  assert.equal(p.entries.length, 2);
  assert.equal(p.hasNext, true);
  assert.equal(p.entries[1].points, -40);
  assert.equal(toKarmaHistoryPage({ ...res, pages: 1 }, 1).hasNext, false);
  assert.equal(toKarmaHistoryPage({ entries: [], pages: 5 }, 2).hasNext, false);
  assert.deepEqual(toKarmaHistoryPage(null, 1).entries, []);
});

test('labels and signs', () => {
  assert.equal(karmaTypeLabel('earn'), 'Earned');
  assert.equal(karmaTypeLabel('expire'), 'Expired');
  assert.equal(karmaTypeLabel('mystery'), 'Updated');
  assert.equal(signedPoints(12), '+12 pts');
  assert.equal(signedPoints(-3), '−3 pts');
  assert.equal(signedPoints(0), '0 pts');
  // Written like rupees, not as one long run of digits.
  assert.equal(signedPoints(128450), '+1,28,450 pts');
  assert.equal(signedPoints(-1250), '−1,250 pts');
});

test('karmaValue is display only and never negative', () => {
  assert.equal(karmaValue(250, 0.5), 125);
  assert.equal(karmaValue(-5, 1), 0);
  assert.equal(karmaValue(10, 0), 0);
  assert.equal(karmaValue(NaN, 1), 0);
});
