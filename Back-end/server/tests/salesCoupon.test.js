/**
 * GTM salesman one-time coupons — REAL database, REAL transactions.
 *
 * The money invariants this file proves (services/salesCouponService.js):
 *   - only a GTM seller makes one, within the 10% rule, for active products;
 *   - the discount lands on the chosen products only, server-priced (client totals ignored);
 *   - single-use under a double submit / two customers at once;
 *   - expired / wrong product / seller gone → refused at checkout;
 *   - an unpaid order carries NO seller; the verified payment credits the creator once,
 *     however many times the webhook lands, and Roav Points are earned once.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import { useTransactionalDb } from './helpers/replicaSet.js';

process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret';
process.env.INCENTIVES_START_MONTH = '2020-01';
delete process.env.REDIS_URL;

const { default: Product } = await import('../models/Product.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Coupon } = await import('../models/Coupon.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: CouponUserUsage } = await import('../models/CouponUserUsage.js');
const { default: CouponRedemption } = await import('../models/CouponRedemption.js');
const { default: IncentiveLedgerEntry } = await import('../models/IncentiveLedgerEntry.js');
const { default: IncentiveMonth } = await import('../models/IncentiveMonth.js');
const { default: IncentiveRuleSet } = await import('../models/IncentiveRuleSet.js');
const { default: orderService } = await import('../services/orderService.js');
const { default: pricingService, toPublicQuote } = await import('../services/pricingService.js');
const salesCoupons = await import('../services/salesCouponService.js');
const ledger = await import('../services/incentives/ledgerService.js');
const { creditSalesCoupon } = await import('../utils/salesCouponCredit.js');

jest.setTimeout(60000);

let razorpayService;

const ADDRESS = {
  fullName: 'Coupon Buyer', phone: '9999999999', addressLine1: '1 Test St',
  city: 'Mumbai', state: 'MH', postalCode: '400001', country: 'India',
};

let seq = 0;
const uniq = () => `${Date.now()}${++seq}`;
const seedProduct = (price, over = {}) => Product.create({
  name: `Part ${price}`, slug: `part-${price}-${uniq()}`, description: 'x', price, stock: 'in', brand: 'B', isActive: true, ...over,
});
const seedCustomer = () => User.create({ name: 'Buyer', email: `b${uniq()}@x.com`, passwordHash: 'x' });
const seedSeller = (staff = {}) => User.create({
  name: 'Asha GTM', email: `s${uniq()}@x.com`, passwordHash: 'x', role: 'staff',
  staff: { team: 'sales', active: true, subRole: 'lead', ...staff },
});

function captured(order, paymentId) {
  return {
    payment: {
      entity: {
        id: paymentId, order_id: `order_${order._id}`, amount: Math.round(order.totalAmount * 100),
        currency: 'INR', method: 'card', notes: { orderId: String(order._id) },
      },
    },
  };
}

beforeAll(async () => {
  await useTransactionalDb({ warmUp: true });
  await Promise.all([
    Payment.syncIndexes(), CouponUserUsage.init(), CouponRedemption.init(), Coupon.init(),
    IncentiveLedgerEntry.init(), IncentiveMonth.init(), IncentiveRuleSet.init(),
  ]);
  razorpayService = (await import('../services/razorpayService.js')).default;
});

afterEach(async () => {
  for (const key in mongoose.connection.collections) await mongoose.connection.collections[key].deleteMany();
});

describe('making a coupon (GTM panel)', () => {
  it('makes a hidden, one-time code tied to the seller and the chosen products', async () => {
    const seller = await seedSeller();
    const p = await seedProduct(12000);
    const c = await salesCoupons.createSalesCoupon(seller, { productIds: [String(p._id)], type: 'percentage', value: 5 });
    expect(c.code).toMatch(/^GTM[A-HJ-NP-Z2-9]{6}$/);
    expect(c.status).toBe('unused');
    const doc = await Coupon.findOne({ code: c.code }).lean();
    expect(doc).toMatchObject({ visibility: 'hidden', usageLimit: 1, usageLimitPerUser: 1, type: 'percentage', value: 5 });
    expect(String(doc.salesUser)).toBe(String(seller._id));
    expect(doc.appliesTo.products.map(String)).toEqual([String(p._id)]);
  });

  it('refuses anyone who is not a GTM seller', async () => {
    const p = await seedProduct(1000);
    const support = await seedSeller({ subRole: 'support' });
    const customer = await seedCustomer();
    for (const actor of [support, customer]) {
      await expect(salesCoupons.createSalesCoupon(actor, { productIds: [String(p._id)], type: 'percentage', value: 5 }))
        .rejects.toMatchObject({ statusCode: 403 });
    }
    expect(await Coupon.countDocuments()).toBe(0);
  });

  it('holds the 10% rule: % above 10, or ₹ above 10% of the cheapest product/variant', async () => {
    const seller = await seedSeller();
    const cheap = await seedProduct(2000);
    const dear = await seedProduct(20000, {
      productType: 'variable',
      variants: [{ label: 'Small', price: 5000, stock: 'in' }, { label: 'Large', price: 20000, stock: 'in' }],
    });
    const ids = [String(cheap._id), String(dear._id)];
    await expect(salesCoupons.createSalesCoupon(seller, { productIds: ids, type: 'percentage', value: 10.5 })).rejects.toThrow(/at most 10%/);
    await expect(salesCoupons.createSalesCoupon(seller, { productIds: ids, type: 'fixed', value: 201 })).rejects.toThrow(/At most ₹200/);
    await expect(salesCoupons.createSalesCoupon(seller, { productIds: [String(dear._id)], type: 'fixed', value: 501 })).rejects.toThrow(/At most ₹500/);
    await expect(salesCoupons.createSalesCoupon(seller, { productIds: ids, type: 'fixed', value: 200 })).resolves.toMatchObject({ status: 'unused' });
    await expect(salesCoupons.createSalesCoupon(seller, { productIds: ids, type: 'percentage', value: 10 })).resolves.toMatchObject({ status: 'unused' });
  });

  it('refuses bad input: no products, inactive product, zero, past or far expiry', async () => {
    const seller = await seedSeller();
    const p = await seedProduct(1000);
    const off = await seedProduct(1000, { isActive: false });
    const ok = { productIds: [String(p._id)], type: 'percentage', value: 5 };
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, productIds: [] })).rejects.toThrow(/at least one product/);
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, productIds: [String(off._id)] })).rejects.toThrow(/no longer on the website/);
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, productIds: ['nope'] })).rejects.toThrow(/not valid/);
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, value: 0 })).rejects.toThrow(/above 0/);
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, type: 'free_shipping' })).rejects.toThrow(/% or ₹/);
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, expiresAt: new Date(Date.now() - 1000).toISOString() })).rejects.toThrow(/future/);
    await expect(salesCoupons.createSalesCoupon(seller, { ...ok, expiresAt: new Date(Date.now() + 200 * 864e5).toISOString() })).rejects.toThrow(/180 days/);
  });
});

describe('using it on the website', () => {
  async function setup({ value = 10, type = 'percentage', expiresAt } = {}) {
    const seller = await seedSeller();
    const chosen = await seedProduct(10000);
    const other = await seedProduct(5000);
    const c = await salesCoupons.createSalesCoupon(seller, { productIds: [String(chosen._id)], type, value, expiresAt });
    return { seller, chosen, other, code: c.code };
  }

  it('discounts the chosen product only, priced by the server whatever the client sends', async () => {
    const { seller, chosen, other, code } = await setup();
    const buyer = await seedCustomer();
    const order = await orderService.createOrder(
      buyer._id,
      [{ product: chosen._id, quantity: 1 }, { product: other._id, quantity: 1 }],
      ADDRESS,
      // Tampered client money: all ignored.
      { couponCode: code.toLowerCase(), totalAmount: 1, discount: 14999, couponDiscount: 14999, shippingCost: -500 },
    );
    expect(order.couponCode).toBe(code);
    expect(order.couponDiscount).toBe(1000); // 10% of the ₹10,000 part, nothing off the ₹5,000 one
    expect(order.subtotal).toBe(15000);
    expect(order.totalAmount).toBe(14000 + order.shippingCost);
    // Snapshot of who sold it, but NOT credited yet: the order is unpaid.
    expect(order.salesUser ?? null).toBeNull();
    expect(order.salesCoupon).toMatchObject({ code, sellerName: 'Asha GTM' });
    expect(String(order.salesCoupon.seller)).toBe(String(seller._id));
  });

  it('refuses a cart without the chosen product', async () => {
    const { other, code } = await setup();
    const buyer = await seedCustomer();
    await expect(orderService.createOrder(buyer._id, [{ product: other._id, quantity: 1 }], ADDRESS, { couponCode: code }))
      .rejects.toThrow(/does not apply/);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(0);
  });

  it('refuses an expired code at checkout', async () => {
    const { chosen, code } = await setup({ expiresAt: new Date(Date.now() + 60_000).toISOString() });
    await Coupon.updateOne({ code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const buyer = await seedCustomer();
    await expect(orderService.createOrder(buyer._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: code }))
      .rejects.toThrow(/expired/);
  });

  it('stops working once the seller is no longer a GTM seller', async () => {
    const { seller, chosen, code } = await setup();
    await User.updateOne({ _id: seller._id }, { $set: { 'staff.active': false } });
    const buyer = await seedCustomer();
    await expect(orderService.createOrder(buyer._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: code }))
      .rejects.toThrow(/no longer available/);
  });

  it('keeps the seller off the public quote', async () => {
    const { chosen, code } = await setup();
    const buyer = await seedCustomer();
    const quote = await pricingService.computeQuote({ items: [{ product: chosen._id, quantity: 1 }], couponCode: code, userId: buyer._id });
    expect(quote.salesSeller).toBeTruthy();
    const pub = toPublicQuote(quote);
    expect(pub.salesSeller).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain('Asha');
  });

  it('is single-use when two customers check out at the same moment', async () => {
    const { chosen, code } = await setup();
    const [a, b] = await Promise.all([seedCustomer(), seedCustomer()]);
    const results = await Promise.allSettled([
      orderService.createOrder(a._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: code }),
      orderService.createOrder(b._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: code }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(1);
    expect(await CouponRedemption.countDocuments()).toBe(1);
    expect(await Order.countDocuments({ couponCode: code })).toBe(1);
  });

  it('is single-use under a double submit by the same customer', async () => {
    const { chosen, code } = await setup();
    const buyer = await seedCustomer();
    const submit = () => orderService.createOrder(buyer._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: code });
    const results = await Promise.allSettled([submit(), submit()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(1);
  });
});

describe('verified payment → credited to the salesperson', () => {
  async function paidFlow() {
    const seller = await seedSeller();
    const chosen = await seedProduct(10000);
    const c = await salesCoupons.createSalesCoupon(seller, { productIds: [String(chosen._id)], type: 'fixed', value: 500 });
    const buyer = await seedCustomer();
    const order = await orderService.createOrder(buyer._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: c.code });
    return { seller, buyer, chosen, order, code: c.code };
  }

  it('credits the creator once, however many times the webhook lands', async () => {
    const { seller, order } = await paidFlow();
    const payload = captured(order, `pay_${uniq()}`);
    await Promise.allSettled([
      razorpayService.handlePaymentCaptured(payload),
      razorpayService.handlePaymentCaptured(payload),
    ]);
    await razorpayService.handlePaymentCaptured(payload); // late retry

    const fresh = await Order.findById(order._id).lean();
    expect(fresh.paymentStatus).toBe('paid');
    expect(String(fresh.salesUser)).toBe(String(seller._id));
    expect(fresh.salesAttribution).toHaveLength(1);
    expect(fresh.salesAttribution[0]).toMatchObject({ byName: 'Salesman coupon', toName: 'Asha GTM', changeId: `coupon:${order._id}` });
    expect(await Payment.countDocuments({ order: order._id })).toBe(1);
  });

  it('earns the creator Roav Points once (ledger re-run is a no-op)', async () => {
    const { seller, order } = await paidFlow();
    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    await ledger.processOrderById(order._id);
    const first = await IncentiveLedgerEntry.find({ order: order._id, type: 'earn' }).lean();
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((r) => r.earnerKey === `u:${seller._id}`)).toBe(true);
    await ledger.processOrderById(order._id);
    await ledger.processOrderById(order._id);
    expect(await IncentiveLedgerEntry.countDocuments({ order: order._id, type: 'earn' })).toBe(first.length);
  });

  it('an unpaid order earns nothing and names no seller', async () => {
    const { order } = await paidFlow();
    await ledger.processOrderById(order._id);
    expect(await IncentiveLedgerEntry.countDocuments({ order: order._id })).toBe(0);
    expect((await Order.findById(order._id).lean()).salesUser ?? null).toBeNull();
  });

  it('the self-heal path (a recorded payment the order missed) also credits, once', async () => {
    const { seller, order } = await paidFlow();
    const payload = captured(order, `pay_${uniq()}`);
    await razorpayService.handlePaymentCaptured(payload);
    await Order.updateOne({ _id: order._id }, { $set: { salesUser: null, salesAttribution: [] } });
    await razorpayService.processPaymentSuccess(String(order._id), payload.payment.entity, null);
    await razorpayService.processPaymentSuccess(String(order._id), payload.payment.entity, null);
    const fresh = await Order.findById(order._id).lean();
    expect(String(fresh.salesUser)).toBe(String(seller._id));
    expect(fresh.salesAttribution).toHaveLength(1);
  });

  it('the spent code refuses the next customer', async () => {
    const { chosen, order, code } = await paidFlow();
    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    const next = await seedCustomer();
    await expect(orderService.createOrder(next._id, [{ product: chosen._id, quantity: 1 }], ADDRESS, { couponCode: code }))
      .rejects.toThrow(/usage limit/);
  });

  it('lists the seller\'s own coupons with their status', async () => {
    const { seller, order, code } = await paidFlow();
    const p = await seedProduct(3000);
    const unused = await salesCoupons.createSalesCoupon(seller, { productIds: [String(p._id)], type: 'percentage', value: 5 });
    const expiring = await salesCoupons.createSalesCoupon(seller, { productIds: [String(p._id)], type: 'percentage', value: 5, expiresAt: new Date(Date.now() + 60_000).toISOString() });
    await Coupon.updateOne({ code: expiring.code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const someoneElse = await seedSeller();
    await salesCoupons.createSalesCoupon(someoneElse, { productIds: [String(p._id)], type: 'percentage', value: 5 });

    let list = await salesCoupons.listMySalesCoupons(seller);
    const byCode = Object.fromEntries(list.coupons.map((c) => [c.code, c]));
    expect(list.coupons).toHaveLength(3); // never another seller's
    expect(byCode[code]).toMatchObject({ status: 'waiting' });
    expect(byCode[unused.code].status).toBe('unused');
    expect(byCode[expiring.code].status).toBe('expired');

    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    list = await salesCoupons.listMySalesCoupons(seller);
    const used = list.coupons.find((c) => c.code === code);
    expect(used.status).toBe('used');
    expect(used.order).toMatchObject({ id: String(order._id), paymentStatus: 'paid' });
    expect(used.products[0].name).toBe('Part 10000');
  });

  it('pages the list with a cursor, newest first, no repeats', async () => {
    const seller = await seedSeller();
    const p = await seedProduct(3000);
    const docs = Array.from({ length: salesCoupons.SALES_COUPON_RULES.pageSize + 3 }, (_, i) => ({
      code: `GTMPAGE${i}`, type: 'percentage', value: 5, visibility: 'hidden', usageLimit: 1, salesUser: seller._id,
      appliesTo: { products: [p._id] },
    }));
    await Coupon.insertMany(docs);
    const one = await salesCoupons.listMySalesCoupons(seller);
    expect(one.coupons).toHaveLength(salesCoupons.SALES_COUPON_RULES.pageSize);
    expect(one.nextCursor).toBeTruthy();
    const two = await salesCoupons.listMySalesCoupons(seller, { cursor: one.nextCursor });
    expect(two.coupons).toHaveLength(3);
    expect(two.nextCursor).toBeNull();
    const all = [...one.coupons, ...two.coupons].map((c) => c.id);
    expect(new Set(all).size).toBe(all.length);
    // Garbage cursor = first page, never a crash.
    expect((await salesCoupons.listMySalesCoupons(seller, { cursor: '!!' })).coupons).toHaveLength(salesCoupons.SALES_COUPON_RULES.pageSize);
  });
});

describe('creditSalesCoupon (pure)', () => {
  it('never overrides a seller already on the order, and is a no-op without a coupon seller', () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const credited = { _id: 'o1', salesUser: a, salesCoupon: { seller: b, code: 'GTMX', sellerName: 'B' } };
    expect(creditSalesCoupon(credited)).toBe(false);
    expect(credited.salesUser).toBe(a);
    const plain = { _id: 'o2', salesUser: null };
    expect(creditSalesCoupon(plain)).toBe(false);
    expect(plain.salesUser).toBeNull();
  });
});
