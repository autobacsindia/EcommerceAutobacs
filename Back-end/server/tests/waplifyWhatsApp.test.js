/**
 * WhatsApp order updates through Waplify — client, config and the send path, against
 * a real database. Waplify itself is never called: `fetch` is replaced.
 *
 * What is proved here:
 *   • the Waplify request is exactly the documented shape (URL, Bearer key, digits-only
 *     phone, positional body_data) and its errors are classified for retry;
 *   • WHATSAPP_MODE: unset → shadow; shadow needs no API key, sends nothing and logs
 *     what would have gone out; live without a key is off; off is off;
 *   • every event maps to its template and variables (incl. the two new ones);
 *   • the same event twice sends once; a transient failure is retried, and on the
 *     last attempt is recorded as failed and never re-sent;
 *   • an opted-out (STOP) number gets nothing; the daily cap stops sends;
 *   • an email failure does not block WhatsApp;
 *   • the staff status line reads what was recorded.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const emailResult = { value: { success: true } };
jest.unstable_mockModule('../services/emailHandler.js', () => {
  const sendOrderStatusUpdate = async () => emailResult.value;
  return { default: { sendOrderStatusUpdate } };
});

const added = [];
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => ({ add: async (name, data, opts) => { added.push({ name, data, opts }); } }),
  enqueueNotification: () => {},
}));

const { default: Order } = await import('../models/Order.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: WhatsAppOptOut } = await import('../models/WhatsAppOptOut.js');
const {
  sendOrderWhatsApp, buildTemplateParams, orderRef, enqueueOrderWhatsApp, WHATSAPP_JOB,
} = await import('../services/whatsapp/orderWhatsAppService.js');
const { emailOrderStatusUpdate } = await import('../services/orderStatusEmailService.js');
const { sendWaplifyTemplate } = await import('../services/whatsapp/waplifyClient.js');
const { getWhatsAppConfig, getWhatsAppMode, getWhatsAppProvider, _resetWhatsAppWarning } = await import('../config/whatsapp.js');
const { toE164India } = await import('../utils/identity.js');
const { _resetDailyMemory, istDay } = await import('../services/whatsapp/dailyLimit.js');
const { handleReply, keywordOf } = await import('../services/whatsapp/optOutService.js');
const { getOrderWhatsAppStatus, shapeRow } = await import('../services/whatsapp/whatsappStatusService.js');

const ENV_KEYS = [
  'WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WAPLIFY_API_KEY', 'WAPLIFY_BASE_URL', 'WAPLIFY_WABA_PHONE_ID',
  'WHATSAPP_DAILY_LIMIT', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_TEST_RECIPIENTS',
  'FRONTEND_URL', 'REDIS_URL', 'QUEUE_REDIS_URL',
];
const savedEnv = {};
const KEY = 'wapl_test_SECRET_KEY';

const live = () => {
  process.env.WHATSAPP_MODE = 'live';
  process.env.WAPLIFY_API_KEY = KEY;
};

const seedOrder = (over = {}) => Order.create({
  user: new mongoose.Types.ObjectId(),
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

/** A fake Waplify on global fetch: records each request, answers success. */
let fetchCalls;
let fetchReply;
const okReply = () => ({
  ok: true, status: 200,
  json: async () => ({ status: 'success', message: 'Message sent successfully', message_id: `wamid.${fetchCalls.length}` }),
});
const errReply = (status, json = {}) => () => ({ ok: false, status, json: async () => json });

beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k]; });
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.FRONTEND_URL = 'https://shop.example';
  _resetWhatsAppWarning();
  _resetDailyMemory();
  added.length = 0;
  emailResult.value = { success: true };
  fetchCalls = [];
  fetchReply = okReply;
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
    fetchCalls.push({ url, init, body: JSON.parse(init.body) });
    await new Promise((r) => setTimeout(r, 5));
    return fetchReply();
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all([Order.deleteMany({}), NotificationLog.deleteMany({}), WhatsAppOptOut.deleteMany({})]);
  jest.restoreAllMocks();
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

// ── Client ─────────────────────────────────────────────────────────────────────

