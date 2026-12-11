/**
 * scripts/resend-failed-whatsapp.js — re-sending the WhatsApp order messages Waplify
 * refused as "not approved. Status: DRAFT" (en vs en_US), against a real database.
 *
 * Each failure is produced by the real send path (a fake Waplify answering 400), so
 * the log row and the kept whatsappNotified claim are exactly what production holds.
 * The "queue" runs the job inline through the real sendOrderWhatsApp and, like
 * BullMQ, drops a second add with the same jobId.
 *
 * Proved: a dry run sends and changes nothing; a stale message is skipped; the same
 * row run twice sends once; an opted-out (STOP) number is skipped; a failed queue add
 * leaves the order and row as they were.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => ({ add: async () => {} }),
  enqueueNotification: () => {},
}));

const { default: Order } = await import('../models/Order.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: WhatsAppOptOut } = await import('../models/WhatsAppOptOut.js');
const { sendOrderWhatsApp } = await import('../services/whatsapp/orderWhatsAppService.js');
const { handleReply } = await import('../services/whatsapp/optOutService.js');
const { _resetWhatsAppWarning } = await import('../config/whatsapp.js');
const { _resetDailyMemory } = await import('../services/whatsapp/dailyLimit.js');
const {
  run, parseArgs, staleReason, redactPhone, jobFromKey,
} = await import('../scripts/resend-failed-whatsapp.js');

const ENV_KEYS = ['WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WAPLIFY_API_KEY', 'WHATSAPP_TEST_RECIPIENTS',
  'WHATSAPP_DAILY_LIMIT', 'FRONTEND_URL', 'REDIS_URL', 'QUEUE_REDIS_URL', 'WHATSAPP_TEMPLATE_LANGUAGE'];
const savedEnv = {};
const WINDOW = { since: new Date(Date.now() - 86_400_000), until: new Date(Date.now() + 86_400_000) };
const DRAFT = { message: "Template 'order_confirmed_v2' is not approved. Status: DRAFT" };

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

let sends; // successful Waplify sends
let failNext; // answer the next calls with the DRAFT 400
beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k]; });
beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.FRONTEND_URL = 'https://shop.example';
  process.env.WHATSAPP_MODE = 'live';
  process.env.WAPLIFY_API_KEY = 'wapl_test_KEY';
  _resetWhatsAppWarning();
  _resetDailyMemory();
  sends = [];
  failNext = false;
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
    if (failNext) return { ok: false, status: 400, json: async () => DRAFT };
    sends.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ status: 'success', message_id: `wamid.${sends.length}` }) };
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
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

/** Make `status` fail on `order` the way production did. */
const failAsDraft = async (order, status, opts = {}) => {
  failNext = true;
  expect((await sendOrderWhatsApp(order._id, status, opts)).status).toBe('failed');
  failNext = false;
};

/** A BullMQ stand-in that runs the job now and ignores a repeated jobId. */
const inlineQueue = () => {
  const seen = new Set();
  const adds = [];
  const add = async (name, data, opts) => {
    adds.push({ name, data, opts });
    if (seen.has(opts.jobId)) return;
    seen.add(opts.jobId);
    await sendOrderWhatsApp(data.orderId, data.status, {
      shipmentId: data.shipmentId || null, occurrence: data.occurrence ?? null,
    });
  };
  return { add, adds };
};

