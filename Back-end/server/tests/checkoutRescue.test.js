/**
 * Checkout rescue (services/checkoutRescueService.js), against a real in-memory Mongo.
 *
 * What must hold:
 *   - one row per customer PHONE, however many leads / attempts carry it
 *   - a customer who has paid for any order since drops out; old or won leads too
 *   - keyset pages (amount desc, phone asc): no row twice, none skipped
 *   - the fresh link is priced by TODAY's catalogue; the old order's numbers and the
 *     client's expectedTotal are never a price (a mismatch sends nothing)
 *   - the message is the approved template, through the order WhatsApp path, once:
 *     a double click / two salespeople at once → one order, one message
 *   - STOP, no consent, template not approved, practice mode → nothing made or sent
 *   - customer support sees the list but cannot send; someone else's lead is theirs
 *   - a send that died after making its order is finished, not repeated
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue,
  getOrderQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue,
  enqueueNotification: () => {},
  closeQueues: () => Promise.resolve(),
}));

const rz = { created: [], seq: 0 };
jest.unstable_mockModule('../services/razorpayService.js', () => ({
  default: {
    createPaymentLink: async (order, customer) => {
      rz.seq += 1;
      const link = { id: `plink_${rz.seq}`, shortUrl: `https://rzp.io/i/r${rz.seq}` };
      rz.created.push({ orderId: String(order._id), customer, link });
      return link;
    },
    cancelPaymentLink: async (id) => ({ id, status: 'cancelled' }),
    fetchPaymentLinkStatus: async () => ({ status: 'created' }),
  },
}));

const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Product } = await import('../models/Product.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: CheckoutRescue } = await import('../models/CheckoutRescue.js');
const { default: NotificationLog } = await import('../models/NotificationLog.js');
const { default: optOuts } = await import('../repositories/whatsappOptOutRepository.js');
const { default: leadSyncService } = await import('../services/leadSyncService.js');
const { sendOrderWhatsApp } = await import('../services/whatsapp/orderWhatsAppService.js');
const svc = await import('../services/checkoutRescueService.js');
const { _resetWhatsAppWarning } = await import('../config/whatsapp.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const DAY = 24 * 3_600_000;

// ── WhatsApp: live, Meta provider (no network: `send` is injected) ─────────────
const ENV_KEYS = ['WHATSAPP_MODE', 'WHATSAPP_PROVIDER', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_TEST_RECIPIENTS', 'FRONTEND_URL', 'WHATSAPP_TEMPLATE_CHECKOUT_RESCUE'];
const savedEnv = {};
beforeAll(() => { for (const k of ENV_KEYS) savedEnv[k] = process.env[k]; });
afterAll(() => { for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; } });

let sent;
beforeEach(() => {
  process.env.WHATSAPP_MODE = 'live';
  process.env.WHATSAPP_PROVIDER = 'meta';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.FRONTEND_URL = 'https://shop.example';
  process.env.WHATSAPP_TEMPLATE_CHECKOUT_RESCUE = 'checkout_rescue_v1';
  delete process.env.WHATSAPP_TEST_RECIPIENTS;
  _resetWhatsAppWarning?.();
  rz.created.length = 0;
  rz.seq = 0;
  sent = [];
});

/** The real order-WhatsApp path (consent, STOP, claim-first key), with Meta faked. */
const deps = {
  sendOrderWhatsApp: (orderId, status) => sendOrderWhatsApp(orderId, status, {}, {
    send: async (msg) => { sent.push(msg); return { messageId: `wamid.${sent.length}` }; },
  }),
};

