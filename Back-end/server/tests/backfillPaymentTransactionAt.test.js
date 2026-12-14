/**
 * scripts/backfill-payment-transaction-at.js: old paid requests get their
 * transaction time from when they were recorded, nothing else is touched, a
 * second run changes nothing, and the dry run writes nothing.
 */
import mongoose from 'mongoose';

const dbHandler = await import('./db-handler.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { backfill, buildIndex, INDEX } = await import('../scripts/backfill-payment-transaction-at.js');

const quiet = () => {};
const at = (d) => new Date(`2026-${d}T10:00:00+05:30`);
const row = (number, status, payment) => ({
  _id: new mongoose.Types.ObjectId(), number, kind: 'expense', status, team: 'marketing', amount: 100, payment,
  requestedBy: new mongoose.Types.ObjectId(), createdAt: at('01-01'), updatedAt: at('01-01'),
});
const txOf = async (number) => (await PaymentRequest.collection.findOne({ number })).payment?.transactionAt ?? null;

beforeAll(() => dbHandler.connect());
afterAll(() => dbHandler.closeDatabase());
beforeEach(() => PaymentRequest.collection.insertMany([
  row('PR-OLD', 'paid', { paidAt: at('03-05'), transactionAt: null }),
  row('PR-OLD2', 'paid', { paidAt: at('03-06') }), // field missing altogether
  row('PR-NEW', 'paid', { paidAt: at('04-10'), transactionAt: at('04-08') }),
  row('PR-OPEN', 'approved', { paidAt: null, transactionAt: null }),
]));

it('the dry run counts and writes nothing', async () => {
  expect(await backfill({ apply: false, log: quiet })).toEqual({ missing: 2, written: 0 });
  expect(await txOf('PR-OLD')).toBeNull();
});

it('apply copies paidAt only where the time is missing; the second run is a no-op', async () => {
  expect(await backfill({ apply: true, log: quiet })).toEqual({ missing: 2, written: 2 });
  expect(await txOf('PR-OLD')).toEqual(at('03-05'));
  expect(await txOf('PR-OLD2')).toEqual(at('03-06'));
  expect(await txOf('PR-NEW')).toEqual(at('04-08')); // its own time kept
  expect(await txOf('PR-OPEN')).toBeNull(); // not paid: untouched
  expect(await backfill({ apply: true, log: quiet })).toEqual({ missing: 0, written: 0 });
});

it('builds the index the Paid tab sorts on, matching the schema', async () => {
  await PaymentRequest.collection.dropIndex(INDEX[1].name).catch(() => {});
  expect(await buildIndex({ apply: false, log: quiet })).toBe('would_build');
  expect(await buildIndex({ apply: true, log: quiet })).toBe('built');
  expect(await buildIndex({ apply: true, log: quiet })).toBe('exists');
  const declared = PaymentRequest.schema.indexes().find(([, o]) => o.name === INDEX[1].name);
  expect(declared[0]).toEqual(INDEX[0]);
});
