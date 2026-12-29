/** Affiliate ledger rows and when a payout can be asked for. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commissionStatus, payoutState, toAffiliateView, toCommission } from '../affiliateRules.ts';

test('ledger rows parse defensively; a refund stays negative', () => {
  const c = toCommission({ _id: '1', createdAt: '2026-12-01', order: { totalAmount: 5000 }, amountPaise: -2500, status: 'approved' });
  assert.deepEqual([c.orderTotal, c.amountPaise, c.maturesAt], [5000, -2500, null]);
  assert.equal(toCommission({ _id: '2', order: null }).orderTotal, null);
  for (const bad of [null, 'x', {}, { _id: 5 }]) assert.equal(toCommission(bad), null);
  assert.equal(commissionStatus('approved').label, 'Ready to pay');
  assert.equal(commissionStatus('something-new').label, 'Pending');
});

test('payout: the button only when the server would accept it', () => {
  const at = (payablePaise, payoutRequestedAt = null, minPayoutPaise = 100000) => payoutState({ payablePaise, payoutRequestedAt, minPayoutPaise });
  assert.equal(at(99999), 'below');
  assert.equal(at(-500), 'below');
  assert.equal(at(100000), 'can-request');
  assert.equal(at(100000, '2026-12-20'), 'requested');
  assert.equal(at(500, '2026-12-20'), 'stale');
  assert.equal(at(100000, null, 0), 'none');
});

test('the view carries the payout request and the repeat rate', () => {
  const v = toAffiliateView({ affiliate: { status: 'active', repeatCommissionPercent: 0 }, payoutRequestedAt: '2026-12-20', payoutRequestedBalancePaise: 120000 });
  assert.equal(v.affiliate.repeatCommissionPercent, 0);
  assert.deepEqual([v.earnings.payoutRequestedAt, v.earnings.payoutRequestedBalancePaise], ['2026-12-20', 120000]);
  assert.equal(toAffiliateView({ affiliate: {} }).affiliate.repeatCommissionPercent, null);
  assert.equal(toAffiliateView({}).earnings.payoutRequestedAt, null);
});
