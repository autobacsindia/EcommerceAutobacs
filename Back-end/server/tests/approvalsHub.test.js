/**
 * The Approvals tab summary (GET /approvals/summary): who sees which kind of
 * approval, and that each count is the queue's own "waiting" rows.
 *
 * Owner, 2026-12-12: the admin sees every approval; the Marketing head sees only
 * what the owning services already let them decide — never more.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import BankTransfer from '../models/BankTransfer.js';
import PaymentRequest from '../models/PaymentRequest.js';
import SalesQuotation from '../models/SalesQuotation.js';
import GoogleReviewSubmission from '../models/GoogleReviewSubmission.js';
import Reel from '../models/Reel.js';
import { SECTIONS } from '../services/approvalsHubService.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function signIn(role, staff) {
  n += 1;
  const email = `approvals${n}@autobacs.test`;
  const user = await User.create({
    name: `Person ${n}`, email, role, phone: '9000000000', passwordHash: await bcrypt.hash(PASSWORD, 4),
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return { token: cookie.split(';')[0].slice('accessToken='.length), user };
}

const summary = (token) => request(app).get(`${BASE}/approvals/summary`).set('Authorization', `Bearer ${token}`);
const keys = (res) => res.body.sections.map((s) => s.key);
const section = (res, key) => res.body.sections.find((s) => s.key === key);
// Raw inserts: only the fields each queue's "waiting" filter reads.
// A unique id created `secondsAgo` (the id's timestamp is what "oldest" reads).
const oid = (secondsAgo = 0) => {
  const time = (Math.floor(Date.now() / 1000) - secondsAgo).toString(16).padStart(8, '0');
  return new mongoose.Types.ObjectId(time + new mongoose.Types.ObjectId().toHexString().slice(8));
};
const insert = (Model, docs) => Model.collection.insertMany(docs.map((d) => ({ _id: oid(), ...d })));

/** Every kind the Marketing head may decide today (and nothing else). */
const MARKETING_HEAD_KINDS = ['customer_decisions', 'google_reviews', 'order_claims', 'task_dates', 'leave'];

describe('Approvals summary: who sees what', () => {
  it('signed out → 401; a customer → 403', async () => {
    await request(app).get(`${BASE}/approvals/summary`).expect(401);
    const { token } = await signIn('customer');
    await summary(token).expect(403);
  });

  it('the admin gets every kind of approval except on-order bookings, which only Accounts decides', async () => {
    const { token } = await signIn('admin');
    const res = await summary(token).expect(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(keys(res)).toEqual(SECTIONS.map((s) => s.key).filter((k) => k !== 'on_order'));
  });

  it('the Marketing head gets only what they may decide — no money, no orders, no reels', async () => {
    const { token } = await signIn('staff', { team: 'marketing', isHead: true });
    const res = await summary(token).expect(200);
    expect(keys(res)).toEqual(MARKETING_HEAD_KINDS);
    for (const k of ['payments', 'bank_transfers', 'discounts', 'extra_charges', 'price_corrections', 'ship_before_payment', 'reels']) {
      expect(keys(res)).not.toContain(k);
    }
  });

  it('a marketing member (not the head) decides none of these', async () => {
    const { token } = await signIn('staff', { team: 'marketing' });
    expect(keys(await summary(token).expect(200))).toEqual([]);
  });

  it('Accounts gets the money queues but not the admin-only ones', async () => {
    const { token } = await signIn('staff', { team: 'accounts' });
    const k = keys(await summary(token).expect(200));
    expect(k).toEqual(expect.arrayContaining(['bank_transfers', 'payments', 'extra_charges', 'price_corrections', 'supplier_credit', 'return_refunds']));
    expect(k).not.toContain('return_payouts');
    expect(k).not.toContain('reels');
    expect(k).not.toContain('discounts');
  });
});

describe('Approvals summary: counts', () => {
  it('counts only the waiting rows, and dates the oldest one', async () => {
    const { token } = await signIn('admin');
    const oldestId = oid(3 * 24 * 3600);
    await BankTransfer.collection.insertMany([
      { _id: oldestId, status: 'pending' },
      { _id: oid(60), status: 'pending' },
      { _id: oid(), status: 'confirmed' },
    ]);
    await insert(PaymentRequest, [{ status: 'submitted', number: 'PR-1' }, { status: 'approved', number: 'PR-2' }]);
    await insert(SalesQuotation, [
      { status: 'open', number: 'Q-1', discountApproval: { status: 'pending' } },
      { status: 'open', number: 'Q-2', discountApproval: { status: 'approved' } },
    ]);
    await insert(Reel, [{ status: 'pending' }]);
    const res = await summary(token).expect(200);
    expect(section(res, 'bank_transfers')).toMatchObject({ count: 2, href: '/admin/bank-transfers' });
    expect(new Date(section(res, 'bank_transfers').oldestAt).getTime()).toBe(oldestId.getTimestamp().getTime());
    expect(section(res, 'payments').count).toBe(1);
    expect(section(res, 'discounts').count).toBe(1);
    expect(section(res, 'reels').count).toBe(1);
    expect(section(res, 'extra_charges')).toMatchObject({ count: 0, oldestAt: null });
    // Computed queues are opened, not counted.
    expect(section(res, 'customer_decisions').count).toBeNull();
    expect(res.body.total).toBe(5);
  });

  it("the Marketing head's Google reviews leave out their own submission", async () => {
    const { token, user } = await signIn('staff', { team: 'marketing', isHead: true });
    await insert(GoogleReviewSubmission, [
      { status: 'pending', submittedBy: new mongoose.Types.ObjectId() },
      { status: 'pending', submittedBy: user._id },
      { status: 'verified', submittedBy: new mongoose.Types.ObjectId() },
    ]);
    const res = await summary(token).expect(200);
    expect(section(res, 'google_reviews')).toMatchObject({ count: 1, href: '/team/google-reviews' });
  });
});
