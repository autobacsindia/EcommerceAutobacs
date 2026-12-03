/**
 * Business (B2B) accounts get no website offers — through the REAL money path
 * (owner, 2026-11-30). Server-side, at the quote AND again at order creation:
 *
 *   - a coupon is refused for a business account (quote: reported; order: 400);
 *   - the festival (Diwali) extra discount and karma do not apply; the catalogue
 *     sale price still does;
 *   - the account type comes from the DATABASE: a browser that says "individual"
 *     for a business account is ignored, and "enterprise" on a personal account
 *     can only remove offers;
 *   - a coupon applied BEFORE accounts switched the customer is refused next quote;
 *   - switched mid-checkout → 409 before any order is written;
 *   - a refused coupon consumes no usage slot;
 *   - the order of a business account snapshots buyer.type = enterprise + GSTIN.
 */
import { jest } from '@jest/globals';
import { useTransactionalDb } from './helpers/replicaSet.js';
import Product from '../models/Product.js';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Coupon from '../models/Coupon.js';
import FestivalOffer from '../models/FestivalOffer.js';
import pricingService from '../services/pricingService.js';
import orderService from '../services/orderService.js';
import { B2B_OFFER_ERROR_CODE, buyerInputForAccount } from '../services/customerTypeService.js';
import { resolveBuyer } from '../services/buyerService.js';

jest.setTimeout(120000);

const GSTIN = '27AAPFU0939F1ZV';
const ADDRESS = {
  fullName: 'Test Buyer', phone: '9999999999', houseNumber: '4B', landmark: 'Opp. Lulu Mall', addressLine1: '1 Test St',
  city: 'Mumbai', state: 'MH', postalCode: '400001', country: 'India',
};

let seq = 0;
const seedProduct = (price, over = {}) => Product.create({
  name: `B2B Prod ${price} ${++seq}`, slug: `b2b-prod-${seq}-${Date.now()}`,
  description: 'Test product', price, stock: 'in', brand: 'B', isActive: true, ...over,
});
const seedUser = (over = {}) => User.create({
  name: 'U', email: `b2bp${++seq}${Date.now()}@x.com`, passwordHash: 'x', ...over,
});
const business = (over = {}) => seedUser({
  buyerType: 'enterprise',
  businessProfile: { legalName: 'ABC Motors Pvt Ltd', gstin: GSTIN, stateCode: '27' },
  karmaPoints: 5000,
  ...over,
});
const coupon = async (over = {}) => {
  const code = `B2BTEST${++seq}`;
  await Coupon.create({ code, type: 'percentage', value: 10, isActive: true, ...over });
  return code;
};
const quote = (user, product, extra = {}) => pricingService.computeQuote({
  items: [{ product: product._id, quantity: 1 }], userId: user?._id ?? null, ...extra,
});

beforeAll(async () => { await useTransactionalDb(); });
afterEach(async () => { await FestivalOffer.deleteMany({}); });

describe('coupons', () => {
  it('a personal account gets the coupon; a business account is refused with the B2B reason', async () => {
    const p = await seedProduct(10000);
    const code = await coupon();
    const personal = await seedUser();
    const biz = await business();

    const q1 = await quote(personal, p, { couponCode: code });
    expect(q1.couponError).toBeNull();
    expect(q1.couponDiscount).toBe(1000);
    expect(q1.accountType).toBe('individual');
    expect(q1.offersAllowed).toBe(true);

    const q2 = await quote(biz, p, { couponCode: code });
    expect(q2.appliedCoupon).toBeNull();
    expect(q2.couponDiscount).toBe(0);
    expect(q2.couponErrorCode).toBe(B2B_OFFER_ERROR_CODE);
    expect(q2.couponError).toMatch(/personal customers/);
    expect(q2.totalAmount).toBe(10000);
    expect(q2.accountType).toBe('enterprise');
    expect(q2.offersAllowed).toBe(false);
  });

  it('a tampered client flag cannot switch offers back on: orderBuyerType "individual" on a business account is ignored', async () => {
    const p = await seedProduct(10000);
    const code = await coupon();
    const biz = await business();
    const q = await quote(biz, p, { couponCode: code, orderBuyerType: 'individual' });
    expect(q.couponDiscount).toBe(0);
    expect(q.couponErrorCode).toBe(B2B_OFFER_ERROR_CODE);
  });

  it('a personal account buying "for a business" (enterprise order) also gets no coupon', async () => {
    const p = await seedProduct(10000);
    const code = await coupon();
    const personal = await seedUser();
    const q = await quote(personal, p, { couponCode: code, orderBuyerType: 'enterprise' });
    expect(q.couponDiscount).toBe(0);
    expect(q.couponErrorCode).toBe(B2B_OFFER_ERROR_CODE);
  });

  it('a coupon applied before accounts switched the customer is refused on the very next quote', async () => {
    const p = await seedProduct(10000);
    const code = await coupon();
    const u = await seedUser();
    expect((await quote(u, p, { couponCode: code })).couponDiscount).toBe(1000);
    await User.updateOne({ _id: u._id }, { $set: { buyerType: 'enterprise' } });
    const after = await quote(u, p, { couponCode: code });
    expect(after.couponDiscount).toBe(0);
    expect(after.couponErrorCode).toBe(B2B_OFFER_ERROR_CODE);
  });

  it('a guest (no account) still gets coupons', async () => {
    const p = await seedProduct(10000);
    const code = await coupon();
    const q = await quote(null, p, { couponCode: code });
    expect(q.couponDiscount).toBe(1000);
    expect(q.accountType).toBe('individual');
  });
});

