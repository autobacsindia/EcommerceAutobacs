/**
 * GTM salesman coupons: a one-time code a salesperson makes for one customer.
 *
 *   Salesperson picks "Bumper guard (₹12,000)", 5% off, expires in 7 days
 *     → code GTM7KQ2PX, sent to the customer on WhatsApp
 *   Customer adds the bumper guard on the website, types GTM7KQ2PX at checkout
 *     → ₹600 off that product only, pays on the website
 *   Verified payment → the order is credited to that salesperson (salesUser), so it
 *     earns their Roav Points and counts in their sales, like any assisted order.
 *
 * This file only MAKES and LISTS the coupons. Everything about money stays on the one
 * coupon path every other code uses:
 *   - pricingService._evaluateCoupon validates it at apply and again at checkout
 *     (exists, active, in date, not used, product match, seller still selling);
 *   - orderService._applyCoupon spends it with the guarded `usageLimit: 1` $inc inside
 *     the order transaction, so two simultaneous checkouts cannot both use it;
 *   - an abandoned or cancelled order gives it back (couponService.releaseForOrder);
 *   - utils/salesCouponCredit.js credits the seller on the verified payment.
 *
 * Discount ceiling: the GTM rule "above 10% needs prior approval"
 * (utils/discountApproval.js APPROVAL_THRESHOLD_PERCENT). A coupon has no approval
 * step, so it may not go above it: % ≤ 10, and ₹ ≤ 10% of the CHEAPEST chosen product
 * (or variant) — so the code is within 10% on any cart it can apply to.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import couponRepository from '../repositories/couponRepository.js';
import couponRedemptionRepository from '../repositories/couponRedemptionRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import productRepository from '../repositories/productRepository.js';
import { canSell } from '../config/staff.js';
import { effectivePrice } from '../utils/productPrice.js';
import { toPaise, fromPaise } from '../utils/money.js';
import { APPROVAL_THRESHOLD_PERCENT } from '../utils/discountApproval.js';
import { orderNumber } from '../utils/invoiceFormat.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });

export const SALES_COUPON_RULES = Object.freeze({
  maxPercent: APPROVAL_THRESHOLD_PERCENT,
  maxProducts: 20,
  maxExpiryDays: 180,
  perDay: 30,
  pageSize: 25,
});

// No 0/O, 1/I/L: the customer copies it from a WhatsApp message.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_PREFIX = 'GTM';
const CODE_LENGTH = 6;
const DAY = 24 * 60 * 60 * 1000;

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);

export function newCode() {
  let s = CODE_PREFIX;
  for (let i = 0; i < CODE_LENGTH; i += 1) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}

function assertSeller(actor) {
  if (!canSell(actor)) throw fail('Only GTM salespeople can make coupons.', 403);
}

/** Lowest price the coupon could ever apply to, in paise: the product and each variant. */
function lowestPricePaise(product, now) {
  const prices = [toPaise(effectivePrice(product, now))];
  for (const v of product.variants || []) prices.push(toPaise(effectivePrice(v, now)));
  return Math.min(...prices.filter((p) => Number.isFinite(p) && p > 0));
}

/**
 * Check the input and turn it into a coupon document. Pure apart from the product read.
 * @returns {Promise<object>} the fields for Coupon.create (no code yet)
 */
export async function buildSalesCoupon(actor, body, now = new Date()) {
  const ids = [...new Set((Array.isArray(body?.productIds) ? body.productIds : []).map(String))];
  if (ids.length === 0) throw fail('Pick at least one product.');
  if (ids.length > SALES_COUPON_RULES.maxProducts) throw fail(`A coupon can name at most ${SALES_COUPON_RULES.maxProducts} products.`);
  if (!ids.every((id) => mongoose.isValidObjectId(id))) throw fail('One of the products is not valid.');

  const type = body?.type;
  if (type !== 'percentage' && type !== 'fixed') throw fail('Choose a % or ₹ discount.');
  const value = Number(body?.value);
  if (!Number.isFinite(value) || value <= 0) throw fail('Enter a discount above 0.');
  if (type === 'percentage' && value > SALES_COUPON_RULES.maxPercent) {
    throw fail(`A coupon can give at most ${SALES_COUPON_RULES.maxPercent}% off. Above that needs approval — make a quotation instead.`);
  }
  if (type === 'fixed' && Math.round(value * 100) !== value * 100) throw fail('Enter the amount in rupees and paise (two decimals at most).');

  let expiresAt = null;
  if (body?.expiresAt != null && body.expiresAt !== '') {
    expiresAt = new Date(body.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) throw fail('The expiry date is not valid.');
    if (expiresAt <= now) throw fail('The expiry must be in the future.');
    if (expiresAt.getTime() - now.getTime() > SALES_COUPON_RULES.maxExpiryDays * DAY) {
      throw fail(`The expiry can be at most ${SALES_COUPON_RULES.maxExpiryDays} days away.`);
    }
  }

  // The server reads the products itself: active ones only, current prices.
  const products = await productRepository.find(
    { _id: { $in: ids }, isActive: true },
    { limit: ids.length, select: 'name price originalPrice saleEndsAt variants isActive' },
  );
  if (products.length !== ids.length) throw fail('One of the products is no longer on the website.');

  if (type === 'fixed') {
    const lowest = Math.min(...products.map((p) => lowestPricePaise(p, now)));
    const capPaise = Math.floor((lowest * SALES_COUPON_RULES.maxPercent) / 100);
    if (toPaise(value) > capPaise) {
      throw fail(`At most ₹${fromPaise(capPaise)} off: ${SALES_COUPON_RULES.maxPercent}% of the cheapest product picked. Above that needs approval — make a quotation instead.`);
    }
  }

  const sellerName = actor.name || '';
  const names = products.map((p) => p.name).join(', ');
  return {
    description: `One-time coupon from ${sellerName || 'GTM'}: ${type === 'percentage' ? `${value}%` : `₹${value}`} off ${names}`.slice(0, 500),
    type,
    value,
    visibility: 'hidden',
    appliesTo: { products: products.map((p) => p._id), categories: [], brandSlugs: [], vehicles: [] },
    expiresAt,
    usageLimit: 1,
    usageLimitPerUser: 1,
    salesUser: actor._id,
    isActive: true,
  };
}

