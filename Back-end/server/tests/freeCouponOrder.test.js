/**
 * ₹0 orders — "free with coupon" (owner, pilot order 2026-12-17).
 * REAL database, REAL transactions (single-node replica set).
 *
 * Invariants:
 *   - allowed only when the SERVER total is exactly ₹0 and a server-validated coupon
 *     priced it, and only when the checkout confirmed it showed ₹0;
 *   - confirmed at once (processing, team workflow started), never via Razorpay;
 *   - never marked as verified money (paymentVerification unset);
 *   - a double click makes ONE order, ONE coupon use, ONE set of confirmations;
 *   - cancelling it flags no refund (nothing was paid).
 */
import { jest } from '@jest/globals';
import { useTransactionalDb } from './helpers/replicaSet.js';

delete process.env.REDIS_URL; // queue enqueues are no-ops; the claim uses its memory guard

import Product from '../models/Product.js';
import User from '../models/User.js';
import Order from '../models/Order.js';
import Coupon from '../models/Coupon.js';
import orderService from '../services/orderService.js';
import orderStatusService from '../services/orderStatusService.js';
import razorpayService from '../services/razorpayService.js';

jest.setTimeout(120000);

const ADDRESS = {
  fullName: 'Free Buyer', phone: '9999999999', addressLine1: '1 Test St',
  city: 'Mumbai', state: 'Maharashtra', postalCode: '400001', country: 'India',
};
let seq = 0;
const seedProduct = (price) => Product.create({
  name: `Prod ${price}`, slug: `free-prod-${price}-${++seq}`, description: 'Test product',
  price, stock: 'in', brand: 'B', isActive: true,
});
const seedUser = () => User.create({ name: 'U', email: `free${Date.now()}${Math.random()}@x.com`, passwordHash: 'x' });
const seedFullCoupon = (code = `FREE${++seq}`) => Coupon.create({ code, type: 'percentage', value: 100, isActive: true });

let afterPaid;
beforeAll(async () => { await useTransactionalDb(); });
beforeEach(() => { afterPaid = jest.spyOn(razorpayService, '_afterOrderPaid').mockImplementation(() => {}); });
afterEach(() => { afterPaid.mockRestore(); });

