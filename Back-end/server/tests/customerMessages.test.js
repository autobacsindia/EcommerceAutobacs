/**
 * "Messages sent to customers" — the record written on every send, and the page API.
 *
 * The invariants:
 *   - every customer email leaves ONE row: sent, failed (with why) or skipped (with why);
 *   - a retried send updates that row — never a second row, and a sent row stays sent;
 *   - recording never breaks a send, and stores no message body;
 *   - mail that is not for a customer (no `track`) is not recorded;
 *   - WhatsApp rows carry who they were for;
 *   - only admins and marketing staff can read the history (everyone else 401 / 403);
 *   - filters narrow correctly, and the list is a keyset page with no repeats or gaps.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import Order from '../models/Order.js';
import NotificationLog from '../models/NotificationLog.js';
import notificationLogRepository from '../repositories/notificationLogRepository.js';
import emailHandler from '../services/emailHandler.js';
import { emailTrack, recordEmail, outcomeOf, orderRefOf } from '../services/customerMessageLog.js';
import {
  listCustomerMessages, periodRange, orderClause, customerClause, plainReason,
} from '../services/customerMessageService.js';
import { emailOrderStatusUpdate } from '../services/orderStatusEmailService.js';
import { sendOrderWhatsApp } from '../services/whatsapp/orderWhatsAppService.js';
import { _resetWhatsAppWarning } from '../config/whatsapp.js';
import { buildIndexes, backfillWho, INDEXES } from '../scripts/create-customer-message-indexes.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';
const auth = (r, token) => (token ? r.set('Authorization', `Bearer ${token}`) : r);

let n = 0;
async function makeUser(role, staff) {
  n += 1;
  const email = `cmsg${n}@autobacs.test`;
  const user = await User.create({
    name: `Person ${n}`, email, role, phone: '9000000000', passwordHash: await bcrypt.hash(PASSWORD, 4),
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return { user, token: cookie.split(';')[0].slice('accessToken='.length) };
}

const seedOrder = (over = {}) => Order.create({
  user: new mongoose.Types.ObjectId(),
  guestEmail: 'asha@example.com',
  items: [{ product: new mongoose.Types.ObjectId(), name: 'Wax', price: 500, quantity: 2 }],
  shippingAddress: {
    fullName: 'Asha K', phone: '98765 43210', addressLine1: '1 Road',
    city: 'Kochi', state: 'Kerala', postalCode: '682001',
  },
  subtotal: 1000, totalAmount: 1000,
  status: 'processing', paymentStatus: 'paid',
  whatsappOptIn: true, whatsappOptInBy: 'customer', whatsappOptInAt: new Date(),
  ...over,
});

let rowNo = 0;
/** A log row written straight to the collection (the page only reads). */
const seedRow = (over = {}) => {
  rowNo += 1;
  return NotificationLog.create({
    notificationId: `seed:${rowNo}`,
    type: 'email',
    event: 'order_shipped',
    recipient: `c${rowNo}@example.com`,
    status: 'success',
    provider: 'zeptomail',
    customerName: `Customer ${rowNo}`,
    ...over,
  });
};

/** Put the real handler in "on" mode with a provider that never touches the network. */
const saved = {};
function fakeProvider(impl) {
  const sendEmail = jest.fn(impl || (async () => ({ MessageID: 'zm-1' })));
  emailHandler.isEnabled = true;
  emailHandler.client = { sendEmail };
  emailHandler.fromEmail = 'noreply@autobacs.test';
  emailHandler.retryAttempts = 1;
  return sendEmail;
}