describe('sendWaplifyTemplate', () => {
  const cfg = { apiKey: KEY, baseUrl: 'https://server.waplify.io' };
  const msg = { to: '+919876543210', template: 'order_shipped', params: ['Asha\nK', 'AB-1'], contactName: 'Asha K' };

  it('posts the documented shape and returns the message id', async () => {
    const res = await sendWaplifyTemplate(msg, cfg);
    expect(res).toEqual({ messageId: 'wamid.1' });
    const [call] = fetchCalls;
    expect(call.url).toBe('https://server.waplify.io/api/v1/messages/send');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(call.body).toEqual({
      template_name: 'order_shipped',
      contact_phone: '919876543210',
      contact_name: 'Asha K',
      body_data: { 1: 'Asha K', 2: 'AB-1' },
    });
  });

  it('sends waba_phone_id only when configured', async () => {
    await sendWaplifyTemplate(msg, { ...cfg, wabaPhoneId: 'P1' });
    expect(fetchCalls[0].body.waba_phone_id).toBe('P1');
  });

  it.each([
    [429, true], [500, true], [503, true],
    [400, false], [404, false], [401, false], [403, false],
  ])('HTTP %i → transient %s', async (status, transient) => {
    fetchReply = errReply(status, { error: 'x', message: 'Template \'order_shipped\' is not approved. Status: PENDING' });
    const err = await sendWaplifyTemplate(msg, cfg).catch((e) => e);
    expect(err.name).toBe('WhatsAppSendError');
    expect(err.transient).toBe(transient);
    expect(err.httpStatus).toBe(status);
  });

  it('a 401 never echoes anything back, and the key never appears in the error', async () => {
    fetchReply = errReply(401, { message: `bad key ${KEY}` });
    const err = await sendWaplifyTemplate(msg, cfg).catch((e) => e);
    expect(err.message).toMatch(/refused the API key/);
    expect(err.message).not.toContain(KEY);
  });

  it('a rejection whose body fields are objects gives a readable reason, never [object Object]', async () => {
    fetchReply = errReply(422, { message: { error: 'template_name is required' } });
    let err = await sendWaplifyTemplate(msg, cfg).catch((e) => e);
    expect(err.message).not.toContain('[object Object]');
    expect(err.message).toContain('template_name is required');
    expect(err.transient).toBe(false);

    fetchReply = errReply(422, { detail: [{ loc: ['body', 'contact_phone'], msg: 'field required' }] });
    err = await sendWaplifyTemplate(msg, cfg).catch((e) => e);
    expect(err.message).toContain('body.contact_phone: field required');

    fetchReply = errReply(422, { message: { code: 131008 } });
    err = await sendWaplifyTemplate(msg, cfg).catch((e) => e);
    expect(err.message).toContain('{"code":131008}');
  });

  it('a non-auth error body that echoes the key has it scrubbed', async () => {
    fetchReply = errReply(400, { message: `bad request for ${KEY}` });
    const err = await sendWaplifyTemplate(msg, cfg).catch((e) => e);
    expect(err.message).not.toContain(KEY);
    expect(err.message).toContain('[key]');
  });

  it('a network error is transient; a 200 without a message id is not success', async () => {
    global.fetch.mockImplementationOnce(async () => { throw new Error('ECONNRESET'); });
    expect((await sendWaplifyTemplate(msg, cfg).catch((e) => e)).transient).toBe(true);
    fetchReply = () => ({ ok: true, status: 200, json: async () => ({ status: 'error' }) });
    expect((await sendWaplifyTemplate(msg, cfg).catch((e) => e)).name).toBe('WhatsAppSendError');
  });
});

// ── Config ─────────────────────────────────────────────────────────────────────