describe('₹0 order with a coupon', () => {
  it('is confirmed at once: processing, nothing owed, not counted as money, confirmations sent once', async () => {
    const [product, user, coupon] = await Promise.all([seedProduct(1500), seedUser(), seedFullCoupon()]);

    const order = await orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS,
      { couponCode: coupon.code, confirmFreeOrder: true },
    );

    expect(order.totalAmount).toBe(0);
    expect(order.status).toBe('processing');
    expect(order.paymentStatus).toBe('paid');
    expect(order.freeCheckout).toMatchObject({ coupon: coupon.code });
    expect(order.paymentVerification).toBeUndefined();
    expect(order.payment).toBeUndefined();
    const saved = await Order.findById(order._id).lean();
    expect(saved.workflow?.enteredAt).toBeTruthy();
    expect(saved.statusHistory.at(-1)).toMatchObject({ status: 'processing', reason: 'free_with_coupon' });
    expect((await Coupon.findById(coupon._id)).usedCount).toBe(1);
    expect(afterPaid).toHaveBeenCalledTimes(1);
    expect(afterPaid).toHaveBeenCalledWith(String(order._id));
  });

  it('a ₹4,100 coupon on a ₹1,500 order gives exactly ₹0 — never below zero (the owner\'s coupon)', async () => {
    const [product, user] = await Promise.all([seedProduct(1500), seedUser()]);
    const big = await Coupon.create({ code: `BIG${++seq}`, type: 'fixed', value: 4100, isActive: true });
    const order = await orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS,
      { couponCode: big.code, confirmFreeOrder: true },
    );
    expect(order.totalAmount).toBe(0);
    expect(order.couponDiscount).toBe(1500); // clamped to the cart, not 4,100
    expect(order.status).toBe('processing');
    expect(order.freeCheckout).toMatchObject({ coupon: big.code });
  });

  it('a checkout that did not show ₹0 is refused with 409 and nothing is written', async () => {
    const [product, user, coupon] = await Promise.all([seedProduct(900), seedUser(), seedFullCoupon()]);
    await expect(orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS, { couponCode: coupon.code },
    )).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/now ₹0/) });
    expect(await Order.countDocuments({ user: user._id })).toBe(0);
    expect((await Coupon.findById(coupon._id)).usedCount).toBe(0);
    expect(afterPaid).not.toHaveBeenCalled();
  });

  it('double click (two requests at once) → one order, one coupon use, one confirmation', async () => {
    const [product, user, coupon] = await Promise.all([seedProduct(2000), seedUser(), seedFullCoupon()]);
    const place = () => orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS,
      { couponCode: coupon.code, confirmFreeOrder: true },
    );
    const results = await Promise.allSettled([place(), place()]);

    expect(await Order.countDocuments({ user: user._id })).toBe(1);
    const only = await Order.findOne({ user: user._id }).lean();
    for (const r of results) {
      if (r.status === 'fulfilled') expect(String(r.value._id)).toBe(String(only._id));
      else expect(r.reason).toMatchObject({ statusCode: 409, message: expect.stringMatching(/already being placed/) });
    }
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    expect((await Coupon.findById(coupon._id)).usedCount).toBe(1);
    expect(afterPaid).toHaveBeenCalledTimes(1);
  });

  it('a second click after the first finished gets the same order back', async () => {
    const [product, user, coupon] = await Promise.all([seedProduct(700), seedUser(), seedFullCoupon()]);
    const args = [user._id, [{ product: product._id, quantity: 2 }], ADDRESS, { couponCode: coupon.code, confirmFreeOrder: true }];
    const first = await orderService.createOrder(...args);
    const second = await orderService.createOrder(...args);
    expect(String(second._id)).toBe(String(first._id));
    expect(await Order.countDocuments({ user: user._id })).toBe(1);
    expect(afterPaid).toHaveBeenCalledTimes(1);
  });

  it('the flag cannot make a paid order free: a coupon that leaves ₹1+ still waits for payment', async () => {
    const [product, user] = await Promise.all([seedProduct(1000), seedUser()]);
    const half = await Coupon.create({ code: `HALF${++seq}`, type: 'percentage', value: 50, isActive: true });
    const order = await orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS,
      { couponCode: half.code, confirmFreeOrder: true },
    );
    expect(order.totalAmount).toBeGreaterThan(0);
    expect(order.status).toBe('awaiting_payment');
    expect(order.paymentStatus).toBe('pending');
    expect(order.freeCheckout).toBeUndefined();
    expect(afterPaid).not.toHaveBeenCalled();
  });

  it('a typed coupon that does not exist is refused, even with the flag', async () => {
    const [product, user] = await Promise.all([seedProduct(500), seedUser()]);
    await expect(orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS,
      { couponCode: 'NOSUCHCODE', confirmFreeOrder: true },
    )).rejects.toThrow();
    expect(await Order.countDocuments({ user: user._id })).toBe(0);
  });

  it('cancelling a ₹0 order flags no refund (nothing was paid)', async () => {
    const [product, user, coupon] = await Promise.all([seedProduct(1200), seedUser(), seedFullCoupon()]);
    const order = await orderService.createOrder(
      user._id, [{ product: product._id, quantity: 1 }], ADDRESS,
      { couponCode: coupon.code, confirmFreeOrder: true },
    );
    const r = await orderStatusService.updateOrderStatus(order._id, 'cancelled', { isAdmin: true, cancelledBy: 'admin', reason: 'customer_request' });
    expect(r.success).toBe(true);
    const saved = await Order.findById(order._id).lean();
    expect(saved.status).toBe('cancelled');
    expect(saved.refundDetails?.requestedAt).toBeUndefined();
  });
});
