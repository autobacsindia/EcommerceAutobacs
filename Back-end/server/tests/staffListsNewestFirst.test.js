/**
 * Every staff list: newest on top, oldest at the bottom (owner, 2026-12-10).
 *
 * The lists that used to open oldest first ("waiting longest first"), each read the
 * way its screen reads it:
 *   - Waiting for approval → Supplier changes      (supplierPartsService.pendingSupplierChanges)
 *   - Procurement → Partner listings / accounts / price reviews, the waiting tab too
 *
 * For each: newest first, and walking the cursor pages returns every row exactly once
 * (no overlap, no skip), still newest first across the page break.
 * (Admin "To pay", "To pay, by supplier", "Suppliers owe us", HR leave and overtime
 * are covered in their own test files.)
 */
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';
import Order from '../models/Order.js';
import SupplierAccount from '../models/SupplierAccount.js';
import SupplierListing from '../models/SupplierListing.js';
import SupplierPriceReview from '../models/SupplierPriceReview.js';
import { pendingSupplierChanges } from '../services/supplierPartsService.js';
import * as listings from '../services/procurementPartners/listings.js';
import * as accounts from '../services/procurementPartners/accounts.js';
import * as priceReviews from '../services/procurementPartners/priceReviews.js';

const oid = () => new mongoose.Types.ObjectId();
const admin = { _id: oid(), role: 'admin', name: 'Owner' };
const T0 = Date.UTC(2026, 10, 1);
const at = (i) => new Date(T0 + i * 60_000);

/** Walks every page of `read(after)` and returns all rows in the order served. */
async function walk(read, rowsOf, nextOf) {
  const all = [];
  let after;
  for (let i = 0; i < 20; i += 1) {
    const page = await read(after);
    all.push(...rowsOf(page));
    after = nextOf(page);
    if (!after) return all;
  }
  throw new Error('the cursor never ended');
}

const expectNewestFirst = (dates) => {
  for (let i = 1; i < dates.length; i += 1) expect(new Date(dates[i - 1]).getTime()).toBeGreaterThanOrEqual(new Date(dates[i]).getTime());
};

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([Order.syncIndexes(), SupplierAccount.syncIndexes(), SupplierListing.syncIndexes(), SupplierPriceReview.syncIndexes()]);
});
afterEach(() => dbHandler.clearDatabase());
afterAll(() => dbHandler.closeDatabase());

describe('Waiting for approval → Supplier changes', () => {
  // One order per waiting change. A few share the same moment, so _id must break the tie.
  const N = 57; // page size is 50: two pages
  const orderWithChange = (i) => {
    const itemId = oid();
    const was = oid();
    const now = oid();
    return {
      _id: oid(), wpId: 1000 + i, status: 'processing', createdAt: at(i), updatedAt: at(i),
      items: [{ _id: itemId, name: `Item ${i}`, quantity: 1, price: 100 }],
      workflow: {
        reviewPendingAt: at(Math.floor(i / 3)),
        lines: [{ itemId, parts: [
          { _id: was, supplierName: 'Old', status: 'replaced', reviewStatus: 'pending', replacedWith: now, replacedAt: at(Math.floor(i / 3)) },
          { _id: now, supplierName: 'New', status: 'active' },
        ] }],
      },
    };
  };

  it('newest first, every change once across the pages', async () => {
    await Order.collection.insertMany(Array.from({ length: N }, (_, i) => orderWithChange(i)));
    const first = await pendingSupplierChanges(admin, {});
    expect(first.changes).toHaveLength(50);
    expect(first.changes[0].orderNumber).toBeTruthy();
    const all = await walk((after) => pendingSupplierChanges(admin, after ? { after } : {}), (p) => p.changes, (p) => p.nextAfter);
    expect(all).toHaveLength(N);
    expect(new Set(all.map((c) => c.partId)).size).toBe(N);
    expectNewestFirst(all.map((c) => c.changedAt));
    // The newest change is the last one inserted.
    expect(all[0].itemName).toMatch(/^Item 5[4-6]$/);
  });

  it('one order\'s own changes are newest first too', async () => {
    const itemId = oid();
    const [a, b, c, d] = [oid(), oid(), oid(), oid()];
    await Order.collection.insertOne({
      _id: oid(), wpId: 77, status: 'processing', createdAt: at(0), items: [{ _id: itemId, name: 'Wiper', quantity: 1, price: 100 }],
      workflow: { reviewPendingAt: at(1), lines: [{ itemId, parts: [
        { _id: a, supplierName: 'A', status: 'replaced', reviewStatus: 'pending', replacedWith: b, replacedAt: at(1) },
        { _id: b, supplierName: 'B', status: 'replaced', reviewStatus: 'pending', replacedWith: c, replacedAt: at(5) },
        { _id: c, supplierName: 'C', status: 'replaced', reviewStatus: 'pending', replacedWith: d, replacedAt: at(3) },
        { _id: d, supplierName: 'D', status: 'active' },
      ] }] },
    });
    const { changes } = await pendingSupplierChanges(admin, {});
    expect(changes.map((x) => x.from)).toEqual(['B', 'C', 'A']);
  });
});

