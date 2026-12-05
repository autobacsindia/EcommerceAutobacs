/**
 * Bank-transfer return refunds paid by the admin (services/returnPayoutService.js), over
 * HTTP: Accounts sends the customer's bank details, the admin pays and records the UTR,
 * which runs the same offline refund as before — once.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
// Each test signs in five or six people inside the one-minute login window.
process.env.LOGIN_RATE_LIMIT_MAX = '1000';

const storageMock = {
  resourceTypeFor: () => 'image',
  putPrivateAsset: async ({ buffer, folder, basename }) => ({ publicId: `${folder}/${basename}`, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' }),
  deletePrivateAsset: async () => true,
  readPrivateAsset: async () => Buffer.alloc(1),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));
const asset = (raw, resourceType) => (raw?.publicId ? { publicId: raw.publicId, resourceType, bytes: 100, provider: 'r2' } : null);
jest.unstable_mockModule('../services/returnEvidence.js', () => {
  const m = {
    verifyVideo: async (raw) => asset(raw, 'video'),
    verifyProof: async (raw) => asset(raw, 'image'),
    verifyPhotos: async (raws) => (raws || []).map((r) => asset(r, 'image')).filter(Boolean),
    uploadTargets: async () => ({ provider: 'r2', folder: 'autobacs/returns/x', uploads: [] }),
    withSignedEvidence: async (rr) => ({ ...rr, video: null, proofOfPurchase: null, images: [] }),
  };
  return { ...m, default: m };
});

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: razorpayService } = await import('../services/razorpayService.js');
const { cleanBank } = await import('../services/returnPayoutService.js');

const BASE = '/api/v1';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 7)]);
const DAY = 24 * 60 * 60 * 1000;
const ACCOUNT = '50100123456789';

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); jest.restoreAllMocks(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `p${n}@autobacs.test`;
  const password = 'SecurePass123!';
  await User.create({ name: `User ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(password, 10), role, ...(staff && { staff: { active: true, isHead: false, ...staff } }) });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  return (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
}
const as = (token) => ({ Authorization: `Bearer ${token}` });

/** A bank-transfer order (no Razorpay payment), returned and passed inspection. */
async function passedReturn(price = 11610) {
  const line = new mongoose.Types.ObjectId();
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ _id: line, product: new mongoose.Types.ObjectId(), name: 'Seat cover', price, quantity: 1 }],
    shippingAddress: { fullName: 'Amalek', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: price, shippingCost: 0, totalAmount: price, status: 'delivered', paymentStatus: 'paid',
    deliveredAt: new Date(Date.now() - DAY),
  });
  const seller = await login('staff', { team: 'sales', isHead: true });
  const ops = await login('staff', { team: 'operations' });
  const raised = await request(app).post(`${BASE}/staff/returns`).set(as(seller)).send({
    orderId: String(order._id), description: 'Wrong colour', images: [{ publicId: 'autobacs/returns/x/p.jpg' }], video: { publicId: 'autobacs/returns/x/v.mp4' },
    items: [{ itemId: String(line), quantity: 1, reason: 'wrong_item' }],
  }).expect(201);
  const id = raised.body.return.id;
  await request(app).post(`${BASE}/staff/returns/${id}/review`).set(as(ops)).send({ decision: 'approve', destination: { kind: 'warehouse' } }).expect(200);
  await request(app).post(`${BASE}/staff/returns/${id}/pickup`).set(as(ops)).send({ provider: 'Delhivery', trackingNumber: 'DL1' }).expect(200);
  await request(app).post(`${BASE}/staff/returns/${id}/received`).set(as(ops)).send({}).expect(200);
  await request(app).post(`${BASE}/staff/returns/${id}/inspection`).set(as(ops))
    .field('passed', 'true').field('notes', 'Unused').field('disposition', 'resell')
    .attach('photo', JPEG, { filename: 'i.jpg', contentType: 'image/jpeg' }).expect(200);
  return { id, seller, ops, orderId: String(order._id) };
}

const bank = (extra = {}) => ({
  accountName: 'Amalek K', accountNumber: ACCOUNT, accountNumberConfirm: ACCOUNT, ifsc: 'HDFC0001234', bankName: 'HDFC Bank', ...extra,
});
const send = (token, id, body) => request(app).post(`${BASE}/staff/returns/${id}/payout`).set(as(token)).send(body);
const get = (token, id) => request(app).get(`${BASE}/staff/returns/${id}`).set(as(token));