describe('mode and provider', () => {
  it('defaults: shadow + waplify, and shadow needs no API key', () => {
    expect(getWhatsAppMode()).toBe('shadow');
    expect(getWhatsAppProvider()).toBe('waplify');
    const cfg = getWhatsAppConfig(toE164India);
    expect(cfg).toMatchObject({ mode: 'shadow', provider: 'waplify', dailyLimit: 2000 });
    expect(cfg.apiKey).toBeUndefined();
    expect(cfg.templates.extra_paid).toBe('extra_payment_received');
    expect(cfg.templates.invoice_ready).toBe('gst_invoice_sent');
  });

  it('an unknown mode is treated as shadow, never live', () => {
    process.env.WHATSAPP_MODE = 'LIVEE';
    process.env.WAPLIFY_API_KEY = KEY;
    expect(getWhatsAppConfig(toE164India).mode).toBe('shadow');
  });

  it('off → null; live without a key → null with one warning; live with a key → on', () => {
    process.env.WHATSAPP_MODE = 'off';
    expect(getWhatsAppConfig(toE164India)).toBeNull();
    process.env.WHATSAPP_MODE = 'live';
    expect(getWhatsAppConfig(toE164India)).toBeNull();
    expect(getWhatsAppConfig(toE164India)).toBeNull();
    expect(console.warn.mock.calls.filter(([m]) => /WAPLIFY_API_KEY not set/.test(m))).toHaveLength(1);
    process.env.WAPLIFY_API_KEY = KEY;
    expect(getWhatsAppConfig(toE164India)).toMatchObject({ mode: 'live', apiKey: KEY, baseUrl: 'https://server.waplify.io' });
  });

  it('a bad daily limit falls back to 2000', () => {
    process.env.WHATSAPP_DAILY_LIMIT = '-3';
    expect(getWhatsAppConfig(toE164India).dailyLimit).toBe(2000);
  });
});

// ── Template variables ─────────────────────────────────────────────────────────

describe('event → template variables', () => {
  const order = {
    _id: new mongoose.Types.ObjectId('64b7f0c2a1b2c3d4e5f60718'),
    shippingAddress: { fullName: 'Asha K' },
    totalAmount: 1234.5,
  };
  const ref = 'AB-E5F60718';

  it('extra payment received: name, THIS extra\'s amount, ref, what it was for', () => {
    expect(buildTemplateParams(order, 'extra_paid', { amount: 1200, detail: 'Fitting charges' }))
      .toEqual(['Asha K', '1,200', ref, 'Fitting charges']);
  });

  it('extra payment with no amount builds nothing (never the order total)', () => {
    expect(buildTemplateParams(order, 'extra_paid', { detail: 'x' })).toBeNull();
  });

  it('GST invoice sent: name, invoice number, ref', () => {
    expect(buildTemplateParams(order, 'invoice_ready', { detail: 'INV-42' })).toEqual(['Asha K', 'INV-42', ref]);
  });
});

// ── Send path ──────────────────────────────────────────────────────────────────