const WA_ENV = ['WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'FRONTEND_URL', 'WHATSAPP_TEST_RECIPIENTS', 'EMAIL_REDIRECT_TO'];
const savedEnv = {};

beforeAll(async () => {
  await dbHandler.connect();
  await NotificationLog.syncIndexes();
  Object.assign(saved, {
    isEnabled: emailHandler.isEnabled, client: emailHandler.client,
    fromEmail: emailHandler.fromEmail, retryAttempts: emailHandler.retryAttempts,
  });
  for (const k of WA_ENV) savedEnv[k] = process.env[k];
});
beforeEach(() => {
  delete process.env.EMAIL_REDIRECT_TO;
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  Object.assign(emailHandler, saved);
  for (const k of WA_ENV) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  await dbHandler.clearDatabase();
});
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

// ── Recording an email ────────────────────────────────────────────────────────

describe('every customer email leaves one row', () => {
  test('sent: who, what, the provider id — and never the body', async () => {
    fakeProvider(async () => ({ MessageID: 'zm-42' }));
    const order = await seedOrder();
    const result = await emailHandler.sendEmail({
      to: 'Asha@Example.com', subject: 'Your order has shipped', text: 'SECRET BODY 4821', html: '<p>SECRET BODY 4821</p>',
      track: emailTrack('order_shipped', { order, key: 'shipped' }),
    });
    expect(result.success).toBe(true);

    const rows = await NotificationLog.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'email', event: 'order_shipped', status: 'success', provider: 'zeptomail', providerId: 'zm-42',
      recipient: 'asha@example.com', customerName: 'Asha K', customerEmail: 'asha@example.com',
      customerPhone: '+919876543210', orderRef: orderRefOf(order._id), attemptCount: 1,
    });
    expect(String(rows[0].orderId)).toBe(String(order._id));
    expect(rows[0].metadata.subject).toBe('Your order has shipped');
    expect(JSON.stringify(rows[0])).not.toContain('SECRET BODY');
  });

  test('failed: the provider said no — the row says failed and why', async () => {
    fakeProvider(async () => { throw Object.assign(new Error('Recipient address is inactive'), { statusCode: 422 }); });
    const result = await emailHandler.sendEmail({ to: 'a@example.com', subject: 'S', text: 't', track: emailTrack('welcome', {}) });
    expect(result.success).toBe(false);
    const [row] = await NotificationLog.find().lean();
    expect(row.status).toBe('failed');
    expect(row.errorMessage).toMatch(/inactive/);
  });

  test('skipped: email switched off, or an address we never mail', async () => {
    emailHandler.isEnabled = false;
    await emailHandler.sendEmail({ to: 'a@example.com', subject: 'S', text: 't', track: emailTrack('welcome', {}) });
    fakeProvider();
    await emailHandler.sendEmail({ to: 'ravi@staff.autobacs.invalid', subject: 'S', text: 't', track: emailTrack('welcome', {}) });

    const rows = await NotificationLog.find().sort({ createdAt: 1 }).lean();
    expect(rows.map((r) => r.status)).toEqual(['skipped', 'skipped']);
    expect(rows[0].errorMessage).toMatch(/switched off/);
    expect(rows[1].errorMessage).toMatch(/no mailbox/);
  });

  test('a retry updates the same row: failed → sent is ONE row, and sent stays sent', async () => {
    const order = await seedOrder();
    const track = () => emailTrack('order_shipped', { order, key: 'shipped:parcel1' });
    const mail = { to: 'asha@example.com', subject: 'Shipped', text: 't' };

    fakeProvider(async () => { throw Object.assign(new Error('Service unavailable'), { statusCode: 503 }); });
    await emailHandler.sendEmail({ ...mail, track: track() });
    expect(await NotificationLog.find().lean()).toMatchObject([{ status: 'failed', attemptCount: 1 }]);

    fakeProvider(async () => ({ MessageID: 'zm-2' }));
    await emailHandler.sendEmail({ ...mail, track: track() });
    expect(await NotificationLog.find().lean()).toMatchObject([{ status: 'success', attemptCount: 2, providerId: 'zm-2', errorMessage: null }]);

    // A second run after success (a duplicate job), and a later failure: still one sent row.
    await emailHandler.sendEmail({ ...mail, track: track() });
    fakeProvider(async () => { throw Object.assign(new Error('boom'), { statusCode: 500 }); });
    await emailHandler.sendEmail({ ...mail, track: track() });
    const rows = await NotificationLog.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'success', attemptCount: 2, providerId: 'zm-2' });
  });

  test('two different messages for one order are two rows', async () => {
    fakeProvider();
    const order = await seedOrder();
    await emailHandler.sendEmail({ to: 'a@example.com', subject: 'A', text: 't', track: emailTrack('order_shipped', { order, key: 'shipped' }) });
    await emailHandler.sendEmail({ to: 'a@example.com', subject: 'B', text: 't', track: emailTrack('order_delivered', { order, key: 'delivered' }) });
    expect(await NotificationLog.countDocuments()).toBe(2);
  });

  test('mail that is not for a customer (no track) is not recorded', async () => {
    fakeProvider();
    await emailHandler.sendEmail({ to: 'head@example.com', subject: 'Admin alert', text: 't' });
    expect(await NotificationLog.countDocuments()).toBe(0);
  });

  test('recording can never break or fail a send', async () => {
    fakeProvider();
    jest.spyOn(notificationLogRepository, 'recordAttempt').mockRejectedValue(new Error('mongo is down'));
    const result = await emailHandler.sendEmail({ to: 'a@example.com', subject: 'S', text: 't', track: emailTrack('welcome', {}) });
    expect(result.success).toBe(true);
    expect(await recordEmail(emailTrack('welcome', {}), { to: 'a@example.com', result })).toBe('failed');
    // A bad event name is refused by the schema — and still does not throw.
    expect(await recordEmail({ event: 'not-a-real-event', key: '' }, { to: 'a@example.com', result })).toBe('failed');
  });

  test('outcomeOf reads the handler result', () => {
    expect(outcomeOf({ success: true })).toEqual({ status: 'success', errorMessage: null });
    expect(outcomeOf({ success: false, skipped: true, error: 'x' })).toEqual({ status: 'skipped', errorMessage: 'x' });
    expect(outcomeOf({ success: false, fallbackToConsole: true }).status).toBe('skipped');
    expect(outcomeOf({ success: false, error: 'nope' })).toEqual({ status: 'failed', errorMessage: 'nope' });
    expect(outcomeOf(undefined).status).toBe('failed');
  });

  test('the real order status email is recorded with its once-only key', async () => {
    const sendEmail = fakeProvider();
    const order = await seedOrder({ status: 'delivered', deliveredAt: new Date() });
    const res = await emailOrderStatusUpdate(String(order._id), 'delivered');
    expect(res.status).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const rows = await NotificationLog.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'email', event: 'order_delivered', status: 'success', customerName: 'Asha K', recipient: 'asha@example.com' });
    // Already notified: the service does not send again, so no second row either.
    expect((await emailOrderStatusUpdate(String(order._id), 'delivered')).status).toBe('skipped');
    expect(await NotificationLog.countDocuments()).toBe(1);
  });
});

