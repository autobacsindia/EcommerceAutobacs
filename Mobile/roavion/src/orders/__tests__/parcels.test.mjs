/** Parcel tracking on the order page: mapping the server's parcels. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toParcelsView, legacyParcel, parcelContents, parcelDateLine, safeTrackingUrl, stepText, parcelStatusText, parcelDate, stepTime,
} from '../parcels.ts';

const raw = {
  shipments: [
    {
      _id: 'p1', status: 'shipped', lines: [{ itemId: 'a', quantity: 2 }, { itemId: '', quantity: 1 }, { itemId: 'b', quantity: 0 }],
      trackingNumber: ' BD123 ', carrier: { name: 'Blue Dart', trackingUrl: 'https://track.example/BD123' },
      estimatedDelivery: '2026-12-09T06:00:00.000Z',
      trackingSteps: [
        { status: 'picked_up', at: '2026-12-06T04:00:00.000Z' },
        { status: 'in_transit', note: 'Left Bengaluru hub', at: '2026-12-06T11:00:00.000Z' },
        { status: 'in_transit' },
      ],
    },
    { _id: 'p2', status: 'lost', lines: [{ itemId: 'c', quantity: 1 }] },
    { _id: 'p3', status: 'delivered', lines: [{ itemId: 'c', quantity: 1 }], deliveredAt: '2026-12-05T10:00:00.000Z', includesReward: true },
  ],
  remaining: [{ itemId: 'd', name: 'Mounting kit', quantity: 1 }, { itemId: 'e', name: '', quantity: 2 }, { itemId: 'f', quantity: 0 }],
  summary: { label: '3 of 5 items shipped' },
};

test('parcels map; a lost parcel is not shown', () => {
  const v = toParcelsView(raw);
  assert.deepEqual(v.parcels.map((p) => p.id), ['p1', 'p3']);
  const p = v.parcels[0];
  assert.equal(p.trackingNumber, 'BD123');
  assert.equal(p.courier, 'Blue Dart');
  assert.equal(p.trackingUrl, 'https://track.example/BD123');
  assert.deepEqual(p.lines, [{ itemId: 'a', quantity: 2 }]);
  assert.equal(v.parcels[1].includesReward, true);
  assert.equal(v.label, '3 of 5 items shipped');
});

test('courier steps come newest first, and a step with no time is dropped', () => {
  const steps = toParcelsView(raw).parcels[0].steps;
  assert.deepEqual(steps.map((s) => s.text), ['In transit', 'Picked up by the courier']);
  assert.equal(steps[0].note, 'Left Bengaluru hub');
});

test('not-shipped-yet lines are named, and empty ones are dropped', () => {
  assert.deepEqual(toParcelsView(raw).remaining, [
    { key: 'd', label: 'Mounting kit × 1' },
    { key: 'e', label: 'Item × 2' },
  ]);
});

test('an empty or broken answer gives an empty view', () => {
  for (const bad of [null, undefined, {}, { shipments: 'x', remaining: 5 }]) {
    assert.deepEqual(toParcelsView(bad), { parcels: [], remaining: [], label: '' });
  }
});

test('only a plain https link is opened', () => {
  assert.equal(safeTrackingUrl('https://www.dtdc.in/track?awb=1'), 'https://www.dtdc.in/track?awb=1');
  for (const bad of ['http://dtdc.in/track', 'javascript:alert(1)', 'https://user:pw@evil.example/', 'not a url', '', null]) {
    assert.equal(safeTrackingUrl(bad), '', String(bad));
  }
});

test('an order from before parcels shows its flat tracking as one parcel', () => {
  const base = { trackingNumber: 'DT1', courier: 'DTDC', trackingUrl: 'https://dtdc.example/DT1', estimatedDelivery: '2026-12-09T06:00:00.000Z', deliveredAt: null };
  const p = legacyParcel({ ...base, status: 'shipped' });
  assert.equal(p.trackingNumber, 'DT1');
  assert.equal(p.status, 'shipped');
  assert.equal(legacyParcel({ ...base, status: 'processing' }), null);
  assert.equal(legacyParcel({ ...base, status: 'shipped', trackingNumber: '' }), null);
  assert.equal(legacyParcel({ ...base, status: 'cancelled' }), null);
});

test('parcel contents use the order line names', () => {
  const p = toParcelsView(raw).parcels[0];
  assert.deepEqual(parcelContents(p, { a: 'Seat covers' }), [{ key: 'a', label: 'Seat covers × 2' }]);
  assert.deepEqual(parcelContents(p, {}), [{ key: 'a', label: 'Item × 2' }]);
});

test('the date line: delivered wins, expected otherwise, blank when unknown', () => {
  const [shipped, delivered] = toParcelsView(raw).parcels;
  assert.equal(parcelDateLine(shipped), 'Expected Wed, 9 Dec 2026');
  assert.equal(parcelDateLine(delivered), 'Delivered Sat, 5 Dec 2026');
  assert.equal(parcelDateLine({ ...shipped, estimatedDelivery: '' }), '');
  // Delivered with no date never falls back to an "expected" date.
  assert.equal(parcelDateLine({ ...delivered, deliveredAt: '', estimatedDelivery: '2026-12-09T06:00:00.000Z' }), '');
});

test('dates read in India time', () => {
  assert.equal(parcelDate('2026-12-08T20:00:00.000Z'), 'Wed, 9 Dec 2026');
  assert.equal(parcelDate('nope'), '');
  assert.equal(stepTime('2026-12-06T11:00:00.000Z'), '6 Dec, 4:30 pm');
  assert.equal(stepTime('2026-12-06T18:35:00.000Z'), '7 Dec, 12:05 am');
  assert.equal(stepTime('2026-12-06T06:30:00.000Z'), '6 Dec, 12:00 pm');
  assert.equal(stepTime(''), '');
});

test('status and step wording', () => {
  assert.equal(parcelStatusText('packed'), 'Getting ready');
  assert.equal(parcelStatusText('shipped'), 'On its way');
  assert.equal(stepText('out_for_delivery'), 'Out for delivery');
  assert.equal(stepText('reached_hub'), 'Reached hub');
  assert.equal(stepText(''), 'Update');
});
