/**
 * GET /staff/orders/:id/order-summary — the staff panel's "Download summary".
 *
 * Who may download (anyone who can already open the order in the panel), the
 * paid-only rule, the file it returns, and that it changes nothing on the order.
 */

import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const { summaryFileName } = await import('../services/invoiceService.js');

const BASE = '/api/v1';

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `s${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({ name: `User ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(password, 10), role, ...(staff && { staff: { active: true, isHead: false, ...staff } }) });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { token, id: user._id };
}

async function order({ paid = true, salesUser } = {}) {
  const o = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Snorkel', price: 30000, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 30000, totalAmount: 30000, status: 'awaiting_payment', paymentStatus: 'pending',
    ...(salesUser && { salesUser }),
  });
  if (paid) {
    await orderStatusService.updateOrderStatus(String(o._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  }
  return Order.findById(o._id).lean();
}

const as = ({ token }) => ({ Authorization: `Bearer ${token}` });
const binary = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };
const get = (o, who) => {
  const r = request(app).get(`${BASE}/staff/orders/${o._id}/order-summary`);
  return (who ? r.set(as(who)) : r).buffer(true).parse(binary);
};

it('gives the GTM seller the summary PDF of their paid order, as a private download', async () => {
  const lead = await login('staff', { team: 'sales' });
  const o = await order({ salesUser: lead.id });
  const res = await get(o, lead);
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toMatch(/application\/pdf/);
  expect(res.headers['content-disposition']).toBe(`attachment; filename="${summaryFileName(o)}"`);
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
});

it('lets admin, marketing, the GTM head and the order teams download a paid order', async () => {
  const o = await order(); // a website order: no seller
  for (const who of [
    await login('admin'),
    await login('staff', { team: 'marketing' }),
    await login('staff', { team: 'sales', isHead: true }),
    await login('staff', { team: 'accounts' }),
    await login('staff', { team: 'procurement' }),
    await login('staff', { team: 'operations' }),
  ]) {
    expect((await get(o, who)).status).toBe(200);
  }
});

it('answers 404 to staff who cannot open the order, and keeps customers and anonymous callers out', async () => {
  const lead = await login('staff', { team: 'sales' });
  const otherLead = await login('staff', { team: 'sales' });
  const mine = await order({ salesUser: lead.id });
  const website = await order();

  expect((await get(mine, otherLead)).status).toBe(404); // another seller's order
  expect((await get(website, lead)).status).toBe(404); // a website order a lead never sees
  expect((await get(website, await login('staff', { team: 'developer' }))).status).toBe(404);
  expect((await get(website, await login('staff', { team: 'hr' }))).status).toBe(404);
  expect((await get(website, await login('customer'))).status).toBe(403);
  expect([401, 403]).toContain((await get(website)).status);
});

it('refuses an unpaid order with a clear message', async () => {
  const lead = await login('staff', { team: 'sales' });
  const o = await order({ paid: false, salesUser: lead.id });
  const res = await request(app).get(`${BASE}/staff/orders/${o._id}/order-summary`).set(as(lead));
  expect(res.status).toBe(409);
  expect(res.body.message).toBe('The order summary is available once payment is confirmed');
});

it('rejects a malformed id', async () => {
  const admin = await login('admin');
  const res = await request(app).get(`${BASE}/staff/orders/not-an-id/order-summary`).set(as(admin));
  expect(res.status).toBe(400);
});

it('sends nothing and changes nothing on the order', async () => {
  const admin = await login('admin');
  const o = await order();
  const before = await Order.findById(o._id).lean();
  expect((await get(o, admin)).status).toBe(200);
  const after = await Order.findById(o._id).lean();
  expect(after.updatedAt).toEqual(before.updatedAt);
  expect(after.invoiceEmailedAt ?? null).toEqual(before.invoiceEmailedAt ?? null);
  expect(after.invoiceNumber ?? null).toEqual(before.invoiceNumber ?? null);
});