describe('WhatsApp rows carry who they were for', () => {
  test('sent and skipped rows both have the name, phone and order number', async () => {
    Object.assign(process.env, {
      WHATSAPP_MODE: 'live', WHATSAPP_PROVIDER: 'meta', WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      WHATSAPP_ACCESS_TOKEN: 'test-token', FRONTEND_URL: 'https://shop.example',
    });
    delete process.env.WHATSAPP_TEST_RECIPIENTS;
    _resetWhatsAppWarning();
    const send = jest.fn(async () => ({ messageId: 'wamid.1' }));

    const yes = await seedOrder();
    const no = await seedOrder({ whatsappOptIn: false });
    expect((await sendOrderWhatsApp(String(yes._id), 'confirmed', {}, { send })).status).toBe('sent');
    expect((await sendOrderWhatsApp(String(no._id), 'confirmed', {}, { send })).status).toBe('no-consent');
    expect(send).toHaveBeenCalledTimes(1);

    const rows = await NotificationLog.find({ type: 'whatsapp' }).sort({ createdAt: 1 }).lean();
    expect(rows.map((r) => r.status)).toEqual(['success', 'skipped']);
    for (const r of rows) {
      expect(r).toMatchObject({ customerName: 'Asha K', customerPhone: '+919876543210', customerEmail: 'asha@example.com' });
      expect(r.orderRef).toBe(orderRefOf(r.orderId));
    }
  });
});

// ── Who may read ──────────────────────────────────────────────────────────────

