/**
 * Telling the customer where their order ships from, once procurement confirms it.
 *
 * What must hold:
 *   - one message per real change, on every channel, however often a job or the sweep runs;
 *   - nothing for a confirm that is no longer true (corrected, supplier changed, cancelled,
 *     already sent), and nothing while the switch is off — even for a job already queued;
 *   - switching the feature on messages nobody;
 *   - no supplier name, address or id in any message.
 * Nothing real is sent: the email provider is a fake, the queue is captured.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const enqueued = [];
const mockQueue = { add: (name, data, opts) => { enqueued.push({ name, data, opts }); return Promise.resolve({}); } };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getSearchSyncQueue: () => mockQueue,
  getMediaQueue: () => mockQueue, enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const { orderProgressEmail } = await import('../utils/orderProgressEmail.js');
const sent = [];
let providerFails = false;
jest.unstable_mockModule('../services/emailHandler.js', () => {
  const ok = async () => ({ success: true });
  const sendOrderProgress = async (args) => {
    if (providerFails) return { success: false, error: 'ZeptoMail 503' };
    sent.push(orderProgressEmail(args));
    return { success: true };
  };
  return { default: new Proxy({ sendOrderProgress }, { get: (t, k) => (k in t ? t[k] : ok) }) };
});

const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');
const wf = await import('../services/teamWorkflowService.js');
const { confirmShipsFrom } = await import('../services/shipsFromService.js');
const { shipsFromForCustomer } = await import('../services/shipsFromView.js');
const { emailOrderProgress, runCustomerProgressSweep, PROGRESS_EMAIL_JOB, SHIPS_FROM_DELAY_MS } = await import('../services/orderProgressService.js');
const { sendOrderPush, buildOrderPushMessage, ORDER_PUSH_JOB } = await import('../services/appPush/orderPush.js');
const { sendOrderWhatsApp, WHATSAPP_JOB } = await import('../services/whatsapp/orderWhatsAppService.js');
const { orderConfirmationEmail } = await import('../utils/emailTemplates.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const flag = async (enabled) => {
  await FeatureFlag.updateOne({ app: 'storefront', key: 'ships-from' }, { $set: { enabled } }, { upsert: true });
  await cacheService.delete(featureCacheKey('storefront'));
};
const WA_ENV = { WHATSAPP_MODE: 'live', WHATSAPP_PROVIDER: 'meta', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'test-token' };
const saved = Object.fromEntries(['REDIS_URL', 'FRONTEND_URL', 'WHATSAPP_TEMPLATE_SHIPS_FROM', 'WHATSAPP_TEST_RECIPIENTS', ...Object.keys(WA_ENV)].map((k) => [k, process.env[k]]));
afterAll(() => Object.entries(saved).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; }));

let n = 0;
let proc;
beforeEach(async () => {
  process.env.REDIS_URL = 'redis://localhost:6379';
  process.env.FRONTEND_URL = 'https://shop.example';
  Object.assign(process.env, WA_ENV);
  delete process.env.WHATSAPP_TEMPLATE_SHIPS_FROM;
  delete process.env.WHATSAPP_TEST_RECIPIENTS;
  providerFails = false;
  for (const m of ['warn', 'log', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
  await flag(true);
  proc = await User.create({
    name: 'Proc', email: `proc${++n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role: 'staff', staff: { team: 'procurement', active: true },
  });
  enqueued.length = 0;
  sent.length = 0;
});
afterEach(async () => {
  await Promise.all([Order, User, FeatureFlag].map((M) => M.deleteMany({})));
  await cacheService.delete(featureCacheKey('storefront'));
  jest.restoreAllMocks();
});

async function paidOrder(names = ['Seat cover']) {
  const customer = await User.create({ name: 'Asha', email: `asha${++n}@example.test`, passwordHash: 'x' });
  const order = await Order.create({
    user: customer._id,
    items: names.map((name) => ({ product: new mongoose.Types.ObjectId(), name, price: 5000, quantity: 1 })),
    shippingAddress: { fullName: 'Asha K', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 5000 * names.length, totalAmount: 5000 * names.length, status: 'awaiting_payment', paymentStatus: 'pending',
    whatsappOptIn: true, whatsappOptInBy: 'customer', whatsappOptInAt: new Date(),
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', {
    isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' },
  });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}
const buy = (o, supplierName, i = 0) => wf.setStock(proc, String(o._id), String(o.items[i]._id), { stock: 'ordered', supplierName }, req);
const change = async (o, supplierName) => {
  const fresh = await Order.findById(o._id).lean();
  const l = fresh.workflow.lines[0];
  await Order.updateOne({ _id: o._id }, { $set: { 'workflow.lines.0.supplierName': supplierName, ...(l.parts?.length ? { 'workflow.lines.0.parts.0.supplierName': supplierName } : {}) } });
};
const confirm = (o, supplierName, city, rev = null, i = 0) => confirmShipsFrom(proc, String(o._id), { rev, places: [{ itemId: String(o.items[i]._id), supplierName, city }] }, req);
const jobs = (name = PROGRESS_EMAIL_JOB) => enqueued.filter((j) => j.name === name && (j.data.kind || j.data.status) === 'ships_from');
const email = (o, rev) => emailOrderProgress(String(o._id), 'ships_from', { stage: String(rev) });
const push = (o, rev) => sendOrderPush(String(o._id), 'ships_from', { occurrence: String(rev) });

test('a confirm queues one email and one app alert, a few minutes later; the same answer again queues nothing', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  expect(jobs()).toEqual([]); // choosing a supplier tells nobody
  await confirm(o, 'Sharma Traders', 'Delhi');
  await confirm(o, 'Sharma Traders', 'Delhi', 1);
  expect(jobs()).toEqual([{ name: PROGRESS_EMAIL_JOB, data: { orderId: String(o._id), kind: 'ships_from', stage: '1' }, opts: { jobId: `progress|${o._id}|ships_from|1`, delay: SHIPS_FROM_DELAY_MS } }]);
  expect(jobs(ORDER_PUSH_JOB)).toHaveLength(1);
});

test('the message: sent once, city only', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Delhi');
  expect((await email(o, 1)).status).toBe('sent');
  expect((await email(o, 1)).status).toBe('skipped');
  expect(sent).toHaveLength(1);
  const [{ subject, text, html }] = sent;
  const ref = `AB-${String(o._id).slice(-8).toUpperCase()}`;
  expect(subject).toBe(`Where your order ${ref} ships from`);
  expect(text).toContain(`Order ${ref} will ship from our partner warehouse in Delhi.`);
  expect(text).toContain('Ships from: Partner warehouse, Delhi\nShips to: Kochi, Kerala');
  expect(`${subject}${text}${html}`).not.toMatch(/sharma|traders/i);
  const alert = buildOrderPushMessage(await Order.findById(o._id).lean(), 'ships_from', { stage: '1' });
  expect(alert.body).toBe(`${ref} will ship from our partner warehouse in Delhi.`);
  expect((await push(o, 1)).status).not.toBe('stale');
});

test('a provider failure stamps nothing, so the retry sends', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Delhi');
  providerFails = true;
  await expect(email(o, 1)).rejects.toThrow(/503/);
  providerFails = false;
  expect((await email(o, 1)).status).toBe('sent');
});

test('corrected before the message went: only the right city is ever sent, and not as a "change"', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Pune');
  await confirm(o, 'Sharma Traders', 'Delhi', 1);
  expect((await email(o, 1)).status).toBe('stale');
  expect((await push(o, 1)).status).toBe('stale');
  expect((await email(o, 2)).status).toBe('sent');
  expect(sent[0].text).toContain('will ship from our partner warehouse in Delhi');
  expect(sent[0].text).not.toMatch(/change|Pune/);
});

test('supplier replaced after the customer was told: an update; before it is confirmed, silence', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Delhi');
  await email(o, 1);
  await change(o, 'Gupta Motors');
  expect((await push(o, 1)).status).toBe('stale');
  await confirm(o, 'Gupta Motors', 'Mumbai', 1);
  expect((await email(o, 2)).status).toBe('sent');
  expect(sent[1].subject).toMatch(/^Update: where your order/);
  expect(sent[1].text).toContain('will now ship from our partner warehouse in Mumbai');
});

test('two items from two cities', async () => {
  const o = await paidOrder(['Seat cover', 'Light bar']);
  await buy(o, 'Sharma Traders');
  await buy(o, 'Gupta Motors', 1);
  await confirm(o, 'Sharma Traders', 'Delhi');
  await email(o, 1);
  expect(sent[0].text).toContain('The rest of your order ships through our nationwide warehouse network.');
  await confirm(o, 'Gupta Motors', 'Mumbai', 1, 1);
  await email(o, 2);
  expect(sent[1].subject).toMatch(/^Where/); // more news, not a correction
  expect(sent[1].text).toContain('our partner warehouse in Delhi and our partner warehouse in Mumbai');
  expect(sent[1].text).toContain('may arrive on different days');
});

test.each([
  [{ status: 'cancelled' }], [{ status: 'shipped' }], [{ status: 'delivered' }], [{ paymentStatus: 'refunded' }],
])('queued, then the order became %j: nothing on any channel', async (set) => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Delhi');
  await Order.updateOne({ _id: o._id }, { $set: set });
  expect((await email(o, 1)).status).toBe('stale');
  expect((await push(o, 1)).status).toBe('stale');
  expect(sent).toEqual([]);
});

test('switched off stops what is already queued; switching on messages nobody', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Delhi');
  await flag(false);
  expect((await email(o, 1)).status).toBe('off');
  expect((await push(o, 1)).status).toBe('off');

  const plain = await paidOrder();
  await buy(plain, 'Gupta Motors');
  enqueued.length = 0;
  await flag(true);
  await Order.deleteOne({ _id: o._id });
  await runCustomerProgressSweep({ now: new Date(Date.now() + 60 * 60 * 1000) });
  expect(jobs()).toEqual([]);
});

test('the sweep re-finds a confirm whose message was lost, once', async () => {
  const o = await paidOrder();
  await buy(o, 'Sharma Traders');
  await confirm(o, 'Sharma Traders', 'Delhi');
  const later = new Date(Date.now() + 60 * 60 * 1000);
  enqueued.length = 0;
  await runCustomerProgressSweep({ now: later });
  expect(jobs().map((j) => j.data.stage)).toEqual(['1']);
  await email(o, 1);
  enqueued.length = 0;
  await runCustomerProgressSweep({ now: later });
  expect(jobs()).toEqual([]);
});

test('the order-confirmed email says it too, and is unchanged while switched off', async () => {
  const o = await paidOrder();
  const build = async () => orderConfirmationEmail({ order: o, shipsFrom: await shipsFromForCustomer(o) });
  const on = await build();
  expect(on.text).toContain("Ships from: Our nationwide warehouse network\nShips to: Kochi, Kerala\nYour order ships through our nationwide warehouse network. We'll tell you the city as soon as our team confirms it.");
  expect(on.html).toContain('Our nationwide warehouse network');
  await flag(false);
  expect(await build()).toEqual(orderConfirmationEmail({ order: o }));
  expect((await build()).text).not.toMatch(/ships from/i);
});

describe('WhatsApp', () => {
  const whatsapp = (o, rev, send) => sendOrderWhatsApp(String(o._id), 'ships_from', { occurrence: String(rev) }, { send });

  test('silent until its template is approved and named', async () => {
    const o = await paidOrder();
    await buy(o, 'Sharma Traders');
    await confirm(o, 'Sharma Traders', 'Delhi');
    const send = jest.fn();
    expect(jobs(WHATSAPP_JOB)).toEqual([]);
    expect(await whatsapp(o, 1, send)).toEqual({ status: 'no-template' });
    expect(send).not.toHaveBeenCalled();
  });

  test('then once per real change, in the words of docs/whatsapp-templates.md; nothing stale or switched off', async () => {
    process.env.WHATSAPP_TEMPLATE_SHIPS_FROM = 'order_ships_from';
    const o = await paidOrder(['Seat cover', 'Light bar']);
    await buy(o, 'Sharma Traders');
    await buy(o, 'Gupta Motors', 1);
    await confirm(o, 'Sharma Traders', 'Delhi');
    expect(jobs(WHATSAPP_JOB)).toHaveLength(1);
    const send = jest.fn(async () => ({ messageId: 'wamid.1' }));
    const both = await Promise.all([whatsapp(o, 1, send), whatsapp(o, 1, send)]);
    expect(both.map((r) => r.status).sort()).toEqual(['sent', 'skipped']);
    expect(send.mock.calls[0][0].params).toEqual([
      'Asha K', expect.stringMatching(/^AB-/), 'Partner warehouse, Delhi (other items through our nationwide warehouse network)', 'Kochi, Kerala',
      `https://shop.example/orders/${o._id}`,
    ]);

    await confirm(o, 'Gupta Motors', 'Mumbai', 1, 1);
    expect(await whatsapp(o, 1, send)).toEqual({ status: 'skipped' });
    await flag(false);
    expect(await whatsapp(o, 2, send)).toEqual({ status: 'off' });
    await flag(true);
    await whatsapp(o, 2, send);
    expect(send.mock.calls[1][0].params[2]).toBe('Partner warehouse, Delhi and Partner warehouse, Mumbai');
    await Order.updateOne({ _id: o._id }, { $set: { status: 'cancelled' }, $unset: { whatsappNotified: 1 } });
    expect(await whatsapp(o, 2, send)).toEqual({ status: 'stale' });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