describe('other offers', () => {
  it('festival extra discount: personal yes, business no; the catalogue sale price applies to both', async () => {
    await FestivalOffer.findOneAndUpdate(
      { key: 'default' }, { $set: { enabled: true, startsAt: null, endsAt: null } }, { upsert: true },
    );
    const p = await seedProduct(18000, { originalPrice: 20000 });
    const personal = await quote(await seedUser(), p);
    const biz = await quote(await business(), p);

    expect(personal.savings.festival).toBeGreaterThan(0);
    expect(personal.orderItems[0].price).toBeLessThan(18000);

    expect(biz.savings.festival).toBe(0);
    expect(biz.festivalOfferLines).toEqual([]);
    expect(biz.orderItems[0].price).toBe(18000);   // sale price, not MRP
    expect(biz.savings.catalog).toBe(2000);
  });

  it('karma cannot be redeemed on a business account', async () => {
    const p = await seedProduct(10000);
    const q = await quote(await business({ karmaPoints: 100000 }), p, { redeemKarmaPoints: 500 });
    expect(q.karmaPointsUsed).toBe(0);
    expect(q.karmaDiscount).toBe(0);
    expect(q.maxRedeemablePoints).toBe(0);
  });
});

describe('order creation (the authoritative recompute)', () => {
  it('a business account sending a coupon is refused with 400 and no usage slot is spent', async () => {
    const p = await seedProduct(10000);
    const code = await coupon({ usageLimit: 5 });
    const biz = await business();
    await expect(orderService.createOrder(
      biz._id, [{ product: p._id, quantity: 1, price: 1 }], ADDRESS,
      { couponCode: code, acceptTerms: true, buyer: { type: 'enterprise', legalName: 'ABC Motors Pvt Ltd', gstin: GSTIN } },
    )).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/personal customers/) });
    expect(await Order.countDocuments({ user: biz._id })).toBe(0);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(0);
  });

  it('switched mid-checkout: the page priced it as personal, the account is now business → 409, no order', async () => {
    const p = await seedProduct(10000);
    const biz = await business();
    await expect(orderService.createOrder(
      biz._id, [{ product: p._id, quantity: 1 }], ADDRESS,
      { acceptTerms: true, pricedAccountType: 'individual' },
    )).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/business \(B2B\) account/) });
    expect(await Order.countDocuments({ user: biz._id })).toBe(0);
  });

  it('a business account order snapshots buyer.type=enterprise + GSTIN from the saved profile, even if the browser sent individual', async () => {
    const p = await seedProduct(10000);
    const biz = await business();
    const raw = buyerInputForAccount({ type: 'individual' }, biz, ADDRESS);
    const buyer = resolveBuyer(raw);
    expect(buyer).toMatchObject({ type: 'enterprise', gstin: GSTIN, legalName: 'ABC Motors Pvt Ltd', stateCode: '27' });
    expect(buyer.billingAddress).toMatchObject({ addressLine1: '4B, 1 Test St', city: 'Mumbai', postalCode: '400001', state: 'Maharashtra' });

    const order = await orderService.createOrder(
      biz._id, [{ product: p._id, quantity: 1 }], ADDRESS,
      { acceptTerms: true, buyer, pricedAccountType: 'enterprise' },
    );
    const stored = await Order.findById(order._id).lean();
    expect(stored.buyer).toMatchObject({ type: 'enterprise', gstin: GSTIN });
    expect(stored.totalAmount).toBe(10000);

    // Editing the account later never reaches the order (immutable record).
    await User.updateOne({ _id: biz._id }, { $set: { 'businessProfile.gstin': '29AAPFU0939F1ZR' } });
    expect((await Order.findById(order._id).lean()).buyer.gstin).toBe(GSTIN);
  });

  it('a business account with no GST details cannot be turned into an order buyer', () => {
    expect(() => buyerInputForAccount({ type: 'individual' }, { buyerType: 'enterprise' }, ADDRESS))
      .toThrow(/no GST details/);
  });

  it('a personal account passes its own buyer input through untouched', () => {
    const raw = { type: 'individual' };
    expect(buyerInputForAccount(raw, { buyerType: undefined }, ADDRESS)).toBe(raw);
  });
});