describe('GET /customer-messages — role check', () => {
  test('signed out 401; customers and other teams 403; admin and marketing 200', async () => {
    await seedRow();
    expect((await request(app).get(`${BASE}/customer-messages`)).status).toBe(401);

    const customer = await makeUser('customer');
    const sales = await makeUser('staff', { team: 'sales' });
    const accounts = await makeUser('staff', { team: 'accounts', isHead: true });
    const developer = await makeUser('staff', { team: 'developer' });
    const offboarded = await makeUser('staff', { team: 'marketing', active: false });
    for (const who of [customer, sales, accounts, developer, offboarded]) {
      const res = await auth(request(app).get(`${BASE}/customer-messages`), who.token);
      expect(res.status).toBe(403);
      expect(res.body.messages).toBeUndefined();
    }

    const admin = await makeUser('admin');
    const marketing = await makeUser('staff', { team: 'marketing' });
    for (const who of [admin, marketing]) {
      const res = await auth(request(app).get(`${BASE}/customer-messages`), who.token);
      expect(res.status).toBe(200);
      expect(res.body.messages).toHaveLength(1);
      expect(res.headers['cache-control']).toMatch(/no-store/);
    }
  });
});

describe('GET /customer-messages/email-status — the "emails not sending" banner', () => {
  test('same guard as the history; admins see the state, never cached', async () => {
    expect((await request(app).get(`${BASE}/customer-messages/email-status`)).status).toBe(401);
    const sales = await makeUser('staff', { team: 'sales' });
    expect((await auth(request(app).get(`${BASE}/customer-messages/email-status`), sales.token)).status).toBe(403);

    const admin = await makeUser('admin');
    const res = await auth(request(app).get(`${BASE}/customer-messages/email-status`), admin.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, creditExhausted: expect.any(Boolean) });
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });
});

// ── Filters, counts, pages ────────────────────────────────────────────────────

const at = (iso) => new Date(iso);
const ids = (page) => page.messages.map((m) => m.id);