describe('cleanBank', () => {
  it('accepts good details and refuses bad ones with a 400', () => {
    expect(cleanBank(bank({ ifsc: 'hdfc0001234 ', upiId: 'amalek@okhdfc' }))).toMatchObject({ ifsc: 'HDFC0001234', upiId: 'amalek@okhdfc' });
    for (const bad of [
      { ifsc: 'HDFC1001234' }, { ifsc: 'HDF0001234' }, { accountNumber: '12ab', accountNumberConfirm: '12ab' },
      { accountNumberConfirm: '50100123456780' }, { accountName: '' }, { bankName: '' }, { upiId: 'not a upi' },
    ]) {
      expect(() => cleanBank(bank(bad))).toThrow(expect.objectContaining({ statusCode: 400 }));
    }
  });
});

it('Accounts sends it, the admin sees it and pays it once; bank details stay with accounts and admin', async () => {
  const refundSpy = jest.spyOn(razorpayService, 'refundPayment');
  const { id, seller, ops } = await passedReturn();
  const accounts = await login('staff', { team: 'accounts' });
  const procurement = await login('staff', { team: 'procurement' });
  const admin = await login('admin');

  // Other teams can't send it; a bad IFSC is a 400; nothing is saved.
  expect((await send(procurement, id, { ...bank(), formKey: 'k0' })).status).toBe(403);
  expect((await send(ops, id, { ...bank(), formKey: 'k0' })).status).toBe(403);
  const badIfsc = await send(accounts, id, { ...bank({ ifsc: 'HDFC1234567' }), formKey: 'k0' });
  expect(badIfsc.status).toBe(400);
  expect(badIfsc.body.message).toMatch(/IFSC/);
  expect((await ReturnRequest.findById(id).lean()).payoutStatus).toBeUndefined();

  // A client amount is ignored; a double submit (same form) makes one request.
  const [a, b] = await Promise.all([
    send(accounts, id, { ...bank(), formKey: 'k1', amount: 1, expectedAmount: 11610 }),
    send(accounts, id, { ...bank(), formKey: 'k1', amount: 1, expectedAmount: 11610 }),
  ]);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  expect(a.body.payout).toMatchObject({ status: 'waiting_admin', amount: 11610, accountNumber: 'XXXXXXXX6789', ifsc: 'HDFC0001234', rev: 1 });
  const stored = await ReturnRequest.findById(id).select('+payout').lean();
  expect(stored.payout.accountNumber).not.toContain(ACCOUNT); // encrypted at rest
  expect(stored.timeline.filter((t) => /Sent to the admin/.test(t.note))).toHaveLength(1);

  // A different, stale screen: the amount it showed has moved.
  expect((await send(accounts, id, { ...bank(), formKey: 'k2', expectedAmount: 9000 })).status).toBe(409);

  // Accounts sees it masked; sales and operations see no bank details at all.
  const mine = await get(accounts, id).expect(200);
  expect(mine.body.return.payout).toMatchObject({ status: 'waiting_admin', accountNumber: 'XXXXXXXX6789', can: { pay: false, cancel: true } });
  expect(mine.body.return.stage).toBe('Waiting for admin payment');
  for (const other of [seller, ops]) {
    const res = await get(other, id).expect(200);
    expect(res.body.return.payout).toBeNull();
    expect(JSON.stringify(res.body)).not.toMatch(/HDFC0001234|6789|Amalek K/);
  }
  const list = await request(app).get(`${BASE}/staff/returns?queue=all`).set(as(ops)).expect(200);
  expect(JSON.stringify(list.body)).not.toMatch(/HDFC0001234|XXXXXXXX/);
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/reveal`).set(as(ops))).status).toBe(403);

  // While it waits, nobody refunds it another way.
  const direct = await request(app).post(`${BASE}/staff/returns/${id}/refund`).set(as(accounts))
    .send({ method: 'offline', offlineMethod: 'bank_transfer', reference: 'UTR1' });
  expect(direct.status).toBe(409);
  // Accounts can't pay it; only the admin does.
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(accounts)).send({ reference: 'UTR123456' })).status).toBe(403);

  // The admin's list, bell and the full number (no-store).
  const queue = await request(app).get(`${BASE}/staff/returns?queue=payout`).set(as(admin)).expect(200);
  expect(queue.body.returns.map((r) => r.id)).toEqual([id]);
  const bell = await request(app).get(`${BASE}/notifications/summary`).set(as(admin)).expect(200);
  expect(bell.body.items.find((i) => i.key === 'returns_payout')).toMatchObject({ count: 1 });
  const reveal = await request(app).post(`${BASE}/staff/returns/${id}/payout/reveal`).set(as(admin)).expect(200);
  expect(reveal.headers['cache-control']).toBe('private, no-store');
  expect(reveal.body.bank).toMatchObject({ accountNumber: ACCOUNT, ifsc: 'HDFC0001234' });

  // The admin presses Pay twice: one payout.
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(admin)).send({ reference: '' })).status).toBe(400);
  const [p1, p2] = await Promise.all([
    request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(admin)).send({ reference: 'UTR412345678901', paidAt: '2026-12-05', rev: 1 }),
    request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(admin)).send({ reference: 'UTR412345678901', paidAt: '2026-12-05', rev: 1 }),
  ]);
  expect([p1.status, p2.status].sort()).toEqual([200, 409]);
  const ok = p1.status === 200 ? p1 : p2;
  expect(ok.body.refund).toMatchObject({ amount: 11610, status: 'completed', method: 'offline' });
  const after = await ReturnRequest.findById(id).lean();
  expect(after.payoutStatus).toBe('paid');
  expect(after.refund).toMatchObject({ status: 'completed', method: 'offline', offlineMethod: 'bank_transfer', reference: 'UTR412345678901', finalAmount: 11610 });
  expect(after.timeline.filter((t) => t.status === 'refunded')).toHaveLength(1);
  expect(refundSpy).not.toHaveBeenCalled();

  // A third press, much later: still one payout.
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(admin)).send({ reference: 'UTR412345678901' })).status).toBe(409);
  expect((await request(app).get(`${BASE}/staff/returns?queue=payout`).set(as(admin))).body.returns).toEqual([]);
});

it('over ₹25,000: Accounts gets 403, the Accounts head may send it', async () => {
  const { id } = await passedReturn(30000);
  const accounts = await login('staff', { team: 'accounts' });
  const head = await login('staff', { team: 'accounts', isHead: true });
  const over = await send(accounts, id, { ...bank(), formKey: 'a' });
  expect(over.status).toBe(403);
  expect(over.body.message).toMatch(/accounts head/);
  expect((await send(head, id, { ...bank(), formKey: 'b' })).body.payout).toMatchObject({ amount: 30000, status: 'waiting_admin' });
});

it('the admin sends it back with a reason; Accounts edits, resends and cancels', async () => {
  const { id } = await passedReturn();
  const accounts = await login('staff', { team: 'accounts' });
  const admin = await login('admin');
  const first = await send(accounts, id, { ...bank(), formKey: 'f1' });
  expect(first.body).toMatchObject({ success: true });

  // Edit before payment: stale rev refused, current rev lands (rev 2).
  expect((await send(accounts, id, { ...bank({ ifsc: 'SBIN0001234' }), formKey: 'f2', rev: 7 })).status).toBe(409);
  const edited = await send(accounts, id, { ...bank({ ifsc: 'SBIN0001234', bankName: 'SBI' }), formKey: 'f2', rev: 1 }).expect(200);
  expect(edited.body.payout).toMatchObject({ ifsc: 'SBIN0001234', rev: 2 });
  // The admin paying the version they no longer see is refused.
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(admin)).send({ reference: 'UTR99999', rev: 1 })).status).toBe(409);

  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/reject`).set(as(accounts)).send({ reason: 'no' })).status).toBe(403);
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/reject`).set(as(admin)).send({ reason: '' })).status).toBe(400);
  const rejected = await request(app).post(`${BASE}/staff/returns/${id}/payout/reject`).set(as(admin))
    .send({ reason: 'Name does not match the bank' }).expect(200);
  expect(rejected.body.payout).toMatchObject({ status: 'rejected', rejectReason: 'Name does not match the bank' });
  const seen = await get(accounts, id).expect(200);
  expect(seen.body.return.payout).toMatchObject({ status: 'rejected', rejectReason: 'Name does not match the bank' });
  expect(seen.body.return.can.refund).toBe(true);

  await send(accounts, id, { ...bank({ accountName: 'Amalek Kumar' }), formKey: 'f3' }).expect(200);
  const cancelled = await request(app).post(`${BASE}/staff/returns/${id}/payout/cancel`).set(as(accounts)).send({}).expect(200);
  expect(cancelled.body.payout.status).toBe('cancelled');
  expect((await request(app).post(`${BASE}/staff/returns/${id}/payout/pay`).set(as(admin)).send({ reference: 'UTR99999' })).status).toBe(409);
  expect((await ReturnRequest.findById(id).lean()).refund.status).toBe('pending');
});
