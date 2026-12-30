/** Cancel order: when the button shows, and how the server's answer is worded. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelScope, remainingCancellableUnits, cancelResultText, cancelFormProblem, CANCEL_REASONS } from '../cancel.ts';

const input = (over = {}) => ({ status: 'processing', items: [{ itemId: 'a', quantity: 2 }, { itemId: 'b', quantity: 1 }], shipments: [], cancellations: [], ...over });
const parcel = (status, ...lines) => ({ status, lines: lines.map(([itemId, quantity]) => ({ itemId, quantity })) });

test('before anything ships the whole order can be cancelled', () => {
  for (const s of ['awaiting_payment', 'processing', 'PROCESSING']) assert.equal(cancelScope(input({ status: s })), 'full', s);
  for (const s of ['delivered', 'cancelled', 'returned', 'refunded', '', null, undefined, 'nonsense']) {
    assert.equal(cancelScope(input({ status: s })), 'none', String(s));
  }
});

test('part shipped: only units that have not left can go; a packed box still counts', () => {
  const o = input({ status: 'shipped', shipments: [parcel('shipped', ['a', 1]), parcel('packed', ['b', 1])] });
  assert.equal(remainingCancellableUnits(o), 2);
  assert.equal(cancelScope(o), 'partial');
  // A lost parcel's units are owed again.
  assert.equal(remainingCancellableUnits({ ...o, shipments: [parcel('lost', ['a', 2]), parcel('delivered', ['b', 1])] }), 2);
});

test('part shipped: units already cancelled are not offered again, and never go below zero', () => {
  const o = input({ status: 'shipped', shipments: [parcel('shipped', ['a', 1])], cancellations: [parcel('', ['a', 1])] });
  assert.equal(remainingCancellableUnits(o), 1);
  const gone = input({ status: 'shipped', shipments: [parcel('shipped', ['a', 5], ['b', 1])] });
  assert.equal(remainingCancellableUnits(gone), 0);
  assert.equal(cancelScope(gone), 'none');
});

test('result text: refund amount and timeline come from the server', () => {
  assert.equal(
    cancelResultText({ refundInitiated: true, refundAmount: 2499, refundTimeline: '5-9 business days' }),
    'Order cancelled. Your refund of ₹2,499 will reach you in 5-9 business days.',
  );
});

test('result text: an unpaid order promises no refund', () => {
  for (const res of [{}, { refundInitiated: false, refundAmount: 0 }, { refundInitiated: true, refundAmount: 0 }]) {
    assert.match(cancelResultText(res), /nothing to refund/);
  }
});

test('result text: someone who paid is never told nothing was charged', () => {
  for (const status of ['paid', 'PAID', 'refunded']) {
    const text = cancelResultText({ refundInitiated: false, refundAmount: 0 }, status);
    assert.doesNotMatch(text, /Nothing was charged/);
    assert.match(text, /Any refund due/);
  }
  for (const status of ['pending', 'failed', 'expired', 'cancelled', undefined, null]) assert.match(cancelResultText({}, status), /Nothing was charged/);
});

test('result text: when part had already shipped it does not say the order is cancelled', () => {
  assert.equal(cancelResultText({ partial: true, message: 'Cancelled 1 item(s). The rest is on its way.' }, 'paid'), 'Cancelled 1 item(s). The rest is on its way.');
  assert.equal(
    cancelResultText({ partial: true, refundInitiated: true, refundAmount: 500 }, 'paid'),
    'The items that had not shipped are cancelled. Your refund of ₹500 will reach you in 5-9 business days.',
  );
});

test('the form needs one of the known reasons and short notes', () => {
  assert.equal(cancelFormProblem('', ''), 'Please choose a reason.');
  assert.equal(cancelFormProblem('made_up', ''), 'Please choose a reason.');
  assert.equal(cancelFormProblem(CANCEL_REASONS[0].value, ''), '');
  assert.equal(cancelFormProblem('other', 'x'.repeat(500)), '');
  assert.match(cancelFormProblem('other', 'x'.repeat(501)), /500/);
});