describe('filters', () => {
  let order;
  beforeEach(async () => {
    order = await seedOrder();
    await seedRow({ notificationId: 'a', createdAt: at('2026-12-07T05:00:00Z'), type: 'email', event: 'order_shipped', status: 'success',
      recipient: 'asha@example.com', customerName: 'Asha K', customerPhone: '+919876543210', orderId: order._id, orderRef: orderRefOf(order._id) });
    await seedRow({ notificationId: 'b', createdAt: at('2026-12-07T06:00:00Z'), type: 'whatsapp', event: 'order_shipped', status: 'failed',
      provider: 'waplify', recipient: '+919876543210', customerName: 'Asha K', customerPhone: '+919876543210',
      orderId: order._id, orderRef: orderRefOf(order._id), errorMessage: 'Template not approved' });
    await seedRow({ notificationId: 'c', createdAt: at('2026-12-06T10:00:00Z'), type: 'whatsapp', event: 'order_confirmed', status: 'skipped',
      provider: 'waplify', recipient: '(none)', customerName: 'Binu Thomas', errorMessage: 'Customer did not agree to WhatsApp updates for this order' });
    await seedRow({ notificationId: 'd', createdAt: at('2026-11-20T10:00:00Z'), type: 'email', event: 'welcome', status: 'success',
      recipient: 'binu@example.com', customerName: 'Binu Thomas', customerEmail: 'binu@example.com' });
    // A legacy SMS row is not a customer message this page shows.
    await seedRow({ notificationId: 'sms', type: 'sms', provider: 'twilio', recipient: '+919000000000' });
  });

  const names = async (query) => (await listCustomerMessages(query)).messages.map((m) => m.id).length;

  test('newest first by default; oldest first on request; SMS rows never appear', async () => {
    const page = await listCustomerMessages({});
    expect(page.messages.map((m) => m.at.toISOString())).toEqual([
      '2026-12-07T06:00:00.000Z', '2026-12-07T05:00:00.000Z', '2026-12-06T10:00:00.000Z', '2026-11-20T10:00:00.000Z',
    ]);
    const oldest = await listCustomerMessages({ sort: 'oldest' });
    expect(ids(oldest)).toEqual([...ids(page)].reverse());
    // An unknown sort is the default, not an error.
    expect((await listCustomerMessages({ sort: 'price' })).sort).toBe('newest');
  });

  test('channel, status and message type', async () => {
    expect(await names({ channel: 'email' })).toBe(2);
    expect(await names({ channel: 'whatsapp' })).toBe(2);
    expect(await names({ channel: 'sms' })).toBe(4); // not a channel here → ignored
    expect(await names({ status: 'failed' })).toBe(1);
    expect(await names({ status: 'skipped' })).toBe(1);
    expect(await names({ status: 'sent' })).toBe(2);
    expect(await names({ type: 'order_shipped' })).toBe(2);
    expect(await names({ type: 'welcome', channel: 'whatsapp' })).toBe(0);
  });

  test('customer: email, phone (any way it is typed) and part of a name', async () => {
    expect(await names({ q: 'ASHA@example.com' })).toBe(1);
    expect(await names({ q: 'binu@example.com' })).toBe(1);
    expect(await names({ q: '98765 43210' })).toBe(2);
    expect(await names({ q: '+91-9876543210' })).toBe(2);
    expect(await names({ q: 'binu' })).toBe(2);
    expect(await names({ q: 'thom' })).toBe(2);
    expect(await names({ q: 'nobody' })).toBe(0);
    // Regex characters are text, not a pattern.
    expect(await names({ q: '.*' })).toBe(0);
  });

  test('order number: AB-…, the 8 characters alone, or the full id', async () => {
    const ref = orderRefOf(order._id);
    expect(await names({ order: ref })).toBe(2);
    expect(await names({ order: ref.toLowerCase() })).toBe(2);
    expect(await names({ order: ref.slice(3) })).toBe(2);
    expect(await names({ order: String(order._id) })).toBe(2);
    expect(await names({ order: 'AB-00000000' })).toBe(0);
    expect(await names({ order: 'rubbish' })).toBe(0);
  });

  test('day, month and date range are India-time days', async () => {
    expect(await names({ day: '2026-12-07' })).toBe(2);
    expect(await names({ day: '2026-12-06' })).toBe(1);
    expect(await names({ month: '2026-12' })).toBe(3);
    expect(await names({ month: '2026-11' })).toBe(1);
    expect(await names({ from: '2026-11-01', to: '2026-12-06' })).toBe(2);
    expect(await names({ from: '2026-12-07' })).toBe(2);
    // Bad dates are ignored, not a crash and not "nothing".
    expect(await names({ day: '2026-02-31', month: '2026-13' })).toBe(4);
  });

  test('a row just after India midnight belongs to the new India day', async () => {
    await seedRow({ notificationId: 'night', createdAt: at('2026-12-07T18:45:00Z') }); // 00:15 IST on the 8th
    expect(await names({ day: '2026-12-08' })).toBe(1);
    expect(await names({ day: '2026-12-07' })).toBe(2);
  });

  test('"Failed today": status + day together', async () => {
    const page = await listCustomerMessages({ status: 'failed', day: '2026-12-07' });
    expect(page.messages).toHaveLength(1);
    expect(page.messages[0]).toMatchObject({ channel: 'whatsapp', status: 'failed', typeLabel: 'Shipped' });
    expect(page.messages[0].reason).toMatch(/template was refused/i);
    expect(page.messages[0].detail).toBe('Template not approved');
  });

  test('counts are for the chosen period and do not narrow when a status is picked', async () => {
    const all = await listCustomerMessages({});
    expect(all.counts).toEqual({ sent: 2, failed: 1, skipped: 1, retrying: 0, test: 0, total: 4 });
    const day = await listCustomerMessages({ day: '2026-12-07', status: 'failed' });
    expect(day.counts).toMatchObject({ sent: 1, failed: 1, skipped: 0, total: 2 });
    expect(day.messages).toHaveLength(1);
  });

  test('the first page says from when each channel has history', async () => {
    const page = await listCustomerMessages({});
    expect(page.historyFrom.email.toISOString()).toBe('2026-11-20T10:00:00.000Z');
    expect(page.historyFrom.whatsapp.toISOString()).toBe('2026-12-06T10:00:00.000Z');
    expect(page.historyDays).toBe(90);
    expect(page.types.find((t) => t.value === 'welcome')).toEqual({ value: 'welcome', label: 'Welcome' });
  });

  test('a row shows customer, order and what it was about', async () => {
    const page = await listCustomerMessages({ q: 'asha@example.com' });
    expect(page.messages[0]).toMatchObject({
      channel: 'email', status: 'sent', reason: null, to: 'asha@example.com',
      customer: { name: 'Asha K', email: 'asha@example.com', phone: '+919876543210' },
      order: { id: String(order._id), ref: orderRefOf(order._id) },
    });
    const skipped = (await listCustomerMessages({ status: 'skipped' })).messages[0];
    expect(skipped.to).toBeNull();
    expect(skipped.reason).toBe('Customer did not agree to WhatsApp updates for this order');
  });

  test('a row written before customer details were stored still shows them, read from the order', async () => {
    await dbHandler.clearDatabase();
    const u = await User.create({ name: 'Old Customer', email: 'old@example.com', role: 'customer', phone: '9111111111', passwordHash: 'x' });
    const o = await seedOrder({ user: u._id });
    await NotificationLog.create({ notificationId: 'legacy', type: 'whatsapp', event: 'order_confirmed', status: 'success', provider: 'waplify', recipient: '+919876543210', orderId: o._id, userId: u._id });
    const [m] = (await listCustomerMessages({})).messages;
    expect(m.customer).toMatchObject({ id: String(u._id), name: 'Asha K', email: 'old@example.com', phone: '+919876543210' });
    expect(m.order).toEqual({ id: String(o._id), ref: orderRefOf(o._id) });
  });
});