describe('live sends through Waplify', () => {
  beforeEach(live);

  it('sends the confirmed template with the right variables and logs it', async () => {
    const order = await seedOrder();
    const res = await sendOrderWhatsApp(order._id, 'confirmed');
    expect(res).toEqual({ status: 'sent', messageId: 'wamid.1' });
    expect(fetchCalls[0].body).toMatchObject({
      template_name: 'order_confirmed_v2',
      contact_phone: '919876543210',
      body_data: { 1: 'Asha K', 2: '1,000', 3: orderRef(order), 4: 'https://shop.example/track' },
    });
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row).toMatchObject({ provider: 'waplify', status: 'success', providerId: 'wamid.1', event: 'order_confirmed' });
  });

  it.each([
    ['extra_paid', { occurrence: 'x1', amount: 500, detail: 'Fitting' }, 'extra_payment_received', 'order_extra_payment_received'],
    ['invoice_ready', { occurrence: 1, detail: 'INV-9' }, 'gst_invoice_sent', 'gst_invoice_sent'],
    ['delivered', {}, 'order_delivered', 'order_delivered'],
    ['cancelled', {}, 'order_cancelled', 'order_cancelled'],
  ])('%s → template %s', async (status, opts, template, logEvent) => {
    const order = await seedOrder();
    expect((await sendOrderWhatsApp(order._id, status, opts)).status).toBe('sent');
    expect(fetchCalls[0].body.template_name).toBe(template);
    expect((await NotificationLog.findOne({ orderId: order._id }).lean()).event).toBe(logEvent);
  });

  it('the same event twice (a retry, or two jobs at once) sends one message', async () => {
    const order = await seedOrder();
    await Promise.all([
      sendOrderWhatsApp(order._id, 'extra_paid', { occurrence: 'x1', amount: 500 }),
      sendOrderWhatsApp(order._id, 'extra_paid', { occurrence: 'x1', amount: 500 }),
    ]);
    const again = await sendOrderWhatsApp(order._id, 'extra_paid', { occurrence: 'x1', amount: 500 });
    expect(again.status).toBe('skipped');
    expect(fetchCalls).toHaveLength(1);
    // A different extra on the same order is its own message.
    await sendOrderWhatsApp(order._id, 'extra_paid', { occurrence: 'x2', amount: 300 });
    expect(fetchCalls).toHaveLength(2);
  });

  it('a transient failure is retried; on the last attempt it is marked failed and never re-sent', async () => {
    const order = await seedOrder();
    fetchReply = errReply(503);

    await expect(sendOrderWhatsApp(order._id, 'shipped')).rejects.toThrow(/HTTP 503/);
    let row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row.status).toBe('retrying');
    expect((await Order.findById(order._id).lean()).whatsappNotified).toEqual([]);

    const last = await sendOrderWhatsApp(order._id, 'shipped', { finalAttempt: true });
    expect(last.status).toBe('failed');
    row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row.status).toBe('failed');
    expect(row.errorMessage).toMatch(/HTTP 503/);

    fetchReply = okReply;
    expect((await sendOrderWhatsApp(order._id, 'shipped')).status).toBe('skipped');
    expect(fetchCalls).toHaveLength(2);
    expect(await NotificationLog.countDocuments({ orderId: order._id })).toBe(1);
  });

  it('a template Waplify rejects is failed at once, with the reason, not retried', async () => {
    const order = await seedOrder();
    fetchReply = errReply(400, { error: 'bad_request', message: "Template 'order_shipped' is not approved. Status: PENDING" });
    expect((await sendOrderWhatsApp(order._id, 'shipped')).status).toBe('failed');
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row.errorMessage).toMatch(/not approved/);
  });

  it('an opted-out number gets nothing, and staff see why', async () => {
    const order = await seedOrder();
    await handleReply('919876543210', 'Stop', 'waplify');
    expect((await sendOrderWhatsApp(order._id, 'shipped')).status).toBe('opted-out');
    expect(fetchCalls).toHaveLength(0);
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row).toMatchObject({ status: 'skipped', errorMessage: 'Customer replied STOP on WhatsApp' });
    // START turns it back on.
    await handleReply('+91 98765 43210', 'START', 'waplify');
    expect((await sendOrderWhatsApp(order._id, 'shipped')).status).toBe('sent');
  });

  it('no consent / bad number are skipped with a reason, nothing sent', async () => {
    const a = await seedOrder({ whatsappOptIn: false });
    const b = await seedOrder();
    await Order.updateOne({ _id: b._id }, { $set: { 'shippingAddress.phone': '0484 2345678' } });
    expect((await sendOrderWhatsApp(a._id, 'shipped')).status).toBe('no-consent');
    expect((await sendOrderWhatsApp(b._id, 'shipped')).status).toBe('bad-phone');
    expect(fetchCalls).toHaveLength(0);
    expect((await NotificationLog.findOne({ orderId: b._id }).lean()).errorMessage).toMatch(/No valid Indian mobile/);
  });

  it('the daily cap stops sends once reached', async () => {
    process.env.WHATSAPP_DAILY_LIMIT = '1';
    const a = await seedOrder();
    const b = await seedOrder();
    expect((await sendOrderWhatsApp(a._id, 'shipped')).status).toBe('sent');
    expect((await sendOrderWhatsApp(b._id, 'shipped')).status).toBe('daily-limit');
    expect(fetchCalls).toHaveLength(1);
    expect((await NotificationLog.findOne({ orderId: b._id }).lean()).errorMessage).toBe('Daily WhatsApp limit reached');
  });

  it('an email failure does not block the WhatsApp message', async () => {
    const order = await seedOrder({ guestEmail: 'asha@example.com' });
    emailResult.value = { success: false, retryable: false, error: 'credits exhausted' };
    await emailOrderStatusUpdate(String(order._id), 'delivered').catch(() => {});
    expect((await sendOrderWhatsApp(order._id, 'delivered')).status).toBe('sent');
  });
});

