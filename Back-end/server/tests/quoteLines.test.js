/**
 * The quote's per-line prices (`quote.lines`).
 *
 * Why this exists: the cart and checkout printed the unit price a line was STORED with
 * when it was added, under a total the server had re-priced from the live catalogue.
 * After a price edit the lines no longer added up to the total (live check 2026-12-08:
 * line ₹11,150, total built from ₹11,950). The quote now reports every line as it was
 * priced, so the page prints the same figures the total is made of.
 *
 * What must hold:
 *   - Σ lines[].lineTotal === subtotal, always (price up, price down, variants, offer);
 *   - a line carries the CURRENT catalogue price, never a client-sent or stored one;
 *   - a coupon does not change line prices (it is its own row) and total = Σ lines − discount;
 *   - an out-of-stock / inactive product and an empty cart are refused, not priced;
 *   - `lines` is display only: `orderItems`, what an order is built from, is unchanged.
 */

import { jest } from '@jest/globals';
import { useTransactionalDb } from './helpers/replicaSet.js';
import Product from '../models/Product.js';
import Coupon from '../models/Coupon.js';
import FestivalOffer from '../models/FestivalOffer.js';
import pricingService, { toPublicQuote } from '../services/pricingService.js';
import { toPaise } from '../utils/money.js';

jest.setTimeout(120000);

let seq = 0;
const seedProduct = (price, over = {}) => Product.create({
  name: `Line Prod ${price} ${++seq}`, slug: `line-prod-${seq}-${Date.now()}`,
  description: 'Test product', price, stock: 'in', brand: 'B', isActive: true, ...over,
});
const quoteFor = (lines, extra = {}) => pricingService.computeQuote({
  items: lines.map(([p, quantity = 1, variantId, more = {}]) => ({
    product: p._id, quantity, ...(variantId ? { variantId } : {}), ...more,
  })),
  ...extra,
});
const sumPaise = (q) => q.lines.reduce((s, l) => s + toPaise(l.lineTotal), 0);

beforeAll(async () => { await useTransactionalDb(); });
afterEach(async () => { await FestivalOffer.deleteMany({}); });

describe('quote.lines', () => {
  it('reports each line at the live price and the lines add up to the subtotal', async () => {
    const a = await seedProduct(11150);
    const b = await seedProduct(499.5);
    const q = await quoteFor([[a, 1], [b, 3]]);

    expect(q.lines).toEqual([
      { product: String(a._id), variantId: null, quantity: 1, unitPrice: 11150, lineTotal: 11150 },
      { product: String(b._id), variantId: null, quantity: 3, unitPrice: 499.5, lineTotal: 1498.5 },
    ]);
    expect(sumPaise(q)).toBe(toPaise(q.subtotal));
    // Reaches the browser (orderItems does not).
    expect(toPublicQuote(q).lines).toEqual(q.lines);
    expect(toPublicQuote(q)).not.toHaveProperty('orderItems');
  });

  it('price went UP after the line was added: the line shows the new price, and still adds up', async () => {
    const p = await seedProduct(11150);
    await Product.updateOne({ _id: p._id }, { $set: { price: 11950 } });
    // The stale stored price, sent as a tampering client would — ignored.
    const q = await quoteFor([[p, 2, null, { price: 11150 }]]);

    expect(q.lines[0]).toMatchObject({ unitPrice: 11950, lineTotal: 23900 });
    expect(q.subtotal).toBe(23900);
    expect(q.totalAmount).toBe(23900);
  });

  it('price went DOWN: same rule', async () => {
    const p = await seedProduct(11150);
    await Product.updateOne({ _id: p._id }, { $set: { price: 9999 } });
    const q = await quoteFor([[p, 1]]);
    expect(q.lines[0]).toMatchObject({ unitPrice: 9999, lineTotal: 9999 });
    expect(sumPaise(q)).toBe(toPaise(q.subtotal));
  });

  it('a variable product is reported at its VARIANT price, keyed by variant', async () => {
    const p = await seedProduct(1000, {
      productType: 'variable',
      variants: [
        { label: 'Small', price: 20999, stock: 'in' },
        { label: 'Big', price: 31000, stock: 'in' },
      ],
    });
    const [small, big] = p.variants;
    const q = await quoteFor([[p, 1, small._id], [p, 2, big._id]]);

    expect(q.lines).toEqual([
      { product: String(p._id), variantId: String(small._id), quantity: 1, unitPrice: 20999, lineTotal: 20999 },
      { product: String(p._id), variantId: String(big._id), quantity: 2, unitPrice: 31000, lineTotal: 62000 },
    ]);
    expect(q.subtotal).toBe(82999);
  });

  it('a coupon leaves line prices alone: total = Σ lines − discount', async () => {
    const p = await seedProduct(10000);
    await Coupon.create({ code: 'LINES10', type: 'percentage', value: 10, isActive: true });
    const q = await quoteFor([[p, 2]], { couponCode: 'LINES10' });

    expect(q.couponError).toBeNull();
    expect(q.lines[0]).toMatchObject({ unitPrice: 10000, lineTotal: 20000 });
    expect(sumPaise(q)).toBe(toPaise(q.subtotal));
    expect(q.couponDiscount).toBe(2000);
    expect(q.totalAmount).toBe(18000);
  });

  it('with the festival offer live a line is the OFFER price, matching festivalOfferLines', async () => {
    await FestivalOffer.findOneAndUpdate(
      { key: 'default' },
      { $set: { enabled: true, startsAt: null, endsAt: null } },
      { upsert: true, new: true },
    );
    const p = await seedProduct(60000);
    const q = await quoteFor([[p, 2]]);

    expect(q.festivalOfferLines).toHaveLength(1);
    expect(q.lines[0].unitPrice).toBe(q.festivalOfferLines[0].finalPrice);
    expect(q.lines[0].unitPrice).toBeLessThan(60000);
    expect(sumPaise(q)).toBe(toPaise(q.subtotal));
  });

  it('lines mirror orderItems — what is displayed is what an order would be built from', async () => {
    const a = await seedProduct(750);
    const b = await seedProduct(1200);
    const q = await quoteFor([[a, 4], [b, 1]]);
    expect(q.lines.map((l) => [l.product, l.quantity, l.unitPrice]))
      .toEqual(q.orderItems.map((i) => [String(i.product), i.quantity, i.price]));
  });

  it('an out-of-stock product is refused, not priced', async () => {
    const p = await seedProduct(5000, { stock: 'out' });
    await expect(quoteFor([[p, 1]])).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/out of stock/i) });
  });

  it('an inactive product is refused, not priced', async () => {
    const p = await seedProduct(5000, { isActive: false });
    await expect(quoteFor([[p, 1]])).rejects.toMatchObject({ statusCode: 400 });
  });

  it('an empty cart is refused', async () => {
    await expect(pricingService.computeQuote({ items: [] })).rejects.toMatchObject({ statusCode: 400 });
  });
});
