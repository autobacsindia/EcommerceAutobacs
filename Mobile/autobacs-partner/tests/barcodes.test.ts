import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canBeBarcode, cleanScan, ean13Check, isValidEan13, newShopBarcode } from '../src/features/barcodes.ts';

test('EAN-13 check digit matches real packs', () => {
  assert.equal(ean13Check('890123456789'), '0'); // 8901234567890
  assert.equal(ean13Check('400638133393'), '1'); // 4006381333931, the GS1 textbook example
  assert.equal(isValidEan13('4006381333931'), true);
  assert.equal(isValidEan13('4006381333932'), false);
  assert.throws(() => ean13Check('12'));
});

test('created codes are in-store EAN-13s (prefix 2) with a valid check digit', () => {
  for (let i = 0; i < 200; i++) {
    const c = newShopBarcode();
    assert.match(c, /^2\d{12}$/);
    assert.equal(isValidEan13(c), true);
  }
  const fixed = newShopBarcode(() => 0.999);
  assert.equal(fixed.slice(0, 12), '299999999999');
});

test('a scanner gun\'s extra characters are dropped', () => {
  assert.equal(cleanScan(' 8901234567890\r\n'), '8901234567890');
  assert.equal(cleanScan('\u001dSKU-12\t'), 'SKU-12');
  assert.equal(cleanScan('x'.repeat(80)).length, 60);
});

test('symbols a SKU or a serial can hold survive the scan', () => {
  assert.equal(cleanScan('WB_18/HY.2\r'), 'WB_18/HY.2');
  assert.equal(cleanScan('U-7K3M9-QX2AB\n'), 'U-7K3M9-QX2AB');
  assert.equal(cleanScan('SN#12:3'), 'SN#12:3');
});

test('only what the server takes as a barcode is offered as one', () => {
  assert.equal(canBeBarcode('8901234567890'), true);
  assert.equal(canBeBarcode('https://x.y/1'), false);
  assert.equal(canBeBarcode('123'), false);
});
