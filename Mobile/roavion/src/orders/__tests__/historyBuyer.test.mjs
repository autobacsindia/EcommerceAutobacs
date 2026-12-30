/** Order timeline and "Billed to": the server's record, read safely. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reasonLabel, toHistory } from '../history.ts';
import { isBusinessBuyer, toBuyer } from '../buyer.ts';

test('timeline: status, India time, readable reason, notes', () => {
  const rows = toHistory([
    { status: 'processing', timestamp: '2026-12-07T11:00:00Z', reason: 'payment_verified' },
    { status: 'cancelled', timestamp: 'bad', reason: 'changed_mind', notes: ' Bought locally ' },
    { timestamp: '2026-12-07T11:00:00Z' },
    null,
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].label, rows[0].when, rows[0].reason], ['Processing', 'Mon, 7 Dec 2026, 4:30 pm', 'Payment verified']);
  assert.deepEqual([rows[1].when, rows[1].reason, rows[1].notes], ['', 'Changed my mind', 'Bought locally']);
  assert.deepEqual(toHistory(undefined), []);
  assert.equal(reasonLabel(''), '');
});

test('billed to: only business orders, address as snapshotted', () => {
  assert.equal(toBuyer(undefined), null);
  assert.equal(toBuyer({ type: 'individual', legalName: 'X' }), null);
  assert.equal(isBusinessBuyer({ type: 'enterprise' }), true);
  assert.deepEqual(toBuyer({ type: 'enterprise', legalName: 'Acme Pvt Ltd', gstin: '32ABCDE1234F1Z5', billingAddress: { addressLine1: '1 MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' } }),
    { legalName: 'Acme Pvt Ltd', gstin: '32ABCDE1234F1Z5', address: ['1 MG Road', 'Kochi, Kerala', '682001'] });
  assert.deepEqual(toBuyer({ type: 'enterprise' }), { legalName: '', gstin: '', address: [] });
});
