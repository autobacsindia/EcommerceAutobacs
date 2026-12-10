/**
 * GET /api/v1/admin/to-pay — the admin's ONE list of everything to pay.
 *
 * Born from 2026-12-08: Accounts sent a customer's bank-transfer refund to the admin,
 * who looked under Payments → "To pay" and did not find it (that list held payment
 * requests only). Every queue the admin pays from must be in this list, with the same
 * rows its own screen shows, and the list must never pay or change anything.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import PaymentRequest from '../models/PaymentRequest.js';
import ReturnRequest from '../models/ReturnRequest.js';
import Order from '../models/Order.js';
import OrderExtraCharge from '../models/OrderExtraCharge.js';
import AffiliatePayout from '../models/AffiliatePayout.js';
import { summarize, PAGE_SIZE } from '../services/adminToPayService.js';
import * as dbHandler from './db-handler.js';

const PASSWORD = 'SecurePass123!';
const oid = () => new mongoose.Types.ObjectId();
const daysAgo = (n) => new Date(Date.now() - n * 864e5);

async function tokenFor(role, email) {
  await User.create({ name: role, email, passwordHash: await bcrypt.hash(PASSWORD, 4), role });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken;
}

// Raw inserts: the list reads what is stored, whatever wrote it.
let seq = 0;
const paymentRequest = (over = {}) => PaymentRequest.collection.insertOne({
  number: `PR-${String(++seq).padStart(4, '0')}`, kind: 'supplier', status: 'approved', team: 'procurement',
  requestedBy: oid(), requestedByName: 'Aromal', amount: 1000, currency: 'INR', category: 'supplier',
  payee: { name: 'Auto Connections', method: 'bank', accountNumber: '123456789012', ifsc: 'HDFC0000001' },
  orderNumber: '', customer: { name: '' }, approvedAt: daysAgo(1), createdAt: daysAgo(2), updatedAt: daysAgo(1), ...over,
});
const bankRefund = async (over = {}) => {
  const order = oid();
  await Order.collection.insertOne({ _id: order, status: 'returned', paymentStatus: 'paid', totalAmount: 11610, shippingAddress: { fullName: 'Amalek John' }, items: [], createdAt: daysAgo(30), updatedAt: daysAgo(3) });
  return ReturnRequest.collection.insertOne({
    order, status: 'received', inspection: { passed: true }, refund: { status: 'pending', finalAmount: 11610 }, payoutStatus: 'waiting_admin',
    payout: { accountName: 'Amalek John', accountNumber: 'ENCRYPTED-SECRET', accountLast4: '9354', ifsc: 'SIBL0000463', bankName: 'South Indian Bank', upiId: 'amalek@okaxis', amount: 11610, requestedByName: 'Fathima KA', requestedAt: daysAgo(1), rev: 1 },
    items: [], createdAt: daysAgo(20), updatedAt: daysAgo(1), ...over,
  });
};

describe('GET /api/v1/admin/to-pay', () => {
  let adminToken;
  beforeAll(() => dbHandler.connect());
  beforeEach(async () => { seq = 0; adminToken = await tokenFor('admin', 'tp-admin@example.com'); });
  afterEach(() => dbHandler.clearDatabase());
  afterAll(async () => {
    await dbHandler.closeDatabase();
    cronService?.shutdown?.();
    adaptiveThrottlingService?.shutdown?.();
  });

  const get = (token, query = '') => request(app).get(`/api/v1/admin/to-pay${query}`).set('Authorization', `Bearer ${token}`);

  it('needs a login, and an admin — never a 200 for anyone else', async () => {
    await request(app).get('/api/v1/admin/to-pay').expect(401);
    await get(await tokenFor('customer', 'tp-customer@example.com')).expect(403);
  });

  it('is empty, with a zero summary, when nothing waits', async () => {
    const res = await get(adminToken).expect(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.summary).toMatchObject({ count: 0, total: 0, byType: [] });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('lists the customer bank-transfer refund beside the payment requests (the 2026-12-08 miss), without bank details', async () => {
    await paymentRequest({ approvedAt: daysAgo(3) });
    await bankRefund();
    const res = await get(adminToken).expect(200);
    expect(res.body.items.map((r) => r.type)).toEqual(['supplier', 'refund_bank']); // newest created first
    const refund = res.body.items[1];
    expect(refund).toMatchObject({
      type: 'refund_bank', typeLabel: 'Customer refund — bank transfer', who: 'Amalek John', amount: 11610,
      status: 'to_pay', statusLabel: 'To pay',
    });
    expect(refund.detail).toContain('Sent by Fathima KA');
    // The account number, IFSC and UPI ID are served only by the pay screen itself.
    const wire = JSON.stringify(res.body);
    for (const secret of ['ENCRYPTED-SECRET', '9354', 'SIBL0000463', 'amalek@okaxis', '123456789012', 'HDFC0000001']) expect(wire).not.toContain(secret);
    expect(res.body.summary).toMatchObject({ count: 2, total: 12610 });
  });

  it('shows every queue the admin pays from, each under its own type', async () => {
    await paymentRequest();
    await paymentRequest({ kind: 'expense', category: 'other', payee: { name: 'Delhivery', method: 'upi' } });
    await paymentRequest({ kind: 'expense', category: 'reimbursement', reimbursement: { type: 'fuel', on: '2026-12-01' }, payee: { name: '', method: '' }, requestedByName: 'Akash' });
    await paymentRequest({ kind: 'expense', category: 'other', subscription: { item: oid(), number: 'SUB-0003', name: 'Zoho One', cycle: oid(), cycleDueDate: '2026-12-10' }, payee: { name: '', method: '' } });
    await bankRefund();
    // A whole-order refund waiting, and a cancelled item whose Razorpay refund failed.
    const customer = (await User.create({ name: 'Ravi Kumar', email: 'ravi@example.com', passwordHash: 'x', role: 'customer' }))._id;
    await Order.collection.insertOne({ _id: oid(), user: customer, status: 'cancelled', paymentStatus: 'paid', totalAmount: 2500, items: [], refundDetails: { status: 'pending', amount: 2500, requestedAt: daysAgo(2) }, createdAt: daysAgo(5), updatedAt: daysAgo(2) });
    const itemId = oid();
    await Order.collection.insertOne({
      _id: oid(), user: customer, status: 'processing', paymentStatus: 'paid', totalAmount: 4000, items: [{ _id: itemId, name: 'Wiper', quantity: 2, price: 400 }],
      cancellations: [{ _id: oid(), lines: [{ itemId, quantity: 1 }], cancelledAt: daysAgo(4), refund: { status: 'failed', productValuePaise: 40000, failureReason: 'Razorpay: insufficient balance' } }],
      createdAt: daysAgo(6), updatedAt: daysAgo(4),
    });
    await OrderExtraCharge.collection.insertOne({ order: oid(), orderNumber: '#AB12CD34', sequence: 2, customer: { name: 'Meera' }, amount: 750, status: 'paid', refund: { status: 'due', dueReason: 'Order cancelled' }, createdAt: daysAgo(3), updatedAt: daysAgo(1) });
    await OrderExtraCharge.collection.insertOne({ order: oid(), orderNumber: '#ZZ', sequence: 1, customer: { name: 'Done' }, amount: 100, status: 'paid', refund: { status: 'completed' }, createdAt: daysAgo(3), updatedAt: daysAgo(1) });
    await AffiliatePayout.collection.insertOne({ affiliate: oid(), status: 'processing', grossPaise: 100000, netPaise: 90000, createdAt: daysAgo(1), updatedAt: daysAgo(1) });
    await AffiliatePayout.collection.insertOne({ affiliate: oid(), status: 'paid', grossPaise: 5000, netPaise: 5000, createdAt: daysAgo(9), updatedAt: daysAgo(8) });

    const res = await get(adminToken).expect(200);
    const types = res.body.items.map((r) => r.type).sort();
    expect(types).toEqual(['affiliate', 'expense', 'refund_bank', 'refund_extra', 'refund_order', 'refund_order', 'reimbursement', 'subscription', 'supplier']);
    const of = (type, pick = () => true) => res.body.items.find((r) => r.type === type && pick(r));
    expect(of('refund_order', (r) => r.status === 'failed')).toMatchObject({ amount: 400, statusLabel: 'Failed — needs action', who: 'Ravi Kumar', detail: 'Wiper × 1', amountNote: 'Razorpay: insufficient balance' });
    expect(of('refund_order', (r) => r.status === 'to_pay')).toMatchObject({ amount: 2500, detail: 'Whole order' });
    expect(of('refund_extra')).toMatchObject({ amount: 750, who: 'Meera', ref: '#AB12CD34', detail: 'Extra 2 · Order cancelled' });
    expect(of('affiliate')).toMatchObject({ amount: 900 });
    expect(of('subscription')).toMatchObject({ who: 'Zoho One' });
    expect(res.body.summary.count).toBe(9);
    expect(res.body.summary.failed).toBe(1);
    expect(res.body.summary.byType.map((t) => [t.type, t.count])).toEqual([
      ['supplier', 1], ['expense', 1], ['reimbursement', 1], ['subscription', 1], ['refund_bank', 1], ['refund_order', 2], ['refund_extra', 1], ['affiliate', 1],
    ]);

    // One type narrows the rows; the summary stays the whole picture.
    const only = await get(adminToken, '?type=refund_order').expect(200);
    expect(only.body.items).toHaveLength(2);
    expect(only.body.summary.count).toBe(9);
    await get(adminToken, '?type=everything').expect(400);
  });

  it('keeps held money and not-yet-priced bills out of the total to send', async () => {
    await paymentRequest({ amount: 1200 });
    await paymentRequest({ amount: 2850, status: 'on_hold' });
    await paymentRequest({ amount: 0, currency: 'THB', foreignAmount: 22950 }); // rupees known only when paid
    await paymentRequest({ amount: 999, status: 'submitted' }); // not approved: not the admin's yet
    await paymentRequest({ amount: 500, status: 'paid' });
    const res = await get(adminToken).expect(200);
    expect(res.body.items).toHaveLength(3);
    expect(res.body.items.find((r) => r.status === 'on_hold')).toMatchObject({ amount: 2850, statusLabel: 'On hold' });
    const foreign = res.body.items.find((r) => r.amount === null);
    expect(foreign.amountNote).toMatch(/THB.*rupees known when paid/);
    expect(res.body.summary).toMatchObject({ count: 3, total: 1200, onHold: 1, onHoldTotal: 2850, unpriced: 1 });
  });

  it('leaves out refunds that are no longer the admin\'s to pay', async () => {
    await bankRefund({ payoutStatus: 'rejected' });
    await bankRefund({ payoutStatus: 'paid', refund: { status: 'completed', finalAmount: 11610 } });
    await bankRefund({ refund: { status: 'processing', finalAmount: 11610 } }); // being recorded right now
    expect((await get(adminToken).expect(200)).body.items).toEqual([]);
  });

  it('puts the newest record on top, by when it was created — not by how long it has waited', async () => {
    // The old request was approved only today; the new one was approved days ago.
    await paymentRequest({ number: 'PR-OLD', createdAt: daysAgo(9), approvedAt: daysAgo(0) });
    await paymentRequest({ number: 'PR-NEW', createdAt: daysAgo(1), approvedAt: daysAgo(1) });
    await paymentRequest({ number: 'PR-MID', createdAt: daysAgo(5), approvedAt: daysAgo(4) });
    const res = await get(adminToken).expect(200);
    expect(res.body.items.map((r) => r.ref)).toEqual(['PR-NEW', 'PR-MID', 'PR-OLD']);
  });

  it('pages by cursor without repeating or dropping a row, and refuses a bad cursor', async () => {
    const n = PAGE_SIZE + 7;
    // Same creation time on several rows: the key must break the tie.
    await Promise.all(Array.from({ length: n }, (_, i) => paymentRequest({ createdAt: daysAgo(10 - (i % 3)) })));
    const first = await get(adminToken).expect(200);
    expect(first.body.items).toHaveLength(PAGE_SIZE);
    expect(first.body.summary.count).toBe(n);
    const second = await get(adminToken, `?cursor=${first.body.nextCursor}`).expect(200);
    expect(second.body.items).toHaveLength(7);
    expect(second.body.nextCursor).toBeNull();
    expect(second.body.summary).toBeUndefined();
    const all = [...first.body.items, ...second.body.items];
    expect(new Set(all.map((r) => r.key)).size).toBe(n);
    // Newest first across the page break, too.
    for (let i = 1; i < all.length; i += 1) expect(all[i - 1].createdAt >= all[i].createdAt).toBe(true);
    await get(adminToken, '?cursor=not-a-cursor').expect(400);
    // A cursor from the old "longest waiting" order restarts the list instead of skipping rows.
    const oldShape = Buffer.from(JSON.stringify([all[0].createdAt, all[0].key])).toString('base64url');
    await get(adminToken, `?cursor=${oldShape}`).expect(400);
  });

  it('changes nothing: reading the list twice leaves every record as it was', async () => {
    await paymentRequest();
    await bankRefund();
    const before = [await PaymentRequest.collection.find().toArray(), await ReturnRequest.collection.find().toArray()];
    await get(adminToken).expect(200);
    await get(adminToken).expect(200);
    expect([await PaymentRequest.collection.find().toArray(), await ReturnRequest.collection.find().toArray()]).toEqual(before);
  });
});

describe('summarize', () => {
  it('adds rupees ready to send; counts held and unpriced apart', () => {
    expect(summarize([
      { type: 'supplier', status: 'to_pay', amount: 100.1 },
      { type: 'supplier', status: 'to_pay', amount: 200.2 },
      { type: 'supplier', status: 'on_hold', amount: 50 },
      { type: 'refund_order', status: 'failed', amount: null },
    ])).toMatchObject({
      count: 4, total: 300.3, onHold: 1, onHoldTotal: 50, failed: 1, unpriced: 1,
      byType: [{ type: 'supplier', count: 3, total: 300.3 }, { type: 'refund_order', count: 1, total: 0, unpriced: 1, failed: 1 }],
    });
  });
});
