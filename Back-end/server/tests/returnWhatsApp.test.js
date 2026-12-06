/**
 * WhatsApp twins of the return emails. Waplify is never called: `fetch` is replaced.
 *
 * What is proved here:
 *   • each return email event maps to one WhatsApp event and template, with the
 *     variables read off the return as it is now (courier + AWB, reason, refund amount
 *     and how it was paid); a missing AWB or a zero refund sends nothing;
 *   • `received` stays silent, like the email;
 *   • the key is per return: a second return on the same order gets its own message,
 *     a corrected AWB is a new message, a retried job sends once;
 *   • a return that does not belong to the order sends nothing;
 *   • shadow mode logs what would have gone out, labelled for the staff card;
 *   • the email worker queues the WhatsApp job even when the email itself fails.
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const added = [];
const noop = () => {};
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => ({ add: async (name, data, opts) => { added.push({ name, data, opts }); return { id: opts?.jobId }; } }),
  getOrderQueue: () => ({ add: async () => {} }),
  getMediaQueue: () => ({ add: async () => {} }),
  getReelConvertQueue: () => ({ add: async () => {} }),
  variantJobId: () => 'x',
  enqueueVariantGeneration: noop,
  enqueueNotification: noop,
  enqueueMetaLeadSheetWrite: noop,
  enqueueReelConversion: async () => {},
  closeQueues: async () => {},
}));

const emailFails = { value: false };
jest.unstable_mockModule('../services/emailHandler.js', () => {
  const sendEmail = async () => (emailFails.value ? { success: false, error: 'email provider down' } : { success: true });
  return { default: { sendEmail, sendOrderStatusUpdate: sendEmail } };
});

const { default: Order } = await import('../models/Order.js');
await import('../models/User.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const {
  sendOrderWhatsApp, buildTemplateParams, orderRef, WHATSAPP_JOB,
} = await import('../services/whatsapp/orderWhatsAppService.js');
const { enqueueReturnWhatsApp, returnOccurrence } = await import('../services/whatsapp/returnWhatsApp.js');
const { getOrderWhatsAppStatus } = await import('../services/whatsapp/whatsappStatusService.js');
const { _resetWhatsAppWarning } = await import('../config/whatsapp.js');
const { _resetDailyMemory } = await import('../services/whatsapp/dailyLimit.js');

const ENV_KEYS = [
  'WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WAPLIFY_API_KEY', 'WAPLIFY_BASE_URL', 'WAPLIFY_WABA_PHONE_ID',
  'WHATSAPP_DAILY_LIMIT', 'WHATSAPP_TEST_RECIPIENTS', 'FRONTEND_URL', 'REDIS_URL', 'QUEUE_REDIS_URL',
];
const savedEnv = {};
const live = () => {
  process.env.WHATSAPP_MODE = 'live';
  process.env.WAPLIFY_API_KEY = 'wapl_test_key';
};

const seedOrder = (over = {}) => Order.create({
  user: new mongoose.Types.ObjectId(),
  items: [{ product: new mongoose.Types.ObjectId(), name: 'Wax', price: 500, quantity: 2 }],
  shippingAddress: {
    fullName: 'Asha K', phone: '98765 43210', addressLine1: '1 Road',
    city: 'Kochi', state: 'Kerala', postalCode: '682001',
  },
  subtotal: 1000, totalAmount: 1000,
  status: 'delivered', paymentStatus: 'paid',
  whatsappOptIn: true, whatsappOptInBy: 'customer', whatsappOptInAt: new Date(),
  ...over,
});

/** Raw insert: these tests are about messaging, not the return form's validation. */
const seedReturn = async (order, over = {}) => {
  const _id = new mongoose.Types.ObjectId();
  await ReturnRequest.collection.insertOne({ _id, order: order._id, user: order.user, status: 'pending', items: [{ product: new mongoose.Types.ObjectId() }], ...over });
  return _id;
};