// ── fixtures ───────────────────────────────────────────────────────────────
let n = 0;
async function staff(sub, { isHead = false, name } = {}) {
  n += 1;
  return User.create({
    name: name || `GTM ${sub} ${n}`, email: `gtm${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x',
    role: 'staff', staff: { team: 'sales', active: true, isHead, ...(sub ? { subRole: sub } : {}) },
  });
}

async function product(price = 5000, over = {}) {
  n += 1;
  return Product.create({
    name: `Android Screen ${n}`, slug: `android-screen-${n}`, sku: `AS-${n}`,
    description: 'x'.repeat(30), price, stock: 'in', isActive: true, ...over,
  });
}

let phoneSeq = 0;
const nextPhone = () => { phoneSeq += 1; return `98${String(10000000 + phoneSeq).slice(-8)}`; };

/** A website checkout that did not get paid, and the lead it raises (leadSyncService). */
async function failedCheckout({
  phone = nextPhone(), email, prod, qty = 2, total, paymentStatus = 'failed', optIn = true, at = new Date(), spaced = false,
  landmark = 'Opp. Lulu Mall',
} = {}) {
  n += 1;
  const p = prod || await product();
  const user = await User.create({ name: `Shopper ${n}`, email: email || `shopper${n}@mail.test`, phone, passwordHash: 'x' });
  const order = await Order.create({
    user: user._id, source: 'web', guestEmail: user.email,
    items: [{ product: p._id, name: p.name, price: p.price, quantity: qty }],
    shippingAddress: {
      fullName: user.name, phone: spaced ? `${phone.slice(0, 5)} ${phone.slice(5)}` : phone,
      houseNumber: '12B', ...(landmark ? { landmark } : {}), addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682001',
    },
    subtotal: total ?? p.price * qty, totalAmount: total ?? p.price * qty,
    status: 'awaiting_payment', paymentStatus,
    ...(optIn ? { whatsappOptIn: true, whatsappOptInBy: 'customer', whatsappOptInAt: new Date() } : {}),
  });
  await leadSyncService.upsertFromOrder(order);
  const lead = await Lead.findOne({ 'sources.ref': order._id });
  if (at) await Lead.updateOne({ _id: lead._id, 'sources.ref': order._id }, { $set: { 'sources.$.capturedAt': at } });
  return { user, order, lead, phone, product: p };
}

async function quoteAndSend(actor, leadId, opts = {}) {
  const q = await svc.quoteRescue(actor, String(leadId));
  return svc.sendRescue(actor, String(leadId), { expectedTotal: q.total }, req, { deps, ...opts });
}

// ── the list ─────────────────────────────────────────────────────────────────

describe('the queue', () => {
  it('one row per phone: two leads (different e-mails) with the same number fold into one, biggest attempt shown', async () => {
    const head = await staff(null, { isHead: true });
    const phone = nextPhone();
    const small = await failedCheckout({ phone, email: 'one@mail.test', total: 18000, paymentStatus: 'cancelled' });
    const big = await failedCheckout({ phone, email: 'two@mail.test', total: 62400 });
    expect(String(small.lead._id)).not.toBe(String(big.lead._id)); // two Lead documents

    const { rows } = await svc.listRescueQueue(head, {});
    const mine = rows.filter((r) => r.phoneEnd === phone.slice(-4));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ amount: 62400, attempts: 2, leadId: String(big.lead._id), phone });
  });

  it('a customer who has paid since is left out — even when the paid order spelled the number differently', async () => {
    const head = await staff(null, { isHead: true });
    const { phone, user } = await failedCheckout({ total: 30000 });
    const other = await User.create({ name: 'Same person, new account', email: `new${n}@mail.test`, passwordHash: 'x' });
    await Order.create({
      user: other._id, source: 'web',
      items: [{ product: new mongoose.Types.ObjectId(), name: 'x', price: 100, quantity: 1 }],
      shippingAddress: { fullName: user.name, phone: `+91 ${phone}`, addressLine1: 'a', city: 'b', state: 'c', postalCode: '682001' },
      subtotal: 100, totalAmount: 100, status: 'processing', paymentStatus: 'paid',
    });
    const { rows } = await svc.listRescueQueue(head, {});
    expect(rows.find((r) => r.phoneEnd === phone.slice(-4))).toBeUndefined();
  });

  it('attempts older than 30 days, and leads already won, are not listed', async () => {
    const head = await staff(null, { isHead: true });
    const old = await failedCheckout({ total: 40000, at: new Date(Date.now() - 31 * DAY) });
    const won = await failedCheckout({ total: 41000 });
    await Lead.updateOne({ _id: won.lead._id }, { $set: { status: 'won' } });
    const { rows } = await svc.listRescueQueue(head, {});
    const ends = rows.map((r) => r.phoneEnd);
    expect(ends).not.toContain(old.phone.slice(-4));
    expect(ends).not.toContain(won.phone.slice(-4));
  });

  it('pages by keyset: biggest first, every customer exactly once', async () => {
    await Lead.deleteMany({});
    const head = await staff(null, { isHead: true });
    const p = await product(1000);
    for (let i = 1; i <= 23; i += 1) await failedCheckout({ prod: p, qty: 1, total: (i % 5) * 1000 + 100 });

    const seen = [];
    let cursor;
    let pages = 0;
    do {
      const page = await svc.listRescueQueue(head, { cursor });
      seen.push(...page.rows);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 5);
    expect(pages).toBe(2);
    expect(seen).toHaveLength(23);
    expect(new Set(seen.map((r) => r.leadId)).size).toBe(23);
    const amounts = seen.map((r) => r.amount);
    expect([...amounts].sort((a, b) => b - a)).toEqual(amounts);
  });

  it('a junk cursor starts from the top rather than failing', async () => {
    const head = await staff(null, { isHead: true });
    await expect(svc.listRescueQueue(head, { cursor: 'not-a-cursor' })).resolves.toHaveProperty('rows');
  });

  it('phone numbers: shown to the GTM head, hidden from an executive who is not following the customer', async () => {
    const head = await staff(null, { isHead: true });
    const exec = await staff('executive');
    const { phone } = await failedCheckout({ total: 25000 });
    const forHead = (await svc.listRescueQueue(head, {})).rows.find((r) => r.phoneEnd === phone.slice(-4));
    const forExec = (await svc.listRescueQueue(exec, {})).rows.find((r) => r.phoneEnd === phone.slice(-4));
    expect(forHead.phone).toBe(phone);
    expect(forExec.phone).toBeNull();
  });

  it('checks STOP for a whole page in ONE read, not one per customer (measured N+1: 25 → 6 queries a page)', async () => {
    const head = await staff(null, { isHead: true });
    for (let i = 0; i < 4; i += 1) await failedCheckout({ qty: 1 });
    const reads = [];
    mongoose.set('debug', (coll) => { reads.push(coll); });
    try {
      const { rows } = await svc.listRescueQueue(head, {});
      expect(rows.length).toBeGreaterThanOrEqual(4);
    } finally {
      mongoose.set('debug', false);
    }
    expect(reads.filter((c) => /optout/i.test(c))).toHaveLength(1);
  });

  it('nobody outside GTM sees it', async () => {
    n += 1;
    const accounts = await User.create({ name: 'Acc', email: `acc${n}@autobacs.test`, passwordHash: 'x', role: 'staff', staff: { team: 'accounts', active: true } });
    await expect(svc.listRescueQueue(accounts, {})).rejects.toMatchObject({ statusCode: 403 });
  });
});

// ── sending ─────────────────────────────────────────────────────────────────

describe('send a fresh link', () => {
  it('makes a NEW sales order at today\'s catalogue price, credits the sender, sends the template once', async () => {
    const exec = await staff('executive', { name: 'Anu' });
    const { lead, order: old, product: p, phone } = await failedCheckout({ qty: 2 }); // 2 × ₹5,000
    await Product.updateOne({ _id: p._id }, { $set: { price: 4500 } }); // price dropped since

    const q = await svc.quoteRescue(exec, String(lead._id));
    expect(q).toMatchObject({ total: 9000, previousTotal: 10000, changed: true });

    const res = await svc.sendRescue(exec, String(lead._id), { expectedTotal: 9000 }, req, { deps });
    expect(res).toMatchObject({ outcome: 'sent', total: 9000 });

    const fresh = await Order.findById(res.orderId).lean();
    expect(fresh).toMatchObject({ source: 'offline', totalAmount: 9000, status: 'awaiting_payment', paymentStatus: 'pending' });
    expect(String(fresh.salesUser)).toBe(String(exec._id));
    expect(String(fresh.crmLeadId)).toBe(String(lead._id)); // paying it marks this lead won
    expect(fresh.paymentLinkUrl).toBe('https://rzp.io/i/r1');

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: `+91${phone}`, template: 'checkout_rescue_v1' });
    expect(sent[0].params).toEqual([old.shippingAddress.fullName, '9,000', 'https://rzp.io/i/r1']);
    expect(sent[0].text).toBeUndefined(); // a template, never free text, whatever the 24-hour window says

    // The old web order is left exactly as it was.
    const before = await Order.findById(old._id).lean();
    expect(before).toMatchObject({ paymentStatus: 'failed', status: 'awaiting_payment', totalAmount: 10000 });

    // The sender now follows up on the lead, and the row says what happened.
    const l = await Lead.findById(lead._id).populate('assignedRep').lean();
    expect(String(l.assignedRep.user)).toBe(String(exec._id));
    const row = (await svc.listRescueQueue(exec, {})).rows.find((r) => r.leadId === String(lead._id));
    expect(row.rescue).toMatchObject({ state: 'ready', byName: 'Anu', total: 9000, message: { status: 'success' } });
    expect(row.canSend).toBe(false);
    expect(row.blocked).toMatch(/Anu sent a link on .* next one is allowed/);
  });

  it('ignores the client\'s number as a price: a total the server does not agree with sends nothing', async () => {
    const exec = await staff('executive');
    const { lead } = await failedCheckout({ qty: 1 }); // ₹5,000 today
    await expect(svc.sendRescue(exec, String(lead._id), { expectedTotal: 1 }, req, { deps }))
      .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/price changed to ₹5,000/) });
    await expect(svc.sendRescue(exec, String(lead._id), { expectedTotal: 'abc' }, req, { deps }))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(await Order.countDocuments({ crmLeadId: lead._id })).toBe(0);
    expect(rz.created).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('the old cart\'s price is never charged: a price RISE is charged at today\'s price after the salesperson saw it', async () => {
    const exec = await staff('executive');
    const { lead, product: p } = await failedCheckout({ qty: 1 }); // tried to pay ₹5,000
    await Product.updateOne({ _id: p._id }, { $set: { price: 5600 } });
    await expect(svc.sendRescue(exec, String(lead._id), { expectedTotal: 5000 }, req, { deps })).rejects.toMatchObject({ statusCode: 409 });
    const res = await quoteAndSend(exec, lead._id);
    expect((await Order.findById(res.orderId).lean()).totalAmount).toBe(5600);
  });

  it('a double click sends once; two salespeople at the same moment make ONE order and ONE message', async () => {
    const a = await staff(null, { isHead: true });
    const b = await staff(null, { isHead: true });
    const { lead } = await failedCheckout({ qty: 1 });
    const results = await Promise.allSettled([quoteAndSend(a, lead._id), quoteAndSend(b, lead._id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected').reason.statusCode).toBe(409);
    expect(await Order.countDocuments({ crmLeadId: lead._id })).toBe(1);
    expect(sent).toHaveLength(1);

    // And again a second later: refused, nothing new.
    await expect(quoteAndSend(a, lead._id)).rejects.toMatchObject({ statusCode: 409 });
    expect(await Order.countDocuments({ crmLeadId: lead._id })).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('after the 3-day gap a second link is allowed', async () => {
    const exec = await staff('executive');
    const { lead } = await failedCheckout({ qty: 1 });
    await quoteAndSend(exec, lead._id);
    await CheckoutRescue.updateOne({}, { $set: { at: new Date(Date.now() - 4 * DAY) } }).where({ lead: lead._id });
    const again = await quoteAndSend(exec, lead._id);
    expect(again.outcome).toBe('sent');
    expect((await CheckoutRescue.findOne({ lead: lead._id }).lean()).sends).toBe(2);
  });

  it('a customer who replied STOP gets nothing, and no order or link is made', async () => {
    const exec = await staff('executive');
    const { lead, phone } = await failedCheckout({ qty: 1 });
    await optOuts.optOut(`+91${phone}`, { source: 'whatsapp', keyword: 'STOP' });
    const row = (await svc.listRescueQueue(exec, {})).rows.find((r) => r.leadId === String(lead._id));
    expect(row).toMatchObject({ canSend: false, blocked: expect.stringMatching(/STOP/) });
    await expect(quoteAndSend(exec, lead._id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/STOP/) });
    expect(rz.created).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it('no WhatsApp consent at checkout → call instead; nothing made', async () => {
    const exec = await staff('executive');
    const { lead } = await failedCheckout({ qty: 1, optIn: false });
    await expect(quoteAndSend(exec, lead._id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/did not tick/) });
    expect(rz.created).toHaveLength(0);
  });

  it('template not approved yet, or WhatsApp in practice mode → the button is off and nothing is made', async () => {
    const exec = await staff('executive');
    const { lead } = await failedCheckout({ qty: 1 });
    delete process.env.WHATSAPP_TEMPLATE_CHECKOUT_RESCUE;
    const page = await svc.listRescueQueue(exec, {});
    expect(page.templateReady).toBe(false);
    await expect(quoteAndSend(exec, lead._id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Meta approval/) });

    process.env.WHATSAPP_TEMPLATE_CHECKOUT_RESCUE = 'checkout_rescue_v1';
    process.env.WHATSAPP_MODE = 'shadow';
    await expect(quoteAndSend(exec, lead._id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/practice mode/) });
    expect(rz.created).toHaveLength(0);
  });

  it('customer support can see the list but not send', async () => {
    const support = await staff('support');
    const { lead } = await failedCheckout({ qty: 1 });
    const page = await svc.listRescueQueue(support, {});
    expect(page.canSend).toBe(false);
    await expect(svc.sendRescue(support, String(lead._id), { expectedTotal: 5000 }, req, { deps })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('a customer someone else is following up is theirs to send to', async () => {
    const anu = await staff('executive', { name: 'Anu' });
    const ravi = await staff('executive', { name: 'Ravi' });
    const { lead } = await failedCheckout({ qty: 1 });
    const rep = await SalesRep.create({ name: 'Anu', user: anu._id });
    await Lead.updateOne({ _id: lead._id }, { $set: { assignedRep: rep._id } });
    await expect(quoteAndSend(ravi, lead._id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Anu is following up/) });
    await expect(quoteAndSend(anu, lead._id)).resolves.toMatchObject({ outcome: 'sent' });
  });

  it('an older website address with no landmark still gets a link (it is the customer\'s own address)', async () => {
    const exec = await staff('executive');
    const { lead } = await failedCheckout({ qty: 1, landmark: null });
    const res = await quoteAndSend(exec, lead._id);
    expect(res.outcome).toBe('sent');
    expect((await Order.findById(res.orderId).lean()).shippingAddress).toMatchObject({ houseNumber: '12B', city: 'Kochi' });
  });

  it('a product no longer on sale stops the link with a plain reason', async () => {
    const exec = await staff('executive');
    const { lead, product: p } = await failedCheckout({ qty: 1 });
    await Product.updateOne({ _id: p._id }, { $set: { isActive: false } });
    await expect(svc.quoteRescue(exec, String(lead._id))).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/no longer on sale/) });
  });

  it('a send that died after making its order is finished on the next click, not repeated', async () => {
    const exec = await staff('executive');
    const { lead, phone } = await failedCheckout({ qty: 1 });
    // The first send made its order + link, then the process died before recording it.
    const first = await quoteAndSend(exec, lead._id);
    const stuckAt = new Date(Date.now() - 20 * 60 * 1000);
    await CheckoutRescue.updateOne({ _id: `p:${phone}` }, { $set: { state: 'creating', order: null, at: stuckAt } });
    await Order.updateOne({ _id: first.orderId }, { $set: { createdAt: new Date(stuckAt.getTime() + 1000), whatsappNotified: [] } });
    await NotificationLog.deleteMany({});
    sent.length = 0;

    const again = await quoteAndSend(exec, lead._id);
    expect(again.orderId).toBe(first.orderId); // the same order, not a second payable link
    expect(await Order.countDocuments({ crmLeadId: lead._id })).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('the rescue\'s own sales order never shows up as a new attempt', async () => {
    const exec = await staff('executive');
    const { lead, phone } = await failedCheckout({ qty: 1 });
    const res = await quoteAndSend(exec, lead._id);
    await leadSyncService.upsertFromOrder(await Order.findById(res.orderId));
    const rows = (await svc.listRescueQueue(exec, {})).rows.filter((r) => r.phoneEnd === phone.slice(-4));
    expect(rows).toHaveLength(1);
    expect(rows[0].attempts).toBe(1);
  });
});
