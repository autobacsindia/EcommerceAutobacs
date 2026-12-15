/**
 * The courier payment reads (services/paymentRequestService.js courier* functions)
 * must each be an index range, never a scan of every payment request — measured
 * with explain() over a realistic spread: 6,000 other payments, 60 courier ones.
 * (Measured 2026-12-15 on 20,000 payments / 4,000 courier: the status indexes serve the
 * all-partner pages reading 126–200 rows; a courier-only partial index was never chosen.)
 *
 * Why pinned: prod runs with autoIndex off (scripts/create-courier-partner-indexes.js
 * builds these). If a query drifts off its index the page still works — by reading
 * every payment the company ever raised. This catches that.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';
import PaymentRequest from '../models/PaymentRequest.js';
import paymentRequestRepository from '../repositories/paymentRequestRepository.js';

jest.setTimeout(120000);

const planOf = (explain) => JSON.stringify(explain.queryPlanner?.winningPlan ?? explain.stages?.[0]?.$cursor?.queryPlanner?.winningPlan ?? explain);
const indexesIn = (explain) => [...new Set([...planOf(explain).matchAll(/"indexName":"([^"]+)"/g)].map((m) => m[1]))];
const exec = (explain) => explain.executionStats ?? explain.stages?.[0]?.$cursor?.executionStats;

const someone = new mongoose.Types.ObjectId();
const partners = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];

beforeAll(async () => {
  await dbHandler.connect();
  await PaymentRequest.syncIndexes();
});
beforeEach(async () => {
  const day = Date.UTC(2026, 0, 1);
  const rows = [];
  for (let i = 0; i < 6060; i += 1) {
    const courier = i % 101 === 0 ? partners[i % 3] : undefined; // 60 courier payments spread through time
    rows.push({
      number: `PR-${i}`, kind: 'expense', status: ['submitted', 'approved', 'paid', 'on_hold'][i % 4], team: 'operations', requestedBy: someone, requestedByName: '',
      amount: 100 + i, category: courier ? 'courier_partner' : 'fuel', payee: { name: 'x', method: 'upi', upiId: 'x@ok' },
      ...(courier ? { courierPartner: courier } : {}),
      createdAt: new Date(day + i * 60000), updatedAt: new Date(day + i * 60000), history: [], files: [],
    });
  }
  await PaymentRequest.collection.insertMany(rows);
});
afterAll(async () => { await dbHandler.closeDatabase(); });

it('the admin\'s to-pay read and accounts\' pending page: an index range, bounded by the open queue', async () => {
  const toPay = await paymentRequestRepository.findCourierToPay(500).explain('executionStats');
  expect(planOf(toPay)).not.toContain('COLLSCAN');
  // Open (approved + held) payments of every kind: 3,030 here. Never every payment.
  expect(exec(toPay).totalDocsExamined).toBeLessThanOrEqual(3030);
  const q = { courierPartner: { $type: 'objectId' }, status: { $in: ['submitted', 'approved', 'on_hold'] } };
  const page = await paymentRequestRepository.courierPage(q, { sort: { createdAt: -1, _id: -1 }, limit: 26 }).explain('executionStats');
  expect(planOf(page)).not.toContain('COLLSCAN');
  expect(exec(page).totalDocsExamined).toBeLessThan(6060);
});

it('one partner\'s list and the per-partner totals read only that partner\'s rows (payment_request_courier)', async () => {
  const one = await paymentRequestRepository.courierPage({ courierPartner: partners[0] }, { sort: { createdAt: -1, _id: -1 }, limit: 26 }).explain('executionStats');
  expect(indexesIn(one)).toContain('payment_request_courier');
  expect(exec(one).totalDocsExamined).toBeLessThanOrEqual(26);
  const totals = await PaymentRequest.aggregate([
    { $match: { courierPartner: { $in: partners.slice(0, 2) } } },
    { $group: { _id: { partner: '$courierPartner', status: '$status' }, n: { $sum: 1 } } },
  ]).explain('executionStats');
  expect(indexesIn(totals)).toContain('payment_request_courier');
  expect(exec(totals).totalDocsExamined).toBeLessThanOrEqual(40);
});
