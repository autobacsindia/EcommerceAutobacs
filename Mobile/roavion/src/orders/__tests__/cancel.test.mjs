/** Cancel order: when the button shows, and how the server's answer is worded. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCancelOrder, cancelResultText, cancelFormProblem, CANCEL_REASONS } from '../cancel.ts';

test('cancel is offered only before anything ships', () => {
  assert.equal(canCancelOrder('awaiting_payment'), true);
  assert.equal(canCancelOrder('processing'), true);
  assert.equal(canCancelOrder('PROCESSING'), true);
  for (const s of ['shipped', 'delivered', 'cancelled', 'returned', 'refunded', '', null, undefined, 'nonsense']) {
    assert.equal(canCancelOrder(s), false, String(s));
  }
});

test('result text: refund amount and timeline come from the server', () => {
  assert.equal(
    cancelResultText({ refundInitiated: true, refundAmount: 2499, refundTimeline: '3-5 business days' }),
    'Order cancelled. Your refund of ₹2,499 will reach you in 3-5 business days.',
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
    'The items that had not shipped are cancelled. Your refund of ₹500 will reach you in 3-5 business days.',
  );
});

test('the form needs one of the known reasons and short notes', () => {
  assert.equal(cancelFormProblem('', ''), 'Please choose a reason.');
  assert.equal(cancelFormProblem('made_up', ''), 'Please choose a reason.');
  assert.equal(cancelFormProblem(CANCEL_REASONS[0].value, ''), '');
  assert.equal(cancelFormProblem('other', 'x'.repeat(500)), '');
  assert.match(cancelFormProblem('other', 'x'.repeat(501)), /500/);
});
