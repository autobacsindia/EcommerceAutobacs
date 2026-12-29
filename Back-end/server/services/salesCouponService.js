/**
 * GTM salesman coupons: a one-time code a salesperson makes for one customer.
 *
 *   Salesperson types "Rahul's Diwali Gift", customer 98470 12345, ₹2,000 off,
 *   minimum order ₹25,000, valid 30 minutes
 *     → code GTM7KQ2PX, shared as a gift card on WhatsApp / email
 *   That customer orders ₹31,000 on the website within the 30 minutes
 *     → ₹2,000 off the order, pays on the website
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
 * Owner rules (2026-12-22):
 *   - whole order; minimum order ₹25,000 by default, may be raised, never below ₹10,000;
 *   - valid 30 minutes by default, 15 minutes to 24 hours (an order PLACED before
 *     expiry keeps it; the payment may land after);
 *   - % up to 5% (capped at ₹2,500) or a flat ₹ up to ₹2,500;
 *   - one customer, by mobile number; 10 coupons per salesperson per 24 hours.
 *
 * Discount ceiling: the GTM rule "above 10% needs prior approval"
 * (utils/discountApproval.js APPROVAL_THRESHOLD_PERCENT). A coupon has no approval
 * step, so it may never go above it: a flat ₹ is also capped at 10% of the minimum
 * order (₹1,000 on a ₹10,000 minimum), so it is within 10% on any cart it applies to.
 *
 * Older coupons made for chosen products (before 2026-12-22) keep working:
 * the evaluator still honours their appliesTo.products.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import couponRepository from '../repositories/couponRepository.js';
import couponRedemptionRepository from '../repositories/couponRedemptionRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import productRepository from '../repositories/productRepository.js';
import { holdersFor } from './couponFollowUp/holders.js';
import { canSell } from '../config/staff.js';
import { APPROVAL_THRESHOLD_PERCENT } from '../utils/discountApproval.js';
import { normalizePhone } from '../utils/identity.js';
import { roundRupees } from '../utils/money.js';
import { orderNumber } from '../utils/invoiceFormat.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });

export const SALES_COUPON_RULES = Object.freeze({
  approvalPercent: APPROVAL_THRESHOLD_PERCENT,
  maxPercent: 5,
  maxDiscountRupees: 2500,
  defaultMinOrder: 25000,
  lowestMinOrder: 10000,
  highestMinOrder: 1000000,
  defaultExpiryMinutes: 30,
  shortestExpiryMinutes: 15,
  longestExpiryMinutes: 24 * 60,
  perDay: 10,
  nameMax: 40,
  pageSize: 25,
  sharesKept: 20,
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


const MINUTE = 60 * 1000;
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
// Letters (any script), digits, spaces and a little punctuation. No < > or links.
const NAME_OK = /^[\p{L}\p{N} '&.,!-]+$/u;

/** Indian mobile → its 10 digits, or null. */
export function customerPhoneKey(phone) {
  const digits = normalizePhone(phone == null ? null : String(phone));
  return digits && /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** Largest flat ₹ allowed for a given minimum order: ₹2,500, and never above 10% of it. */
export function maxFlatRupees(minOrder) {
  return Math.min(SALES_COUPON_RULES.maxDiscountRupees, Math.floor((minOrder * SALES_COUPON_RULES.approvalPercent) / 100));
}

/**
 * Check the input and turn it into a coupon document. Pure (no database).
 * @returns {object} the fields for Coupon.create (no code yet)
 */
export function buildSalesCoupon(actor, body, now = new Date()) {
  const R = SALES_COUPON_RULES;
  const name = String(body?.name ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 3) throw fail('Give the coupon a name the customer will see (at least 3 letters).');
  if (name.length > R.nameMax) throw fail(`Keep the name to ${R.nameMax} characters.`);
  if (!NAME_OK.test(name)) throw fail('Use only letters, numbers, spaces and simple punctuation in the name.');

  const phone = customerPhoneKey(body?.customerPhone);
  if (!phone) throw fail("Enter the customer's 10-digit mobile number.");
  const customerName = String(body?.customerName ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (customerName && !NAME_OK.test(customerName)) throw fail("Use only letters and spaces in the customer's name.");

  const minOrder = body?.minOrder == null || body.minOrder === '' ? R.defaultMinOrder : Number(body.minOrder);
  if (!Number.isInteger(minOrder)) throw fail('Enter the minimum order in whole rupees.');
  if (minOrder < R.lowestMinOrder) throw fail(`The minimum order cannot be below ${rupees(R.lowestMinOrder)}.`);
  if (minOrder > R.highestMinOrder) throw fail(`The minimum order can be at most ${rupees(R.highestMinOrder)}.`);

  const minutes = body?.expiresInMinutes == null || body.expiresInMinutes === '' ? R.defaultExpiryMinutes : Number(body.expiresInMinutes);
  if (!Number.isInteger(minutes)) throw fail('Choose how long the coupon lasts.');
  if (minutes < R.shortestExpiryMinutes || minutes > R.longestExpiryMinutes) {
    throw fail(`A coupon can last ${R.shortestExpiryMinutes} minutes to 24 hours.`);
  }

  const type = body?.type;
  if (type !== 'percentage' && type !== 'fixed') throw fail('Choose a % or ₹ discount.');
  const value = Number(body?.value);
  if (!Number.isFinite(value) || value <= 0) throw fail('Enter a discount above 0.');
  if (type === 'percentage') {
    if (value > R.maxPercent) throw fail(`A coupon can give at most ${R.maxPercent}% off.`);
    if (roundRupees(value) !== value) throw fail('Use at most two decimals in the %.');
  } else {
    if (!Number.isInteger(value)) throw fail('Enter the discount in whole rupees.');
    const cap = maxFlatRupees(minOrder);
    if (value > cap) {
      throw fail(`At most ${rupees(cap)} off on a ${rupees(minOrder)} minimum order. Above that needs approval — make a quotation instead.`);
    }
  }

  const sellerName = actor.name || '';
  const off = type === 'percentage' ? `${value}% (up to ${rupees(R.maxDiscountRupees)})` : rupees(value);
  return {
    description: `${name} — ${off} off orders of ${rupees(minOrder)}+, from ${sellerName || 'GTM'}`.slice(0, 500),
    type,
    value,
    maxDiscountAmount: type === 'percentage' ? R.maxDiscountRupees : null,
    minCartValue: minOrder,
    visibility: 'hidden',
    appliesTo: { products: [], categories: [], brandSlugs: [], vehicles: [] },
    expiresAt: new Date(now.getTime() + minutes * MINUTE),
    // One use in all, enforced by the guarded $inc at order creation. No per-user
    // limit: that would force a login; the phone check is what makes it one customer.
    usageLimit: 1,
    usageLimitPerUser: null,
    salesUser: actor._id,
    salesName: name,
    salesCustomer: { phone, name: customerName },
    isActive: true,
  };
}

/** Make a one-time coupon for the signed-in salesperson. */
export async function createSalesCoupon(actor, body, req = null, now = new Date()) {
  assertSeller(actor);
  const doc = buildSalesCoupon(actor, body, now);

  // Daily cap (owner: 10). Soft under a burst of simultaneous requests — each coupon is
  // still one use, one customer, ≤10% — and the route limiter caps bursts per IP.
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
      kind: 'sales_coupon', code: coupon.code, name: doc.salesName, type: coupon.type, value: coupon.value,
      minOrder: doc.minCartValue, customerPhone: doc.salesCustomer.phone, expiresAt: coupon.expiresAt,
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
      name: c.salesName || '',
      customer: c.salesCustomer ? { phone: c.salesCustomer.phone, name: c.salesCustomer.name || '' } : null,
      minOrder: c.minCartValue || 0,
      maxDiscount: c.maxDiscountAmount || null,
      shares: (c.salesShares || []).map((x) => ({ channel: x.channel, at: x.at })),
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
    select: 'code type value maxDiscountAmount minCartValue expiresAt createdAt isActive appliesTo.products salesName salesCustomer salesShares', sort: { _id: -1 }, limit: size + 1,
  });
  const page = rows.slice(0, size);
  const coupons = await shapeCoupons(page, now);
  // Who is following up the customer (none for an old coupon that names no customer).
  const holders = await holdersFor(coupons.filter((c) => c.customer).map((c) => ({
    key: c.id, ref: c.id, phone: c.customer.phone, since: c.createdAt, status: c.status,
  })), actor._id, now);
  return {
    coupons: coupons.map((c) => ({ ...c, followUp: holders.get(c.id) ?? null })),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
    rules: publicRules(),
    // Signs the customer message ("— Asha, Autobacs India").
    sellerName: actor.name || '',
  };
}

