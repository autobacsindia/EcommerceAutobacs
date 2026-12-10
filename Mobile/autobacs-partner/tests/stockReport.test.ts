import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StockReport } from '../src/api/types.ts';
import { csvCell, csvFileName, istToday, rangeDays, rangeLabel, stockCsv } from '../src/features/stockReport.ts';

test('dates are India days: 9 Dec 20:00 UTC is already 10 Dec in India', () => {
  const now = new Date('2026-12-09T20:00:00Z');
  assert.equal(istToday(now), '2026-12-10');
  assert.deepEqual(rangeDays('month', now), { from: '2026-12-01', to: '2026-12-10' });
  assert.deepEqual(rangeDays('last', now), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(rangeDays('three', now), { from: '2026-10-01', to: '2026-12-10' });
});

test('ranges cross the new year', () => {
  const now = new Date('2027-01-15T06:00:00Z');
  assert.deepEqual(rangeDays('last', now), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(rangeDays('three', now), { from: '2026-11-01', to: '2027-01-15' });
  assert.equal(rangeLabel('2026-11-01', '2027-01-15'), '1 Nov 2026 – 15 Jan 2027');
  assert.equal(rangeLabel('2026-12-01', '2026-12-09'), '1 Dec – 9 Dec 2026');
});

test('a cell with a comma, quote or line break is quoted', () => {
  assert.equal(csvCell('Seat cover, black'), '"Seat cover, black"');
  assert.equal(csvCell('7" screen'), '"7"" screen"');
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
  assert.equal(csvCell(42), '42');
});

test('a product name cannot run as a spreadsheet formula', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+91 bulb'), "'+91 bulb");
  assert.equal(csvCell('@home'), "'@home");
  assert.equal(csvCell(-3), '-3'); // a real negative number stays a number
});

test('the spreadsheet has a header, one row per product or variant, and a total', () => {
  const r = {
    from: '2026-12-01', to: '2026-12-09',
    onHand: {
      rows: [
        { listingId: 'a', title: 'Brake pads', variant: '', sku: 'BP-1', qty: 4, lowAt: 5, costPaise: 100000, valuePaise: 400000, state: 'low' },
        { listingId: 'b', title: 'Mat', variant: 'Black', sku: 'MAT-B', qty: 0, lowAt: 0, costPaise: 50050, valuePaise: 0, state: 'out' },
      ],
      more: false, products: 2, units: 4, valuePaise: 400000, low: 1, out: 1,
    },
    moved: { received: 0, sold: 0, returned: 0, damaged: 0, found: 0, missing: 0 },
    topSold: [],
  } satisfies StockReport;
  assert.equal(stockCsv(r), [
    'Product,Variant,SKU,Quantity,Alert at,Cost per unit (Rs),Stock value (Rs),State',
    'Brake pads,,BP-1,4,5,1000.00,4000.00,Running low',
    'Mat,Black,MAT-B,0,,500.50,0.00,None left',
    'Total,,,4,,,4000.00,',
    '',
  ].join('\r\n'));
  assert.equal(csvFileName(r), 'stock-2026-12-09.csv');
});
