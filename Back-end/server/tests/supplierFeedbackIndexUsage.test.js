/**
 * Supplier ratings read with indexes, not collection scans (measured with explain, 2026-12-31):
 *   - past orders ride team_workflow_paid_list_date and read one page, not every order
 *   - one supplier's history rides supplier_feedback_supplier, newest first with no sort
 */
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';
import Order from '../models/Order.js';
import SupplierFeedback from '../models/SupplierFeedback.js';
import repo from '../repositories/supplierFeedbackRepository.js';
import { feedbackIdFor } from '../utils/supplierFeedback.js';

const oid = () => new mongoose.Types.ObjectId();
const plan = (e) => JSON.stringify(e.queryPlanner.winningPlan);
const stages = (e) => plan(e).match(/"stage":"[A-Z_]+"/g).map((s) => s.slice(9, -1));
const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000);

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all([Order.syncIndexes(), SupplierFeedback.syncIndexes()]);
});
afterAll(async () => { await dbHandler.closeDatabase(); });

it('a page of past orders reads only that page, however many orders there are', async () => {
  await Order.collection.insertMany(Array.from({ length: 1200 }, (_, i) => ({
    user: oid(), status: 'delivered', paymentStatus: i % 7 ? 'paid' : 'refunded', listDate: day(i), createdAt: day(i), items: [],
    ...(i % 2 ? { workflow: { enteredAt: day(i), open: false, lines: [] } } : {}),
  })));
  const e = await repo.ordersPage({}, { sort: { listDate: -1, _id: -1 }, limit: 51 }).explain('executionStats');
  expect(plan(e)).toContain('team_workflow_paid_list_date');
  expect(stages(e)).not.toEqual(expect.arrayContaining(['COLLSCAN']));
  expect(stages(e)).not.toContain('SORT');
  expect(e.executionStats.nReturned).toBe(51);
  expect(e.executionStats.totalDocsExamined).toBeLessThanOrEqual(51);
});

it('a supplier\'s history reads only their newest entries', async () => {
  const suppliers = [oid(), oid(), oid()];
  await SupplierFeedback.collection.insertMany(Array.from({ length: 600 }, (_, i) => {
    const supplier = suppliers[i % 3]; const order = oid();
    return { _id: feedbackIdFor(supplier, order), supplier, order, score: 4, createdAt: day(i) };
  }));
  const e = await repo.page({ supplier: suppliers[1] }, { sort: { createdAt: -1, _id: -1 }, limit: 21 }).explain('executionStats');
  expect(plan(e)).toContain('supplier_feedback_supplier');
  expect(stages(e)).not.toContain('SORT');
  expect(e.executionStats.totalDocsExamined).toBe(21);
});
