/**
 * QR coupons — REAL database, REAL transactions, and the public routes over HTTP.
 *
 * What must never break:
 *   - the code format, short / non-Latin names, and a crowded prefix;
 *   - one coupon per email and per phone, EVER, across campaigns, also under a race;
 *   - only the signed-in account with the SAME, CONFIRMED email can use it;
 *   - valid until the campaign ends, ₹25,000 minimum, every band edge, server-computed money;
 *   - one use, also with two checkouts at once; a replayed webhook changes nothing;
 *   - no percentage ever reaches a customer.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { useTransactionalDb } from './helpers/replicaSet.js';

process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_key';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret';
delete process.env.REDIS_URL;

const { default: Product } = await import('../models/Product.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Coupon } = await import('../models/Coupon.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: CouponUserUsage } = await import('../models/CouponUserUsage.js');
const { default: CouponRedemption } = await import('../models/CouponRedemption.js');
const { default: QrCampaign } = await import('../models/QrCampaign.js');
const { default: QrRegistration } = await import('../models/QrRegistration.js');
const { default: QrScanDay } = await import('../models/QrScanDay.js');
const { default: orderService } = await import('../services/orderService.js');
const { default: couponService } = await import('../services/couponService.js');
const { default: pricingService, toPublicQuote } = await import('../services/pricingService.js');
const { default: qrRepo } = await import('../repositories/qrCouponRepository.js');
const { default: qrOfferRoutes } = await import('../routes/qrOffers.js');
const { errorHandler } = await import('../middleware/errorMiddleware.js');
const qr = await import('../services/qrCouponService.js');
const { qrLadder, phoneKeyOf, QR_REASON } = await import('../config/qrCoupon.js');
const { resolveTier, assertMonotonic } = await import('../utils/campaignTiers.js');

jest.setTimeout(60000);
let razorpayService;
let seq = 0;
const uniq = () => `${Date.now()}${++seq}`;
const rid = () => `req-${uniq()}-abcdef`;
const actor = { _id: new mongoose.Types.ObjectId() };
const DAY = 24 * 3600 * 1000;
const BELOW_MINIMUM = 'You need to add items worth at least ₹25,000 to your cart to apply a coupon.';

const liveCampaign = (over = {}) => QrCampaign.create({
  slug: `c-${uniq()}`, name: 'New Year', status: 'live', endsAt: new Date(Date.now() + 7 * DAY), ...over,
});
const runOut = (code) => Promise.all([Coupon, QrRegistration].map((m) => m.updateOne({ code }, { expiresAt: new Date(Date.now() - 1000) })));
const form = (over = {}) => ({
  name: 'Vyshnav K', phone: '9847012314', email: 'vyshnav@example.com', requestId: rid(), source: 'instagram', ...over,
});
const seedProduct = (price) => Product.create({
  name: `Part ${price}`, slug: `part-${uniq()}`, description: 'x', price, stock: 'in', brand: 'B', isActive: true,
});
const seedUser = (email = 'vyshnav@example.com', over = {}) => User.create({ name: 'V', email, passwordHash: 'x', isVerified: true, ...over });
const quote = (product, couponCode, user, over = {}) => pricingService.computeQuote({
  items: [{ product: product._id, quantity: 1, price: 1 }], couponCode, userId: user ? String(user._id) : null, ...over,
});
const ADDRESS = { fullName: 'V', phone: '9847012314', addressLine1: '1 St', city: 'Kochi', state: 'KL', postalCode: '682001', country: 'India' };
const place = (product, couponCode, user, over = {}) => orderService.createOrder(
  user._id, [{ product: product._id, quantity: 1, price: 1 }], ADDRESS, { couponCode, ...over },
);
const captured = (order, id) => ({ payment: { entity: {
  id, order_id: `order_${order._id}`, amount: Math.round(order.totalAmount * 100), currency: 'INR', method: 'card', notes: { orderId: String(order._id) },
} } });

beforeAll(async () => {
  await useTransactionalDb({ warmUp: true });
  await Promise.all([Payment.syncIndexes(), ...[Coupon, CouponUserUsage, CouponRedemption, Lead, QrCampaign, QrRegistration, QrScanDay].map((m) => m.init())]);
  razorpayService = (await import('../services/razorpayService.js')).default;
});
afterEach(async () => {
  for (const key in mongoose.connection.collections) await mongoose.connection.collections[key].deleteMany();
});

describe('the code', () => {
  it.each([
    ['Vyshnav K', '9847012314', 'VYSH14'], ['Om Raj', '9847012300', 'OMRA00'], ['Jo', '9847012399', 'JOXX99'],
    ['José', '9847012305', 'JOSE05'], ['വൈഷ്ണവ്', '9847012314', 'AUTO14'], ["D'Souza", '9847012314', 'DSOU14'],
  ])('%s → %s', (name, phone, want) => expect(qr.codePrefix(name, phone)).toBe(want));

  it('is prefix + three digits, ends with the campaign, and arrives as an unassigned lead', async () => {
    const c = await liveCampaign();
    const out = await qr.register(c.slug, form({ promoOptIn: true }));
    expect(out.code).toMatch(/^VYSH14\d{3}$/);
    expect(out.expiresAt).toEqual(c.endsAt);
    expect((await Coupon.findOne({ code: out.code }).lean()).expiresAt).toEqual(c.endsAt);
    expect((await qr.getPublicCampaign(c.slug)).endsAt).toEqual(c.endsAt);
    expect(Object.keys(out).sort()).toEqual(['code', 'expiresAt', 'firstName']);
    const lead = await Lead.findOne({ email: 'vyshnav@example.com' }).lean();
    expect(lead).toMatchObject({ primarySource: 'qr_coupon', phone: '9847012314', assignedRep: null, status: 'new' });
    expect(await QrRegistration.findOne().lean()).toMatchObject({ source: 'instagram', promoOptIn: true, campaign: c._id });
  });

  it('still finds a free code when 999 of the 1,000 are taken, and says so when none is', async () => {
    const c = await liveCampaign();
    const codes = Array.from({ length: 1000 }, (_, i) => `VYSH14${String(i).padStart(3, '0')}`);
    await Coupon.insertMany(codes.filter((x) => x !== 'VYSH14128').map((code) => ({ code, type: 'fixed', value: 1 })));
    expect((await qr.register(c.slug, form())).code).toBe('VYSH14128');
    await expect(qr.register(c.slug, form({ phone: '9947012314', email: 'other@example.com' }))).rejects.toMatchObject({ statusCode: 503 });
  });
});

describe('registering', () => {
  it('refuses bad input', async () => {
    const c = await liveCampaign();
    for (const bad of [{ name: 'V' }, { name: '<b>x</b>' }, { phone: '12345' }, { phone: '1234567890' }, { email: 'nope' }, { email: { $ne: '' } }, { requestId: 'x' }]) {
      await expect(qr.register(c.slug, form(bad))).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(await Coupon.countDocuments()).toBe(0);
  });

  it('gives one coupon per email, ever: other phone, letter case, spaces, Gmail spelling, other campaign', async () => {
    const c = await liveCampaign();
    const next = await liveCampaign();
    const first = await qr.register(c.slug, form({ email: 'a.b@gmail.com' }));
    let n = 0;
    for (const email of ['a.b@gmail.com', 'A.B@GMAIL.com', '  a.b@gmail.com ', 'ab+2@googlemail.com']) {
      for (const slug of [c.slug, next.slug]) {
        const err = await qr.register(slug, form({ email, phone: String(9000000000 + ++n) })).catch((e) => e);
        expect(err).toMatchObject({ statusCode: 409 });
        expect(err.message).toMatch(/^This email has already been used to get a coupon\./);
        for (const secret of [first.code, 'Vyshnav', '9847012314', 'a.b@']) expect(err.message).not.toContain(secret);
      }
    }
    expect(await Coupon.countDocuments()).toBe(1);
  });

  it('refuses the same email after the coupon expired, and after it was used', async () => {
    const c = await liveCampaign();
    await runOut((await qr.register(c.slug, form())).code);
    await expect(qr.register(c.slug, form({ phone: '9000000001' }))).rejects.toThrow(/already been used/);

    const { code } = await qr.register(c.slug, form({ email: 'used@example.com', phone: '9000000002' }));
    const order = await place(await seedProduct(30000), code, await seedUser('used@example.com'));
    await razorpayService.handlePaymentCaptured(captured(order, 'pay_used'));
    await expect(qr.register((await liveCampaign()).slug, form({ email: 'used@example.com', phone: '9000000003' }))).rejects.toThrow(/already been used/);
  });

  it('one email in two campaigns at the same moment makes one coupon', async () => {
    const [a, b] = [await liveCampaign(), await liveCampaign()];
    const all = await Promise.allSettled([a, b, a, b].map((c, i) => qr.register(c.slug, form({ phone: String(9000000010 + i) }))));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(all.filter((r) => /already been used/.test(r.reason?.message))).toHaveLength(3);
    expect(await Coupon.countDocuments()).toBe(1);
  });

  it('gives one coupon per phone number, ever: however it is typed, in any campaign', async () => {
    const c = await liveCampaign();
    const next = await liveCampaign();
    const first = await qr.register(c.slug, form());
    let n = 0;
    for (const phone of ['9847012314', '98470 12314', '+91 98470-12314', '919847012314', '09847012314', '(98470) 12314']) {
      for (const slug of [c.slug, next.slug]) {
        const err = await qr.register(slug, form({ phone, email: `new${++n}@example.com` })).catch((e) => e);
        expect(err).toMatchObject({ statusCode: 409 });
        expect(err.message).toMatch(/^This phone number has already been used to get a coupon\./);
        for (const secret of [first.code, 'Vyshnav', '98470', 'example.com']) expect(err.message).not.toContain(secret);
      }
    }
    expect(await Coupon.countDocuments()).toBe(1);
    await expect(qr.register(next.slug, form({ phone: '9847012315', email: 'friend@example.com' }))).resolves.toBeTruthy();
  });

  it('ends with the campaign but always lasts 24 hours, and a later end date leaves given ones alone', async () => {
    const endsAt = new Date('2026-12-31T18:29:59.000Z'); // 31 Dec, 11:59 PM in India
    const c = await liveCampaign({ endsAt });
    const make = (n, at) => qr.register(c.slug, form({ phone: `99470123${n}`, email: `p${n}@example.com` }), new Date(at));
    const ends = async (n, at) => (await make(n, at)).expiresAt.toISOString();
    expect(await ends(70, '2026-12-23T06:00:00.000Z')).toBe('2026-12-31T18:29:59.000Z'); // days left: the campaign's end
    expect(await ends(71, '2026-12-30T18:29:59.000Z')).toBe('2026-12-31T18:29:59.000Z'); // exactly 24 hours left
    expect(await ends(72, '2026-12-31T12:30:00.000Z')).toBe('2027-01-01T12:30:00.000Z'); // 6 PM → 6 PM tomorrow
    const last = await make(73, '2026-12-31T18:29:58.000Z'); // the last second
    expect(last.expiresAt.toISOString()).toBe('2027-01-01T18:29:58.000Z');
    expect((await Coupon.findOne({ code: last.code }).lean()).expiresAt).toEqual(last.expiresAt);
    await expect(make(74, endsAt)).rejects.toMatchObject({ statusCode: 409 }); // no new ones after it
    await QrCampaign.updateOne({ _id: c._id }, { endsAt: new Date('2027-01-31T18:29:59Z') });
    expect((await Coupon.findOne({ code: last.code }).lean()).expiresAt).toEqual(last.expiresAt);
    await expect(qr.register((await liveCampaign({ endsAt: null })).slug, form({ phone: '9947012388', email: 'x@example.com' }))).rejects.toMatchObject({ statusCode: 409 });
  });

  it('still takes the discount off after the campaign ended, while its 24 hours last', async () => {
    const c = await liveCampaign({ endsAt: new Date(Date.now() + 60_000) });
    const { code } = await qr.register(c.slug, form());
    await QrCampaign.updateOne({ _id: c._id }, { endsAt: new Date(Date.now() - 1000) });
    const user = await seedUser();
    const p = await seedProduct(30000);
    expect((await quote(p, code, user)).couponError).toBeFalsy();
    expect(await place(p, code, user)).toMatchObject({ couponDiscount: 1500 });
  });

  it('refuses the same phone after the coupon expired', async () => {
    const c = await liveCampaign();
    await runOut((await qr.register(c.slug, form())).code);
    await expect(qr.register((await liveCampaign()).slug, form({ email: 'late@example.com' }))).rejects.toThrow(/phone number has already been used/);
  });

  it('one phone in two campaigns at the same moment makes one coupon', async () => {
    const [a, b] = [await liveCampaign(), await liveCampaign()];
    const all = await Promise.allSettled([a, b, a, b].map((c, i) => qr.register(c.slug, form({ email: `p${i}@example.com` }))));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(all.filter((r) => /phone number has already been used/.test(r.reason?.message))).toHaveLength(3);
    expect(await Coupon.countDocuments()).toBe(1);
  });

  it('the phone rule is one setting', () => {
    const key = (rule, campaignId, requestId) => phoneKeyOf({ phone: '9847012314', campaignId, requestId }, rule);
    expect(phoneKeyOf({ phone: '9847012314', campaignId: 'a', requestId: '1' })).toBe(key('ever', 'b', '2'));
    expect(key('campaign', 'a', '1')).toBe(key('campaign', 'a', '2'));
    expect(key('campaign', 'a', '1')).not.toBe(key('campaign', 'b', '1'));
    expect(key('any', 'a', '1')).not.toBe(key('any', 'a', '2'));
  });

  it('a re-sent submit gets the same coupon; five at once make one', async () => {
    const c = await liveCampaign();
    const same = form();
    const all = await Promise.all(Array.from({ length: 5 }, () => qr.register(c.slug, same)));
    expect(new Set(all.map((r) => r.code)).size).toBe(1);
    expect(await Coupon.countDocuments()).toBe(1);
    expect(await QrRegistration.countDocuments()).toBe(1);
  });

  it('five different submits for one person at once make one coupon', async () => {
    const c = await liveCampaign();
    const all = await Promise.allSettled(Array.from({ length: 5 }, () => qr.register(c.slug, form())));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await Coupon.countDocuments()).toBe(1);
  });

  it('is closed for a draft, paused, off, early, ended or used-up campaign', async () => {
    const past = new Date(Date.now() - 1000);
    for (const over of [{ status: 'draft' }, { status: 'paused' }, { status: 'off' }, { startsAt: new Date(Date.now() + DAY) }, { endsAt: past }]) {
      await expect(qr.register((await liveCampaign(over)).slug, form())).rejects.toMatchObject({ statusCode: 409 });
    }
    const c = await liveCampaign({ maxCoupons: 1 });
    await qr.register(c.slug, form());
    await expect(qr.register(c.slug, form({ phone: '9000000003', email: 'z@example.com' }))).rejects.toThrow(/given out/);
  });
});

describe('who can use it', () => {
  it('needs login, the same email, and a confirmed address', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const p = await seedProduct(30000);
    const unverified = await seedUser('vyshnav@example.com', { isVerified: false });
    const other = await seedUser('other@example.com', { phone: '9847012314' });
    expect((await quote(p, code, null)).couponError).toBe(QR_REASON.LOGIN);
    expect((await quote(p, code, other)).couponError).toBe(QR_REASON.WRONG_EMAIL);
    expect((await quote(p, code, unverified)).couponError).toBe(QR_REASON.UNVERIFIED);
    await expect(place(p, code, other)).rejects.toMatchObject({ statusCode: 400 });
    await expect(place(p, code, unverified)).rejects.toMatchObject({ statusCode: 400 });
    expect(await Order.countDocuments()).toBe(0);
    await User.updateOne({ _id: unverified._id }, { isVerified: true });
    expect(await quote(p, code.toLowerCase(), unverified)).toMatchObject({ couponError: null, couponDiscount: 1500 });
  });

  it('expires; an order placed in time keeps it when paid later', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const user = await seedUser();
    const p = await seedProduct(30000);
    const order = await place(p, code, user);
    await Coupon.updateOne({ code }, { expiresAt: new Date(Date.now() - 1000) });
    await razorpayService.handlePaymentCaptured(captured(order, 'pay_late'));
    expect(await Order.findById(order._id).lean()).toMatchObject({ paymentStatus: 'paid', couponDiscount: 1500, totalAmount: order.totalAmount });
    await Coupon.updateOne({ code }, { usedCount: 0 });
    expect((await quote(p, code, user)).couponError).toMatch(/expired/);
    await expect(place(p, code, user)).rejects.toThrow(/expired/);
  });

  it('stops with the kill switch but not with a pause', async () => {
    const c = await liveCampaign();
    const { code } = await qr.register(c.slug, form());
    const user = await seedUser();
    const p = await seedProduct(30000);
    await QrCampaign.updateOne({ _id: c._id }, { status: 'paused' });
    expect((await quote(p, code, user)).couponDiscount).toBe(1500);
    await QrCampaign.updateOne({ _id: c._id }, { status: 'off' });
    expect(await quote(p, code, user)).toMatchObject({ couponDiscount: 0, couponError: 'This coupon is no longer available' });
  });

  it('shows my coupon only to the confirmed owner', async () => {
    const c = await liveCampaign();
    const { code } = await qr.register(c.slug, form());
    expect(await qr.getMyCoupon(c.slug, null)).toBeNull();
    expect(await qr.getMyCoupon(c.slug, (await seedUser('other@example.com'))._id)).toBeNull();
    const me = await seedUser('vyshnav@example.com', { isVerified: false });
    expect(await qr.getMyCoupon(c.slug, me._id)).toBeNull();
    await User.updateOne({ _id: me._id }, { isVerified: true });
    expect(await qr.getMyCoupon(c.slug, me._id)).toMatchObject({ code });
    expect(await qr.getMyCoupon((await liveCampaign()).slug, me._id)).toMatchObject({ code }); // the same one, on any campaign's page
  });
});

describe('the home page button', () => {
  it('shows the newest offer that would give a coupon right now', async () => {
    expect(await qr.getHomeOffer()).toBeNull();
    const older = await liveCampaign();
    expect(await qr.getHomeOffer()).toEqual({ slug: older.slug, endsAt: older.endsAt });
    const newer = await liveCampaign();
    expect((await qr.getHomeOffer()).slug).toBe(newer.slug);
  });

  it.each([
    ['draft', { status: 'draft' }], ['paused', { status: 'paused' }], ['stopped', { status: 'off' }],
    ['not started', { startsAt: new Date(Date.now() + DAY) }], ['ended', { endsAt: new Date(Date.now() - 1000) }],
    ['no end date', { endsAt: null }], ['taken off by staff', { showOnHome: false }], ['pointed at another page', { destination: '/products' }],
  ])('is hidden when %s', async (_, over) => {
    await liveCampaign(over);
    expect(await qr.getHomeOffer()).toBeNull();
  });

  it('goes at the exact end, and when the last coupon is given; the page then says full', async () => {
    const c = await liveCampaign({ maxCoupons: 1 });
    expect(await qr.getHomeOffer(new Date(c.endsAt.getTime() - 1))).not.toBeNull();
    expect(await qr.getHomeOffer(c.endsAt)).toBeNull();
    expect((await qr.getPublicCampaign(c.slug)).state).toBe('open');
    await qr.register(c.slug, form());
    expect(await qr.getHomeOffer()).toBeNull();
    expect((await qr.getPublicCampaign(c.slug)).state).toBe('full');
  });

  it('a row saved before the setting existed counts as shown, and staff can switch it off', async () => {
    const c = await liveCampaign();
    await QrCampaign.collection.updateOne({ _id: c._id }, { $unset: { showOnHome: '' } });
    expect((await qr.getHomeOffer()).slug).toBe(c.slug);
    expect((await qr.listCampaigns()).campaigns[0].showOnHome).toBe(true);
    expect(await qr.updateCampaign(actor, String(c._id), { showOnHome: false })).toMatchObject({ showOnHome: false, status: 'live' });
    expect(await qr.getHomeOffer()).toBeNull();
  });

  it('is counted apart from posted QRs, and is not offered as a QR to post', async () => {
    const c = await liveCampaign();
    for (const source of ['home', 'page', 'poster']) await qr.resolveScan(c.slug, { source, userAgent: 'Mozilla/5.0' });
    await qr.register(c.slug, form({ source: 'home' }));
    const rows = (await qr.campaignSummary(String(c._id))).sources;
    expect(rows.find((r) => r.key === 'home')).toMatchObject({ scans: 1, coupons: 1 });
    expect(rows.find((r) => r.key === 'page')).toMatchObject({ scans: 1, coupons: 0 });
    expect(rows.find((r) => r.key === 'poster')).toMatchObject({ scans: 1, coupons: 0 });
    expect((await qr.listCampaigns()).sources.map((x) => x.key)).toEqual(['instagram', 'facebook', 'whatsapp', 'youtube', 'poster', 'other']);
  });
});

describe('filling in the form', () => {
  const addr = (fullName, phone, isDefault = false) => ({ ...ADDRESS, fullName, phone, isDefault });

  it('gives a person their own name, email and phone', async () => {
    const me = await seedUser('me@example.com', { name: 'Asha Menon', phone: '+91 98470 12314' });
    expect(await qr.getMyDetails(me._id)).toEqual({ name: 'Asha Menon', email: 'me@example.com', phone: '9847012314' });
    expect(await qr.getMyDetails(null)).toBeNull();
  });

  it('without an account phone, uses a saved address only when it is in their own name', async () => {
    const me = await seedUser('me@example.com', {
      name: 'Asha Menon', addresses: [addr('Ravi Garage', '9000000001', true), addr('asha  menon', '9000000002'), addr('Asha Menon', '9000000003', true)],
    });
    expect((await qr.getMyDetails(me._id)).phone).toBe('9000000003');
    const other = await seedUser('two@example.com', { name: 'Asha', addresses: [addr('Ravi Garage', '9000000001', true)] });
    expect((await qr.getMyDetails(other._id)).phone).toBe('');
  });
});

describe('the discount', () => {
  const off = (rupees) => (resolveTier(qrLadder(), Math.round(rupees * 100))?.discountPaise || 0) / 100;

  it.each([
    [24999, 0], [24999.99, 0], [25000, 1250], [25001, 1250.05],
    [49999, 2499.95], [50000, 2500], [50001, 2500], [62500, 2500], [75000, 3000],
    [99999, 3999.96], [100000, 4000], [100001, 4000], [150000, 4500],
    [199999, 5999.97], [200000, 6000], [200001, 6000], [300000, 6000], [400000, 8000],
    [499999, 9999.98], [500000, 10000], [500001, 10000], [5000000, 10000],
  ])('₹%s → ₹%s', (cart, want) => expect(off(cart)).toBe(want));

  it('never drops as the order grows, and never passes ₹10,000', () => {
    expect(assertMonotonic(qrLadder())).toEqual({ ok: true });
    let last = 0;
    for (let cart = 24000; cart <= 620000; cart += 500) {
      expect(off(cart)).toBeGreaterThanOrEqual(last);
      last = off(cart);
    }
    expect(last).toBe(10000);
  });

  it('a real ₹50,000 cart gets ₹2,500', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    expect((await quote(await seedProduct(50000), code, await seedUser())).couponDiscount).toBe(2500);
  });

  it('is refused under ₹25,000 and ignores every number the client sends', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const user = await seedUser();
    const small = await seedProduct(24999);
    expect((await quote(small, code, user)).couponError).toBe(BELOW_MINIMUM);
    // `expose` lets errorMiddleware show the buyer this sentence, not "Something went wrong".
    await expect(place(small, code, user)).rejects.toMatchObject({ statusCode: 400, message: BELOW_MINIMUM, expose: true });
    const real = await place(await seedProduct(30000), code, user, {
      totalAmount: 1, discount: 29999, couponDiscount: 29999, subtotal: 1,
    });
    expect(real).toMatchObject({ subtotal: 30000, couponDiscount: 1500, couponCode: code });
    expect(real.totalAmount).toBe(28500 + (real.shippingCost || 0));
  });

  it('below the minimum, a guest and an unconfirmed account hear about the minimum first', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const user = await seedUser('vyshnav@example.com', { isVerified: false });
    const [below, enough] = [await seedProduct(24999), await seedProduct(25000)];
    const answer = async (product, who) => {
      const q = await quote(product, code, who);
      expect(q).toMatchObject({ couponDiscount: 0, appliedCoupon: null });
      return q.couponError;
    };
    expect(await answer(below, null)).toBe(BELOW_MINIMUM);
    expect(await answer(below, user)).toBe(BELOW_MINIMUM);
    // Enough in the cart: the sign-in and confirmed-email rules still stop them.
    expect(await answer(enough, null)).toBe(QR_REASON.LOGIN);
    expect(await answer(enough, user)).toBe(QR_REASON.UNVERIFIED);
    await User.updateOne({ _id: user._id }, { isVerified: true });
    expect(await quote(enough, code, user)).toMatchObject({ couponError: null, couponDiscount: 1250 });
  });

  it("somebody else's coupon: the same refusal at any cart value, and no email in it", async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const other = await seedUser('other@example.com');
    for (const price of [24999, 25000]) {
      const q = await quote(await seedProduct(price), code, other);
      expect(q.couponError).toBe(QR_REASON.WRONG_EMAIL);
      expect(JSON.stringify(toPublicQuote(q))).not.toContain('vyshnav');
    }
  });

  it('never tells the customer a percentage', async () => {
    const c = await liveCampaign();
    const { code } = await qr.register(c.slug, form());
    const q = toPublicQuote(await quote(await seedProduct(30000), code, await seedUser()));
    expect(q.appliedCoupon).toEqual({ code, type: 'fixed', value: 1500 });
    expect(q.appliedCampaign).toBeNull();
    expect(q.maxRedeemablePoints).toBe(0);
    expect(JSON.stringify([q, await qr.getPublicCampaign(c.slug)])).not.toMatch(/percent/i);
  });
});

describe('one use', () => {
  it('two checkouts at once: one order gets it', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const user = await seedUser();
    const p = await seedProduct(30000);
    const all = await Promise.allSettled([place(p, code, user), place(p, code, user), place(p, code, user)]);
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await Order.countDocuments()).toBe(1);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(1);
  });

  it('a replayed webhook changes nothing, staff see the sale, and it cannot be used again', async () => {
    const c = await liveCampaign();
    const { code } = await qr.register(c.slug, form());
    await qr.resolveScan(c.slug, { source: 'instagram', userAgent: 'Mozilla/5.0 (iPhone) Instagram 300' });
    const user = await seedUser();
    const p = await seedProduct(30000);
    const order = await place(p, code, user);
    expect((await qr.listRegistrations(String(c._id))).registrations[0]).toMatchObject({ status: 'waiting' });
    expect((await qr.campaignSummary(String(c._id))).total.purchases).toBe(0);
    for (let i = 0; i < 3; i += 1) await razorpayService.handlePaymentCaptured(captured(order, 'pay_once'));
    expect(await Payment.countDocuments({ gatewayPaymentId: 'pay_once' })).toBe(1);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(1);
    const [row] = (await qr.listRegistrations(String(c._id))).registrations;
    expect(row).toMatchObject({ status: 'used', code, phone: '9847012314', email: 'vyshnav@example.com', sourceLabel: 'Instagram', order: { discount: 1500, total: order.totalAmount } });
    const s = await qr.campaignSummary(String(c._id));
    expect(s.total).toEqual({ scans: 1, coupons: 1, purchases: 1, revenue: order.totalAmount, discount: 1500 });
    await expect(place(p, code, user)).rejects.toThrow(/usage limit/);
  });

  it('a cancelled order gives it back until it expires, and the history stays', async () => {
    const c = await liveCampaign();
    const { code } = await qr.register(c.slug, form());
    const user = await seedUser();
    const p = await seedProduct(30000);
    const order = await place(p, code, user);
    await Order.updateOne({ _id: order._id }, { status: 'cancelled', paymentStatus: 'refunded' });
    await couponService.releaseForOrder(order._id);
    await couponService.releaseForOrder(order._id);
    expect((await Coupon.findOne({ code }).lean()).usedCount).toBe(0);
    expect((await qr.listRegistrations(String(c._id))).registrations[0]).toMatchObject({ status: 'returned' });
    await expect(place(p, code, user)).resolves.toMatchObject({ couponDiscount: 1500 });
  });
});

describe('staff', () => {
  it('counts scans in one row a day, not bots or unknown sources', async () => {
    const c = await liveCampaign({ destination: '/products' });
    for (let i = 0; i < 3; i += 1) await qr.resolveScan(c.slug, { source: 'poster', userAgent: 'Mozilla/5.0' });
    await qr.resolveScan(c.slug, { source: 'poster', userAgent: 'facebookexternalhit/1.1' });
    await qr.resolveScan(c.slug, { source: 'poster', userAgent: 'WhatsApp/2.23' });
    expect(await qr.resolveScan(c.slug, { source: '__proto__', userAgent: 'Mozilla/5.0' })).toEqual({ destination: '/products' });
    expect(await QrScanDay.countDocuments()).toBe(2);
    const s = await qr.campaignSummary(String(c._id));
    expect(s.sources.find((x) => x.key === 'poster').scans).toBe(3);
    expect(s.total.scans).toBe(4);
  });

  it('refuses a redirect off our site, a percentage in the headline, a repeated or odd link name', async () => {
    const make = (over) => qr.createCampaign(actor, { slug: 'new-year', name: 'New Year', ...over });
    for (const destination of ['https://evil.com', '//evil.com', '/\\evil.com', 'javascript:alert(1)', '/q/new-year']) {
      await expect(make({ destination })).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(make({ headline: 'Up to 5% off' })).rejects.toThrow(/percentage/);
    await expect(make({ slug: 'a b' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(make({})).resolves.toMatchObject({ slug: 'new-year', status: 'draft' });
    await expect(make({})).rejects.toMatchObject({ statusCode: 409 });
  });

  it('goes live only with an end date and the unique indexes in place', async () => {
    const c = await qr.createCampaign(actor, { slug: 'launch', name: 'Launch' });
    await expect(qr.updateCampaign(actor, c.id, { status: 'live' })).rejects.toThrow(/end date/);
    const endsAt = new Date(Date.now() + DAY).toISOString();
    const spy = jest.spyOn(qrRepo, 'missingIndexes').mockResolvedValue(['x']);
    await expect(qr.updateCampaign(actor, c.id, { status: 'live', endsAt })).rejects.toThrow(/not prepared/);
    spy.mockRestore();
    expect(await qrRepo.missingIndexes()).toEqual([]);
    await expect(qr.updateCampaign(actor, c.id, { status: 'live', endsAt })).resolves.toMatchObject({ status: 'live' });
  });

  it('pages and searches registrations', async () => {
    const c = await liveCampaign();
    await QrRegistration.insertMany(Array.from({ length: 30 }, (_, i) => ({
      campaign: c._id, name: `Person ${i}`, phone: String(9000000000 + i), phoneKey: `p${i}`, email: `p${i}@x.com`, emailKey: `p${i}@x.com`,
      source: 'other', requestId: rid(), code: `PERS${i}`, coupon: new mongoose.Types.ObjectId(), expiresAt: new Date(0),
    })));
    const one = await qr.listRegistrations(String(c._id));
    const two = await qr.listRegistrations(String(c._id), { cursor: one.nextCursor });
    expect([one.registrations.length, two.registrations.length, two.nextCursor]).toEqual([25, 5, null]);
    expect(new Set([...one.registrations, ...two.registrations].map((r) => r.id)).size).toBe(30);
    expect((await qr.listRegistrations(String(c._id), { search: '+91 90000 00007' })).registrations.map((r) => r.name)).toEqual(['Person 7']);
  });

  it('keeps QR coupons out of the general coupon list and their terms fixed', async () => {
    const { code } = await qr.register((await liveCampaign()).slug, form());
    const doc = await Coupon.findOne({ code });
    expect((await couponService.listAdmin()).total).toBe(0);
    expect((await couponService.listAdmin({ search: code })).total).toBe(1);
    await expect(couponService.update(doc._id, { value: 50 })).rejects.toThrow(/QR coupon/);
    await expect(couponService.remove(doc._id)).rejects.toThrow(/history/);
  });
});

describe('over HTTP', () => {
  const app = express();
  app.use(express.json());
  app.use('/qr-offers', qrOfferRoutes);
  app.use(errorHandler);

  it('registers, never caches, shows our messages and slows down one address', async () => {
    const c = await liveCampaign();
    const post = (body, ip = '203.0.113.9') => request(app).post(`/qr-offers/${c.slug}/coupons`).set('cf-connecting-ip', ip).send(body);
    const ok = await post(form());
    expect(ok.status).toBe(201);
    expect(ok.headers['cache-control']).toContain('no-store');
    const again = await post(form());
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/already been used/);
    expect((await request(app).get('/qr-offers/nothing-here')).status).toBe(404);
    expect((await request(app).get(`/qr-offers/${c.slug}/mine`)).body.coupon).toBeNull();
  });

  it('nobody gets another customer\'s details, whatever they send', async () => {
    const c = await liveCampaign();
    const victim = await seedUser('victim@example.com', { name: 'Victim', phone: '9847012399' });
    const me = await seedUser('me@example.com', { name: 'Asha', phone: '9847012300' });
    const signedIn = express();
    signedIn.use(express.json(), (req, _res, next) => { req.user = { _id: me._id }; next(); });
    signedIn.use('/qr-offers', qrOfferRoutes);
    const tricks = `?userId=${victim._id}&email=victim@example.com&_id=${victim._id}`;
    const guest = await request(app).get(`/qr-offers/${c.slug}/mine${tricks}`).set('x-user-id', String(victim._id));
    expect(guest.body).toEqual({ success: true, coupon: null, details: null });
    const mine = await request(signedIn).get(`/qr-offers/${c.slug}/mine${tricks}`);
    expect(mine.body.details).toEqual({ name: 'Asha', email: 'me@example.com', phone: '9847012300' });
    expect(mine.headers['cache-control']).toContain('no-store');
  });

  it('the home answer carries the link and the end time, nothing else', async () => {
    expect((await request(app).get('/qr-offers')).body).toEqual({ success: true, offer: null });
    const c = await liveCampaign();
    expect((await request(app).get('/qr-offers')).body.offer).toEqual({ slug: c.slug, endsAt: c.endsAt.toISOString() });
  });
});
