/**
 * What customers and guests can read about where an order ships from, through the real
 * routes (order page, order list, cancelling, guest tracking, the cart quote).
 *
 * What must hold:
 *   - NEVER a supplier's name, address, id or name key — switched on or off;
 *   - switched off: every answer is as before, with no `shipsFrom` in it;
 *   - the words at the PIN step are true of what is charged.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Supplier from '../models/Supplier.js';
import FeatureFlag from '../models/FeatureFlag.js';
import cacheService from '../services/cacheService.js';
import { featureCacheKey } from '../config/featureFlags.js';
import { DEFAULT_RATE_CARD, computeDeliveryFees } from '../utils/deliveryFees.js';
import { quoteShipsFrom } from '../utils/shipsFrom.js';
import { shipsFromForQuote } from '../services/shipsFromView.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const SECRET = { name: 'Zebra Secret Traders', address: '44 Hidden Lane, Karol Bagh', phone: '9811122233' };
const flag = async (enabled) => {
  await FeatureFlag.updateOne({ app: 'storefront', key: 'ships-from' }, { $set: { enabled } }, { upsert: true });
  await cacheService.delete(featureCacheKey('storefront'));
};

let buyer;
let agent;
let csrf;
let supplier;
let order;

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(async () => {
  await flag(true);
  buyer = await User.create({ name: 'Ravi', email: 'ravi@autobacs.test', role: 'customer', phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email: buyer.email, password: PW });
  csrf = res.headers['set-cookie'].find((c) => c.startsWith('XSRF-TOKEN=')).split(';')[0].split('=')[1];
  supplier = await Supplier.create({ ...SECRET, nameKey: SECRET.name.toLowerCase(), shipsFromCity: 'Delhi', payment: { method: 'none' } });
  const itemId = new mongoose.Types.ObjectId();
  order = await Order.create({
    user: buyer._id, trackingNumber: 'AWB123456', carrier: { name: 'Delhivery', code: 'DELHIVERY' },
    items: [{ _id: itemId, product: new mongoose.Types.ObjectId(), name: 'Light bar', price: 4500, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 4500, totalAmount: 4500, status: 'processing', paymentStatus: 'paid', paidAt: new Date(),
    workflow: {
      enteredAt: new Date(), open: true,
      lines: [{ itemId, stock: 'ordered', supplierName: SECRET.name }],
      history: [{ at: new Date(), action: 'stock_ordered', note: `Supplier: ${SECRET.name}`, byName: 'Aromal' }],
      shipsFrom: {
        rev: 1, lines: [{ itemId, places: [{ source: `s:${SECRET.name.toLowerCase()}`, city: 'Delhi' }] }],
        confirmedAt: new Date(), confirmedByName: 'Aromal', noticeRev: 1, noticePlaces: ['Partner warehouse, Delhi'],
      },
    },
  });
});
afterEach(async () => { await dbHandler.clearDatabase(); await cacheService.delete(featureCacheKey('storefront')); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

const noLeak = (body) => {
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/zebra|secret traders|hidden lane|karol|9811122233|aromal/i);
  expect(text).not.toContain(String(supplier._id));
  expect(text).not.toMatch(/supplierName|"workflow"|"source":"(s:|own)|"confirmedBy|"notice/);
};

describe('order answers', () => {
  test.each([true, false])('no supplier detail anywhere (switch %s)', async (on) => {
    await flag(on);
    const page = await agent.get(`${BASE}/orders/${order._id}`);
    expect(page.status).toBe(200);
    noLeak(page.body);
    const list = await agent.get(`${BASE}/orders`);
    expect(list.body.orders).toHaveLength(1);
    noLeak(list.body);
    await Order.updateOne({ _id: order._id }, { $set: { status: 'shipped' } });
    const track = await request(app).get(`${BASE}/orders/track/AWB123456`);
    expect(track.status).toBe(200);
    noLeak(track.body);

    const want = { confirmed: true, from: 'Partner warehouse, Delhi', to: 'Kochi, Kerala', note: '' };
    if (on) {
      expect(page.body.order.shipsFrom).toEqual(want);
      expect(track.body.shipsFrom).toEqual(want);
    } else {
      expect(page.body.order).not.toHaveProperty('shipsFrom');
      expect(track.body).not.toHaveProperty('shipsFrom');
    }
  });

  test('cancelling hands the customer their order without the team workflow', async () => {
    const res = await agent.put(`${BASE}/orders/${order._id}/cancel`).set('X-XSRF-TOKEN', csrf).send({ reason: 'changed_mind' });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('cancelled');
    noLeak(res.body);
    expect((await agent.get(`${BASE}/orders/${order._id}`)).body.order).not.toHaveProperty('shipsFrom');
  });
});

describe('the words at the PIN step', () => {
  const card = (over = {}) => ({ ...DEFAULT_RATE_CARD, chargeAtCheckout: true, ...over });
  const box = (weightKg) => ({ weightKg, lengthCm: 10, breadthCm: 10, heightCm: 10 });
  const priced = (c, { kg = 1, isRemote = false, waived = false } = {}) => {
    const fees = computeDeliveryFees({ lines: [{ quantity: 1, product: { shippingSize: box(kg) } }], goodsPaise: 500000, isRemote, distanceKm: 2000, card: c });
    return {
      shippingCost: waived ? 0 : fees.totalPaise / 100,
      deliveryFees: { ...fees, needsPin: false, place: { district: 'Ernakulam', state: 'Kerala' }, lines: fees.lines.map((l) => ({ ...l, amount: l.amountPaise / 100 })) },
    };
  };
  const note = (c, o) => quoteShipsFrom(priced(c, o), { pin: '682001', card: c }).note;
  const NETWORK = 'Your order ships through our nationwide warehouse network. You will see the city on your order once our team confirms it.';

  test('one rate for every distance: distance is not given as a reason', () => {
    expect(quoteShipsFrom(priced(card()), { pin: '682001', card: card() })).toEqual({
      from: 'Our nationwide warehouse network', to: 'Ernakulam, Kerala',
      note: `${NETWORK} The delivery charge depends on the size, weight and value of your items. Some remote PIN codes cost more. The charge stays the same whichever of our warehouses your order ships from.`,
    });
  });
  test('rates that differ by distance: said, for the kind of parcel they differ for', () => {
    const c = card({ distanceBands: [{ upToKm: 500, ratePerKg: 16 }, { upToKm: null, ratePerKg: 30 }] });
    expect(note(c, { kg: 60 })).toContain('and on how far your PIN code is');
    expect(note(c, { kg: 1 })).not.toContain('how far');
  });
  test('remote-area fee: the exact amount, only when charged', () => {
    expect(note(card(), { isRemote: true })).toContain('It includes a ₹750 remote area fee for your PIN code.');
    expect(note(card({ remoteAreaFee: 0 }))).not.toMatch(/remote/i);
  });
  test('₹0 — fees off, or waived by an offer: no reasons for a charge that is not there', () => {
    const free = `${NETWORK} There is no delivery charge on this order.`;
    expect(note(card(), { waived: true })).toBe(free);
    expect(quoteShipsFrom({ deliveryFees: null, shippingCost: 0 }, { pin: '682001' })).toEqual({ from: 'Our nationwide warehouse network', to: 'PIN 682001', note: free });
  });
  test('nothing before a valid PIN, or while switched off', async () => {
    const q = { deliveryFees: null, shippingCost: 0 };
    expect(await shipsFromForQuote(q, '')).toBeNull();
    expect(await shipsFromForQuote(q, '12')).toBeNull();
    expect((await shipsFromForQuote(q, '682001')).to).toBe('PIN 682001');
    await flag(false);
    expect(await shipsFromForQuote(q, '682001')).toBeNull();
  });
});