/** The limits the GTM form shows (the server enforces them all again). */
export function publicRules() {
  const R = SALES_COUPON_RULES;
  return {
    maxPercent: R.maxPercent,
    maxDiscountRupees: R.maxDiscountRupees,
    approvalPercent: R.approvalPercent,
    defaultMinOrder: R.defaultMinOrder,
    lowestMinOrder: R.lowestMinOrder,
    defaultExpiryMinutes: R.defaultExpiryMinutes,
    shortestExpiryMinutes: R.shortestExpiryMinutes,
    longestExpiryMinutes: R.longestExpiryMinutes,
    perDay: R.perDay,
    nameMax: R.nameMax,
  };
}

const SHARE_CHANNELS = new Set(['whatsapp', 'email', 'download', 'copy']);

/**
 * Note in the history that the salesperson shared their coupon. Only the coupon's
 * own maker can; nothing about the money changes. Append-only, the last 20 kept.
 */
export async function recordSalesCouponShare(actor, couponId, channel, now = new Date()) {
  assertSeller(actor);
  if (!SHARE_CHANNELS.has(channel)) throw fail('Unknown way of sharing.');
  if (!mongoose.isValidObjectId(couponId)) throw fail('Coupon not found.', 404);
  const updated = await couponRepository.updateOne(
    { _id: couponId, salesUser: actor._id },
    { $push: { salesShares: { $each: [{ channel, at: now }], $slice: -SALES_COUPON_RULES.sharesKept } } },
  );
  if (!updated) throw fail('Coupon not found.', 404);
  return { ok: true };
}
