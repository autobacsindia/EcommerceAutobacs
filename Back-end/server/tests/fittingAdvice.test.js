/**
 * The fitting suggestion on the last delivery message: which message carries it, that it
 * goes once, and that WhatsApp is unchanged until the new template is named.
 * In-memory database; the email provider and WhatsApp are fakes.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const mail = [];
let mailReply;
jest.unstable_mockModule('../services/emailHandler.js', () => ({
  default: { sendOrderStatusUpdate: async (args) => { mail.push(args); return mailReply; } },
}));

const { default: Order } = await import('../models/Order.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { emailOrderStatusUpdate } = await import('../services/orderStatusEmailService.js');
const { sendOrderWhatsApp, buildTemplateParams, orderRef } = await import('../services/whatsapp/orderWhatsAppService.js');
const { orderStatusEmail } = await import('../utils/emailTemplates.js');
const { FITTING_ADVICE, showFittingAdvice } = await import('../utils/fittingAdvice.js');

const TEMPLATE = 'WHATSAPP_TEMPLATE_DELIVERED_FITTING';
const ENV = [TEMPLATE, 'WHATSAPP_TEMPLATE_ORDER_DELIVERED', 'WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WAPLIFY_API_KEY',
  'WHATSAPP_TEST_RECIPIENTS', 'FRONTEND_URL', 'REDIS_URL', 'QUEUE_REDIS_URL'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
beforeEach(() => {
  ENV.forEach((k) => delete process.env[k]);
  Object.assign(process.env, { FRONTEND_URL: 'https://shop.example', WHATSAPP_MODE: 'live' });
  mail.length = 0; mailReply = { success: true };
  for (const m of ['log', 'warn', 'error']) jest.spyOn(console, m).mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all([Order.deleteMany({}), NotificationLog.deleteMany({})]);
  jest.restoreAllMocks();
});
afterAll(() => ENV.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }));

const oid = () => new mongoose.Types.ObjectId();
const DAY1 = new Date('2027-01-04T10:00:00Z');
const DAY2 = new Date('2027-01-06T10:00:00Z');
const part = (over = {}) => ({ _id: oid(), product: oid(), name: 'Seat cover', price: 500, quantity: 1, ...over });
const service = (name) => part({ product: undefined, custom: true, name });
const parcel = (items, over = {}) => ({
  _id: oid(), status: 'delivered', deliveredAt: DAY1, lines: items.map((i) => ({ itemId: i._id, quantity: 1 })), ...over,
});
const plain = (items = [part()], shipments = [], over = {}) => ({
  _id: oid(), status: 'delivered', items, shipments, shippingAddress: { fullName: 'Asha K' }, ...over,
});
const render = (order, status = 'delivered', shipment = null) => orderStatusEmail({ order, status, shipment, company: {} });
const has = ({ text, html }) => [text.includes(FITTING_ADVICE), html.includes(FITTING_ADVICE)];

describe('the delivered email', () => {
  it('says the owner’s line in the HTML and the plain text, once each', () => {
    expect(FITTING_ADVICE).toBe('We highly recommend having your parts fitted by a qualified and reputed garage.');
    const out = render(plain());
    expect(out.text.split(FITTING_ADVICE)).toHaveLength(2);
    expect(out.html.split(FITTING_ADVICE)).toHaveLength(2);
  });

  it.each(['shipped', 'cancelled', 'refunded', 'returned', 'out_for_delivery', 'delivery_failed'])('%s: no line', (status) => {
    expect(has(render(plain(), status))).toEqual([false, false]);
  });

  it.each(['Installation', 'FITTING CHARGES', 'Seat cover fitment', 'Installing at our store'])('our own fitting on the bill (%s): no line', (name) => {
    expect(has(render(plain([part(), service(name)])))).toEqual([false, false]);
  });

  it('keeps the line for a catalogue part named "fitting", another custom item, or fitting that was cancelled', () => {
    expect(showFittingAdvice(plain([part({ name: 'Snorkel fitting kit' })]))).toBe(true);
    expect(showFittingAdvice(plain([part(), service('Custom floor mat')]))).toBe(true);
    const fit = service('Installation');
    expect(showFittingAdvice(plain([part(), fit], [], { cancellations: [{ lines: [{ itemId: fit._id, quantity: 1 }] }] }))).toBe(true);
  });
});

describe('split deliveries: only the message that completes the order', () => {
  const [a, b] = [part(), part({ name: 'Floor mat' })];

  it('a single parcel carries it', () => {
    const p = parcel([a]);
    expect(has(render(plain([a], [p]), 'delivered', p))).toEqual([true, true]);
  });

  it('not on the first parcel (second on the road, or not packed yet); yes on the last', () => {
    const p1 = parcel([a]);
    const p2 = parcel([b], { status: 'shipped', deliveredAt: undefined });
    expect(has(render(plain([a, b], [p1, p2]), 'delivered', p1))).toEqual([false, false]);
    expect(has(render(plain([a, b], [p1]), 'delivered', p1))).toEqual([false, false]);
    const done = { ...p2, status: 'delivered', deliveredAt: DAY2 };
    expect(has(render(plain([a, b], [p1, done]), 'delivered', done))).toEqual([true, true]);
  });

  it('two parcels marked delivered together, or arriving out of order: exactly one carries it', () => {
    for (const [d1, d2] of [[DAY1, DAY1], [DAY2, DAY1]]) {
      const parcels = [parcel([a], { deliveredAt: d1 }), parcel([b], { deliveredAt: d2 })];
      const order = plain([a, b], parcels);
      expect(parcels.filter((p) => showFittingAdvice(order, p))).toHaveLength(1);
    }
  });
});

// ── Sending ───────────────────────────────────────────────────────────────────

const seed = (items = [part()], shipments = []) => Order.create({
  user: oid(), items, shipments,
  shippingAddress: { fullName: 'Asha K', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
  subtotal: 1000, totalAmount: 1000, status: 'delivered', paymentStatus: 'paid', whatsappOptIn: true,
});

describe('WhatsApp', () => {
  let calls;
  beforeEach(() => {
    process.env.WAPLIFY_API_KEY = 'test-key';
    calls = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      calls.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ status: 'success', message_id: `wamid.${calls.length}` }) };
    });
  });

  it('template not named yet: the present message goes out exactly as before', async () => {
    const order = await seed();
    expect((await sendOrderWhatsApp(order._id, 'delivered')).status).toBe('sent');
    expect(calls).toHaveLength(1);
    expect(calls[0].template_name).toBe('order_delivered');
    expect(calls[0].body_data).toEqual({ 1: 'Asha K', 2: orderRef(order), 3: 'https://shop.example/contact' });
  });

  it('template named: same three variables, and a retry sends nothing more', async () => {
    process.env[TEMPLATE] = 'order_delivered_v2';
    const order = await seed();
    expect((await sendOrderWhatsApp(order._id, 'delivered')).status).toBe('sent');
    expect((await sendOrderWhatsApp(order._id, 'delivered')).status).toBe('skipped');
    expect(calls).toHaveLength(1);
    expect(calls[0].template_name).toBe('order_delivered_v2');
    expect(Object.values(calls[0].body_data)).toEqual(buildTemplateParams(order, 'delivered'));
    expect((await NotificationLog.findOne({ orderId: order._id }).lean()).event).toBe('order_delivered');
  });

  it('template named: our own fitting, an early parcel and other messages keep their own template', async () => {
    process.env[TEMPLATE] = 'order_delivered_v2';
    await sendOrderWhatsApp((await seed([part(), service('Installation')]))._id, 'delivered');
    const [a, b] = [part(), part()];
    const split = await seed([a, b], [parcel([a], { sequence: 1 }), parcel([b], { sequence: 2, status: 'shipped', deliveredAt: undefined })]);
    await sendOrderWhatsApp(split._id, 'delivered', { shipmentId: String(split.shipments[0]._id) });
    await sendOrderWhatsApp((await seed())._id, 'cancelled');
    expect(calls.map((c) => c.template_name)).toEqual(['order_delivered', 'order_delivered', 'order_cancelled']);
  });
});

describe('the email still goes once', () => {
  it('a retry after success sends nothing; a retry after a failure sends', async () => {
    const user = { name: 'Asha', email: 'asha@example.test' };
    const { default: User } = await import('../models/User.js');
    const u = await User.create({ ...user, passwordHash: 'x' });
    const order = await seed();
    await Order.updateOne({ _id: order._id }, { $set: { user: u._id } });
    mailReply = { success: false, error: 'ZeptoMail 503' };
    await expect(emailOrderStatusUpdate(order._id, 'delivered')).rejects.toThrow(/503/);
    mailReply = { success: true };
    expect(await emailOrderStatusUpdate(order._id, 'delivered')).toEqual({ status: 'sent' });
    expect(await emailOrderStatusUpdate(order._id, 'delivered')).toEqual({ status: 'skipped' });
    expect(mail).toHaveLength(2);
    await User.deleteMany({});
  });
});
