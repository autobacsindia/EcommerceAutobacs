/**
 * GTM salesman one-time coupons — REAL database, REAL transactions.
 *
 * The money invariants this file proves (services/salesCouponService.js):
 *   - only a GTM seller makes one, within the owner's limits (5% / ₹2,500 / 10% of the
 *     minimum order; ₹25,000 minimum by default, never below ₹10,000; 15 min–24 h);
 *   - whole-order discount, server-priced (client totals ignored);
 *   - single-use under a double submit / two customers at once;
 *   - expired / below minimum / wrong customer / seller gone → refused at checkout;
 *   - an unpaid order carries NO seller; the verified payment credits the creator once,
 *     however many times the webhook lands, Roav Points are earned once and reversed
 *     on a refund;
 *   - admin cannot edit the money terms or delete it (history).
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
const seedCustomer = (phone = undefined) => User.create({ name: 'Buyer', email: `b${uniq()}@x.com`, passwordHash: 'x', ...(phone && { phone }) });
// The customer each coupon below is made for (ADDRESS.phone).
const CUSTOMER_PHONE = '9999999999';
const make = (seller, over = {}) => salesCoupons.createSalesCoupon(seller, {
  name: "Rahul's Gift", customerPhone: CUSTOMER_PHONE, type: 'fixed', value: 2000, ...over,
});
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
  it('makes a hidden, one-use, whole-order code: ₹25,000 minimum, 30 minutes, for one phone', async () => {
    const seller = await seedSeller();
    const before = Date.now();
    const c = await make(seller, { customerPhone: '+91 98470 12345', customerName: 'Rahul' });
    expect(c.code).toMatch(/^GTM[A-HJ-NP-Z2-9]{6}$/);
    expect(c).toMatchObject({ status: 'unused', name: "Rahul's Gift", minOrder: 25000, customer: { phone: '9847012345', name: 'Rahul' } });
    const doc = await Coupon.findOne({ code: c.code }).lean();
    expect(doc).toMatchObject({ visibility: 'hidden', usageLimit: 1, usageLimitPerUser: null, type: 'fixed', value: 2000, minCartValue: 25000 });
    expect(doc.appliesTo.products).toEqual([]);
    expect(String(doc.salesUser)).toBe(String(seller._id));
    const mins = (doc.expiresAt.getTime() - before) / 60000;
    expect(mins).toBeGreaterThan(29.9);
    expect(mins).toBeLessThan(30.1);
  });

  it('refuses anyone who is not a GTM seller', async () => {
    const support = await seedSeller({ subRole: 'support' });
    const customer = await seedCustomer();
    for (const actor of [support, customer]) await expect(make(actor)).rejects.toMatchObject({ statusCode: 403 });
    expect(await Coupon.countDocuments()).toBe(0);
  });

  it('holds the discount limits: 5%, ₹2,500, and 10% of the minimum order', async () => {
    const seller = await seedSeller({ subRole: 'lead' });
    await expect(make(seller, { type: 'percentage', value: 5.5 })).rejects.toThrow(/at most 5%/);
    await expect(make(seller, { type: 'fixed', value: 2501 })).rejects.toThrow(/At most ₹2,500/);
    await expect(make(seller, { type: 'fixed', value: 1001, minOrder: 10000 })).rejects.toThrow(/At most ₹1,000/);
    await expect(make(seller, { type: 'fixed', value: 2500 })).resolves.toMatchObject({ status: 'unused' });
    const pct = await make(seller, { type: 'percentage', value: 5 });
    expect((await Coupon.findOne({ code: pct.code }).lean()).maxDiscountAmount).toBe(2500);
  });

  // 1.1 * 100 is 110.00000000000001 in floating point, so a naive "× 100 is whole"
  // check refused honest percentages (22 Dec 2026).
  it('accepts every % with up to two decimals, and refuses a third', async () => {
    const seller = { _id: new mongoose.Types.ObjectId(), name: 'Asha' };
    const pct = (value) => salesCoupons.buildSalesCoupon(seller, {
      name: "Rahul's Gift", customerPhone: CUSTOMER_PHONE, type: 'percentage', value,
    });
    for (let hundredths = 1; hundredths <= 500; hundredths += 1) {
      expect(pct(hundredths / 100).value).toBe(hundredths / 100);
    }
    for (const bad of [1.111, 2.005, 4.999]) expect(() => pct(bad)).toThrow(/two decimals/);
  });

  it('holds the adjustable limits: minimum ≥ ₹10,000, 15 minutes to 24 hours', async () => {
    const seller = await seedSeller();
    await expect(make(seller, { minOrder: 9999, value: 900 })).rejects.toThrow(/below ₹10,000/);
    await expect(make(seller, { expiresInMinutes: 14 })).rejects.toThrow(/15 minutes to 24 hours/);
    await expect(make(seller, { expiresInMinutes: 24 * 60 + 1 })).rejects.toThrow(/15 minutes to 24 hours/);
    await expect(make(seller, { minOrder: 40000, expiresInMinutes: 24 * 60 })).resolves.toMatchObject({ minOrder: 40000 });
  });

  it('refuses bad input: name, phone, zero, odd type', async () => {
    const seller = await seedSeller();
    await expect(make(seller, { name: 'ab' })).rejects.toThrow(/name/);
    await expect(make(seller, { name: '<script>x</script>' })).rejects.toThrow(/simple punctuation/);
    await expect(make(seller, { customerPhone: '12345' })).rejects.toThrow(/10-digit/);
    await expect(make(seller, { customerPhone: '1234567890' })).rejects.toThrow(/10-digit/);
    await expect(make(seller, { value: 0 })).rejects.toThrow(/above 0/);
    await expect(make(seller, { type: 'free_shipping' })).rejects.toThrow(/% or ₹/);
  });

  it('caps a salesperson at 10 coupons a day', async () => {
    const seller = await seedSeller();
    for (let i = 0; i < 10; i += 1) await make(seller);
    await expect(make(seller)).rejects.toMatchObject({ statusCode: 429 });
  });

  it('records shares in the history, only by the coupon\'s maker', async () => {
    const seller = await seedSeller();
    const other = await seedSeller();
    const c = await make(seller);
    await salesCoupons.recordSalesCouponShare(seller, c.id, 'whatsapp');
    await salesCoupons.recordSalesCouponShare(seller, c.id, 'email');
    await expect(salesCoupons.recordSalesCouponShare(other, c.id, 'whatsapp')).rejects.toMatchObject({ statusCode: 404 });
    await expect(salesCoupons.recordSalesCouponShare(seller, c.id, 'sms')).rejects.toThrow(/Unknown/);
    const [row] = (await salesCoupons.listMySalesCoupons(seller)).coupons;
    expect(row.shares.map((x) => x.channel)).toEqual(['whatsapp', 'email']);
  });

  it('admin cannot change the money terms or delete it — only switch it off', async () => {
    const { default: couponService } = await import('../services/couponService.js');
    const seller = await seedSeller();
    const c = await make(seller);
    await expect(couponService.update(c.id, { value: 9999 })).rejects.toThrow(/only switched off/);
    await expect(couponService.update(c.id, { isActive: false, expiresAt: null })).rejects.toThrow(/only switched off/);
    await expect(couponService.remove(c.id)).rejects.toThrow(/kept for the history/);
    await couponService.update(c.id, { isActive: false });
    expect((await Coupon.findById(c.id).lean()).isActive).toBe(false);
  });
});

describe('using it on the website', () => {
  async function setup(over = {}) {
    const seller = await seedSeller();
    const big = await seedProduct(30000);
    const small = await seedProduct(5000);
    const c = await make(seller, over);
    return { seller, big, small, code: c.code };
  }
  const buy = (userId, items, code, extra = {}, address = ADDRESS) =>
    orderService.createOrder(userId, items, address, { couponCode: code, ...extra });

  it('takes the discount off the whole order, priced by the server whatever the client sends', async () => {
    const { seller, big, small, code } = await setup();
    const buyer = await seedCustomer();
    const order = await buy(
      buyer._id,
      [{ product: big._id, quantity: 1 }, { product: small._id, quantity: 1 }],
      code.toLowerCase(),
      // Tampered client money: all ignored.
      { totalAmount: 1, discount: 34999, couponDiscount: 34999, shippingCost: -500 },
    );
    expect(order.couponCode).toBe(code);
    expect(order.couponDiscount).toBe(2000);
    expect(order.subtotal).toBe(35000);
    expect(order.totalAmount).toBe(33000 + order.shippingCost);
    // Snapshot of who sold it, but NOT credited yet: the order is unpaid.
    expect(order.salesUser ?? null).toBeNull();
    expect(order.salesCoupon).toMatchObject({ code, sellerName: 'Asha GTM' });
    expect(String(order.salesCoupon.seller)).toBe(String(seller._id));
  });

  it('a % coupon stops at ₹2,500', async () => {
    const { big, code } = await setup({ type: 'percentage', value: 5 });
    const buyer = await seedCustomer();
    const order = await buy(buyer._id, [{ product: big._id, quantity: 2 }], code); // 5% of ₹60,000 = ₹3,000
    expect(order.couponDiscount).toBe(2500);
  });

  it('refuses an order below the minimum', async () => {
    const { small, code } = await setup();
    const buyer = await seedCustomer();
    await expect(buy(buyer._id, [{ product: small._id, quantity: 4 }], code)).rejects.toThrow('You need to add items worth at least ₹25,000 to your cart to apply a coupon.'); // ₹20,000
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(0);
  });

  it('refuses an expired code at checkout', async () => {
    const { big, code } = await setup();
    await Coupon.updateOne({ code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const buyer = await seedCustomer();
    await expect(buy(buyer._id, [{ product: big._id, quantity: 1 }], code)).rejects.toThrow(/expired/);
  });

  it('refuses the wrong customer: another phone on the order and on the account', async () => {
    const { big, code } = await setup();
    const stranger = await seedCustomer('8888888888');
    await expect(buy(stranger._id, [{ product: big._id, quantity: 1 }], code, {}, { ...ADDRESS, phone: '8888888888' }))
      .rejects.toThrow(/different mobile number/);
    // The cart quote already says so for a signed-in stranger.
    const q = await pricingService.computeQuote({ items: [{ product: big._id, quantity: 1 }], couponCode: code, userId: stranger._id });
    expect(q.couponDiscount || 0).toBe(0);
    expect(JSON.stringify(q)).toContain('different mobile number');
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(0);
  });

  it('accepts the right customer by account phone even when the delivery phone differs (a gift)', async () => {
    const { big, code } = await setup();
    const buyer = await seedCustomer(`+91${CUSTOMER_PHONE}`);
    const order = await buy(buyer._id, [{ product: big._id, quantity: 1 }], code, {}, { ...ADDRESS, phone: '7777777777' });
    expect(order.couponDiscount).toBe(2000);
  });

  it('a guest with no phone at all cannot place the order with it', async () => {
    const { big, code } = await setup();
    await expect(buy(null, [{ product: big._id, quantity: 1 }], code, { guestEmail: 'g@x.com' }, { ...ADDRESS, phone: '' }))
      .rejects.toThrow(/different mobile number/);
  });

  it('stops working once the seller is no longer a GTM seller', async () => {
    const { seller, big, code } = await setup();
    await User.updateOne({ _id: seller._id }, { $set: { 'staff.active': false } });
    const buyer = await seedCustomer();
    await expect(buy(buyer._id, [{ product: big._id, quantity: 1 }], code)).rejects.toThrow(/no longer available/);
  });

  it('keeps the seller off the public quote', async () => {
    const { big, code } = await setup();
    const buyer = await seedCustomer();
    const quote = await pricingService.computeQuote({ items: [{ product: big._id, quantity: 1 }], couponCode: code, userId: buyer._id });
    expect(quote.salesSeller).toBeTruthy();
    const pub = toPublicQuote(quote);
    expect(pub.salesSeller).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain('Asha');
  });

  it('is single-use when two tabs / customers check out at the same moment', async () => {
    const { big, code } = await setup();
    const [a, b] = await Promise.all([seedCustomer(), seedCustomer()]);
    const results = await Promise.allSettled([
      buy(a._id, [{ product: big._id, quantity: 1 }], code),
      buy(b._id, [{ product: big._id, quantity: 1 }], code),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(1);
    expect(await CouponRedemption.countDocuments()).toBe(1);
    expect(await Order.countDocuments({ couponCode: code })).toBe(1);
  });

  it('is single-use under a double submit by the same customer', async () => {
    const { big, code } = await setup();
    const buyer = await seedCustomer();
    const submit = () => buy(buyer._id, [{ product: big._id, quantity: 1 }], code);
    const results = await Promise.allSettled([submit(), submit()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(1);
  });
});

describe('verified payment → credited to the salesperson', () => {
  async function paidFlow() {
    const seller = await seedSeller();
    const big = await seedProduct(30000);
    const c = await make(seller, { value: 1000 });
    const buyer = await seedCustomer();
    const order = await orderService.createOrder(buyer._id, [{ product: big._id, quantity: 1 }], ADDRESS, { couponCode: c.code });
    return { seller, buyer, big, order, code: c.code };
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

  it('pays after the 30 minutes ran out: an order placed in time still counts', async () => {
    const { seller, order, code } = await paidFlow();
    await Coupon.updateOne({ code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    const fresh = await Order.findById(order._id).lean();
    expect(fresh.paymentStatus).toBe('paid');
    expect(fresh.couponDiscount).toBe(1000);
    expect(String(fresh.salesUser)).toBe(String(seller._id));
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

  it('takes the Roav Points back when the order is refunded, once', async () => {
    const { order } = await paidFlow();
    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    await ledger.processOrderById(order._id);
    const earned = (await IncentiveLedgerEntry.find({ order: order._id, type: 'earn' }).lean())
      .reduce((n, r) => n + Math.abs(r.centi), 0);
    expect(earned).toBeGreaterThan(0);
    await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: 'refunded' } });
    await ledger.processOrderById(order._id);
    await ledger.processOrderById(order._id); // re-run: no second reversal
    const reversed = (await IncentiveLedgerEntry.find({ order: order._id, type: 'reverse' }).lean())
      .reduce((n, r) => n + Math.abs(r.centi), 0);
    expect(reversed).toBe(earned);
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

  it('the spent code refuses the next try', async () => {
    const { big, order, code } = await paidFlow();
    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    const next = await seedCustomer();
    await expect(orderService.createOrder(next._id, [{ product: big._id, quantity: 1 }], ADDRESS, { couponCode: code }))
      .rejects.toThrow(/usage limit/);
  });

  it('lists the seller\'s own coupons with their status and the order', async () => {
    const { seller, order, code } = await paidFlow();
    const unused = await make(seller);
    const expiring = await make(seller);
    await Coupon.updateOne({ code: expiring.code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const someoneElse = await seedSeller();
    await make(someoneElse);

    let list = await salesCoupons.listMySalesCoupons(seller);
    const byCode = Object.fromEntries(list.coupons.map((c) => [c.code, c]));
    expect(list.coupons).toHaveLength(3); // never another seller's
    expect(byCode[code]).toMatchObject({ status: 'waiting' });
    expect(byCode[unused.code].status).toBe('unused');
    expect(byCode[expiring.code].status).toBe('expired'); // kept in the history
    expect(list.rules).toMatchObject({ maxPercent: 5, maxDiscountRupees: 2500, defaultMinOrder: 25000, defaultExpiryMinutes: 30 });

    await razorpayService.handlePaymentCaptured(captured(order, `pay_${uniq()}`));
    list = await salesCoupons.listMySalesCoupons(seller);
    const used = list.coupons.find((c) => c.code === code);
    expect(used.status).toBe('used');
    expect(used.order).toMatchObject({ id: String(order._id), paymentStatus: 'paid' });
  });

  it('pages the list with a cursor, newest first, no repeats', async () => {
    const seller = await seedSeller();
    const docs = Array.from({ length: salesCoupons.SALES_COUPON_RULES.pageSize + 3 }, (_, i) => ({
      code: `GTMPAGE${i}`, type: 'fixed', value: 500, visibility: 'hidden', usageLimit: 1, salesUser: seller._id,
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