describe('Procurement → Partner queues, the waiting tab included', () => {
  const N = 35; // partner PAGE_SIZE is 30: two pages
  let acc;
  beforeEach(async () => {
    acc = await SupplierAccount.create({
      email: 'p@x.in', emailKey: 'p@x.in', passwordHash: 'x'.repeat(60), companyName: 'Acme', contactName: 'R', phone: '9',
      status: 'approved', submittedAt: at(0),
    });
  });

  it.each(['submitted', 'live'])('listings (%s): newest submitted first, every row once', async (status) => {
    await SupplierListing.insertMany(Array.from({ length: N }, (_, i) => ({
      supplierAccount: acc._id, status, title: `Part ${i}`, costPaise: 1000, gstPct: 18, submittedAt: at(Math.floor(i / 2)),
    })));
    const all = await walk((after) => listings.list(admin, { status, ...(after ? { after } : {}) }), (p) => p.items, (p) => p.nextCursor);
    expect(all).toHaveLength(N);
    expect(new Set(all.map((r) => r.id)).size).toBe(N);
    expect(all[0].title).toMatch(/^Part 3[34]$/);
    expect(all.at(-1).title).toMatch(/^Part [01]$/);
  });

  it('accounts waiting for review: newest submitted first, every row once', async () => {
    await SupplierAccount.insertMany(Array.from({ length: N }, (_, i) => ({
      email: `q${i}@x.in`, emailKey: `q${i}@x.in`, passwordHash: 'x'.repeat(60), companyName: `C${i}`, contactName: 'R', phone: '9',
      status: 'in_review', submittedAt: at(Math.floor(i / 2)),
    })));
    const all = await walk((after) => accounts.list(admin, after ? { after } : {}), (p) => p.items, (p) => p.nextCursor);
    expect(all).toHaveLength(N);
    expect(new Set(all.map((r) => r.id)).size).toBe(N);
    expect(all[0].companyName).toMatch(/^C3[34]$/);
    expect(all.at(-1).companyName).toMatch(/^C[01]$/);
  });

  it('pending price reviews: newest first, every row once', async () => {
    // At most one pending review per listing (price_review_one_pending), so one listing each.
    const own = await SupplierListing.insertMany(Array.from({ length: N }, (_, i) => ({
      supplierAccount: acc._id, status: 'live', title: `P${i}`, costPaise: 1000, gstPct: 18,
    })));
    await SupplierPriceReview.insertMany(Array.from({ length: N }, (_, i) => ({
      listing: own[i]._id, product: oid(), supplierAccount: acc._id, oldCostPaise: 1000, newCostPaise: 1000 + i, gstPct: 18,
      priceAtRaise: 3000, suggestedPrice: 2530, marginBp: 3000, createdAt: at(Math.floor(i / 2)),
    })));
    const all = await walk((after) => priceReviews.list(admin, after ? { after } : {}), (p) => p.items, (p) => p.nextCursor);
    expect(all).toHaveLength(N);
    expect(new Set(all.map((r) => r.id)).size).toBe(N);
    expectNewestFirst(all.map((r) => r.createdAt));
  });
});