describe('cursor pages', () => {
  test('120 rows, many at the same instant: 50 + 50 + 20, no repeat, no gap', async () => {
    const same = at('2026-12-01T10:00:00Z');
    await NotificationLog.insertMany(Array.from({ length: 120 }, (_, i) => ({
      notificationId: `p:${i}`, type: i % 2 ? 'email' : 'whatsapp', event: 'order_shipped', recipient: `p${i}@example.com`,
      status: 'success', provider: 'zeptomail', createdAt: i < 80 ? same : at(`2026-12-02T10:00:${String(i - 80).padStart(2, '0')}Z`),
    })));
    const seen = [];
    let cursor;
    const sizes = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await listCustomerMessages(cursor ? { cursor } : {});
      sizes.push(page.messages.length);
      seen.push(...ids(page));
      // Counts and history come with the first page only.
      expect(Boolean(page.counts)).toBe(!cursor);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(sizes).toEqual([50, 50, 20]);
    expect(new Set(seen).size).toBe(120);
  });

  test('exactly one page: no next cursor; empty: an empty list; a broken cursor starts again', async () => {
    expect(await listCustomerMessages({})).toMatchObject({ messages: [], nextCursor: null, counts: { total: 0 } });
    await NotificationLog.insertMany(Array.from({ length: 50 }, (_, i) => ({
      notificationId: `q:${i}`, type: 'email', event: 'welcome', recipient: 'q@example.com', status: 'success', provider: 'zeptomail',
    })));
    const page = await listCustomerMessages({});
    expect(page.messages).toHaveLength(50);
    expect(page.nextCursor).toBeNull();
    expect((await listCustomerMessages({ cursor: 'not-a-cursor' })).messages).toHaveLength(50);
  });

  test('a cursor keeps its filters: page 2 of "failed" holds only failed rows', async () => {
    await NotificationLog.insertMany(Array.from({ length: 130 }, (_, i) => ({
      notificationId: `f:${i}`, type: 'email', event: 'welcome', recipient: 'f@example.com',
      status: i % 2 ? 'failed' : 'success', provider: 'zeptomail', errorMessage: i % 2 ? 'x' : undefined,
    })));
    const one = await listCustomerMessages({ status: 'failed' });
    const two = await listCustomerMessages({ status: 'failed', cursor: one.nextCursor });
    expect(one.messages).toHaveLength(50);
    expect(two.messages).toHaveLength(15);
    expect([...one.messages, ...two.messages].every((m) => m.status === 'failed')).toBe(true);
  });

  test('the list is served by the notification_recent index, in order (no in-memory sort)', async () => {
    await seedRow();
    const plan = await NotificationLog.find({ type: { $in: ['email', 'whatsapp'] } }).sort({ createdAt: -1, _id: -1 }).limit(51).explain('queryPlanner');
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toContain('notification_recent');
    expect(text).not.toContain('"SORT"');
  });
});

// ── Pure helpers ──────────────────────────────────────────────────────────────