let fetchCalls;
beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k]; });
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.FRONTEND_URL = 'https://shop.example';
  process.env.REDIS_URL = 'redis://test';
  _resetWhatsAppWarning();
  _resetDailyMemory();
  added.length = 0;
  emailFails.value = false;
  fetchCalls = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
    fetchCalls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ status: 'success', message_id: `wamid.${fetchCalls.length}` }) };
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all([Order.deleteMany({}), ReturnRequest.collection.deleteMany({}), NotificationLog.deleteMany({})]);
  jest.restoreAllMocks();
});
afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const waJobs = () => added.filter((j) => j.name === WHATSAPP_JOB);

describe('return event → template variables', () => {
  const order = { _id: new mongoose.Types.ObjectId(), shippingAddress: { fullName: 'Asha K' } };
  const ref = orderRef(order);
  const p = (status, ret) => buildTemplateParams(order, status, { ret });

  it('request received / approved: name and order ref', () => {
    expect(p('return_submitted', {})).toEqual(['Asha K', ref]);
    expect(p('return_approved', {})).toEqual(['Asha K', ref]);
  });

  it('pickup booked: courier and AWB; no AWB sends nothing', () => {
    expect(p('return_pickup_booked', { courier: { provider: 'Delhivery', trackingNumber: ' 999 ' } }))
      .toEqual(['Asha K', ref, 'Delhivery', '999']);
    expect(p('return_pickup_booked', { courier: { trackingNumber: '999' } })[2]).toBe('our courier partner');
    expect(p('return_pickup_booked', { courier: {} })).toBeNull();
  });

  it('not approved: the reason, or a pointer to the email', () => {
    expect(p('return_rejected', { rejectionReason: 'Item used' })).toEqual(['Asha K', ref, 'Item used']);
    expect(p('return_rejected', {})[2]).toBe('please see the email we sent you');
  });

  it('cancelled after failed pickups: a contact link', () => {
    expect(p('return_pickup_failed', {})).toEqual(['Asha K', ref, 'https://shop.example/contact']);
  });

  it('refunded: amount and how it was paid; a zero refund sends nothing', () => {
    expect(p('return_refunded', { refund: { finalAmount: 1499.5 } }))
      .toEqual(['Asha K', '1,499.5', ref, 'to your original payment method']);
    expect(p('return_refunded', { refund: { finalAmount: 800, method: 'offline', offlineMethod: 'upi' } })[3]).toBe('by UPI');
    expect(p('return_refunded', { refund: { finalAmount: 0 } })).toBeNull();
  });

  it('no return loaded → nothing', () => {
    expect(p('return_approved', null)).toBeNull();
  });
});

describe('returnOccurrence', () => {
  const rr = { _id: 'r1', courier: { trackingNumber: 'AWB1' }, refund: { initiatedAt: new Date(5000) } };
  it('is the return id, plus the AWB or refund time where a repeat is a new message', () => {
    expect(returnOccurrence(rr, 'approved')).toBe('r1');
    expect(returnOccurrence(rr, 'courier_booked')).toBe('r1:AWB1');
    expect(returnOccurrence(rr, 'refunded')).toBe('r1:5000');
  });
});

describe('enqueueReturnWhatsApp', () => {
  it('queues the WhatsApp job with the return id, keyed per return', async () => {
    live();
    const order = await seedOrder();
    const r1 = await seedReturn(order);
    const r2 = await seedReturn(order);
    expect((await enqueueReturnWhatsApp(String(r1), 'approved')).status).toBe('queued');
    await enqueueReturnWhatsApp(String(r2), 'approved');
    const jobs = waJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs[0].data).toMatchObject({ orderId: String(order._id), status: 'return_approved', returnId: String(r1), occurrence: String(r1) });
    expect(jobs[0].opts.jobId).not.toBe(jobs[1].opts.jobId);
    expect(jobs[0].opts.jobId).not.toContain(':');
  });

  it('a corrected AWB is a new job id', async () => {
    live();
    const order = await seedOrder();
    const r = await seedReturn(order, { courier: { provider: 'Delhivery', trackingNumber: 'A1' } });
    await enqueueReturnWhatsApp(String(r), 'courier_booked');
    await ReturnRequest.collection.updateOne({ _id: r }, { $set: { 'courier.trackingNumber': 'A2' } });
    await enqueueReturnWhatsApp(String(r), 'courier_booked');
    const [a, b] = waJobs();
    expect(a.opts.jobId).not.toBe(b.opts.jobId);
  });

  it('received is silent; off mode and an unknown return queue nothing; never throws', async () => {
    live();
    const order = await seedOrder();
    const r = await seedReturn(order);
    expect((await enqueueReturnWhatsApp(String(r), 'received')).status).toBe('unsupported');
    expect((await enqueueReturnWhatsApp(String(new mongoose.Types.ObjectId()), 'approved')).status).toBe('not-found');
    expect((await enqueueReturnWhatsApp('not-an-id', 'approved')).status).toBe('error');
    process.env.WHATSAPP_MODE = 'off';
    expect((await enqueueReturnWhatsApp(String(r), 'approved')).status).toBe('disabled');
    expect(waJobs()).toHaveLength(0);
  });
});

