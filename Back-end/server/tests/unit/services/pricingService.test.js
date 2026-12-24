import { jest } from '@jest/globals';

/**
 * DB-free unit tests for the pricing engine — the single source of truth for an
 * order's money breakdown. Repositories and the loyalty config are mocked so the
 * discount/karma arithmetic (incl. integer-paise rounding and the stacking order) is
 * exercised deterministically without a database or transactions.
 */

const mockProductRepo = { findActiveById: jest.fn() };
const mockCouponRepo = { findByCode: jest.fn() };
const mockCouponUserUsageRepo = { findByCouponUser: jest.fn() };
const mockOrderRepo = { hasActiveOrder: jest.fn() };
const mockUserRepo = { getKarma: jest.fn() };
const mockGetLoyaltyConfig = jest.fn();

jest.unstable_mockModule('../../../repositories/productRepository.js', () => ({ default: mockProductRepo }));
jest.unstable_mockModule('../../../repositories/couponRepository.js', () => ({ default: mockCouponRepo }));
jest.unstable_mockModule('../../../repositories/couponUserUsageRepository.js', () => ({ default: mockCouponUserUsageRepo }));
jest.unstable_mockModule('../../../repositories/orderRepository.js', () => ({ default: mockOrderRepo }));
jest.unstable_mockModule('../../../repositories/userRepository.js', () => ({ default: mockUserRepo }));
jest.unstable_mockModule('../../../services/loyaltyConfigService.js', () => ({
  getLoyaltyConfig: mockGetLoyaltyConfig,
  invalidateLoyaltyConfig: jest.fn()
}));

const { default: pricingService, effectivePrice } = await import('../../../services/pricingService.js');

// Default config: 1 pt = ₹1, redeem up to 20% of the order, min 100 pts, earn 2%.
const CONFIG = {
  enabled: true, earnRatePercent: 2, pointsExpiryDays: null,
  pointValueInRupees: 1, redeemMaxPercent: 20, minRedeemPoints: 100
};

function product(id, price, extra = {}) {
  return { _id: id, name: `P-${id}`, price, stock: 'in', images: [{ url: 'x' }], categories: [], brandSlug: null, ...extra };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetLoyaltyConfig.mockResolvedValue({ ...CONFIG });
  mockCouponUserUsageRepo.findByCouponUser.mockResolvedValue(null);
  mockOrderRepo.hasActiveOrder.mockResolvedValue(false);
  mockUserRepo.getKarma.mockResolvedValue({ karmaPoints: 0 });
});