describe('resend-failed-whatsapp', () => {
  it('a dry run sends nothing and changes nothing', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    const { add, adds } = inlineQueue();

    const res = await run({ apply: false, ...WINDOW }, { add });

    expect(res).toMatchObject({ found: 1, resend: 1, queued: 0 });
    expect(adds).toEqual([]);
    expect(sends).toEqual([]);
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row.status).toBe('failed');
    expect((await Order.findById(order._id).lean()).whatsappNotified).toEqual(['confirmed']);
  });

  it('re-sends a still-true message through the normal job, and the row then says sent', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    const { add, adds } = inlineQueue();

    const res = await run({ apply: true, ...WINDOW }, { add });

    expect(res).toMatchObject({ found: 1, resend: 1, queued: 1 });
    expect(adds[0]).toMatchObject({
      name: 'send-order-whatsapp',
      data: { orderId: String(order._id), status: 'confirmed' },
      opts: { attempts: 5 },
    });
    expect(adds[0].opts.jobId).toMatch(/^wa-resend\|/);
    expect(adds[0].opts.jobId).not.toContain(':');
    expect(sends).toHaveLength(1);
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row).toMatchObject({ status: 'success', providerId: 'wamid.1' });
  });

  it('the same row run twice sends once', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    const { add } = inlineQueue();

    await run({ apply: true, ...WINDOW }, { add });
    const second = await run({ apply: true, ...WINDOW }, { add });

    expect(second).toMatchObject({ found: 0, queued: 0 });
    expect(sends).toHaveLength(1);
  });

  it('a second run while the first job is still waiting queues nothing more', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    const adds = [];
    const add = async (name, data, opts) => { adds.push(opts.jobId); }; // queued, not yet run

    await run({ apply: true, ...WINDOW }, { add });
    // Concurrent re-run: the row is now `retrying`, so it is not picked up again.
    const second = await run({ apply: true, ...WINDOW }, { add });

    expect(adds).toHaveLength(1);
    expect(second.found).toBe(0);
    expect((await NotificationLog.findOne({ orderId: order._id }).lean()).status).toBe('retrying');
  });

  it('skips a stale message: no "Order confirmed" for an order already delivered', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    await Order.updateOne({ _id: order._id }, { $set: { status: 'delivered' } });
    const { add, adds } = inlineQueue();

    const res = await run({ apply: true, ...WINDOW }, { add });

    expect(res).toMatchObject({ found: 1, resend: 0, queued: 0 });
    expect(adds).toEqual([]);
    expect(sends).toEqual([]);
    expect((await NotificationLog.findOne({ orderId: order._id }).lean()).status).toBe('failed');
    expect((await Order.findById(order._id).lean()).whatsappNotified).toEqual(['confirmed']);
  });

  it('skips a payment-failed message once the customer has paid', async () => {
    const order = await seedOrder({ status: 'awaiting_payment', paymentStatus: 'pending' });
    await failAsDraft(order, 'payment_failed');
    await Order.updateOne({ _id: order._id }, { $set: { status: 'processing', paymentStatus: 'paid' } });
    const { add, adds } = inlineQueue();

    expect((await run({ apply: true, ...WINDOW }, { add })).resend).toBe(0);
    expect(adds).toEqual([]);
  });

  it('skips a number that replied STOP', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    await handleReply('919876543210', 'Stop', 'waplify');
    const { add, adds } = inlineQueue();

    const res = await run({ apply: true, ...WINDOW }, { add });

    expect(res).toMatchObject({ found: 1, resend: 0 });
    expect(adds).toEqual([]);
    expect(sends).toEqual([]);
  });

  it('skips an order whose WhatsApp consent was withdrawn', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    await Order.updateOne({ _id: order._id }, { $set: { whatsappOptIn: false } });
    const { add, adds } = inlineQueue();

    expect((await run({ apply: true, ...WINDOW }, { add })).resend).toBe(0);
    expect(adds).toEqual([]);
  });

  it('ignores failures that are not the template error, and rows outside the window', async () => {
    const order = await seedOrder();
    failNext = false;
    jest.spyOn(global, 'fetch').mockImplementation(async () => ({
      ok: false, status: 400, json: async () => ({ message: 'Invalid phone number' }),
    }));
    await sendOrderWhatsApp(order._id, 'confirmed');
    const { add } = inlineQueue();

    expect((await run({ apply: false, ...WINDOW }, { add })).found).toBe(0);
    expect((await run({ apply: false, since: new Date('2020-01-01'), until: new Date('2020-01-02') }, { add })).found).toBe(0);
  });

  it('leaves the order and row as they were when the queue add fails', async () => {
    const order = await seedOrder();
    await failAsDraft(order, 'confirmed');
    const add = async () => { throw new Error('redis down'); };

    const res = await run({ apply: true, ...WINDOW }, { add });

    expect(res).toMatchObject({ queued: 0, errors: 1 });
    const row = await NotificationLog.findOne({ orderId: order._id }).lean();
    expect(row.status).toBe('failed');
    expect(row.errorMessage).toMatch(/not approved/);
    expect((await Order.findById(order._id).lean()).whatsappNotified).toEqual(['confirmed']);
  });

  it('re-sends a shipped message for the right parcel', async () => {
    const shipmentId = new mongoose.Types.ObjectId();
    const order = await seedOrder({
      status: 'shipped',
      shipments: [{ _id: shipmentId, sequence: 1, status: 'shipped', trackingNumber: 'AWB1', items: [] }],
    });
    await failAsDraft(order, 'shipped', { shipmentId: String(shipmentId) });
    const { add, adds } = inlineQueue();

    await run({ apply: true, ...WINDOW }, { add });

    expect(adds[0].data).toEqual({ orderId: String(order._id), status: 'shipped', shipmentId: String(shipmentId) });
    expect(sends).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('staleReason', () => {
    expect(staleReason({ status: 'processing' }, 'confirmed', null)).toBeNull();
    expect(staleReason({ status: 'shipped' }, 'confirmed', null)).toMatch(/shipped/);
    expect(staleReason({ status: 'processing' }, 'cancelled', null)).toMatch(/processing/);
    expect(staleReason({ status: 'cancelled' }, 'cancelled', null)).toBeNull();
    expect(staleReason({ status: 'delivered' }, 'shipped', { status: 'delivered' })).toMatch(/delivered/);
  });

  it('redactPhone keeps the last 4 digits only', () => {
    expect(redactPhone('+919876543210')).toBe('•••3210');
    expect(redactPhone(null)).toBe('(none)');
  });

  it('jobFromKey splits shipment and occurrence', () => {
    const sid = new mongoose.Types.ObjectId();
    const order = { _id: 'o1', shipments: [{ _id: sid }] };
    expect(jobFromKey(order, `out_for_delivery:${sid}:2`, 'out_for_delivery'))
      .toEqual({ orderId: 'o1', status: 'out_for_delivery', shipmentId: String(sid), occurrence: '2' });
    expect(jobFromKey(order, 'still_on_it:packing', 'still_on_it'))
      .toEqual({ orderId: 'o1', status: 'still_on_it', occurrence: 'packing' });
    expect(jobFromKey(order, 'confirmed', 'confirmed')).toEqual({ orderId: 'o1', status: 'confirmed' });
  });

  it('parseArgs is a dry run unless --apply', () => {
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--apply']).apply).toBe(true);
    expect(() => parseArgs(['--since=2026-12-10', '--until=2026-12-01'])).toThrow();
  });
});