describe('sending a return message', () => {
  it('sends the pickup-booked template with courier and AWB, once', async () => {
    live();
    const order = await seedOrder();
    const r = await seedReturn(order, { courier: { provider: 'Delhivery', trackingNumber: 'AWB9' } });
    const opts = { returnId: String(r), occurrence: `${r}:AWB9` };
    expect((await sendOrderWhatsApp(String(order._id), 'return_pickup_booked', opts)).status).toBe('sent');
    expect((await sendOrderWhatsApp(String(order._id), 'return_pickup_booked', opts)).status).toBe('skipped');
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].body).toMatchObject({
      template_name: 'return_pickup_booked',
      body_data: { 1: 'Asha K', 2: orderRef(order), 3: 'Delhivery', 4: 'AWB9' },
    });
    const log = await NotificationLog.findOne({}).lean();
    expect(log).toMatchObject({ event: 'return_pickup_booked', status: 'success', type: 'whatsapp' });
  });

  it('a return from another order sends nothing', async () => {
    live();
    const order = await seedOrder();
    const other = await seedOrder();
    const r = await seedReturn(other);
    expect((await sendOrderWhatsApp(String(order._id), 'return_approved', { returnId: String(r), occurrence: String(r) })).status).toBe('not-found');
    expect((await sendOrderWhatsApp(String(order._id), 'return_approved', { occurrence: 'x' })).status).toBe('not-found');
    expect(fetchCalls).toHaveLength(0);
  });

  it('no WhatsApp consent on the order → skipped, nothing sent', async () => {
    live();
    const order = await seedOrder({ whatsappOptIn: false });
    const r = await seedReturn(order);
    expect((await sendOrderWhatsApp(String(order._id), 'return_submitted', { returnId: String(r), occurrence: String(r) })).status).toBe('no-consent');
    expect(fetchCalls).toHaveLength(0);
  });

  it('shadow mode logs the refund message for the staff card and sends nothing', async () => {
    const order = await seedOrder();
    const r = await seedReturn(order, { refund: { finalAmount: 750, method: 'original_payment', initiatedAt: new Date() } });
    const res = await sendOrderWhatsApp(String(order._id), 'return_refunded', { returnId: String(r), occurrence: String(r) });
    expect(res.status).toBe('shadow');
    expect(fetchCalls).toHaveLength(0);
    const status = await getOrderWhatsAppStatus(String(order._id));
    expect(status.messages[0]).toMatchObject({ label: 'Return refunded', state: 'shadow' });
  });
});

describe('return email worker', () => {
  it('queues the WhatsApp twin even when the email fails', async () => {
    live();
    const { notificationHandlers } = await import('../queue/workers/notificationWorker.js');
    const userId = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('users').insertOne({ _id: userId, name: 'Asha', email: 'asha@example.com' });
    const order = await seedOrder({ user: userId });
    const r = await seedReturn(order);
    emailFails.value = true;
    await expect(notificationHandlers['send-return-status-email']({ data: { returnId: String(r), event: 'rejected' } }))
      .rejects.toThrow('email provider down');
    await expect(notificationHandlers['send-return-submitted']({ data: { returnId: String(r) } }))
      .rejects.toThrow('email provider down');
    expect(waJobs().map((j) => j.data.status)).toEqual(['return_rejected', 'return_submitted']);
    await mongoose.connection.collection('users').deleteMany({});
  });
});