describe('pricingService.computeQuote', () => {
  test('plain cart: subtotal, total, and GST extraction', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1180));
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 2 }] });

    expect(q.subtotal).toBe(2360);
    expect(q.discount).toBe(0);
    expect(q.totalAmount).toBe(2360);
    // GST is embedded (÷1.18): 2360 − 2360/1.18 = 360
    expect(q.tax).toBeCloseTo(360, 2);
    expect(q.couponError).toBeNull();
  });

  test('percentage coupon respects maxDiscountAmount cap', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 10000));
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c1', code: 'SAVE10', type: 'percentage', value: 10, maxDiscountAmount: 500,
      isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 0, usageLimit: null
    });
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'SAVE10' });

    // 10% of 10000 = 1000, capped at 500
    expect(q.couponDiscount).toBe(500);
    expect(q.totalAmount).toBe(9500);
    expect(q.appliedCoupon.code).toBe('SAVE10');
  });

  test('fixed coupon cannot exceed subtotal', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 300));
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c2', code: 'FLAT500', type: 'fixed', value: 500,
      isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 0, usageLimit: null
    });
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'FLAT500' });
    expect(q.couponDiscount).toBe(300);
    expect(q.totalAmount).toBe(0 + 0); // 300 − 300, no shipping
    expect(q.totalAmount).toBe(0);
  });

  // Delivery fees are off here (no rate card), so there is nothing to waive: the
  // client's shippingCost is ignored (tamper vector) and the flag stays false. The
  // fees-on case is in tests/deliveryFeesCheckout.test.js.
  test('free_shipping never discounts goods, and a client shippingCost is ignored', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c3', code: 'FREESHIP', type: 'free_shipping', value: 0,
      isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 0, usageLimit: null
    });
    const q = await pricingService.computeQuote({
      items: [{ product: 'a', quantity: 1 }], couponCode: 'FREESHIP', shippingCost: 99
    });
    expect(q.couponDiscount).toBe(0);
    expect(q.freeShippingApplied).toBe(false);
    expect(q.shippingCost).toBe(0);
    expect(q.totalAmount).toBe(1000);
  });

  test('minCartValue not met → couponError, no discount', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c4', code: 'BIG', type: 'fixed', value: 200,
      isActive: true, minCartValue: 50000, appliesTo: {}, usedCount: 0, usageLimit: null
    });
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'BIG' });
    expect(q.couponDiscount).toBe(0);
    expect(q.appliedCoupon).toBeNull();
    expect(q.couponError).toBe('You need to add items worth at least ₹50,000 to your cart to apply a coupon.');
  });

  describe('the minimum purchase message', () => {
    const quoteAt = (price, over = {}, quantity = 1) => {
      mockProductRepo.findActiveById.mockResolvedValue(product('a', price));
      mockCouponRepo.findByCode.mockResolvedValue({
        _id: 'cm', code: 'MIN', type: 'fixed', value: 200, isActive: true, minCartValue: 25000,
        appliesTo: {}, usedCount: 0, usageLimit: null, ...over,
      });
      return pricingService.computeQuote({ items: [{ product: 'a', quantity }], couponCode: 'MIN' });
    };
    const need = (amount) => `You need to add items worth at least ${amount} to your cart to apply a coupon.`;

    test.each([[24999], [24999.99]])('₹%s is below ₹25,000: refused, no discount', async (price) => {
      expect(await quoteAt(price)).toMatchObject({ couponError: need('₹25,000'), couponDiscount: 0, appliedCoupon: null });
    });

    test.each([[25000], [25000.01], [90000]])('₹%s is enough', async (price) => {
      expect(await quoteAt(price)).toMatchObject({ couponError: null, couponDiscount: 200 });
    });

    test.each([
      [10000, '₹10,000'], [150000, '₹1,50,000'],
    ])("names the coupon's own minimum: %s → %s", async (minCartValue, shown) => {
      expect((await quoteAt(100, { minCartValue })).couponError).toBe(need(shown));
    });

    test.each([[0], [null], [undefined]])('no minimum (%s): works on a small cart', async (minCartValue) => {
      expect(await quoteAt(500, { minCartValue })).toMatchObject({ couponError: null, couponDiscount: 200 });
    });

    test('items removed after applying, then added back: refused, then given again', async () => {
      expect((await quoteAt(12500, {}, 2)).couponDiscount).toBe(200);
      expect(await quoteAt(12500, {}, 1)).toMatchObject({ couponError: need('₹25,000'), couponDiscount: 0 });
      expect(await quoteAt(12500, {}, 2)).toMatchObject({ couponError: null, couponDiscount: 200 });
    });

    test('order creation refuses with the same sentence, marked safe to show', async () => {
      const q = await quoteAt(24999);
      expect(() => pricingService.assertCouponApplied(q, 'MIN')).toThrow(expect.objectContaining({
        statusCode: 400, message: need('₹25,000'), expose: true,
      }));
    });
  });

  test('firstOrderOnly rejected when the user has prior orders', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockOrderRepo.hasActiveOrder.mockResolvedValue(true);
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c5', code: 'WELCOME', type: 'percentage', value: 10,
      isActive: true, minCartValue: 0, firstOrderOnly: true, appliesTo: {}, usedCount: 0, usageLimit: null
    });
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'WELCOME', userId: 'u1' });
    expect(q.couponError).toMatch(/first order/i);
  });

  test('global usage limit reached → couponError', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c6', code: 'GONE', type: 'fixed', value: 100,
      isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 5, usageLimit: 5
    });
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'GONE' });
    expect(q.couponError).toMatch(/usage limit/i);
  });

  test('karma clamps to redeemMaxPercent of the order', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockUserRepo.getKarma.mockResolvedValue({ karmaPoints: 100000 }); // huge balance
    // Cap = 20% of 1000 = ₹200 = 200 points (1pt=₹1)
    const q = await pricingService.computeQuote({
      items: [{ product: 'a', quantity: 1 }], redeemKarmaPoints: 100000, userId: 'u1'
    });
    expect(q.karmaPointsUsed).toBe(200);
    expect(q.karmaDiscount).toBe(200);
    expect(q.totalAmount).toBe(800);
    expect(q.maxRedeemablePoints).toBe(200);
  });

  test('karma below minRedeemPoints threshold is ignored', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 5000));
    mockUserRepo.getKarma.mockResolvedValue({ karmaPoints: 50 });
    const q = await pricingService.computeQuote({
      items: [{ product: 'a', quantity: 1 }], redeemKarmaPoints: 50, userId: 'u1'
    });
    expect(q.karmaPointsUsed).toBe(0);
    expect(q.totalAmount).toBe(5000);
  });

  test('coupon then karma stack on the remaining amount', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 10000));
    mockUserRepo.getKarma.mockResolvedValue({ karmaPoints: 5000 });
    mockCouponRepo.findByCode.mockResolvedValue({
      _id: 'c7', code: 'TEN', type: 'percentage', value: 10, maxDiscountAmount: null,
      isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 0, usageLimit: null
    });
    const q = await pricingService.computeQuote({
      items: [{ product: 'a', quantity: 1 }], couponCode: 'TEN', redeemKarmaPoints: 5000, userId: 'u1'
    });
    // coupon: 10% of 10000 = 1000 → after-coupon 9000; karma cap 20% of 9000 = 1800
    expect(q.couponDiscount).toBe(1000);
    expect(q.karmaPointsUsed).toBe(1800);
    expect(q.karmaDiscount).toBe(1800);
    expect(q.discount).toBe(2800);
    expect(q.totalAmount).toBe(7200);
  });

  test('fractional point value rounds in paise without drift', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockUserRepo.getKarma.mockResolvedValue({ karmaPoints: 1000 });
    mockGetLoyaltyConfig.mockResolvedValue({ ...CONFIG, pointValueInRupees: 0.5, minRedeemPoints: 1, redeemMaxPercent: 100 });
    const q = await pricingService.computeQuote({
      items: [{ product: 'a', quantity: 1 }], redeemKarmaPoints: 300, userId: 'u1'
    });
    // 300 pts × ₹0.5 = ₹150
    expect(q.karmaDiscount).toBe(150);
    expect(q.totalAmount).toBe(850);
  });

  /*
    Regression: the cart summary printed the GST-INCLUSIVE subtotal and then the GST
    inside it, so "₹1,57,300 + ₹23,995 GST" came to a Total of ₹1,57,300. The summary
    row must be the subtotal before GST, and the rows must add up to the total EXACTLY
    (to the paise) whatever discounts and shipping are on the order.
  */
  describe('subtotalBeforeTax — the summary rows add up to the total', () => {
    // Row arithmetic exactly as every summary prints it.
    const rowsSum = (q) =>
      Math.round((q.subtotalBeforeTax - q.couponDiscount - q.karmaDiscount + q.tax + q.shippingCost) * 100) / 100;

    test('plain cart: Subtotal + GST = Total (the reported ₹1,57,300 case)', async () => {
      mockProductRepo.findActiveById.mockResolvedValue(product('a', 157300));
      const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }] });

      expect(q.subtotal).toBe(157300);             // inclusive figure still served
      expect(q.tax).toBe(23994.92);
      expect(q.subtotalBeforeTax).toBe(133305.08);
      expect(q.totalAmount).toBe(157300);          // what is charged is unchanged
      expect(rowsSum(q)).toBe(q.totalAmount);
    });

    test('coupon + karma + shipping still reconcile to the paise', async () => {
      mockProductRepo.findActiveById.mockResolvedValue(product('a', 9999.99));
      mockUserRepo.getKarma.mockResolvedValue({ karmaPoints: 5000 });
      mockCouponRepo.findByCode.mockResolvedValue({
        _id: 'c9', code: 'SEVEN', type: 'percentage', value: 7, maxDiscountAmount: null,
        isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 0, usageLimit: null
      });
      const q = await pricingService.computeQuote({
        items: [{ product: 'a', quantity: 3 }], couponCode: 'SEVEN',
        redeemKarmaPoints: 5000, userId: 'u1', shippingCost: 149.5
      });

      expect(q.couponDiscount).toBeGreaterThan(0);
      expect(q.karmaDiscount).toBeGreaterThan(0);
      expect(rowsSum(q)).toBe(q.totalAmount);
    });

    test('a zero-total order never shows a negative subtotal', async () => {
      mockProductRepo.findActiveById.mockResolvedValue(product('a', 300));
      mockCouponRepo.findByCode.mockResolvedValue({
        _id: 'c2', code: 'FLAT500', type: 'fixed', value: 500,
        isActive: true, minCartValue: 0, appliesTo: {}, usedCount: 0, usageLimit: null
      });
      const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'FLAT500' });

      expect(q.tax).toBe(0);
      expect(q.subtotalBeforeTax).toBe(300);
      expect(rowsSum(q)).toBe(q.totalAmount);
    });
  });

  test('out-of-stock item throws', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000, { stock: 'out' }));
    await expect(pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }] }))
      .rejects.toThrow(/out of stock/i);
  });

  test('assertCouponApplied turns a rejection into a hard error', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 100));
    mockCouponRepo.findByCode.mockResolvedValue(null);
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'NOPE' });
    expect(q.couponError).toMatch(/invalid coupon/i);
    expect(() => pricingService.assertCouponApplied(q, 'NOPE')).toThrow(/invalid coupon/i);
  });
});

