/**
 * "Edit" on a GTM seller's own order (owner, 2 Jan 2027).
 *
 * Contract:
 *   • a seller corrects delivery details on their OWN order only; the GTM head on any;
 *   • only until a parcel leaves; money, products and PIN code never change here;
 *   • every save keeps who, when, why and old → new, and tells the team packing it;
 *   • two people saving at once, or a payment landing meanwhile, lose nothing.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const enqueued = [];
const realQueues = await import('../queue/queues.js');
jest.unstable_mockModule('../queue/queues.js', () => ({
  ...realQueues,
  enqueueNotification: (name, data) => { enqueued.push({ name, data }); },
}));

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: SalesQuotation } = await import('../models/SalesQuotation.js');
const { auditRows } = await import('./helpers/auditRows.js');
const sales = await import('../services/salesOrderService.js');
const { salesOrderEditState } = await import('../services/salesOrderEditState.js');

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { enqueued.length = 0; await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

const req = (user) => ({ user, headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' });
let n = 0;
const staff = (team, { isHead = false, subRole } = {}) => {
  n += 1;
  return User.create({
    name: `${team} ${n}`, email: `${team}${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x',
    role: 'staff', staff: { team, isHead, active: true, ...(subRole ? { subRole } : {}) },
  });
};
const ADDRESS = {
  fullName: 'Asha Sample', phone: '9876543210', houseNumber: 'Flat 4B', addressLine1: 'Marine Drive, Ernakulam',
  landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India',
};
const makeOrder = (seller, over = {}) => Order.create({
  user: new mongoose.Types.ObjectId(), salesUser: seller?._id,
  items: [{ product: new mongoose.Types.ObjectId(), name: 'Roof rail', price: 42400, quantity: 1 }],
  shippingAddress: ADDRESS, subtotal: 42400, totalAmount: 42400, status: 'processing', paymentStatus: 'paid', ...over,
});
const SHIP_FIRST = {
  paymentStatus: 'pending', payLater: { approvedAt: new Date(), reason: 'Regular customer' },
  workflow: { enteredAt: new Date(), history: [{ at: new Date(), action: 'entered', note: 'x' }] },
};
const fix = { address: { houseNumber: 'Flat 9C' }, reason: 'Customer gave the right flat' };
const edit = (who, order, body = fix) => sales.editSalesOrderDelivery(who, String(order._id), body, req(who));
const stored = (order) => Order.findById(order._id).lean();

describe('whose order', () => {
  it('a lead and an executive edit their own', async () => {
    for (const subRole of ['lead', 'executive']) {
      const me = await staff('sales', { subRole });
      const order = await makeOrder(me);
      const res = await edit(me, order);
      expect(res.shippingAddress.houseNumber).toBe('Flat 9C');
    }
  });

  it("a lead is refused a teammate's order and nothing changes", async () => {
    const [me, mate] = [await staff('sales', { subRole: 'lead' }), await staff('sales', { subRole: 'lead' })];
    const order = await makeOrder(mate);
    await expect(edit(me, order)).rejects.toMatchObject({ statusCode: 403 });
    expect((await stored(order)).shippingAddress.houseNumber).toBe('Flat 4B');
  });

  it('the GTM head edits any sales order; support, other teams and website orders are refused', async () => {
    const seller = await staff('sales', { subRole: 'lead' });
    const head = await staff('sales', { isHead: true });
    const order = await makeOrder(seller);
    expect((await edit(head, order)).shippingAddress.houseNumber).toBe('Flat 9C');

    for (const who of [await staff('sales', { subRole: 'support' }), await staff('operations'), await staff('accounts')]) {
      await expect(edit(who, order, { ...fix, address: { houseNumber: 'X 1' } })).rejects.toMatchObject({ statusCode: 403 });
    }
    await expect(edit(head, await makeOrder(null))).rejects.toMatchObject({ statusCode: 404 });
  });

  it('an order credited to someone else between the check and the save is refused', async () => {
    const [me, mate] = [await staff('sales', { subRole: 'lead' }), await staff('sales', { subRole: 'lead' })];
    const order = await makeOrder(me);
    const real = Order.findOneAndUpdate.bind(Order);
    const spy = jest.spyOn(Order, 'findOneAndUpdate').mockImplementationOnce(async (...args) => {
      await Order.updateOne({ _id: order._id }, { $set: { salesUser: mate._id } });
      return real(...args);
    });
    await expect(edit(me, order)).rejects.toMatchObject({ statusCode: 403 });
    spy.mockRestore();
    expect((await stored(order)).shippingAddress.houseNumber).toBe('Flat 4B');
  });

  it('over HTTP, without signing in, it is refused', async () => {
    const order = await makeOrder(await staff('sales', { subRole: 'lead' }));
    const res = await request(app).patch(`/api/v1/staff/sales/orders/${order._id}/shipping-address`).send(fix);
    expect([401, 403]).toContain(res.status);
    expect((await stored(order)).shippingAddress.houseNumber).toBe('Flat 4B');
  });
});

describe('which orders', () => {
  it('unpaid, ship before payment and paid orders are open until a parcel leaves', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    for (const over of [{ status: 'awaiting_payment', paymentStatus: 'pending' }, SHIP_FIRST, {}]) {
      expect((await edit(me, await makeOrder(me, over))).shippingAddress.houseNumber).toBe('Flat 9C');
    }
  });

  it.each([
    ['sent', { status: 'shipped' }],
    ['delivered', { status: 'delivered' }],
    ['cancelled', { status: 'cancelled' }],
    ['with one parcel already sent', { shipments: [{ sequence: 1, status: 'shipped', lines: [] }] }],
  ])('an order %s is locked', async (_l, over) => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me, over);
    await expect(edit(me, order)).rejects.toMatchObject({ statusCode: 409 });
    expect((await stored(order)).addressChanges).toBeUndefined();
  });
});

describe('what is saved', () => {
  it('ignores money, products and status sent along, and refuses a PIN code change', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me);
    await edit(me, order, {
      ...fix, totalAmount: 1, subtotal: 1, items: [], status: 'delivered', paymentStatus: 'refunded', salesUser: null,
      address: { ...fix.address, totalAmount: 1 },
    });
    const now = await stored(order);
    expect(now).toMatchObject({ totalAmount: 42400, subtotal: 42400, status: 'processing', paymentStatus: 'paid' });
    expect(now.items[0].price).toBe(42400);
    expect(String(now.salesUser)).toBe(String(me._id));
    expect(now.shippingAddress.totalAmount).toBeUndefined();
    await expect(edit(me, order, { address: { postalCode: '110001' }, reason: 'typo' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('keeps who, when, why, old → new; audits; and shows the teams without the address itself', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me, SHIP_FIRST);
    const res = await edit(me, order);

    expect(res.edit.changes).toEqual([{
      at: expect.any(Date), by: me.name, reason: fix.reason,
      fields: [{ label: 'House name / flat / building', from: 'Flat 4B', to: 'Flat 9C' }],
    }]);
    const now = await stored(order);
    expect(String(now.addressChanges[0].by)).toBe(String(me._id));
    const line = now.workflow.history.at(-1);
    expect(line).toMatchObject({ action: 'address_changed', team: 'sales', byName: me.name });
    expect(line.note).toContain(fix.reason);
    expect(line.note).not.toContain('9C');
    expect(enqueued).toContainEqual({ name: 'post-team-chat-update', data: { event: 'address_changed', orderId: String(order._id), by: me.name } });
    expect(await auditRows({ resource: 'OrderShippingAddress', resourceId: String(order._id) })).toHaveLength(1);
  });

  it('an order the teams do not have yet gets no workflow and no team note', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me, { status: 'awaiting_payment', paymentStatus: 'pending' });
    await edit(me, order);
    expect((await stored(order)).workflow?.enteredAt).toBeUndefined();
    expect((await stored(order)).workflow?.history).toBeUndefined();
    expect(enqueued.filter((e) => e.data?.event === 'address_changed')).toHaveLength(0);
  });

  it("carries the street to the order's quotation, so editing the products later keeps it", async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me, { status: 'awaiting_payment', paymentStatus: 'pending' });
    const q = new SalesQuotation({
      number: 'QT-0000ABCD', version: 1, status: 'accepted', order: order._id, salesUser: me._id, salesRep: new mongoose.Types.ObjectId(),
      customer: { name: 'Asha Sample', phone: '9876543210', email: '' }, shippingAddress: ADDRESS,
      items: [{ custom: true, name: 'Roof rail', quantity: 1, price: 42400 }], subtotal: 42400, totalAmount: 42400, validUntil: new Date(),
    });
    await q.save();
    await edit(me, order);
    const after = await SalesQuotation.findById(q._id).lean();
    expect(after.shippingAddress).toMatchObject({ houseNumber: 'Flat 9C', postalCode: '682001' });
    expect(after).toMatchObject({ totalAmount: 42400, version: 1, status: 'accepted' });
  });
});

describe('at the same time', () => {
  it('a form opened before someone else saved is refused, not written over theirs', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const head = await staff('sales', { isHead: true });
    const order = await makeOrder(me);
    await edit(head, order, { address: { city: 'Ernakulam' }, reason: 'City corrected' });
    await expect(edit(me, order, { ...fix, was: ADDRESS })).rejects.toMatchObject({ statusCode: 409 });
    expect((await stored(order)).shippingAddress).toMatchObject({ city: 'Ernakulam', houseNumber: 'Flat 4B' });
  });

  it('two saves together: one wins, the other is told', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me);
    const done = await Promise.allSettled([
      edit(me, order, { address: { houseNumber: 'Flat 1' }, reason: 'first', was: ADDRESS }),
      edit(me, order, { address: { houseNumber: 'Flat 2' }, reason: 'second', was: ADDRESS }),
    ]);
    expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await stored(order)).addressChanges).toHaveLength(1);
  });

  it('a payment landing during the save keeps both the payment and the new address', async () => {
    const me = await staff('sales', { subRole: 'lead' });
    const order = await makeOrder(me, { status: 'awaiting_payment', paymentStatus: 'pending' });
    const real = Order.findOneAndUpdate.bind(Order);
    const spy = jest.spyOn(Order, 'findOneAndUpdate').mockImplementationOnce(async (...args) => {
      await Order.updateOne({ _id: order._id }, { $set: { status: 'processing', paymentStatus: 'paid' } });
      return real(...args);
    });
    await edit(me, order);
    spy.mockRestore();
    const now = await stored(order);
    expect(now).toMatchObject({ status: 'processing', paymentStatus: 'paid', totalAmount: 42400 });
    expect(now.shippingAddress.houseNumber).toBe('Flat 9C');
  });
});

describe('what the Edit window says', () => {
  const q = { _id: new mongoose.Types.ObjectId() };
  const base = { status: 'processing', paymentStatus: 'paid', shipments: [] };
  const state = (over, quotation = q) => salesOrderEditState({ ...base, ...over }, quotation);

  it('unpaid with a quotation: delivery and products both open', () => {
    expect(state({ status: 'awaiting_payment', paymentStatus: 'pending' })).toMatchObject({
      delivery: { allowed: true, reason: null }, products: { allowed: true, reason: null, quotationId: String(q._id) },
    });
  });

  it.each([
    ['ship before payment, not sent', SHIP_FIRST, true, /ship before payment at this price/],
    ['ship before payment, sent', { ...SHIP_FIRST, status: 'shipped' }, false, /has been sent/],
    ['paid', {}, true, /is paid/],
    ['delivered', { status: 'delivered' }, false, /is paid/],
    ['cancelled', { status: 'cancelled', paymentStatus: 'pending' }, false, /cancelled/],
    ['part paid', { status: 'awaiting_payment', paymentStatus: 'pending', paymentParts: [{ status: 'paid' }] }, true, /Part of this order/],
    ['bank transfer waiting', { status: 'awaiting_payment', paymentStatus: 'pending', bankTransferPendingAt: new Date() }, true, /bank transfer/],
  ])('%s: products locked, with the reason', (_l, over, delivery, reason) => {
    const s = state(over);
    expect(s.delivery.allowed).toBe(delivery);
    expect(s.products).toMatchObject({ allowed: false, quotationId: null, reason: expect.stringMatching(reason) });
  });

  it('an older order without a quotation says what to do instead', () => {
    expect(state({ status: 'awaiting_payment', paymentStatus: 'pending' }, null).products.reason).toMatch(/new quotation/);
  });
});