/** Make a one-time coupon for the signed-in salesperson. */
export async function createSalesCoupon(actor, body, req = null, now = new Date()) {
  assertSeller(actor);
  const doc = await buildSalesCoupon(actor, body, now);

  // A soft daily cap: a slip of the hand, not a fraud control (each coupon is one use, ≤10%).
  const today = await couponRepository.count({ salesUser: actor._id, createdAt: { $gte: new Date(now.getTime() - DAY) } });
  if (today >= SALES_COUPON_RULES.perDay) throw fail(`You have made ${SALES_COUPON_RULES.perDay} coupons in the last 24 hours. Try again later.`, 429);

  let coupon = null;
  for (let attempt = 0; attempt < 5 && !coupon; attempt += 1) {
    try {
      coupon = await couponRepository.create({ ...doc, code: newCode() });
    } catch (err) {
      if (err?.code !== 11000) throw err; // code taken: draw another
    }
  }
  if (!coupon) throw fail('Could not make a code. Please try again.', 503);

  if (req) {
    auditLogger.logAction(req, 'CREATE', 'Coupon', idOf(coupon._id), {
      kind: 'sales_coupon', code: coupon.code, type: coupon.type, value: coupon.value,
      products: doc.appliesTo.products.map(String), expiresAt: coupon.expiresAt,
    });
  }
  const [shaped] = await shapeCoupons([typeof coupon.toObject === 'function' ? coupon.toObject() : coupon], now);
  return shaped;
}

/**
 * What the salesperson sees for each coupon.
 *   unused   — not used yet, can be sent
 *   waiting  — a customer placed an order with it, payment not in yet
 *   used     — paid order X (it counts for the seller)
 *   expired  — past its date, never used
 *   stopped  — switched off (admin), never used
 */
export async function shapeCoupons(coupons, now = new Date()) {
  const ids = coupons.map((c) => c._id);
  const redemptions = ids.length
    ? await couponRedemptionRepository.find({ coupon: { $in: ids } }, { select: 'coupon order', limit: ids.length })
    : [];
  const orderIds = redemptions.map((r) => r.order);
  const orders = orderIds.length
    ? await orderRepository.find({ _id: { $in: orderIds } }, { select: 'wpId paymentStatus status totalAmount', limit: orderIds.length })
    : [];
  const orderById = new Map(orders.map((o) => [String(o._id), o]));
  const redemptionByCoupon = new Map(redemptions.map((r) => [String(r.coupon), r]));

  const productIds = [...new Set(coupons.flatMap((c) => (c.appliesTo?.products || []).map(String)))];
  const products = productIds.length
    ? await productRepository.find({ _id: { $in: productIds } }, { limit: productIds.length, select: 'name slug' })
    : [];
  const productById = new Map(products.map((p) => [String(p._id), p]));

  return coupons.map((c) => {
    const r = redemptionByCoupon.get(String(c._id));
    const o = r ? orderById.get(String(r.order)) : null;
    let status = 'unused';
    if (o && (o.paymentStatus === 'paid' || o.paymentStatus === 'refunded')) status = 'used';
    else if (o) status = 'waiting';
    else if (c.expiresAt && new Date(c.expiresAt) < now) status = 'expired';
    else if (!c.isActive) status = 'stopped';
    return {
      id: String(c._id),
      code: c.code,
      type: c.type,
      value: c.value,
      expiresAt: c.expiresAt || null,
      createdAt: c.createdAt,
      status,
      order: o ? { id: String(o._id), number: orderNumber(o), total: o.totalAmount, paymentStatus: o.paymentStatus } : null,
      products: (c.appliesTo?.products || []).map((id) => {
        const p = productById.get(String(id));
        return { id: String(id), name: p?.name || 'Product removed', slug: p?.slug || '' };
      }),
    };
  });
}

const encodeCursor = (c) => Buffer.from(String(c._id)).toString('base64url');
function decodeCursor(cursor) {
  if (!cursor) return null;
  const s = Buffer.from(String(cursor), 'base64url').toString();
  return mongoose.isValidObjectId(s) ? new mongoose.Types.ObjectId(s) : null;
}

/** The signed-in salesperson's own coupons, newest first, one keyset page at a time. */
export async function listMySalesCoupons(actor, { cursor = null } = {}, now = new Date()) {
  assertSeller(actor);
  const after = decodeCursor(cursor);
  const query = { salesUser: actor._id, ...(after && { _id: { $lt: after } }) };
  const size = SALES_COUPON_RULES.pageSize;
  const rows = await couponRepository.find(query, {
    select: 'code type value expiresAt createdAt isActive appliesTo.products', sort: { _id: -1 }, limit: size + 1,
  });
  const page = rows.slice(0, size);
  return {
    coupons: await shapeCoupons(page, now),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
    rules: { maxPercent: SALES_COUPON_RULES.maxPercent, maxProducts: SALES_COUPON_RULES.maxProducts, maxExpiryDays: SALES_COUPON_RULES.maxExpiryDays },
  };
}