describe('effectivePrice — time-boxed sale expiry guard', () => {
  const FUTURE = new Date(Date.now() + 60 * 60 * 1000);   // +1h
  const PAST   = new Date(Date.now() - 60 * 60 * 1000);    // -1h

  test('no sale window: returns the stored price', () => {
    expect(effectivePrice({ price: 800, originalPrice: 1000 })).toBe(800);
  });

  test('live sale: charges the (lower) sale price', () => {
    expect(effectivePrice({ price: 800, originalPrice: 1000, saleEndsAt: FUTURE })).toBe(800);
  });

  test('expired sale: reverts UP to originalPrice even before the sweep runs', () => {
    expect(effectivePrice({ price: 800, originalPrice: 1000, saleEndsAt: PAST })).toBe(1000);
  });

  test('expired window without a real discount: keeps the stored price', () => {
    // originalPrice not higher than price → nothing to revert to
    expect(effectivePrice({ price: 800, originalPrice: 800, saleEndsAt: PAST })).toBe(800);
    expect(effectivePrice({ price: 800, saleEndsAt: PAST })).toBe(800);
  });
});

describe('computeQuote honours an expired sale window', () => {
  test('expired sale is priced at originalPrice in the quote', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(
      product('a', 800, { originalPrice: 1000, saleEndsAt: new Date(Date.now() - 1000) })
    );
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 2 }] });
    expect(q.subtotal).toBe(2000);          // 1000 × 2, not 800 × 2
    expect(q.orderItems[0].price).toBe(1000);
  });

  test('live sale is priced at the sale price in the quote', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(
      product('a', 800, { originalPrice: 1000, saleEndsAt: new Date(Date.now() + 3600_000) })
    );
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 2 }] });
    expect(q.subtotal).toBe(1600);          // 800 × 2
    expect(q.orderItems[0].price).toBe(800);
  });
});

