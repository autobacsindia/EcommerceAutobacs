/**
 * "Ships from": the server's words, or nothing. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShipsFrom } from '../shipsFromInfo.ts';
import { toTrackResult } from '../trackRules.ts';
import { toCheckoutQuote } from '../../checkout/summary.ts';

const info = { confirmed: true, from: 'Partner warehouse, Delhi', to: 'Kochi, Kerala', note: '' };

test('switched off (absent) or malformed: nothing', () => {
  for (const raw of [undefined, null, '', 'Delhi', {}, { from: 5 }, { from: ' ' }]) assert.equal(parseShipsFrom(raw), null);
  assert.equal(toCheckoutQuote({ totalAmount: 1 }).shipsFrom, null);
  assert.equal(toTrackResult({ trackingNumber: 'ABC123' }).shipsFrom, null);
});

test('the server words pass through; broken item rows are dropped', () => {
  assert.deepEqual(parseShipsFrom({ ...info, items: [null, { itemId: 'a' }, { itemId: 'b', from: 'Partner warehouse, Mumbai' }] }), {
    from: 'Partner warehouse, Delhi', to: 'Kochi, Kerala', note: '', items: [{ itemId: 'b', from: 'Partner warehouse, Mumbai' }],
  });
  assert.equal(toCheckoutQuote({ shipsFrom: info }).shipsFrom.from, 'Partner warehouse, Delhi');
  assert.equal(toTrackResult({ trackingNumber: 'ABC123', shipsFrom: info }).shipsFrom.to, 'Kochi, Kerala');
});
