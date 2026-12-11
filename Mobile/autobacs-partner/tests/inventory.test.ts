/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitmentLabel, inventoryFormOf, inventoryInput, moveLabel, type InventoryForm } from '../src/lib/inventoryForm.ts';

const blank = (over: Partial<InventoryForm> = {}): InventoryForm => ({ ...inventoryFormOf(), ...over });

test('empty form → nulls, no fitment / variants, warning off', () => {
  const r = inventoryInput(blank(), { isNew: true });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.input.fitment, []);
  assert.deepEqual(r.input.variants, []);
  assert.equal(r.input.mrpPaise, null);
  assert.equal(r.input.lowStockAt, 0);
  assert.equal(r.openingQty, null);
});

test('full form → API fields; MRP in paise by digits; blank fitment / variant rows ignored', () => {
  const r = inventoryInput(blank({
    sku: ' BP-1 ', barcode: '890 1234 567890', hsnCode: '8708', mrp: '3,499.50', warrantyMonths: '12', weightGrams: '1200',
    lengthMm: '200', widthMm: '', heightMm: '60', lowStockAt: '3', openingQty: '10',
    fitment: [{ make: 'Honda', model: 'City', yearFrom: '2017', yearTo: '2022' }, { make: '', model: '', yearFrom: '', yearTo: '' }],
    variants: [{ name: '', sku: '', cost: '' }],
  }), { isNew: true });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.input.sku, 'BP-1');
  assert.equal(r.input.barcode, '8901234567890');
  assert.equal(r.input.mrpPaise, 349950);
  assert.equal(r.input.widthMm, null);
  assert.deepEqual(r.input.fitment, [{ make: 'Honda', model: 'City', yearFrom: 2017, yearTo: 2022 }]);
  assert.equal(r.openingQty, 10);
});

test('bad values → field errors, nothing sent', () => {
  const r = inventoryInput(blank({
    hsnCode: '87', barcode: '!!', sku: 'a@b', warrantyMonths: '999', mrp: 'abc',
    fitment: [{ make: 'Honda', model: 'City', yearFrom: '2022', yearTo: '2017' }],
    variants: [{ name: 'Black', sku: '', cost: '' }, { name: 'black', sku: '', cost: '' }],
  }), { isNew: false });
  assert.equal(r.ok, false);
  if (r.ok) return;
  for (const k of ['hsnCode', 'barcode', 'sku', 'warrantyMonths', 'mrp', 'fitment', 'variants']) assert.ok(r.errors[k as keyof InventoryForm], k);
});

test('variants: kept ids and barcodes round-trip; opening stock is refused with variants', () => {
  // The barcode must go back on save: a variant saved without one loses it on the server.
  const saved = inventoryFormOf({ variants: [{ id: 'v1', name: '16 inch', sku: 'W16', barcode: '2000000000011', costPaise: 42000, qty: 8 }], stock: { lowAt: 4 } });
  assert.equal(saved.variants[0].cost, '420');
  assert.equal(saved.lowStockAt, '4');
  const r = inventoryInput(saved, { isNew: false });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.input.variants, [{ id: 'v1', name: '16 inch', sku: 'W16', barcode: '2000000000011', costPaise: 42000 }]);
  const withOpening = inventoryInput(blank({ openingQty: '5', variants: [{ name: 'A', sku: '', cost: '' }] }), { isNew: true });
  assert.equal(withOpening.ok, false);
});

test('labels', () => {
  assert.equal(fitmentLabel({ make: 'Honda', model: 'City', yearFrom: 2017, yearTo: 2022 }), 'Honda City 2017–2022');
  assert.equal(fitmentLabel({ make: 'Maruti', model: 'Swift', yearFrom: 2018, yearTo: null }), 'Maruti Swift 2018+');
  assert.equal(fitmentLabel({ make: 'Hyundai', model: '', yearFrom: null, yearTo: null }), 'Hyundai (all)');
  assert.equal(moveLabel({ reason: 'received', delta: 10, qtyAfter: 10 }), '+10 received');
  assert.equal(moveLabel({ reason: 'sold', delta: -3, qtyAfter: 7 }), '−3 sold');
  assert.equal(moveLabel({ reason: 'count', delta: -2, qtyAfter: 5 }), 'Counted 5 (−2)');
});

test('a bad variant barcode is a field error, not sent', () => {
  const r = inventoryInput(blank({ variants: [{ name: 'A', sku: '', barcode: '!!', cost: '' }] }), { isNew: true });
  assert.equal(r.ok, false);
});