/*
  Vehicle-scoped coupon — the Hilux owners' card (HILUX5000): flat ₹5,000 off Hilux /
  Revo / Travo parts, ₹25,000 minimum measured on those parts only, once per customer.
  Scope is read from the LIVE product (compatibleVehicles), never from the client.
*/
describe('vehicle-scoped coupon (appliesTo.vehicles)', () => {
  const HILUX = 'veh-hilux';
  const TRAVO = 'veh-travo';
  const OTHER = 'veh-thar';
  const hiluxCoupon = (over = {}) => ({
    _id: 'hx', code: 'HILUX5000', type: 'fixed', value: 5000, maxDiscountAmount: null,
    isActive: true, minCartValue: 25000, maxCartValue: null, usedCount: 0, usageLimit: null,
    usageLimitPerUser: 1, appliesTo: { vehicles: [HILUX, TRAVO] }, ...over,
  });
  const byId = (map) => (id) => Promise.resolve(map[id] ?? null);

  test('takes ₹5,000 off when a Hilux part meets the minimum', async () => {
    mockProductRepo.findActiveById.mockImplementation(byId({
      roll: product('roll', 45000, { compatibleVehicles: [TRAVO] }),
    }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'roll', quantity: 1 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.couponError).toBeNull();
    expect(q.couponDiscount).toBe(5000);
    expect(q.totalAmount).toBe(40000);
  });

  test('matches a populated vehicle ref as well as a bare id', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(
      product('roll', 30000, { compatibleVehicles: [{ _id: HILUX, slug: 'toyota-hilux' }] }),
    );
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'roll', quantity: 1 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.couponDiscount).toBe(5000);
  });

  test('refuses a cart with no Hilux part', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('mat', 90000, { compatibleVehicles: [OTHER] }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'mat', quantity: 1 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.couponDiscount).toBe(0);
    expect(q.appliedCoupon).toBeNull();
    expect(q.couponError).toBeTruthy();
  });

  test('a product with no vehicle tags is out of scope', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('mat', 90000));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'mat', quantity: 1 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.couponDiscount).toBe(0);
  });

  test('minimum counts only the Hilux parts, not the rest of the cart', async () => {
    mockProductRepo.findActiveById.mockImplementation(byId({
      bar: product('bar', 20000, { compatibleVehicles: [HILUX] }),
      mat: product('mat', 60000, { compatibleVehicles: [OTHER] }),
    }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'bar', quantity: 1 }, { product: 'mat', quantity: 1 }],
      couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.couponDiscount).toBe(0);
    expect(q.couponError).toBe('This coupon is only for some products. You need to add at least ₹25,000 worth of those products to your cart to apply it.');
  });

  test('client-sent prices are ignored — the catalogue price decides', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('bar', 20000, { compatibleVehicles: [HILUX] }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'bar', quantity: 1, price: 99999 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.subtotal).toBe(20000);
    expect(q.couponDiscount).toBe(0);
  });

  test('a guest is asked to log in (once-per-customer needs an account)', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('roll', 45000, { compatibleVehicles: [TRAVO] }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'roll', quantity: 1 }], couponCode: 'HILUX5000',
    });
    expect(q.couponDiscount).toBe(0);
    expect(q.couponError).toMatch(/log in/i);
  });

  test('second use by the same customer is refused', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('roll', 45000, { compatibleVehicles: [TRAVO] }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    mockCouponUserUsageRepo.findByCouponUser.mockResolvedValue({ count: 1 });
    const q = await pricingService.computeQuote({
      items: [{ product: 'roll', quantity: 1 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(q.couponDiscount).toBe(0);
    expect(q.couponError).toBeTruthy();
  });

  test('checkout refuses the order outright when the coupon does not apply', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('mat', 90000, { compatibleVehicles: [OTHER] }));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon());
    const q = await pricingService.computeQuote({
      items: [{ product: 'mat', quantity: 1 }], couponCode: 'HILUX5000', userId: 'u1',
    });
    expect(() => pricingService.assertCouponApplied(q, 'HILUX5000')).toThrow();
  });

  test('an empty vehicles list leaves an ordinary coupon whole-cart', async () => {
    mockProductRepo.findActiveById.mockResolvedValue(product('a', 1000));
    mockCouponRepo.findByCode.mockResolvedValue(hiluxCoupon({
      code: 'ANY', value: 100, minCartValue: 0, usageLimitPerUser: null, appliesTo: { vehicles: [] },
    }));
    const q = await pricingService.computeQuote({ items: [{ product: 'a', quantity: 1 }], couponCode: 'ANY' });
    expect(q.couponDiscount).toBe(100);
  });
});