describe('helpers', () => {
  test('periodRange: day wins over month wins over from/to; December rolls into January', () => {
    expect(periodRange({})).toBeNull();
    expect(periodRange({ day: '2026-12-07', month: '2026-11' }).$gte.toISOString()).toBe('2026-12-06T18:30:00.000Z');
    const dec = periodRange({ month: '2026-12' });
    expect(dec.$gte.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(dec.$lt.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(periodRange({ month: '2026-00' })).toBeNull();
  });

  test('orderClause and customerClause', () => {
    expect(orderClause('')).toBeNull();
    expect(orderClause('ab-1a2b3c4d')).toEqual({ orderRef: 'AB-1A2B3C4D' });
    // An order number that itself starts with AB keeps all 8 characters.
    for (const typed of ['ABFDCBF9', 'AB-ABFDCBF9', 'ABABFDCBF9', 'ab abfdcbf9']) {
      expect(orderClause(typed)).toEqual({ orderRef: 'AB-ABFDCBF9' });
    }
    expect(customerClause('  ')).toBeNull();
    expect(customerClause('9876543210').$or[0].recipient.$in).toEqual(['+919876543210']);
  });

  test('plainReason: nothing for a sent row, plain words for the rest', () => {
    expect(plainReason({ type: 'email' }, 'sent')).toEqual({ reason: null, detail: null });
    expect(plainReason({ type: 'email', errorMessage: 'Invalid recipient email: x' }, 'failed').reason).toMatch(/not a valid address/);
    expect(plainReason({ type: 'email', errorMessage: 'TM_9999 odd thing' }, 'failed').reason).toBe('The email was not accepted: TM_9999 odd thing');
    expect(plainReason({ type: 'whatsapp' }, 'retrying').reason).toMatch(/tried again/);
    expect(plainReason({ type: 'whatsapp' }, 'failed').reason).toBe('No reason was recorded.');
  });
});

// ── The index + backfill script ───────────────────────────────────────────────

describe('scripts/create-customer-message-indexes.js', () => {
  test('dry run builds nothing; --apply builds the four indexes; a second run is a no-op', async () => {
    expect(INDEXES.map(([, o]) => o.name).sort()).toEqual(['notification_cust_phone', 'notification_order_ref', 'notification_recent', 'notification_recipient']);
    await NotificationLog.collection.dropIndexes();
    const log = jest.fn();
    expect((await buildIndexes({ apply: false, log })).every(([, s]) => s === 'would build')).toBe(true);
    expect((await NotificationLog.collection.indexes()).map((i) => i.name)).toEqual(['_id_']);
    expect((await buildIndexes({ apply: true, log })).every(([, s]) => s === 'built')).toBe(true);
    expect((await buildIndexes({ apply: true, log })).every(([, s]) => s === 'already there')).toBe(true);
    await NotificationLog.syncIndexes();
  });

  test('backfill: dry run changes nothing; --apply fills old WhatsApp rows only, once', async () => {
    const o = await seedOrder();
    await NotificationLog.create({ notificationId: 'old-wa', type: 'whatsapp', event: 'order_confirmed', status: 'success', provider: 'waplify', recipient: '+919876543210', orderId: o._id });
    await NotificationLog.create({ notificationId: 'new-wa', type: 'whatsapp', event: 'order_confirmed', status: 'success', provider: 'waplify', recipient: '+919876543210', orderId: o._id, orderRef: 'AB-KEEPTHIS', customerName: 'Keep Me' });
    await seedRow({ notificationId: 'mail' });
    const log = jest.fn();

    expect(await backfillWho({ apply: false, log })).toEqual({ rows: 1, updated: 0 });
    expect((await NotificationLog.findOne({ notificationId: 'old-wa' }).lean()).orderRef).toBeUndefined();

    expect(await backfillWho({ apply: true, log })).toEqual({ rows: 1, updated: 1 });
    expect(await NotificationLog.findOne({ notificationId: 'old-wa' }).lean()).toMatchObject({ orderRef: orderRefOf(o._id), customerName: 'Asha K', customerPhone: '+919876543210' });
    expect(await NotificationLog.findOne({ notificationId: 'new-wa' }).lean()).toMatchObject({ orderRef: 'AB-KEEPTHIS', customerName: 'Keep Me' });
    expect(await backfillWho({ apply: true, log })).toEqual({ rows: 0, updated: 0 });
  });
});