describe('shadow mode', () => {
  it('sends nothing, logs what would have gone out, and does not block going live later', async () => {
    const order = await seedOrder();
    const res = await sendOrderWhatsApp(order._id, 'confirmed');
    expect(res.status).toBe('shadow');
    expect(fetchCalls).toHaveLength(0);
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row).toMatchObject({ status: 'shadow', metadata: { template: 'order_confirmed_v2', mode: 'shadow' } });
    expect(row.metadata.params).toEqual(['Asha K', '1,000', orderRef(order), 'https://shop.example/track']);
    expect((await Order.findById(order._id).lean()).whatsappNotified || []).toEqual([]);

    // Same event again in shadow: still one row.
    await sendOrderWhatsApp(order._id, 'confirmed');
    expect(await NotificationLog.countDocuments({ orderId: order._id })).toBe(1);

    live();
    expect((await sendOrderWhatsApp(order._id, 'confirmed')).status).toBe('sent');
    expect(fetchCalls).toHaveLength(1);
  });

  it('off mode queues nothing; shadow queues the job', () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.WHATSAPP_MODE = 'off';
    enqueueOrderWhatsApp('64b7f0c2a1b2c3d4e5f60718', 'shipped');
    expect(added.filter((j) => j.name === WHATSAPP_JOB)).toHaveLength(0);
    process.env.WHATSAPP_MODE = 'shadow';
    enqueueOrderWhatsApp('64b7f0c2a1b2c3d4e5f60718', 'extra_paid', { occurrence: 'x1', amount: 500, detail: 'Fitting' });
    const job = added.find((j) => j.name === WHATSAPP_JOB);
    expect(job.data).toEqual({ orderId: '64b7f0c2a1b2c3d4e5f60718', status: 'extra_paid', occurrence: 'x1', amount: 500, detail: 'Fitting' });
    expect(job.opts).toMatchObject({ jobId: 'wa|64b7f0c2a1b2c3d4e5f60718|extra_paid|x1', attempts: 5 });
  });
});

// ── Opt-out keywords ─────────────────────────────────────────────────────────────

describe('STOP / START replies', () => {
  it.each([['STOP', 'STOP'], [' stop. ', 'STOP'], ['Unsubscribe!', 'UNSUBSCRIBE'], ['opt out', 'OPT OUT']])(
    '%p → %p', (text, word) => expect(keywordOf(text)).toBe(word));

  it('only a bare keyword counts — not a sentence, not "cancel"', async () => {
    expect(await handleReply('919876543210', 'stop sending the wrong part please', 'waplify')).toBe('ignored');
    expect(await handleReply('919876543210', 'Cancel', 'waplify')).toBe('ignored');
    expect(await WhatsAppOptOut.countDocuments()).toBe(0);
  });

  it('a second STOP keeps the first date', async () => {
    await handleReply('919876543210', 'STOP', 'waplify');
    const first = (await WhatsAppOptOut.findById('+919876543210').lean()).optedOutAt;
    await handleReply('919876543210', 'STOP', 'meta');
    expect((await WhatsAppOptOut.findById('+919876543210').lean()).optedOutAt).toEqual(first);
  });
});

// ── Staff status line ──────────────────────────────────────────────────────────

describe('staff order page status', () => {
  it('lists each message with its state and reason, and masks the number', async () => {
    live();
    const order = await seedOrder();
    await sendOrderWhatsApp(order._id, 'confirmed');
    fetchReply = errReply(400, { message: 'Template not approved' });
    await sendOrderWhatsApp(order._id, 'shipped');

    const status = await getOrderWhatsAppStatus(String(order._id));
    expect(status).toMatchObject({ mode: 'live', provider: 'waplify', consent: true, optedOut: false });
    const byLabel = Object.fromEntries(status.messages.map((m) => [m.label, m]));
    expect(byLabel['Order confirmed']).toMatchObject({ state: 'sent', reason: null, to: '…3210' });
    expect(byLabel.Shipped).toMatchObject({ state: 'failed' });
    expect(byLabel.Shipped.reason).toMatch(/Template not approved/);
    expect(JSON.stringify(status)).not.toContain('9876543210');
  });

  it('a delivery failure reported later shows as failed', () => {
    expect(shapeRow({ _id: 'x', event: 'order_shipped', status: 'success', deliveryStatus: 'failed', errorMessage: '131026 undeliverable' }))
      .toMatchObject({ state: 'failed', reason: '131026 undeliverable' });
  });

  it('a malformed or unknown order id is null (404)', async () => {
    expect(await getOrderWhatsAppStatus('nope')).toBeNull();
    expect(await getOrderWhatsAppStatus(String(new mongoose.Types.ObjectId()))).toBeNull();
  });
});

describe('istDay', () => {
  it('rolls over at midnight India time, not UTC', () => {
    expect(istDay(new Date('2026-12-04T18:29:00Z'))).toBe('2026-12-04');
    expect(istDay(new Date('2026-12-04T18:31:00Z'))).toBe('2026-12-05');
  });
});
