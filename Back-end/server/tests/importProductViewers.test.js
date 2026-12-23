/**
 * scripts/import-product-viewers.js: real 28-day figures from Google Analytics.
 * A wrong, old or half-read file must never reach the shop.
 */
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';
import Product from '../models/Product.js';
import ProductViewers, { PRODUCT_VIEWERS_ID } from '../models/ProductViewers.js';
import { importProductViewers, readRows } from '../scripts/import-product-viewers.js';

const NOW = Date.parse('2026-12-23T08:00:00Z');
const run = (rows, { throughDay = '2026-12-22', ...options } = {}) => importProductViewers({ throughDay, rows }, { now: NOW, ...options });
const stored = () => ProductViewers.findById(PRODUCT_VIEWERS_ID).lean();

const lamp = new mongoose.Types.ObjectId();
const bumper = new mongoose.Types.ObjectId();

beforeAll(dbHandler.connect);
beforeEach(async () => {
  await dbHandler.clearDatabase();
  // Straight to the collection: only the fields the import reads matter here.
  await Product.collection.insertMany([
    { _id: lamp, slug: 'tail-lamp', sku: 'a', isActive: true, deletedAt: null },
    { _id: bumper, slug: 'bumper', sku: 'b', isActive: true, deletedAt: null },
    { _id: new mongoose.Types.ObjectId(), slug: 'draft', sku: 'c', isActive: false, deletedAt: null },
  ]);
});
afterAll(dbHandler.closeDatabase);

test('a dry run reports and writes nothing', async () => {
  const summary = await run([['/products/tail-lamp', 268], ['/products/bumper', 9]]);
  expect(summary).toMatchObject({ rows: 2, matched: 2, shown: 1, previous: null, applied: false });
  expect(await stored()).toBeNull();
});

test('products on sale only; two addresses of one product give the larger figure, not the sum', async () => {
  await run([
    ['/products/tail-lamp', 268], ['/products/Tail-Lamp/', 40], ['/products/draft', 500],
    ['/products/gone', 70], ['/products/search', 367], ['/products/bumper/reviews', 99], ['/', 2100],
  ], { apply: true });
  expect(await stored()).toMatchObject({ throughDay: '2026-12-22', people: { [lamp]: 268 } });
  expect(Object.keys((await stored()).people)).toHaveLength(1);
});

test('the next import replaces every figure; an older period is refused', async () => {
  await run([['/products/tail-lamp', 268]], { apply: true });
  await run([['/products/bumper', 31]], { apply: true });
  expect((await stored()).people).toEqual({ [bumper]: 31 });
  expect(await ProductViewers.countDocuments()).toBe(1);
  await expect(run([['/products/bumper', 50]], { throughDay: '2026-12-20', apply: true })).rejects.toThrow(/Newer figures/);
  expect((await stored()).people).toEqual({ [bumper]: 31 });
});

test('anything that is not a clean, recent export is refused', async () => {
  const rows = [['/products/tail-lamp', 268]];
  for (const throughDay of ['2026-12-10', '2026-12-25', '22 Dec', undefined]) {
    expect(() => readRows({ throughDay, rows }, NOW)).toThrow(/not a recent day/);
  }
  expect(() => readRows({ throughDay: '2026-12-22', rows: [] }, NOW)).toThrow(/No rows/);
  for (const people of ['268', 1.5, -1, null, NaN]) {
    expect(() => readRows({ throughDay: '2026-12-22', rows: [['/products/tail-lamp', people]] }, NOW)).toThrow(/whole number/);
  }
  await expect(run([['/products/unknown', 80]], { apply: true })).rejects.toThrow(/wrong database/);
  expect(await stored()).toBeNull();
});
