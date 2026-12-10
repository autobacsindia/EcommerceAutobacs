import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSerial, addSerials, heldAt, serialKey, stockLines, warrantyText, withMain } from '../src/features/godowns.ts';

const godowns = [{ id: 'main', name: 'Main godown', main: true, active: true }, { id: 'g2', name: 'Kakkanad', main: false, active: true }];

test('withMain: main holds the total minus the other godowns', () => {
  const plain = { variants: [], stock: { tracked: true, qty: 10, lowAt: 0, state: 'ok' as const } };
  assert.deepEqual(withMain(plain, [{ godownId: 'g2', variantId: null, qty: 4 }]), [
    { godownId: 'main', variantId: null, qty: 6 }, { godownId: 'g2', variantId: null, qty: 4 },
  ]);
  // All stock elsewhere: no main row.
  assert.deepEqual(withMain(plain, [{ godownId: 'g2', variantId: null, qty: 10 }]), [{ godownId: 'g2', variantId: null, qty: 10 }]);
  const withVariants = { variants: [{ id: 'a', qty: 3 }, { id: 'b', qty: 0 }] as never, stock: { tracked: true, qty: 3, lowAt: 0, state: 'ok' as const } };
  assert.deepEqual(withMain(withVariants, []), [{ godownId: 'main', variantId: 'a', qty: 3 }]);
});

test('heldAt and stockLines read the listing rows, main first', () => {
  const l = { variants: [{ id: 'a', name: '16 inch' }] as never, godownStock: [{ godownId: 'g2', variantId: 'a', qty: 2 }, { godownId: 'main', variantId: 'a', qty: 5 }] };
  assert.equal(heldAt(l, 'a', 'g2'), 2);
  assert.equal(heldAt(l, 'a', 'g9'), 0);
  assert.deepEqual(stockLines(l, godowns).map((x) => x.label), ['Main godown · 16 inch', 'Kakkanad · 16 inch']);
});

test('serials: trimmed, de-duplicated ignoring case and spaces, bad ones refused', () => {
  assert.equal(serialKey(' ab 12 c '), 'AB12C');
  let r = addSerial([], ' SN-001 ');
  assert.deepEqual(r, { list: ['SN-001'], error: '' });
  r = addSerial(r.list, 'sn-001');
  assert.match(r.error, /already in the list/);
  assert.equal(r.list.length, 1);
  assert.match(addSerial([], 'x'.repeat(41)).error, /not a serial/);
  assert.deepEqual(addSerial(['A'], '   '), { list: ['A'], error: '' });
  const m = addSerials([], 'A1\nA2, A3;A1\n\n');
  assert.deepEqual(m.list, ['A1', 'A2', 'A3']);
  assert.equal(m.errors.length, 1);
});

test('warrantyText', () => {
  assert.equal(warrantyText(null, null), 'No warranty on this product');
  assert.match(warrantyText('2027-12-10', 12, '2026-12-10'), /^Under warranty till 10 Dec 2027/);
  assert.match(warrantyText('2026-01-01', 12, '2026-12-10'), /^Warranty ended/);
});
