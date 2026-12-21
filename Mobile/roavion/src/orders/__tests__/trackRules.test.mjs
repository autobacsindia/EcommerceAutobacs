/**
 * Track by tracking number. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTrackResult, trackErrorMessage, trackingNumberProblem } from '../trackRules.ts';

test('tracking number rule matches the website', () => {
  assert.match(trackingNumberProblem(''), /Enter/);
  assert.match(trackingNumberProblem('AB'), /too short/);
  assert.match(trackingNumberProblem('A'.repeat(81)), /too long/);
  assert.match(trackingNumberProblem('///'), /letters or numbers/);
  assert.equal(trackingNumberProblem('KLPM001/524034'), '');
  assert.equal(trackingNumberProblem('ABC123-456'), '');
  assert.equal(trackingNumberProblem(' ABC123456789 '), '');
});

test('result: newest scan first, https courier link only, unknown moment ignored', () => {
  const r = toTrackResult({
    trackingNumber: 'ABC123456789',
    orderNumber: 'AB-1A2B3C4D',
    carrier: { name: 'Delhivery', trackingUrl: 'javascript:alert(1)' },
    currentStatus: 'shipped',
    estimatedDelivery: '2026-12-24T00:00:00Z',
    destination: { city: 'Kochi', state: 'Kerala', postalCode: '682024' },
    events: [
      { status: 'picked', timestamp: '2026-12-18T10:00:00Z', location: 'Mumbai' },
      { status: 'in_transit', timestamp: '2026-12-19T10:00:00Z', description: 'In transit' },
    ],
    moment: { key: 'not-a-real-key' },
  });
  assert.equal(r.events[0].status, 'in_transit');
  assert.equal(r.courierUrl, '');
  assert.equal(r.destination, 'Kochi, Kerala, 682024');
  assert.equal(r.moment, null);
  assert.equal(toTrackResult({}), null);
  assert.equal(toTrackResult({ trackingNumber: 'X1234567890', carrier: { trackingUrl: 'https://c.example/x' } }).courierUrl, 'https://c.example/x');
});

test('error words', () => {
  assert.match(trackErrorMessage({ status: 404 }), /not found/);
  assert.match(trackErrorMessage({ status: 429 }), /Too many/);
  assert.equal(trackErrorMessage({ status: 0, message: 'No internet connection.' }), 'No internet connection.');
});
